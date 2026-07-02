const { randomUUID } = require('crypto');

// ─── Log Level Control ────────────────────────────────────────────────────────

const IS_PROD = process.env.NODE_ENV === 'production';
const LOG_LEVEL = process.env.LOG_LEVEL || 'info'; // 'debug' | 'info' | 'warn' | 'error'

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

function shouldLog(level) {
  return LEVELS[level] >= LEVELS[LOG_LEVEL];
}

// ─── Structured Log Emitter ───────────────────────────────────────────────────

function emit(level, event, payload) {
  if (!shouldLog(level)) return;

  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...payload,
  };

  // In production, could pipe to DataDog / CloudWatch / Pino transport
  // For now: structured JSON to stdout
  if (IS_PROD) {
    process.stdout.write(JSON.stringify(entry) + '\n');
  } else {
    // Dev: colored, human-readable
    const color = level === 'error' ? '\x1b[31m'
      : level === 'warn'  ? '\x1b[33m'
      : level === 'info'  ? '\x1b[36m'
      : '\x1b[90m'; // debug = gray
    const reset = '\x1b[0m';
    const tag = `${color}[${level.toUpperCase()}][${event}]${reset}`;
    console.log(tag, JSON.stringify(payload));
  }
}

// ─── Trace Context ────────────────────────────────────────────────────────────

/**
 * Creates a new trace context for a request.
 * Pass { traceId } to all subsequent log calls for correlation.
 */
function startTrace({ userId, sessionId, rawQuery }) {
  const traceId = randomUUID().slice(0, 8); // Short 8-char trace ID
  const startTime = Date.now();

  emit('info', 'trace.start', { traceId, userId, sessionId, rawQuery: rawQuery?.slice(0, 100) });

  return {
    traceId,
    startTime,
    userId,
    sessionId,
  };
}

// ─── Structured Event Loggers ─────────────────────────────────────────────────

function logIntentClassified(trace, intentPayload, latencyMs) {
  emit('info', 'intent.classified', {
    traceId: trace.traceId,
    primaryIntent:    intentPayload.primaryIntent,
    secondaryIntents: intentPayload.secondaryIntents,
    confidence:       intentPayload.confidence,
    suggestedFormat:  intentPayload.suggestedFormat,
    requiresSearch:   intentPayload.requiresSearch,
    source:           intentPayload.source,
    latencyMs,
  });
}

function logQueryRefined(trace, { original, resolved, wasRefined, ambiguityScore, method }) {
  emit('info', 'query.refined', {
    traceId: trace.traceId,
    original:       original?.slice(0, 120),
    resolved:       resolved?.slice(0, 120),
    wasRefined,
    ambiguityScore,
    method: method || 'none',
  });
}

function logMemoryRetrieved(trace, { memoriesFound, rollingSummaryLength, latencyMs }) {
  emit('info', 'memory.retrieved', {
    traceId: trace.traceId,
    memoriesFound,
    rollingSummaryLength: rollingSummaryLength || 0,
    latencyMs,
  });
}

function logSearchCompleted(trace, { provider, sourceCount, latencyMs, fallbackUsed }) {
  emit('info', 'search.completed', {
    traceId: trace.traceId,
    provider,
    sourceCount,
    latencyMs,
    fallbackUsed,
  });
}

function logGroundingValidated(trace, { sourcesKept, sourcesDropped, avgConfidence, latencyMs }) {
  emit('info', 'grounding.validated', {
    traceId: trace.traceId,
    sourcesKept,
    sourcesDropped,
    avgConfidence: avgConfidence?.toFixed(3),
    latencyMs,
  });
}

function logImagesEnriched(trace, { imagesFound, scoringMethod, latencyMs }) {
  emit('info', 'images.enriched', {
    traceId: trace.traceId,
    imagesFound,
    scoringMethod,
    latencyMs,
  });
}

function logStreamCompleted(trace, { totalLatencyMs, tokenBudget }) {
  emit('info', 'stream.completed', {
    traceId: trace.traceId,
    totalLatencyMs,
    intentProfile: tokenBudget?.intentProfile,
    budgetRatios:  tokenBudget?.ratios,
  });
}

function logError(trace, stage, err) {
  emit('error', 'error', {
    traceId: trace?.traceId || 'unknown',
    stage,
    error:   err?.message || String(err),
    stack:   IS_PROD ? undefined : err?.stack?.slice(0, 500),
  });
}

function logWarn(trace, event, payload) {
  emit('warn', event, { traceId: trace?.traceId, ...payload });
}

function logDebug(trace, event, payload) {
  emit('debug', event, { traceId: trace?.traceId, ...payload });
}

// ─── Request Timing Utility ───────────────────────────────────────────────────

function since(startMs) {
  return Date.now() - startMs;
}

module.exports = {
  startTrace,
  logIntentClassified,
  logQueryRefined,
  logMemoryRetrieved,
  logSearchCompleted,
  logGroundingValidated,
  logImagesEnriched,
  logStreamCompleted,
  logError,
  logWarn,
  logDebug,
  since,
};
