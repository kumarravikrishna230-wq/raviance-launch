const axios = require('axios');

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

async function answer({ query, sources, deep }) {
  if (!OPENAI_API_KEY || process.env.FAKE_AI === 'true') {
    // fallback mock
    const answer = `(OpenAI-mock) Short answer: ${query}`;
    const summary = `Short summary: ${query}`;
    return { answer, summary, provider: 'openai-mock', raw: null };
  }

  const system = `You are a helpful assistant. Use the provided sources to answer the user's query. Provide a direct answer and a short 2-3 line summary.`;
  const context = sources.map((s,i) => `${i+1}. ${s.title} - ${s.snippet} (${s.url})`).join('\n');
  const userPrompt = `Query: ${query}\n\nSources:\n${context}\n\nRespond with JSON: {"answer": "...", "summary": "..."}`;

  const resp = await axios.post(OPENAI_URL, {
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userPrompt }
    ],
    max_tokens: deep ? 800 : 250
  }, {
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}` }
  });

  const content = resp.data.choices && resp.data.choices[0] && resp.data.choices[0].message && resp.data.choices[0].message.content;
  let parsed = {};
  try { parsed = JSON.parse(content); } catch (e) {
    // fallback: try to extract text
    parsed.answer = content;
    parsed.summary = '';
  }

  return { answer: parsed.answer || '', summary: parsed.summary || '', provider: 'openai', raw: resp.data };
}

module.exports = { answer };
