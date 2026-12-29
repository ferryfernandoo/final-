import { batchPreloadImages } from './imageDownloadService.js';
/**
 * DeeperNova Ultra-Fast Hybrid Web & News Search Service
 * Combines Sub-20ms DeeperNova Local FTS5/RAM Index (Port 4000) +
 * Official Google Search via SerpAPI (Zero-CORS Secure Proxy, Parallel & Async) +
 * Real-Time Multi-Engine Aggregator (Google News RSS ID/EN, Bing News RSS,
 * DuckDuckGo Instant Answer, Wikipedia OpenSearch ID/EN) with In-Memory LRU Cache.
 */

import fetch from 'node-fetch';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const SERPAPI_URL = 'https://serpapi.com/search.json';
const SERPAPI_COOLDOWN_MS = 30 * 60 * 1000;
const _serpApiKeyCooldownUntil = new Map();

function getSerpApiKeys() {
  const pool = [
    process.env.SERPAPI_KEY,
    process.env.SERPAPI_KEY_FALLBACK,
    ...String(process.env.SERPAPI_KEYS || '').split(',')
  ]
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  return Array.from(new Set(pool));
}

function getActiveSerpApiKeys() {
  const now = Date.now();
  const keys = getSerpApiKeys();
  const active = keys.filter((k) => (_serpApiKeyCooldownUntil.get(k) || 0) <= now);
  return active.length > 0 ? active : keys;
}

function isSerpApiBalanceOrAuthError(status = 0, bodyOrMsg = '') {
  if (status === 401 || status === 402 || status === 403 || status === 429) return true;
  return /run out of searches|out of balance|insufficient|credit|quota|limit exceeded|invalid api key|suspended/i.test(String(bodyOrMsg || ''));
}

async function fetchSerpApiJsonWithFailover(paramsBuilder, timeoutMs = 1600) {
  const keys = getActiveSerpApiKeys();
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const url = paramsBuilder(key);
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'Accept': 'application/json' }
      });
      clearTimeout(tid);
      if (!response.ok) {
        const errTxt = await response.text().catch(() => '');
        if (isSerpApiBalanceOrAuthError(response.status, errTxt)) {
          _serpApiKeyCooldownUntil.set(key, Date.now() + SERPAPI_COOLDOWN_MS);
          console.warn(`[WebSearchService] SerpApi key #${i + 1} exhausted/HTTP ${response.status} -> failing over instantly!`);
          continue;
        }
        return null;
      }
      const data = await response.json();
      if (data?.error && isSerpApiBalanceOrAuthError(0, data.error)) {
        _serpApiKeyCooldownUntil.set(key, Date.now() + SERPAPI_COOLDOWN_MS);
        console.warn(`[WebSearchService] SerpApi key #${i + 1} out of balance ("${data.error}") -> failing over instantly!`);
        continue;
      }
      return data;
    } catch (_err) {
      clearTimeout(tid);
      // Try fallback key only if primary threw a connection/timeout error and another key exists
      if (i + 1 < keys.length) continue;
      return null;
    }
  }
  return null;
}
const DEEPERNOVA_SEARCH_API_URL = process.env.DEEPERNOVA_SEARCH_API_URL || 'http://127.0.0.1:4000/api/v1';
const DEEPERNOVA_SEARCH_API_KEY = process.env.DEEPERNOVA_SEARCH_API_KEY || ''; // SECURITY: env only

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function cleanText(str) {
  if (!str) return '';
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<\/?mark[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts comparison entities if the user asks for a comparison
 * e.g. "Samsung S24 vs iPhone 15", "bandingkan Honda Vario dan Yamaha Aerox", "compare A and B"
 */
export function extractComparisonEntities(query) {
  if (!query || typeof query !== 'string') return null;
  const cleanQ = query.trim();
  const patterns = [
    /bandingkan\s+(.+?)\s+(?:dengan|dan|sama|vs\.?|versus)\s+(.+)/i,
    /perbedaan\s+(?:antara\s+)?(.+?)\s+(?:dengan|dan)\s+(.+)/i,
    /pilih\s+(?:mana\s+)?(.+?)\s+atau\s+(.+)/i,
    /(.+?)\s+(?:vs\.?|versus)\s+(.+)/i,
    /bagusan?\s+mana\s+(.+?)\s+atau\s+(.+)/i,
    /compare\s+(.+?)\s+(?:and|with|to|vs)\s+(.+)/i
  ];

  for (const regex of patterns) {
    const match = cleanQ.match(regex);
    if (match && match[1] && match[2]) {
      const entityA = match[1].replace(/[?,.!]/g, '').trim();
      const entityB = match[2].replace(/[?,.!]/g, '').trim();
      if (entityA.length >= 2 && entityB.length >= 2 && entityA.toLowerCase() !== entityB.toLowerCase()) {
        return { entityA, entityB };
      }
    }
  }
  return null;
}

export function extractSearchKeywords(query) {
  if (!query) return '';
  const conversationalStopwords = new Set([
    'cari', 'carikan', 'tolong', 'coba', 'apakah', 'bagaimana', 'apa', 'kenapa', 'mengapa',
    'siapa', 'kapan', 'dimana', 'mana', 'katanya', 'ada', 'yang', 'dan', 'di', 'ke', 'dari',
    'ini', 'itu', 'untuk', 'dengan', 'pada', 'adalah', 'yaitu', 'tentang', 'mengenai', 'seputar',
    'perkuat', 'cek', 'periksa', 'lihat', 'dong', 'sih', 'ya', 'kan', 'deh', 'lah', 'pun',
    'kemarin', 'tadi', 'lalu', 'search', 'find', 'tell', 'me', 'about', 'what', 'is', 'how', 'why', 'who', 'please'
  ]);

  const words = query.trim().split(/\s+/);
  const filtered = words.filter(w => {
    const cleanW = w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return cleanW.length >= 2 && !conversationalStopwords.has(cleanW);
  });

  if (filtered.length >= 1) {
    return filtered.join(' ');
  }
  return query.trim();
}

class WebSearchService {
  constructor() {
    this.cache = new Map();
    this.cacheTtlMs = 90 * 1000; // 90s ultra-fresh RAM cache so live global crawls surface immediately
    console.log(`⚡ [WebSearchService] Ultra-Fast Hybrid Search Engine initialized (${DEEPERNOVA_SEARCH_API_URL}) + SerpAPI Google`);
  }

  _getCached(key) {
    const item = this.cache.get(key);
    if (!item) return null;
    if (Date.now() - item.time > this.cacheTtlMs) {
      this.cache.delete(key);
      return null;
    }
    return item.data;
  }

  _setCached(key, data) {
    if (this.cache.size >= 5000) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { data, time: Date.now() });
  }

  /**
   * Fetch from Local Port 4000 DeeperNova Search Engine (< 20ms - 400ms)
   */
  async _fetchLocalDeeperNova(query, maxResults = 12) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1800);
    try {
      const base = DEEPERNOVA_SEARCH_API_URL.includes('/api/v1')
        ? DEEPERNOVA_SEARCH_API_URL.replace(/\/+$/, '')
        : `${DEEPERNOVA_SEARCH_API_URL.replace(/\/+$/, '')}/api/v1`;

      // Strip temporal/conversational filler words so SQLite FTS5 matches rich topical news
      const filler = new Set([
        'berita', 'terbaru', 'terkini', 'hari', 'ini', 'sekarang', 'saat', 'info', 'update',
        'news', 'latest', 'today', 'breaking', 'recent', 'current', 'now', 'world', 'dunia', 'global'
      ]);
      const kwTokens = extractSearchKeywords(query)
        .split(/\s+/)
        .map(w => w.replace(/[^\p{L}\p{N}]/gu, ''))
        .filter(w => w.length >= 2 && !filler.has(w.toLowerCase()));
      const ftsQuery = kwTokens.length > 0
        ? kwTokens.slice(0, 4).join(' ')
        : (/\b(world|global|en|news|today)\b/i.test(query) ? 'world' : 'Indonesia');

      const fetchLocal = async (qStr) => {
        const url = `${base}/search?q=${encodeURIComponent(qStr)}&limit=${maxResults}&crawl=0&fast=1`;
        const response = await fetch(url, {
          headers: {
            'Authorization': `Bearer ${DEEPERNOVA_SEARCH_API_KEY}`,
            'X-API-Key': DEEPERNOVA_SEARCH_API_KEY
          },
          signal: controller.signal
        });
        if (!response.ok) return [];
        const data = await response.json();
        return (data && Array.isArray(data.results)) ? data.results : [];
      };

      let rawResults = await fetchLocal(ftsQuery);
      // If multi-word AND query had 0 hits, retry with the strongest single core keyword
      if (rawResults.length === 0 && kwTokens.length > 1) {
        rawResults = await fetchLocal(kwTokens[0]);
      }
      clearTimeout(timeoutId);

      if (rawResults.length > 0) {
        return rawResults.map((r, idx) => {
            let domain = r.domain || '';
            if (!domain && r.url) {
              try { domain = new URL(r.url).hostname.replace(/^www\./i, ''); } catch { }
            }
            const logoUrl = r.logo_url || r.logoUrl || (domain ? `https://www.google.com/s2/favicons?sz=64&domain=${domain}` : null);
            const leadImg = r.lead_image_url || r.leadImageUrl || null;
            const rawScore = Number(r.accuracyScore || r.score || 60);
            // DeeperNova Global Live Index is now 100% fresh forward-only worldwide breaking news!
            const normScore = rawScore > 100
              ? Math.min(96, Math.round((76 + Math.log10(Math.max(1, rawScore)) * 5) * 10) / 10)
              : Math.min(96, Math.max(55, Math.round(rawScore * 10) / 10));
            const rawPub = r.published_at || r.publishedAt || r.crawled_at || r.crawledAt || r.date || Date.now();
            let formattedPub = rawPub;
            if (typeof rawPub === 'number' && rawPub > 1_500_000_000_000) {
              formattedPub = new Date(rawPub + 7 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' WIB';
            }
            return {
              title: cleanText(r.title) || 'Untitled',
              url: r.url || '',
              link: r.url || '',
              snippet: cleanText(r.snippet) || cleanText(r.description) || cleanText(r.title) || '',
              description: cleanText(r.description) || cleanText(r.snippet) || '',
              domain,
              published_at: formattedPub,
              publishedAt: rawPub,
              date: r.date || r.formattedDate || formattedPub || null,
              trust_score: r.trust_score || r.trustScore || 80,
              trustScore: r.trustScore || r.trust_score || 80,
              pagerank: Number(r.pagerank || 3.0),
              accuracyScore: normScore,
              score: normScore,
              bm25: Number(r.bm25 || 1.0),
              isLiveNews: Boolean(r.isLiveNews || r.category === 'news'),
              logo_url: logoUrl,
              lead_image_url: leadImg,
              thumbnail: leadImg || logoUrl,
              position: idx + 1,
              sourceEngine: 'DeeperNova Search'
            };
          });
      }
    } catch {
      clearTimeout(timeoutId);
    }
    return [];
  }

  /**
   * Fetch Real-Time Google Search via SerpAPI (< 800ms)
   * Retrieves organic results, answer box, and knowledge graph
   */
  async _fetchSerpApi(query, maxResults = 8, language = 'id') {
    if (getSerpApiKeys().length === 0) return [];
    try {
      const hl = language === 'zh' ? 'zh-cn' : (language === 'en' ? 'en' : 'id');
      const gl = language === 'zh' ? 'cn' : (language === 'en' ? 'us' : 'id');
      const googleDomain = language === 'id' ? 'google.co.id' : 'google.com';

      const data = await fetchSerpApiJsonWithFailover((apiKey) => {
        const url = new URL(SERPAPI_URL);
        url.searchParams.append('engine', 'google');
        url.searchParams.append('q', query.trim());
        url.searchParams.append('hl', hl);
        url.searchParams.append('gl', gl);
        url.searchParams.append('google_domain', googleDomain);
        url.searchParams.append('num', String(Math.max(5, maxResults)));
        url.searchParams.append('api_key', apiKey);
        return url.toString();
      }, 1600);

      if (!data) return [];
      const results = [];

      // 1. Direct Answer Box / Featured Snippet
      if (data.answer_box) {
        const ab = data.answer_box;
        const abTitle = ab.title || ab.answer || query;
        const abSnippet = ab.snippet || ab.answer || ab.population || ab.price || '';
        const abLink = ab.link || 'https://www.google.com';
        let domain = 'google.com';
        try { domain = new URL(abLink).hostname.replace(/^www\./i, ''); } catch { }
        if (abSnippet) {
          results.push({
            title: `[Fakta Inti] ${cleanText(abTitle)}`,
            url: abLink,
            link: abLink,
            snippet: cleanText(abSnippet),
            description: cleanText(abSnippet),
            domain,
            published_at: null,
            trust_score: 98,
            accuracyScore: 97.5,
            score: 97.5,
            pagerank: 4.5,
            bm25: 2.0,
            isLiveNews: false,
            logo_url: `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
            thumbnail: ab.thumbnail || `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
            sourceEngine: 'Google Search (Direct Answer)'
          });
        }
      }

      // 2. Knowledge Graph
      if (data.knowledge_graph) {
        const kg = data.knowledge_graph;
        const kgTitle = kg.title || query;
        const kgSnippet = kg.description || kg.type || '';
        const kgLink = kg.source?.link || kg.website || 'https://www.google.com';
        let domain = 'google.com';
        try { domain = new URL(kgLink).hostname.replace(/^www\./i, ''); } catch { }
        if (kgSnippet) {
          results.push({
            title: `${cleanText(kgTitle)} — Informasi Entitas Google`,
            url: kgLink,
            link: kgLink,
            snippet: cleanText(kgSnippet),
            description: cleanText(kgSnippet),
            domain,
            published_at: null,
            trust_score: 97,
            accuracyScore: 96.0,
            score: 96.0,
            pagerank: 4.2,
            isLiveNews: false,
            logo_url: `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
            thumbnail: kg.image || kg.header_images?.[0]?.image || `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
            sourceEngine: 'Google Knowledge Graph'
          });
        }
      }

      // 3. Top Stories / Breaking News Carousel (Vital for "Hari Ini" & Breaking News Queries)
      if (Array.isArray(data.top_stories)) {
        for (const story of data.top_stories) {
          if (!story.title || !story.link) continue;
          let domain = '';
          try { domain = new URL(story.link).hostname.replace(/^www\./i, ''); } catch {
            domain = story.source || 'news';
          }
          const favicon = `https://www.google.com/s2/favicons?sz=64&domain=${domain}`;
          results.push({
            title: cleanText(story.title),
            url: story.link,
            link: story.link,
            snippet: `[Berita Terkini Google] ${cleanText(story.title)}${story.source ? ` — Sumber: ${story.source}` : ''}${story.date ? ` (${story.date})` : ''}`,
            description: cleanText(story.title),
            domain,
            published_at: story.date || null,
            publishedAt: story.date || null,
            date: story.date || null,
            trust_score: 99,
            trustScore: 99,
            pagerank: 4.8,
            accuracyScore: 98.8,
            score: 98.8,
            bm25: 2.5,
            isLiveNews: true,
            logo_url: favicon,
            lead_image_url: story.thumbnail || favicon,
            thumbnail: story.thumbnail || favicon,
            sourceEngine: 'Google Search (Top Stories)'
          });
        }
      }

      // 4. News Results
      if (Array.isArray(data.news_results)) {
        for (const news of data.news_results) {
          if (!news.title || !news.link) continue;
          let domain = '';
          try { domain = new URL(news.link).hostname.replace(/^www\./i, ''); } catch {
            domain = news.source || 'news';
          }
          const favicon = `https://www.google.com/s2/favicons?sz=64&domain=${domain}`;
          results.push({
            title: cleanText(news.title),
            url: news.link,
            link: news.link,
            snippet: cleanText(news.snippet || news.title),
            description: cleanText(news.snippet || news.title),
            domain,
            published_at: news.date || null,
            publishedAt: news.date || null,
            date: news.date || null,
            trust_score: 98,
            trustScore: 98,
            pagerank: 4.5,
            accuracyScore: 98.0,
            score: 98.0,
            bm25: 2.2,
            isLiveNews: true,
            logo_url: favicon,
            lead_image_url: news.thumbnail || favicon,
            thumbnail: news.thumbnail || favicon,
            sourceEngine: 'Google News (SerpAPI)'
          });
        }
      }

      // 5. Organic Results
      if (Array.isArray(data.organic_results)) {
        for (const r of data.organic_results.slice(0, maxResults)) {
          if (!r.title || !r.link) continue;
          let domain = '';
          try { domain = new URL(r.link).hostname.replace(/^www\./i, ''); } catch {
            domain = r.displayed_link ? String(r.displayed_link).split(' ')[0] : 'google.com';
          }
          const favicon = r.favicon || `https://www.google.com/s2/favicons?sz=64&domain=${domain}`;
          const thumbnail = r.thumbnail || (r.rich_snippet?.top?.detected_extensions?.thumbnail) || favicon;
          const dateStr = r.date || null;

          let richSnippet = cleanText(r.snippet) || cleanText(r.title);
          if (Array.isArray(r.rich_snippet?.top?.detected_extensions)) {
            const extText = Object.values(r.rich_snippet.top.detected_extensions).filter(v => typeof v === 'string').join(' • ');
            if (extText) richSnippet += ` (${extText})`;
          }

          results.push({
            title: cleanText(r.title),
            url: r.link,
            link: r.link,
            snippet: richSnippet,
            description: cleanText(r.snippet) || '',
            domain,
            published_at: dateStr,
            publishedAt: dateStr,
            date: dateStr,
            trust_score: 95,
            trustScore: 95,
            pagerank: 4.0,
            accuracyScore: 95.0,
            score: 95.0,
            bm25: 1.8,
            isLiveNews: Boolean(dateStr && (dateStr.includes('hour') || dateStr.includes('day') || dateStr.includes('jam') || dateStr.includes('hari'))),
            logo_url: favicon,
            lead_image_url: thumbnail,
            thumbnail,
            sourceEngine: 'Google Search (SerpAPI)'
          });
        }
      }

      // 6. Extract Rich Contextual Images from SerpAPI (inline_images, images_results, knowledge_graph, etc.)
      const extractedImages = [];
      const seenImgs = new Set();
      const addImg = (u, title, source) => {
        if (!u || typeof u !== 'string') return;
        if (seenImgs.has(u) || u.includes('favicons?sz=') || u.includes('.ico') || u.startsWith('data:image/svg')) return;
        seenImgs.add(u);
        let dom = '';
        if (source) {
          try { dom = new URL(source).hostname.replace(/^www\./i, ''); } catch (e) { dom = source; }
        }
        extractedImages.push({
          thumbnail: u,
          imageUrl: u,
          link: source || u,
          title: cleanText(title) || query,
          source: source || '',
          sourceDomain: dom
        });
      };

      if (Array.isArray(data.inline_images)) {
        for (const img of data.inline_images) {
          addImg(img.thumbnail || img.original || img.link, img.title, img.link || img.source);
        }
      }
      if (Array.isArray(data.images_results)) {
        for (const img of data.images_results) {
          addImg(img.original || img.thumbnail, img.title, img.link);
        }
      }
      if (data.knowledge_graph?.image) {
        addImg(data.knowledge_graph.image, data.knowledge_graph.title, data.knowledge_graph.website || data.knowledge_graph.source?.link);
      }
      if (Array.isArray(data.knowledge_graph?.header_images)) {
        for (const img of data.knowledge_graph.header_images) {
          addImg(img.image, data.knowledge_graph.title, '');
        }
      }
      if (Array.isArray(data.top_stories)) {
        for (const s of data.top_stories) {
          if (s.thumbnail) addImg(s.thumbnail, s.title, s.link);
        }
      }
      if (Array.isArray(data.news_results)) {
        for (const n of data.news_results) {
          if (n.thumbnail) addImg(n.thumbnail, n.title, n.link);
        }
      }
      if (Array.isArray(data.organic_results)) {
        for (const r of data.organic_results) {
          const u = r.thumbnail || r.rich_snippet?.top?.detected_extensions?.thumbnail;
          if (u) addImg(u, r.title, r.link);
        }
      }

      results._inline_images = extractedImages;
      return results;
    } catch {
      clearTimeout(timeoutId);
      return [];
    }
  }

  /**
   * Fetch Real-Time General Web Results from Bing Web Search (Zero API Key, Fast < 900ms)
   */
  async _fetchBingWeb(query, maxResults = 8, language = 'id') {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2600);
    try {
      const cc = language === 'zh' ? 'cn' : (language === 'en' ? 'us' : 'id');
      const setlang = language === 'zh' ? 'zh-Hans' : (language === 'en' ? 'en' : 'id');
      const url = `https://www.bing.com/search?q=${encodeURIComponent(query.trim())}&cc=${cc}&setlang=${setlang}&count=${Math.max(8, maxResults)}`;
      const resp = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': language === 'en' ? 'en-US,en;q=0.9' : 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
        },
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (!resp.ok) return [];
      const html = await resp.text();
      if (!html || /captcha|verify you are human/i.test(html.slice(0, 2500))) return [];

      const blocks = [...html.matchAll(/<li class="b_algo"[^>]*>([\s\S]*?)<\/li>/gi)];
      const results = [];
      for (let i = 0; i < blocks.length && results.length < maxResults; i++) {
        const block = blocks[i][1];
        const h2 = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || '';
        let href = (h2.match(/href="([^"]+)"/i)?.[1] || '').replace(/&amp;/g, '&').trim();
        if (!href) continue;

        // Decode Bing redirect wrapper (bing.com/ck/a?...&u=a1<base64>)
        if (href.includes('bing.com/ck/a')) {
          const uMatch = href.match(/[?&]u=a1([^&]+)/);
          if (uMatch) {
            try {
              const b64 = decodeURIComponent(uMatch[1]).replace(/-/g, '+').replace(/_/g, '/');
              const decoded = Buffer.from(b64, 'base64').toString('utf8');
              if (decoded.startsWith('http://') || decoded.startsWith('https://')) {
                href = decoded;
              }
            } catch { }
          }
        }
        if (!href.startsWith('http://') && !href.startsWith('https://')) continue;
        if (href.includes('bing.com/ck/a')) continue;

        const title = cleanText(h2);
        const rawP = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1]
          || block.match(/<div class="b_caption"[^>]*>([\s\S]*?)<\/div>/i)?.[1]
          || '';
        const snippet = cleanText(rawP) || title;
        if (!title || title.length < 3) continue;

        let domain = '';
        try { domain = new URL(href).hostname.replace(/^www\./i, ''); } catch { continue; }
        const logoUrl = `https://www.google.com/s2/favicons?sz=64&domain=${domain}`;

        results.push({
          title,
          url: href,
          link: href,
          snippet,
          description: snippet,
          domain,
          published_at: null,
          publishedAt: null,
          trust_score: 92,
          trustScore: 92,
          pagerank: 4.0,
          accuracyScore: Math.max(82, 95 - i * 1.2),
          score: Math.max(82, 95 - i * 1.2),
          bm25: 1.8,
          isLiveNews: false,
          logo_url: logoUrl,
          lead_image_url: null,
          thumbnail: logoUrl,
          position: results.length + 1,
          sourceEngine: 'Bing Web Search'
        });
      }
      return results;
    } catch {
      clearTimeout(timeoutId);
      return [];
    }
  }

  /**
   * Fetch Live Real-Time News from Google News RSS (ID & EN) + Bing News RSS (< 600ms)
   */
  async _fetchLiveNewsRss(query, maxResults = 8) {
    const cleanKw = extractSearchKeywords(query);
    const targetQ = (cleanKw && cleanKw.length >= 2) ? cleanKw : query.trim();
    const enc = encodeURIComponent(targetQ);
    const feeds = [
      `https://news.google.com/rss/search?q=${enc}&hl=id&gl=ID&ceid=ID:id`,
      `https://news.google.com/rss/search?q=${enc}&hl=en-US&gl=US&ceid=US:en`,
      `https://www.bing.com/news/search?q=${enc}&format=rss`
    ];

    const results = [];
    await Promise.allSettled(
      feeds.map(async (feedUrl) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2200);
        try {
          const resp = await fetch(feedUrl, {
            headers: { 'User-Agent': USER_AGENT },
            signal: controller.signal
          });
          clearTimeout(timeoutId);
          if (!resp.ok) return;
          const xml = await resp.text();
          const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)];
          for (const m of items.slice(0, maxResults)) {
            const itemXml = m[1];
            const rawTitle = cleanText(itemXml.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '');
            const rawLink = cleanText(itemXml.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '');
            const rawDesc = cleanText(itemXml.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '');
            const pubDate = cleanText(itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '');
            const sourceName = cleanText(itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '');
            const sourceUrl = itemXml.match(/<source[^>]*url=["']([^"']+)["']/i)?.[1] || '';

            if (rawTitle && rawLink) {
              let domain = '';
              try {
                domain = new URL(sourceUrl || rawLink).hostname.replace(/^www\./i, '');
              } catch {
                domain = sourceName ? `${sourceName.toLowerCase().replace(/[^a-z0-9]/g, '')}.com` : 'news.google.com';
              }
              const logoUrl = `https://www.google.com/s2/favicons?sz=64&domain=${domain}`;
              const snippetText = (rawDesc && rawDesc.length > 25 && rawDesc !== rawTitle)
                ? `${rawDesc} (${sourceName || domain}${pubDate ? ' • ' + pubDate : ''})`
                : `${rawTitle} — Diliput oleh ${sourceName || domain}${pubDate ? ' pada ' + pubDate : ''}.`;

              results.push({
                title: rawTitle,
                url: rawLink,
                link: rawLink,
                snippet: snippetText,
                description: snippetText,
                domain,
                published_at: pubDate || new Date().toISOString(),
                publishedAt: pubDate || new Date().toISOString(),
                trust_score: 95,
                trustScore: 95,
                pagerank: 3.8,
                accuracyScore: 93.5,
                score: 93.5,
                bm25: 1.5,
                isLiveNews: true,
                logo_url: logoUrl,
                lead_image_url: null,
                thumbnail: logoUrl,
                sourceEngine: 'Google/Bing News RSS'
              });
            }
          }
        } catch {
          clearTimeout(timeoutId);
        }
      })
    );
    return results;
  }

  /**
   * Fetch Live Knowledge from Wikipedia OpenSearch (ID & EN) + DuckDuckGo Instant Answer (< 600ms)
   */
  async _fetchLiveKnowledge(query, maxResults = 6) {
    const enc = encodeURIComponent(query.trim());
    const results = [];

    await Promise.allSettled([
      // 1. Wikipedia ID & EN OpenSearch
      ...['id', 'en'].map(async (lang) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 1100);
        try {
          const wikiUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${enc}&utf8=&format=json&srlimit=2`;
          const res = await fetch(wikiUrl, {
            headers: { 'User-Agent': USER_AGENT },
            signal: controller.signal
          });
          clearTimeout(timeoutId);
          if (!res.ok) return;
          const data = await res.json();
          const items = (data?.query?.search || []).slice(0, 1);
          for (const item of items) {
            const title = cleanText(item.title);
            const snippet = cleanText(item.snippet) || title;
            const url = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
            const domain = `${lang}.wikipedia.org`;
            results.push({
              title: `${title} — Wikipedia (${lang.toUpperCase()})`,
              url,
              link: url,
              snippet,
              description: snippet,
              domain,
              published_at: null,
              trust_score: 82,
              trustScore: 82,
              pagerank: 2.0,
              accuracyScore: 78.0,
              score: 78.0,
              bm25: 1.0,
              isLiveNews: false,
              logo_url: `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
              lead_image_url: null,
              thumbnail: `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
              sourceEngine: 'Wikipedia'
            });
          }
        } catch {
          clearTimeout(timeoutId);
        }
      }),

      // 2. DuckDuckGo Instant Answer API
      (async () => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 1000);
        try {
          const ddgUrl = `https://api.duckduckgo.com/?q=${enc}&format=json&no_html=1&skip_disambig=1`;
          const res = await fetch(ddgUrl, {
            headers: { 'User-Agent': USER_AGENT },
            signal: controller.signal
          });
          clearTimeout(timeoutId);
          if (!res.ok) return;
          const data = await res.json();
          if (data.AbstractText && data.AbstractURL) {
            let domain = 'duckduckgo.com';
            try { domain = new URL(data.AbstractURL).hostname.replace(/^www\./i, ''); } catch { }
            results.push({
              title: cleanText(data.Heading || query),
              url: data.AbstractURL,
              link: data.AbstractURL,
              snippet: cleanText(data.AbstractText),
              description: cleanText(data.AbstractText),
              domain,
              trust_score: 92,
              accuracyScore: 85.0,
              score: 85.0,
              pagerank: 2.8,
              logo_url: `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
              thumbnail: data.Image ? `https://duckduckgo.com${data.Image}` : `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
              sourceEngine: 'DuckDuckGo Instant Answer'
            });
          }
        } catch {
          clearTimeout(timeoutId);
        }
      })()
    ]);

    return results.slice(0, maxResults);
  }

  /**
   * Fetch Real-Time Contextual Photos & Images from Port 4000 & Google Images
   */
  async fetchImages(query, limit = 10) {
    const cleanQ = (query || '').trim();
    if (!cleanQ) return [];

    const images = [];
    const seen = new Set();
    const addImg = (u, title, source) => {
      if (!u || typeof u !== 'string') return;
      const cleanU = u.replace(/&amp;/g, '&').trim();
      if (!cleanU.startsWith('http://') && !cleanU.startsWith('https://')) return;
      if (cleanU.endsWith('/') || cleanU.includes('.php') || cleanU.includes('/ajax/') || cleanU.includes('/rss/articles/') || cleanU.endsWith('.asp') || cleanU.endsWith('.jsp') || cleanU.includes('favicons?sz=') || cleanU.includes('.ico') || cleanU.startsWith('data:image/svg')) return;
      try {
        const parsedImg = new URL(cleanU);
        if (!parsedImg.hostname || !parsedImg.hostname.includes('.')) return;
      } catch {
        return;
      }
      if (seen.has(cleanU)) return;
      seen.add(cleanU);
      let dom = '';
      if (source) {
        try { dom = new URL(source).hostname.replace(/^www\./i, ''); } catch (e) { dom = source; }
      }
      images.push({
        thumbnail: cleanU,
        imageUrl: cleanU,
        link: source || cleanU,
        title: cleanText(title) || cleanQ,
        source: source || '',
        sourceDomain: dom
      });
    };

    // 1. Fetch from Local Port 4000 /api/v1/images (<20ms)
    try {
      const resp4000 = await fetch(`http://127.0.0.1:4000/api/v1/images?q=${encodeURIComponent(cleanQ)}&limit=${limit}`, {
        headers: { 'Authorization': `Bearer ${DEEPERNOVA_SEARCH_API_KEY}` },
        signal: AbortSignal.timeout(1200)
      });
      if (resp4000.ok) {
        const json4000 = await resp4000.json();
        if (Array.isArray(json4000.results)) {
          for (const item of json4000.results) {
            addImg(item.imageUrl || item.thumbnail, item.title || item.pageTitle, item.pageUrl);
          }
        }
      }
    } catch (_e) { }

    // 2. Fetch from SerpAPI Google Images with instant key failover if needed (<800ms)
    if (images.length < limit && getSerpApiKeys().length > 0) {
      try {
        const serpJson = await fetchSerpApiJsonWithFailover((apiKey) => {
          const url = new URL(SERPAPI_URL);
          url.searchParams.append('engine', 'google_images');
          url.searchParams.append('q', cleanQ);
          url.searchParams.append('num', String(limit));
          url.searchParams.append('api_key', apiKey);
          return url.toString();
        }, 2000);
        if (serpJson && Array.isArray(serpJson.images_results)) {
          for (const item of serpJson.images_results) {
            addImg(item.original || item.thumbnail, item.title, item.link);
          }
        }
      } catch (_e) { }
    }

    // Preload top images to server disk cache in background
    if (images.length > 0) {
      const urlsToWarm = images.slice(0, 8).map(i => i.imageUrl).filter(Boolean);
      batchPreloadImages(urlsToWarm).catch(() => {});
    }

    return images.slice(0, limit);
  }

  /**
   * Unified 0-100 Relevance + Freshness + Anti-Junk Re-Ranker across ALL engines.
   * Separates core topical keywords from temporal filler ("hari", "ini", "terbaru") so
   * irrelevant pages matching only "hari ini" (e.g. IHSG or news homepages) are strictly dropped.
   */
  _scoreAndFilterCandidates(candidatePool, query) {
    if (!Array.isArray(candidatePool) || candidatePool.length === 0) return [];

    const temporalWords = new Set([
      'hari', 'ini', 'terbaru', 'terkini', 'sekarang', 'saat', 'berita', 'news', 'update',
      'today', 'latest', 'current', 'now', 'breaking', 'recent', 'baru', 'viral', 'info'
    ]);
    const rawKeywords = extractSearchKeywords(query)
      .toLowerCase()
      .split(/\s+/)
      .map(w => w.replace(/[^\p{L}\p{N}]/gu, ''))
      .filter(w => w.length >= 2);
    const allTokens = [...new Set(rawKeywords)];
    const coreTokens = allTokens.filter(w => !temporalWords.has(w) && !/^(19|20)\d{2}$/.test(w));
    const effectiveCore = coreTokens.length > 0 ? coreTokens : allTokens;
    const isTemporalQuery = allTokens.some(w => temporalWords.has(w)) || /\b202[5-9]\b/.test(query);
    const lowerQuery = (query || '').toLowerCase().trim();
    const nowMs = Date.now();

    const parseDateMs = (item) => {
      const candidates = [item.publishedAt, item.published_at, item.date];
      for (const d of candidates) {
        if (!d) continue;
        if (typeof d === 'number' && d > 1577836800000 && d <= nowMs + 86400000 * 3) return d;
        const s = String(d).trim();
        if (/^\d{13}$/.test(s)) {
          const n = Number(s);
          if (n > 1577836800000 && n <= nowMs + 86400000 * 3) return n;
        }
        const normalized = s.replace(/\s+WIB$/i, '+07:00').replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/, '$1T$2');
        const t = Date.parse(normalized);
        if (!Number.isNaN(t) && t > 1577836800000 && t <= nowMs + 86400000 * 3) return t;
      }
      // Check Indonesian date in title/snippet like "22 Agustus 2026" or "28/11/2026"
      const txt = `${item.title || ''} ${item.snippet || ''}`;
      const idMonths = {
        januari: 0, februari: 1, maret: 2, april: 3, mei: 4, juni: 5,
        juli: 6, agustus: 7, september: 8, oktober: 9, november: 10, desember: 11,
        jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, agu: 7, agt: 7, sep: 8, okt: 9, nov: 10, des: 11
      };
      const mId = txt.match(/\b(\d{1,2})\s+(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|agt|sep|okt|nov|des)\s*(202\d)?\b/i);
      if (mId) {
        const day = parseInt(mId[1], 10);
        const mon = idMonths[mId[2].toLowerCase()];
        const yr = mId[3] ? parseInt(mId[3], 10) : new Date().getFullYear();
        if (mon !== undefined) return new Date(yr, mon, day).getTime();
      }
      const mSlash = txt.match(/\b(\d{1,2})\/(\d{1,2})\/(202\d)\b/);
      if (mSlash) {
        return new Date(parseInt(mSlash[3], 10), parseInt(mSlash[2], 10) - 1, parseInt(mSlash[1], 10)).getTime();
      }
      return null;
    };

    const scored = [];
    for (const item of candidatePool) {
      const titleLow = (item.title || '').toLowerCase();
      const snippetLow = (item.snippet || item.description || '').toLowerCase();
      const urlLow = (item.url || '').toLowerCase();
      const fullLow = `${titleLow} ${snippetLow} ${urlLow}`;

      let coreTitleHits = 0;
      let coreFullHits = 0;
      for (const tok of effectiveCore) {
        if (titleLow.includes(tok)) coreTitleHits++;
        if (fullLow.includes(tok)) coreFullHits++;
      }

      const coreFullCov = effectiveCore.length > 0 ? coreFullHits / effectiveCore.length : 1;
      const coreTitleCov = effectiveCore.length > 0 ? coreTitleHits / effectiveCore.length : 1;

      // Detect generic root homepages (e.g. https://pu.go.id/, https://populis.id/, https://poskota.co.id/)
      let isGenericHomepage = false;
      try {
        const u = new URL(item.url);
        const p = u.pathname.replace(/\/+$/, '');
        if (p === '' || p === '/index.html' || p === '/berita-terkini' || p === '/site/berita-terkini') {
          isGenericHomepage = true;
        }
      } catch { }

      const isLocal = item.sourceEngine === 'DeeperNova Search';

      // STRICT ANTI-JUNK FILTER:
      // DeeperNova Search (:4000) already verified full-text FTS5 match across the full 10KB article body!
      if (!isLocal) {
        // 1. Zero core keyword match when query has >= 1 core keyword -> drop
        if (effectiveCore.length >= 1 && coreFullHits === 0) continue;
        // 2. Multi-word query (>= 2 core words): require at least 50% core match OR title match >= 1
        if (effectiveCore.length >= 2 && coreFullCov < 0.5 && coreTitleHits === 0) continue;
      } else {
        if (isGenericHomepage && coreTitleHits < Math.min(2, effectiveCore.length)) continue;
      }

      // Compute unified 0-100 score (DeeperNova full-text FTS5 gets full-body match credit)
      const effFullCov = isLocal ? Math.max(coreFullCov, 0.9) : coreFullCov;
      const effTitleCov = isLocal ? Math.max(coreTitleCov, 0.55) : coreTitleCov;
      let score = (effFullCov * 32) + (effTitleCov * 30);

      // Exact phrase bonus
      if (lowerQuery.length >= 4 && (titleLow.includes(lowerQuery) || snippetLow.includes(lowerQuery))) {
        score += 12;
      }

      // Engine authority bonus — DeeperNova Global Live Index gets #1 priority for fresh worldwide news!
      const eng = item.sourceEngine || '';
      if (isLocal) score += 22;
      else if (eng.includes('Direct Answer') || eng.includes('Top Stories')) score += 18;
      else if (eng.includes('SerpAPI') || eng.includes('Google News')) score += 16;
      else if (eng.includes('Bing Web')) score += Math.max(11, 17 - ((item.position || 1) - 1) * 0.7);
      else if (eng.includes('News RSS')) score += 15;
      else if (eng.includes('Wikipedia') || eng.includes('DuckDuckGo')) score += 12;
      else score += 10;

      // Freshness / Stale Date Adjustment (strictly prioritize today's breaking news!)
      const dateMs = parseDateMs(item);
      if (dateMs) {
        const ageDays = (nowMs - dateMs) / 86400000;
        if (ageDays <= 1.2) score += isTemporalQuery ? 22 : 12;
        else if (ageDays <= 3) score += isTemporalQuery ? 8 : 5;
        else if (ageDays <= 14) score += isTemporalQuery ? -6 : 2;
        else if (isTemporalQuery && ageDays > 14) score -= 24;
      }

      // Slight penalty for generic homepages even from web engines unless official site
      if (isGenericHomepage && coreTitleCov < 0.5) score -= 8;

      const finalScore = Math.max(10, Math.min(99.5, Math.round(score * 10) / 10));
      scored.push({
        ...item,
        accuracyScore: finalScore,
        score: finalScore,
        _coreFullCov: coreFullCov,
        _coreTitleHits: coreTitleHits
      });
    }

    scored.sort((a, b) => b.accuracyScore - a.accuracyScore);

    // Fallback safety: if strict filter eliminated everything, return top 5 raw non-homepage candidates
    if (scored.length === 0) {
      return candidatePool
        .slice(0, 5)
        .map(item => ({ ...item, accuracyScore: Math.min(70, Number(item.accuracyScore || 60)) }));
    }

    return scored;
  }

  /**
   * Primary Hybrid Search Method:
   * Asynchronously queries Bing Web + Google/Bing News RSS + Deepernova Local Index + SerpAPI + Wikipedia in parallel!
   * Automatically handles comparison queries by fetching balanced intelligence for both sides.
   */
  async searchGoogle(query, maxResults = 8, language = 'id') {
    let cleanQ = (query || '').trim();
    if (!cleanQ) {
      return { success: false, error: 'Query kosong', results: [] };
    }
    if (/^(?:kata\s*kunci(?:\s+pencarian)?(?:\s+spesifik)?(?:\s+pilihan(?:\s*mu|\s*anda))?|targeted\s+search\s+keywords?|your\s+chosen.*)$/i.test(cleanQ) ||
        /\b(?:kata\s+kunci\s+pencarian|pilihan(?:\s*mu|\s*anda)|targeted\s+search\s+keywords?)\b/i.test(cleanQ)) {
      cleanQ = language === 'en' ? 'latest breaking news today' : 'berita terkini hari ini Indonesia';
    }

    const cacheKey = `${cleanQ.toLowerCase()}:${maxResults}:${language}`;
    const cached = this._getCached(cacheKey);
    if (cached) {
      return cached;
    }

    const startTime = Date.now();

    // 1. Detect comparison intent (e.g. "Samsung S24 vs iPhone 15" or "bandingkan Honda Vario dan Yamaha Aerox")
    const comparison = extractComparisonEntities(cleanQ);

    let allPromises = [];

    if (comparison) {
      console.log(`⚡ [WebSearchService] Comparison detected: "${comparison.entityA}" VS "${comparison.entityB}"`);
      // Launch asynchronous multi-query for comprehensive dual comparison
      allPromises = [
        this._fetchBingWeb(cleanQ, 6, language),
        this._fetchBingWeb(`${comparison.entityA} review spesifikasi`, 4, language),
        this._fetchBingWeb(`${comparison.entityB} review spesifikasi`, 4, language),
        this._fetchLocalDeeperNova(cleanQ, 6),
        this._fetchSerpApi(cleanQ, 6, language),
        this._fetchLiveNewsRss(cleanQ, 4)
      ];
    } else {
      // Standard asynchronous parallel multi-engine query:
      // DeeperNova Global Live Index (Port 4000, <20ms) FIRST + Live News RSS + Bing + SerpAPI + Wikipedia
      allPromises = [
        this._fetchLocalDeeperNova(cleanQ, Math.max(maxResults, 12)),
        this._fetchBingWeb(cleanQ, maxResults, language),
        this._fetchLiveNewsRss(cleanQ, maxResults),
        this._fetchSerpApi(cleanQ, maxResults, language),
        this._fetchLiveKnowledge(cleanQ, Math.min(4, maxResults))
      ];
    }

    // Keep fast responses when enough results arrive; when providers are failing, allow slower
    // independent fallbacks (RSS/Wikipedia/Bing) to finish before declaring search empty.
    const settled = new Array(allPromises.length).fill({ status: 'rejected', reason: 'timeout' });
    let completedCount = 0;
    let totalItemsSoFar = 0;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(softTimer);
        clearTimeout(hardTimer);
        resolve();
      };
      const softTimer = setTimeout(() => {
        if (totalItemsSoFar >= 3) finish();
      }, 1100);
      const hardTimer = setTimeout(finish, 2200);

      allPromises.forEach((p, idx) => {
        Promise.resolve(p).then(
          (value) => {
            settled[idx] = { status: 'fulfilled', value };
            if (Array.isArray(value)) totalItemsSoFar += value.length;
            completedCount++;
            if (completedCount >= allPromises.length) finish();
          },
          (reason) => {
            settled[idx] = { status: 'rejected', reason };
            completedCount++;
            if (completedCount >= allPromises.length) finish();
          }
        );
      });
    });

    const merged = [];
    const seenUrls = new Set();
    const seenTitles = new Set();
    const candidatePool = [];

    for (const res of settled) {
      if (res.status === 'fulfilled' && Array.isArray(res.value)) {
        for (const item of res.value) {
          if (!item || !item.url || !item.title) continue;
          const normUrl = item.url.toLowerCase().replace(/\/+$/, '');
          const normTitle = item.title.toLowerCase().slice(0, 65);
          if (seenUrls.has(normUrl) || seenTitles.has(normTitle)) continue;
          seenUrls.add(normUrl);
          seenTitles.add(normTitle);
          candidatePool.push(item);
        }
      }
    }

    // Strict Relevance + Freshness + Anti-Junk Re-Ranker (Unified 0-100 scale across ALL engines)
    const rankedCandidates = this._scoreAndFilterCandidates(candidatePool, cleanQ);

    for (const item of rankedCandidates.slice(0, Math.max(maxResults, 10))) {
      merged.push({
        ...item,
        position: merged.length + 1
      });
    }

    // Collect all rich images from SerpAPI and lead images
    const collectedImages = [];
    const seenImgUrls = new Set();
    const collectImg = (img) => {
      if (!img || !img.thumbnail) return;
      const u = img.thumbnail;
      if (seenImgUrls.has(u) || u.includes('favicons?sz=') || u.includes('.ico')) return;
      seenImgUrls.add(u);
      collectedImages.push(img);
    };

    for (const res of settled) {
      if (res.status === 'fulfilled') {
        const val = res.value;
        if (Array.isArray(val?._inline_images)) {
          for (const img of val._inline_images) collectImg(img);
        }
        if (Array.isArray(val)) {
          for (const item of val) {
            if (item.lead_image_url && !item.lead_image_url.includes('favicons?sz=') && !item.lead_image_url.includes('.ico')) {
              collectImg({
                thumbnail: item.lead_image_url,
                imageUrl: item.lead_image_url,
                link: item.url || item.link,
                title: item.title,
                source: item.url || item.link,
                sourceDomain: item.domain || ''
              });
            }
          }
        }
      }
    }

    // Never block text search synthesis on a sequential extra image-scraping round-trip
    // (ChatGPT-style instant search: use lead/inline images already returned in parallel).

    if (merged.length > 0) {
      const elapsed = Date.now() - startTime;
      console.log(`⚡ [WebSearchService] ✓ Returned ${merged.length} hybrid results & ${collectedImages.length} images (Deepernova + Google SerpAPI) for "${cleanQ}" in ${elapsed}ms`);
      const responseObj = {
        success: true,
        results: merged,
        inline_images: collectedImages,
        query: cleanQ,
        engine: 'deepernova_google_hybrid_turbo',
        isComparison: Boolean(comparison),
        comparisonEntities: comparison,
        duration_ms: elapsed
      };
      this._setCached(cacheKey, responseObj);
      return responseObj;
    }

    return {
      success: false,
      error: 'Tidak ada hasil pencarian ditemukan',
      results: []
    };
  }

  /**
   * Compact, High-Signal Search Result Formatter for AI Prompt:
   * Keeps the LLM prompt lean (~400-600 tokens max) so generation starts in < 1 second!
   */
  formatSearchResultsForPrompt(results, aiContext = '', isComparison = false) {
    if (aiContext && aiContext.trim()) {
      return `${aiContext.trim()}\n\n---\nGunakan data pencarian Deepernova & Google di atas sebagai acuan fakta utama dalam jawaban Anda.\n\n`;
    }
    if (!results || results.length === 0) {
      return '';
    }

    // Limit to top 8 diverse sources with richer snippets so AI has full global breaking-news context
    const topResults = results.slice(0, 8);

    let context = '📊 **HASIL PENCARIAN LIVE GLOBAL (DEEPERNOVA GLOBAL INDEX & WEB SEARCH):**\n\n';
    for (let i = 0; i < topResults.length; i++) {
      const result = topResults[i];
      const engineTag = result.sourceEngine ? ` [${result.sourceEngine}]` : '';
      const snippetShort = (result.snippet || result.description || '').slice(0, 380).trim();
      context += `${i + 1}. **${result.title}**${engineTag}\n`;
      if (result.domain) context += `   🌐 Sumber: ${result.domain}\n`;
      if (result.published_at) context += `   📅 Waktu: ${result.published_at}\n`;
      if (snippetShort) context += `   Kutipan: ${snippetShort}\n`;
      if (result.url) context += `   📌 Link: ${result.url}\n`;
      context += '\n';
    }

    context += '---\n\n**PANDUAN MENJAWAB EFISIEN & CEPAT:**\n';
    context += '- **Langsung To-The-Point**: Mulai jawaban di kalimat pertama dengan poin utama. Hindari pengantar basa-basi panjang.\n';
    context += '- **Gunakan Data Riil**: Rujuk angka, spesifikasi, dan fakta dari hasil pencarian Google & Deepernova di atas.\n';
    if (isComparison) {
      context += '- **Perbandingan Seimbang**: Sajikan perbandingan kedua subjek secara objektif (kelebihan, kekurangan, spesifikasi, dan kesimpulan) agar jelas dan berbobot.\n';
    }
    context += '\n';

    return context;
  }

  async augmentPromptWithWebSearch(userQuery, currentSystemPrompt) {
    try {
      const searchResult = await this.searchGoogle(userQuery, 8);
      if (searchResult.success && searchResult.results.length > 0) {
        const searchContext = this.formatSearchResultsForPrompt(searchResult.results, '', searchResult.isComparison);
        return {
          systemPrompt: currentSystemPrompt + '\n\n' + searchContext,
          searchResults: searchResult.results,
          searchPerformed: true,
          query: userQuery,
          isComparison: searchResult.isComparison
        };
      }
      return {
        systemPrompt: currentSystemPrompt,
        searchResults: [],
        searchPerformed: false,
        error: searchResult.error
      };
    } catch (error) {
      return {
        systemPrompt: currentSystemPrompt,
        searchResults: [],
        searchPerformed: false,
        error: error.message
      };
    }
  }

  getErrorMessage() {
    return 'Maaf, pencarian web tidak tersedia untuk saat ini.';
  }
}

export default new WebSearchService();
