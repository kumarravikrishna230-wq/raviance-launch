const groq = require('../providers/groq');
const keyManager = require('./keyManager');
const { LRUCache } = require('lru-cache');
const PQueue = require('p-queue').default;

// Initialize Cache
const cache = new LRUCache({
  max: parseInt(process.env.CACHE_MAX_ITEMS) || 500,
  ttl: 1000 * 60 * 60 // 1 hour
});

// Initialize Queue to limit concurrency (e.g., max 20 simultaneous API calls)
const queue = new PQueue({ concurrency: 20 });

/**
 * Robust AI adapter with Caching, Queueing, and Groq-first execution.
 */

async function answer({ query, sources, systemPrompt, isChat, onDelta, history, finalPrompt, image = null, mimeType = 'image/jpeg', useGrounding }) {
  const sourcesKey = (sources || [])
    .slice(0, 12)
    .map((s) => `${s?.url || ''}|${s?.title || ''}`)
    .join('||');
  const promptKey = (systemPrompt || '').slice(0, 200);
  const historyKey = JSON.stringify((history || []).slice(-4));
  const cacheKey = `ai:${isChat ? 'chat' : 'search'}:${query}:${sourcesKey}:${promptKey}:${historyKey}`;

  const cachedResponse = cache.get(cacheKey);
  if (cachedResponse) {
    console.log('[AIAdapter] Serving from cache:', cacheKey);
    if (typeof onDelta === 'function') {
      onDelta(cachedResponse);
    }
    return;
  }

  return queue.add(async () => {
    let fullText = '';
    const wrappedOnDelta = (delta) => {
      fullText += delta || '';
      if (typeof onDelta === 'function') {
        onDelta(delta);
      }
    };

    const groqKey = keyManager.getNextKey('groq') || process.env.GROQ_API_KEY;

    if (!groqKey) {
      throw new Error('No Groq API key configured.');
    }

    console.log('=== USING GROQ ONLY ===');

    await groq.answer({
      query,
      sources,
      systemPrompt,
      isChat,
      onDelta: wrappedOnDelta,
      history,
      apiKey: groqKey,
      finalPrompt,
      image,
      mimeType
    });

    cache.set(cacheKey, fullText);
    return;
  });
}

module.exports = { answer };
