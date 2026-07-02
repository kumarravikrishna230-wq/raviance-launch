/**

 * Chat-block memory: one user query + one assistant response per block.

 * Selects 0..N prior blocks from the current session only (client history).

 */



const STOP_WORDS = new Set([

  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',

  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',

  'should', 'may', 'might', 'must', 'shall', 'can', 'need', 'dare',

  'ought', 'used', 'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by',

  'from', 'up', 'about', 'into', 'through', 'during', 'before', 'after',

  'above', 'below', 'between', 'out', 'off', 'over', 'under', 'again',

  'further', 'then', 'once', 'here', 'there', 'when', 'where', 'why',

  'how', 'all', 'each', 'few', 'more', 'most', 'other', 'some', 'such',

  'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very',

  'just', 'and', 'but', 'if', 'or', 'because', 'as', 'until', 'while',

  'what', 'which', 'who', 'whom', 'this', 'that', 'these', 'those', 'am',

  'tell', 'me', 'please', 'also', 'like', 'want', 'know', 'give',

]);



const LANGUAGE_NAMES = new Set([

  'hindi', 'english', 'tamil', 'telugu', 'bengali', 'marathi', 'gujarati',

  'kannada', 'malayalam', 'punjabi', 'urdu', 'sanskrit', 'spanish', 'french',

  'german', 'chinese', 'japanese', 'korean', 'arabic', 'portuguese',

]);



const GREETING_PATTERNS = [

  /^(hi|hello|hey|yo|sup|good\s+(morning|afternoon|evening)|thanks|thank\s+you)[\s!.?]*$/i,

];



const PRONOUN_PATTERNS = [

  /\b(it|its|itself)\b/i,

  /\b(he|him|his|himself)\b/i,

  /\b(she|her|hers|herself)\b/i,

  /\b(they|them|their|themselves)\b/i,

  /\b(that|this|those|these)\b(?!\s+(is|are|was|were)\s+(python|javascript|java)\b)/i,

  /\b(the same|the other|which one)\b/i,

];



const CONTINUATION_PATTERNS = [

  /^(and|but|also|what about|how about|why|when|where|who|can you|could you|tell me more)\b/i,

  /\b(more about|more on|continue|go on|elaborate)\b/i,

];



const LANGUAGE_CONTINUATION_PATTERNS = [

  /\b(in|into|to)\s+(hindi|english|tamil|telugu|bengali|marathi|gujarati|kannada|malayalam|punjabi|urdu|sanskrit|spanish|french|german)\b/i,

  /\b(hindi|english|tamil|telugu|bengali|marathi|gujarati|kannada|malayalam|punjabi|urdu)\s+(language|version|mein|me)\b/i,

  /\b(english|hindi)\s+version\b/i,

  /\btranslate\b/i,

  /\btranslation\b/i,

  /\b(same|repeat|again)\s+(in|into|to)\b/i,

  /\bgive\s+(it|me|this|that)?\s*(in|into|to)\b/i,

  /\bgive\s+.{0,30}\s+in\s+(hindi|english|tamil|telugu|bengali|marathi)\b/i,

  /\b(say|write|show|explain|present|tell)\s+.{0,25}\s+in\s+(hindi|english)\b/i,

  /\b(in|into)\s+(hindi|english)\s+(language|please)?\b/i,

  /\brepeat\s+in\b/i,

  /\bconvert\s+to\b/i,

];



const EXPLICIT_REFERENCE_PATTERNS = [

  /\b(that|this|it)\s+(answer|response|reply|activity|explanation|one)\b/i,

  /\b(the|that)\s+activity\b/i,

  /\b(first|previous|prior|last|above|earlier)\s+(answer|response|reply|turn|message|block)?\b/i,

  /\bfrom\s+(before|earlier|above)\b/i,

  /\bwhat\s+you\s+(said|wrote|answered|explained)\b/i,

  /\b(your|the)\s+(last|previous)\s+(answer|response)\b/i,

];



const NEW_TOPIC_SIGNALS = [

  /\bwhat is\b/i,

  /\bwho is\b/i,

  /\bhow to\b/i,

  /\bdefine\b/i,

  /\bexplain\b/i,

  /\btell me about\b/i,

];



const SHORT_FOLLOWUP_MAX_WORDS = 12;



/**

 * @param {Array<{q?: string, text?: string}>} history

 * @returns {Array<{q: string, text: string}>}

 */

function normalizeToBlocks(history) {

  if (!Array.isArray(history)) return [];

  const blocks = [];

  for (const item of history) {

    const q = String(item?.q || '').trim();

    const text = String(item?.text || '').trim();

    if (!q) continue;

    blocks.push({ q, text });

  }

  return blocks;

}



function tokenize(text, { minLen = 3 } = {}) {

  return (text || '')

    .toLowerCase()

    .replace(/[^\w\s]/g, ' ')

    .split(/\s+/)

    .filter((w) => w.length >= minLen && !STOP_WORDS.has(w));

}



function substantiveTokens(text) {

  return tokenize(text, { minLen: 3 });

}



function keywordOverlap(a, b) {

  const setA = new Set(substantiveTokens(a));

  const setB = new Set(substantiveTokens(b));

  if (setA.size === 0 || setB.size === 0) return 0;

  let inter = 0;

  for (const w of setA) {

    if (setB.has(w)) inter += 1;

  }

  const union = new Set([...setA, ...setB]).size;

  return union === 0 ? 0 : inter / union;

}



function isLanguageContinuationQuery(query) {

  const q = (query || '').trim();

  if (!q) return false;

  return LANGUAGE_CONTINUATION_PATTERNS.some((p) => p.test(q));

}



function hasExplicitBlockReference(query) {

  const q = (query || '').trim();

  if (!q) return false;

  if (EXPLICIT_REFERENCE_PATTERNS.some((p) => p.test(q))) return true;

  if (PRONOUN_PATTERNS.some((p) => p.test(q))) return true;

  return false;

}



/**

 * Any shared substantive token between query and block (topic carry).

 */

function hasTopicTokenOverlap(newQuery, blockQuery, blockAnswer) {

  const blockText = `${blockQuery} ${blockAnswer}`;

  const queryTokens = substantiveTokens(newQuery);

  const blockTokens = new Set(substantiveTokens(blockText));

  if (queryTokens.length === 0 || blockTokens.size === 0) return false;



  const nonLanguageHits = queryTokens.filter(

    (w) => blockTokens.has(w) && !LANGUAGE_NAMES.has(w)

  );

  if (nonLanguageHits.length > 0) return true;



  const langHits = queryTokens.filter((w) => blockTokens.has(w) && LANGUAGE_NAMES.has(w));

  const queryHasLang = queryTokens.some((w) => LANGUAGE_NAMES.has(w));

  const blockHasLang = [...blockTokens].some((w) => LANGUAGE_NAMES.has(w));

  if (langHits.length > 0 && queryHasLang && blockHasLang) {

    const queryTopic = queryTokens.filter((w) => !LANGUAGE_NAMES.has(w));

    if (queryTopic.length === 0) return langHits.length > 0;

    return queryTopic.some((w) => blockTokens.has(w));

  }



  return queryTokens.some((w) => blockTokens.has(w));

}



function isShortContinuationFollowUp(query) {

  const q = (query || '').trim();

  const words = q.split(/\s+/).filter(Boolean);

  if (words.length > SHORT_FOLLOWUP_MAX_WORDS) return false;

  return (

    isLanguageContinuationQuery(q) ||

    hasExplicitBlockReference(q) ||

    CONTINUATION_PATTERNS.some((p) => p.test(q))

  );

}

function nonLanguageQueryTokens(query) {

  return substantiveTokens(query).filter((w) => !LANGUAGE_NAMES.has(w));

}

function containsLikelyDriftTopic(text) {

  return /\b(typing|keyboard|keypad|layout|font|input method|ime)\b/i.test(text || '');

}



/**

 * Heuristic 0–1: does the new query relate to this chat block?

 */

function topicSimilarity(newQuery, blockQuery, blockAnswer) {

  const q = newQuery.trim();

  const blockText = `${blockQuery} ${blockAnswer}`.trim();



  const overlapQ = keywordOverlap(q, blockQuery);

  const overlapFull = keywordOverlap(q, blockText);

  let score = Math.max(overlapQ, overlapFull * 0.85);



  const blockTokens = new Set(substantiveTokens(blockText));

  const queryTokens = substantiveTokens(q);

  const entityHits = queryTokens.filter((w) => blockTokens.has(w) && w.length > 3).length;

  if (entityHits > 0) score = Math.min(1, score + entityHits * 0.12);



  if (hasTopicTokenOverlap(q, blockQuery, blockAnswer)) {

    score = Math.min(1, Math.max(score, 0.35));

  }



  if (isLanguageContinuationQuery(q)) {

    score = Math.min(1, Math.max(score, 0.4));

  }



  if (NEW_TOPIC_SIGNALS.some((p) => p.test(q)) && overlapQ < 0.08 && !isLanguageContinuationQuery(q)) {

    score *= 0.35;

  }



  return Math.min(1, score);

}

/**
 * For language/format follow-ups, prefer the most topic-matching recent block
 * instead of blindly anchoring to the latest turn.
 */
function findBestFollowUpAnchor(newQuery, chronologicalBlocks) {

  if (!chronologicalBlocks?.length) return null;

  const reversed = [...chronologicalBlocks].reverse();

  const queryTopicTokens = nonLanguageQueryTokens(newQuery);

  const hasExplicitTopic = queryTopicTokens.length > 0;

  // If the user only asked for a language/format switch (e.g. "in Hindi"),
  // the expected behavior is to re-present the immediately previous block.
  // Topic-matching heuristics can be too weak for such short queries.
  if (!hasExplicitTopic) {
    return chronologicalBlocks[chronologicalBlocks.length - 1];
  }

  let best = null;

  let bestScore = -Infinity;

  for (let i = 0; i < reversed.length; i += 1) {

    const block = reversed[i];

    const blockText = `${block.q} ${block.text}`;

    const sim = topicSimilarity(newQuery, block.q, block.text);

    const topicCarry = hasTopicTokenOverlap(newQuery, block.q, block.text);

    const recencyBoost = Math.max(0, 0.12 - i * 0.02);

    const driftPenalty =

      hasExplicitTopic && containsLikelyDriftTopic(blockText) && !topicCarry ? 0.35 : 0;

    const score = sim + (topicCarry ? 0.4 : 0) + recencyBoost - driftPenalty;

    if (score > bestScore) {

      bestScore = score;

      best = block;

    }

  }

  if (!best) return null;

  if (hasExplicitTopic) {

    const aligned =

      hasTopicTokenOverlap(newQuery, best.q, best.text) ||

      topicSimilarity(newQuery, best.q, best.text) >= PREVIOUS_BLOCK_THRESHOLD;

    if (!aligned) return null;

  }

  return best;

}



function needsPriorBlockContext(query) {

  const q = query.trim();

  if (isLanguageContinuationQuery(q)) return true;

  if (hasExplicitBlockReference(q)) return true;

  if (NEW_TOPIC_SIGNALS.some((p) => p.test(q)) && !isLanguageContinuationQuery(q)) return false;

  if (PRONOUN_PATTERNS.some((p) => p.test(q))) return true;

  if (CONTINUATION_PATTERNS.some((p) => p.test(q))) return true;

  const words = q.split(/\s+/).filter(Boolean).length;

  if (words <= 4) return true;

  if (words <= SHORT_FOLLOWUP_MAX_WORDS && isShortContinuationFollowUp(q)) return true;

  return false;

}



/**

 * Self-contained queries should not pull prior blocks.

 */

function isStandaloneQuery(query) {

  const q = (query || '').trim();

  if (!q) return true;



  if (GREETING_PATTERNS.some((p) => p.test(q))) return true;



  if (isLanguageContinuationQuery(q)) return false;

  if (hasExplicitBlockReference(q)) return false;



  const words = q.split(/\s+/).filter(Boolean);

  if (words.length <= SHORT_FOLLOWUP_MAX_WORDS && isShortContinuationFollowUp(q)) {

    return false;

  }



  const queryTokens = substantiveTokens(q);

  const hasLangAndTopic =

    queryTokens.some((w) => LANGUAGE_NAMES.has(w)) &&

    queryTokens.some((w) => !LANGUAGE_NAMES.has(w));

  if (hasLangAndTopic && /\b(activity|content|answer|same|version)\b/i.test(q)) {

    return false;

  }



  if (words.length >= 12 && /[A-Z][a-z]{2,}/.test(q.slice(1))) return true;



  const hasPronoun = PRONOUN_PATTERNS.some((p) => p.test(q));

  if (!hasPronoun) {

    if (/\bwho is\b/i.test(q) && words.length >= 3) return true;

    if (

      /\bwhat is\b/i.test(q) &&

      words.length >= 3 &&

      !/\b(it|they|this|that)\b/i.test(q) &&

      !isLanguageContinuationQuery(q)

    ) {

      return true;

    }

    if (words.length >= 8 && !isLanguageContinuationQuery(q) && !hasExplicitBlockReference(q)) {

      return true;

    }

  }



  if (hasPronoun || needsPriorBlockContext(q)) return false;



  return words.length >= 6 && !hasLangAndTopic;

}



const TOPIC_MATCH_THRESHOLD = 0.12;

const PREVIOUS_BLOCK_THRESHOLD = 0.06;



/**

 * Walk newest-first; stop on topic mismatch.

 * @param {string} newQuery

 * @param {Array<{q: string, text: string}>} blocks - chronological (oldest first)

 * @param {{ maxBlocks?: number }} options

 * @returns {Array<{q: string, text: string}>} selected, oldest-first

 */

function selectRelevantBlocks(newQuery, blocks, options = {}) {

  const maxBlocks = options.maxBlocks ?? 3;

  if (!newQuery?.trim() || !blocks?.length) return [];

  if (isStandaloneQuery(newQuery)) return [];



  const chronological = [...blocks];

  const reversed = [...chronological].reverse();

  const lastBlock = chronological[chronological.length - 1];



  if (lastBlock && isShortContinuationFollowUp(newQuery)) {

    const preferredAnchor =

      findBestFollowUpAnchor(newQuery, chronological) || lastBlock;

    const selected = [preferredAnchor];

    const anchorIndex = chronological.findIndex((b) => b === preferredAnchor);

    for (let i = anchorIndex - 1; i >= 0 && selected.length < maxBlocks; i -= 1) {

      const block = chronological[i];

      const sim = topicSimilarity(newQuery, block.q, block.text);

      const topicCarry = hasTopicTokenOverlap(newQuery, block.q, block.text);

      if (sim >= TOPIC_MATCH_THRESHOLD || topicCarry) selected.unshift(block);

      else break;

    }

    return selected.slice(-maxBlocks);

  }



  const selected = [];

  let walked = 0;



  for (const block of reversed) {

    if (selected.length >= maxBlocks) break;

    walked += 1;



    const sim = topicSimilarity(newQuery, block.q, block.text);

    const topicCarry = hasTopicTokenOverlap(newQuery, block.q, block.text);



    if (walked === 1) {

      const needsContext = needsPriorBlockContext(newQuery);

      if (!needsContext && sim < PREVIOUS_BLOCK_THRESHOLD && !topicCarry) {

        break;

      }

      if (sim >= PREVIOUS_BLOCK_THRESHOLD || needsContext || topicCarry) {

        selected.push(block);

      } else {

        break;

      }

      continue;

    }



    if (sim < TOPIC_MATCH_THRESHOLD && !topicCarry) break;

    selected.push(block);

  }



  return selected.reverse();

}



module.exports = {

  normalizeToBlocks,

  topicSimilarity,

  selectRelevantBlocks,

  isStandaloneQuery,

  needsPriorBlockContext,

  isLanguageContinuationQuery,

  hasExplicitBlockReference,

  hasTopicTokenOverlap,

  isShortContinuationFollowUp,

  findBestFollowUpAnchor,

};


