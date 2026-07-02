const aiAdapter = require('./aiAdapter');
const { buildGroundingInstruction } = require('./groundingValidator');
const { isCodingQuery } = require('./codingIntent');
const chatBlockMemory = require('./chatBlockMemory');

// ─── Formatting Guidelines Per Intent ────────────────────────────────────────

function blendFormattingInstructions() {
  return '';
}

// ─── Prompt Section Builders ─────────────────────────────────────────────────

/**
 * Builds the RECENT CONVERSATION section (Layer 1).
 * Uses rawLastTurns (raw memory objects) when available.
 * Falls back to the history array passed from the frontend.
 * Raw turns are preferred — they contain full untruncated responses.
 *
 * @param {Array} rawLastTurns   - Memory objects from memoryManager (have .rawResponse)
 * @param {Array} history        - Frontend-passed [{q, text}] fallback (last 8 turns)
 * @param {number} maxTextChars  - Max chars per assistant turn (default 1500)
 */
function buildRecentConversationSection(rawLastTurns = [], history = [], maxTextChars = 1500) {
  const fromMemory = (rawLastTurns || []).map(m => ({
    q: m.userQuery || '',
    text: (m.rawResponse || m.modelSummary || '').slice(0, maxTextChars),
  }));
  const fromClient = (history || []).map(m => ({
    q: m.q || '',
    text: (m.text || '').slice(0, maxTextChars),
  }));

  // Client-selected blocks win; server raw turns only when client sent nothing
  const turns = fromClient.length > 0 ? fromClient : fromMemory;

  if (turns.length === 0) return '';

  const lines = turns.map(t => `User: ${t.q}\nAssistant: ${t.text}`).join('\n\n');
  const continuationNote = `LANGUAGE / FORMAT FOLLOW-UPS: If the user asks for the same content in another language or format (e.g. "in Hindi", "in English", "translate", "give it in Hindi"), translate or re-present the topic from the prior Assistant message above. Do NOT search for or discuss unrelated topics (e.g. "Hindi typing", keyboard layouts, or dictionary definitions of a single word like "activity").`;

  return `--- RECENT CONVERSATION ---
Only use this section if it directly helps answer the current user question. The current question always takes priority; ignore unrelated prior topics.
${continuationNote}

${lines}
--- END RECENT CONVERSATION ---`;
}

/**
 * Builds the LONG-TERM MEMORIES section (Layer 3).
 */
function buildLongTermMemoriesSection(memories = []) {
  if (memories.length === 0) return '';

  const lines = memories
    .map((m, idx) => `- Memory [${idx + 1}]: "${m.modelSummary}" (Topics: ${(m.entities || []).join(', ')})`)
    .join('\n');
  return `--- RELEVANT LONG-TERM MEMORIES ---\n${lines}\n--- END RELEVANT LONG-TERM MEMORIES ---`;
}

/**
 * Builds the SESSION SUMMARY section (Layer 2).
 */
function buildSessionSummarySection(rollingSummary = '') {
  if (!rollingSummary) return '';
  return `--- SESSION SUMMARY ---\n${rollingSummary}\n--- END SESSION SUMMARY ---`;
}

// ─── Main Streaming API ───────────────────────────────────────────────────────

/**
 * Assembles the 5-part prompt in strict order and streams the synthesis response.
 *
 * PROMPT ORDER (mandatory):
 *   1. System Instructions   (formatting + grounding + writing rules)
 *   2. Session Summary       (Layer 2 — rolling compression of older turns)
 *   3. Long-Term Memories    (Layer 3 — semantically retrieved older context)
 *   4. Recent Conversation   (Layer 1 — last 4–8 raw dialogue turns verbatim)
 *   5. Current User Message  (the current refined query)
 *
 * @param {Object}   params
 * @param {string}   params.query           - Refined self-contained query
 * @param {Array}    params.sources         - Sanitized, grounding-validated sources
 * @param {Object}   params.intentPayload   - Intent payload from intentAnalyzer
 * @param {Array}    params.memories        - Semantically relevant past memories (Layer 3)
 * @param {string}   params.rollingSummary  - Conversation history summary (Layer 2)
 * @param {Array}    params.rawLastTurns    - Raw memory objects for recent turns (Layer 1)
 * @param {Array}    params.history         - Frontend fallback [{q, text}] (Layer 1 fallback)
 * @param {Function} params.onDelta         - Streaming callback for text chunks
 * @returns {Promise<void>}
 */
async function streamResponse({
  query,
  sources,
  intentPayload,
  memories = [],
  rollingSummary = '',
  rawLastTurns = [],
  history = [],
  topic = null,
  image = null,
  mimeType = 'image/jpeg',
  onDelta
}) {
  const isChat = intentPayload.primaryIntent === 'casual' && !intentPayload.requiresSearch;

  const systemSection = blendFormattingInstructions(intentPayload, topic, query);

  // ── SECTION 1.5: Retrieved Sources Context ──────────────────────────────────
  const context = (sources || [])
    .filter(s => s.title !== 'Related Image' && s.url !== '#')
    .map((s, i) => `[${i + 1}] ${s.title}: ${s.snippet || s.text || ''}`)
    .join('\n\n');
  const sourcesSection = context ? `[SOURCES]\n${context}` : '';

  // ── SECTION 2: Session Summary (Layer 2) ─────────────────────────────────────
  const summarySection = buildSessionSummarySection(rollingSummary);

  // ── SECTION 3: Long-Term Memories (Layer 3) ──────────────────────────────────
  const memoriesSection = buildLongTermMemoriesSection(memories);

  // ── SECTION 4: Recent Conversation (Layer 1) ─────────────────────────────────
  const recentConvSection = buildRecentConversationSection(rawLastTurns, history);

  // ── SECTION 5: Current User Message ──────────────────────────────────────────
  const userSection = `User question: ${query}`;

  // ── Final Prompt Assembly (strict ordering) ───────────────────────────────────
  const finalPrompt = [
    systemSection,
    sourcesSection,
    summarySection,
    memoriesSection,
    recentConvSection,
    userSection,
  ].filter(Boolean).join('\n\n');

  // ── Debug Logging ─────────────────────────────────────────────────────────────
  const estimatedTokens = Math.ceil(finalPrompt.length / 4);
  console.log(`[ResponseBuilder] Prompt sections built:`);
  console.log(`  1-system:   ${systemSection.length} chars`);
  console.log(`  2-summary:  ${summarySection.length} chars`);
  console.log(`  3-memories: ${memoriesSection.length} chars`);
  console.log(`  4-recent:   ${recentConvSection.length} chars  (rawTurns=${rawLastTurns.length}, historyFallback=${history.length})`);
  console.log(`  5-query:    ${userSection.length} chars`);
  console.log(`  TOTAL: ${finalPrompt.length} chars (~${estimatedTokens} tokens)`);

  // ── Stream via AIAdapter ───────────────────────────────────────────────────────
  await aiAdapter.answer({
    query,
    sources,
    systemPrompt: '',
    isChat,
    history,                       // kept for cache-key generation only
    finalPrompt,                   // PRIMARY: providers use this verbatim
    image,
    mimeType,
    onDelta,
  });
}

module.exports = {
  streamResponse,
  blendFormattingInstructions
};
