/**
 * Grounding Validator
 *
 * Protects the synthesis pipeline against hallucinations by:
 * 1. Scoring each source's relevance to the query
 * 2. Dropping low-confidence sources before LLM synthesis
 * 3. Assigning domain authority tiers
 * 4. Injecting grounding instructions into the system prompt
 */

// ─── Domain Authority Tiers ───────────────────────────────────────────────────

const TIER_1_DOMAINS = new Set([
  'wikipedia.org', 'britannica.com', 'bbc.com', 'bbc.co.uk',
  'reuters.com', 'apnews.com', 'theguardian.com', 'nytimes.com',
  'wsj.com', 'bloomberg.com', 'ft.com', 'economist.com',
  'nature.com', 'science.org', 'ncbi.nlm.nih.gov', 'nih.gov',
  'gov.uk', '.gov', 'nasa.gov', 'who.int', 'un.org',
  'arxiv.org', 'scholar.google.com', 'doi.org',
  'stackoverflow.com', 'github.com', 'developer.mozilla.org',
  'docs.microsoft.com', 'cloud.google.com', 'aws.amazon.com',
]);

const TIER_2_DOMAINS = new Set([
  'techcrunch.com', 'theverge.com', 'wired.com', 'arstechnica.com',
  'engadget.com', 'cnn.com', 'forbes.com', 'businessinsider.com',
  'medium.com', 'dev.to', 'towardsdatascience.com', 'hackernoon.com',
  'investopedia.com', 'statista.com', 'kaggle.com',
]);

function getDomainTier(url) {
  if (!url) return 3;
  try {
    const hostname = new URL(url).hostname.replace('www.', '');
    if ([...TIER_1_DOMAINS].some(d => hostname.endsWith(d))) return 1;
    if ([...TIER_2_DOMAINS].some(d => hostname.endsWith(d))) return 2;
    return 3;
  } catch {
    return 3;
  }
}

// ─── Snippet Relevance Scoring ────────────────────────────────────────────────

/**
 * Lightweight keyword-based relevance score.
 * Returns 0.0 – 1.0. Not embedding-based (to avoid latency).
 */
function scoreSnippetRelevance(snippet, query) {
  if (!snippet || !query) return 0;

  const queryTerms = query.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(t => t.length > 2);

  if (queryTerms.length === 0) return 0.5;

  const snippetLower = snippet.toLowerCase();
  const matches = queryTerms.filter(term => snippetLower.includes(term)).length;
  const termScore = matches / queryTerms.length;

  // Bonus for title match
  return Math.min(1.0, termScore);
}

/**
 * Computes a composite confidence score for a source.
 *
 * confidence = 0.55 × snippet_relevance
 *            + 0.30 × domain_authority
 *            + 0.15 × snippet_density
 */
function scoreSource(source, query) {
  const relevance = scoreSnippetRelevance(source.snippet || source.text || '', query);
  const tier = getDomainTier(source.url);
  const authorityScore = tier === 1 ? 1.0 : tier === 2 ? 0.65 : 0.35;

  // Snippet density: longer, more informative snippets are better
  const snippetLength = (source.snippet || '').length;
  const densityScore  = Math.min(1.0, snippetLength / 300);

  const confidence =
    0.55 * relevance      +
    0.30 * authorityScore +
    0.15 * densityScore;

  return {
    confidence: Math.min(1.0, confidence),
    tier,
    relevance,
    authorityScore,
    densityScore,
  };
}

// ─── Source Validation & Filtering ───────────────────────────────────────────

const MIN_CONFIDENCE = 0.12; // Sources below this are dropped

/**
 * Validates and filters sources by confidence score.
 *
 * @param {Array}  sources - Sanitized source objects [{title, snippet, url, ...}]
 * @param {string} query   - Resolved user query
 * @returns {{ scoredSources, stats }}
 */
function validateGrounding(sources, query) {
  if (!Array.isArray(sources) || sources.length === 0) {
    return {
      scoredSources: [],
      stats: { kept: 0, dropped: 0, avgConfidence: 0 },
    };
  }

  const t0 = Date.now();
  const scored = sources.map(source => ({
    ...source,
    _grounding: scoreSource(source, query),
  }));

  const kept    = scored.filter(s => s._grounding.confidence >= MIN_CONFIDENCE);
  const dropped = scored.filter(s => s._grounding.confidence <  MIN_CONFIDENCE);

  // Sort kept sources: Tier-1 first, then by confidence
  kept.sort((a, b) => {
    const tierDiff = a._grounding.tier - b._grounding.tier;
    if (tierDiff !== 0) return tierDiff;
    return b._grounding.confidence - a._grounding.confidence;
  });

  const avgConfidence = kept.length > 0
    ? kept.reduce((s, r) => s + r._grounding.confidence, 0) / kept.length
    : 0;

  return {
    scoredSources: kept,
    stats: {
      kept:          kept.length,
      dropped:       dropped.length,
      avgConfidence,
      latencyMs:     Date.now() - t0,
    },
  };
}

// ─── Grounding Instruction Builder ───────────────────────────────────────────

/**
 * Builds the grounding instruction to inject into the system prompt.
 * The instruction strength scales with source quality.
 */
function buildGroundingInstruction(scoredSources) {
  const highQualitySources = scoredSources.filter(s => s._grounding?.confidence >= 0.5);
  const hasStrongSources   = highQualitySources.length >= 2;

  if (!scoredSources.length) {
    return `You are answering from internal knowledge. Provide a direct, helpful, and creative response. Do not complain about lacking sources.`;
  }

  if (hasStrongSources) {
    return `Answer STRICTLY based on the provided [SOURCES]. Cite sources inline as [1], [2], etc. Do NOT add claims beyond what the sources state. If sources conflict, note the disagreement.`;
  }

  return `Use the provided [SOURCES] as your primary references. Where sources are limited, supplement with factual knowledge and prefix any unsupported claims with "Based on general knowledge,".`;
}

module.exports = {
  validateGrounding,
  buildGroundingInstruction,
  scoreSource,
  getDomainTier,
};
