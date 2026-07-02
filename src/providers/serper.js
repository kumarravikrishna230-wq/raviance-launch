const axios = require('axios');

const SERPER_API_KEY = process.env.SERPER_API_KEY;
const BASE = 'https://google.serper.dev/search';

async function search(query, count = 6) {
  if (!SERPER_API_KEY) throw new Error('SERPER_API_KEY not configured');

  const resp = await axios.post(BASE, { q: query }, {
    headers: { 'X-API-KEY': SERPER_API_KEY }
  });

  // Serper returns organic results under resp.data.organic
  const organic = resp.data.organic || [];
  return organic.slice(0, count).map(o => ({
    title: o.title || o.link || '',
    snippet: o.snippet || o.description || '',
    url: o.link || o.source || ''
  }));
}

module.exports = { search };
