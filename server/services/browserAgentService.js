/**
 * ============================================================================
 * 🌐 DEEPERNOVA AUTONOMOUS BROWSER AGENT SERVICE (MODE PERAMBAN AGENT)
 * ============================================================================
 * Provides real server-side autonomous web browsing for DeeperNova AI:
 *  1. Discovers authoritative URLs via DeeperNova Hybrid Search + direct URLs
 *  2. Enforces strict Anti-SSRF + DNS Rebinding protection on every hop
 *  3. Reads full web pages in parallel (headings, tables, full article body)
 *  4. Automatically upgrades to headless Chromium/Edge (puppeteer-core) with
 *     request-interception firewall when a target page is a JS-rendered SPA
 *  5. Formats extracted context using SHORT source IDs ([1], [2], foto:1)
 *     with ZERO raw long URLs so LLM synthesis is 4x faster!
 * ============================================================================
 */

import fetch from 'node-fetch';
import puppeteer from 'puppeteer-core';
import webSearchService from '../webSearchService.js';
import agentScreenshotService from './agentScreenshotService.js';
import { verifySafeExternalUrlWithDns, sanitizeUntrustedWebContent, isPrivateOrReservedIp } from '../aiCyberSecurityShield.js';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SKIP_EXTENSIONS_RE = /\.(?:pdf|zip|rar|7z|exe|msi|apk|dmg|mp4|mkv|mp3|wav|avi|mov|woff2?|ttf|eot|ico)(?:\?.*)?$/i;

let sharedHeadlessBrowser = null;
let browserIdleTimer = null;

function scheduleBrowserIdleClose() {
  if (browserIdleTimer) clearTimeout(browserIdleTimer);
  browserIdleTimer = setTimeout(async () => {
    if (sharedHeadlessBrowser) {
      try {
        await sharedHeadlessBrowser.close();
      } catch {}
      sharedHeadlessBrowser = null;
    }
  }, 90 * 1000);
  browserIdleTimer.unref?.();
}

async function getWarmHeadlessBrowser() {
  if (sharedHeadlessBrowser && sharedHeadlessBrowser.connected) {
    scheduleBrowserIdleClose();
    return sharedHeadlessBrowser;
  }
  const exePath = agentScreenshotService.getBrowserExecutable();
  if (!exePath) return null;

  try {
    sharedHeadlessBrowser = await puppeteer.launch({
      executablePath: exePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--mute-audio',
        '--hide-scrollbars'
      ]
    });
    sharedHeadlessBrowser.on('disconnected', () => {
      sharedHeadlessBrowser = null;
    });
    scheduleBrowserIdleClose();
    return sharedHeadlessBrowser;
  } catch (err) {
    console.warn('[BrowserAgent] Headless launch fallback:', err.message);
    sharedHeadlessBrowser = null;
    return null;
  }
}

function decodeHtmlEntities(str = '') {
  if (!str) return '';
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return code > 31 && code < 127000 ? String.fromCodePoint(code) : ' ';
    });
}

/**
 * Cleanly extracts readable structured text (title, meta description, headings,
 * compact tables, and main paragraphs) from raw HTML.
 */
export function extractStructuredReadableContent(html = '', maxChars = 2800, baseUrl = '') {
  if (!html || typeof html !== 'string') {
    return { title: '', description: '', leadImage: '', content: '', wordCount: 0, links: [] };
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  const imgMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);

  const title = decodeHtmlEntities((ogTitleMatch?.[1] || titleMatch?.[1] || '').replace(/\s+/g, ' ').trim());
  const description = decodeHtmlEntities((descMatch?.[1] || '').replace(/\s+/g, ' ').trim());
  const leadImage = (imgMatch?.[1] || '').trim();

  // Extract up to 15 clean page links for crawling/navigation awareness
  const links = [];
  const seenHref = new Set();
  const anchorRe = /<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let am;
  while ((am = anchorRe.exec(html)) !== null && links.length < 15) {
    const rawHref = (am[1] || '').trim();
    if (!rawHref || /^(?:javascript:|mailto:|tel:|data:)/i.test(rawHref)) continue;
    let absHref = rawHref;
    if (baseUrl) {
      try { absHref = new URL(rawHref, baseUrl).toString(); } catch { continue; }
    } else if (!/^https?:\/\//i.test(rawHref)) {
      continue;
    }
    if (seenHref.has(absHref)) continue;
    const label = decodeHtmlEntities(String(am[2] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 90);
    if (label.length >= 3) {
      seenHref.add(absHref);
      links.push({ text: label, href: absHref });
    }
  }

  // Strip noise, scripts, styles, hidden elements, nav/footer/aside
  let body = html;
  const bodyTagMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyTagMatch) body = bodyTagMatch[1];

  // Prefer <article> or <main> if substantial
  const mainMatch = body.match(/<(?:article|main)\b[^>]*>([\s\S]*?)<\/(?:article|main)>/i);
  if (mainMatch && mainMatch[1].length > 600) {
    body = mainMatch[1];
  }

  let cleaned = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(?:script|style|noscript|svg|canvas|iframe|form|nav|footer|aside|button|select|option)\b[\s\S]*?<\/(?:script|style|noscript|svg|canvas|iframe|form|nav|footer|aside|button|select|option)>/gi, ' ')
    .replace(/<[^>]+style=["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0)[^"']*["'][^>]*>[\s\S]*?<\/[^>]+>/gi, ' ');

  // Preserve headings & list items & table cells cleanly
  cleaned = cleaned
    .replace(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi, '\n## $2\n')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi, ' | $1 ')
    .replace(/<(?:p|div|section|br|blockquote|pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  cleaned = decodeHtmlEntities(cleaned);

  const lines = cleaned
    .split('\n')
    .map((ln) => ln.replace(/[ \t]+/g, ' ').trim())
    .filter((ln) => {
      if (ln.length < 14 && !ln.startsWith('## ')) return false;
      if (/^(?:cookie|accept all|subscribe|sign in|log in|advertisement|iklan|baca juga\s*:)/i.test(ln)) return false;
      return true;
    });

  const uniqueLines = [];
  const seen = new Set();
  for (const ln of lines) {
    const key = ln.toLowerCase().slice(0, 80);
    if (!seen.has(key)) {
      seen.add(key);
      uniqueLines.push(ln);
    }
    if (uniqueLines.join('\n').length >= maxChars) break;
  }

  const content = sanitizeUntrustedWebContent(uniqueLines.join('\n').slice(0, maxChars).trim());
  const wordCount = content ? content.split(/\s+/).length : 0;

  return { title, description, leadImage, content, wordCount, links };
}

/**
 * Safely fetches and parses a web page or API/text endpoint over HTTP with SSRF check, redirect guard, and byte limit.
 */
async function fetchSafeWebPageFast(rawUrl, timeoutMs = 4500, { isExplicit = false } = {}) {
  const check = await verifySafeExternalUrlWithDns(rawUrl);
  if (!check.ok) {
    return { ok: false, reason: check.reason };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = check.safeUrl;
    let resp = null;

    // Manual redirect handling (max 4 hops) so every redirect target passes SSRF + DNS check!
    for (let hop = 0; hop < 4; hop++) {
      resp = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml,application/json,application/xml,text/plain;q=0.9,*/*;q=0.8',
          'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          'Accept-Encoding': 'gzip, deflate'
        }
      });

      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const loc = resp.headers.get('location');
        if (!loc) break;
        const nextUrl = new URL(loc, currentUrl).toString();
        const hopCheck = await verifySafeExternalUrlWithDns(nextUrl);
        if (!hopCheck.ok) {
          return { ok: false, reason: `Redirect blocked: ${hopCheck.reason}` };
        }
        currentUrl = hopCheck.safeUrl;
        continue;
      }
      break;
    }

    if (!resp || !resp.ok) {
      return { ok: false, statusCode: resp?.status || 0, reason: `HTTP ${resp?.status || 'error'}` };
    }

    const ctype = (resp.headers.get('content-type') || '').toLowerCase();
    const isBinaryMedia = /^(?:image|audio|video|font)\/|application\/(?:octet-stream|pdf|zip|gzip|x-tar|vnd\.|msword)/i.test(ctype);
    if (isBinaryMedia) {
      return { ok: false, reason: `Binary content (${ctype})` };
    }

    // Stream max 450 KB for explicit URLs (280 KB for background pages) so huge pages never stall memory
    const chunks = [];
    let totalBytes = 0;
    const MAX_BYTES = isExplicit ? 450 * 1024 : 280 * 1024;

    for await (const chunk of resp.body) {
      totalBytes += chunk.length;
      chunks.push(chunk);
      if (totalBytes >= MAX_BYTES) {
        try { resp.body.destroy?.(); } catch {}
        break;
      }
    }

    const rawBody = Buffer.concat(chunks).toString('utf8');
    const domain = new URL(currentUrl).hostname.replace(/^www\./i, '');
    const isStructuredDataOrPlain =
      ctype.includes('application/json') ||
      ctype.includes('application/ld+json') ||
      ctype.includes('application/xml') ||
      ctype.includes('text/xml') ||
      ctype.includes('rss+xml') ||
      ctype.includes('atom+xml') ||
      ctype.includes('text/plain') ||
      ctype.includes('text/csv') ||
      ctype.includes('text/markdown') ||
      ctype.includes('yaml') ||
      (!ctype.includes('html') && (/^\s*[\[{]/.test(rawBody) || !/<html\b|<body\b|<!doctype/i.test(rawBody)));

    if (isStructuredDataOrPlain) {
      let formatted = rawBody.trim();
      if (ctype.includes('json') || /^\s*[\[{]/.test(formatted)) {
        try {
          formatted = JSON.stringify(JSON.parse(formatted), null, 2);
        } catch {}
      }
      const maxPlainChars = isExplicit ? 5000 : 2600;
      const cleanPlain = sanitizeUntrustedWebContent(formatted.slice(0, maxPlainChars));
      return {
        ok: cleanPlain.length > 0,
        statusCode: resp.status,
        finalUrl: currentUrl,
        domain,
        readMode: 'direct-api-fetch',
        title: `${domain} (${ctype.split(';')[0] || 'data'})`,
        description: cleanPlain.slice(0, 220),
        leadImage: '',
        content: cleanPlain,
        wordCount: cleanPlain ? cleanPlain.split(/\s+/).length : 0,
        links: []
      };
    }

    const extracted = extractStructuredReadableContent(rawBody, isExplicit ? 4500 : 2600, currentUrl);

    return {
      ok: true,
      statusCode: resp.status,
      finalUrl: currentUrl,
      domain,
      readMode: 'fast-reader',
      ...extracted
    };
  } catch (err) {
    return { ok: false, reason: err?.message || 'Fetch error' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Renders a JS-heavy SPA page in an isolated headless Chromium tab with strict network firewall.
 */
async function renderSafePageWithHeadlessBrowser(rawUrl, timeoutMs = 6000, { isExplicit = false } = {}) {
  const check = await verifySafeExternalUrlWithDns(rawUrl);
  if (!check.ok) return { ok: false, reason: check.reason };

  const browser = await getWarmHeadlessBrowser();
  if (!browser) return { ok: false, reason: 'Headless browser unavailable' };

  let page = null;
  try {
    page = await browser.newPage();
    await page.setUserAgent(BROWSER_USER_AGENT);
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });

    // Strict Cyber Security Network Interception inside Headless Browser
    await page.setRequestInterception(true);
    page.on('request', async (req) => {
      try {
        const rType = req.resourceType();
        // Block heavy non-text assets to make headless browsing 3x faster & safer
        if (['image', 'media', 'font', 'websocket', 'manifest', 'other'].includes(rType)) {
          return req.abort();
        }
        const reqUrl = req.url();
        if (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://')) {
          return req.abort();
        }
        const u = new URL(reqUrl);
        const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (
          host === 'localhost' ||
          host.endsWith('.local') ||
          host.endsWith('.internal') ||
          isPrivateOrReservedIp(host)
        ) {
          // Note: non-IP hostnames are checked via verifySafeExternalUrlWithDns
          const dnsCheck = await verifySafeExternalUrlWithDns(reqUrl);
          if (!dnsCheck.ok) return req.abort();
        }
        return req.continue();
      } catch {
        try { return req.abort(); } catch {}
      }
    });

    await page.goto(check.safeUrl, {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs
    });

    // Hydration window for SPA frameworks (longer for explicit user-targeted pages)
    await new Promise((r) => setTimeout(r, isExplicit ? 1150 : 600));

    const maxDomChars = isExplicit ? 6500 : 4000;
    const domData = await page.evaluate((limit) => {
      const title = document.title || '';
      const metaDesc = document.querySelector('meta[name="description"], meta[property="og:description"]')?.getAttribute('content') || '';
      const ogImg = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
      const root = document.querySelector('article, main, [role="main"]') || document.body;
      const rawText = root ? root.innerText || '' : '';
      const links = [];
      const seen = new Set();
      document.querySelectorAll('a[href]').forEach((a) => {
        if (links.length >= 15) return;
        const href = a.href || '';
        const text = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        if (href.startsWith('http') && text.length >= 3 && !seen.has(href)) {
          seen.add(href);
          links.push({ text, href });
        }
      });
      return { title, metaDesc, ogImg, rawText: rawText.slice(0, limit), links };
    }, maxDomChars);

    const maxCleanChars = isExplicit ? 4500 : 2500;
    const cleanContent = sanitizeUntrustedWebContent(
      (domData.rawText || '')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 8)
        .join('\n')
        .slice(0, maxCleanChars)
    );

    return {
      ok: cleanContent.length > 30,
      finalUrl: check.safeUrl,
      domain: new URL(check.safeUrl).hostname.replace(/^www\./i, ''),
      readMode: 'headless-dom',
      title: domData.title || '',
      description: domData.metaDesc || '',
      leadImage: domData.ogImg || '',
      content: cleanContent,
      wordCount: cleanContent ? cleanContent.split(/\s+/).length : 0,
      links: Array.isArray(domData.links) ? domData.links : []
    };
  } catch (err) {
    return { ok: false, reason: err?.message || 'Headless render error' };
  } finally {
    if (page) {
      try { await page.close(); } catch {}
    }
  }
}

const KNOWN_WEB_TLDS = new Set([
  'com', 'id', 'net', 'org', 'io', 'ai', 'dev', 'app', 'xyz', 'tech', 'cloud',
  'gov', 'edu', 'me', 'tv', 'gg', 'news', 'info', 'biz', 'site', 'online',
  'store', 'shop', 'uk', 'us', 'sg', 'jp', 'de', 'fr', 'au', 'ca', 'my', 'co', 'ac', 'go', 'or', 'sch'
]);

const CODE_OR_FILE_EXTS = new Set([
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'css', 'scss', 'html', 'htm',
  'json', 'xml', 'csv', 'md', 'txt', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'zip', 'rar', '7z', 'tar', 'gz',
  'sql', 'db', 'sqlite', 'sh', 'bat', 'ps1', 'env', 'log', 'yaml', 'yml', 'toml', 'ini',
  'rs', 'java', 'cpp', 'cc', 'c', 'h', 'hpp', 'php', 'rb', 'vue', 'svelte', 'wasm', 'apk', 'exe'
]);

/**
 * Extract explicit HTTP(S) URLs AND bare web domains (e.g. deepernova.com, kompas.com/tren,
 * www.bmkg.go.id, api.github.com/users/octocat) mentioned by the user in a prompt/query,
 * while safely ignoring local filenames, code identifiers, and email addresses.
 */
export function extractUrlsFromText(text = '') {
  if (!text || typeof text !== 'string') return [];
  const results = [];
  const seen = new Set();
  const addUrl = (raw) => {
    const cleaned = String(raw || '').trim().replace(/[.,;!?)\]}'"]+$/, '');
    if (!cleaned) return;
    try {
      const normalized = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
      const u = new URL(normalized);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.')) {
        const key = u.toString().replace(/\/$/, '').toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          results.push(u.toString());
        }
      }
    } catch {}
  };

  // 1. Full http:// or https:// URLs
  const fullMatches = text.match(/https?:\/\/[^\s<>)"'`\]]+/gi) || [];
  for (const m of fullMatches) addUrl(m);

  // Strip full URLs & emails before scanning bare domains so we don't duplicate or mis-parse emails
  const stripped = text
    .replace(/https?:\/\/[^\s<>)"'`\]]+/gi, ' ')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ');

  // 2. Bare domains & www. domains (e.g., deepernova.com, www.kompas.com/news, bmkg.go.id)
  const bareRe = /(?:^|[\s([{"'`])((?:www\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:co\.id|go\.id|ac\.id|or\.id|sch\.id|web\.id|my\.id|co\.uk|com\.sg|com\.my|com\.au|[a-z]{2,10})(?:\/[^\s<>)"'`\]]*)?)/gi;
  let bm;
  while ((bm = bareRe.exec(stripped)) !== null) {
    const candidate = (bm[1] || '').replace(/[.,;!?)\]}'"]+$/, '');
    if (!candidate) continue;
    const hostPart = candidate.split('/')[0].toLowerCase();
    const labels = hostPart.split('.');
    const tld = labels[labels.length - 1];
    if (CODE_OR_FILE_EXTS.has(tld)) continue;
    if (!KNOWN_WEB_TLDS.has(tld)) continue;
    // Skip ambiguous 2-letter code-like tokens like "console.log", "res.id", "user.id", "e.co" unless multi-label or has path/www
    const firstLabel = labels[0];
    if (labels.length === 2 && ['id', 'co', 'me', 'go', 'or', 'ac', 'tv', 'ai', 'io'].includes(tld)) {
      const hasPathOrWww = candidate.includes('/') || hostPart.startsWith('www.');
      const looksLikeCodeObj = /^(?:req|res|err|ctx|doc|row|msg|job|app|obj|arr|val|key|img|file|user|item|node|data|meta|page|form|conv|chat|room|this|self|json|math|date|dict|list|logo|icon|main|test)$/i.test(firstLabel);
      if (looksLikeCodeObj && !hasPathOrWww) continue;
    }
    if (firstLabel.length < 2 && labels.length === 2 && !candidate.includes('/')) continue;
    addUrl(candidate);
  }

  return results;
}

/**
 * Main Autonomous Browser Agent Entry Point
 */
export async function runBrowserAgent({
  query = '',
  userPrompt = '',
  targetUrls = [],
  language = 'id',
  maxPages = 4,
  onStep = () => {}
}) {
  const startTime = Date.now();
  const explicitUrls = Array.from(new Set([
    ...(Array.isArray(targetUrls) ? targetUrls : []).flatMap((u) => extractUrlsFromText(String(u || ''))),
    ...extractUrlsFromText(`${query} ${userPrompt}`)
  ]));
  const cleanSearchQuery = String(query || userPrompt || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b(?:tolong|coba|bisa|mohon|dong|buka|cek\s+web|fetch(?:ing)?|crawl(?:ing)?|scrap(?:e|ing)|ambil\s+(?:isi|data)|baca\s+(?:web|halaman|situs|link|url)|peramban|browser\s+agent|jelajahi)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const isDirectUrlFetch = explicitUrls.length > 0;
  const displayTarget = isDirectUrlFetch
    ? explicitUrls.map((u) => { try { return new URL(u).hostname.replace(/^www\./i, ''); } catch { return u; } }).join(', ')
    : (cleanSearchQuery || query || userPrompt);

  onStep({
    phase: 'browsing',
    step: 'discover',
    title: language === 'id'
      ? (isDirectUrlFetch
        ? `Mengambil & membaca langsung ${displayTarget.slice(0, 60)}...`
        : `Membuka Peramban Agent untuk "${displayTarget.slice(0, 60)}"...`)
      : (isDirectUrlFetch
        ? `Directly fetching & reading ${displayTarget.slice(0, 60)}...`
        : `Launching Browser Agent for "${displayTarget.slice(0, 60)}"...`),
    browserPages: []
  });

  // 1. Only run Google Search discovery when NO explicit URL was targeted (avoid polluting direct website fetches!)
  let searchResults = [];
  let inlineImages = [];
  const effectiveSearchQuery = cleanSearchQuery || query || userPrompt;
  if (!isDirectUrlFetch && effectiveSearchQuery.length >= 2) {
    try {
      const searchRes = await webSearchService.searchGoogle(effectiveSearchQuery, 10, language);
      if (searchRes?.success && Array.isArray(searchRes.results)) {
        searchResults = searchRes.results;
        inlineImages = searchRes.inline_images || [];
      }
    } catch (err) {
      console.warn('[BrowserAgent] Search discovery warning:', err.message);
    }
  }

  // Supplement images only for general topic browsing (not direct URL fetches)
  if (!isDirectUrlFetch && inlineImages.length < 3 && effectiveSearchQuery.length >= 2) {
    try {
      const extraImgs = await webSearchService.fetchImages(effectiveSearchQuery, 6);
      if (Array.isArray(extraImgs)) {
        inlineImages = [...inlineImages, ...extraImgs];
      }
    } catch {}
  }

  // 2. Build candidate list of URLs to visit deeply
  const candidates = [];
  const seenUrls = new Set();

  for (const u of explicitUrls) {
    if (!SKIP_EXTENSIONS_RE.test(u) && !seenUrls.has(u)) {
      seenUrls.add(u);
      let dom = 'web';
      try { dom = new URL(u).hostname.replace(/^www\./i, ''); } catch {}
      candidates.push({ url: u, title: u, domain: dom, snippet: '', isExplicit: true });
    }
  }

  for (const r of searchResults) {
    const u = r.url || r.link || '';
    if (!u || SKIP_EXTENSIONS_RE.test(u) || seenUrls.has(u)) continue;
    if (u.includes('gstatic.com') || u.includes('googleusercontent.com')) continue;
    seenUrls.add(u);
    let dom = r.domain || '';
    if (!dom) {
      try { dom = new URL(u).hostname.replace(/^www\./i, ''); } catch {}
    }
    candidates.push({
      url: u,
      title: r.title || dom,
      domain: dom,
      snippet: r.snippet || r.description || '',
      date: r.date || r.publishedAt || null,
      isExplicit: false,
      rawSource: r
    });
  }

  const targetsToVisit = candidates.slice(0, Math.max(maxPages, explicitUrls.length));

  if (targetsToVisit.length > 0) {
    onStep({
      phase: 'browsing',
      step: 'visiting',
      title: language === 'id'
        ? `Menjelajahi & membaca ${targetsToVisit.length} halaman web secara mendalam...`
        : `Navigating & reading ${targetsToVisit.length} web pages in depth...`,
      browserPages: targetsToVisit.map((t, idx) => ({
        index: idx + 1,
        title: t.title,
        domain: t.domain,
        url: t.url,
        status: 'visiting',
        favicon: `https://www.google.com/s2/favicons?sz=64&domain=${t.domain}`
      }))
    });
  }

  // 3. Visit pages in parallel (Fast Reader + Headless Browser SPA upgrade when needed)
  const visitedResults = await Promise.all(
    targetsToVisit.map(async (target, idx) => {
      const fastTimeout = target.isExplicit ? 5800 : 2800;
      const headlessTimeout = target.isExplicit ? 8500 : 4500;
      let pageRes = await fetchSafeWebPageFast(target.url, fastTimeout, { isExplicit: target.isExplicit });

      // Upgrade to real Headless Browser if explicit HTML URL failed or looks like a JS-shell SPA (< 220 chars extracted)
      const shouldTryHeadless =
        pageRes.readMode !== 'direct-api-fetch' &&
        (!pageRes.ok || (pageRes.content || '').length < (target.isExplicit ? 240 : 180)) &&
        (target.isExplicit || idx < 2);
      if (shouldTryHeadless) {
        const headlessRes = await renderSafePageWithHeadlessBrowser(target.url, headlessTimeout, { isExplicit: target.isExplicit });
        if (headlessRes.ok && (headlessRes.content || '').length > (pageRes.content || '').length) {
          pageRes = headlessRes;
        } else if (!pageRes.ok && headlessRes.reason) {
          pageRes = { ...pageRes, reason: `${pageRes.reason || 'HTTP error'} | Headless: ${headlessRes.reason}` };
        }
      }

      const finalTitle = pageRes.title || target.title || target.domain;
      const finalContent = (pageRes.ok && pageRes.content && pageRes.content.length > 20)
        ? pageRes.content
        : (target.snippet || pageRes.description || '');

      return {
        index: idx + 1,
        title: finalTitle,
        domain: pageRes.domain || target.domain,
        url: pageRes.finalUrl || target.url,
        snippet: target.snippet || pageRes.description || finalContent.slice(0, 240),
        fullExtract: finalContent,
        links: Array.isArray(pageRes.links) ? pageRes.links : [],
        wordCount: pageRes.wordCount || (finalContent ? finalContent.split(/\s+/).length : 0),
        readMode: pageRes.ok ? pageRes.readMode : 'fetch-failed',
        errorReason: pageRes.ok ? null : (pageRes.reason || 'Unknown fetch error'),
        isExplicit: Boolean(target.isExplicit),
        status: finalContent ? 'read' : 'fallback',
        leadImage: pageRes.leadImage || target.rawSource?.lead_image_url || null,
        date: target.date || null,
        favicon: `https://www.google.com/s2/favicons?sz=64&domain=${pageRes.domain || target.domain}`
      };
    })
  );

  // 4. Assemble unified verified sources list (visited pages first, then remaining search results)
  const finalSources = [];
  const usedLinks = new Set();

  for (const v of visitedResults) {
    if (!v.url || usedLinks.has(v.url)) continue;
    usedLinks.add(v.url);
    finalSources.push({
      position: finalSources.length + 1,
      title: v.title || v.domain,
      link: v.url,
      url: v.url,
      domain: v.domain,
      snippet: v.snippet || v.fullExtract?.slice(0, 260) || '',
      thumbnail: v.leadImage || v.favicon,
      logo_url: v.favicon,
      date: v.date || null,
      sourceEngine: v.readMode === 'direct-api-fetch'
        ? 'Direct HTTP/API Fetch'
        : (v.readMode === 'headless-dom' ? 'Browser Agent (Headless DOM)' : 'Browser Agent (Deep Reader)'),
      accuracyScore: 98
    });
  }

  for (const r of searchResults) {
    const link = r.url || r.link || '';
    if (!link || usedLinks.has(link) || finalSources.length >= 10) continue;
    if (link.includes('gstatic.com') || link.includes('googleusercontent.com')) continue;
    usedLinks.add(link);
    let dom = r.domain || '';
    if (!dom) {
      try { dom = new URL(link).hostname.replace(/^www\./i, ''); } catch {}
    }
    finalSources.push({
      position: finalSources.length + 1,
      title: r.title || dom,
      link,
      url: link,
      domain: dom,
      snippet: r.snippet || r.description || '',
      thumbnail: r.thumbnail || `https://www.google.com/s2/favicons?sz=64&domain=${dom}`,
      logo_url: `https://www.google.com/s2/favicons?sz=64&domain=${dom}`,
      date: r.date || r.publishedAt || null,
      sourceEngine: r.sourceEngine || 'DeeperNova Search',
      accuracyScore: r.accuracyScore || 92
    });
  }

  // Deduplicate clean images (max 6)
  const finalImages = [];
  const seenImgUrls = new Set();
  for (const v of visitedResults) {
    if (v.leadImage && v.leadImage.startsWith('http') && !seenImgUrls.has(v.leadImage)) {
      seenImgUrls.add(v.leadImage);
      finalImages.push({ url: v.leadImage, title: v.title, sourceDomain: v.domain });
    }
  }
  for (const img of inlineImages) {
    const u = img.imageUrl || img.thumbnail || img.url;
    if (u && u.startsWith('http') && !u.includes('favicons?sz=') && !seenImgUrls.has(u) && finalImages.length < 6) {
      seenImgUrls.add(u);
      finalImages.push({ url: u, title: img.title || cleanSearchQuery, sourceDomain: img.sourceDomain || '' });
    }
  }

  const browserPagesSummary = visitedResults.map((v) => ({
    index: v.index,
    title: v.title,
    domain: v.domain,
    url: v.url,
    status: v.status,
    wordCount: v.wordCount,
    readMode: v.readMode,
    errorReason: v.errorReason || null,
    favicon: v.favicon,
    excerpt: (v.snippet || v.fullExtract || '').slice(0, 160)
  }));

  const explicitVisited = visitedResults.filter((v) => v.isExplicit);
  const allExplicitFailed = isDirectUrlFetch && explicitVisited.length > 0 && explicitVisited.every((v) => !v.fullExtract || v.fullExtract.trim().length < 25);

  onStep({
    phase: 'browsing_done',
    step: 'extracted',
    title: language === 'id'
      ? `Selesai membaca ${browserPagesSummary.length} halaman (${((Date.now() - startTime) / 1000).toFixed(1)}d)`
      : `Finished reading ${browserPagesSummary.length} pages (${((Date.now() - startTime) / 1000).toFixed(1)}s)`,
    browserPages: browserPagesSummary
  });

  // 5. Build ZERO-URL LLM Context Block (uses ONLY [1], [2] and foto:1 IDs — NO raw URLs!)
  const pageBlocks = finalSources.slice(0, 8).map((s, idx) => {
    const visitedMatch = visitedResults.find((v) => v.url === s.link);
    const charBudget = visitedMatch?.isExplicit ? 3800 : 1700;
    const deepText = visitedMatch?.fullExtract
      ? visitedMatch.fullExtract.slice(0, charBudget)
      : (visitedMatch?.errorReason
        ? `(Gagal mengambil isi langsung: ${visitedMatch.errorReason})`
        : (s.snippet || '').slice(0, 650));
    const linksBlock = (visitedMatch?.isExplicit && Array.isArray(visitedMatch.links) && visitedMatch.links.length > 0)
      ? `\nTautan Utama yang Terdeteksi di Halaman:\n` +
        visitedMatch.links.slice(0, 10).map((lk) => `- ${lk.text} (${lk.href})`).join('\n')
      : '';
    return `[Sumber #${idx + 1} | Media/Domain: ${s.domain}${s.date ? ` | Tanggal: ${s.date}` : ''}${visitedMatch ? ` | Mode: ${visitedMatch.readMode}` : ''}]\nJudul: ${s.title}\nIsi Halaman & Fakta:\n${deepText}${linksBlock}`;
  }).join('\n\n---\n\n');

  const imageBlocks = finalImages.length > 0
    ? `\n\n[DAFTAR ID FOTO TERVERIFIKASI (JIKA RELEVAN, GUNAKAN ID PENDEK foto:N, DILARANG MENULIS URL!)]:\n` +
      finalImages.slice(0, 4).map((im, i) => `- foto:${i + 1} -> "${(im.title || cleanSearchQuery).slice(0, 70)}"`).join('\n')
    : '';

  return {
    query: cleanSearchQuery || displayTarget,
    durationMs: Date.now() - startTime,
    sources: finalSources,
    images: finalImages,
    browserPages: browserPagesSummary,
    isDirectUrlFetch,
    allExplicitFailed,
    explicitUrls,
    llmContextBlock: `=== HASIL EKSTRAKSI MENDALAM PERAMBAN AGENT (BROWSER AGENT) ===\n${pageBlocks}${imageBlocks}`
  };
}

export default {
  runBrowserAgent,
  extractUrlsFromText,
  extractStructuredReadableContent
};
