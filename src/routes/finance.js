const express = require('express');
const router = express.Router();
const axios = require('axios');
const langsearch = require('../providers/langsearch');
const { LRUCache } = require('lru-cache');

// Cache stock quotes for 10 seconds
const quoteCache = new LRUCache({
  max: 100,
  ttl: 1000 * 10 // 10 seconds
});

const twelvedataCache = new LRUCache({
  max: 300,
  ttl: 1000 * 15 // 15 seconds
});
const TWELVEDATA_MIN_INTERVAL_MS = 1200;
const FINNHUB_MIN_INTERVAL_MS = 400;

router.get('/news', async (req, res) => {
  try {
    const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    const query = `Indian stock market news Nifty Sensex live updates ${today}`;
    const newsData = await langsearch.search(query, 6, 'day');
    
    const formattedNews = newsData.map(source => ({
      title: source.title.replace(/ - .*/, ''),
      details: source.snippet || source.description || '',
      url: source.url,
      time: 'Live Update'
    })).slice(0, 5);

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.json(formattedNews);
  } catch (err) {
    res.status(500).json({ error: 'Failed to synthesize news' });
  }
});

router.get('/news/:symbol', async (req, res) => {
  try {
    const { symbol } = req.params;
    console.log(`Fetching specific news/sentiment for ${symbol}...`);
    
    const query = `${symbol} stock asset price news analysis live updates`;
    const newsData = await langsearch.search(query, 5, 'day');
    
    const formattedNews = newsData.map(source => {
      // Logic for sentiment tag
      const text = (source.title + ' ' + (source.snippet || '')).toLowerCase();
      let tag = 'ANALYSIS';
      if (text.includes('bullish') || text.includes('surge') || text.includes('jump') || text.includes('up')) tag = 'BULLISH';
      if (text.includes('bearish') || text.includes('fall') || text.includes('drop') || text.includes('down')) tag = 'BEARISH';

      return {
        title: source.title,
        details: source.snippet || source.description || '',
        url: source.url,
        tag: tag,
        time: 'Today'
      };
    });

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.json(formattedNews);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch asset news' });
  }
});

router.get('/quote', async (req, res) => {
  const { symbol } = req.query;
  if (!symbol) {
    return res.status(400).json({ error: 'Symbol is required' });
  }

  // Return cached data if available
  const cached = quoteCache.get(symbol);
  if (cached) {
    console.log(`Returning cached quote for ${symbol}`);
    return res.json(cached);
  }

  try {
    const token = process.env.FINNHUB_API_KEY;
    if (!token) {
      console.error('FINNHUB_API_KEY is not configured');
      return res.status(500).json({ error: 'FINNHUB_API_KEY is not configured on the backend' });
    }

    let finnhubSymbol = symbol;
    if (symbol === 'GOLD' || symbol === 'GLD') finnhubSymbol = 'GLD';
    if (symbol === 'SILVER' || symbol === 'SLV') finnhubSymbol = 'SLV';
    if (symbol === 'BTC') finnhubSymbol = 'BINANCE:BTCUSDT';

    if (!global.finnhubQueue) global.finnhubQueue = Promise.resolve();

    const requestTask = async () => {
      const now = Date.now();
      const waitMs = Math.max(0, FINNHUB_MIN_INTERVAL_MS - (now - (global.finnhubLastRequestTime || 0)));
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }

      const response = await axios.get(`https://finnhub.io/api/v1/quote?symbol=${finnhubSymbol}&token=${token}`, { timeout: 12000 });
      global.finnhubLastRequestTime = Date.now();
      return response;
    };

    const response = await (global.finnhubQueue = global.finnhubQueue.then(requestTask, requestTask));
    
    const data = response.data;
    if (!data || data.c === 0 || data.c === null) {
      throw new Error(`Empty data from provider for ${symbol}`);
    }

    const enrichedData = {
      price: data.c,
      change: data.d,
      percentChange: data.dp,
      high: data.h,
      low: data.l,
      open: data.o,
      prevClose: data.pc,
      source: "Finnhub",
      confidence: 100,
      lastUpdated: new Date().toISOString()
    };

    // Cache the result
    quoteCache.set(symbol, enrichedData);
    res.json(enrichedData);
  } catch (err) {
    console.error(`Error fetching quote for ${symbol}:`, err.message);
    
    // Fallback 1: Return stale data from global cache
    if (!global.staleQuoteCache) global.staleQuoteCache = new Map();
    const stale = global.staleQuoteCache.get(symbol);
    
    if (stale) {
      console.log(`API failed for ${symbol}, returning stale data`);
      return res.json({ ...stale, confidence: 40, isStale: true });
    }

    // Fallback 2: Ultimate placeholders so the UI never shows 502
    const placeholders = {
      'GLD': 215.40, 'SLV': 28.50, 'BTC': 65430, 'AAPL': 189.20, 'TSLA': 175.40,
      'MSFT': 420.10, 'AMZN': 185.30, 'GOOGL': 172.50, 'NVDA': 890.20, 'META': 485.10
    };

    return res.json({
      price: placeholders[symbol] || 100.00,
      change: 0,
      percentChange: 0,
      source: "Offline/Fallback",
      isFallback: true,
      lastUpdated: new Date().toISOString()
    });
  }
});

// Generic TwelveData API Proxy
router.get('/twelvedata/*', async (req, res) => {
  const endpoint = req.params[0];
  const apiKey = process.env.TWELVEDATA_API_KEY || process.env.VITE_TWELVEDATA_KEY;
  
  if (!apiKey) {
    console.error('TwelveData API key is not configured on backend.');
    return res.status(500).json({ error: 'TwelveData API key is not configured on the backend' });
  }

  const cacheKey = `${endpoint}?${new URLSearchParams(req.query).toString()}`;
  const cached = twelvedataCache.get(cacheKey);
  if (cached) {
    console.log(`Returning cached TwelveData response for ${cacheKey}`);
    return res.json(cached);
  }

  if (!global.twelvedataQueue) global.twelvedataQueue = Promise.resolve();

  const requestTask = async () => {
    const now = Date.now();
    const waitMs = Math.max(0, TWELVEDATA_MIN_INTERVAL_MS - (now - (global.twelvedataLastRequestTime || 0)));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    const response = await axios.get(`https://api.twelvedata.com/${endpoint}`, {
      params: {
        ...req.query,
        apikey: apiKey
      },
      timeout: 12000,
    });

    global.twelvedataLastRequestTime = Date.now();
    return response;
  };

  try {
    const response = await (global.twelvedataQueue = global.twelvedataQueue.then(requestTask, requestTask));
    const responseData = response.data;
    twelvedataCache.set(cacheKey, responseData);
    if (!global.staleTwelvedataCache) global.staleTwelvedataCache = new Map();
    global.staleTwelvedataCache.set(cacheKey, responseData);
    res.json(responseData);
  } catch (err) {
    console.error(`TwelveData proxy error for /${endpoint}:`, err.message);

    const stale = global.staleTwelvedataCache?.get(cacheKey);
    if (stale) {
      console.log(`Returning stale TwelveData data for ${cacheKey}`);
      return res.json({ ...stale, isStale: true });
    }

    const statusCode = err.response?.status || 500;
    const errorMessage = err.response?.data?.message || err.response?.data || err.message;
    return res.status(statusCode).json({ error: errorMessage });
  }
});



// Update stale cache whenever we get fresh data
router.use((req, res, next) => {
  const oldJson = res.json;
  res.json = function(data) {
    if (req.path === '/quote' && data && !data.error && data.price !== undefined) {
      if (!global.staleQuoteCache) global.staleQuoteCache = new Map();
      global.staleQuoteCache.set(req.query.symbol, data);
    }
    return oldJson.apply(res, arguments);
  };
  next();
});

module.exports = router;
