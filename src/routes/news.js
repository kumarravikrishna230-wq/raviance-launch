const express = require('express');
const router = express.Router();
const axios = require("axios");
const requestQueue = require('../services/requestQueue');
const { PLAN_CONFIG, normalizePlan } = require('../config/plans');
const usageStore = require('../services/usageStore');
const { exaSearch } = require('../services/exaSearch');
const discoverService = require('../services/discoverService');

const CURRENTS_API_KEY = process.env.CURRENTS_API_KEY;
const CURRENTS_API_URL = process.env.CURRENTS_API_URL || 'https://api.currentsapi.services/v1/search';

const newsCache = new Map();
const CACHE_TTL = 30 * 60 * 1000; // 30 mins cache


const crypto = require('crypto');

// No more RSS parsing needed

function normalizeTitle(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 80);
}

function deduplicateNews(articles) {
  const seen = new Set();
  
  return articles.filter(article => {
    // Combine normalized title + URL for dedup key
    const normalizedTitle = normalizeTitle(article.title);
    const urlKey = article.url ? article.url.split('?')[0].split('#')[0].toLowerCase() : '';
    
    const key = `${normalizedTitle}:${urlKey}`;
    
    if (seen.has(key)) {
      console.log(`[NewsRoute] Filtered duplicate: ${article.title}`);
      return false;
    }
    
    seen.add(key);
    return true;
  });
}

function limitPerSource(articles, maxPerSource = 2) {
  const sourceCount = {};
  
  return articles.filter(article => {
    const source = article.source || 'Unknown';
    sourceCount[source] = (sourceCount[source] || 0) + 1;
    
    if (sourceCount[source] > maxPerSource) {
      console.log(`[NewsRoute] Source limit reached for ${source}`);
      return false;
    }
    
    return true;
  });
}

function normalizeArticle(a) {
  // Extract a cleaner source name from the URL or author
  let sourceName = a.author || "Global News";
  if (!a.author && a.url) {
    try {
      const hostname = new URL(a.url).hostname.replace('www.', '');
      sourceName = hostname.charAt(0).toUpperCase() + hostname.slice(1);
    } catch (e) {
      sourceName = "Currents API";
    }
  }

  return {
    title: a.title,
    description: a.description || a.summary || '',
    url: a.url || a.link,
    image: a.image || a.image_url || null,
    source: sourceName,
    publishedAt: a.published
  };
}


async function fetchCurrentsNewsWithRetry(category = 'Top', maxRetries = 2) {
  if (!CURRENTS_API_KEY) {
    console.warn("[NewsRoute] No CURRENTS_API_KEY found.");
    return [];
  }
  
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      if (attempt > 0) {
        // Add delay before retry (exponential backoff)
        const delayMs = Math.min(1000 * Math.pow(2, attempt - 1), 5000);
        console.log(`[NewsRoute] Retry attempt ${attempt}, waiting ${delayMs}ms...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }

      console.log(`[NewsRoute] Fetching Currents API (attempt ${attempt + 1})...`);
      
      // Fetch both to ensure strong India focus
      const [indiaRes, globalRes] = await Promise.all([
        axios.get(CURRENTS_API_URL, {
          params: { apiKey: CURRENTS_API_KEY, country: 'IN', language: 'en' },
          timeout: 8000
        }).catch(err => {
          console.log(`[NewsRoute] India fetch failed: ${err.message}`);
          return { data: { news: [] } };
        }),
        axios.get(CURRENTS_API_URL, {
          params: { apiKey: CURRENTS_API_KEY, keywords: "AI OR technology OR finance", language: 'en' },
          timeout: 8000
        }).catch(err => {
          console.log(`[NewsRoute] Global fetch failed: ${err.message}`);
          return { data: { news: [] } };
        })
      ]);

      let articles = [...(indiaRes.data.news || []), ...(globalRes.data.news || [])];
      console.log("[NewsRoute] Total raw articles fetched from Currents:", articles.length);

      if (articles.length === 0 && attempt < maxRetries - 1) {
        console.log("[NewsRoute] No articles returned, retrying...");
        continue;
      }

      // 1. Normalize
      articles = articles.map(normalizeArticle);

      // 2. Remove Duplicates (smart dedup)
      articles = deduplicateNews(articles);

      // 3. Limit per source to avoid spam
      articles = limitPerSource(articles, 2);

      // 4. Filter transcripts, broken items, and NO IMAGE articles
      articles = articles.filter(a => 
        a.title && 
        a.url && 
        a.image && a.image.startsWith("http") &&
        !a.title.toLowerCase().includes("transcript")
      );

      // 5. Sort by date and boost India News to top
      articles.sort((a, b) => {
        const aIndia = a.title.toLowerCase().includes("india") ? 1 : 0;
        const bIndia = b.title.toLowerCase().includes("india") ? 1 : 0;
        if (aIndia !== bIndia) return bIndia - aIndia;
        return new Date(b.publishedAt) - new Date(a.publishedAt);
      });

      return articles.slice(0, 40);
    } catch (err) {
      console.error(`[NewsRoute] Currents fetch error (attempt ${attempt + 1}):`, err.response?.status, err.message);
      if (attempt === maxRetries - 1) {
        console.error("[NewsRoute] All Currents retry attempts exhausted");
        return [];
      }
    }
  }
  
  return [];
}

async function fetchFreeNewsAPI(category = 'Top') {
  const FREENEWS_API_KEY = process.env.FREENEWS_API_KEY;
  const FREENEWS_API_URL = process.env.FREENEWS_API_URL;
  
  if (!FREENEWS_API_KEY || !FREENEWS_API_URL) {
    console.warn("[NewsRoute] FreeNews API credentials missing.");
    return [];
  }
  
  try {
    console.log("[NewsRoute] Fetching news from FreeNews API (fallback)...");
    
    const response = await axios.get(FREENEWS_API_URL, {
      params: {
        apikey: FREENEWS_API_KEY,
        q: 'India technology finance',
        lang: 'en',
        page: 1
      },
      timeout: 10000
    });

    let articles = response.data?.articles || [];
    console.log("[NewsRoute] Total raw articles from FreeNews:", articles.length);

    // Normalize
    articles = articles.map(a => ({
      title: a.title,
      description: a.description || a.content || '',
      url: a.url || a.link,
      image: a.image || a.image_url,
      source: a.source || "FreeNews API",
      publishedAt: a.published_date || a.publishedAt || new Date().toISOString()
    }));

    // Remove duplicates with smart dedup
    articles = deduplicateNews(articles);
    
    // Limit per source
    articles = limitPerSource(articles, 2);
    
    // Filter broken items
    articles = articles.filter(a => a.title && a.url);

    return articles.slice(0, 40);
  } catch (err) {
    console.error("[NewsRoute] FreeNews fetch error:", err.message);
    return [];
  }
}


function readUserContext(req) {
  const plan = normalizePlan(req.headers['x-raviance-plan'] || req.query.plan || 'free');
  const userId = String(req.headers['x-raviance-user'] || req.query.userId || 'guest');
  const creditsHeader = req.headers['x-raviance-credits'] || req.query.credits;
  return { plan, userId, creditsHeader };
}

router.get('/discover', async (req, res) => {
  const data = discoverService.getSnapshot();
  if (!data) {
    return res.status(404).json({ error: "Snapshot not yet available" });
  }
  res.json(data);
});

router.get('/', async (req, res) => {
  try {
    const { plan, userId, creditsHeader } = readUserContext(req);
    if (creditsHeader !== undefined) usageStore.setCredits(userId, creditsHeader);
    const cfg = PLAN_CONFIG[plan] || PLAN_CONFIG.free;
    const premium = req.query.premium === '1';
    const priority = plan === 'free' ? 'free' : 'paid';
    const category = req.query.category || 'Top';
    const cacheKey = `${plan}:${category}`;
    const refreshRequested = req.query.refresh === '1' || req.headers['x-raviance-no-cache'] === '1';

    // 1. Check Cache
    if (!refreshRequested && newsCache.has(cacheKey)) {
      const { data, timestamp } = newsCache.get(cacheKey);
      if (Date.now() - timestamp < CACHE_TTL) {
        return res.json({
          articles: data,
          plan,
          credits: usageStore.getSummary(userId, plan).credits,
          fromCache: true
        });
      }
    }

    if (refreshRequested) {
      console.log('[NewsRoute] Refresh requested, bypassing cache.');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }

    const isPaid = ['solo', 'pro', 'enterprise', 'enterprise-max'].includes(plan);
    let articles = [];
    
    // 2. Fetch Logic - Plan-based strategy
    try {
      if (isPaid) {
        console.log("[NewsRoute] Premium plan detected, using Currents + FreeNews fallback");
        
        // Premium: Try Currents first
        articles = await requestQueue.schedule(() => fetchCurrentsNewsWithRetry(category, 1), { 
          priority: 'paid' 
        });
        
        // If Currents failed, fallback to FreeNews for premium users ONLY
        if (!articles || articles.length === 0) {
          console.log("[NewsRoute] Currents failed for premium user, using FreeNews fallback...");
          articles = await fetchFreeNewsAPI(category);
        }
      } else {
        console.log("[NewsRoute] Free plan detected, using Currents with retries (NO FreeNews fallback)");
        
        // Free: Use Currents with retries - NO FreeNews fallback
        articles = await requestQueue.schedule(() => fetchCurrentsNewsWithRetry(category, 3), { 
          priority: 'free' 
        });
        
        // If still empty, return empty (no FreeNews for free users)
        if (!articles || articles.length === 0) {
          console.log("[NewsRoute] Currents exhausted for free user, returning empty");
          articles = [];
        }
      }
      
      // Pro+ users get a few extra Exa results if they want
      if (isPaid && ['pro', 'enterprise', 'enterprise-max'].includes(plan) && process.env.EXA_API_KEY) {
        try {
          const exaRows = await exaSearch(`${category} latest news`, 5);
          const exaArticles = exaRows.map(r => ({
            title: r.title,
            description: r.text?.slice(0, 240) || '',
            url: r.url,
            image: r.image || null,
            source: 'Exa Intelligence',
            publishedAt: new Date().toISOString()
          }));
          articles = [...exaArticles, ...articles];
        } catch (exaErr) {
          console.error("Exa fetch failed, continuing with current articles");
        }
      }
    } catch (e) {
      console.error("[NewsRoute] Fetch error:", e.message);
      
      // Only use FreeNews as last resort for paid users
      if (isPaid) {
        console.log("[NewsRoute] Using FreeNews as final fallback for premium user");
        articles = await fetchFreeNewsAPI(category);
      } else {
        console.log("[NewsRoute] Free user - no fallback available, returning empty");
        articles = [];
      }
    }

    // Deduplicate across all sources (final pass)
    articles = deduplicateNews(articles);
    
    // Limit per source (final pass)
    articles = limitPerSource(articles, 2);
    const finalArticles = articles.slice(0, 50);
    
    // 3. Save to Cache
    newsCache.set(cacheKey, { data: finalArticles, timestamp: Date.now() });

    res.json({
      articles: finalArticles,
      plan,
      credits: usageStore.getSummary(userId, plan).credits,
      premiumUsed: isPaid,
      creditUsed: false // News currently doesn't charge credits per search in this implementation, but tracked via plan
    });


  } catch (err) {
    console.error("API ERROR:", err.response?.data || err.message);

    res.status(500).json({
      error: "Failed to fetch news",
      details: err.response?.data || err.message,
      articles: []
    });
  }
});

module.exports = router;
