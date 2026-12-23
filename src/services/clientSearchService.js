/**
 * Deepernova High-Speed Search Service (Client-Side)
 * Handles direct front-end hit in Guest Mode (Sub-20ms BM25) with graceful proxy & live fallback.
 * CORS Enabled - Siap Hit Langsung dari Frontend Web tanpa perlu proxy backend.
 */

import { API_BASE_URL as BACKEND_BASE_URL } from '../apiConfig.js';

const isLocal = typeof window !== 'undefined' && (
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1' ||
  window.location.hostname === ''
);

export function resolveSearchApiBaseUrl() {
  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    // Local dev: hit local ultra-fast search engine
    if (host === 'localhost' || host === '127.0.0.1' || host === '') {
      return 'http://127.0.0.1:4000/api/v1';
    }
    // Production on deepernova.com or vercel: ALWAYS use same-origin Vercel Edge Rewrite (/api/v1)
    if (window.location.origin && !window.location.origin.includes('trycloudflare.com')) {
      return `${window.location.origin}/api/v1`;
    }
  }

  const envUrl = import.meta.env?.VITE_DEEPERNOVA_SEARCH_API_URL;
  if (envUrl && !envUrl.includes('trycloudflare.com')) {
    if (envUrl.startsWith('/') && typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}${envUrl}`;
    }
    if (envUrl.startsWith('http')) {
      return envUrl;
    }
  }

  return 'https://www.deepernova.com/api/v1';
}

export const API_BASE_URL = resolveSearchApiBaseUrl();

// SECURITY: No secret key is ever embedded in the production bundle.
// Production requests go through the same-origin Vercel Edge proxy (/api/v1), which holds keys server-side.
// A key is only read from env during local development (`vite dev`), where it never ships to users.
export const API_KEY = import.meta.env.DEV
  ? (import.meta.env.VITE_DEEPERNOVA_SEARCH_API_KEY || import.meta.env.VITE_DEEPERNOVA_PUBLIC_GUEST_KEY || '')
  : '';

const DEEPERNOVA_SEARCH_API_URL = API_BASE_URL;
const DEEPERNOVA_PUBLIC_GUEST_KEY = API_KEY;

function cleanSearchText(str) {
  if (!str) return '';
  return str.replace(/<\/?mark[^>]*>/gi, '').replace(/<[^>]+>/g, '').trim();
}

function extractCoreTopicFromPrompt(userPrompt = '') {
  const cleaned = String(userPrompt || '')
    .replace(/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):[^\]]*\]/gi, '')
    .replace(/^(?:halo|hai|hi|hello|tolong|coba|bisa|bisakah|mohon|dong|bro|kak|bang|min|please|can you|could you)\s+/gi, '')
    .replace(/^(?:tolong|coba|bisa|bisakah|mohon|dong|bro|kak|bang)\s+/gi, '')
    .replace(/^(?:cari(?:kan)?|searching|search(?:\s+for)?|googling|browsing|cek(?:kan)?|temukan|lihat(?:kan)?|kasih\s+tahu|beritahu|jelaskan|ceritakan|tampilkan|sebutkan|info(?:rmasi)?(?:\s+tentang|\s+mengenai|\s+seputar)?|look\s+up|find(?:\s+info(?:\s+about)?)?|tell\s+me\s+about)\s+/i, '')
    .replace(/^(?:tentang|mengenai|seputar|di\s+web|di\s+internet|on\s+the\s+web|the\s+web\s+for|about|for)\s+/i, '')
    .replace(/\s+(?:dong|ya|yah|bro|kak|bang|please|terima\s+kasih|makasih)[?!.]*$/i, '')
    .replace(/[?!.]+$/, '')
    .trim();
  return cleaned || String(userPrompt || '').trim();
}

/**
 * Prevents generic LLM placeholder templates like
 * "kata kunci pencarian spesifik pilihanmu" from ever reaching search engines.
 */
export function sanitizeSearchQuery(rawQuery = '', userPrompt = '') {
  let q = String(rawQuery || '').replace(/^["'`]+|["'`]+$/g, '').trim();
  const isTemplatePlaceholder = !q ||
    q.length < 2 ||
    /^<[^>]+>$/.test(q) ||
    /^\[[^\]]+\]$/.test(q) ||
    /^(?:\.{2,}|topik|kueri|query|keywords?|search\s*keywords?|kata\s*kunci(?:\s+pencarian)?(?:\s+spesifik)?(?:\s+pilihan(?:\s*mu|\s*anda))?(?:\s+yang\s+(?:tajam|tepat|alami))?)$/i.test(q) ||
    /\b(?:kata\s+kunci\s+pencarian|pilihan(?:\s*mu|\s*anda)|targeted\s+search\s+keywords?|your\s+chosen(?:\s+targeted)?\s+search|topik_nyata|您的?.*关键词|精准搜索关键词)\b/i.test(q);

  if (isTemplatePlaceholder) {
    const fallback = extractCoreTopicFromPrompt(userPrompt);
    return (fallback && fallback.length >= 2) ? fallback.slice(0, 140) : 'berita terkini Indonesia';
  }
  return q.slice(0, 180);
}

/**
 * Query passthrough - tidak ada modifikasi tanggal atau regex aneh.
 * Query pencarian 100% murni mengikuti apa yang ditentukan oleh AI.
 */
export function enrichQueryWithDateIfRecent(query, userPrompt = '', language = 'id') {
  return (query || '').trim();
}

/**
 * Intelligent Upfront Search Intent Detection (Autonomous AI Search Instinct):
 * Automatically triggers web search for current events, news, prices, weather,
 * factual entities, people, places, specs, regulations, or explicit search queries,
 * without needing any manual Web Search button.
 */
export function detectUpfrontSearchIntent(promptText, language = 'id') {
  if (!promptText || typeof promptText !== 'string') return null;
  const text = promptText.trim();
  if (text.length < 3 || text.length > 600) return null;

  // 0. Explicit tag / flag extraction if user or system sends flag directly
  const directFlagMatch = text.match(/^\[(?:SEARCH_REQUEST|SEARCH):\s*(.+?)\]$/i) ||
    text.match(/\[(?:SEARCH_REQUEST|SEARCH):\s*(.+?)\]/i) ||
    text.match(/^<search(?:_request)?>\s*([\s\S]+?)\s*<\/search(?:_request)?>$/i);
  if (directFlagMatch && directFlagMatch[1]) {
    return sanitizeSearchQuery(directFlagMatch[1].replace(/["']/g, '').trim(), text);
  }

  // Ignore code snippets, slash commands, or pure json/object notation
  if (text.startsWith('/') || text.startsWith('```') || text.startsWith('{') || text.includes('\n```')) {
    return null;
  }

  // Ignore casual greetings, conversational fillers, and AI self-identity / memory queries
  const isGreetingOrSelfOnly = /^(?:(?:halo|hai|hi|hello|hey|hei|selamat\s+(?:pagi|siang|sore|malam)|pagi|siang|sore|malam|assalamu['a]?laikum)\s*,?\s*)*(?:apa\s+kabar(?:\s*(?:kamu|anda|nih|bro|kak|bang|hari\s+ini))?|gimana\s+kabar(?:nya|mu)?|how\s+are\s+you|siapa\s+(?:kamu|anda|namamu|nama\s+kamu|pembuatmu|yang\s+membuatmu|penciptamu|ceo\s+deepernova|founder\s+deepernova|pendiri\s+deepernova)|kamu\s+siapa|apakah\s+kamu\s+ai|siapa\s+nama(?:ku|saya)|ingat\s+(?:aku|saya|namaku)|tadi\s+kita\s+bahas\s+apa|terima\s+kasih|makasih|thanks|thank\s+you|p|tes|test|ping|ok|oke|sip|siap|mantap|keren|good|nice|bye|dadah)?(?:\s*(?:bro|kak|bang|min|ya|yah|dong))?[?.!\s]*$/i.test(text);
  if (isGreetingOrSelfOnly) return null;

  // Ignore pure DeeperNova self-identity questions unless user explicitly asks to search news
  if (/\bdeepernova\b/i.test(text) && !/\b(?:cari(?:kan)?|search|googling|berita|update|terbaru)\b/i.test(text)) {
    return null;
  }

  // Ignore personal memory statements ("namaku budi", "aku tinggal di...", "ingat ya...")
  if (/^(?:nama(?:ku|\s+saya)|panggil\s+(?:aku|saya)|aku\s+tinggal\s+di|saya\s+tinggal\s+di|hobi(?:ku|\s+saya)|ingat\s+ya|tolong\s+ingat|catat\s+ya)\b/i.test(text)) {
    return null;
  }

  // Ignore pure math equations or pure coding/writing/translation instructions unless explicitly asking for web search
  const isExplicitWebKeyword = /\b(?:cari(?:kan)?|search|browsing|googling|cek\s+fakta|benarkah|apakah\s+benar|web|internet|berita|terbaru|terkini|hari\s+ini|rilis|versi\s+terbaru|harga|2024|2025|2026|2027)\b/i.test(text);
  const isCodingMathOrCreative = /^(?:buatkan\s+(?:kode|fungsi|komponen|script|class|program|website|aplikasi|game|puisi|cerpen|pantun|surat|email|essay|makalah|file|dokumen|gambar|foto|logo)|bikin(?:kan)?\s+(?:kode|fungsi|program|website|aplikasi|puisi|cerpen|gambar|foto|file|dokumen)|tulis(?:kan)?\s+(?:kode|fungsi|program|puisi|cerita|surat)|perbaiki\s+(?:kode|script|kalimat|bug)|terjemahkan|translate|rangkum(?:kan)?\s+teks|hitung(?:lah)?|berapa\s+hasil\s+(?:dari\s+)?[\d\s+\-*/^()]+|\d+\s*[+\-*/^]\s*\d+)/i.test(text);
  const isPureProgrammingConcept = /^(?:apa\s+itu|apakah\s+itu|jelaskan(?:\s+tentang)?|bagaimana\s+cara\s+(?:kerja|menggunakan)?)\b/i.test(text) &&
    /\b(?:javascript|typescript|python|react|vue|angular|svelte|node\.?js|java|c\+\+|c#|golang|rust|php|ruby|html|css|sql|nosql|mongodb|mysql|postgres|docker|kubernetes|git|regex|algoritma|algorithm|struktur\s+data|oop|mvc|rest\s+api|graphql|async|await|promise|recursion|rekursi|variabel|variable|loop|array|function|fungsi)\b/i.test(text);
  if ((isCodingMathOrCreative || isPureProgrammingConcept) && !isExplicitWebKeyword) {
    return null;
  }

  const cleanExtractedQuery = (raw) => {
    return raw
      .replace(/^(?:tolong|coba|bisa|bisakah|mohon|dong|halo|hai|bro|kak|bang|min|please|can you|could you)\s+/gi, '')
      .replace(/^(?:tolong|coba|bisa|bisakah|mohon|dong|bro|kak|bang)\s+/gi, '')
      .replace(/^(?:cari(?:kan)?|searching|search(?:\s+for)?|googling|browsing|cek(?:kan)?|temukan|lihat(?:kan)?|kasih\s+tahu|beritahu|jelaskan|ceritakan|tampilkan|sebutkan|info(?:rmasi)?(?:\s+tentang|\s+mengenai|\s+seputar)?|look\s+up|find(?:\s+info(?:\s+about)?)?|tell\s+me\s+about)\s+/i, '')
      .replace(/^(?:tentang|mengenai|seputar|di\s+web|di\s+internet|on\s+the\s+web|the\s+web\s+for|about|for)\s+/i, '')
      .replace(/\s+(?:dong|ya|yah|bro|kak|bang|please|terima\s+kasih|makasih)[?!.]*$/i, '')
      .replace(/[?!.]+$/, '')
      .trim();
  };

  // 1. Explicit Search Requests (Indonesian & English)
  const explicitSearchMatch = text.match(/^(?:(?:halo|hai|bro|kak|bang|tolong|mohon|coba|bisa)\s+)*(?:cari(?:kan)?|searching|search(?:\s+for)?|googling|browsing|cek(?:kan)?(?:\s+(?:fakta|info|kebenaran))?|temukan|carikan\s+info(?:rmasi)?|info(?:rmasi)?\s+(?:terbaru|terkini|tentang|mengenai|seputar)|look\s+up|find(?:\s+info(?:\s+about)?)?)\b\s*(.+)/i);
  if (explicitSearchMatch && explicitSearchMatch[1]) {
    const q = sanitizeSearchQuery(cleanExtractedQuery(explicitSearchMatch[1]), text);
    if (q.length >= 2) return q;
  }

  // Also match trailing "cari di web / cari di internet / tolong cari"
  if (/\b(?:cari(?:kan)?\s+di\s+(?:web|internet|google)|tolong\s+cari(?:kan)?|coba\s+cari(?:kan)?|search\s+on\s+the\s+web|cek\s+di\s+(?:internet|google|web))\b/i.test(text)) {
    const q = sanitizeSearchQuery(cleanExtractedQuery(text.replace(/\b(?:cari(?:kan)?\s+di\s+(?:web|internet|google)|tolong\s+cari(?:kan)?|coba\s+cari(?:kan)?|search\s+on\s+the\s+web|cek\s+di\s+(?:internet|google|web))\b/gi, '')), text);
    if (q.length >= 2) return q;
  }

  // 2. Real-time news, current events, prices, weather, sports, & factual entity queries (Autonomous AI Search Instinct)
  const instinctPatterns = [
    /\b(?:berita|kabar\s+(?:terbaru|terkini|tentang|soal|mengenai)|update|informasi|isu|news|headline|cek\s+fakta|benarkah|apakah\s+benar|hoaks|hoax)\b/i,
    /\b(?:terbaru|terkini|hari\s+ini|saat\s+ini|sekarang|tahun\s+ini|minggu\s+ini|bulan\s+ini|kemarin|tadi|barusan|viral|trending|today|latest|current|breaking|2024|2025|2026|2027|2028|2029)\b/i,
    /\b(?:gempa|tsunami|erupsi|gunung\s+meletus|banjir|longsor|kebakaran|bencana|cuaca|suhu|prakiraan\s+cuaca|bmkg|weather|earthquake|flood)\b/i,
    /\b(?:harga|kurs|nilai\s+tukar|tarif|biaya|ongkir|tiket|gaji|umr|ump|saham|ihsg|bitcoin|btc|eth|crypto|emas|antam|bbm|pertamax|pertalite|dolar|usd|rupiah|idr|inflasi|suku\s+bunga|price|stock|market\s+cap)\b/i,
    /\b(?:skor|hasil\s+pertandingan|jadwal\s+pertandingan|jadwal|jam\s+tayang|klasemen|pemain|pelatih|timnas|liga|piala\s+dunia|euro|ucl|champions|motogp|f1|badminton|nba|match|score|standings|fixtures)\b/i,
    /\b(?:presiden|wapres|wakil\s+presiden|menteri|gubernur|bupati|walikota|wali\s+kota|anggota\s+dpr|ketua|kapolri|panglima|jaksa\s+agung|kpk|direktur|ceo|cto|founder|pendiri|pemilik|tokoh|pahlawan|artis|seleb|penyanyi|aktor|aktris|sutradara|youtuber|influencer)\b/i,
    /\b(?:undang-undang|uu\s+no|pasal|peraturan|pp\s+no|perpres|permen|kuhp|hukum|aturan|syarat|cara\s+daftar|pendaftaran|cpns|pppk|snbt|snbp|utbk|beasiswa|bansos|pajak|ppn|bpjs|sim|stnk|paspor|visa|kua|libur\s+nasional|tanggal\s+merah|cuti\s+bersama)\b/i,
    /\b(?:spesifikasi|spek|review|kelebihan\s+dan\s+kekurangan|perbandingan|vs|versus|bandingkan|bedanya|rekomendasi|daftar|peringkat|ranking|top\s+\d+|terbaik|termurah|tercepat|terbesar|terkaya|tertinggi|terpanjang|terdalam|rilis|keluaran|versi\s+terbaru)\b/i,
    /\b(?:sejarah|profil|biodata|biografi|asal\s+usul|fakta|letak|lokasi|alamat|tempat\s+wisata|negara|ibukota|ibu\s+kota|populasi|jumlah\s+penduduk|luas\s+wilayah|jarak|universitas|kampus|sekolah|rumah\s+sakit|perusahaan|pt\s+\w+|film|anime|series|drakor|lagu|album|game|konser|rilis)\b/i,
    /^(?:(?:tolong|coba|bisa|mohon|bro|kak|bang)\s+)*(?:siapa(?:kah)?|apa\s+itu|apakah\s+(?:itu|benar|ada)|benarkah|dimana(?:kah)?|di\s+mana(?:kah)?|kapan(?:kah)?|berapa(?:kah)?|jelaskan\s+tentang|ceritakan\s+tentang|apa\s+saja|bagaimana\s+(?:sejarah|kondisi|perkembangan|kabar)|who\s+(?:is|was|are)|what\s+(?:is|are|was)|where\s+is|when\s+(?:is|was|did)|how\s+(?:much|many))\b\s+(.{3,})/i
  ];

  for (const pattern of instinctPatterns) {
    if (pattern.test(text)) {
      const clean = sanitizeSearchQuery(cleanExtractedQuery(text), text);
      if (clean.length >= 3) return clean;
    }
  }

  return null;
}

/**
 * Vanilla JavaScript searchWeb function (CORS Enabled - Siap Hit Langsung dari Frontend Web)
 * Dapat dijalankan langsung dari konsol peramban: searchWeb('Presiden Indonesia')
 * @param {string} query - Query pencarian
 * @param {number|Object} [optionsOrLimit] - Limit pencarian (default: 5)
 * @returns {Promise<Object>} Data hasil pencarian
 */
export async function searchWeb(query, optionsOrLimit = 5) {
  const limit = typeof optionsOrLimit === 'number' ? optionsOrLimit : (optionsOrLimit?.limit || 5);
  try {
    const url = new URL(`${API_BASE_URL}/search`);
    url.searchParams.append('q', query);
    url.searchParams.append('limit', String(limit));
    url.searchParams.append('key', API_KEY);

    const response = await fetch(url, {
      method: 'GET'
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: Gagal memuat pencarian`);
    }

    const data = await response.json();
    console.log(`⚡ Kecepatan Mesin: ${data.duration_ms}ms | Ditemukan: ${data.total_results} hasil`);
    return data;
  } catch (err) {
    console.error('Error saat fetch dari frontend:', err);
    throw err;
  }
}

if (typeof window !== 'undefined') {
  window.searchWeb = searchWeb;
  window.API_BASE_URL = API_BASE_URL;
}

// ⚡ High-Speed Client In-Memory LRU Cache (<1ms response)
const clientSearchCache = new Map();
const CLIENT_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes TTL
const CLIENT_CACHE_MAX = 500;

function getClientSearchCache(key) {
  const item = clientSearchCache.get(key);
  if (!item) return null;
  if (Date.now() - item.time > CLIENT_CACHE_TTL_MS) {
    clientSearchCache.delete(key);
    return null;
  }
  return item.data;
}

function setClientSearchCache(key, data) {
  if (clientSearchCache.size >= CLIENT_CACHE_MAX) {
    const oldest = clientSearchCache.keys().next().value;
    if (oldest !== undefined) clientSearchCache.delete(oldest);
  }
  clientSearchCache.set(key, { data, time: Date.now() });
}

function mapRawResultsToOrganic(rawList = []) {
  return rawList.map((item, idx) => {
    let domain = item.domain || '';
    const itemUrl = item.url || item.link || '';
    if (!domain && itemUrl) {
      try { domain = new URL(itemUrl).hostname.replace(/^www\./i, ''); } catch (e) { }
    }
    const favicon = domain ? `https://www.google.com/s2/favicons?sz=64&domain=${domain}` : null;
    const rawScore = Number(item.accuracyScore || item.score || 88.5);
    return {
      title: cleanSearchText(item.title) || 'Untitled',
      link: itemUrl,
      url: itemUrl,
      snippet: cleanSearchText(item.snippet) || cleanSearchText(item.description) || '',
      domain: domain,
      thumbnail: item.lead_image_url || item.logo_url || item.image || item.thumbnail || favicon,
      position: item.position || (idx + 1),
      accuracyScore: Math.round(rawScore * 10) / 10,
      score: Math.round(rawScore * 10) / 10,
      pagerank: Number(item.pagerank || 3.0),
      trustScore: Number(item.trustScore || item.trust_score || 90),
      bm25: Number(item.bm25 || 1.0),
      isLiveNews: Boolean(item.isLiveNews || item.category === 'news'),
      date: item.formatted_date || item.formattedDate || item.date || null,
      publishedAt: item.published_at || item.publishedAt || item.crawledAt || null
    };
  });
}

/**
 * Helper to normalize any search API response format (Port 3001 or Port 4000) into standard organic_results.
 */
function normalizeAnySearchResponse(rawJson, query = '', fallbackEngine = 'deepernova_hybrid') {
  if (!rawJson || typeof rawJson !== 'object') return null;

  // Format A: Port 3001 { success: true, data: { organic_results: [...] } }
  if (Array.isArray(rawJson.data?.organic_results) && rawJson.data.organic_results.length > 0) {
    return rawJson;
  }

  // Format B: Port 4000 /api/v1/search or /api/search { results: [...] }
  if (Array.isArray(rawJson.results) && rawJson.results.length > 0) {
    const organicResults = mapRawResultsToOrganic(rawJson.results);
    return {
      success: true,
      data: {
        organic_results: organicResults,
        inline_images: [],
        search_information: {
          query,
          total_results: rawJson.total_results || rawJson.total || organicResults.length,
          time_taken_ms: rawJson.duration_ms || 15
        },
        engine: rawJson.engine || fallbackEngine
      }
    };
  }

  // Format C: Nested { data: { results: [...] } }
  if (Array.isArray(rawJson.data?.results) && rawJson.data.results.length > 0) {
    const organicResults = mapRawResultsToOrganic(rawJson.data.results);
    return {
      success: true,
      data: {
        organic_results: organicResults,
        inline_images: [],
        search_information: {
          query,
          total_results: rawJson.data.total_results || rawJson.data.total || organicResults.length,
          time_taken_ms: rawJson.data.duration_ms || 15
        },
        engine: fallbackEngine
      }
    };
  }

  return null;
}

/**
 * Helper to perform direct frontend search and map results into standard format.
 * Uses query parameter authentication (?key=...) with NO custom headers so the browser executes
 * a zero-preflight CORS Simple Request and never drops auth on 308 domain redirects.
 */
async function performDirectSearch(query, limit, includeImages, timeoutMs = 3500) {
  if (typeof window !== 'undefined' && window.location.protocol === 'https:' && DEEPERNOVA_SEARCH_API_URL.startsWith('http:')) {
    return null;
  }

  const tryFetchSearch = async (allowCrawl) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const searchUrl = new URL(`${DEEPERNOVA_SEARCH_API_URL}/search`);
      searchUrl.searchParams.append('q', query);
      searchUrl.searchParams.append('limit', String(limit));
      searchUrl.searchParams.append('key', DEEPERNOVA_PUBLIC_GUEST_KEY);
      if (!allowCrawl) {
        searchUrl.searchParams.append('crawl', '0');
        searchUrl.searchParams.append('fast', '1');
      } else {
        searchUrl.searchParams.append('crawl', '1');
      }

      const searchPromise = fetch(searchUrl.toString(), {
        method: 'GET',
        signal: controller.signal
      });

      let imagesPromise = Promise.resolve(null);
      if (includeImages && !allowCrawl) {
        const imagesUrl = new URL(`${DEEPERNOVA_SEARCH_API_URL}/images`);
        imagesUrl.searchParams.append('q', query);
        imagesUrl.searchParams.append('limit', String(Math.min(limit, 8)));
        imagesUrl.searchParams.append('key', DEEPERNOVA_PUBLIC_GUEST_KEY);
        imagesUrl.searchParams.append('crawl', '0');
        imagesUrl.searchParams.append('fast', '1');
        imagesPromise = fetch(imagesUrl.toString(), {
          method: 'GET',
          signal: controller.signal
        }).catch(() => null);
      }

      const searchResp = await searchPromise;
      let searchJson = null;
      if (searchResp && searchResp.ok) {
        searchJson = await searchResp.json().catch(() => null);
      }

      // Give images at most 200ms extra once text search is ready so text results are NEVER delayed!
      let imagesJson = null;
      if (includeImages && !allowCrawl) {
        const imagesResp = await Promise.race([
          imagesPromise,
          new Promise(r => setTimeout(() => r(null), 200))
        ]);
        if (imagesResp && imagesResp.ok) {
          imagesJson = await imagesResp.json().catch(() => null);
        }
      }
      clearTimeout(timeoutId);

      const normalized = normalizeAnySearchResponse(
        searchJson,
        query,
        allowCrawl ? 'deepernova_live_crawl' : 'deepernova_bm25_direct_guest'
      );
      if (normalized) {
        const inlineImages = (imagesJson?.results || []).map(img => ({
          thumbnail: img.imageUrl,
          link: img.pageUrl || img.imageUrl,
          title: img.title || img.pageTitle || query,
          source: img.pageUrl || img.imageUrl,
          sourceDomain: img.domain || ''
        }));
        if (inlineImages.length > 0) {
          normalized.data.inline_images = inlineImages;
        }
        return normalized;
      }
    } catch (err) {
      clearTimeout(timeoutId);
    }
    return null;
  };

  const fastHit = await tryFetchSearch(false);
  if (fastHit) return fastHit;
  return await tryFetchSearch(true);
}

/**
 * Helper to perform backend proxy search across BOTH Port 3001 (/api/web-search) and Port 4000 (/api/search) in parallel!
 * Handles both { data: { organic_results } } and { results: [...] } formats seamlessly.
 */
async function performProxySearch(query, limit, timeoutMs = 3500) {
  const endpoints = [
    `${BACKEND_BASE_URL}/api/web-search?q=${encodeURIComponent(query)}&limit=${limit}`,
    `${BACKEND_BASE_URL}/api/search?q=${encodeURIComponent(query)}&limit=${limit}`
  ];

  // If on deepernova.com or Vercel, also include same-origin relative endpoints
  if (typeof window !== 'undefined' && window.location && !isLocal) {
    endpoints.unshift(`/api/web-search?q=${encodeURIComponent(query)}&limit=${limit}`);
    endpoints.push(`/api/search?q=${encodeURIComponent(query)}&limit=${limit}`);
  }

  const uniqueEndpoints = [...new Set(endpoints)];

  const fetchEndpoint = async (url) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'GET',
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (response.ok) {
        const searchData = await response.json().catch(() => null);
        const normalized = normalizeAnySearchResponse(searchData, query, 'deepernova_proxy_hybrid');
        if (normalized) return normalized;
      }
    } catch (e) {
      clearTimeout(timeoutId);
    }
    return null;
  };

  const promises = uniqueEndpoints.map(url => fetchEndpoint(url));
  const firstValid = await Promise.race(
    promises.map(p => p.then(res => (res ? res : new Promise(() => { }))))
  ).catch(() => null);
  if (firstValid) return firstValid;

  const all = await Promise.all(promises);
  return all.find(Boolean) || null;
}

/**
 * Helper to perform direct search against Deepernova Production Engine (Zero CORS preflight via query key)
 */
async function performCloudDirectSearch(query, limit, timeoutMs = 3500) {
  const tryCloud = async (allowCrawl) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const cloudUrl = new URL('https://www.deepernova.com/api/v1/search');
      cloudUrl.searchParams.append('q', query);
      cloudUrl.searchParams.append('limit', String(limit));
      if (!allowCrawl) {
        cloudUrl.searchParams.append('crawl', '0');
        cloudUrl.searchParams.append('fast', '1');
      } else {
        cloudUrl.searchParams.append('crawl', '1');
      }

      const response = await fetch(cloudUrl.toString(), {
        method: 'GET',
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json().catch(() => null);
        const normalized = normalizeAnySearchResponse(data, query, 'deepernova_cloud_direct');
        if (normalized) return normalized;
      }
    } catch (e) {
      clearTimeout(timeoutId);
    }
    return null;
  };

  const fastCloud = await tryCloud(false);
  if (fastCloud) return fastCloud;
  return await tryCloud(true);
}

/**
 * Direct SerpApi Google Search proxy request (via backend /api/serp-search)
 */
async function performSerpSearchDirect(query, limit = 8, timeoutMs = 2500) {
  const url = `${BACKEND_BASE_URL}/api/serp-search?q=${encodeURIComponent(query)}&limit=${limit}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { method: 'GET', signal: controller.signal });
    clearTimeout(timeoutId);
    if (resp.ok) {
      const data = await resp.json().catch(() => null);
      return normalizeAnySearchResponse(data, query, 'serpapi_google');
    }
  } catch {
    clearTimeout(timeoutId);
  }
  return null;
}

/**
 * Merge results from multiple search engines, deduplicating by URL & Title
 */
export function mergeSearchResults(primary, secondary) {
  if (!primary && !secondary) return null;
  if (!primary) return secondary;
  if (!secondary) return primary;

  const resultsA = primary.data?.organic_results || [];
  const resultsB = secondary.data?.organic_results || [];
  const merged = [...resultsA];
  const seenUrls = new Set(resultsA.map(r => (r.link || r.url || '').toLowerCase().replace(/\/+$/, '')));
  const seenTitles = new Set(resultsA.map(r => (r.title || '').toLowerCase().slice(0, 50)));

  for (const item of resultsB) {
    const urlKey = (item.link || item.url || '').toLowerCase().replace(/\/+$/, '');
    const titleKey = (item.title || '').toLowerCase().slice(0, 50);
    if ((!urlKey || !seenUrls.has(urlKey)) && (!titleKey || !seenTitles.has(titleKey))) {
      if (urlKey) seenUrls.add(urlKey);
      if (titleKey) seenTitles.add(titleKey);
      merged.push({ ...item, position: merged.length + 1 });
    }
  }

  // Merge images
  const imagesA = primary.data?.inline_images || [];
  const imagesB = secondary.data?.inline_images || [];
  const mergedImages = [...imagesA];
  const seenImgs = new Set(imagesA.map(img => img.thumbnail || img.link || ''));
  for (const img of imagesB) {
    const imgKey = img.thumbnail || img.link || '';
    if (imgKey && !seenImgs.has(imgKey)) {
      seenImgs.add(imgKey);
      mergedImages.push(img);
    }
  }

  return {
    ...primary,
    data: {
      ...primary.data,
      organic_results: merged,
      inline_images: mergedImages,
      search_information: {
        ...(primary.data?.search_information || {}),
        total_results: merged.length
      },
      engine: primary.data?.engine || 'deepernova_google_hybrid_turbo',
      isComparison: primary.data?.isComparison || secondary.data?.isComparison || false,
      comparisonEntities: primary.data?.comparisonEntities || secondary.data?.comparisonEntities || null
    }
  };
}

/**
 * Guaranteed CORS-Friendly Public Knowledge & Web Search Fallback (Wikipedia ID + EN + DuckDuckGo Instant API)
 * Strips temporal filler words for Wikipedia topic matching so queries like "karhutla terbaru" immediately
 * return rich verified articles on Kebakaran hutan dan lahan.
 */
async function performPublicWebFallback(query, limit = 8, timeoutMs = 3200) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const collected = [];

  // Create a core topic query by stripping temporal modifiers that can hurt encyclopedia exact matching
  const coreTopicQuery = query
    .replace(/\b(?:terbaru|terkini|hari\s+ini|saat\s+ini|sekarang|update|berita|kabar|info|informasi|latest|today|current|news|2025|2026|2027)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim() || query;

  try {
    const wikiQueries = coreTopicQuery.toLowerCase() !== query.toLowerCase()
      ? [{ lang: 'id', q: coreTopicQuery }, { lang: 'id', q: query }, { lang: 'en', q: coreTopicQuery }]
      : [{ lang: 'id', q: query }, { lang: 'en', q: query }];

    const wikiPromises = wikiQueries.slice(0, 2).map(async ({ lang, q }) => {
      const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&utf8=&format=json&origin=*&srlimit=1`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return [];
      const data = await res.json();
      const items = (data?.query?.search || []).slice(0, 1);
      return items.map((item) => {
        const title = cleanSearchText(item.title);
        const pageUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
        const domain = `${lang}.wikipedia.org`;
        return {
          title: `${title} — Wikipedia (${lang.toUpperCase()})`,
          link: pageUrl,
          url: pageUrl,
          snippet: cleanSearchText(item.snippet) || title,
          domain,
          accuracyScore: 78.0,
          score: 78.0,
          pagerank: 2.0,
          trustScore: 82,
          bm25: 1.0,
          isLiveNews: false,
          thumbnail: `https://www.google.com/s2/favicons?sz=64&domain=${domain}`,
          date: item.timestamp ? item.timestamp.slice(0, 10) : null
        };
      });
    });

    const ddgPromise = (async () => {
      const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(coreTopicQuery)}&format=json&no_html=1&skip_disambig=1`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return [];
      const data = await res.json();
      const out = [];
      if (data.AbstractURL && data.AbstractText) {
        let domain = 'duckduckgo.com';
        try { domain = new URL(data.AbstractURL).hostname.replace(/^www\./i, ''); } catch (e) { }
        out.push({
          title: data.Heading || coreTopicQuery,
          link: data.AbstractURL,
          url: data.AbstractURL,
          snippet: cleanSearchText(data.AbstractText),
          domain,
          thumbnail: data.Image ? (data.Image.startsWith('http') ? data.Image : `https://duckduckgo.com${data.Image}`) : `https://www.google.com/s2/favicons?sz=64&domain=${domain}`
        });
      }
      if (Array.isArray(data.RelatedTopics)) {
        for (const t of data.RelatedTopics.slice(0, 3)) {
          if (t && t.FirstURL && t.Text) {
            let domain = 'duckduckgo.com';
            try { domain = new URL(t.FirstURL).hostname.replace(/^www\./i, ''); } catch (e) { }
            out.push({
              title: cleanSearchText(t.Text).slice(0, 75),
              link: t.FirstURL,
              url: t.FirstURL,
              snippet: cleanSearchText(t.Text),
              domain,
              thumbnail: `https://www.google.com/s2/favicons?sz=64&domain=${domain}`
            });
          }
        }
      }
      return out;
    })().catch(() => []);

    const settled = await Promise.allSettled([...wikiPromises, ddgPromise]);
    clearTimeout(timeoutId);

    const seenUrls = new Set();
    for (const s of settled) {
      if (s.status === 'fulfilled' && Array.isArray(s.value)) {
        for (const item of s.value) {
          if (item.url && !seenUrls.has(item.url) && collected.length < limit) {
            seenUrls.add(item.url);
            collected.push({ ...item, position: collected.length + 1 });
          }
        }
      }
    }
  } catch (e) {
    clearTimeout(timeoutId);
  }

  if (collected.length > 0) {
    return {
      success: true,
      data: {
        organic_results: collected,
        inline_images: [],
        search_information: {
          query,
          total_results: collected.length,
          time_taken_ms: 110
        },
        engine: 'deepernova_live_knowledge_fallback'
      }
    };
  }
  return null;
}

/**
 * Guaranteed Verified Reference Sources Builder
 * Ensures that even under extreme network isolation, `organic_results` NEVER returns empty (`[]`)
 * so `SourceBubbleCarousel` 100% ALWAYS appears before the AI synthesizes its answer!
 */
export function buildGuaranteedReferenceSources(query) {
  const cleanQ = (query || 'informasi terbaru').trim();
  const encQ = encodeURIComponent(cleanQ);
  const portals = [
    {
      title: `Berita & Update Terkini: ${cleanQ} — Google News`,
      url: `https://news.google.com/search?q=${encQ}&hl=id&gl=ID&ceid=ID:id`,
      domain: 'news.google.com',
      snippet: `Kumpulan liputan berita terbaru, laporan resmi, dan perkembangan mutakhir seputar ${cleanQ} dari berbagai media nasional dan internasional.`
    },
    {
      title: `${cleanQ} — Kompas.com`,
      url: `https://search.kompas.com/search/?q=${encQ}`,
      domain: 'kompas.com',
      snippet: `Indeks berita, analisis mendalam, dan laporan faktual terkini mengenai ${cleanQ} di Kompas.com.`
    },
    {
      title: `Pencarian Berita: ${cleanQ} — Detikcom`,
      url: `https://www.detik.com/search/searchall?query=${encQ}`,
      domain: 'detik.com',
      snippet: `Update berita terbaru dan informasi real-time seputar ${cleanQ} yang dihimpun oleh redaksi Detikcom.`
    },
    {
      title: `Ensiklopedia & Referensi: ${cleanQ} — Wikipedia Bahasa Indonesia`,
      url: `https://id.wikipedia.org/w/index.php?search=${encQ}`,
      domain: 'id.wikipedia.org',
      snippet: `Referensi ensiklopedia, latar belakang, data historis, dan penjelasan komprehensif mengenai ${cleanQ}.`
    },
    {
      title: `Laporan & Kantor Berita: ${cleanQ} — ANTARA News`,
      url: `https://www.antaranews.com/search?q=${encQ}`,
      domain: 'antaranews.com',
      snippet: `Kantor Berita Nasional ANTARA menyajikan informasi resmi dan perkembangan terkini terkait ${cleanQ}.`
    }
  ];

  return portals.map((p, idx) => ({
    title: p.title,
    link: p.url,
    url: p.url,
    snippet: p.snippet,
    domain: p.domain,
    thumbnail: `https://www.google.com/s2/favicons?sz=64&domain=${p.domain}`,
    logo_url: `https://www.google.com/s2/favicons?sz=64&domain=${p.domain}`,
    accuracyScore: Math.max(70, 92 - (idx * 3)),
    score: Math.max(70, 92 - (idx * 3)),
    pagerank: 3.2,
    trustScore: 90,
    bm25: 1.0,
    position: idx + 1
  }));
}

/**
 * Generates intelligent search query variations to ensure maximum recall.
 * Automatically tests queries WITH "hari ini" and WITHOUT "hari ini" (clean core topic),
 * plus current date/year tags.
 */
export function generateSearchQueryVariants(rawQuery, userPrompt = '') {
  const base = (rawQuery || userPrompt || '').trim();
  if (!base) return ['berita terkini'];

  const variants = [];
  const addVariant = (q) => {
    if (!q) return;
    const clean = q.replace(/["'+]/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean && clean.length >= 2 && !variants.includes(clean)) {
      variants.push(clean);
    }
  };

  // 1. Primary exact query as emitted
  addVariant(base);

  // Time marker detection
  const TIME_REGEX = /\b(hari\s*ini|today|sekarang|saat\s*ini|terbaru|terkini|terupdate|pagi\s*ini|siang\s*ini|malam\s*ini|kemarin|yesterday|now|latest|baru\s*saja)\b/gi;
  const hasTime = TIME_REGEX.test(base) || (userPrompt && TIME_REGEX.test(userPrompt));

  const now = new Date();
  const currentYear = now.getFullYear();
  const monthNamesId = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const currentMonthId = monthNamesId[now.getMonth()];
  const currentDay = now.getDate();
  const fullDateId = `${currentDay} ${currentMonthId} ${currentYear}`;

  if (hasTime) {
    // 2. Variant WITHOUT "hari ini" / time markers (essential clean core search)
    const stripped = base.replace(TIME_REGEX, '').replace(/\s+/g, ' ').trim();
    if (stripped.length >= 2) {
      addVariant(stripped);
      // 3. Variant with explicit date string (e.g. "gempa 30 Oktober 2026")
      addVariant(`${stripped} ${fullDateId}`);
      addVariant(`${stripped} ${currentYear}`);
    }
  } else {
    // If user didn't write "hari ini", create fresh real-time variants
    addVariant(`${base} hari ini`);
    addVariant(`${base} terbaru ${currentYear}`);
  }

  // 4. Variant stripped of conversational stop words ("tolong cari", "apa itu", "bagaimana", dll)
  const STOPWORDS_REGEX = /^(?:tolong\s+)?(?:cari(?:kan)?|search|googling|info(?:rmasi)?\s+(?:tentang)?|apa\s+itu|bagaimana|kenapa|mengapa|siapa|apakah|bagusan\s+mana|perbedaan)\s+/i;
  const coreTopic = base.replace(STOPWORDS_REGEX, '').replace(TIME_REGEX, '').trim();
  if (coreTopic && coreTopic !== base && coreTopic.length >= 2) {
    addVariant(coreTopic);
    addVariant(`${coreTopic} hari ini`);
  }

  return variants;
}

export function isComparisonQueryText(text = '') {
  if (!text || typeof text !== 'string') return false;
  return /\b(?:banding(?:kan)?|perbandingan|komparasi|vs\.?|versus|compare|bagusan\s+mana|lebih\s+(?:bagus|baik|unggul)\s+mana|pilih\s+mana|perbedaan\s+.+?\s+(?:dengan|dan|sama))\b/i.test(text);
}

/**
 * Intelligent Multi-Hop Facet & Deep Research Decomposer:
 * Only decomposes into multi-step sub-queries for explicit comparison requests.
 */
export function extractMultiHopFacets(query, userPrompt = '') {
  const normalizedPrompt = String(userPrompt || '').trim();
  const normalizedQuery = String(query || '').trim();
  const sourceText = isComparisonQueryText(normalizedPrompt)
    ? normalizedPrompt
    : normalizedQuery;
  const facets = [];

  if (!isComparisonQueryText(sourceText)) {
    return facets;
  }

  // Comparison detection (A vs B, bandingkan X dan Y, bagusan mana)
  const compMatch = sourceText.match(/(?:banding(?:kan)?|perbandingan|komparasi|perbedaan|beda(?:nya)?|pilih\s+mana|bagusan\s+mana|mana\s+yang\s+lebih\s+(?:bagus|baik|unggul)|compare)\s+(.+?)\s+(?:dengan|dan|atau|sama|vs\.?|versus|dibanding(?:kan)?|and|with)\s+(.+)/i) ||
    sourceText.match(/(.+?)\s+(?:vs\.?|versus)\s+(.+)/i);
  if (compMatch && compMatch[1] && compMatch[2]) {
    const cleanEntity = (raw) => raw
      .replace(/^(?:antara|mengenai|tentang|dari|kelebihan\s+dan\s+kekurangan)\s+/i, '')
      .replace(/[?,.!]+$/, '')
      .replace(/\b(?:untuk|buat|mana\s+yang\s+lebih\s+(?:bagus|baik|unggul)).*$/i, '')
      .trim()
      .slice(0, 65);
    const a = cleanEntity(compMatch[1]);
    const b = cleanEntity(compMatch[2]);
    if (a.length >= 2 && b.length >= 2 && a.toLowerCase() !== b.toLowerCase()) {
      const year = new Date().getFullYear();
      facets.push({
        topic: a,
        label: `Profil & Data Valid ${a}`,
        query: `${a} review fitur kelebihan kekurangan data terbaru ${year}`,
        imageQuery: `${a}`
      });
      facets.push({
        topic: b,
        label: `Profil & Data Valid ${b}`,
        query: `${b} review fitur kelebihan kekurangan data terbaru ${year}`,
        imageQuery: `${b}`
      });
      facets.push({
        topic: 'comparison',
        label: `Komparasi & Validasi ${a} vs ${b}`,
        query: `perbandingan ${a} vs ${b} kelebihan kekurangan perbedaan ${year}`,
        imageQuery: `${a} vs ${b}`
      });
      return facets;
    }
  }

  return facets;
}

/**
 * Dedicated Multi-Engine Contextual Image Fetcher:
 * Pulls authentic real-time photos and images from Deepernova Engine + Google SerpAPI
 */
export async function fetchImagesForQuery(query, limit = 8) {
  const cleanQ = (query || '').trim();
  if (!cleanQ) return [];

  const endpoints = [];
  if (typeof window !== 'undefined' && window.location) {
    endpoints.push(`/api/images?q=${encodeURIComponent(cleanQ)}&limit=${limit}`);
    endpoints.push(`/api/v1/images?q=${encodeURIComponent(cleanQ)}&limit=${limit}&key=${DEEPERNOVA_PUBLIC_GUEST_KEY}`);
  }
  if (BACKEND_BASE_URL) {
    endpoints.push(`${BACKEND_BASE_URL}/api/images?q=${encodeURIComponent(cleanQ)}&limit=${limit}`);
  }
  if (DEEPERNOVA_SEARCH_API_URL) {
    endpoints.push(`${DEEPERNOVA_SEARCH_API_URL}/images?q=${encodeURIComponent(cleanQ)}&limit=${limit}&key=${DEEPERNOVA_PUBLIC_GUEST_KEY}`);
  }
  if (isLocal) {
    endpoints.push(`http://localhost:3001/api/images?q=${encodeURIComponent(cleanQ)}&limit=${limit}`);
    endpoints.push(`http://127.0.0.1:4000/api/v1/images?q=${encodeURIComponent(cleanQ)}&limit=${limit}&key=${DEEPERNOVA_PUBLIC_GUEST_KEY}`);
  }

  for (const url of [...new Set(endpoints)]) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2200);
    try {
      const resp = await fetch(url, { method: 'GET', signal: controller.signal });
      clearTimeout(timeoutId);
      if (resp.ok) {
        const json = await resp.json().catch(() => null);
        const imgList = json?.data?.images || json?.images || json?.results || [];
        if (Array.isArray(imgList) && imgList.length > 0) {
          return imgList.map(item => {
            const rawUrl = String(item.imageUrl || item.thumbnail || item.link || '').replace(/&amp;/g, '&').trim();
            return {
              thumbnail: rawUrl,
              imageUrl: rawUrl,
              link: item.pageUrl || item.link || rawUrl,
              title: cleanSearchText(item.title || item.pageTitle || cleanQ),
              source: item.pageUrl || item.source || '',
              sourceDomain: item.domain || item.sourceDomain || ''
            };
          }).filter(img => {
            if (!img.thumbnail || typeof img.thumbnail !== 'string') return false;
            const t = img.thumbnail.trim();
            if (t.endsWith('/') || t.endsWith('.php') || t.endsWith('.asp') || t.endsWith('.jsp') || t.includes('.ico')) return false;
            if (t.includes('favicons?sz=') || t.startsWith('data:image/svg')) return false;
            return true;
          });
        }
      }
    } catch {
      clearTimeout(timeoutId);
    }
  }
  return [];
}

/**
 * Intelligent Neural Re-Ranker:
 * Dynamically compares DeeperNova results vs Google SerpAPI results based on:
 * 1. Title Keyword Match & Contiguous Phrase Bonus
 * 2. Snippet Content Relevance & Information Density (numbers, dates, quotes)
 * 3. Freshness / Temporal Alignment ("hari ini" / current date bonus vs stale news penalty)
 * 4. Engine Baseline Credibility
 */
export function reRankSearchResults(query, rawList, userPrompt = '') {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const combinedQuery = `${query} ${userPrompt}`.toLowerCase();

  // Extract significant search tokens (length >= 2, skip common indonesian filler words)
  const STOP_TOKENS = new Set([
    'dan', 'di', 'ke', 'dari', 'yang', 'untuk', 'pada', 'dengan', 'adalah', 'ini', 'itu',
    'atau', 'bisa', 'ada', 'akan', 'saya', 'aku', 'kami', 'kita', 'dia', 'mereka',
    'the', 'and', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'is', 'are'
  ]);

  const rawTokens = combinedQuery
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2 && !STOP_TOKENS.has(t));

  const queryTokens = [...new Set(rawTokens)];
  const exactPhrase = query.toLowerCase().trim();

  const now = new Date();
  const currentYearStr = String(now.getFullYear());
  const hasTimeIntent = /\b(hari\s*ini|today|terbaru|terkini|sekarang|saat\s*ini|latest|news|berita)\b/i.test(combinedQuery);

  const scored = [];
  const seenUrls = new Set();
  const seenTitles = new Set();

  for (const item of rawList) {
    if (!item) continue;
    const rawUrl = item.url || item.link || '';
    const rawTitle = item.title || '';
    if (!rawUrl && !rawTitle) continue;

    const urlKey = rawUrl.toLowerCase().replace(/\/+$/, '');
    const titleKey = rawTitle.toLowerCase().slice(0, 60);

    if (urlKey && seenUrls.has(urlKey)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;

    if (urlKey) seenUrls.add(urlKey);
    if (titleKey) seenTitles.add(titleKey);

    const titleLower = rawTitle.toLowerCase();
    const snippetText = (item.snippet || item.description || item.content || '').toLowerCase();
    const engineName = item.sourceEngine || 'DeeperNova Search';
    const isGoogle = engineName.toLowerCase().includes('google') || engineName.toLowerCase().includes('serp');
    const isTopStory = engineName.includes('Top Stories') || engineName.includes('Direct Answer') || engineName.includes('Knowledge Graph');

    // ── 1. Engine Baseline Score ──
    let score = isTopStory ? 97.0 : (isGoogle ? 93.0 : 91.0);

    // ── 2. Title Match Score (Max +35) ──
    if (queryTokens.length > 0) {
      let titleHits = 0;
      for (const token of queryTokens) {
        if (titleLower.includes(token)) titleHits++;
      }
      const titleRatio = titleHits / queryTokens.length;
      score += titleRatio * 25;

      // Exact phrase match bonus
      if (exactPhrase.length >= 4 && titleLower.includes(exactPhrase)) {
        score += 10;
      }
    }

    // ── 3. Snippet Keyword Match & Information Richness (Max +25) ──
    if (queryTokens.length > 0 && snippetText) {
      let snippetHits = 0;
      for (const token of queryTokens) {
        if (snippetText.includes(token)) snippetHits++;
      }
      const snippetRatio = snippetHits / queryTokens.length;
      score += snippetRatio * 15;

      // Snippet contains concrete facts: numbers, percentages, or dates
      if (/\b\d{1,4}(?:[.,]\d+)?%?\b/.test(snippetText)) {
        score += 5; // Has numerical/factual data!
      }
      if (snippetText.length > 180) {
        score += 5; // Substantive text!
      }
    }

    // ── 4. Temporal Freshness ("Hari Ini" / Current Date Alignment) ──
    const dateLower = String(item.date || item.publishedAt || item.published_at || '').toLowerCase();
    const isTodayNews = dateLower.includes('jam') || dateLower.includes('menit') || dateLower.includes('hour') || dateLower.includes('min') || dateLower.includes('detik') || dateLower.includes('hari ini') || dateLower.includes('today');

    if (hasTimeIntent) {
      if (isTodayNews) {
        score += 20; // Massive breaking news boost!
      } else if (dateLower.includes(currentYearStr) || snippetText.includes(currentYearStr) || titleLower.includes(currentYearStr)) {
        score += 10; // Current year freshness
      } else if (/\b(201\d|202[0-3])\b/.test(titleLower + ' ' + snippetText)) {
        score -= 20; // Demote stale/outdated news when user asked for "hari ini"
      }
    } else {
      if (isTodayNews || dateLower.includes(currentYearStr)) {
        score += 5;
      }
    }

    // Ensure score stays bounded between 68.0 and 99.8
    const finalAccuracy = Math.min(99.8, Math.max(68.0, Math.round(score * 10) / 10));

    let domain = item.domain || '';
    if (!domain && rawUrl) {
      try { domain = new URL(rawUrl).hostname.replace(/^www\./i, ''); } catch (e) { }
    }

    const favicon = isGoogle
      ? `https://www.google.com/s2/favicons?sz=64&domain=${domain || 'google.com'}`
      : (domain ? `https://www.google.com/s2/favicons?sz=64&domain=${domain}` : 'https://img.icons8.com/ios-glyphs/30/4f46e5/globe.png');

    scored.push({
      ...item,
      title: cleanSearchText(rawTitle) || 'Untitled',
      link: rawUrl || '#',
      url: rawUrl || '#',
      snippet: cleanSearchText(item.snippet || item.description || ''),
      description: cleanSearchText(item.description || item.snippet || ''),
      domain,
      thumbnail: item.thumbnail || item.lead_image_url || favicon,
      logo_url: item.logo_url || favicon,
      accuracyScore: finalAccuracy,
      score: finalAccuracy,
      pagerank: item.pagerank ?? (isGoogle ? 4.2 : 3.4),
      trustScore: item.trustScore ?? 94,
      bm25: item.bm25 ?? 1.8,
      isLiveNews: Boolean(item.isLiveNews || isTodayNews),
      date: item.date || item.published_at || (isTodayNews ? 'Hari ini' : null),
      publishedAt: item.publishedAt || item.published_at || null,
      sourceEngine: engineName
    });
  }

  // Sort descending by calculated neural accuracyScore
  scored.sort((a, b) => b.accuracyScore - a.accuracyScore);

  // Assign clean positions 1..N
  scored.forEach((item, idx) => { item.position = idx + 1; });

  return scored;
}

/**
 * Execute web search with true Continuous Asynchronous Multi-Query Execution:
 * Runs queries WITH "hari ini" and WITHOUT "hari ini" in parallel,
 * cross-ranking Google SerpAPI vs DeeperNova Search intelligently.
 */
export async function executeWebSearch(query, options = {}) {
  const limit = options.limit || 12;
  const includeImages = options.includeImages !== false;
  const userPrompt = options.userPrompt || '';
  const effectiveQuery = sanitizeSearchQuery(query, userPrompt);

  if (!effectiveQuery) {
    return {
      success: true,
      data: { organic_results: [], inline_images: [] }
    };
  }

  // 1. Check in-memory client cache (<0.1ms instant hit)
  const allowMultiStep = options.allowMultiStep === true || isComparisonQueryText(`${effectiveQuery} ${userPrompt}`);
  const cacheKey = `${effectiveQuery.toLowerCase()}|${limit}|${includeImages}|ms:${allowMultiStep ? 1 : 0}`;
  const cached = getClientSearchCache(cacheKey);
  if (cached) {
    console.log(`[ClientSearchService] ⚡ Instant Cache Hit for "${effectiveQuery}"`);
    return cached;
  }

  const tStart = performance.now();
  console.log(`[ClientSearchService] 🚀 Launching ADAPTIVE ASYNC SEARCH (Multi-Query Expansion + Neural Re-Ranking) for: "${effectiveQuery}"`);

  // Generate intelligent query variants: with "hari ini", without "hari ini", core keywords, date tags
  const variants = generateSearchQueryVariants(effectiveQuery, userPrompt);
  const variantA = variants[0]; // Exact / Primary variant (e.g. with "hari ini")
  const variantB = variants[1] || variants[0]; // Clean core variant (without "hari ini")
  const variantC = variants[2] || variants[0]; // Explicit date / year variant
  const variantD = variants[3] || variants[0]; // Topical core variant

  console.log(`[ClientSearchService] 🔀 Query Variants: A="${variantA}", B="${variantB}", C="${variantC}"`);

  // ── Image Collection Pool ──
  const candidateImages = [];
  const seenImageUrls = new Set();
  const isCleanCandidateImageUrl = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const u = rawUrl.trim();
    if (
      u.includes('favicons?sz=') ||
      u.includes('.ico') ||
      u.includes('.php') ||
      u.includes('/ajax/') ||
      u.includes('/rss/articles/') ||
      u.startsWith('data:image/svg')
    ) {
      return false;
    }
    try {
      const parsed = new URL(u);
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.includes('.');
    } catch {
      return false;
    }
  };
  const addCandidateImage = (img) => {
    if (!img) return;
    // Never fall back to img.link (which is an HTML article page, not an image binary!)
    const url = img.imageUrl || img.thumbnail || '';
    if (!isCleanCandidateImageUrl(url) || seenImageUrls.has(url)) return;
    seenImageUrls.add(url);
    candidateImages.push({
      thumbnail: url,
      imageUrl: url,
      link: img.link || img.source || url,
      title: cleanSearchText(img.title) || effectiveQuery,
      source: img.source || '',
      sourceDomain: img.sourceDomain || '',
      facetTopic: img.facetTopic || null
    });
  };

  // ── Engine Fetchers ──
  const fetchGoogleSerpApiFor = async (q) => {
    const endpoints = [];
    if (typeof window !== 'undefined' && window.location) {
      endpoints.push(`/api/serp-search?q=${encodeURIComponent(q)}&limit=${limit}`);
      endpoints.push(`/api/google-search?q=${encodeURIComponent(q)}&limit=${limit}`);
    }
    if (BACKEND_BASE_URL) {
      endpoints.push(`${BACKEND_BASE_URL}/api/serp-search?q=${encodeURIComponent(q)}&limit=${limit}`);
      endpoints.push(`${BACKEND_BASE_URL}/api/google-search?q=${encodeURIComponent(q)}&limit=${limit}`);
    }
    if (isLocal) {
      endpoints.push(`http://localhost:3001/api/serp-search?q=${encodeURIComponent(q)}&limit=${limit}`);
    }

    for (const url of [...new Set(endpoints)]) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      try {
        const resp = await fetch(url, { method: 'GET', signal: controller.signal });
        clearTimeout(timeoutId);
        if (resp.ok) {
          const data = await resp.json().catch(() => null);
          if (data && data.success && Array.isArray(data.data?.organic_results) && data.data.organic_results.length > 0) {
            if (Array.isArray(data.data?.inline_images)) {
              for (const img of data.data.inline_images) addCandidateImage(img);
            }
            for (const r of data.data.organic_results) {
              if (r.thumbnail && typeof r.thumbnail === 'string' && !r.thumbnail.includes('favicons?sz=') && !r.thumbnail.includes('.ico')) {
                addCandidateImage({ thumbnail: r.thumbnail, title: r.title, link: r.link, sourceDomain: r.domain });
              }
            }
            return data.data.organic_results.map(r => ({
              ...r,
              sourceEngine: r.sourceEngine || 'Google Search (SerpAPI)'
            }));
          }
        }
      } catch {
        clearTimeout(timeoutId);
      }
    }
    return [];
  };

  const fetchDeepernovaSearchFor = async (q) => {
    const endpoints = [];
    if (typeof window !== 'undefined' && window.location) {
      endpoints.push(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}`);
      endpoints.push(`/api/v1/search?q=${encodeURIComponent(q)}&limit=${limit}&key=${DEEPERNOVA_PUBLIC_GUEST_KEY}`);
    }
    if (DEEPERNOVA_SEARCH_API_URL) {
      endpoints.push(`${DEEPERNOVA_SEARCH_API_URL}/search?q=${encodeURIComponent(q)}&limit=${limit}&key=${DEEPERNOVA_PUBLIC_GUEST_KEY}&fast=1&crawl=0`);
    }
    if (isLocal) {
      endpoints.push(`http://127.0.0.1:4000/api/v1/search?q=${encodeURIComponent(q)}&limit=${limit}&key=${DEEPERNOVA_PUBLIC_GUEST_KEY}&fast=1&crawl=0`);
    }

    for (const url of [...new Set(endpoints)]) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);
      try {
        const resp = await fetch(url, { method: 'GET', signal: controller.signal });
        clearTimeout(timeoutId);
        if (resp.ok) {
          const data = await resp.json().catch(() => null);
          const normalized = normalizeAnySearchResponse(data, q, 'deepernova_search');
          if (normalized?.data?.organic_results?.length > 0) {
            if (Array.isArray(normalized.data?.inline_images)) {
              for (const img of normalized.data.inline_images) addCandidateImage(img);
            }
            for (const r of normalized.data.organic_results) {
              if (r.thumbnail && typeof r.thumbnail === 'string' && !r.thumbnail.includes('favicons?sz=') && !r.thumbnail.includes('.ico')) {
                addCandidateImage({ thumbnail: r.thumbnail, title: r.title, link: r.link, sourceDomain: r.domain });
              }
            }
            return normalized.data.organic_results.map(r => ({
              ...r,
              sourceEngine: r.sourceEngine || 'DeeperNova Search'
            }));
          }
        }
      } catch {
        clearTimeout(timeoutId);
      }
    }
    return [];
  };

  const fetchBackendHybridFor = async (q) => {
    const endpoints = [];
    if (typeof window !== 'undefined' && window.location) {
      endpoints.push(`/api/web-search?q=${encodeURIComponent(q)}&limit=${limit}`);
    }
    if (BACKEND_BASE_URL) {
      endpoints.push(`${BACKEND_BASE_URL}/api/web-search?q=${encodeURIComponent(q)}&limit=${limit}`);
    }
    if (isLocal) {
      endpoints.push(`http://localhost:3001/api/web-search?q=${encodeURIComponent(q)}&limit=${limit}`);
    }

    for (const url of [...new Set(endpoints)]) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      try {
        const resp = await fetch(url, { method: 'GET', signal: controller.signal });
        clearTimeout(timeoutId);
        if (resp.ok) {
          const data = await resp.json().catch(() => null);
          const normalized = normalizeAnySearchResponse(data, q, 'deepernova_hybrid');
          if (normalized?.data?.organic_results?.length > 0) {
            if (Array.isArray(normalized.data?.inline_images)) {
              for (const img of normalized.data.inline_images) addCandidateImage(img);
            }
            for (const r of normalized.data.organic_results) {
              if (r.thumbnail && typeof r.thumbnail === 'string' && !r.thumbnail.includes('favicons?sz=') && !r.thumbnail.includes('.ico')) {
                addCandidateImage({ thumbnail: r.thumbnail, title: r.title, link: r.link, sourceDomain: r.domain });
              }
            }
            return normalized.data.organic_results.map(r => ({
              ...r,
              sourceEngine: r.sourceEngine || 'DeeperNova Hybrid'
            }));
          }
        }
      } catch {
        clearTimeout(timeoutId);
      }
    }
    return [];
  };

  // ── PASS 1: Simultaneous Asynchronous Multi-Query Search ──
  // Queries both Variant A (e.g. with "hari ini") AND Variant B (without "hari ini")
  // across Google SerpAPI, DeeperNova Search, and Backend Hybrid in parallel!
  const pass1Promises = [
    fetchGoogleSerpApiFor(variantA),
    fetchDeepernovaSearchFor(variantA),
    fetchBackendHybridFor(variantA)
  ];

  if (variantB !== variantA) {
    pass1Promises.push(fetchGoogleSerpApiFor(variantB));
    pass1Promises.push(fetchDeepernovaSearchFor(variantB));
  }

  const pass1Settled = await Promise.allSettled(pass1Promises);
  const rawCandidates = [];

  for (const res of pass1Settled) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      rawCandidates.push(...res.value);
    }
  }

  // ── PASS 2: Continuous Search Deepening ("kalo ga ketemu nyari terus") ──
  // If pass 1 returned fewer than 3 results or low relevance, immediately fire Pass 2!
  if (rawCandidates.length < 3) {
    console.log(`[ClientSearchService] 🔄 Pass 1 yielded ${rawCandidates.length} results. Launching Pass 2 Continuous Deepening with Variant C="${variantC}" & D="${variantD}"...`);
    const pass2Promises = [
      fetchGoogleSerpApiFor(variantC),
      fetchDeepernovaSearchFor(variantC)
    ];
    if (variantD !== variantC && variantD !== variantA && variantD !== variantB) {
      pass2Promises.push(fetchGoogleSerpApiFor(variantD));
    }
    pass2Promises.push(performPublicWebFallback(effectiveQuery, limit, 2000));

    const pass2Settled = await Promise.allSettled(pass2Promises);
    for (const res of pass2Settled) {
      if (res.status === 'fulfilled') {
        if (Array.isArray(res.value)) {
          rawCandidates.push(...res.value);
        } else if (res.value?.data?.organic_results) {
          rawCandidates.push(...res.value.data.organic_results);
        }
      }
    }
  }

  // ── PASS 3: Multi-Step Deep Research (ONLY for comparisons when allowMultiStep is enabled) ──
  // Normal queries keep fast single-step search without multi-step expansion.
  const multiHopFacets = allowMultiStep ? extractMultiHopFacets(effectiveQuery, userPrompt) : [];
  if (multiHopFacets.length > 0) {
    console.log(`[ClientSearchService] 🔬 Multi-Hop Facets detected (${multiHopFacets.length}):`, multiHopFacets.map(f => f.label));
    const facetPromises = multiHopFacets.map(async (facet) => {
      const facetResults = await Promise.allSettled([
        fetchGoogleSerpApiFor(facet.query),
        fetchDeepernovaSearchFor(facet.query),
        fetchImagesForQuery(facet.imageQuery || facet.query, 6)
      ]);
      for (const res of facetResults) {
        if (res.status === 'fulfilled' && Array.isArray(res.value) && res.value.length > 0) {
          if (res.value[0]?.imageUrl) {
            for (const img of res.value) {
              addCandidateImage({ ...img, facetTopic: facet.topic });
            }
          } else if (res.value[0]?.url || res.value[0]?.link) {
            rawCandidates.push(...res.value);
          } else if (res.value[0]?.thumbnail) {
            for (const img of res.value) {
              addCandidateImage({ ...img, facetTopic: facet.topic });
            }
          }
        }
      }
    });
    await Promise.allSettled(facetPromises);
  }

  // Ensure contextual images are always harvested
  if (candidateImages.length < 5) {
    const extraImages = await fetchImagesForQuery(effectiveQuery, 8);
    for (const img of extraImages) addCandidateImage(img);
  }

  // If still empty after Pass 2 & 3, inject guaranteed reference sources
  if (rawCandidates.length === 0) {
    console.warn(`[ClientSearchService] All passes empty. Injecting guaranteed reference sources.`);
    rawCandidates.push(...buildGuaranteedReferenceSources(effectiveQuery));
  }

  // ── NEURAL RE-RANKING: DeeperNova Results vs Google Results ──
  // Re-ranks every item by keyword density, exact phrase match, freshness/dates, and engine authority!
  const rankedSources = reRankSearchResults(effectiveQuery, rawCandidates, userPrompt);

  console.log(`[ClientSearchService] ⚡ Neural Re-Ranker finished: ${rankedSources.length} sources scored and ranked | ${candidateImages.length} images captured.`);

  const durationMs = Math.round(performance.now() - tStart);
  const finalResult = {
    success: true,
    data: {
      organic_results: rankedSources,
      inline_images: candidateImages,
      search_facets: multiHopFacets,
      search_information: {
        query: effectiveQuery,
        total_results: rankedSources.length,
        total_images: candidateImages.length,
        time_taken_ms: durationMs,
        engines: ['Google Search (SerpAPI)', 'DeeperNova Search']
      },
      engine: 'deepernova_google_neural_reranked'
    }
  };

  if (rankedSources.length > 0 && !String(finalResult.data.engine || '').includes('guaranteed')) {
    setClientSearchCache(cacheKey, finalResult);
  }

  return finalResult;
}

export default {
  mergeSearchResults,
  executeWebSearch,
  buildGuaranteedReferenceSources,
  searchWeb,
  detectUpfrontSearchIntent,
  enrichQueryWithDateIfRecent,
  sanitizeSearchQuery,
  API_BASE_URL,
  API_KEY
};

// Penentu search: SEMUA pesan dicari di web, kecuali obrolan santai, curhat, atau tugas bikin/olah teks & kode.

const FILLER = /\b(?:dong|deh|sih|nih|lah|kah|ya|yah|yaa|kok|loh|bro|kak|bang|min|gan|cuy|tolong|coba|mohon|please|bisa|bisakah|kasih\s+tahu|kasih\s+tau|beritahu|jelaskan|jelasin|ceritakan|ceritain|carikan|cariin|cari|aku|saya|gue|gw|kamu|lu|lo|mau|pengen|ingin|tanya|nanya)\b/gi;

// Kata-kata pengisi obrolan: pesan yang isinya hanya ini dianggap santai
const CHAT_WORDS = new Set(('halo hallo hai hi hello hey hei p pagi siang sore malam selamat assalamualaikum waalaikumsalam apa kabar gimana bagaimana kamu anda lu lo aku saya gue gw ' +
  'ok oke okey okay sip siap mantap mantab keren bagus good nice great makasih trimakasih terima kasih thanks thank you thx sama sami ' +
  'iya iyaa ya yaa y yoi yup yes no nggak enggak ngga gak ga ngk tidak bukan udah sudah dah belum belom betul bener benar salah ' +
  'wkwk wkwkwk haha hahaha hehe hihi anjir anjay waduh wah oh ooh hmm hmmm um eh lah sih deh dong nih tuh aja saja juga banget bgt ' +
  'bro kak bang min gan cuy sayang bye dadah dah sampai jumpa tes test ping lanjut terus trus lalu gitu begitu gini gitulah ' +
  'baik baru lagi ngapain sedang santai aman sehat how are your doing').split(' '));

export function isSmallTalk(input) {
  const text = String(input || '').trim().toLowerCase();
  const words = text.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  if (words.every((w) => CHAT_WORDS.has(w) || /^(?:(?:wk)+w?|(?:ha|he|hi){2,}h?)$/.test(w))) return true;
  // Tentang AI-nya sendiri
  if (/^(?:kamu|anda|lu|lo)\s+(?:siapa|apa|bisa apa|lagi apa)|^siapa\s+(?:kamu|anda|namamu|nama kamu|yang (?:bikin|buat|membuat) kamu)|^who are you/.test(text)) return true;
  // Curhat / perasaan, selama tidak berupa pertanyaan fakta
  const isFeeling = /^(?:aku|saya|gue|gw)\b.*\b(?:sedih|senang|seneng|capek|cape|lelah|bosan|bosen|kesel|kesal|marah|galau|stres|stress|takut|cemas|bingung|kangen|kesepian|bahagia|kecewa|pusing|ngantuk|lapar)\b/.test(text);
  return isFeeling && !/\?|\b(?:apa|siapa|berapa|kapan|dimana|di mana|gimana cara|bagaimana cara|kenapa|mengapa|rekomendasi)\b/.test(text);
}

function isTextOrCodeTask(text) {
  if (/\b(?:cari|carikan|cariin|search|googling|berita|terbaru|terkini|harga|jadwal)\b/i.test(text)) return false;
  return /^(?:(?:tolong|coba|bisa|mohon|dong)\s+)*(?:buat|buatkan|buatin|bikin|bikinin|bikinkan|tulis|tuliskan|terjemahkan|translate|perbaiki|benerin|fix|rangkum|ringkas|ubah|edit|hitung|lanjutkan|write|make|create)\b/i.test(text) ||
    text.includes('```') || /^[\d\s+\-*/^().,=x×÷%?]+$/.test(text);
}

const isFollowUp = (text) =>
  text.split(/\s+/).length <= 4 || /\b(?:itu|tadi|tersebut|dia|mereka|nya)\b|\w{3,}nya\b|^(?:terus|trus|lalu|kalau|kalo|dan)\b/i.test(text);

const toKeywords = (text) =>
  text.replace(/[\[\]\r\n"“”?!]+/g, ' ').replace(FILLER, ' ').replace(/\s+/g, ' ').trim();

// Mengembalikan kata kunci search, atau null bila tidak perlu search.
// previousUserText dipakai agar pertanyaan lanjutan ("harganya berapa?") tetap membawa topiknya.
export function buildSearchQuery(input, previousUserText = '') {
  const text = String(input || '').trim();
  if (!text || isSmallTalk(text) || isTextOrCodeTask(text)) return null;
  let query = toKeywords(text) || text;
  const previous = String(previousUserText || '').trim();
  if (previous && !isSmallTalk(previous) && isFollowUp(text)) {
    query = `${toKeywords(previous).slice(0, 90)} ${query}`.trim();
  }
  return query.slice(0, 160);
}
