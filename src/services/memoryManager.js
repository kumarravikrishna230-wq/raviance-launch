const { LRUCache } = require('lru-cache');
const { groqCompleteText } = require('./groqClient');

// ─── In-Memory Session Store ──────────────────────────────────────────────────
// Sessions expire after 2 hours of inactivity. Max 200 sessions in memory.

const sessionStore = new LRUCache({
  max: 200,
  ttl: 1000 * 60 * 120, // 2 hours
});

// ─── Embedding Utilities ──────────────────────────────────────────────────────

/**
 * Generates a text embedding vector.
 * Embeddings are optional; when unavailable we fall back to entity matching only.
 */
async function generateEmbedding(text) {
  // Groq-first deployment: skip Gemini embedding calls to avoid broken Gemini dependency.
  return null;
}

/**
 * Cosine similarity between two embedding vectors.
 * Returns 0–1, where 1 = identical.
 */
function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;

  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot  += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }

  const magnitude = Math.sqrt(magA) * Math.sqrt(magB);
  return magnitude === 0 ? 0 : dot / magnitude;
}

// ─── Entity Extraction (Lightweight) ─────────────────────────────────────────

/**
 * Extracts simple named entities from text.
 * Looks for: capitalized words (length > 2), quoted strings, numbers with units.
 */
function extractEntities(text) {
  if (!text) return [];
  const entities = new Set();

  // Capitalized proper nouns (length > 2, not at sentence start after .)
  const capitalMatches = text.match(/(?<![.!?]\s)(?<!\. )[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]+)*/g) || [];
  capitalMatches.forEach(e => entities.add(e.toLowerCase()));

  // Quoted strings
  const quotedMatches = text.match(/"([^"]{2,30})"/g) || [];
  quotedMatches.forEach(e => entities.add(e.replace(/"/g, '').toLowerCase()));

  // Technical terms (camelCase, ALL_CAPS)
  const techMatches = text.match(/\b[A-Z]{2,}\b|\b[a-z]+[A-Z][a-zA-Z]+\b/g) || [];
  techMatches.forEach(e => entities.add(e.toLowerCase()));

  return [...entities].filter(e => e.length > 2 && e.length < 50).slice(0, 20);
}

/**
 * Computes Jaccard similarity between two entity arrays (0–1).
 */
function entityOverlapScore(entitiesA, entitiesB) {
  if (!entitiesA?.length || !entitiesB?.length) return 0;
  const setA = new Set(entitiesA);
  const setB = new Set(entitiesB);
  const intersection = [...setA].filter(e => setB.has(e)).length;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

// ─── Scoring Formula ──────────────────────────────────────────────────────────

/**
 * Computes relevance score for a memory object against the current context.
 *
 * score = 0.50 × cosine_similarity  (embeddings)
 *       + 0.25 × recency_weight
 *       + 0.15 × entity_overlap
 *       + 0.10 × intent_continuity
 */
function scoreMemory(memory, currentEmbedding, currentEntities, currentIntent, now = Date.now()) {
  // 1. Vector similarity (most important)
  const embeddingScore = cosineSimilarity(currentEmbedding, memory.embedding);

  // 2. Recency weight: exponential decay over 30 minutes
  const ageMs = now - (memory.timestamp || 0);
  const recencyScore = Math.exp(-ageMs / (1000 * 60 * 30)); // half-life = 30min

  // 3. Entity overlap (Jaccard)
  const entityScore = entityOverlapScore(currentEntities, memory.entities || []);

  // 4. Intent continuity: same primaryIntent = 1.0, else 0
  const intentScore = (memory.intent?.primaryIntent === currentIntent?.primaryIntent) ? 1.0 : 0.0;

  // Weighted combination
  const finalScore =
    0.50 * embeddingScore +
    0.25 * recencyScore   +
    0.15 * entityScore    +
    0.10 * intentScore;

  return { finalScore, embeddingScore, recencyScore, entityScore, intentScore };
}

// ─── Session Memory Access ────────────────────────────────────────────────────

function getSessionMemories(sessionId) {
  return sessionStore.get(sessionId) || [];
}

function setSessionMemories(sessionId, memories) {
  sessionStore.set(sessionId, memories);
}

// ─── Rolling Summary Generation ───────────────────────────────────────────────

// ─── Layer Sizes ──────────────────────────────────────────────────────────────

const RAW_LAST_TURNS = 6;  // Layer 1: always inject this many raw turns verbatim
const SEMANTIC_TOP_K  = 3; // Layer 3: max semantically-retrieved older memories

const SUMMARY_SYSTEM_PROMPT = `You are a precise conversation summarizer.
Given a sequence of dialogue turns, produce a COMPACT summary in ≤120 words.
Focus on: key topics discussed, key facts established, user preferences, and ongoing tasks.
Output plain text only. No lists, no headings.`;

async function generateRollingSummary(turns) {
  if (!turns?.length) return '';

  const turnsText = turns
    .map(m => `User: ${m.userQuery}\nAssistant: ${m.rawResponse || m.modelSummary}`)
    .join('\n\n');

  const summary = await groqCompleteText({
    prompt: `${SUMMARY_SYSTEM_PROMPT}\n\nConversation:\n${turnsText}\n\nSummary:`,
    maxTokens: 200,
    timeout: 5000,
  });

  if (summary) return summary;
  return turns.slice(-3).map(m => m.modelSummary).join(' ').slice(0, 400);
}

// ─── Turn Summarization ───────────────────────────────────────────────────────

async function summarizeTurn(query, responseText) {
  const truncatedResponse = responseText.slice(0, 1500);
  const summary = await groqCompleteText({
    prompt: `Summarize this Q&A exchange in <=80 words for use as a memory context snippet. Plain text only.\n\nQ: ${query}\nA: ${truncatedResponse}\n\nSummary:`,
    maxTokens: 120,
    timeout: 3000,
  });
  return summary || responseText.slice(0, 120);
}

// ─── Main API ─────────────────────────────────────────────────────────────────

/**
 * Retrieves semantically relevant memories for the current query.
 * Returns up to 3 most relevant non-recent memories.
 *
 * @param {string} userId
 * @param {string} sessionId
 * @param {string} currentQuery
 * @param {Object} intentPayload  - From intentAnalyzer
 * @returns {Promise<{relevantMemories, rollingSummary, rawLastTurns}>}
 */
async function retrieveRelevantMemory(userId, sessionId, currentQuery, intentPayload = {}, options = {}) {
  const {
    skipSemantic = false,
    skipRollingSummary = false,
    maxRawTurns = RAW_LAST_TURNS,
  } = options;

  const allMemories = getSessionMemories(sessionId);

  // ── LAYER 1: Recent raw turns ─────────────────────────────────────────────
  const rawCap = Math.max(0, Math.min(maxRawTurns, RAW_LAST_TURNS));
  const rawLastTurns = rawCap > 0 ? allMemories.slice(-rawCap) : [];

  // ── LAYER 3: Semantic retrieval on OLDER memories ─────────────────────────
  const olderMemories = allMemories.slice(0, -RAW_LAST_TURNS);

  console.log(`[MemoryManager] Session ${sessionId}: total=${allMemories.length}, rawLastTurns=${rawLastTurns.length}, olderForSemantics=${olderMemories.length}`);

  if (olderMemories.length === 0 || skipSemantic) {
    console.log(`[MemoryManager] No older memories to score. Returning rawLastTurns only.`);
    return {
      relevantMemories: [],
      rollingSummary: '',
      rawLastTurns,
    };
  }

  // Generate embedding for current query
  const currentEmbedding = await generateEmbedding(currentQuery);
  const currentEntities  = extractEntities(currentQuery);
  const now = Date.now();

  // Score all older memories
  const scored = olderMemories.map(memory => ({
    memory,
    ...scoreMemory(memory, currentEmbedding, currentEntities, intentPayload, now),
  }));

  // Sort by relevance, take top SEMANTIC_TOP_K
  const relevantMemories = scored
    .sort((a, b) => b.finalScore - a.finalScore)
    .slice(0, SEMANTIC_TOP_K)
    .filter(s => s.finalScore > 0.10)
    .map(s => s.memory);

  console.log(`[MemoryManager] Semantic retrieval: ${relevantMemories.length} relevant memories found (threshold >0.10).`);
  if (relevantMemories.length > 0) {
    relevantMemories.forEach((m, i) => {
      console.log(`  [Memory ${i+1}] query="${m.userQuery?.slice(0,60)}" summary="${m.modelSummary?.slice(0,80)}"`);
    });
  }

  // ── LAYER 2: Rolling summary for turns older than the sliding window ───────
  const summaryTurns = allMemories.slice(0, Math.max(0, allMemories.length - RAW_LAST_TURNS));
  const rollingSummary = !skipRollingSummary && summaryTurns.length >= 3
    ? await generateRollingSummary(summaryTurns)
    : '';

  if (rollingSummary) {
    console.log(`[MemoryManager] Rolling summary generated (${rollingSummary.length} chars).`);
  }

  return { relevantMemories, rollingSummary, rawLastTurns };
}

/**
 * Saves a completed dialogue turn to the session memory.
 * Generates embedding and summary asynchronously.
 *
 * @param {string} userId
 * @param {string} sessionId
 * @param {Object} turn - { query, responseText, intentPayload }
 */
async function saveTurn(userId, sessionId, { query, responseText, intentPayload }) {
  // These are non-blocking — we don't await them in the request path
  const [embedding, summary] = await Promise.all([
    generateEmbedding(query),
    summarizeTurn(query, responseText),
  ]);

  const memory = {
    userId,
    sessionId,
    turnIndex: Date.now(),
    userQuery: query,
    // Layer 1: store raw assistant response text so recent turns inject verbatim
    rawResponse: responseText.slice(0, 2000),
    modelSummary: summary,
    entities: extractEntities(query + ' ' + responseText.slice(0, 500)),
    embedding,
    intent: intentPayload,
    timestamp: Date.now(),
  };

  console.log(`[MemoryManager] Saving turn for session ${sessionId}: query="${query?.slice(0,60)}", responseLen=${responseText?.length || 0}`);

  const existing = getSessionMemories(sessionId);

  // Keep max 30 turns per session
  const updated = [...existing, memory].slice(-30);
  setSessionMemories(sessionId, updated);
}

/**
 * Returns a compact history payload (last 3 turns) for prompt injection.
 * Truncates text to conserve tokens.
 */
/**
 * Returns the last N raw turns as { q, text } pairs.
 * Prefers raw response text over the compressed summary — this is the
 * Layer 1 fallback for prompt construction when rawLastTurns is not passed.
 */
function getCompactHistory(sessionId, maxLength = 1200, maxTurns = RAW_LAST_TURNS) {
  const memories = getSessionMemories(sessionId);
  const limit = Math.max(0, Math.min(maxTurns, RAW_LAST_TURNS));
  return memories.slice(-limit).map(m => ({
    q: m.userQuery,
    text: (m.rawResponse || m.modelSummary || '').slice(0, maxLength),
  }));
}

module.exports = {
  retrieveRelevantMemory,
  saveTurn,
  getCompactHistory,
  generateEmbedding,
  extractEntities,
};
