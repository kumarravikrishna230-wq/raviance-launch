const fs = require('fs');
const path = require('path');
const axios = require('axios');
const aiAdapter = require('./aiAdapter');

const FILE_PATH = path.join(__dirname, '../data/discover_snapshot.json');
const CURRENTS_API_KEY = process.env.CURRENTS_API_KEY;
const CURRENTS_API_URL = process.env.CURRENTS_API_URL || 'https://api.currentsapi.services/v1/search';

const crypto = require('crypto');

let cachedSnapshot = null;

function hashTitle(title) {
  return crypto
    .createHash("md5")
    .update(title.toLowerCase().replace(/[^a-z0-9]/g, ""))
    .digest("hex");
}

function removeDuplicates(articles) {
  const seen = new Set();
  return articles.filter(article => {
    // Use both URL and hashed title for strongest deduplication
    const urlKey = article.url;
    const titleKey = hashTitle(article.title);
    
    if (seen.has(urlKey) || seen.has(titleKey)) return false;
    
    seen.add(urlKey);
    seen.add(titleKey);
    return true;
  });
}

/**
 * Fetch news from primary API (Currents API)
 */
async function fetchNews() {
  if (!CURRENTS_API_KEY) {
    console.warn("[DiscoverService] No CURRENTS_API_KEY found.");
    return [];
  }

  try {
    console.log("[DiscoverService] Fetching India and Global news...");
    
    // Fetch both to ensure strong India focus
    const [indiaRes, globalRes] = await Promise.all([
      axios.get(CURRENTS_API_URL, {
        params: { apiKey: CURRENTS_API_KEY, country: 'IN', language: 'en' },
        timeout: 10000
      }).catch(() => ({ data: { news: [] } })),
      axios.get(CURRENTS_API_URL, {
        params: { apiKey: CURRENTS_API_KEY, keywords: "AI OR technology OR finance", language: 'en' },
        timeout: 10000
      }).catch(() => ({ data: { news: [] } }))
    ]);

    let articles = [...(indiaRes.data.news || []), ...(globalRes.data.news || [])];
    console.log("[DiscoverService] Total raw articles fetched:", articles.length);

    // 1. Normalize
    articles = articles.map(normalizeArticle);

    // 2. Remove Duplicates (Strong)
    articles = removeDuplicates(articles);

    // 3. Filter transcripts, broken items, and NO IMAGE articles
    articles = articles.filter(a => 
      a.title && 
      a.url && 
      a.image && a.image.startsWith("http") &&
      !a.title.toLowerCase().includes("transcript")
    );

    // 4. Boost India News to top
    articles.sort((a, b) => {
      const aIndia = a.title.toLowerCase().includes("india") ? 1 : 0;
      const bIndia = b.title.toLowerCase().includes("india") ? 1 : 0;
      if (aIndia !== bIndia) return bIndia - aIndia;
      // If both or neither are India news, sort by date
      return new Date(b.publishedAt) - new Date(a.publishedAt);
    });

    // 5. Limit for Discover Snapshot
    return articles.slice(0, 40);
  } catch (err) {
    console.error("[DiscoverService] Currents API failed:", err.response?.data || err.message);
    return [];
  }
}

/**
 * Emergency Fallback to RSS
 */
// RSS Fallback removed

function normalizeArticle(a) {
  return {
    title: a.title,
    description: a.description || a.summary || '',
    url: a.url || a.link,
    image: a.image || a.image_url || null,
    source: a.author || "Currents API",
    publishedAt: a.published
  };
}

// RSS Parsing removed

function selectTopArticles(articles) {
  // Sort by date if available, then take top 20
  return articles
    .sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0))
    .slice(0, 60);
}

function buildPrompt(articles) {
  return `
You are an AI news analyst.

From the articles below:
- Identify key trends in Technology, AI, and Finance.
- Summarize the day in 6-8 lines.
- Keep it sharp, insightful, and professional (Perplexity-level quality).

Articles:
${articles.map((a, i) => `${i + 1}. ${a.title} - ${a.description}`).join("\n")}
`;
}

async function generateAI(prompt) {
  return new Promise((resolve, reject) => {
    let fullText = '';
    aiAdapter.answer({
      query: "Daily News Summary",
      systemPrompt: prompt,
      onDelta: (delta) => { fullText += delta; }
    }).then(() => {
      resolve(fullText.trim());
    }).catch(reject);
  });
}

function saveSnapshot(data) {
  const dir = path.dirname(FILE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(FILE_PATH, JSON.stringify(data, null, 2));
}

function loadSnapshot() {
  try {
    if (fs.existsSync(FILE_PATH)) {
      const raw = fs.readFileSync(FILE_PATH);
      cachedSnapshot = JSON.parse(raw);
      console.log("[DiscoverService] Snapshot loaded from file.");
    }
  } catch (err) {
    console.error("[DiscoverService] Failed to load snapshot from file.", err.message);
  }
  return cachedSnapshot;
}

function getTodayDateIST() {
  return new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
}

async function refreshSnapshot() {
  console.log("[DiscoverService] Refreshing Discover snapshot...");

  let news = await fetchNews();

  // No more RSS fallback

  const top = selectTopArticles(news);
  if (top.length === 0) {
    console.warn("[DiscoverService] No articles found to process.");
    return;
  }

  const prompt = buildPrompt(top);
  const insight = await generateAI(prompt);

  const snapshot = {
    date: getTodayDateIST(),
    timestamp: Date.now(),
    insight,
    articles: top,
    source: 'currents'
  };

  saveSnapshot(snapshot);
  cachedSnapshot = snapshot;

  console.log("[DiscoverService] Discover updated successfully!");
}

module.exports = {
  refreshSnapshot,
  loadSnapshot,
  getSnapshot: () => cachedSnapshot,
  getTodayDateIST
};
