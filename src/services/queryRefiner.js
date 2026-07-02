const { groqCompleteText } = require('./groqClient');

// ─── Ambiguity Scoring ────────────────────────────────────────────────────────

const PRONOUN_PATTERNS = [
  /\b(it|its|itself)\b/i,
  /\b(he|him|his|himself)\b/i,
  /\b(she|her|hers|herself)\b/i,
  /\b(they|them|their|themselves)\b/i,
  /\b(that|this|those|these)\b/i,
  /\b(there|here|the one|that thing|the same|the other)\b/i,
  /\b(which one|how about|what about|and also|also that|do the same)\b/i,
];

const CONTINUATION_PATTERNS = [
  /^(and|but|also|what about|how about|why|when|where|can you|could you)\b/i,
  /\?$/,  // ends with question mark — likely follow-up
];

/**
 * Computes a 0–N ambiguity score for a query.
 * 0 = fully self-contained, ≥1 = has implicit dependencies.
 */
function computeAmbiguityScore(query, history = []) {
  if (!query?.trim()) return 0;

  const q = query.trim();
  // If it's a common casual/conversational phrase, it's not an ambiguous search query, it's just chat.
  const CASUAL_PATTERNS = /^(hi|hello|hey|whats up|what's up|how are you|thanks|thank you|bye|good morning|lol|haha|ok|okay|yes|no|sure|yep|yup|cool|great|awesome)\b/i;
  if (CASUAL_PATTERNS.test(q)) return 0;

  if (history.length === 0) return 0;  // No context = nothing to be ambiguous about

  let score = 0;

  // Short queries with no noun-like content are highly ambiguous
  const wordCount = q.split(/\s+/).length;
  if (wordCount <= 3) score += 1;

  // Pronoun references
  for (const pattern of PRONOUN_PATTERNS) {
    if (pattern.test(q)) {
      score += 1;
      break; // Only count once for pronouns
    }
  }

  // Continuation patterns (starts with conjunction or is very short)
  for (const pattern of CONTINUATION_PATTERNS) {
    if (pattern.test(q)) {
      score += 0.5;
      break;
    }
  }

  // Lacks any capitalized noun or named entity
  const hasNamedEntity = /[A-Z][a-z]{2,}/.test(q.slice(1)); // skip first char
  if (!hasNamedEntity && wordCount <= 6) score += 0.5;

  return score;
}

// ─── Fast Context Carry-Forward ───────────────────────────────────────────────

/**
 * Simple context injection when ambiguity is low.
 * Appends the last discussed subject to the query.
 */
function fastCarryForward(query, history) {
  // Extract the most recent query for context
  const lastTurn = history[history.length - 1];
  if (!lastTurn?.q) return query;

  // Extract potential subject from last query (first 4 words)
  const lastSubject = lastTurn.q.trim().split(/\s+/).slice(0, 4).join(' ');

  // Check if current query already contains the last subject
  if (query.toLowerCase().includes(lastSubject.toLowerCase().slice(0, 10))) {
    return query; // Already self-contained enough
  }

  return `${query} (regarding: ${lastSubject})`;
}

// ─── LLM-Based Query Reconstruction ──────────────────────────────────────────

const REFINE_SYSTEM_PROMPT = `You are a Query Reconstruction Expert for a semantic search engine.

Given a conversation history and a current user query that may contain implicit references (pronouns, ellipsis, vague references), reconstruct the query to be FULLY SELF-CONTAINED.

RULES:
1. Resolve all pronouns: "it" → the actual subject, "he" → the person's name, etc.
2. Expand ellipsis: "and in blue?" → "What does [product] look like in blue?"
3. Carry forward implicit context: "how much?" → "[Product from last turn] price"
4. Return ONLY the reconstructed search query. No explanations. No punctuation changes.
5. If the query is already self-contained, return it EXACTLY as-is.
6. Maximum 20 words in output.`;

async function llmRefineQuery(query, history = [], rollingSummary = '') {
  const historyText = history
    .slice(-4)
    .map(m => `User: ${m.q}\nAssistant: ${(m.text || '').slice(0, 200)}`)
    .join('\n\n');

  const contextBlock = [
    rollingSummary ? `Conversation summary: ${rollingSummary}` : '',
    historyText ? `Recent turns:\n${historyText}` : '',
  ].filter(Boolean).join('\n\n');

  try {
    const refined = await groqCompleteText({
      prompt: `${REFINE_SYSTEM_PROMPT}\n\n${contextBlock}\n\nCurrent query: "${query}"\n\nReconstructed query:`,
      maxTokens: 60,
      timeout: 4000,
    });
    if (!refined || refined.length < 3) return query;
    return refined.replace(/^["']|["']$/g, '').trim();
  } catch {
    return query;
  }
}

// ─── Main Export ──────────────────────────────────────────────────────────────

/**
 * Refines a user query for optimal web search.
 * Uses fast heuristics to detect ambiguity. Escalates to LLM only when needed.
 *
 * @param {string} query          - Raw user query
 * @param {Array}  history        - Recent dialogue turns [{q, text}]
 * @param {string} rollingSummary - Compressed summary of older conversation turns
 * @returns {Promise<{resolved: string, wasRefined: boolean, ambiguityScore: number}>}
 */
async function refineQuery(query, history = [], rollingSummary = '', topic = null) {
  const trimmed = query?.trim();
  if (!trimmed) return { resolved: '', wasRefined: false, ambiguityScore: 0 };

  const ambiguityScore = computeAmbiguityScore(trimmed, history);

  let resolved = trimmed;
  let method = 'none';
  let wasRefined = false;

  // Score 0.5 — mild ambiguity, use fast carry-forward (no LLM cost)
  if (ambiguityScore > 0 && ambiguityScore < 1) {
    resolved = fastCarryForward(trimmed, history);
    wasRefined = true;
    method = 'carry-forward';
  } else if (ambiguityScore >= 1) {
    resolved = await llmRefineQuery(trimmed, history, rollingSummary);
    wasRefined = resolved !== trimmed;
    method = 'llm';
  }

  if (topic && topic !== 'All') {
    if (topic === 'Academics' && /question paper|mock paper|exam/i.test(resolved)) {
      resolved = `${resolved} educational mock papers`;
      wasRefined = true;
    } else {
      resolved = `${resolved} ${topic}`;
      wasRefined = true;
    }
  } else if (/question paper/i.test(resolved)) {
    resolved = `${resolved} mock papers educational`;
    wasRefined = true;
  }

  return { resolved, wasRefined, ambiguityScore, method };
}

module.exports = { refineQuery, computeAmbiguityScore };
