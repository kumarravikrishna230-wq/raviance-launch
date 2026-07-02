/**
 * Dynamic Token Budget Allocator
 *
 * Computes token budget ratios per intent payload + context modifiers.
 * All ratios sum to 1.0. The calling layer multiplies by the total
 * available token window (e.g., 32k) to get absolute limits.
 */

// ─── Base Profiles per Primary Intent ────────────────────────────────────────

const BASE_PROFILES = {
  research:        { system: 0.12, sources: 0.45, history: 0.18, memory: 0.25 },
  coding:          { system: 0.20, sources: 0.28, history: 0.30, memory: 0.22 },
  comparison:      { system: 0.12, sources: 0.48, history: 0.18, memory: 0.22 },
  casual:          { system: 0.25, sources: 0.02, history: 0.55, memory: 0.18 },
  planning:        { system: 0.18, sources: 0.30, history: 0.30, memory: 0.22 },
  shopping:        { system: 0.15, sources: 0.45, history: 0.20, memory: 0.20 },
  entertainment:   { system: 0.22, sources: 0.10, history: 0.48, memory: 0.20 },
  gaming:          { system: 0.22, sources: 0.15, history: 0.45, memory: 0.18 },
  learning:        { system: 0.15, sources: 0.40, history: 0.22, memory: 0.23 },
  'image-related': { system: 0.18, sources: 0.25, history: 0.30, memory: 0.27 },
  search:          { system: 0.14, sources: 0.42, history: 0.22, memory: 0.22 },
};

const DEFAULT_PROFILE = { system: 0.15, sources: 0.38, history: 0.25, memory: 0.22 };

// ─── Normalize ratios to sum to 1.0 ──────────────────────────────────────────

function normalize(profile) {
  const total = Object.values(profile).reduce((s, v) => s + v, 0);
  if (total === 0 || Math.abs(total - 1.0) < 0.001) return { ...profile };
  const result = {};
  for (const key of Object.keys(profile)) {
    result[key] = profile[key] / total;
  }
  return result;
}

// ─── Blend Multiple Intent Profiles ──────────────────────────────────────────

function blendProfiles(intentPayload) {
  const { primaryIntent, secondaryIntents = [], weights = {} } = intentPayload;
  const allIntents = [primaryIntent, ...secondaryIntents];

  const blended = { system: 0, sources: 0, history: 0, memory: 0 };
  const totalWeight = allIntents.reduce((s, i) => s + (weights[i] || 0), 0);

  for (const intent of allIntents) {
    const profile = BASE_PROFILES[intent] || DEFAULT_PROFILE;
    const weight = totalWeight > 0 ? (weights[intent] || 0) / totalWeight : 1 / allIntents.length;

    for (const key of Object.keys(blended)) {
      blended[key] += profile[key] * weight;
    }
  }

  return normalize(blended);
}

// ─── Context Modifier Adjustments ────────────────────────────────────────────

/**
 * Applies context-aware modifiers to the blended profile.
 *
 * @param {Object} profile      - Blended base profile
 * @param {Object} ctx          - Context descriptor
 * @param {number} ctx.sourceCount     - Number of retrieved sources
 * @param {number} ctx.turnCount       - Total conversation turns so far
 * @param {boolean} ctx.hasRollingSummary - If there's a compressed rolling summary
 */
function applyModifiers(profile, ctx = {}) {
  const { sourceCount = 0, turnCount = 0, hasRollingSummary = false } = ctx;
  const modified = { ...profile };

  // High source density: shift toward sources, reduce history
  if (sourceCount > 8) {
    modified.sources = Math.min(0.60, modified.sources + 0.08);
    modified.history = Math.max(0.05, modified.history - 0.05);
    modified.memory  = Math.max(0.05, modified.memory  - 0.03);
  }

  // Long conversation: shift toward memory (we have rolling summaries)
  if (turnCount > 6) {
    modified.memory  = Math.min(0.35, modified.memory  + 0.08);
    modified.sources = Math.max(0.10, modified.sources - 0.05);
    modified.history = Math.max(0.10, modified.history - 0.03);
  }

  // Rolling summary present: memory is already compressed, can reduce budget
  if (hasRollingSummary) {
    modified.memory  = Math.max(0.10, modified.memory  - 0.05);
    modified.sources = modified.sources + 0.03;
    modified.history = modified.history + 0.02;
  }

  return normalize(modified);
}

// ─── Absolute Token Limits ────────────────────────────────────────────────────

const TOTAL_TOKEN_WINDOW = 8000; // Conservative safe window for all providers

/**
 * Converts ratio profile to absolute token limits.
 *
 * @param {Object} profile - Normalized ratio profile
 * @param {number} totalWindow - Total token budget (default 8000)
 * @returns {Object} Absolute token limits per slot
 */
function toAbsoluteLimits(profile, totalWindow = TOTAL_TOKEN_WINDOW) {
  return {
    system:  Math.floor(profile.system  * totalWindow),
    sources: Math.floor(profile.sources * totalWindow),
    history: Math.floor(profile.history * totalWindow),
    memory:  Math.floor(profile.memory  * totalWindow),
    total:   totalWindow,
  };
}

// ─── Main Export ──────────────────────────────────────────────────────────────

/**
 * Computes dynamic token budget for a request.
 *
 * @param {Object} intentPayload - From intentAnalyzer.classifyIntent()
 * @param {Object} context       - { sourceCount, turnCount, hasRollingSummary }
 * @returns {Object}             - { ratios, limits }
 */
function computeBudget(intentPayload, context = {}) {
  const blended  = blendProfiles(intentPayload);
  const adjusted = applyModifiers(blended, context);
  const limits   = toAbsoluteLimits(adjusted);

  return {
    ratios: adjusted,
    limits,
    intentProfile: intentPayload.primaryIntent,
  };
}

/**
 * Truncates a text array to fit within a token budget.
 * Very rough estimate: 1 token ≈ 4 characters.
 */
function truncateToTokens(items, tokenLimit, getTextFn = (x) => String(x)) {
  const charLimit = tokenLimit * 4;
  let used = 0;
  const result = [];

  for (const item of items) {
    const text = getTextFn(item);
    if (used + text.length > charLimit) break;
    result.push(item);
    used += text.length;
  }

  return result;
}

module.exports = { computeBudget, truncateToTokens, TOTAL_TOKEN_WINDOW };
