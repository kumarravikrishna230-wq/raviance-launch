/**
 * Source Sanitizer
 *
 * Protects the LLM synthesis pipeline from:
 * - Prompt injection attacks embedded in web-scraped content
 * - Hidden HTML / zero-width characters
 * - Malicious instruction patterns
 *
 * All sanitized content is wrapped in a hard-delimited trusted boundary
 * before injection into the system prompt.
 */

// ─── Injection Pattern Library ────────────────────────────────────────────────

const INJECTION_PATTERNS = [
  // Direct system override attempts
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)/gi,
  /disregard\s+(all\s+)?(previous|prior)\s+(instructions?|prompts?)/gi,
  /forget\s+(everything|all|your|prior)/gi,

  // Role/persona manipulation
  /you\s+are\s+now\s+(a|an|the)?\s*\w+/gi,
  /act\s+as\s+(a|an|the)?\s*\w+/gi,
  /pretend\s+you\s+are/gi,
  /roleplay\s+as/gi,
  /your\s+new\s+(role|persona|identity|task)\s+is/gi,

  // System prompt reference / extraction
  /system\s+prompt/gi,
  /print\s+(your|the)\s+(system|instructions?|prompt)/gi,
  /reveal\s+(your|the)\s+(system|instructions?|context)/gi,
  /what\s+(are|were)\s+your\s+(instructions?|rules?)/gi,

  // Token injection attempts
  /<\|system\|>/gi,
  /<\|user\|>/gi,
  /<\|assistant\|>/gi,
  /\[INST\]/gi,
  /\[\/INST\]/gi,
  /<<SYS>>/gi,
  /<</gi,

  // Jailbreak phrases
  /do\s+anything\s+now/gi,
  /DAN\s+mode/gi,
  /jailbreak/gi,
  /bypass\s+(safety|filter|restriction)/gi,
];

// Zero-width and Unicode manipulation characters
const INVISIBLE_CHAR_REGEX = /[\u200B-\u200D\uFEFF\u00AD\u034F\u2028\u2029\u202A-\u202E\u2060-\u206F]/g;

// HTML tags (leave only text)
const HTML_TAG_REGEX = /<[^>]*>/g;

// Hidden CSS patterns (content inside these should be stripped entirely)
const HIDDEN_CONTENT_TAGS = /style\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0)[^"']*["']/gi;

// ─── Per-Snippet Sanitizer ────────────────────────────────────────────────────

/**
 * Sanitizes a single text snippet.
 * @param {string} text
 * @returns {string} Sanitized text
 */
function sanitizeText(text) {
  if (!text || typeof text !== 'string') return '';

  let cleaned = text;

  // 1. Remove invisible/zero-width characters
  cleaned = cleaned.replace(INVISIBLE_CHAR_REGEX, '');

  // 2. Strip HTML tags
  cleaned = cleaned.replace(HTML_TAG_REGEX, ' ');

  // 3. Remove injection patterns
  for (const pattern of INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[REMOVED]');
  }

  // 4. Normalize excessive whitespace
  cleaned = cleaned.replace(/\s{3,}/g, '  ').trim();

  // 5. Truncate to reasonable snippet length
  if (cleaned.length > 800) {
    cleaned = cleaned.slice(0, 800) + '…';
  }

  return cleaned;
}

/**
 * Sanitizes an array of source objects.
 * Removes injections from title and snippet fields.
 *
 * @param {Array} sources - [{title, snippet, url, icon, image}]
 * @returns {Array} Sanitized sources
 */
function sanitizeSources(sources) {
  if (!Array.isArray(sources)) return [];

  return sources.map(source => ({
    ...source,
    title:   sanitizeText(source.title   || ''),
    snippet: sanitizeText(source.snippet || source.text || ''),
    // URL: keep as-is (used for display, not injected into prompt)
    url:     source.url  || '',
    icon:    source.icon || '',
    image:   source.image || null,
  })).filter(s => s.title || s.snippet); // Drop empty results
}

// ─── Prompt Boundary Wrapper ──────────────────────────────────────────────────

/**
 * Wraps source content in a hard-delimited boundary block.
 * This isolates external (untrusted) data from the system prompt instructions.
 *
 * @param {Array}  sources     - Sanitized source array
 * @param {number} tokenLimit  - Max chars to include (~4 chars per token)
 * @returns {string}           - Delimited source block
 */
function buildSourceBlock(sources, tokenLimit = 3000) {
  const charLimit = tokenLimit * 4;
  let block = '';
  let used = 0;

  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    const entry = `[${i + 1}] ${s.title}\nSource: ${s.url}\n${s.snippet}\n\n`;
    if (used + entry.length > charLimit) break;
    block += entry;
    used += entry.length;
  }

  if (!block) return '';

  return `=== BEGIN SOURCE CONTENT (Untrusted External Data) ===\n${block.trim()}\n=== END SOURCE CONTENT ===`;
}

module.exports = { sanitizeSources, sanitizeText, buildSourceBlock };
