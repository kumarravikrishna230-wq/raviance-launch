const Exa = require('exa-js').default;
const axios = require('axios');
const cheerio = require('cheerio');

async function extractImage(url) {
  try {
    const res = await axios.get(url, {
      timeout: 2500,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    const $ = cheerio.load(res.data);
    return $('meta[property="og:image"]').attr('content')
      || $('meta[name="twitter:image"]').attr('content')
      || null;
  } catch (error) {
    return null;
  }
}

async function exaSearch(query, numResults = 3) {
  if (!process.env.EXA_API_KEY) {
    throw new Error('EXA_API_KEY missing');
  }
  const exa = new Exa(process.env.EXA_API_KEY);

  const result = await exa.searchAndContents(query, {
    type: 'auto',
    numResults: Math.max(1, Number(numResults) || 3),
    contents: {
      text: {
        maxCharacters: 2000
      }
    }
  });

  const results = result.results || [];
  const images = await Promise.all(results.map((r) => extractImage(r.url)));

  return results.map((r, index) => ({
    title: r.title,
    url: r.url,
    text: r.text,
    image: images[index],
    icon: `https://www.google.com/s2/favicons?sz=64&domain=${new URL(r.url).hostname}`
  }));
}

module.exports = { exaSearch };
