const groq = require('./groq');
const gemini = require('./gemini');

async function answer({ query, sources, deep, systemPrompt, isChat, onDelta, history, apiKey, finalPrompt, image = null, mimeType = 'image/jpeg', useGrounding }) {
  try {
    return await groq.answer({ query, sources, systemPrompt, isChat, onDelta, history, apiKey, finalPrompt });
  } catch (err) {
    console.warn(`[AI Router] Groq failed: ${err.message}`);
    return gemini.answer({ query, sources, systemPrompt, isChat, onDelta, history, apiKey, finalPrompt, image, mimeType, useGrounding });
  }
}

module.exports = { answer };
