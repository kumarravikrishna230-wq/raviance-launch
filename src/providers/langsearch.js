const axios = require('axios');
const cheerio = require('cheerio');

async function search(query, count = 6, freshness = 'day') {
  const apiKey = process.env.LANGSEARCH_API_KEY;
  
  // Strategy 1: LangSearch API
  if (apiKey) {
    try {
      const r = await axios.post('https://api.langsearch.com/v1/web-search', { 
        query, 
        count, 
        freshness: freshness || 'day' 
      }, {
        headers: { 'Authorization': `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json' },
        timeout: 10000
      });
      const data = r.data.value || r.data.data || r.data.results || r.data.hits;
      if (data && data.length > 0) {
        return data.map(h => ({ title: h.name || h.title, snippet: h.snippet, url: h.url }));
      }
    } catch (e) {
      console.warn('LangSearch API failed:', e.message);
    }
  }

  // Strategy 2: DDG Lite Scraper (Unblockable & Fresher)
  try {
    const response = await axios.post('https://lite.duckduckgo.com/lite/', `q=${encodeURIComponent(query)}`, {
      headers: { 
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      timeout: 10000
    });
    
    const $ = cheerio.load(response.data);
    const results = [];
    
    $('tr').each((i, el) => {
      const titleEl = $(el).find('td.result-snippet');
      if (titleEl.length > 0) {
         // The snippet is usually the text here, the title is in the previous row.
         // Lite DDG is tricky. A simpler fallback: just grab all links and snippets.
      }
    });

    // An easier extraction for DDG Lite:
    const links = $('.result-link');
    const snippets = $('.result-snippet');
    for (let i = 0; i < Math.min(count, links.length); i++) {
       const title = $(links[i]).text().trim();
       const url = $(links[i]).attr('href');
       const snippet = $(snippets[i]).text().trim();
       if (title && url) results.push({ title, snippet, url });
    }

    if (results.length > 0) return results;
  } catch (e) {
    console.warn('DDG Lite Scraper failed');
  }

  // Strategy 3: DuckDuckGo Fallback
  try {
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const response = await axios.get(searchUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
      timeout: 10000
    });
    const $ = cheerio.load(response.data);
    const results = [];
    $('.result').each((i, el) => {
      if (i >= count) return false;
      const title = $(el).find('.result__a').text().trim();
      const snippet = $(el).find('.result__snippet').text().trim();
      let url = $(el).find('.result__a').attr('href');
      if (url && url.includes('uddg=')) {
        try { url = decodeURIComponent(url.split('uddg=')[1].split('&')[0]); } catch (e) {}
      }
      if (title && snippet && url) results.push({ title, snippet, url });
    });
    if (results.length > 0) return results;
  } catch (e) {}

  return [];
}

module.exports = { search };
