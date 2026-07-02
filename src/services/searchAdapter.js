const Langsearch = require('../providers/langsearch');
const axios = require('axios');
const cheerio = require('cheerio');

const DEFAULT_COUNT = 6;
const DEEP_COUNT = 12;

async function extractImage(url) {
  try {
    const res = await axios.get(url, { timeout: 2000, headers: { 'User-Agent': 'Mozilla/5.0' } });
    const $ = cheerio.load(res.data);
    const ogImage = $('meta[property="og:image"]').attr('content') || $('meta[name="twitter:image"]').attr('content');
    return ogImage || null;
  } catch (e) {
    return null;
  }
}

async function search(query, deep = false, customCount) {
  const fallbackCount = deep ? DEEP_COUNT : DEFAULT_COUNT;
  const count = Number(customCount) > 0 ? Number(customCount) : fallbackCount;
  
  try {
    const results = await Langsearch.search(query, count);
    if (results && results.length > 0) {
      
      // Concurrently fetch images for the top 4 results
      const topResults = results.slice(0, 4);
      const imagePromises = topResults.map(r => extractImage(r.url));
      const extractedImages = await Promise.allSettled(imagePromises);

      return results.map((r, i) => {
        let hostname = 'verified-source.com';
        try {
          if (r.url && r.url.startsWith('http')) {
            const urlObj = new URL(r.url);
            hostname = urlObj.hostname;
          }
        } catch (e) {}
        
        let imageUrl = null;
        if (i < 4 && extractedImages[i].status === 'fulfilled') {
          imageUrl = extractedImages[i].value;
        }
        
        return { 
          title: r.title || 'Untitled Source', 
          snippet: r.snippet || 'No snippet available', 
          url: r.url || '#',
          icon: `https://www.google.com/s2/favicons?sz=64&domain=${hostname}`,
          image: imageUrl
        };
      });
    }
  } catch (e) {
    console.error('SEARCH_ADAPTER_ERROR:', e.message);
  }
  return []; 
}

module.exports = { search };
