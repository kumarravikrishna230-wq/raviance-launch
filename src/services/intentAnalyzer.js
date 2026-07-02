const { groqCompleteJson } = require('./groqClient');

// ─── Intent Schema ────────────────────────────────────────────────────────────

const VALID_INTENTS = [
  'search', 'research', 'coding', 'planning', 'casual',
  'entertainment', 'learning', 'gaming', 'comparison',
  'image-related', 'shopping'
];

const VALID_FORMATS = [
  'paragraphs', 'bullets', 'numbered', 'table', 'code',
  'table+code', 'split-view', 'chat'
];

const TOKEN_PROFILES = {
  research:      { system: 0.12, sources: 0.45, history: 0.18, memory: 0.25 },
  coding:        { system: 0.20, sources: 0.28, history: 0.30, memory: 0.22 },
  comparison:    { system: 0.12, sources: 0.48, history: 0.18, memory: 0.22 },
  casual:        { system: 0.25, sources: 0.02, history: 0.55, memory: 0.18 },
  planning:      { system: 0.18, sources: 0.30, history: 0.30, memory: 0.22 },
  shopping:      { system: 0.15, sources: 0.45, history: 0.20, memory: 0.20 },
  entertainment: { system: 0.22, sources: 0.10, history: 0.48, memory: 0.20 },
  gaming:        { system: 0.22, sources: 0.15, history: 0.45, memory: 0.18 },
  learning:      { system: 0.15, sources: 0.40, history: 0.22, memory: 0.23 },
  'image-related': { system: 0.18, sources: 0.25, history: 0.30, memory: 0.27 },
  search:        { system: 0.14, sources: 0.42, history: 0.22, memory: 0.22 },
};

const DEFAULT_PROFILE = { system: 0.15, sources: 0.38, history: 0.25, memory: 0.22 };

// ─── Classification System Prompt ─────────────────────────────────────────────

const CLASSIFICATION_SYSTEM_PROMPT = `
You are a precise semantic intent classifier for a conversational AI search assistant.

Classify the user's query into a structured JSON response. 

INTENTS available: search, research, coding, planning, casual, entertainment, learning, gaming, comparison, image-related, shopping

RULES:
1. A query can have MULTIPLE intents. Identify ALL that apply with confidence scores.
2. The primaryIntent is the highest-confidence intent (must be ≥ 0.50).
3. secondaryIntents are any additional intents with confidence ≥ 0.25.
4. weights must sum to 1.0 across all detected intents.
5. requiresSearch = true if the query asks about facts, current events, data, products, people, or places.
6. requiresSearch = false ONLY for casual conversation, jokes, creative roleplay, or simple math.
7. suggestedFormat must be one of: paragraphs, bullets, numbered, table, code, table+code, split-view, chat
8. searchQueryOverride: If the raw query is vague or underspecified, write a better search-engine-ready version. Otherwise set to null.

Respond ONLY with valid JSON. No explanations. No markdown.

EXAMPLE:
Input: "compare REST vs GraphQL and show me integration code"
Output: {
  "primaryIntent": "comparison",
  "secondaryIntents": ["coding"],
  "weights": { "comparison": 0.60, "coding": 0.40 },
  "confidence": 0.95,
  "requiresSearch": true,
  "suggestedFormat": "table+code",
  "searchQueryOverride": "REST API vs GraphQL performance comparison integration examples 2026"
}
`;

// ─── Fallback Heuristic Classification ────────────────────────────────────────

const HEURISTIC_PATTERNS = [
  { intent: 'coding',        patterns: [/\b(code|function|class|api|debug|error|bug|python|javascript|typescript|react|node|sql|regex|algorithm|implement|build|create)\b/i] },
  { intent: 'comparison',    patterns: [/\bvs\b|\bversus\b|\bcompare\b|\bdifference between\b|\bbetter.*than\b|\bpros.*cons\b/i] },
  { intent: 'image-related', patterns: [/\b(image|photo|picture|show me|generate|draw|visualize|what does.*look like)\b/i] },
  { intent: 'shopping',      patterns: [/\b(buy|price|cost|cheap|discount|best deal|where to get|order|purchase|affordable)\b/i] },
  { intent: 'planning',      patterns: [/\b(plan|schedule|timeline|roadmap|steps to|how to|guide|checklist|strategy)\b/i] },
  { intent: 'casual',        patterns: [/^(hi|hello|hey|what's up|how are you|thanks|thank you|bye|good morning|lol|haha|ok|okay|yes|no|sure|yep|yup|cool|great|awesome)\b/i] },
  { intent: 'gaming',        patterns: [/\b(game|gaming|play|player|meta|build|tier list|walkthrough|boss|level|speedrun|achievement)\b/i] },
  { intent: 'entertainment', patterns: [/\b(movie|show|series|anime|music|song|artist|book|manga|episode|streaming|netflix)\b/i] },
];

function heuristicClassify(query) {
  const q = query.toLowerCase();
  const detected = [];

  for (const { intent, patterns } of HEURISTIC_PATTERNS) {
    if (patterns.some(p => p.test(q))) {
      detected.push(intent);
    }
  }

  if (detected.length === 0) return null;

  const primary = detected[0];
  const secondary = detected.slice(1);
  const isSearch = !['casual', 'entertainment', 'gaming'].includes(primary);

  const weightPrimary = detected.length > 1 ? 0.65 : 1.0;
  const weights = { [primary]: weightPrimary };
  secondary.forEach(s => { weights[s] = (1 - weightPrimary) / secondary.length; });

  const formatMap = {
    coding: 'code',
    comparison: 'table',
    planning: 'numbered',
    casual: 'chat',
    shopping: 'table',
  };

  return {
    primaryIntent: primary,
    secondaryIntents: secondary,
    weights,
    confidence: 0.72,
    requiresSearch: isSearch,
    suggestedFormat: formatMap[primary] || 'paragraphs',
    searchQueryOverride: null,
    source: 'heuristic',
  };
}

// ─── LLM Classification ───────────────────────────────────────────────────────

async function llmClassify(query, conversationContext = [], rollingSummary = '') {
  const summaryPart = rollingSummary ? `Rolling Conversation Summary: ${rollingSummary}\n` : '';
  const recentPart = conversationContext.length > 0
    ? `Recent conversation context:\n${conversationContext.slice(-2).map(m => `User: ${m.q}\nAssistant: ${m.text?.slice(0, 150) || ''}`).join('\n')}`
    : '';
  const contextSnippet = (summaryPart || recentPart) ? `\n${summaryPart}${recentPart}` : '';

  try {
    const parsed = await groqCompleteJson({
      systemPrompt: CLASSIFICATION_SYSTEM_PROMPT,
      userPrompt: `${contextSnippet}\n\nUser query: "${query}"`,
      maxTokens: 300,
      timeout: 4000,
    });
    if (!parsed) return null;

    // Validate and sanitize
    const primary = VALID_INTENTS.includes(parsed.primaryIntent) ? parsed.primaryIntent : 'search';
    const secondary = (parsed.secondaryIntents || []).filter(i => VALID_INTENTS.includes(i) && i !== primary);
    const format = VALID_FORMATS.includes(parsed.suggestedFormat) ? parsed.suggestedFormat : 'paragraphs';
    const confidence = typeof parsed.confidence === 'number' ? Math.min(1, Math.max(0, parsed.confidence)) : 0.80;

    const weights = parsed.weights || {};
    // Normalize weights to sum to 1.0
    const totalWeight = Object.values(weights).reduce((s, v) => s + v, 0);
    if (totalWeight > 0) {
      Object.keys(weights).forEach(k => { weights[k] = weights[k] / totalWeight; });
    } else {
      weights[primary] = 1.0;
    }

    return {
      primaryIntent: primary,
      secondaryIntents: secondary,
      weights,
      confidence,
      requiresSearch: parsed.requiresSearch !== false,
      suggestedFormat: format,
      searchQueryOverride: parsed.searchQueryOverride || null,
      source: 'llm',
    };
  } catch (err) {
    return null;
  }
}

// ─── Token Profile Resolution ─────────────────────────────────────────────────

function resolveTokenProfile(intentPayload) {
  const { primaryIntent, secondaryIntents = [], weights = {} } = intentPayload;

  // Weighted blend of token profiles
  const allIntents = [primaryIntent, ...secondaryIntents];
  const blended = { system: 0, sources: 0, history: 0, memory: 0 };

  for (const intent of allIntents) {
    const profile = TOKEN_PROFILES[intent] || DEFAULT_PROFILE;
    const weight = weights[intent] || (1 / allIntents.length);
    blended.system  += profile.system  * weight;
    blended.sources += profile.sources * weight;
    blended.history += profile.history * weight;
    blended.memory  += profile.memory  * weight;
  }

  // Normalize
  const total = blended.system + blended.sources + blended.history + blended.memory;
  if (total > 0) {
    Object.keys(blended).forEach(k => { blended[k] = blended[k] / total; });
  }

  return blended;
}

// ─── Main Export ──────────────────────────────────────────────────────────────

/**
 * Classifies the intent of a user query.
 * Uses LLM when possible, falls back to heuristics.
 *
 * @param {string} query - Raw user query
 * @param {Array}  conversationContext - Recent dialogue turns [{q, text}]
 * @returns {Promise<Object>} Multi-intent payload
 */
function isExplicitCasualGreeting(query) {
  const normalized = String(query || '').trim().toLowerCase();
  return /^(hi|hello|hey|hey there|how are you|what's up|whats up|good morning|good afternoon|good evening|bye|thanks|thank you|thankyou|ok|okay|sure|yes|no|yep|yup|cool|great|awesome|lol|haha)([!?.]*)$/i.test(normalized);
}

async function classifyIntent(query, conversationContext = [], rollingSummary = '') {
  if (!query?.trim()) {
    return {
      primaryIntent: 'casual',
      secondaryIntents: [],
      weights: { casual: 1.0 },
      confidence: 1.0,
      requiresSearch: false,
      suggestedFormat: 'chat',
      searchQueryOverride: null,
      tokenProfile: TOKEN_PROFILES.casual,
      source: 'default',
    };
  }

  if (isExplicitCasualGreeting(query)) {
    return {
      primaryIntent: 'casual',
      secondaryIntents: [],
      weights: { casual: 1.0 },
      confidence: 1.0,
      requiresSearch: false,
      suggestedFormat: 'chat',
      searchQueryOverride: null,
      tokenProfile: TOKEN_PROFILES.casual,
      source: 'heuristic',
    };
  }

  // Try LLM first (fastest path)
  const llmResult = await llmClassify(query, conversationContext, rollingSummary);

  // Fall back to heuristics if LLM fails or confidence too low
  const result = (llmResult && llmResult.confidence >= 0.55)
    ? llmResult
    : (heuristicClassify(query) || {
        primaryIntent: 'search',
        secondaryIntents: [],
        weights: { search: 1.0 },
        confidence: 0.60,
        requiresSearch: true,
        suggestedFormat: 'paragraphs',
        searchQueryOverride: null,
        source: 'default',
      });

  // Attach token profile
  result.tokenProfile = resolveTokenProfile(result);

  return result;
}

module.exports = { classifyIntent, VALID_INTENTS };
