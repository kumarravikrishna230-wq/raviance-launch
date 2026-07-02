const axios = require('axios');
const cheerio = require('cheerio');
const keyManager = require('./keyManager');
const { generateEmbedding } = require('./memoryManager');

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_IMAGES = 8;
const HEAD_TIMEOUT = 3000;
const OG_TIMEOUT  = 2500;
const SERPER_IMAGE_TIMEOUT = 5000;
const WIKI_TIMEOUT = 3000;

// ─── Domain Authority for Images ─────────────────────────────────────────────

const HIGH_AUTHORITY_IMAGE_DOMAINS = new Set([
  'wikipedia.org', 'wikimedia.org', 'upload.wikimedia.org',
  'bbc.com', 'bbc.co.uk', 'reuters.com', 'apnews.com',
  'nature.com', 'nasa.gov', 'nationalgeographic.com',
  'techcrunch.com', 'theverge.com', 'wired.com',
]);

function getDomainAuthorityScore(url) {
  try {
    const hostname = new URL(url).hostname.replace('www.', '');
    return HIGH_AUTHORITY_IMAGE_DOMAINS.has(hostname) ? 1.0 : 0.5;
  } catch {
    return 0.3;
  }
}

// ─── Image Relevance Scoring ──────────────────────────────────────────────────

/**
 * Scores an image's relevance to the query.
 *
 * Primary method: Embedding similarity (Gemini text-embedding-004)
 *   - Compares query embedding to alt-text + title embedding.
 * Fallback: Metadata scoring (domain authority + text overlap).
 *
 * @param {Object} image       - { url, alt, title, sourceUrl }
 * @param {string} query       - Original search query
 * @param {Array}  queryEmbed  - Pre-computed query embedding (or null)
 */
async function scoreImageRelevance(image, query, queryEmbed = null) {
  const altTitle = `${image.alt || ''} ${image.title || ''}`.trim();
  const authorityScore = getDomainAuthorityScore(image.url || image.sourceUrl || '');

  // Metadata fallback score (always computed)
  const queryTerms = query.toLowerCase().split(/\s+/).filter(t => t.length > 2);
  const textLower  = altTitle.toLowerCase();
  const metadataScore = queryTerms.length > 0
    ? queryTerms.filter(t => textLower.includes(t)).length / queryTerms.length
    : 0;

  // Embedding score (primary, if available)
  let embeddingScore = 0;
  if (queryEmbed && altTitle.length > 3) {
    try {
      const altEmbed = await generateEmbedding(altTitle);
      if (altEmbed) {
        // Cosine similarity inline
        let dot = 0, magA = 0, magB = 0;
        for (let i = 0; i < queryEmbed.length; i++) {
          dot  += queryEmbed[i] * altEmbed[i];
          magA += queryEmbed[i] * queryEmbed[i];
          magB += altEmbed[i]   * altEmbed[i];
        }
        const mag = Math.sqrt(magA) * Math.sqrt(magB);
        embeddingScore = mag > 0 ? dot / mag : 0;
      }
    } catch { /* graceful fallback */ }
  }

  // Combine: embeddings when available (60/25/15), else pure metadata (70/30)
  const useEmbedding = embeddingScore > 0;
  const score = useEmbedding
    ? 0.60 * embeddingScore + 0.25 * authorityScore + 0.15 * metadataScore
    : 0.70 * metadataScore  + 0.30 * authorityScore;

  return { score, embeddingScore, metadataScore, authorityScore, method: useEmbedding ? 'embedding' : 'metadata' };
}

// ─── HEAD Request Validator ───────────────────────────────────────────────────

async function validateImageUrl(url) {
  if (!url || !url.startsWith('http')) return false;
  try {
    const resp = await axios.head(url, {
      timeout: HEAD_TIMEOUT,
      headers: { 'User-Agent': 'Mozilla/5.0' },
      maxRedirects: 3,
    });
    const ct = resp.headers?.['content-type'] || '';
    return resp.status < 400 && ct.includes('image/');
  } catch {
    return false;
  }
}

// ─── Image Sources ────────────────────────────────────────────────────────────

async function fetchSerperImages(query) {
  const serperKey = process.env.SERPER_API_KEY;
  if (!serperKey) return [];

  try {
    const resp = await axios.post(
      'https://google.serper.dev/images',
      { q: query, num: 10 },
      {
        headers: { 'X-API-KEY': serperKey, 'Content-Type': 'application/json' },
        timeout: SERPER_IMAGE_TIMEOUT,
      }
    );
    const images = resp.data?.images || [];
    return images.slice(0, 10).map(img => ({
      url:       img.imageUrl,
      alt:       img.title || query,
      title:     img.title || '',
      sourceUrl: img.link  || '',
      source:    'serper',
    })).filter(img => img.url?.startsWith('http'));
  } catch {
    return [];
  }
}

async function fetchOpenGraphImages(sources) {
  const top4 = (sources || []).slice(0, 4);
  const results = await Promise.allSettled(
    top4.map(async (source) => {
      try {
        const resp = await axios.get(source.url, {
          timeout: OG_TIMEOUT,
          headers: { 'User-Agent': 'Mozilla/5.0' },
        });
        const $ = cheerio.load(resp.data);
        const ogImg = $('meta[property="og:image"]').attr('content')
          || $('meta[name="twitter:image"]').attr('content');
        if (!ogImg) return null;
        return {
          url:       ogImg,
          alt:       source.title || '',
          title:     source.title || '',
          sourceUrl: source.url,
          source:    'og',
        };
      } catch {
        return null;
      }
    })
  );
  return results
    .filter(r => r.status === 'fulfilled' && r.value)
    .map(r => r.value);
}

async function fetchWikipediaImages(query) {
  try {
    const searchResp = await axios.get('https://en.wikipedia.org/w/api.php', {
      params: {
        action:    'query',
        generator: 'search',
        gsrsearch: query,
        gsrlimit:  3,
        prop:      'pageimages',
        piprop:    'thumbnail',
        pithumbsize: 400,
        format:    'json',
        origin:    '*',
      },
      timeout: WIKI_TIMEOUT,
    });

    const pages = Object.values(searchResp.data?.query?.pages || {});
    return pages
      .filter(p => p.thumbnail?.source)
      .map(p => ({
        url:       p.thumbnail.source,
        alt:       p.title || query,
        title:     p.title || '',
        sourceUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title || '')}`,
        source:    'wikipedia',
      }));
  } catch {
    return [];
  }
}

// ─── Deduplication ────────────────────────────────────────────────────────────

function deduplicateImages(images) {
  const seenUrls    = new Set();
  const seenDomains = new Map(); // domain → count
  const result      = [];

  for (const img of images) {
    if (!img?.url) continue;

    // URL dedup
    const canonicalUrl = img.url.split('?')[0].toLowerCase();
    if (seenUrls.has(canonicalUrl)) continue;
    seenUrls.add(canonicalUrl);

    // Domain diversity (max 2 images per domain)
    let domain = '';
    try { domain = new URL(img.url).hostname; } catch { /* ignore */ }
    const domainCount = seenDomains.get(domain) || 0;
    if (domainCount >= 2) continue;
    seenDomains.set(domain, domainCount + 1);

    result.push(img);
  }

  return result;
}

// ─── Main Enrichment Pipeline ─────────────────────────────────────────────────

/**
 * Enriches a query with real images from multiple sources.
 *
 * This function is designed to be called NON-BLOCKING — fire and forget.
 * The caller should provide an onImages callback that streams results to the client.
 *
 * @param {string}   query      - Resolved search query
 * @param {Array}    sources    - Web search sources (for OG extraction)
 * @param {Function} onImages   - Callback(images[]) called when images are ready
 */
async function enrichMedia(query, sources = [], onImages) {
  const t0 = Date.now();

  console.log(`[MediaEnricher] query="${query}" sources=${(sources || []).length} sourceTitles=[${(sources || []).map((s) => s.title).join(' | ')}]`);

  try {
    // Pre-compute query embedding for scoring
    const queryEmbed = await generateEmbedding(query);

    // Fetch from all sources concurrently
    const [serperImages, ogImages, wikiImages] = await Promise.allSettled([
      fetchSerperImages(query),
      fetchOpenGraphImages(sources),
      fetchWikipediaImages(query),
    ]).then(results => results.map(r => (r.status === 'fulfilled' ? r.value : [])));

    // Combine and deduplicate
    const allImages  = [...serperImages, ...wikiImages, ...ogImages];
    const uniqueImgs = deduplicateImages(allImages);

    if (uniqueImgs.length === 0) {
      onImages?.([]);
      return;
    }

    // Score images (with embedding when available)
    const scoredImages = await Promise.all(
      uniqueImgs.map(async img => {
        const scoring = await scoreImageRelevance(img, query, queryEmbed);
        return { ...img, _score: scoring.score, _method: scoring.method };
      })
    );

    // Sort by score, take top MAX_IMAGES
    const topImages = scoredImages
      .sort((a, b) => b._score - a._score)
      .slice(0, MAX_IMAGES);

    // Validate top images (concurrent HEAD requests)
    const validations = await Promise.allSettled(
      topImages.map(img => validateImageUrl(img.url))
    );

    const validImages = topImages
      .filter((_, i) => validations[i].status === 'fulfilled' && validations[i].value)
      .map(({ _score, _method, ...img }) => img); // Remove internal scoring fields

    onImages?.(validImages);

    console.log(`[MediaEnricher] ${validImages.length} valid images in ${Date.now() - t0}ms (method: ${topImages[0]?._method || 'none'})`);
  } catch (err) {
    console.error('[MediaEnricher] Pipeline failed:', err.message);
    onImages?.([]);
  }
}

module.exports = { enrichMedia, fetchSerperImages, fetchOpenGraphImages };
