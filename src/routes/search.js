const express = require('express');
const router = express.Router();
const { randomUUID } = require('crypto');
const SearchAdapter = require('../services/searchAdapter');
const { exaSearch } = require('../services/exaSearch');
const requestQueue = require('../services/requestQueue');
const { PLAN_CONFIG, normalizePlan } = require('../config/plans');
const usageStore = require('../services/usageStore');

// ─── Phase 1 & 2 Imports ──────────────────────────────────────────────────────

const intentAnalyzer = require('../services/intentAnalyzer');
const queryRefiner = require('../services/queryRefiner');
const memoryManager = require('../services/memoryManager');
const tokenBudget = require('../services/tokenBudget');
const sourceSanitizer = require('../services/sourceSanitizer');
const groundingValidator = require('../services/groundingValidator');
const mediaEnricher = require('../services/mediaEnricher');
const responseBuilder = require('../services/responseBuilder');
const observability = require('../services/observability');
const RelatedGenerator = require('../services/relatedGenerator');
const { getStreamFallbackMessage } = require('../services/geminiResponseHandling');

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getPriority(planKey) {
  return planKey === 'free' ? 'free' : 'paid';
}

function getSourceLimit(planKey, isDeepDive) {
  const cfg = PLAN_CONFIG[planKey] || PLAN_CONFIG.free;
  return isDeepDive ? cfg.maxSourcesDeep : cfg.maxSourcesQuick;
}

function normalizeHistoryEntry(entry = {}) {
  if (!entry || typeof entry !== 'object') return null;
  const q = String(entry.q || entry.query || entry.question || '').trim();
  const text = String(entry.text || entry.answer || entry.response || '').trim().replace(/\s+/g, ' ');
  if (!q || !text) return null;
  return { q: q.slice(0, 400), text: text.slice(0, 1200) };
}

function parseHistoryPayload(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(normalizeHistoryEntry).filter(Boolean).slice(-4);

  if (typeof raw !== 'string') return [];

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(normalizeHistoryEntry).filter(Boolean).slice(-4);
  } catch (e) {
    // Fall through to safe fallback below
  }

  try {
    const cleaned = raw.replace(/\r?\n/g, ' ').replace(/\u0000/g, '');
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed.map(normalizeHistoryEntry).filter(Boolean).slice(-4);
  } catch (e) {
    // keep empty history
  }

  return [];
}

function readUserContext(req) {
  const plan = normalizePlan(req.headers['x-raviance-plan'] || req.query.plan || req.body?.plan);
  const userId = String(req.headers['x-raviance-user'] || req.query.userId || req.body?.userId || 'guest');
  const creditsHeader = req.headers['x-raviance-credits'] || req.query.credits || req.body?.credits;
  return { plan, userId, creditsHeader };
}

// ─── Standard POST endpoint ───────────────────────────────────────────────────

router.post('/', async (req, res) => {
  try {
    const query = req.body?.query?.trim();
    const isPro = req.body?.isPro === true;
    const { plan, userId, creditsHeader } = readUserContext(req);
    const sourceLimit = getSourceLimit(plan, false);
    if (creditsHeader !== undefined) usageStore.setCredits(userId, creditsHeader);

    if (!query) {
      return res.status(400).json({ error: 'query required' });
    }

    if (isPro) {
      const data = await requestQueue.schedule(
        () => exaSearch(query, sourceLimit),
        { priority: getPriority(plan) }
      );
      return res.json(data);
    }

    const data = await requestQueue.schedule(
      () => SearchAdapter.search(query, false, sourceLimit),
      { priority: getPriority(plan) }
    );
    return res.json(data.map((item) => ({
      title: item.title,
      url: item.url,
      text: item.snippet,
      image: item.image || null,
      icon: item.icon || null
    })));
  } catch (e) {
    console.error('Search failed:', e.message);
    res.status(500).json({ error: 'Search failed' });
  }
});

// ─── Streaming SSE Search ─────────────────────────────────────────────────────

router.all('/stream', async (req, res) => {
  const body = req.method === 'POST' ? (req.body || {}) : (req.query || {});
  const rawQuery = String(body.q || body.message || req.query.q || req.query.message || '').trim();
  const historyRaw = body.history || req.query.history;
  const topicRaw = body.topic || req.query.topic;
  const image = body.image || null;
  const mimeType = body.mimeType || 'image/jpeg';
  const requestId = String(body.requestId || req.query.requestId || randomUUID());

  if (!rawQuery) return res.status(400).send('query required');

  const { plan, userId, creditsHeader } = readUserContext(req);
  if (creditsHeader !== undefined) usageStore.setCredits(userId, creditsHeader);
  
  const usage = usageStore.getOrCreateUserState(userId, plan);
  const planCfg = PLAN_CONFIG[usage.plan];
  const isDeepDive = String(req.query.mode || body.mode || '').toLowerCase() === 'deep'
    || String(req.query.deepDive || req.query.deep || body.deepDive || body.deep || '') === '1';
  const priority = getPriority(usage.plan);
  const sourceLimit = getSourceLimit(usage.plan, isDeepDive);

  const trace = observability.startTrace({ userId, sessionId: userId, rawQuery, requestId });

  let history = [];
  let creditUsed = false;

  if (historyRaw) {
    history = parseHistoryPayload(historyRaw);
    if (history.length === 0) {
      observability.logWarn(trace, 'history.parse_failed_or_empty', { raw: historyRaw?.slice ? historyRaw.slice(0, 500) : historyRaw });
    }
  }

  console.log(`[SearchRoute] incoming rawQuery="${rawQuery}" historyCount=${history.length} history=[${history.map((h) => h.q).join(' | ')}]`);

  // Setup Server-Sent Events
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const send = (data) => res.write(`data: ${JSON.stringify({ requestId, ...data })}\n\n`);

  // Plan Check & Credit Deductions
  if (isDeepDive) {
    if (usage.plan === 'free') {
      const unlocked = usageStore.consumeFreeDeepDive(userId, planCfg.deepDiveFreeUses);
      if (!unlocked) {
        send({ type: 'delta', text: 'Deep Dive is locked on Free after your first use. Upgrade to unlock Deep Dive.' });
        send({ type: 'meta', plan: usage.plan, credits: usage.credits, upgradeRequired: true, deepDive: true });
        send({ type: 'done' });
        return res.end();
      }
    } else {
      const paid = usageStore.consumeCredits(userId, 1);
      if (!paid) {
        send({ type: 'delta', text: 'You do not have enough Raviance Credits for Deep Dive. Upgrade or top up credits.' });
        send({ type: 'meta', plan: usage.plan, credits: usage.credits, insufficientCredits: true, deepDive: true });
        send({ type: 'done' });
        return res.end();
      }
      creditUsed = true;
    }
  }

  // Streaming State Orchestrator
  let cleanSources = [];
  let intentPayload = {};
  let resolvedQuery = rawQuery;

  try {
    // 1. Retrieve Memory Context First
    const tCognitive = Date.now();

    const pastMemory = await memoryManager.retrieveRelevantMemory(userId, userId, rawQuery);
    const { relevantMemories, rollingSummary, rawLastTurns } = pastMemory;

    // 2. Classify Intent & Hybrid Heuristic & LLM Query Refinement
    const [cognitiveIntent, refinerResult] = await Promise.all([
      intentAnalyzer.classifyIntent(rawQuery, history, rollingSummary, topicRaw),
      queryRefiner.refineQuery(rawQuery, history, rollingSummary, topicRaw)
    ]);

    intentPayload = cognitiveIntent;
    resolvedQuery = (intentPayload.primaryIntent === 'casual' || !intentPayload.requiresSearch) ? rawQuery : refinerResult.resolved;

    observability.logIntentClassified(trace, intentPayload, Date.now() - tCognitive);
    observability.logQueryRefined(trace, {
      original: rawQuery,
      resolved: resolvedQuery,
      wasRefined: refinerResult.wasRefined,
      ambiguityScore: refinerResult.ambiguityScore,
      method: refinerResult.method
    });
    observability.logMemoryRetrieved(trace, {
      memoriesFound: relevantMemories.length,
      rollingSummaryLength: rollingSummary.length,
      latencyMs: Date.now() - tCognitive
    });

    // 3. Dynamic Token Budgeting
    const budget = tokenBudget.computeBudget(intentPayload, {
      sourceCount: 0,
      turnCount: history.length,
      hasRollingSummary: !!rollingSummary
    });

    // 4. Multi-Source Retrieval
    if (intentPayload.requiresSearch) {
      const lookupDetail = resolvedQuery.length > 90 ? `${resolvedQuery.slice(0, 87)}...` : resolvedQuery;
      send({
        type: 'step',
        message: 'Searching for sources',
        stepId: 'search',
        searchQuery: resolvedQuery,
        detail: `Looking up ${lookupDetail}`,
        status: 'active'
      });
      const tSearch = Date.now();

      const usePremium = isDeepDive && planCfg.canUsePremiumInDeep && !!process.env.EXA_API_KEY;
      let rawSources = [];

      if (usePremium) {
        rawSources = await requestQueue.schedule(
          () => exaSearch(resolvedQuery, sourceLimit).then((rows) => rows.map((r) => ({
            title: r.title,
            url: r.url,
            snippet: r.text,
            icon: r.icon,
            image: r.image
          }))),
          { priority }
        );
      } else {
        rawSources = await requestQueue.schedule(
          () => SearchAdapter.search(resolvedQuery, isDeepDive, sourceLimit),
          { priority }
        );
      }

      // Fallback Search
      if (rawSources.length === 0 && refinerResult.wasRefined) {
        observability.logWarn(trace, 'search.refined_failed_retrying_raw', { query: rawQuery });
        rawSources = await requestQueue.schedule(
          () => SearchAdapter.search(rawQuery, isDeepDive, sourceLimit),
          { priority }
        );
      }

      observability.logSearchCompleted(trace, {
        provider: usePremium ? 'exa' : 'langsearch',
        sourceCount: rawSources.length,
        latencyMs: Date.now() - tSearch,
        fallbackUsed: rawSources.length === 0
      });

      // 5. Source Sanitization
      const sanitized = sourceSanitizer.sanitizeSources(rawSources);

      // 6. Grounding Validation
      const grounding = groundingValidator.validateGrounding(sanitized, resolvedQuery);
      cleanSources = grounding.scoredSources;

      console.log(`[SearchRoute] resolvedQuery="${resolvedQuery}" cleanSources=${cleanSources.length} sources=[${cleanSources.map((s) => s.title).join(' | ')}]`);

      observability.logGroundingValidated(trace, {
        sourcesKept: cleanSources.length,
        sourcesDropped: grounding.stats.dropped,
        avgConfidence: grounding.stats.avgConfidence,
        latencyMs: grounding.stats.latencyMs
      });

      send({
        type: 'step',
        message: 'Searching for sources',
        stepId: 'search',
        searchQuery: resolvedQuery,
        detail: `Found ${cleanSources.length} relevant source${cleanSources.length === 1 ? '' : 's'}`,
        status: 'done'
      });
      send({ type: 'sources', sources: cleanSources, searchQuery: resolvedQuery });
    }

    // 7. Non-Blocking Media Enrichment (Progressive Stream)
    const tImageStart = Date.now();
    mediaEnricher.enrichMedia(resolvedQuery, cleanSources, (validImages) => {
      try {
        if (validImages && validImages.length > 0) {
          // Map images back onto the sources based on domain match or slot
          const enrichedSources = cleanSources.map((source, index) => {
            const matchedImage = validImages.find(img => {
              try {
                return new URL(img.sourceUrl).hostname === new URL(source.url).hostname;
              } catch {
                return false;
              }
            });
            if (matchedImage) {
              return { ...source, image: matchedImage.url };
            }
            if (index < validImages.length && !source.image) {
              return { ...source, image: validImages[index].url };
            }
            return source;
          });

          // Add Serper/Wiki images as virtual sources to ensure frontend renders them
          validImages.forEach((img) => {
            const alreadyExists = enrichedSources.some(s => s.image === img.url);
            if (!alreadyExists) {
              enrichedSources.push({
                title: img.title || 'Related Image',
                url: img.sourceUrl || '#',
                snippet: img.alt || '',
                icon: `https://www.google.com/s2/favicons?sz=64&domain=${img.sourceUrl ? new URL(img.sourceUrl).hostname : 'verified-source.com'}`,
                image: img.url
              });
            }
          });

          // Progressive emit update to frontend
          send({ type: 'sources', sources: enrichedSources });
          observability.logImagesEnriched(trace, {
            imagesFound: validImages.length,
            scoringMethod: 'hybrid',
            latencyMs: Date.now() - tImageStart
          });
        }
      } catch (mediaErr) {
        observability.logError(trace, 'mediaEnrichmentProgressive', mediaErr);
      }
    });

    if (!intentPayload.requiresSearch) {
      send({
        type: 'step',
        message: 'Searching for sources',
        stepId: 'search',
        detail: 'No web search needed for this question',
        status: 'done'
      });
    }

    // 8. Stream Response Metadata
    const confidence = cleanSources.length > 0 ? 98 : 85;
    send({
      type: 'meta',
      confidence,
      plan: usage.plan,
      credits: usageStore.getSummary(userId, usage.plan).credits,
      sourceCount: cleanSources.length,
      mode: isDeepDive ? 'deep' : 'quick',
      creditUsed,
      resolvedQuery
    });

    send({
      type: 'step',
      message: 'Writing your answer',
      stepId: 'synthesize',
      detail: 'Composing a clear synthesis from the sources',
      status: 'active'
    });

    // 9. Direct Streaming Synthesis (Response Builder)
    let fullResponseText = '';

    await responseBuilder.streamResponse({
      query: resolvedQuery,
      sources: cleanSources,
      intentPayload,
      memories: relevantMemories,
      rollingSummary,
      topic: topicRaw,
      rawLastTurns,
      history,
      image,
      mimeType,
      onDelta: (text) => {
        fullResponseText += text;
        send({ type: 'delta', text });
      }
    });

    // 10. Async, Non-blocking Save Conversation Turn to memory
    memoryManager.saveTurn(userId, userId, {
      query: rawQuery,
      responseText: fullResponseText,
      intentPayload
    }).catch(err => observability.logError(trace, 'saveTurnMemory', err));

    observability.logStreamCompleted(trace, {
      totalLatencyMs: Date.now() - trace.startTime,
      tokenBudget: budget
    });

  } catch (err) {
    console.error('[Search Stream] streamPipeline error', err);
    observability.logError(trace, 'streamPipeline', err);

    // Graceful fallback for real API/network failures only.
    send({ type: 'delta', text: getStreamFallbackMessage() });
  } finally {
    // Generate Related recommendations
    try {
      const related = await RelatedGenerator.generate(resolvedQuery);
      send({ type: 'related', queries: related });
    } catch (e) {
      observability.logWarn(trace, 'relatedQueriesFailed', e);
    }
    
    send({ type: 'done' });
    res.end();
  }
});

// Latest News for Suggestions
router.get('/news', async (req, res) => {
  const suggestions = [
    { topic: 'Creative', text: 'Create an image of a neon dragon', query: 'generate an image of a neon dragon' },
    { topic: 'Humor', text: 'Tell me a funny coding joke', query: 'funny quotes about coding and technology' },
    { topic: 'Current', text: 'What is happening in the world today?', query: 'latest global news today' },
    { topic: 'Writing', text: 'Write a professional leave email', query: 'write me a professional email for a sick leave' },
  ];
  res.json(suggestions);
});

module.exports = router;
