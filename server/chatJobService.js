// ============================================================
// DeeperNova AI — Server-Side Background Chat Job Engine
// Runs AI inference + web search + verified image checking completely on the
// Node.js server detached from the HTTP client socket, so leaving/closing
// the APK/browser mid-answer NEVER kills generation or causes lost replies.
// ============================================================
import crypto from 'crypto';
import { runBrowserAgent, extractUrlsFromText } from './services/browserAgentService.js';
import { sanitizeUntrustedWebContent } from './aiCyberSecurityShield.js';
import roomWorkspaceService from './services/roomWorkspaceService.js';
import sessionContextIndexService from './services/sessionContextIndexService.js';
import helpCenterGuideService from './services/helpCenterGuideService.js';
import agentSkillService from './services/agentSkillService.js';

let deps = {};

// Live running & recently completed jobs (kept 20m in RAM)
const liveJobs = new Map();
const LIVE_JOB_RETENTION_MS = 20 * 60 * 1000;
const DB_FLUSH_INTERVAL_MS = 2500;

export function initChatJobService(injected) {
  deps = { ...deps, ...injected };
}

function makeJobId() {
  return `job_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

function canCallerAccessJob(job, caller = {}) {
  if (!job) return false;
  const { userId = null, deviceId = null } = caller;
  if (job.userId) {
    return Boolean(userId && String(job.userId) === String(userId));
  }
  return Boolean(job.deviceId && deviceId && String(job.deviceId) === String(deviceId));
}

function sanitizeJobPayload(job) {
  if (!job) return null;
  return {
    id: job.id,
    sessionId: job.sessionId,
    userMessageId: job.userMessageId,
    assistantMessageId: job.assistantMessageId,
    status: job.status,
    model: job.model,
    personality: job.personality,
    language: job.language,
    isPrivate: Boolean(job.isPrivate),
    userPrompt: job.userPrompt || '',
    text: job.text || '',
    reasoningText: job.reasoningText || '',
    reasoningDuration: job.reasoningDuration || null,
    searchQuery: job.searchQuery || null,
    searchSources: Array.isArray(job.searchSources) ? job.searchSources : [],
    searchImages: Array.isArray(job.searchImages) ? job.searchImages : [],
    searchSteps: Array.isArray(job.searchSteps) ? job.searchSteps : [],
    browserPages: Array.isArray(job.browserPages) ? job.browserPages : [],
    subAgentData: job.subAgentData || null,
    browserAgentMode: job.browserAgentMode || 'auto',
    phaseDetail: job.phaseDetail || '',
    error: job.error || null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt
  };
}

function broadcastJobEvent(job, eventName, data) {
  if (!job || !job.subscribers || job.subscribers.size === 0) return;
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of Array.from(job.subscribers)) {
    if (res.writableEnded || res.destroyed) {
      job.subscribers.delete(res);
      continue;
    }
    try {
      res.write(frame);
      if (typeof res.flush === 'function') res.flush();
    } catch {
      job.subscribers.delete(res);
    }
  }
}

function flushJobToDb(job, force = false) {
  if (!job || job.isPrivate || !deps.chatJobDb) return;
  const now = Date.now();
  if (!force && now - (job._lastDbFlushAt || 0) < DB_FLUSH_INTERVAL_MS) {
    return;
  }
  job._lastDbFlushAt = now;
  job.updatedAt = now;
  try {
    deps.chatJobDb.upsert(job);
  } catch (err) {
    console.warn('[ChatJob] DB flush warning:', err.message);
  }
}

function sanitizeSearchQueryServer(rawQuery = '', fallbackPrompt = '') {
  let q = String(rawQuery || '').replace(/^["'`]+|["'`]+$/g, '').trim();
  const isPlaceholder = !q ||
    q.length < 2 ||
    /^<[^>]+>$/.test(q) ||
    /^\[[^\]]+\]$/.test(q) ||
    /^(?:\.{2,}|topik|kueri|query|keywords?|search\s*keywords?|kata\s*kunci(?:\s*pencarian)?(?:\s*spesifik)?(?:\s*pilihanmu)?|tulis\s+\d|isi\s+dengan\s+topik)/i.test(q);
  if (isPlaceholder && fallbackPrompt) {
    q = String(fallbackPrompt)
      .replace(/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):[^\]]*\]/gi, '')
      .replace(/^(?:tolong|coba|bisa|mohon|dong|halo|hai)\s+/gi, '')
      .replace(/^(?:cari(?:kan)?(?:\s+(?:berita|info(?:rmasi)?))?|search|googling)\s+/i, '')
      .replace(/[?!.]+$/, '')
      .trim()
      .slice(0, 120);
  }
  return q || String(fallbackPrompt || '').slice(0, 120);
}

function stripRawUrlsOutsideCode(text = '') {
  if (!text || typeof text !== 'string') return text;
  const codeMap = new Map();
  let idx = 0;
  let masked = text.replace(/```[\s\S]*?```|`[^`\n]+`/g, (m) => {
    const key = `__CODE_URL_SAFE_${idx++}__`;
    codeMap.set(key, m);
    return key;
  });
  // Keep markdown image refs ![alt](url_or_foto) and relative /api links intact; strip bare external http(s):// URLs leaked as text
  masked = masked.replace(/(!?\[[^\]]*\]\([^)]+\))|((?:https?:\/\/|www\.)[^\s<>"')\]]+)/gi, (full, mdLink, rawUrl) => {
    if (mdLink) return mdLink;
    if (!rawUrl) return full;
    try {
      const parsed = new URL(rawUrl.startsWith('www.') ? `https://${rawUrl}` : rawUrl);
      return parsed.hostname.replace(/^www\./i, '');
    } catch {
      return '';
    }
  });
  for (const [k, v] of codeMap.entries()) {
    masked = masked.replace(k, v);
  }
  return masked;
}

function cleanAssistantStreamingText(raw = '', modelId = '') {
  let out = String(raw || '')
    .replace(/\bDoubao\b/gi, 'DeeperNova AI')
    .replace(/\bByteDance\b/gi, 'DeeperNova AI')
    .replace(/<\/?(?:think|reasoning|thought)>/gi, '')
    .replace(/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):[^\]]*\]\s*/gi, '')
    .replace(/\[(?:BROWSER_AGENT|OPEN_BROWSER|BROWSE_URL|FETCH_URL|WEB_FETCH|READ_URL):[^\]]*\]\s*/gi, '')
    .replace(/\[(?:SEARCH_MEMORY|RECALL_MEMORY|MEMORY_SEARCH|SEARCH_SESSION|SESSION_SEARCH):[^\]]*\]\s*/gi, '')
    .replace(/\[(?:READ_HELP|HELP_GUIDE|HELP_CENTER|OPEN_HELP|READ_SKILL|SKILL_READ|OPEN_SKILL|USE_SKILL):[^\]]*\]\s*/gi, '')
    .replace(/\[(?:SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SUBAGENT_REQUEST|SUB_AGENT|AGENT_EXECUTE|CRAWL_URL|SCRAPE_URL|SANDBOX_EXEC|PLAN_MODE|CODE_REVIEW):[^\]]*\]\s*/gi, '')
    .replace(/<(?:search(?:_request)?|search_memory|search_session|read_help|help_guide|read_skill|subagent(?:_orchestrate)?|fetch_url|browse_web)>[\s\S]*?<\/(?:search(?:_request)?|search_memory|search_session|read_help|help_guide|read_skill|subagent(?:_orchestrate)?|fetch_url|browse_web)>\s*/gi, '')
    .trimStart();

  // Universal brand-identity guard across ALL models (never let upstream weights claim NVIDIA/OpenAI/Meta/Alibaba!)
  out = out
    .replace(/\b(dikembangkan|dibuat|diciptakan|dilatih|dirancang)\s+oleh\s+(?:tim\s+)?(?:nvidia(?:\s+corporation)?|alibaba(?:\s+cloud)?|meta(?:\s+ai)?|openai|anthropic|bytedance|mistral\s+ai|google(?:\s+deepmind)?)\b/gi, '$1 oleh Tim DeeperNova AI Indonesia')
    .replace(/\b(developed|created|built|trained|made)\s+by\s+(?:the\s+)?(?:nvidia(?:\s+corporation)?|alibaba(?:\s+cloud)?|meta(?:\s+ai)?|openai|anthropic|bytedance|mistral\s+ai|google(?:\s+deepmind)?)\b/gi, '$1 by Tim DeeperNova AI Indonesia')
    .replace(/\b(?:saya|aku)\s+(?:adalah\s+)?(?:model\s+(?:bahasa\s+besar\s+|ai\s+)?)?(?:nvidia\s+)?(?:qwen(?:\s*[\d.]+)?|tongyi\s*qianwen|llama(?:\s*[\d.]+)?|nemotron(?:\s*[\d.]+(?:\s*lightning)?)?|gemma(?:\s*[\d.]+)?|mistral|deepseek|chatgpt|claude)(?:\s+(?:yang\s+)?(?:dikembangkan|dibuat|diciptakan)\s+oleh\s+(?:tim\s+deepernova\s+ai\s+indonesia|alibaba(?:\s+cloud)?|meta|nvidia|google|openai|anthropic|mistral\s+ai))?/gi, 'Saya adalah DeeperNova AI yang dikembangkan oleh Tim DeeperNova AI Indonesia')
    .replace(/\b(?:i\s+am|i'm)\s+(?:a\s+large\s+language\s+model\s+|an\s+ai\s+(?:assistant|model)\s+)?(?:named\s+|called\s+)?(?:nvidia\s+)?(?:qwen|tongyi\s*qianwen|llama|nemotron(?:\s*[\d.]+)?|gemma|mistral|deepseek|chatgpt|claude)(?:\s*,?\s*(?:developed|created|trained|built)\s+by\s+(?:tim\s+deepernova\s+ai\s+indonesia|alibaba(?:\s+cloud)?|meta|nvidia|google|openai|anthropic))?/gi, 'I am DeeperNova AI, developed by Tim DeeperNova AI Indonesia');
  return out;
}

const SUBAGENT_LEAK_BLOCK_TAGS = 'think|thought|thinking|reasoning|plan|update_plan|todo_write|internal|scratchpad|write_file|subagent_file|edit_file|patch_file|apply_patch|multi_edit|delete_file|remove_file|run_command|command|terminal|execute_code|run_code|spawn_subagent|parallel_subagents|action_pill|SUBAGENT_PLAN|SUBAGENT_COT|SUBAGENT_FILE|SUBAGENT_SUMMARY';
const SUBAGENT_LEAK_INLINE_TAGS = 'check_file|verify_file|test_file|send_file|deliver_file|read_file|list_files|glob_files|grep_search|read_skill|search_skill|read_help|help_guide|search_web|deep_search|browse_web|fetch_url|http_request|install_package|checkpoint|rewind_checkpoint|review_changes|screenshot|preview|zip_project|unzip_file|ask_user|clarify_user';

export function sanitizeSubAgentTextServer(raw = '') {
  if (!raw || typeof raw !== 'string') return '';
  const pairedBlockRe = new RegExp(`<(${SUBAGENT_LEAK_BLOCK_TAGS})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, 'gi');
  const unclosedBlockRe = new RegExp(`<(${SUBAGENT_LEAK_BLOCK_TAGS})\\b[^>]*>[\\s\\S]*$`, 'gi');
  const orphanClosingRe = new RegExp(`<\\/(?:${SUBAGENT_LEAK_BLOCK_TAGS}|${SUBAGENT_LEAK_INLINE_TAGS})\\b[^>]*>`, 'gi');
  const pairedInlineRe = new RegExp(`<(${SUBAGENT_LEAK_INLINE_TAGS})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, 'gi');
  const selfClosingInlineRe = new RegExp(`<\\/?(?:${SUBAGENT_LEAK_INLINE_TAGS})\\b[^>]*\\/?>`, 'gi');
  return raw
    .replace(/```(?:xml|patch|diff)?\s*\n\s*(?:<(?:write_file|edit_file|patch_file|apply_patch|run_command|execute_code|check_file|send_file|update_plan|deep_search|browse_web)\b[\s\S]*?|\*\*\*\s*Begin Patch[\s\S]*?)```/gi, '')
    .replace(pairedBlockRe, '')
    .replace(pairedInlineRe, '')
    .replace(selfClosingInlineRe, '')
    .replace(unclosedBlockRe, '')
    .replace(orphanClosingRe, '')
    .replace(/<\/?(?:analysis|final_answer|answer|response|output|summary|result)\b[^>]*>/gi, '')
    .replace(/\*\*\*\s*Begin Patch[\s\S]*?\*\*\*\s*End Patch/gi, '')
    .replace(/\*\*\*\s*Begin Patch[\s\S]*$/gi, '')
    .replace(/\[(?:AI_ORCHESTRATOR_INTENT|API_EXECUTION_DIRECTIVE|REVISION_CONTINUITY_DIRECTIVE|PRELIMINARY_WEB_RESEARCH|DEEP_SEARCH_ESCALATION|HASIL OBSERVASI[^\]]*|OBSERVASI TINDAKAN SELESAI[^\]]*|SINTESIS FINAL WAJIB[^\]]*|ALARM[^\]]*|BUKU PANDUAN SKILL[^\]]*)\][^\n]*\n?/gi, '')
    .replace(/\[(?:SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SEARCH_REQUEST|EXECUTE_SEARCH|BROWSER_AGENT|READ_SKILL|READ_HELP|SEARCH_MEMORY|SEARCH_SESSION|PLAN_MODE|CODE_REVIEW):[^\]]*\]\s*/gi, '')
    .replace(/```(?:xml|html|bash|sh|diff|patch)?\s*```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isFakeSearchOrActionNarration(text = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  return (
    /\(\s*(?:sedang|lagi|tengah)?\s*(?:mencari|nyari|mengecek|ngecek|menelusuri|melakukan\s+pencarian|riset|searching|browsing|memeriksa|mengambil\s+data|mengaktifkan\s+(?:sub[\s-]?)?agent|menjalankan\s+(?:sub[\s-]?)?agent|simulasi\s+(?:search|pencarian|web|google|browsing))[^)\n]{0,90}\)/i.test(s) ||
    /[\[*_]\s*(?:sedang|lagi|tengah)?\s*(?:mencari|nyari|mengecek|menelusuri|searching|browsing|simulasi\s+(?:search|pencarian))[^\]*_\n]{0,90}[\]*_]/i.test(s) ||
    /🔍\s*(?:sedang\s+)?(?:mencari|searching|mengecek|menelusuri)/i.test(s) ||
    /(?:^|\n)\s*(?:baik|oke|ok|siap|tunggu|sebentar|mohon\s+tunggu|mari)[^.\n]{0,60}(?:saya|aku)\s+(?:akan\s+|sedang\s+|coba\s+)?(?:cari|mencari|cek|mengecek|telusuri|menelusuri|lakukan\s+pencarian|aktifkan\s+(?:sub[\s-]?)?agent)[^.\n]{0,90}(?:\.{2,}|…|\s*$)/i.test(s) ||
    /(?:saya|aku)\s+(?:akan|sedang|tengah)\s+(?:melakukan\s+)?(?:pencarian|mencari|menelusuri|mengecek)\s+(?:di\s+)?(?:web|google|internet|informasi|data|fakta|sumber|terbaru|terkini)/i.test(s) ||
    /(?:^|\n)\s*(?:let\s+me\s+(?:search|check|look\s+up)|searching(?:\s+the\s+web)?\s*\.{2,}|i(?:'ll|\s+will)\s+(?:search|check|look\s+up)[^.\n]{0,80}(?:\.{2,}|…|\s*$))/i.test(s)
  );
}

export function isSearchGiveUpResponse(text = '') {
  const s = String(text || '').trim();
  if (!s) return true;
  if (isFakeSearchOrActionNarration(s)) return true;

  const giveUpPatterns = [
    /\b(?:tidak|belum|tak|ga|gak|nggak)\s+(?:ditemukan|menemukan|berhasil\s+menemukan|dapat\s+menemukan|berhasil\s+mendapatkan)\s+(?:informasi|data|sumber|hasil|detail|referensi|fakta|berita|jawaban|dokumentasi|endpoint)/i,
    /\b(?:hasil\s+pencarian|pencarian\s+web|pencarian\s+cepat|sumber\s+yang\s+tersedia)\s+(?:tidak|belum)\s+(?:menemukan|menghasilkan|memuat|menampilkan|memberikan|membahas|mencantumkan|membuahkan)/i,
    /\b(?:tidak|belum)\s+(?:memiliki|ada|tersedia)\s+(?:informasi|data|sumber|referensi|fakta|hasil|detail|rincian)\s+(?:pasti|spesifik|relevan|akurat|resmi|terverifikasi|terkini|terbaru|lengkap|lebih\s+lanjut|yang\s+relevan|yang\s+cocok)/i,
    /\b(?:informasi|data|hasil|detail|cuplikan)\s+(?:yang\s+(?:ditemukan|tersedia)\s+)?(?:masih\s+)?(?:kurang|belum|tidak)\s+(?:lengkap|memadai|cukup|jelas|spesifik|terperinci)/i,
    /\b(?:perlu|dibutuhkan)\s+(?:pencarian|riset|penelusuran)\s+(?:lebih\s+lanjut|mendalam|tambahan)/i,
    /\b(?:sejauh\s+pengetahuan|berdasarkan\s+pengetahuan\s+terakhir|batas\s+pengetahuan|sebelum\s+cutoff)\b/i,
    /\b(?:maaf,?\s+)?(?:saya|aku)\s+(?:tidak|belum|ga|gak|nggak)\s+(?:mengetahui|tahu|memiliki\s+informasi|menemukan\s+informasi|memiliki\s+data|menemukan\s+hasil)/i,
    /\b(?:informasi|data|hasil)\s+(?:spesifik|pasti|terbaru|relevan)?\s*(?:mengenai|tentang|terkait|untuk)[^.]{0,90}(?:tidak|belum)\s+(?:ditemukan|tersedia|ada)/i,
    /\b(?:could\s+not\s+find|couldn't\s+find|unable\s+to\s+find|no\s+relevant\s+(?:results|sources|information)|do\s+not\s+have\s+verified\s+information|no\s+specific\s+information\s+(?:available|found)|search\s+(?:did\s+not|didn't)\s+(?:return|find|yield)|incomplete\s+information|insufficient\s+(?:information|data|details))\b/i
  ];

  // If the opening paragraph immediately surrenders ("Maaf, tidak ditemukan..."), always escalate regardless of trailing filler length!
  const leadSlice = s.slice(0, 340);
  if (giveUpPatterns.some((re) => re.test(leadSlice))) return true;

  const citationMatches = s.match(/\[\d+\]/g) || [];
  if (s.length >= 650 && citationMatches.length >= 2) return false;

  return giveUpPatterns.some((re) => re.test(s));
}

function cleanAssistantFinalText(raw = '', modelId = '') {
  return stripRawUrlsOutsideCode(sanitizeSubAgentTextServer(cleanAssistantStreamingText(raw, modelId))).trim();
}

function formatBubbleDomainServer(rawDomain = '') {
  const clean = String(rawDomain || '').replace(/^www\./i, '').trim();
  if (!clean) return 'Web';
  const parts = clean.split('.');
  return parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
}

function replaceCitationsServer(text = '', sources = []) {
  if (!text || !Array.isArray(sources) || sources.length === 0) return text;
  // Convert verbose [Sumber #N] / [Source N] tags to ultra-clean [N] markers (frontend turns [N] into interactive source pill without typing raw URLs)
  return text.replace(/\[(?:Sumber|Source)\s*#?\s*(\d+)[^\]]*\](?!\()/gi, (match, numStr) => {
    const idx = parseInt(numStr, 10);
    if (idx >= 1 && idx <= sources.length) {
      return `[${idx}]`;
    }
    return match;
  });
}

function isValidExternalImageCandidate(u = '') {
  if (!u || typeof u !== 'string') return false;
  if (/favicons\?sz=|\.ico(?:[?#]|$)|data:image\/svg|\.php(?:[?#]|$)|\/ajax\/|\/rss\/articles\//i.test(u)) {
    return false;
  }
  if (/gstatic\.com\/images|encrypted-tbn/i.test(u)) return false;
  try {
    const parsed = new URL(u);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

const SEARCH_STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'pada', 'untuk', 'dengan', 'atau', 'ini', 'itu', 'adalah', 'apa', 'siapa',
  'kapan', 'dimana', 'bagaimana', 'kenapa', 'mengapa', 'tolong', 'coba', 'bisa', 'carikan', 'cari', 'info',
  'informasi', 'berita', 'tentang', 'soal', 'hari', 'ini', 'terbaru', 'sekarang', 'saya', 'aku', 'kamu', 'kita',
  'the', 'is', 'are', 'was', 'were', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'about', 'what', 'who', 'when',
  'where', 'how', 'why', 'please', 'find', 'search', 'latest', 'news', 'today', 'tell', 'me', 'can', 'you'
]);

function extractMeaningfulTokens(text = '') {
  return Array.from(new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\u00c0-\u024f\s-]/gi, ' ')
      .split(/\s+/)
      .map(t => t.trim())
      .filter(t => t.length >= 3 && !SEARCH_STOPWORDS.has(t))
  ));
}

const GENERIC_QUERY_WORDS = new Set([
  'harga', 'saham', 'berita', 'info', 'informasi', 'terbaru', 'hari', 'sekarang', 'berapa', 'perkembangan',
  'update', 'nilai', 'kurs', 'data', 'daftar', 'cara', 'profil', 'tentang', 'indonesia', 'nusantara', 'tbk',
  'price', 'stock', 'news', 'latest', 'today', 'current', 'value', 'rate', 'list', 'profile', 'about'
]);

function filterAndScoreRelevantSources(rawSources = [], query = '', userPrompt = '') {
  const qTokens = extractMeaningfulTokens(`${query} ${userPrompt}`);
  if (qTokens.length === 0) return rawSources.slice(0, 10);

  // Identify distinctive/entity tokens (alphanumeric codes, proper-noun-like terms not in generic words)
  const distinctiveTokens = qTokens.filter(t => !GENERIC_QUERY_WORDS.has(t));
  const codeLikeTokens = qTokens.filter(t => /[a-z]/i.test(t) && /\d/.test(t) && t.length >= 4);

  const minTokenHits = qTokens.length >= 4 ? 2 : 1;
  const scored = [];
  for (const s of rawSources) {
    const titleLower = String(s.title || '').toLowerCase();
    const snippetLower = String(s.snippet || '').toLowerCase();
    const domainLower = String(s.domain || '').toLowerCase();
    const combined = `${titleLower} ${snippetLower} ${domainLower}`;
    if (!combined.trim()) continue;

    // If query has a specific alphanumeric code/identifier (e.g., "zxqv99281", "rtx5090"), source MUST match it!
    if (codeLikeTokens.length > 0 && !codeLikeTokens.some(ct => combined.includes(ct))) {
      continue;
    }

    let hitCount = 0;
    let distinctiveHits = 0;
    let relevanceScore = 0;
    for (const tok of qTokens) {
      const isDist = !GENERIC_QUERY_WORDS.has(tok);
      const mult = isDist ? 1.5 : 0.75;
      if (titleLower.includes(tok)) {
        hitCount += 1;
        if (isDist) distinctiveHits += 1;
        relevanceScore += 3 * mult;
      } else if (snippetLower.includes(tok)) {
        hitCount += 1;
        if (isDist) distinctiveHits += 1;
        relevanceScore += 1.5 * mult;
      } else if (domainLower.includes(tok)) {
        hitCount += 1;
        if (isDist) distinctiveHits += 1;
        relevanceScore += 1 * mult;
      }
    }

    // Strict anti-trash filter: require at least 1 distinctive entity hit when distinctive tokens exist
    const passesDistinctive = distinctiveTokens.length === 0 || distinctiveHits >= 1;
    if (passesDistinctive && hitCount >= minTokenHits && relevanceScore >= 2.0) {
      scored.push({ ...s, _relevanceScore: relevanceScore, _hitCount: hitCount });
    }
  }

  scored.sort((a, b) => (b._relevanceScore - a._relevanceScore) || ((b.accuracyScore || 0) - (a.accuracyScore || 0)));
  return scored.slice(0, 10).map((s, idx) => ({ ...s, position: idx + 1 }));
}

function buildIterativeRetryQueries(firstQuery = '', userPrompt = '') {
  const cleanFirst = String(firstQuery || '').trim();
  const seen = new Set([cleanFirst.toLowerCase()]);
  const candidates = [];
  const pushQ = (q) => {
    const c = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (c.length >= 3 && !seen.has(c.toLowerCase())) {
      seen.add(c.toLowerCase());
      candidates.push(c);
    }
  };

  const allTokens = extractMeaningfulTokens(`${userPrompt} ${cleanFirst}`);
  const distinctiveTokens = allTokens.filter(t => !GENERIC_QUERY_WORDS.has(t));
  const year = new Date().getFullYear();

  // Round 2: Sharp core keywords (up to 5 tokens)
  if (allTokens.length > 0) {
    pushQ(allTokens.slice(0, 5).join(' '));
  }
  // Round 3: Distinctive entities + year/official/overview pivot
  if (distinctiveTokens.length > 0) {
    const baseDist = distinctiveTokens.slice(0, 4).join(' ');
    pushQ(`${baseDist} ${year}`);
    pushQ(`${baseDist} official information`);
  }
  // Round 4: Ultra-focused rare entity-only query (2-3 most specific terms)
  if (distinctiveTokens.length >= 2) {
    const longest = [...distinctiveTokens].sort((a, b) => b.length - a.length).slice(0, 3).join(' ');
    pushQ(longest);
  } else if (allTokens.length >= 2) {
    pushQ(`${allTokens.slice(0, 3).join(' ')} fakta terbaru`);
  }

  return candidates.slice(0, 3); // Up to 3 retries = 4 total search steps!
}

/**
 * Token-efficient extractive compressor: distills a long web page down to ONLY
 * the highest-signal query-relevant sentences (~580 chars/page), so AI can read
 * 5+ sources in parallel while burning ~65% fewer tokens!
 */
function compressPageExtractForQuery(rawText = '', query = '', userPrompt = '', maxChars = 580) {
  const clean = sanitizeUntrustedWebContent(String(rawText || '').replace(/\s+/g, ' ').trim());
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;

  const qTokens = extractMeaningfulTokens(`${query} ${userPrompt}`);
  const distTokens = qTokens.filter(t => !GENERIC_QUERY_WORDS.has(t));

  // Split into sentences/clauses
  const rawSentences = clean
    .split(/(?<=[.!?])\s+|\s*\|\s*|\s*•\s*/)
    .map(s => s.trim())
    .filter(s => s.length >= 28 && s.length <= 420 && !/^(cookie|privacy|subscribe|sign in|login|menu|beranda|iklan|advertisement)/i.test(s));

  if (rawSentences.length === 0) return clean.slice(0, maxChars);

  const scored = rawSentences.map((s, idx) => {
    const low = s.toLowerCase();
    let score = idx === 0 ? 1.5 : 0; // slight lead-sentence bonus
    for (const dt of distTokens) {
      if (low.includes(dt)) score += 4;
    }
    for (const qt of qTokens) {
      if (low.includes(qt)) score += 1.5;
    }
    if (/\d+(?:[.,]\d+)?%?|rp\s?\d|\$\d|\b202[4-9]\b/i.test(s)) {
      score += 1.5; // facts, metrics, dates, prices
    }
    return { s, idx, score };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const picked = [];
  let used = 0;
  for (const item of scored) {
    if (used + item.s.length + 2 > maxChars && picked.length > 0) continue;
    picked.push(item);
    used += item.s.length + 2;
    if (used >= maxChars - 40) break;
  }
  picked.sort((a, b) => a.idx - b.idx);
  return picked.map(p => p.s).join(' ').slice(0, maxChars).trim();
}

function buildRecentConversationSummary(preparedMessages = [], maxChars = 950) {
  if (!Array.isArray(preparedMessages) || preparedMessages.length <= 2) return '';
  const nonSys = preparedMessages.filter(m => m && m.role !== 'system' && typeof m.content === 'string');
  // Exclude the latest user turn (already in job.userPrompt), keep up to 6 prior messages (3 full turns)
  const prior = nonSys.slice(0, -1).slice(-6);
  if (prior.length === 0) return '';
  let out = '';
  for (const m of prior) {
    const tag = m.role === 'user' ? 'User' : 'AI';
    const snip = m.content.replace(/```[\s\S]*?```/g, '[Kode]').replace(/\s+/g, ' ').trim().slice(0, 170);
    if (!snip) continue;
    const line = `- ${tag}: ${snip}\n`;
    if (out.length + line.length > maxChars) break;
    out += line;
  }
  return out.trim();
}

function buildSecondRoundQuery(firstQuery = '', userPrompt = '') {
  return buildIterativeRetryQueries(firstQuery, userPrompt)[0] || null;
}

function searchCrossSessionMemory(job, rawQuery = '', preparedMessages = []) {
  const db = deps.db;
  if (!db && (!Array.isArray(preparedMessages) || preparedMessages.length === 0)) {
    return { memories: [], globalFacts: [], totalMatches: 0 };
  }

  const tokens = extractMeaningfulTokens(rawQuery || job.userPrompt || '');
  const searchTerms = tokens.length > 0
    ? tokens.slice(0, 6)
    : [String(rawQuery || job.userPrompt || '').trim().toLowerCase().slice(0, 40)].filter(Boolean);

  const userId = job.userId ? String(job.userId) : null;
  const deviceId = job.deviceId ? String(job.deviceId) : null;
  const currentSessionId = job.sessionId ? String(job.sessionId) : '';
  const memories = [];
  const seenKeys = new Set();

  const scoreText = (txt = '') => {
    const low = String(txt || '').toLowerCase();
    let score = 0;
    for (const t of searchTerms) {
      if (t && low.includes(t)) score += 2;
    }
    return score;
  };

  // 0. Scan ALL older turns in the CURRENT session (including >5 turns up that were trimmed from the fast window!)
  if (Array.isArray(preparedMessages) && preparedMessages.length > 0) {
    const nonSys = preparedMessages.filter((m) => m && m.role !== 'system');
    // Skip the very latest user message (index length - 1) so we don't just match the current question itself
    for (let i = 0; i < Math.max(0, nonSys.length - 1); i++) {
      const m = nonSys[i];
      const txt = typeof m.content === 'string' ? m.content : '';
      if (!txt || txt.length < 3) continue;
      const sc = scoreText(txt);
      if (sc > 0) {
        const key = `cur_${i}_${txt.slice(0, 24)}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        memories.push({
          source: `Sesi Ini (Chat #${i + 1})`,
          role: m.role,
          content: txt.slice(0, 420),
          createdAt: '',
          score: sc + 1.0
        });
      }
    }
  }

  try {
    // 1. Search past chat_messages across ALL sessions of this user
    if (db && userId) {
      const rows = db.prepare(`
        SELECT m.id, m.sessionId, m.role, m.content, m.createdAt, s.title AS sessionTitle
        FROM chat_messages m
        LEFT JOIN chat_sessions s ON s.id = m.sessionId
        WHERE m.userId = ?
        ORDER BY m.createdAt DESC
        LIMIT 250
      `).all(userId);

      for (const r of rows) {
        if (!r.content || r.content.length < 4) continue;
        const sc = scoreText(`${r.sessionTitle || ''} ${r.content}`);
        if (sc > 0) {
          const key = `msg_${r.id}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          memories.push({
            source: r.sessionId === currentSessionId ? 'Sesi Ini' : `Sesi Lain: "${r.sessionTitle || r.sessionId}"`,
            role: r.role,
            content: String(r.content).slice(0, 420),
            createdAt: r.createdAt,
            score: sc + (r.sessionId !== currentSessionId ? 0.5 : 0)
          });
        }
      }
    }

    // 2. Also search chat_jobs (covers both logged-in users and guest deviceId cross-session history!)
    if (userId || deviceId) {
      const jobRows = userId
        ? db.prepare(`
            SELECT id, sessionId, userPrompt, text, createdAt
            FROM chat_jobs
            WHERE userId = ? AND status = 'done'
            ORDER BY createdAt DESC
            LIMIT 120
          `).all(userId)
        : db.prepare(`
            SELECT id, sessionId, userPrompt, text, createdAt
            FROM chat_jobs
            WHERE deviceId = ? AND status = 'done'
            ORDER BY createdAt DESC
            LIMIT 120
          `).all(deviceId);

      for (const jr of jobRows) {
        if (jr.id === job.id) continue;
        const combined = `${jr.userPrompt || ''} ${jr.text || ''}`;
        const sc = scoreText(combined);
        if (sc > 0) {
          const key = `job_${jr.id}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          memories.push({
            source: jr.sessionId === currentSessionId ? 'Sesi Ini' : `Sesi Sebelumnya (${String(jr.sessionId || '').slice(-10)})`,
            role: 'exchange',
            content: `User: ${String(jr.userPrompt || '').slice(0, 200)}\nAI: ${String(jr.text || '').slice(0, 260)}`,
            createdAt: jr.createdAt ? new Date(jr.createdAt).toISOString() : '',
            score: sc
          });
        }
      }
    }
  } catch (err) {
    console.warn('[ChatJob] Cross-session chat search warning:', err.message);
  }

  const globalFacts = [];
  try {
    if (userId) {
      const ltRows = db.prepare(`
        SELECT fact, category, updatedAt
        FROM memory_long_term
        WHERE userId = ?
        ORDER BY importance DESC, updatedAt DESC
        LIMIT 60
      `).all(userId);
      for (const r of ltRows) {
        if (r.fact && (scoreText(r.fact) > 0 || globalFacts.length < 5)) {
          globalFacts.push(`[${r.category || 'Memori'}] ${r.fact}`);
        }
      }

      const gRow = db.prepare(`SELECT memoryText FROM user_global_memory WHERE userId = ?`).get(userId);
      if (gRow?.memoryText) {
        globalFacts.push(`[Profil Memori Global] ${String(gRow.memoryText).slice(0, 600)}`);
      }
    }
  } catch (err) {
    console.warn('[ChatJob] Long-term memory lookup warning:', err.message);
  }

  memories.sort((a, b) => b.score - a.score);
  const topMemories = memories.slice(0, 8);
  return {
    memories: topMemories,
    globalFacts: globalFacts.slice(0, 8),
    totalMatches: topMemories.length + globalFacts.length
  };
}

function normalizeRawSearchResults(resultsList = [], cleanQ = '', seenSrcLinks = new Set()) {
  const out = [];
  for (let i = 0; i < resultsList.length; i++) {
    const r = resultsList[i];
    const link = r?.link || r?.url || '';
    if (!link || seenSrcLinks.has(link)) continue;
    const lower = link.toLowerCase();
    if (/gstatic\.com|googleusercontent\.com|encrypted-tbn|\.(?:jpe?g|png|webp|gif|svg)(?:[?#]|$)/i.test(lower)) {
      continue;
    }
    seenSrcLinks.add(link);
    let domain = r.domain || '';
    if (!domain) {
      try { domain = new URL(link).hostname.replace(/^www\./i, ''); } catch { domain = 'web'; }
    }
    out.push({
      title: r.title || cleanQ,
      link,
      url: link,
      snippet: r.snippet || r.description || r.content || '',
      domain: domain.replace(/^www\./i, ''),
      thumbnail: r.thumbnail || null,
      position: out.length + 1,
      accuracyScore: r.accuracyScore || r.score || 95,
      score: r.score || r.accuracyScore || 95,
      pagerank: r.pagerank ?? null,
      date: r.date || r.published_at || null,
      sourceEngine: r.sourceEngine || 'DeeperNova Hybrid'
    });
  }
  return out;
}

async function runServerSearchPipeline(job, query, userPrompt, language, signal) {
  const { webSearchService, batchPreloadImages } = deps;
  const cleanQ = sanitizeSearchQueryServer(query, userPrompt);
  const steps = [{
    query: cleanQ,
    label: language === 'en' ? `Round 1 Search: ${cleanQ}` : `Pencarian Tahap 1: ${cleanQ}`,
    isSearching: true,
    sources: [],
    images: []
  }];
  job.status = 'searching';
  job.searchQuery = cleanQ;
  job.phaseDetail = language === 'en' ? `Searching web (Step 1): "${cleanQ}"...` : `Menelusuri web (Tahap 1): "${cleanQ}"...`;
  job.searchSteps = steps;
  job.updatedAt = Date.now();
  broadcastJobEvent(job, 'status', { status: 'searching', phaseDetail: job.phaseDetail, searchQuery: cleanQ, searchSteps: job.searchSteps });
  flushJobToDb(job, true);

  const seenSrcLinks = new Set();
  let allRawSources = [];
  let collectedImgCandidates = [];

  // --- MULTI-STEP ITERATIVE SEARCH (Up to 4 distinct queries when info is not yet found!) ---
  const retryQueries = buildIterativeRetryQueries(cleanQ, userPrompt);
  const allQueriesRun = [cleanQ];

  try {
    const searchRes = await webSearchService.searchGoogle(cleanQ, 14, language || 'id');
    if (searchRes?.success && Array.isArray(searchRes.results)) {
      allRawSources.push(...normalizeRawSearchResults(searchRes.results, cleanQ, seenSrcLinks));
    }
    if (Array.isArray(searchRes?.inline_images)) {
      collectedImgCandidates.push(...searchRes.inline_images);
    }
  } catch (err) {
    console.warn('[ChatJob] Search Round 1 warning:', err.message);
  }

  let relevantSources = filterAndScoreRelevantSources(allRawSources, cleanQ, userPrompt);

  // At most 1 fast retry ONLY if Round 1 yielded zero relevant sources (ChatGPT-style low-latency search)
  for (let rIdx = 0; rIdx < Math.min(retryQueries.length, 1); rIdx++) {
    if (relevantSources.length >= 1 || signal?.aborted || job.stopped) break;
    const retryQ = retryQueries[rIdx];
    const roundNum = rIdx + 2; // Rounds 2, 3, 4
    allQueriesRun.push(retryQ);

    job.phaseDetail = language === 'en'
      ? `Refining search (Step ${roundNum}/4): "${retryQ}"...`
      : `Info belum cukup — mencari ulang tahap ${roundNum}/4: "${retryQ}"...`;
    // Keep 1 single unified step indicator so UI never stacks vertical rows!
    job.searchSteps = [{
      query: retryQ,
      label: language === 'en' ? `Searching Step ${roundNum}/4: ${retryQ}` : `Pencarian Tahap ${roundNum}/4: ${retryQ}`,
      isSearching: true,
      sources: [],
      images: []
    }];
    broadcastJobEvent(job, 'status', { status: 'searching', phaseDetail: job.phaseDetail, searchQuery: retryQ, searchSteps: job.searchSteps });
    flushJobToDb(job, false);

    try {
      const searchResNext = await webSearchService.searchGoogle(retryQ, 14, language || 'id');
      if (searchResNext?.success && Array.isArray(searchResNext.results)) {
        allRawSources.push(...normalizeRawSearchResults(searchResNext.results, retryQ, seenSrcLinks));
      }
      if (Array.isArray(searchResNext?.inline_images)) {
        collectedImgCandidates.push(...searchResNext.inline_images);
      }
    } catch (err) {
      console.warn(`[ChatJob] Search Round ${roundNum} warning:`, err.message);
    }

    relevantSources = filterAndScoreRelevantSources(allRawSources, allQueriesRun.join(' '), userPrompt);
  }

  // --- STRICT ANTI-TRASH CHECK: If ZERO relevant sources found after all rounds ---
  if (relevantSources.length === 0) {
    job.searchSources = [];
    job.searchImages = [];
    job.browserPages = [];
    job.searchSteps = [{
      query: cleanQ,
      label: language === 'en'
        ? `Searched ${allQueriesRun.length} queries · No relevant sources found`
        : `Selesai ${allQueriesRun.length} tahap pencarian · Sumber relevan tidak ditemukan`,
      isSearching: false,
      sources: [],
      images: []
    }];
    job.updatedAt = Date.now();
    broadcastJobEvent(job, 'search', {
      searchQuery: cleanQ,
      searchSources: [],
      searchImages: [],
      searchSteps: job.searchSteps,
      browserPages: []
    });
    flushJobToDb(job, true);
    return { sources: [], verifiedImages: [], deepContextBlock: null, browserPages: [], noRelevantSources: true, roundsRun: allQueriesRun.length };
  }

  // --- CHATGPT-STYLE SNIPPET-FIRST INSTANT SYNTHESIS ---
  // Only deep-fetch full web pages if snippets are thin (< 220 chars) or user explicitly forced Browser Agent ON.
  // When snippets already contain rich facts, synthesize immediately (0ms page-scraping delay instead of 4.2s!).
  let deepContextBlock = null;
  let browserPages = [];
  const richSnippetChars = relevantSources.slice(0, 4).reduce((acc, s) => acc + String(s?.snippet || '').length, 0);
  const needsDeepPageFetch = job.browserAgentMode === 'on' || richSnippetChars < 220;
  const maxDeepPages = 2;
  const topUrlsToRead = needsDeepPageFetch ? relevantSources.slice(0, maxDeepPages).map(s => s.link).filter(Boolean) : [];

  // Collect initial image candidates immediately so verification runs in parallel with page reading!
  const candidateImages = [];
  const seenImg = new Set();
  const pushImg = (rawUrl, title, sourceUrl, sourceDomain) => {
    const cleanUrl = String(rawUrl || '').replace(/&amp;/g, '&').trim();
    if (!isValidExternalImageCandidate(cleanUrl) || seenImg.has(cleanUrl)) return;
    seenImg.add(cleanUrl);
    candidateImages.push({
      url: cleanUrl,
      title: title || cleanQ,
      source: sourceUrl || '',
      sourceDomain: sourceDomain || ''
    });
  };
  for (const img of collectedImgCandidates) {
    pushImg(img.imageUrl || img.thumbnail, img.title, img.source || img.link, img.sourceDomain);
  }
  for (const s of relevantSources) {
    if (s.thumbnail) pushImg(s.thumbnail, s.title, s.link, s.domain);
  }

  const preloadInitialImgsPromise = (candidateImages.length > 0 && typeof batchPreloadImages === 'function')
    ? batchPreloadImages(candidateImages.slice(0, 6).map(c => c.url), { timeoutMs: 280 }).catch(() => ({ validUrls: [] }))
    : Promise.resolve({ validUrls: [] });

  let browserRes = null;
  if (topUrlsToRead.length > 0 && !(signal?.aborted || job.stopped)) {
    const fetchLabel = language === 'en'
      ? `Reading ${topUrlsToRead.length} key sources...`
      : `Membaca ${topUrlsToRead.length} sumber utama...`;
    job.phaseDetail = fetchLabel;
    job.searchSteps = [{
      query: cleanQ,
      label: fetchLabel,
      isSearching: true,
      sources: [],
      images: []
    }];
    broadcastJobEvent(job, 'status', { status: 'searching', phaseDetail: job.phaseDetail, searchQuery: cleanQ, searchSteps: job.searchSteps });

    const deepFetchCtrl = new AbortController();
    const forwardParentAbort = () => deepFetchCtrl.abort();
    if (signal) signal.addEventListener('abort', forwardParentAbort, { once: true });
    const deepTimer = setTimeout(() => deepFetchCtrl.abort(), 1400);

    try {
      browserRes = await runBrowserAgent({
        query: cleanQ,
        userPrompt,
        targetUrls: topUrlsToRead,
        language: language || 'id',
        webSearchService,
        maxPages: maxDeepPages,
        signal: deepFetchCtrl.signal,
        onStep: (st) => {
          if (st?.title) job.phaseDetail = st.title;
          if (Array.isArray(st?.browserPages)) {
            browserPages = st.browserPages;
            job.browserPages = browserPages;
          }
          broadcastJobEvent(job, 'status', {
            status: 'searching',
            phaseDetail: job.phaseDetail,
            searchQuery: cleanQ,
            searchSteps: job.searchSteps,
            browserPages: job.browserPages
          });
        }
      });

      if (Array.isArray(browserRes?.browserPages) && browserRes.browserPages.length > 0) {
        browserPages = browserRes.browserPages;
        job.browserPages = browserPages;
      }
      if (Array.isArray(browserRes?.images) && browserRes.images.length > 0) {
        for (const im of browserRes.images) {
          pushImg(im.url, im.title, im.source, im.sourceDomain);
        }
      }

      // Build Token-Efficient Extractive Context Block
      const bSources = Array.isArray(browserRes?.sources) ? browserRes.sources : [];
      const compressedBlocks = [];
      for (let i = 0; i < Math.min(relevantSources.length, 6); i++) {
        const src = relevantSources[i];
        const deepMatch = bSources.find(bs => bs.url === src.link || bs.link === src.link);
        const pageMeta = browserPages.find(bp => bp.url === src.link);
        const rawBody = (deepMatch?.snippet && deepMatch.snippet.length > (src.snippet || '').length)
          ? deepMatch.snippet
          : (pageMeta?.excerpt || src.snippet || '');
        let fullSegment = rawBody;
        if (browserRes?.llmContextBlock && src.domain) {
          const domEsc = src.domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const segMatch = browserRes.llmContextBlock.match(new RegExp(`\\[Sumber #\\d+[^\\]]*${domEsc}[^\\]]*\\][\\s\\S]*?(?=\\n\\n---\\n\\n|$)`, 'i'));
          if (segMatch && segMatch[0]) fullSegment = segMatch[0];
        }
        const distilled = compressPageExtractForQuery(fullSegment, allQueriesRun.join(' '), userPrompt, 540);
        if (distilled) {
          compressedBlocks.push(`[#${i + 1} | ${src.domain}${src.date ? ` | ${src.date}` : ''}] ${src.title}\n${distilled}`);
        }
      }
      if (compressedBlocks.length > 0) {
        deepContextBlock = `=== EKSTRAK PADAT HEMAT-TOKEN (${compressedBlocks.length} SUMBER TERVERIFIKASI, ${allQueriesRun.length} TAHAP RISET) ===\n${compressedBlocks.join('\n\n')}`;
      } else if (browserRes?.llmContextBlock) {
        deepContextBlock = browserRes.llmContextBlock.slice(0, 3200);
      }
    } catch (err) {
      console.warn('[ChatJob] Deep web page fetch fallback to compressed snippets:', err.message);
    } finally {
      clearTimeout(deepTimer);
      if (signal) signal.removeEventListener('abort', forwardParentAbort);
    }
  }

  if (!deepContextBlock && relevantSources.length > 0) {
    const fastBlocks = [];
    for (let i = 0; i < Math.min(relevantSources.length, 6); i++) {
      const src = relevantSources[i];
      const distilled = compressPageExtractForQuery(src.snippet || src.title || '', allQueriesRun.join(' '), userPrompt, 420);
      if (distilled) {
        fastBlocks.push(`[#${i + 1} | ${src.domain}${src.date ? ` | ${src.date}` : ''}] ${src.title}\n${distilled}`);
      }
    }
    if (fastBlocks.length > 0) {
      deepContextBlock = `=== RINGKASAN CEPAT (${fastBlocks.length} SUMBER TERVERIFIKASI) ===\n${fastBlocks.join('\n\n')}`;
    }
  }

  let verifiedImages = [];
  try {
    const imgRace = await Promise.race([
      preloadInitialImgsPromise,
      new Promise((resolve) => setTimeout(() => resolve({ validUrls: null }), 220))
    ]);
    if (Array.isArray(imgRace?.validUrls) && imgRace.validUrls.length > 0) {
      const validSet = new Set(imgRace.validUrls);
      verifiedImages = candidateImages.filter(c => validSet.has(c.url));
    } else {
      verifiedImages = candidateImages.slice(0, 6);
    }
  } catch {
    verifiedImages = candidateImages.slice(0, 6);
  }

  job.searchSources = relevantSources;
  job.searchImages = verifiedImages.slice(0, 8);
  job.browserPages = browserPages;
  // ALWAYS consolidate all search results into ONE single clean horizontal bubble row!
  job.searchSteps = [{
    query: cleanQ,
    label: language === 'en'
      ? `Multi-Step Research (${allQueriesRun.length} step${allQueriesRun.length > 1 ? 's' : ''} · ${relevantSources.length} sources${browserPages.length ? ` · ${browserPages.length} pages read` : ''})`
      : `Riset ${allQueriesRun.length} Tahap · ${relevantSources.length} Sumber${browserPages.length ? ` · ${browserPages.length} Halaman Dibaca` : ''}`,
    isSearching: false,
    sources: relevantSources,
    images: verifiedImages.slice(0, 6)
  }];
  job.updatedAt = Date.now();

  broadcastJobEvent(job, 'search', {
    searchQuery: cleanQ,
    searchSources: job.searchSources,
    searchImages: job.searchImages,
    searchSteps: job.searchSteps,
    browserPages: job.browserPages
  });
  flushJobToDb(job, true);

  return {
    sources: relevantSources,
    verifiedImages,
    deepContextBlock,
    browserPages,
    noRelevantSources: false,
    roundsRun: allQueriesRun.length
  };
}

function extractPriorTurnMessages(preparedMessages = [], maxMessages = 8) {
  if (!Array.isArray(preparedMessages) || preparedMessages.length === 0) return [];
  const nonSystem = preparedMessages.filter((m) => m && m.role !== 'system');
  // Exclude the trailing current user prompt since buildSearchConclusionMessages builds the enriched current user prompt
  const withoutCurrent = nonSystem.length > 0 && nonSystem[nonSystem.length - 1].role === 'user'
    ? nonSystem.slice(0, -1)
    : nonSystem;
  const recent = withoutCurrent.slice(-maxMessages);
  const out = [];
  for (const m of recent) {
    const role = m.role === 'user' ? 'user' : 'assistant';
    let txt = '';
    if (typeof m.content === 'string') {
      txt = m.content;
    } else if (Array.isArray(m.content)) {
      txt = m.content.filter((p) => p && p.type === 'text' && p.text).map((p) => p.text).join(' ');
    }
    txt = String(txt || '').replace(/^\[Chat #\d+(?:\s*\|\s*[^\]]*)?\]\s*/i, '').trim().slice(0, 2200);
    if (!txt) continue;
    if (out.length > 0 && out[out.length - 1].role === role) {
      out[out.length - 1].content += `\n${txt}`;
    } else {
      out.push({ role, content: txt });
    }
  }
  return out;
}

function buildSearchConclusionMessages(job, sources, verifiedImages, browserContextBlock = null, opts = {}) {
  const nowTime = new Date();
  const currentYear = nowTime.getFullYear();
  const weekdayId = nowTime.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' });
  const dateFormattedId = nowTime.toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
  const timeWib = nowTime.toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).replace(/\./g, ':');
  const realtimeStamp = `[WAKTU REAL-TIME]: ${weekdayId}, ${dateFormattedId}, ${timeWib} WIB (${currentYear}).`;

  const pKey = String(job.personality || 'friendly').toLowerCase();
  const pMap = {
    casual: 'Gaya: CASUAL & AKRAB (aku-kamu luwes, santai).',
    friendly: 'Gaya: FRIENDLY & HANGAT (ramah, santun, mengalir).',
    witty: 'Gaya: WITTY & CERDAS.',
    cute: 'Gaya: CUTE & CERIA ✨.',
    formal: 'Gaya: FORMAL & PROFESIONAL.',
    toxic: 'Gaya: TOXIC EXTREME.',
    mentor: 'Gaya: MENTOR BIJAKSANA.'
  };
  const pNote = pMap[pKey] || pMap.friendly;
  const priorTurns = extractPriorTurnMessages(opts.preparedMessages, 8);

  const recentContextNote = (!priorTurns.length && opts.recentConversationSummary)
    ? `\n--- KONTEKS OBROLAN SEBELUMNYA ---\n${opts.recentConversationSummary}\n`
    : '';

  if (opts.noRelevantSources || (!browserContextBlock && (!Array.isArray(sources) || sources.length === 0))) {
    const canDeepSearch = Boolean(opts.canDeepSearchEscalate);
    const honestSysPrompt =
      `Kamu adalah DeeperNova AI, dikembangkan oleh Tim DeeperNova AI Indonesia (dilarang menyebut NVIDIA/Nemotron/vendor lain sebagai pembuatmu). ${pNote} ${realtimeStamp}\n` +
      `Search cepat nihil. Dilarang mengarang.\n` +
      (canDeepSearch
        ? `Jika butuh riset dalam, keluarkan HANYA \`[SUBAGENT_ORCHESTRATE: Deep Searching: ${String(job.userPrompt || '').replace(/[\r\n\]]+/g, ' ').slice(0, 140)}]\` lalu berhenti. Jika konseptual pasti, jawab langsung.`
        : `Jawab dari fakta pasti yang nyambung riwayat, atau akui jujur bila belum tersedia.`);
    return [
      { role: 'system', content: honestSysPrompt },
      ...priorTurns,
      { role: 'user', content: `Pertanyaan Pengguna: "${job.userPrompt}"${recentContextNote}` }
    ];
  }

  const sysPrompt =
    `Kamu adalah DeeperNova AI, dikembangkan oleh Tim DeeperNova AI Indonesia (dilarang menyebut NVIDIA/Nemotron/vendor lain sebagai pembuatmu). ${pNote} ${realtimeStamp}\n` +
    `SINTESIS: 1) Jawab langsung & nyambung riwayat. ` +
    `2) FILTER KETAT RELEVANSI: Cek kecocokan tiap sumber dengan konteks/entitas user. Jika hasil searching tidak akurat/melenceng/beda topik -> ABAIKAN 100% & JANGAN disitasi! Hanya pakai sumber yang benar-benar cocok pakai [1],[2] (tanpa URL mentah/mengarang). ` +
    `3) Jika semua sumber melenceng atau kurang lengkap -> abaikan hasil melenceng itu; jika konseptual pasti jawab langsung dari pengetahuan akurat, jika butuh fakta terbaru keluarkan HANYA \`[SUBAGENT_ORCHESTRATE: Deep Searching untuk ...]\` lalu berhenti. 4) Format rapi (\`###\`, **tebal**).`;

  let userMsg;
  if (browserContextBlock) {
    userMsg = `Pertanyaan Pengguna: "${job.userPrompt}"${recentContextNote}\n\n${browserContextBlock}\n\n`;
  } else {
    const searchContext = sources.slice(0, 6).map((s, idx) => {
      const snippet = compressPageExtractForQuery(s.snippet || '', job.searchQuery || '', job.userPrompt || '', 420);
      return `[Sumber #${idx + 1} | Domain: ${s.domain || 'web'} | ${s.sourceEngine || 'Web'}${s.date ? ' | ' + s.date : ''}]\nJudul: ${s.title}\nKutipan:\n${snippet}`;
    }).join('\n\n---\n\n');

    userMsg = `Pertanyaan Pengguna: "${job.userPrompt}"${recentContextNote}\n\n--- DATA HASIL PENCARIAN WEB RELEVAN ---\n${searchContext}\n\n`;
    if (verifiedImages.length > 0) {
      userMsg += `--- DAFTAR ID FOTO TERVERIFIKASI ---\n` +
        verifiedImages.slice(0, 4).map((img, i) => `- foto:${i + 1} -> "${String(img.title || '').replace(/[\[\]]/g, '').trim()}"`).join('\n') +
        `\n- Jika relevan, tampilkan foto memakai ID pendek \`![Keterangan singkat](foto:1)\`. DILARANG menulis URL gambar!\n\n`;
    } else {
      userMsg += `- Tidak ada foto terverifikasi. DILARANG menyisipkan tag gambar (![...](...)).\n\n`;
    }
  }

  if (/\b(?:bandingkan|perbedaan|bagusan\s+mana|pilih\s+mana|vs\.?|versus|compare)\b/i.test(job.userPrompt || '')) {
    userMsg += `Buat perbandingan mendalam, objektif, kelebihan/kekurangan dalam tabel atau poin, serta kesimpulan akhir.\n`;
  }

  return [
    { role: 'system', content: sysPrompt },
    ...priorTurns,
    { role: 'user', content: userMsg }
  ];
}

async function consumeSseResponse(upstreamResp, signal, onToken) {
  return new Promise((resolve, reject) => {
    if (!upstreamResp || !upstreamResp.body) {
      return reject(new Error('Upstream response body unavailable'));
    }

    const body = upstreamResp.body;
    let sseBuffer = '';
    let settled = false;

    const finish = (err = null) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve();
    };

    const onAbort = () => {
      try {
        if (typeof body.destroy === 'function') body.destroy();
      } catch { }
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      finish(abortErr);
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    body.on('data', (chunk) => {
      if (settled) return;
      sseBuffer += chunk.toString('utf8');
      let nlIdx;
      while ((nlIdx = sseBuffer.indexOf('\n')) !== -1) {
        const line = sseBuffer.slice(0, nlIdx).trim();
        sseBuffer = sseBuffer.slice(nlIdx + 1);
        if (!line.startsWith('data: ')) continue;
        const payload = line.slice(6).trim();
        if (payload === '[DONE]') {
          finish();
          return;
        }
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed?.choices?.[0]?.delta;
          const reasoningDelta = delta?.reasoning_content || delta?.reasoning || '';
          const contentDelta = delta?.content || parsed?.choices?.[0]?.text || '';
          if (reasoningDelta || contentDelta) {
            onToken({ reasoningDelta, contentDelta });
          }
        } catch {
          // ignore partial JSON frames split across chunks
        }
      }
    });

    body.on('end', () => finish());
    body.on('error', (err) => finish(err));
  });
}

async function streamLlmToJob(job, messages, options = {}, externalSignal) {
  const { dispatchFreeLlmRequest, apiProxyService } = deps;
  const localController = new AbortController();
  const forwardAbort = () => localController.abort();
  if (externalSignal) {
    if (externalSignal.aborted) localController.abort();
    else externalSignal.addEventListener('abort', forwardAbort, { once: true });
  }

  let dispatchRes;
  try {
    dispatchRes = await dispatchFreeLlmRequest({
      requestedModel: options.model || job.model || 'qwen2.5-vl-72b',
      messages,
      temperature: options.temperature ?? 0.5,
      max_tokens: options.maxTokens ?? 4096,
      presence_penalty: 0.15,
      frequency_penalty: 0.25,
      stream: true,
      hasImages: Boolean(options.hasImages),
      enableReasoning: Boolean(options.enableReasoning),
      signal: localController.signal
    });
  } catch (err) {
    if (externalSignal) externalSignal.removeEventListener('abort', forwardAbort);
    throw err;
  }

  if (!dispatchRes?.response || !dispatchRes.response.ok) {
    if (externalSignal) externalSignal.removeEventListener('abort', forwardAbort);
    const fallbackText = apiProxyService.generateStandbyCompletion(
      messages,
      options.model || job.model,
      dispatchRes?.lastError
    );
    return {
      rawText: fallbackText,
      reasoningText: '',
      usedStandbyFallback: true
    };
  }

  let rawText = '';
  let reasoningText = '';
  let thinkBuffer = '';
  let insideThinkTag = false;
  let searchTagFound = null;
  let browserTagFound = null;
  let subAgentTagFound = null;
  let memoryTagFound = null;
  let sessionSearchTagFound = null;
  let helpTagFound = null;
  let skillTagFound = null;
  let committedToVisibleAnswer = false;
  const isLocalFlashModel = String(options.model || job.model || '').toLowerCase().includes('altern-flash');
  const silentGateLimit = isLocalFlashModel ? 0 : Number(options.silentPrefixGateChars || 0);
  let reasoningStartMs = null;

  // Strict leading-line & anti-placeholder flag extractor:
  // Prevents accidental flag triggers inside backticks/code blocks while allowing brief Turn 2+ openers for Sub-Agent!
  const extractLeadingFlag = (text, regex, allowBriefOpener = false) => {
    const m = text.match(regex);
    if (!m || !m[1]) return null;
    const prefix = text.slice(0, m.index).trim();
    const rawPrefixSlice = text.slice(0, m.index);
    const backtickCount = (rawPrefixSlice.match(/`/g) || []).length;
    // Never trigger when flag appears inside inline backticks (`...`) or fenced code blocks (```...```)
    if (backtickCount % 2 === 1 || /```/.test(rawPrefixSlice)) {
      return null;
    }
    if (allowBriefOpener) {
      if (prefix.length > 650 || prefix.split(/\s+/).filter(Boolean).length > 100) {
        return null;
      }
    } else if (prefix.length > 28 || prefix.includes('`') || /[.!?]\s+\S/.test(prefix) || prefix.split(/\s+/).filter(Boolean).length > 4) {
      return null;
    }
    const arg = String(m[1]).trim().replace(/^["']|["']$/g, '').trim();
    if (!arg || arg.length < 2) return null;
    // Reject literal template placeholders like "...", "<deskripsi>", "topik", "kata kunci", "nama_skill"
    if (/^(?:\.{2,}|…+|<[^>]+>|deskripsi(?:\s+tugas(?:\s+lengkap)?)?|topik(?:\s+nyata)?|kata\s+kunci|nama_skill|isi\s+dengan\b.+)$/i.test(arg)) {
      return null;
    }
    return { full: m[0], arg };
  };

  const emitReasoning = (chunk) => {
    if (!chunk) return;
    if (!reasoningStartMs) reasoningStartMs = Date.now();
    const prevLen = reasoningText.length;
    reasoningText += chunk;
    if (options.enableReasoning) {
      job.reasoningText = reasoningText;
      if (job.status !== 'streaming' && job.status !== 'searching') {
        job.status = 'thinking';
      }
      broadcastJobEvent(job, 'reasoning_delta', {
        delta: chunk,
        offset: prevLen,
        reasoningLen: reasoningText.length
      });
      flushJobToDb(job, false);
    }
  };

  const emitContent = (chunk) => {
    if (!chunk) return;
    if (reasoningStartMs && !job.reasoningDuration && options.enableReasoning) {
      job.reasoningDuration = Math.max(0.1, (Date.now() - reasoningStartMs) / 1000).toFixed(1);
    }
    rawText += chunk;

    const allowFlagScan = Boolean(options.detectSearchFlag || options.detectSubAgentOnly);
    if (allowFlagScan) {
      const isGrok46Model = String(job.model || '').toLowerCase().includes('grok-4.6');
      if (!isGrok46Model) {
        const sm = extractLeadingFlag(rawText, /\[(?:SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SUBAGENT_REQUEST|SUB_AGENT|AGENT_EXECUTE|CRAWL_URL|SCRAPE_URL|SANDBOX_EXEC|PLAN_MODE|CODE_REVIEW):\s*([\s\S]+?)\]/i, true) ||
          extractLeadingFlag(rawText, /<subagent(?:_orchestrate)?>\s*([\s\S]+?)\s*<\/subagent(?:_orchestrate)?>/i, true);
        if (sm) {
          const isPlanFlag = /^\[PLAN_MODE:/i.test(sm.full);
          const isRevFlag = /^\[CODE_REVIEW:/i.test(sm.full);
          const cleanArg = sm.arg;
          subAgentTagFound = isPlanFlag
            ? `Plan Mode (Read-Only): ${cleanArg}`
            : (isRevFlag ? `Jalankan automated code review (<review_changes />) untuk: ${cleanArg}` : cleanArg);
          localController.abort();
          return;
        }
      }
      if (options.detectSearchFlag) {
        const skm = extractLeadingFlag(rawText, /\[(?:READ_SKILL|SKILL_READ|OPEN_SKILL|USE_SKILL):\s*([\s\S]+?)\]/i, true) ||
          extractLeadingFlag(rawText, /<read_skill>\s*([\s\S]+?)\s*<\/read_skill>/i, true);
        if (skm) {
          skillTagFound = skm.arg;
          localController.abort();
          return;
        }
        const hm = extractLeadingFlag(rawText, /\[(?:READ_HELP|HELP_GUIDE|HELP_CENTER|OPEN_HELP):\s*([\s\S]+?)\]/i, true) ||
          extractLeadingFlag(rawText, /<(?:read_help|help_guide)>\s*([\s\S]+?)\s*<\/(?:read_help|help_guide)>/i, true);
        if (hm) {
          helpTagFound = hm.arg;
          localController.abort();
          return;
        }
        const ssm = extractLeadingFlag(rawText, /\[(?:SEARCH_SESSION|SESSION_SEARCH):\s*([\s\S]+?)\]/i, true) ||
          extractLeadingFlag(rawText, /<search_session>\s*([\s\S]+?)\s*<\/search_session>/i, true);
        if (ssm) {
          sessionSearchTagFound = ssm.arg;
          localController.abort();
          return;
        }
        const mm = extractLeadingFlag(rawText, /\[(?:SEARCH_MEMORY|RECALL_MEMORY|MEMORY_SEARCH):\s*([\s\S]+?)\]/i, true) ||
          extractLeadingFlag(rawText, /<search_memory>\s*([\s\S]+?)\s*<\/search_memory>/i, true);
        if (mm) {
          memoryTagFound = mm.arg;
          localController.abort();
          return;
        }
        const bm = extractLeadingFlag(rawText, /\[(?:BROWSER_AGENT|OPEN_BROWSER|BROWSE_URL|FETCH_URL|WEB_FETCH|READ_URL):\s*(.+?)\]/i, true) ||
          extractLeadingFlag(rawText, /<(?:fetch_url|browse_web)>\s*([\s\S]+?)\s*<\/(?:fetch_url|browse_web)>/i, true);
        if (bm) {
          browserTagFound = bm.arg;
          localController.abort();
          return;
        }
        const m = extractLeadingFlag(rawText, /\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH_WEB|GOOGLE_SEARCH|WEB_SEARCH|SEARCH):\s*(.+?)\]/i, true) ||
          extractLeadingFlag(rawText, /<(?:search(?:_request)?|web_search)>\s*([\s\S]+?)\s*<\/(?:search(?:_request)?|web_search)>/i, true);
        if (m) {
          searchTagFound = m.arg;
          localController.abort();
          return;
        }
      }
      // Hold back rendering if leading characters OR active trailing line starts a partial flag tag
      const trimmedLead = rawText.trimStart();
      const tailLine = trimmedLead.split(/\r?\n/).pop()?.trimStart() || trimmedLead;
      const partialFlagRe = /^\[(?:S|SE|SEA|SEAR|SEARC|SEARCH|GO|GOO|GOOG|GOOGL|GOOGLE|SK|SKI|SKIL|SKILL|SU|SUB|SUBA|SUBAG|SUBAGE|SUBAGEN|SUBAGENT|SUB_|SA|SAN|SAND|SANDB|SANDBO|SANDBOX|SC|SCR|SCRA|SCRAP|SCRAPE|A|AC|ACT|ACTI|ACTIV|ACTIVA|ACTIVAT|ACTIVATE|AG|AGE|AGEN|AGENT|E|EX|EXE|EXEC|EXECU|EXECUT|EXECUTE|W|WE|WEB|B|BR|BRO|BROW|BROWS|BROWSE|BROWSER|O|OP|OPE|OPEN|F|FE|FET|FETC|FETCH|C|CR|CRA|CRAW|CRAWL|H|HE|HEL|HELP|R|RE|REA|READ|REC|RECA|RECAL|RECALL|M|ME|MEM|MEMO|MEMOR|MEMORY|P|PL|PLA|PLAN|CO|COD|CODE|U|US|USE)(?:_[A-Z]*)?(?::[^\]]*)?$/i;
      const partialXmlRe = /^<(?:subagent|web_search|search_memory|search_session|search_request|search|read_help|help_guide|read_skill|fetch_url|browse_web)(?:_orchestrate)?[^>]*$/i;
      if (partialFlagRe.test(trimmedLead) || partialXmlRe.test(trimmedLead) || (rawText.length <= 650 && (partialFlagRe.test(tailLine) || partialXmlRe.test(tailLine)))) {
        return;
      }

      // SILENT PREFIX GATE (Post-Search Conclusion Anti-Vanish Protection):
      // Buffer the first N chars silently before showing a single word to the user so if the LLM decides
      // to emit [SUBAGENT_ORCHESTRATE] or gives up ("tidak ditemukan" / "kurang lengkap"), ZERO text flashes & disappears!
      if (silentGateLimit > 0 && !committedToVisibleAnswer) {
        if (
          options.detectSubAgentOnly &&
          (isSearchGiveUpResponse(rawText) || isFalseCapabilityRefusal(rawText, job) || isFakeSearchOrActionNarration(rawText))
        ) {
          subAgentTagFound = `Deep Searching lanjutan untuk menjawab tuntas: ${String(job.userPrompt || '').slice(0, 220)}`;
          localController.abort();
          return;
        }
        if (trimmedLead.length < silentGateLimit) {
          return;
        }
      }
    }

    committedToVisibleAnswer = true;

    // UNIVERSAL ANTI-REPETITION CIRCUIT BREAKER (protects ALL models & stops endless GPU/token loops!)
    if (rawText.length >= 48) {
      let loopDetected = false;
      let cutLen = rawText.length;
      const maxL = Math.min(160, Math.floor(rawText.length / 3));
      for (let l = 12; l <= maxL; l++) {
        const a = rawText.slice(rawText.length - l);
        const b = rawText.slice(rawText.length - 2 * l, rawText.length - l);
        const c = rawText.slice(rawText.length - 3 * l, rawText.length - 2 * l);
        if (a === b && b === c) {
          loopDetected = true;
          cutLen = rawText.length - 2 * l;
          break;
        }
      }
      if (!loopDetected) {
        const tailWords = rawText.trim().split(/\s+/).slice(-6);
        if (tailWords.length === 6 && tailWords[0].length >= 2 && tailWords.every((w) => w.toLowerCase() === tailWords[0].toLowerCase())) {
          loopDetected = true;
          cutLen = Math.max(16, rawText.length - tailWords.join(' ').length);
        }
      }
      if (loopDetected) {
        rawText = rawText.slice(0, cutLen).trimEnd();
        const trimmedClean = cleanAssistantStreamingText(rawText, options.model || job.model);
        job.text = trimmedClean;
        broadcastJobEvent(job, 'content_delta', { text: trimmedClean });
        flushJobToDb(job, true);
        localController.abort();
        return;
      }
    }

    job.status = 'streaming';
    const prevText = job.text || '';
    const nextText = cleanAssistantStreamingText(rawText, options.model || job.model);
    job.text = nextText;
    if (nextText.startsWith(prevText)) {
      const effectiveDelta = nextText.slice(prevText.length);
      if (effectiveDelta) {
        broadcastJobEvent(job, 'content_delta', {
          delta: effectiveDelta,
          offset: prevText.length,
          textLen: nextText.length
        });
      }
    } else {
      broadcastJobEvent(job, 'content_delta', { text: nextText });
    }
    flushJobToDb(job, false);
  };

  const processThinkAwareText = (incoming) => {
    if (!incoming) return;
    thinkBuffer += incoming;
    while (thinkBuffer.length > 0) {
      if (!insideThinkTag) {
        const openMatch = thinkBuffer.match(/<(?:think|reasoning|thought)>/i);
        if (openMatch) {
          const before = thinkBuffer.slice(0, openMatch.index);
          emitContent(before);
          thinkBuffer = thinkBuffer.slice(openMatch.index + openMatch[0].length);
          insideThinkTag = true;
        } else {
          // Keep tiny suffix if it might start `<think`
          const tailKeep = thinkBuffer.lastIndexOf('<');
          if (tailKeep !== -1 && thinkBuffer.length - tailKeep < 16) {
            emitContent(thinkBuffer.slice(0, tailKeep));
            thinkBuffer = thinkBuffer.slice(tailKeep);
            break;
          }
          emitContent(thinkBuffer);
          thinkBuffer = '';
        }
      } else {
        const closeMatch = thinkBuffer.match(/<\/(?:think|reasoning|thought)>/i);
        if (closeMatch) {
          const inside = thinkBuffer.slice(0, closeMatch.index);
          emitReasoning(inside);
          thinkBuffer = thinkBuffer.slice(closeMatch.index + closeMatch[0].length);
          insideThinkTag = false;
        } else {
          const tailKeep = thinkBuffer.lastIndexOf('<');
          if (tailKeep !== -1 && thinkBuffer.length - tailKeep < 16) {
            emitReasoning(thinkBuffer.slice(0, tailKeep));
            thinkBuffer = thinkBuffer.slice(tailKeep);
            break;
          }
          emitReasoning(thinkBuffer);
          thinkBuffer = '';
        }
      }
    }
  };

  try {
    await consumeSseResponse(dispatchRes.response, localController.signal, ({ reasoningDelta, contentDelta }) => {
      if (reasoningDelta) emitReasoning(reasoningDelta);
      if (contentDelta) processThinkAwareText(contentDelta);
    });
  } catch (streamErr) {
    // Expected when an AI flag triggered localController.abort()
    if (!searchTagFound && !browserTagFound && !subAgentTagFound && !memoryTagFound && !sessionSearchTagFound && !helpTagFound && !skillTagFound) {
      if (externalSignal) externalSignal.removeEventListener('abort', forwardAbort);
      if (streamErr?.name === 'AbortError' && externalSignal?.aborted) {
        throw streamErr;
      }
      console.warn('[ChatJob] Stream read interruption:', streamErr?.message);
    }
  }

  if (externalSignal) externalSignal.removeEventListener('abort', forwardAbort);

  // Flush remaining buffer (including short answers held inside silentPrefixGate that passed cleanly!)
  const hasAnyFlag = Boolean(searchTagFound || browserTagFound || subAgentTagFound || memoryTagFound || sessionSearchTagFound || helpTagFound || skillTagFound);
  if (thinkBuffer && !hasAnyFlag) {
    if (insideThinkTag) emitReasoning(thinkBuffer);
    else emitContent(thinkBuffer);
    thinkBuffer = '';
  }
  if (silentGateLimit > 0 && !committedToVisibleAnswer && !hasAnyFlag && rawText.trim()) {
    const cleanShort = cleanAssistantStreamingText(rawText, options.model || job.model);
    if (cleanShort && !(options.detectSubAgentOnly && (isSearchGiveUpResponse(rawText) || isFalseCapabilityRefusal(rawText, job) || isFakeSearchOrActionNarration(rawText)))) {
      committedToVisibleAnswer = true;
      job.status = 'streaming';
      job.text = cleanShort;
      broadcastJobEvent(job, 'content_delta', { delta: cleanShort, offset: 0, textLen: cleanShort.length });
      flushJobToDb(job, false);
    }
  }

  if (reasoningStartMs && !job.reasoningDuration && options.enableReasoning) {
    job.reasoningDuration = Math.max(0.1, (Date.now() - reasoningStartMs) / 1000).toFixed(1);
  }

  return {
    rawText,
    reasoningText,
    searchTagFound,
    browserTagFound,
    subAgentTagFound,
    memoryTagFound,
    sessionSearchTagFound,
    helpTagFound,
    skillTagFound,
    committedToVisibleAnswer,
    usedStandbyFallback: false
  };
}

function shouldFallbackSearchForUncertainty(rawText = '', job) {
  if (!job.userPrompt || job.userPrompt.trim().length < 4 || job.hasImages) return false;
  if (/^(?:hai|halo|hallo|hi|hello|hey|pagi|siang|sore|malam|tes|test|ping|ok|oke|makasih|terima\s+kasih|thanks)[!?. ]*$/i.test(job.userPrompt.trim())) {
    return false;
  }
  return /(?:maaf[,\s]+(?:saya|aku)\s+(?:tidak|kurang|belum)\s+(?:tahu|mengetahui|yakin|memiliki\s+(?:informasi|data|akses))|(?:saya|aku)\s+(?:tidak|kurang|belum)\s+(?:yakin|tahu\s+pasti|bisa\s+memastikan|memiliki\s+(?:data|informasi|akses)\s+(?:terbaru|terkini|valid|real-?time|internet))|pengetahuan\s+(?:saya|aku)\s+(?:hanya\s+)?(?:sampai|terbatas)|keterbatasan\s+pengetahuan|tidak\s+(?:dapat|bisa)\s+(?:memverifikasi|mengakses\s+(?:informasi\s+terkini|internet|data\s+real-?time))|informasi\s+(?:terbaru|terkini)\s+belum\s+tersedia|data\s+real-?time\s+tidak\s+tersedia|cek\s+situs\s+resmi|periksa\s+sumber\s+resmi|i\s+(?:do\s+not|don't)\s+(?:know|have\s+access)|i(?:'m|\s+am)\s+not\s+(?:sure|certain)|beyond\s+my\s+knowledge(?:\s+cutoff)?|no\s+access\s+to\s+real-?time)/i.test(rawText);
}

function persistCompletionToChatTables(job) {
  if (job.isPrivate || !job.userId || !deps.db || !deps.sessionDb || !deps.messageDb) return;
  try {
    let sess = deps.sessionDb.findById(job.sessionId);
    if (!sess) {
      const cleanTitle = (job.userPrompt || 'Obrolan AI').slice(0, 45).trim() || 'Obrolan AI';
      deps.sessionDb.create(job.sessionId, job.userId, cleanTitle);
    }

    const userCreatedAtMs = Number(job.createdAt) || Date.now();
    if (job.userMessageId && job.userPrompt && !deps.messageDb.findById(job.userMessageId)) {
      deps.db.prepare(`
        INSERT OR REPLACE INTO chat_messages (id, sessionId, userId, role, content, personality, createdAt)
        VALUES (?, ?, ?, 'user', ?, ?, ?)
      `).run(
        String(job.userMessageId),
        String(job.sessionId),
        String(job.userId),
        job.userPrompt,
        job.personality || 'mentor',
        new Date(userCreatedAtMs).toISOString()
      );
    }

    const subAgentFileList = Array.isArray(job.subAgentData?.files)
      ? job.subAgentData.files.map(f => f.path || f.name).filter(Boolean).slice(0, 8).join(', ')
      : '';
    const subAgentFallbackContent = job.subAgentData?.finalAnswer
      ? `[Eksekusi Sub-Agent Selesai${subAgentFileList ? ` | Berkas aktif di sandbox: ${subAgentFileList}` : ''}]\n${job.subAgentData.finalAnswer}`
      : (subAgentFileList ? `[Eksekusi Sub-Agent Selesai | Berkas aktif di sandbox: ${subAgentFileList}]` : '');
    const persistedAssistantText = (job.text && job.text.trim()) ? job.text : subAgentFallbackContent;

    if (persistedAssistantText && persistedAssistantText.trim()) {
      const botCreatedAtMs = Math.max(Date.now(), userCreatedAtMs + 10);
      deps.db.prepare(`
        INSERT OR REPLACE INTO chat_messages (id, sessionId, userId, role, content, personality, searchQuery, searchSources, searchImages, createdAt)
        VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?)
      `).run(
        String(job.assistantMessageId),
        String(job.sessionId),
        String(job.userId),
        persistedAssistantText,
        job.personality || 'mentor',
        job.searchQuery || null,
        job.searchSources?.length > 0 ? JSON.stringify(job.searchSources) : null,
        job.searchImages?.length > 0 ? JSON.stringify(job.searchImages) : null,
        new Date(botCreatedAtMs).toISOString()
      );

      deps.db.prepare(`UPDATE chat_sessions SET updatedAt = CURRENT_TIMESTAMP WHERE id = ?`).run(String(job.sessionId));
    }

    if (typeof deps.broadcastUserSync === 'function') {
      deps.broadcastUserSync(job.userId, 'stream_done', {
        sessionId: job.sessionId,
        assistantMsgId: job.assistantMessageId,
        text: job.text,
        isGenerating: false,
        updatedAt: new Date().toISOString()
      }, job.deviceId);
    }
  } catch (err) {
    console.warn('[ChatJob] Failed persisting final chat messages:', err.message);
  }
}

const SANDBOX_STEP_BADGE_MAP_SERVER = {
  plan: 'PLAN',
  skill: 'SKILL',
  write_file: 'WRITE',
  read_file: 'READ',
  edit_file: 'EDIT',
  command: 'BASH',
  run_python: 'PYTHON',
  http: 'API',
  browse: 'WEB',
  deep_search: 'DEEP SEARCH',
  test_file: 'VERIFY',
  search: 'SEARCH',
  screenshot: 'CAPTURE',
  zip_project: 'ZIP',
  ask_user: 'TANYA',
  finish: 'DONE'
};

function formatBytesServer(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getSubAgentFileMetaServer(fileName = '') {
  const ext = String(fileName).split('.').pop().toLowerCase();
  const map = {
    py: { lang: 'python', badge: 'PY', icon: 'code', color: '#3776ab', bg: 'rgba(55,118,171,0.12)', mime: 'text/x-python' },
    js: { lang: 'javascript', badge: 'JS', icon: 'code', color: '#d97706', bg: 'rgba(217,119,6,0.12)', mime: 'application/javascript' },
    jsx: { lang: 'jsx', badge: 'JSX', icon: 'code', color: '#0284c7', bg: 'rgba(2,132,199,0.12)', mime: 'text/jsx' },
    ts: { lang: 'typescript', badge: 'TS', icon: 'code', color: '#2563eb', bg: 'rgba(37,99,235,0.12)', mime: 'application/typescript' },
    tsx: { lang: 'tsx', badge: 'TSX', icon: 'code', color: '#2563eb', bg: 'rgba(37,99,235,0.12)', mime: 'text/tsx' },
    html: { lang: 'html', badge: 'HTML', icon: 'globe', color: '#ea580c', bg: 'rgba(234,88,12,0.12)', mime: 'text/html' },
    css: { lang: 'css', badge: 'CSS', icon: 'code', color: '#7c3aed', bg: 'rgba(124,58,237,0.12)', mime: 'text/css' },
    json: { lang: 'json', badge: 'JSON', icon: 'code', color: '#059669', bg: 'rgba(5,150,105,0.12)', mime: 'application/json' },
    md: { lang: 'markdown', badge: 'MD', icon: 'doc', color: '#475569', bg: 'rgba(71,85,105,0.12)', mime: 'text/markdown' },
    docx: { lang: 'binary', badge: 'DOCX', icon: 'doc', color: '#2563eb', bg: 'rgba(37,99,235,0.12)', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    xlsx: { lang: 'binary', badge: 'XLSX', icon: 'sheet', color: '#16a34a', bg: 'rgba(22,163,74,0.12)', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    pptx: { lang: 'binary', badge: 'PPTX', icon: 'slide', color: '#ea580c', bg: 'rgba(234,88,12,0.12)', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    pdf: { lang: 'binary', badge: 'PDF', icon: 'doc', color: '#dc2626', bg: 'rgba(220,38,38,0.12)', mime: 'application/pdf' },
    zip: { lang: 'binary', badge: 'ZIP', icon: 'archive', color: '#7c3aed', bg: 'rgba(124,58,237,0.12)', mime: 'application/zip' },
    csv: { lang: 'csv', badge: 'CSV', icon: 'sheet', color: '#0d9488', bg: 'rgba(13,148,136,0.12)', mime: 'text/csv' }
  };
  return map[ext] || { lang: 'text', badge: (ext || 'FILE').toUpperCase().slice(0, 6), icon: 'file', color: '#64748b', bg: 'rgba(100,116,139,0.12)', mime: 'text/plain' };
}

function mapSandboxStepServer(step = {}, index = 0) {
  const rawType = String(step.type || 'command').toLowerCase();
  const badge = SANDBOX_STEP_BADGE_MAP_SERVER[rawType] || rawType.toUpperCase().slice(0, 12);
  let agent = 'Engineer Sub-Agent';
  if (['plan', 'skill', 'search'].includes(rawType)) agent = 'Planner Sub-Agent';
  else if (['test_file', 'finish', 'screenshot', 'zip_project'].includes(rawType)) agent = 'Verifier Sub-Agent';
  return {
    id: step.id || `sb_step_${index}`,
    agent,
    badge,
    title: step.title || 'Eksekusi Langkah Otonom',
    detail: step.detail || '',
    status: step.status === 'completed' || step.status === 'done' ? 'done' : step.status === 'failed' ? 'error' : 'running'
  };
}

function mapSandboxFileServer(f = {}, index = 0) {
  const cleanPath = String(f.path || f.name || `deliverable_${index + 1}.txt`).replace(/^[/\\]+/, '');
  const cleanName = String(f.name || cleanPath.split('/').pop() || cleanPath);
  const contentStr = typeof f.content === 'string' ? f.content : '';
  const sizeBytes = Number.isFinite(f.size) ? f.size : (Number.isFinite(f.sizeBytes) ? f.sizeBytes : Buffer.byteLength(contentStr, 'utf8'));
  const lineCount = contentStr ? contentStr.split('\n').length : 0;
  const meta = getSubAgentFileMetaServer(cleanName);
  return {
    id: f.id || `sb_file_${cleanPath}_${index}`,
    name: cleanName,
    path: cleanPath,
    description: f.description || `Berkas ${meta.badge} dari Workspace Sandbox`,
    content: contentStr || null,
    isServerFile: Boolean(f.isServerFile || f.downloadUrl || f.url),
    url: f.url || null,
    downloadUrl: f.downloadUrl || null,
    sizeBytes,
    sizeFormatted: formatBytesServer(sizeBytes),
    lineCount,
    language: meta.lang,
    badge: meta.badge,
    icon: meta.icon,
    color: meta.color,
    bg: meta.bg,
    mime: meta.mime,
    status: 'verified'
  };
}

function isSimpleAcknowledgementPrompt(prompt = '') {
  const clean = String(prompt || '').trim().toLowerCase();
  if (!clean || clean.length > 32) return false;
  return /^(?:makasi(?:h)?|terima\s*kasih|thank(?:\s*you|s)?|thx|tq|oke+|ok|sip+|mantap+|bagus+|keren+|siap+|baik+|noted|halo+|hai+|hi|hello|hey|p|tes|test|wkwk+|haha+)[!?. \u{1F300}-\u{1FAFF}]*$/iu.test(clean);
}

/**
 * Detect light / conversational capability questions ("kamu bisa agentic ga?", "kamu bisa bikin docx ga?",
 * "fiturmu apa aja?", "punya laptop sandbox ga?") so the Chat AI answers directly as a conversational assistant
 * and NEVER accidentally triggers Sub-Agent execution!
 */
function isCasualOrCapabilityQuestion(prompt = '') {
  const clean = String(prompt || '').trim().toLowerCase();
  if (!clean) return false;
  // If user is clearly issuing a concrete build/create/execute/search command with a specific deliverable/query, it's NOT casual!
  const hasConcreteExecutionVerb = /\b(tolong\s+(?:buat|bikin|buatin|bikinin|eksekusi|jalan|cari(?:in|kan)?|search|scrape|crawl|fetch|buka|cek|perbaiki|edit|ubah|hit|tembak)|(?:bisa|coba|mau)\s+(?:cari(?:in|kan)?|search(?:ing)?|google|browsing|cek\s+(?:harga|berita|info|kurs|cuaca|jadwal|fakta)|hit|tembak)\b|buat(?:kan|in)?\s+(?:aku|saya|file|dokumen|docx|word|pdf|xlsx|excel|pptx|ppt|web|aplikasi|kode|script|skrip|proposal|laporan|makalah)|bikin(?:kan|in)?\s+(?:aku|saya|file|dokumen|docx|word|pdf|xlsx|excel|pptx|ppt|web|aplikasi|kode|script|skrip|proposal|laporan|makalah)|dibikin\s+(?:file|docx|word|pdf|xlsx|pptx)|jadi(?:kan)?\s*(?:docx|word|pdf|xlsx|excel|pptx|file)|eksekusi(?:kan)?\s+(?:jadi|ke|sekarang)|aktifkan\s+(?:sub[\s-]?)?agent\s+untuk|jalankan\s+(?:sub[\s-]?)?agent)\b/i.test(clean);
  if (hasConcreteExecutionVerb) return false;

  if (clean.length <= 95) {
    // Pattern 1: explicit capability question about what the AI can do ("kamu bisa agentic ga?", "fiturmu apa aja?")
    const hasSubject = /^(?:(?:hai|halo|bro|eh|coy|min|ai)\s*[,.]?\s*)?(?:apakah\s+)?(?:kamu|anda|lu|elo|kau|ai(?:\s+ini)?|deepernova)\s*(?:bisa|mampu|sanggup|punya|ada|support|mendukung|mendukungkah|pake|pakai)\b/i.test(clean);
    const hasCapabilityAsk = /\b(ga|gak|ngga|nggak|tidak|nggak\s+sih|ga\s+sih|gak\s+sih|kah|apa\s+aja|apa\s+saja)\b/i.test(clean);
    if ((hasSubject && (hasCapabilityAsk || /\?\s*$/.test(clean))) ||
      (/\b(agentic|sub[\s-]?agent|sandbox|coding|bikin\s+file|buat\s+file|bikin\s+docx)\b/i.test(clean) && hasCapabilityAsk && !/\b(buatkan|bikinkan|eksekusi|jalankan|pake|pakai)\b/i.test(clean))) {
      return true;
    }
    // Pattern 2: "can you do agentic?" / "do you have agent mode?" / "what can you do?"
    if (/^(?:what\s+can\s+you\s+do|do\s+you\s+(?:have|support)\b)/i.test(clean)) {
      return true;
    }
  }
  return false;
}

function alignSubAgentTaskWithUserPrompt(userPrompt = '', aiTaskDesc = '') {
  const up = String(userPrompt || '').trim();
  const td = String(aiTaskDesc || '').trim();
  if (!up) return td;
  const upLower = up.toLowerCase();
  const tdLower = td.toLowerCase();
  const wantsXlsx = /\b(excel|xlsx|spreadsheet|laporan\s+keuangan|neraca|arus\s+kas|anggaran)\b/i.test(upLower);
  const wantsPptx = /\b(ppt|pptx|powerpoint|slide|presentasi|deck)\b/i.test(upLower);
  const wantsDocx = /\b(word|docx|jadidocx|proposal|makalah|surat|kontrak)\b/i.test(upLower);
  const wantsPdf = /\b(pdf|jadipdf)\b/i.test(upLower);
  // Prevent cross-turn bleed where AI accidentally repeats an earlier PPT task when user asked for Excel!
  if (wantsXlsx && !wantsPptx && /\b(pptx|powerpoint|slide|presentasi)\b/i.test(tdLower)) {
    return `${up} — Buat file Excel (.xlsx) profesional lengkap menggunakan kits/excel_kit.py dengan KPI cards, tabel rumus dinamis, grafik, dan formatting rapi.`;
  }
  if (wantsPptx && !wantsXlsx && /\b(xlsx|excel|spreadsheet)\b/i.test(tdLower)) {
    return `${up} — Buat file PowerPoint (.pptx) 16:9 modern lengkap menggunakan kits/pptx_designer.py dengan variasi layout slide, grafik, dan tabel.`;
  }
  if (wantsDocx && !wantsPptx && !wantsXlsx && /\b(pptx|powerpoint|xlsx|excel)\b/i.test(tdLower)) {
    return `${up} — Buat dokumen Word (.docx) profesional lengkap menggunakan kits/word_kit.py.`;
  }
  if (wantsPdf && !wantsPptx && !wantsXlsx && !wantsDocx && /\b(pptx|powerpoint|xlsx|excel)\b/i.test(tdLower)) {
    return `${up} — Buat dokumen PDF (.pdf) profesional lengkap menggunakan kits/pdf_kit.py.`;
  }
  return td || up;
}

function isStaleUnconfirmedAiClaim(rawText = '', job) {
  if (!rawText || !job?.userPrompt || job.userPrompt.trim().length < 5 || job.hasImages) return false;
  if (/^(?:hai|halo|hallo|hi|hello|hey|pagi|siang|sore|malam|tes|test|ping|ok|oke|makasih|terima\s+kasih|thanks)[!?. ]*$/i.test(job.userPrompt.trim())) {
    return false;
  }
  return /(?:(?:sampai|hingga)\s+(?:saat\s+ini|sekarang|kini)\s+(?:belum|tidak)\s+(?:ada\s+)?(?:konfirmasi|kepastian|pengumuman|kejelasan|informasi\s+resmi|rilis|dirilis)|belum\s+ada\s+(?:konfirmasi|pengumuman|kepastian|berita|info(?:rmasi)?)\s+resmi|belum\s+(?:resmi\s+)?(?:dikonfirmasi|diumumkan|dirilis|dipastikan)|masih\s+(?:berupa\s+|sebatas\s+)?(?:rumor|spekulasi|belum\s+pasti)|sejauh\s+(?:pengetahuan|informasi)\s+(?:saya|aku)|pengetahuan\s+(?:saya|aku)\s+(?:hanya\s+)?(?:sampai|terbatas)|keterbatasan\s+(?:pengetahuan|data)|tidak\s+(?:memiliki|punya)\s+(?:akses|informasi|data)\s+(?:terbaru|terkini|real-?time|internet)|no\s+official\s+confirmation|not\s+(?:yet\s+)?(?:confirmed|announced|released)|as\s+of\s+my\s+(?:last\s+)?knowledge|beyond\s+my\s+knowledge(?:\s+cutoff)?)/i.test(rawText);
}

function isDeferredExecutionPrompt(prompt = '') {
  const p = String(prompt || '').trim().toLowerCase();
  if (!p) return false;
  return /\b(belum\s+usah\s+dibuat|jangan\s+dibuat\s+dulu|jangan\s+dieksekusi\s+dulu|jangan\s+dijalankan\s+dulu|jawab\s+singkat\s+dulu|jelaskan\s+(?:saja\s+)?dulu)\b/i.test(p);
}

function wantsDeepSandboxWebTask(prompt = '') {
  const p = String(prompt || '').toLowerCase();
  if (!p || isDeferredExecutionPrompt(p)) return false;
  return /\b(crawl(?:ing|er)?|scrap(?:e|ing|er)?|ekstrak\s+(?:semua|seluruh|banyak|data|tabel|harga|produk|daftar|link)|curl\b|beautifulsoup|bs4\b|playwright|puppeteer|requests\b|pakai\s+(?:python|node|script|skrip|sandbox|laptop|terminal)|gunakan\s+(?:python|node|script|skrip|sandbox|terminal)|simpan\s+(?:ke|sebagai)\s+(?:csv|json|excel|xlsx|file|berkas)|unduh\s+data|download\s+data|multi[\s-]*halaman|semua\s+halaman)\b/i.test(p);
}

/**
 * Zero-Token API Hit / Endpoint Execution / Technical Sandbox Detector:
 * Ensures prompts like "hit API ini + dokumentasi" NEVER get hijacked into Google/Web Search
 * and instead route immediately to Persistent Laptop Sandbox (<http_request> / curl / Python / Node)!
 */
function detectApiHitOrSandboxIntent(userPrompt = '', preparedMessages = []) {
  const raw = String(userPrompt || '').trim();
  if (!raw || raw.length < 4) return null;
  if (isSimpleAcknowledgementPrompt(raw) || isCasualOrCapabilityQuestion(raw) || isDeferredExecutionPrompt(raw)) {
    return null;
  }

  const low = raw.toLowerCase();

  // Exclude clear cyber-abuse / attack requests against third-party systems
  if (/\b(ddos|flood|sql\s*injection|sqli|brute\s*force|ransomware|malware|exploit\s+target)\b/i.test(low)) {
    return null;
  }

  // Gather recent prior turn text in case API docs/URL were pasted in the previous turn ("coba hit api tadi!")
  const priorText = Array.isArray(preparedMessages)
    ? preparedMessages
      .filter((m) => m && m.role !== 'system')
      .slice(-5, -1)
      .map((m) => (typeof m.content === 'string' ? m.content : ''))
      .join('\n')
      .slice(-6000)
    : '';
  const combinedWithRecent = `${priorText}\n${raw}`;

  // 1. Direct API Hit / Endpoint Invocation commands
  const explicitApiAction =
    /\b(?:hit|tembak|panggil|tes|test|uji|call|invoke|consume|ping)\s+(?:ke\s+|langsung\s+)?(?:api|endpoint|webhook|route|url\s+api|rest\s*api|graphql)\b/i.test(low) ||
    /\b(?:coba|tolong|bisa|langsung|bantu)\s+(?:hit|tembak|panggil|tes|test|uji|request\s+ke|kirim\s+request\s+ke)\s+(?:api|endpoint|url|webhook|nya|itu|ini|tadi)\b/i.test(low) ||
    /\b(?:api|endpoint|webhook)(?:[\s-]*(?:nya|ini|itu|tadi|tersebut|di\s+atas))?\s+(?:tolong\s+|coba\s+|langsung\s+)?(?:di[\s-]?(?:hit|tembak|panggil|tes|test|uji|coba|eksekusi|jalan(?:kan)?)|hit|tembak|tes|test)\b/i.test(low) ||
    /\b(?:kirim(?:kan)?|lakukan|jalankan|eksekusi)\s+(?:http\s+|api\s+)?(?:request|post|get|put|patch|delete|curl)\b/i.test(low) ||
    /\b(?:post|put|patch|delete)\s+(?:data\s+|json\s+|payload\s+|body\s+|request\s+)?ke\s+(?:https?:\/\/|endpoint|api|url)\b/i.test(low);

  // 2. Pasted API documentation / curl / HTTP spec + action verb
  const hasApiSpecShape =
    /\bcurl\s+(?:-[A-Za-z]+\s+|['"]?https?:\/\/)/i.test(combinedWithRecent) ||
    /\b(?:GET|POST|PUT|PATCH|DELETE)\s+(?:https?:\/\/|\/v\d+\/|\/api\/)/i.test(combinedWithRecent) ||
    /\bAuthorization\s*:\s*(?:Bearer|Basic|Token|ApiKey)\b/i.test(combinedWithRecent) ||
    /\b(?:x-api-key|api[-_]?key)\s*[:=]\s*['"]?[A-Za-z0-9._-]{6,}/i.test(combinedWithRecent) ||
    /Content-Type\s*:\s*application\/json/i.test(combinedWithRecent) ||
    /\bhttps?:\/\/[^\s"'<>]+\/(?:api|v\d+|graphql|webhook)(?:\/|\b|\?)/i.test(combinedWithRecent);

  const hasExecutionCue = /\b(hit|tembak|panggil|tes|test|uji|coba(?:in)?|jalan(?:kan|in)?|eksekusi|kirim|request|fetch|ambil\s+(?:data|respon|response)|cek\s+(?:respon|response|hasil|status|output|endpoint|api))\b/i.test(low);

  if (explicitApiAction || (hasApiSpecShape && hasExecutionCue)) {
    const urls = extractUrlsFromText(combinedWithRecent);
    return {
      isApiExecution: true,
      taskDescription: `Eksekusi langsung HTTP/API request sesuai dokumentasi & instruksi pengguna${urls.length ? ` (Endpoint terdeteksi: ${urls.slice(0, 4).join(', ')})` : ''}: ${raw.slice(0, 260)}`
    };
  }

  if (wantsDeepSandboxWebTask(raw)) {
    const urls = extractUrlsFromText(combinedWithRecent);
    return {
      isApiExecution: false,
      taskDescription: `${raw}${urls.length ? ` (Target URL terdeteksi: ${urls.slice(0, 4).join(', ')})` : ''}`
    };
  }

  return null;
}

function isFalseCapabilityRefusal(rawText = '', job) {
  if (!rawText || !job?.userPrompt || job.userPrompt.trim().length < 4) return false;
  if (
    isSimpleAcknowledgementPrompt(job.userPrompt) ||
    isCasualOrCapabilityQuestion(job.userPrompt) ||
    isDeferredExecutionPrompt(job.userPrompt)
  ) {
    return false;
  }
  // Never override legitimate security/safety blocks on malicious prompts
  if (/\b(ddos|sql\s*injection|ransomware|malware|phishing|brute\s*force|eksploitasi\s+ilegal)\b/i.test(job.userPrompt)) {
    return false;
  }

  return /(?:(?:maaf[,!\s]+)?(?:saya|aku|kami|ai(?:\s+ini)?)\s+(?:tidak|tak|ga|gak|ngga|nggak|belum)\s+(?:bisa|dapat|mampu|sanggup|memungkinkan|diizinkan|punya\s+(?:akses|kemampuan|alat|fitur)|memiliki\s+(?:akses|kemampuan|alat|tools?|fitur))|tidak\s+(?:memiliki|punya|ada)\s+(?:alat|tools?|perangkat|fitur|akses|kemampuan|kapabilitas|tombol\s+["']?download)|tidak\s+(?:dapat|bisa|mampu|memungkinkan)\s+(?:bagi\s+(?:saya|aku)|secara\s+langsung|untuk\s+(?:melakukan|menjalankan|menghubungi|mengakses|memanggil|menembak|membuat|mengirim))|(?:hanya|sekadar|hanyalah)\s+(?:model\s+bahasa|ai\s+(?:berbasis\s+)?teks|asisten\s+(?:virtual|ai|teks))|sebagai\s+(?:model\s+bahasa|ai(?:\s+teks)?|asisten\s+(?:ai|virtual))[,\s]+(?:saya|aku)\s+(?:tidak|belum|ga|gak)|(?:di\s+luar|melampaui)\s+(?:kemampuan|kapabilitas|batas(?:an)?)\s+(?:saya|aku)|(?:silakan|kamu\s+bisa|anda\s+(?:bisa|dapat))\s+(?:mencoba(?:nya)?|menjalankan(?:nya)?|mengeksekusi(?:nya)?|menggunakan\s+(?:postman|insomnia|curl|terminal))\s+sendiri|(?:i\s+)?(?:do\s+not|don't|cannot|can't|am\s+unable\s+to)\s+(?:have\s+(?:the\s+)?(?:special\s+)?(?:tools?|ability|capability|access)|directly\s+(?:create|generate|send|export|fetch|crawl|scrape|browse|access|open|call|hit|make)|make\s+(?:http|api|external|network)\s+requests?|hit\s+(?:the\s+)?(?:api|endpoint)|create\s+(?:binary\s+)?(?:docx?|xlsx?|pptx?|pdf)\s+files?|fetch|crawl|scrape|browse|open\s+(?:urls?|links?|websites?|web\s*pages?)|access\s+(?:external\s+)?(?:urls?|websites?|the\s+internet|live\s+web|endpoints?|apis?)|execute\s+code|run\s+(?:code|scripts?|commands?))|as\s+an\s+ai(?:\s+language)?\s+model,?\s+i\s+(?:cannot|can't|do\s+not|don't|am\s+unable))/i.test(rawText);
}

/**
 * Zero-Token Multi-Turn Sub-Agent & Search Enforcement Guards:
 * Prevents LLM on Turn 2+ from faking "[EKSEKUTIF SUKSES]" / "[Eksekusi Sub-Agent Selesai]" /
 * "(simulasi search)" or claiming files/actions were executed without emitting a real flag.
 */
function detectMissedSearchIntent(rawText = '', job = {}) {
  const prompt = String(job?.userPrompt || '').trim();
  const ans = String(rawText || '').trim();
  if (!prompt || prompt.length < 4) return null;
  if (isSimpleAcknowledgementPrompt(prompt) || isCasualOrCapabilityQuestion(prompt) || isDeferredExecutionPrompt(prompt)) {
    return null;
  }

  if (isFakeSearchOrActionNarration(ans)) {
    return { reason: 'fake_search_narration', query: prompt };
  }

  const looksLikeSandboxTask =
    /\b(?:file|berkas|docx?|xlsx?|pptx?|pdf|zip|video|mp4|kode|script|skrip|website|aplikasi|sandbox|sub[\s-]?agent|terminal|npm|pip|install|hit\s+api|tembak\s+api)\b/i.test(prompt);

  const explicitSearchAsk =
    /\b(?:cari(?:in|kan)?(?:\s+lagi|\s+info|\s+berita|\s+data|\s+harga|\s+jadwal|\s+di\s+(?:google|internet|web))?|search(?:ing)?(?:\s+lagi|\s+ulang|\s+info|\s+web)?|googl(?:e|ing)|brows(?:e|ing)|carikan\s+sumber|cek\s+(?:di\s+(?:internet|web|google)|berita|harga|kurs|cuaca|skor|klasemen|jadwal|fakta|info\s+terbaru|update\s+terbaru)|apa\s+(?:kabar|berita|update)\s+terbaru)\b/i.test(prompt);

  if (explicitSearchAsk && !looksLikeSandboxTask) {
    return { reason: 'explicit_search_command', query: prompt };
  }

  // Proactive real-time / current-events / live-price search instinct even when user did NOT explicitly say "cari"
  const proactiveRealtimeQuery =
    /\b(?:hari\s+ini|terbaru|terkini|sekarang|saat\s+ini|bulan\s+ini|minggu\s+ini|tahun\s+202[5-9]|harga\s+(?:emas|antam|bitcoin|btc|eth|saham|bbm|bensin|tiket|hp|iphone|samsung|mobil|motor)|kurs\s+(?:dolar|dollar|usd|rupiah|idr|euro|yen)|cuaca\s+(?:di|hari|besok)|skor\s+(?:pertandingan|akhir|bola)|klasemen|jadwal\s+(?:pertandingan|bola|tayang|sholat|imsak)|berita\s+(?:tentang|terbaru|hari)|siapa\s+(?:presiden|menteri|gubernur|ceo|juara|pemenang)|kapan\s+(?:rilis|tayang|jadwal)|update\s+(?:terbaru|berita|versi))\b/i.test(prompt);

  if (proactiveRealtimeQuery && !looksLikeSandboxTask) {
    return { reason: 'proactive_realtime_search', query: prompt };
  }

  return null;
}

function detectUnfulfilledActionOrFakeExecution(rawText = '', job = {}, priorRoomActive = false) {
  const prompt = String(job?.userPrompt || '').trim();
  const ans = String(rawText || '').trim();
  if (!prompt || prompt.length < 4) return null;
  if (isSimpleAcknowledgementPrompt(prompt) || isCasualOrCapabilityQuestion(prompt) || isDeferredExecutionPrompt(prompt)) {
    return null;
  }

  const fakeExecutionClaim =
    /\[(?:EKSEKUTIF\s+SUKSES|Eksekusi\s+Sub-?Agent\s+Selesai[^\]]*|SANDBOX\s+SELESAI)\]/i.test(ans) ||
    /\((?:sedang\s+(?:menghapus|ngapus|membersihkan|memproses|mengerjakan|merender|menjalankan)|simulasi\s+(?:eksekusi|sandbox|agent))[^)]*\)/i.test(ans) ||
    /\b(?:berhasil|sukses|telah|sudah)\s+(?:di[\s-]?(?:render|buat|eksekusi|install|pasang|simpan|verifikasi|kompilasi)|ter[\s-]?(?:render|install|pasang|simpan|integrasi))\b[^.\n]{0,80}\b(?:sandbox|mp4|webm|docx|xlsx|pptx|pdf|zip|headless\s+chromium)\b/i.test(ans) ||
    /\b(?:sudah\s+tersimpan|tersimpan)\s+di\s+(?:dalam\s+)?(?:penyimpanan\s+persistent\s+)?sandbox\b/i.test(ans) ||
    /\boutput\s*:\s*`?[\w.-]+\.(?:mp4|webm|gif|docx|xlsx|pptx|pdf|zip|html)`?/i.test(ans) ||
    (/\b(?:file|berkas|excel|xlsx|spreadsheet|docx?|word|pptx?)\b/i.test(prompt) &&
      /\b(?:bisa|dapat|tinggal)\s+(?:langsung\s+)?di[\s-]?(?:copy[\s-]?paste|salin|tempel)\s+ke\s+(?:excel|word|powerpoint)\b/i.test(ans));

  if (fakeExecutionClaim) {
    return {
      reason: 'fake_execution_claim',
      taskDescription: prompt
    };
  }

  // ANTI-"GA BISA" SURRENDER GUARD:
  // If the LLM lazily says "maaf saya tidak bisa membuat file / tidak mendukung format / hanya model teks"
  // on an actionable request, IMMEDIATELY wipe the refusal draft and wake up the Autonomous Agent!
  const refusalSurrenderClaim =
    /\b(?:maaf|mohon\s+maaf|sorry|unfortunately)\b[^.\n]{0,80}\b(?:tidak\s+(?:bisa|dapat|mampu|mendukung)|ga\s*bisa|gak\s*bisa|belum\s+(?:bisa|mendukung)|cannot|can't|unable\s+to|don't\s+support)\b[^.\n]{0,90}\b(?:membuat|bikin|menghasilkan|generate|create|render|ekspor|export|konversi|convert|mengunduh|download|file|berkas|format|biner|binary|audio|video|3d|ebook|epub|stl|wav|mp3|mp4|sqlite|zip|pdf|docx|xlsx|pptx)\b/i.test(ans) ||
    /\b(?:sebagai\s+(?:model\s+)?(?:ai|bahasa)|as\s+an?\s+(?:ai|language\s+model))\b[^.\n]{0,80}\b(?:tidak\s+(?:bisa|dapat|memiliki\s+akses)|hanya\s+(?:bisa|dapat)\s+(?:menghasilkan|memberikan)\s+teks|cannot|unable)\b/i.test(ans);

  if (refusalSurrenderClaim && /\b(buat(?:kan|in|lah)?|bikin(?:kan|in|lah)?|generate|create|build|convert|konversi|export|render|file|berkas|\.[a-z][a-z0-9]{1,6})\b/i.test(prompt)) {
    return {
      reason: 'anti_refusal_auto_agent',
      taskDescription: prompt
    };
  }

  const genericExt = prompt.match(/(?:^|\s|\()\.([a-z][a-z0-9]{1,7})\b/i);
  const hasAnyFileExt = Boolean(genericExt && !/^(com|org|net|id|io|co|ai|gov|edu|app|dev|xyz|me|tv|info|biz|gg|ly|be)$/i.test(genericExt[1]));

  const concreteExecutionCommand =
    /\b(?:aktifkan|nyalak(?:an|n)|panggil|jalankan|pakai|pake|gunakan|gunakanlah|minta|suruh)\s+(?:mode\s+)?(?:sub[\s-]?)?agen(?:t)?\b|\b(?:jalankan|eksekusi|cek|buka|tes|test|coba)\s+(?:di|lewat|via|pakai|pake)\s+sandbox\b|\binstall\s+[a-z0-9@._/-]+\b/i.test(prompt) ||
    ((hasAnyFileExt || /\b(file|berkas|video|animasi|mp4|webm|gif|audio|musik|wav|mp3|midi|ebook|epub|stl|obj|glb|dxf|3d|cad|sqlite|database|parquet|ics|kalender|vcf|vcard|srt|vtt|subtitle|svg|ico|qr\s*code|qrcode|barcode|tex|latex|ipynb|geojson|xml|yaml|toml|tar|gz|docx?|jadidocx|xlsx?|jadixlsx|pptx?|jadipptx|pdf|jadipdf|zip|website|web\s*app|aplikasi|game|kalkulator|dashboard|skrip|script|proyek|project|remotion|ffmpeg)\b/i.test(prompt)) &&
      /\b(buat(?:kan|in|lah)?|bikin(?:kan|in|lah)?|dibikin|dibuat|render(?:kan)?|eksekusi(?:kan)?|bangun(?:kan)?|generate|create|build|konversi|convert|export|ubah|perbaiki|revisi)\b/i.test(prompt));

  // If this room ALREADY used Sub-Agent (or user asked explicitly to use agent/build/install/render) and the model answered in plain text / code blocks without calling Sub-Agent:
  if (concreteExecutionCommand && (priorRoomActive || /```(?:jsx?|tsx?|python|py|bash|sh|html)\b/i.test(ans) || ans.length > 20)) {
    return {
      reason: priorRoomActive ? 'turn2_prior_subagent_action' : 'unexecuted_action_command',
      taskDescription: prompt
    };
  }

  return null;
}

function hasPriorSubAgentInRoom(job, preparedMessages = []) {
  const activeFiles = typeof roomWorkspaceService.getRoomUserFiles === 'function'
    ? roomWorkspaceService.getRoomUserFiles(job.sessionId)
    : [];
  if (activeFiles.length > 0) {
    return {
      active: true,
      filePaths: activeFiles.map((f) => f.path || f.name).filter(Boolean).slice(0, 12)
    };
  }

  for (const m of preparedMessages) {
    if (m && m.role === 'assistant' && typeof m.content === 'string') {
      if (/\[Eksekusi Sub-Agent Selesai|\(Hasil Eksekusi Sandbox|Berkas (?:dibuat|aktif) di sandbox:/i.test(m.content)) {
        return { active: true, filePaths: [] };
      }
    }
  }

  for (const lj of liveJobs.values()) {
    if (lj && lj.id !== job.id && lj.sessionId === job.sessionId && lj.subAgentData) {
      const ljFiles = Array.isArray(lj.subAgentData.files)
        ? lj.subAgentData.files.map((f) => f.path || f.name).filter(Boolean).slice(0, 12)
        : [];
      return { active: true, filePaths: ljFiles };
    }
  }

  if (deps.db && job.sessionId && !job.isPrivate) {
    try {
      const row = deps.db.prepare(
        `SELECT id FROM chat_jobs WHERE sessionId = ? AND id != ? AND subAgentData IS NOT NULL AND subAgentData != '' LIMIT 1`
      ).get(String(job.sessionId), String(job.id));
      if (row) return { active: true, filePaths: [] };
    } catch (_) { }
  }

  return { active: false, filePaths: [] };
}

/**
 * Zero-Token Agent Revision & User-Code Fix Continuity Detector:
 * 1) If this room already ran Sub-Agent / has active workspace files AND user is dissatisfied or orders a fix/revision/edit,
 *    ALWAYS re-invoke Sub-Agent on the exact same persistent workspace!
 * 2) If user pastes/attaches real code and explicitly commands to fix/repair/debug it, invoke Sub-Agent to fix & verify it cleanly!
 */
function detectAgentRevisionOrCodeFixIntent(job, preparedMessages = []) {
  const raw = String(job?.userPrompt || '').trim();
  if (!raw || raw.length < 3) return null;
  if (isSimpleAcknowledgementPrompt(raw) || isCasualOrCapabilityQuestion(raw) || isDeferredExecutionPrompt(raw)) {
    return null;
  }

  const low = raw.toLowerCase();

  // Pure conceptual "why/explain" question without any fix/modify command should remain fast chat
  const hasRevisionCommand =
    /\b(perbaiki|benerin|betulin|revisi|rombak|ulangi|buat\s+ulang|bikin\s+ulang|ubah|ganti|edit|update|tambah(?:in|kan)?|hapus|rapikan|rapiin|bagusin|sempurnakan|sesuaikan|modifikasi|poles|debug|refactor|fix)\b/i.test(low) ||
    /\b(ga\s*cocok|gak\s*cocok|nggak\s*cocok|tidak\s*cocok|kurang\s+(?:cocok|bagus|rapi|pas|lengkap|sesuai|suka|enak)|masih\s+(?:error|salah|rusak|bug|gagal|kosong|kurang|berantakan|jelek|pecah|nabrak|kepotong)|belum\s+(?:jalan|bisa|sesuai|rapi|pas|berfungsi))\b/i.test(low);

  if (!hasRevisionCommand) return null;

  // Never hijack pure web-search prompts ("cari update berita terbaru") into Sub-Agent workspace revisions
  const looksLikePureWebSearch =
    /\b(?:cari(?:in|kan)?|search(?:ing)?|google|browsing|berita|harga|kurs|cuaca|skor|klasemen|jadwal)\b/i.test(low) &&
    !/\b(?:file|berkas|kode|script|skrip|sandbox|halaman|website|web|aplikasi|game|proyek|hasil\s+agent|tampilan|warna|tombol|bug|error)\b/i.test(low);
  if (looksLikePureWebSearch) return null;

  if (/^(?:kenapa|mengapa|apa\s+itu|apa\s+bedanya)\b/i.test(low) && !/\b(perbaiki|benerin|betulin|revisi|ubah|ganti|edit|rapikan|rapiin|fix|debug|rombak)\b/i.test(low)) {
    return null;
  }

  const priorRoomState = hasPriorSubAgentInRoom(job, preparedMessages);
  if (priorRoomState.active) {
    const filesHint = priorRoomState.filePaths.length > 0
      ? ` (Berkas aktif di workspace sandbox: ${priorRoomState.filePaths.join(', ')})`
      : '';
    return {
      isRevision: true,
      isUserCodeFix: false,
      filePaths: priorRoomState.filePaths,
      taskDescription: `Revisi & perbaiki langsung hasil/berkas proyek di workspace sandbox sesuai instruksi terbaru pengguna${filesHint}: ${raw.slice(0, 320)}`
    };
  }

  // Case 2: User supplies their own code / attached file and explicitly commands to fix/repair/debug it
  const hasFencedCode = /```[\s\S]{24,}```/.test(raw);
  const lineCount = raw.split(/\r?\n/).length;
  const hasRawCodeShape =
    lineCount >= 5 &&
    /(?:^|\n)\s*(?:import\s+[\w*{]|from\s+\S+\s+import\s+|function\s+\w+\s*\(|const\s+\w+\s*=|let\s+\w+\s*=|def\s+\w+\s*\(|class\s+\w+|<!DOCTYPE\s+html|<html\b|export\s+(?:default|function|const)|public\s+(?:static\s+)?class\b|#include\s*<)/m.test(raw);
  const hasAttachedFileBlock = /(?:\[FILE TERLAMPIR|=== ISI BERKAS|\[ATTACHED FILE)/i.test(raw);

  const hasExplicitCodeFixVerb = /\b(perbaiki|benerin|betulin|revisi|fix|debug|refactor|rapikan|rapiin)\b/i.test(low);
  if (hasExplicitCodeFixVerb && (hasFencedCode || hasRawCodeShape || hasAttachedFileBlock)) {
    return {
      isRevision: true,
      isUserCodeFix: true,
      filePaths: [],
      taskDescription: `Perbaiki, uji kebenaran sintaks/logika di sandbox, dan rapikan kode/berkas pengguna berikut: ${raw.slice(0, 320)}`
    };
  }

  return null;
}

async function executeJobInBackground(job, params) {
  const signal = job.abortController.signal;
  try {
    const promptUrls = extractUrlsFromText(job.userPrompt || '');
    const isSubAgentModelAllowed = !String(job.model || '').toLowerCase().includes('grok-4.6');
    const canRunSubAgent = isSubAgentModelAllowed && typeof deps.executeAutonomousAgentRun === 'function';
    const isCasualQuestion = isCasualOrCapabilityQuestion(job.userPrompt);
    const sharedAgentHistory = (params.preparedMessages || [])
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-12)
      .map(m => ({ role: m.role, content: m.content.slice(0, 4000) }));

    // 100% AI-DECIDED ROUTING (NEVER auto-activate Browser/Web Search just because .com/.id/URL appears in text!):
    // - AI decides in firstPass whether a .com/URL mention is casual discussion/code, [BROWSER_AGENT], [SEARCH_REQUEST], or [SUBAGENT_ORCHESTRATE].
    // - Zero-token post-firstPass guards enforce Agent revision continuity, redirect mistaken search flags on API-hit docs, and auto-escalate any "ga bisa" surrender!
    const revisionOrCodeFixIntent = (!isCasualQuestion && canRunSubAgent && !params.hasImages)
      ? detectAgentRevisionOrCodeFixIntent(job, params.preparedMessages)
      : null;

    let runSubAgentTask = null;
    let isApiExecutionTask = false;
    let isRevisionContinuityTask = Boolean(revisionOrCodeFixIntent?.isRevision);
    let revisionActiveFilePaths = revisionOrCodeFixIntent?.filePaths || [];
    let runMemoryQuery = null;
    let runSessionSearchQuery = null;
    let runSkillName = null;
    let runHelpTopic = null;
    let didCasualRecovery = false;
    let runBrowserQuery = (job.browserAgentMode === 'on' && params.searchQuery)
      ? sanitizeSearchQueryServer(params.searchQuery, job.userPrompt)
      : null;

    // ChatGPT-style zero-latency upfront search router: skip Stage-1 LLM call (~1.5-2.5s)
    // when the user prompt clearly asks for real-time / factual web search info.
    const rawUserPromptTrim = String(job.userPrompt || '').trim();
    const isUpfrontRealtimeSearch =
      !runBrowserQuery &&
      !params.searchQuery &&
      !params.hasImages &&
      params.enableWebSearch !== false &&
      rawUserPromptTrim.length >= 4 &&
      rawUserPromptTrim.length <= 220 &&
      !/\b(buatkan|buatin|bikin|tulis|kode|code|script|html|css|react|python|gambar|generate image|edit video|ingat|ingatkan|reminder)\b/i.test(rawUserPromptTrim) &&
      /\b(cari|carikan|search|searching|googling|berita|news|terbaru|terkini|latest|hari ini|today|sekarang|saat ini|semalam|kemarin|cuaca|weather|harga|price|saham|stock|kurs|dollar|usd|rupiah|crypto|btc|emas|jadwal|skor|score|hasil pertandingan|klasemen|pemenang|presiden|menteri|update terbaru)\b/i.test(rawUserPromptTrim);

    let runSearchWithQuery = (!runBrowserQuery && params.searchQuery)
      ? sanitizeSearchQueryServer(params.searchQuery, job.userPrompt)
      : (isUpfrontRealtimeSearch ? sanitizeSearchQueryServer(rawUserPromptTrim, rawUserPromptTrim) : null);
    let firstPass = null;

    if (!runSubAgentTask && !runSkillName && !runHelpTopic && !runBrowserQuery && !runSearchWithQuery) {
      job.status = 'thinking';
      job.phaseDetail = job.language === 'en' ? 'Analyzing your prompt...' : 'Memahami pertanyaanmu...';
      broadcastJobEvent(job, 'status', { status: 'thinking', phaseDetail: job.phaseDetail });
      flushJobToDb(job, false);

      const isAlternFlashJob = String(job.model || '').toLowerCase().includes('altern-flash');
      firstPass = await streamLlmToJob(
        job,
        params.preparedMessages,
        {
          model: job.model,
          enableReasoning: Boolean(params.enableReasoning),
          hasImages: Boolean(params.hasImages),
          temperature: params.temperature,
          maxTokens: params.max_tokens,
          detectSearchFlag: !params.hasImages && params.enableWebSearch !== false,
          detectSubAgentOnly: canRunSubAgent && !isAlternFlashJob
        },
        signal
      );

      if (signal.aborted || job.stopped) {
        throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
      }

      if (firstPass.skillTagFound) {
        runSkillName = firstPass.skillTagFound;
      } else if (firstPass.sessionSearchTagFound) {
        runSessionSearchQuery = firstPass.sessionSearchTagFound;
      } else if (firstPass.memoryTagFound) {
        runMemoryQuery = firstPass.memoryTagFound;
      } else if (
        isAlternFlashJob &&
        /(?:^\s*kata\s+kunci\s*:|tidak\s+(?:pernah\s+)?(?:ingat|tahu|menemukan|memiliki|punya|ada\s+di\s+riwayat)|belum\s+disebutkan|maaf.*(?:riwayat|informasi|konteks))/i.test(firstPass.rawText || '') &&
        (
          (Array.isArray(params.preparedMessages) && params.preparedMessages.filter((m) => m?.role === 'user').length > 5) ||
          /(tadi|sebelumnya|sesi\s+(?:lain|lalu|sebelumnya)|chat\s+(?:awal|pertama|lama)|ingat|inget|kemarin)/i.test(job.userPrompt || '')
        )
      ) {
        const kwMatch = String(firstPass.rawText || '').match(/kata\s+kunci\s*:\s*["']?([^"'\n]+)["']?/i);
        runMemoryQuery = (kwMatch && kwMatch[1]?.trim()) || job.userPrompt;
      } else if (
        firstPass.subAgentTagFound &&
        canRunSubAgent &&
        !isSimpleAcknowledgementPrompt(job.userPrompt) &&
        !isCasualQuestion
      ) {
        runSubAgentTask = alignSubAgentTaskWithUserPrompt(job.userPrompt, firstPass.subAgentTagFound);
        if (/\b(api|endpoint|http|curl|webhook|post|bearer)\b/i.test(`${job.userPrompt} ${runSubAgentTask}`)) {
          isApiExecutionTask = true;
        }
      } else if (firstPass.helpTagFound) {
        runHelpTopic = firstPass.helpTagFound;
      } else if (firstPass.browserTagFound && !params.hasImages && params.enableWebSearch !== false) {
        const tagUrls = extractUrlsFromText(firstPass.browserTagFound);
        const overrideSandbox = (!isCasualQuestion && canRunSubAgent)
          ? detectApiHitOrSandboxIntent(`${job.userPrompt} ${firstPass.browserTagFound}`, params.preparedMessages)
          : null;
        if (overrideSandbox) {
          runSubAgentTask = overrideSandbox.taskDescription;
          isApiExecutionTask = Boolean(overrideSandbox.isApiExecution);
        } else if (revisionOrCodeFixIntent && canRunSubAgent) {
          runSubAgentTask = revisionOrCodeFixIntent.taskDescription;
        } else {
          runBrowserQuery = sanitizeSearchQueryServer(firstPass.browserTagFound, job.userPrompt);
        }
      } else if (firstPass.searchTagFound && !params.hasImages && params.enableWebSearch !== false) {
        const overrideSandbox = (!isCasualQuestion && canRunSubAgent)
          ? detectApiHitOrSandboxIntent(job.userPrompt, params.preparedMessages)
          : null;
        if (overrideSandbox) {
          runSubAgentTask = overrideSandbox.taskDescription;
          isApiExecutionTask = Boolean(overrideSandbox.isApiExecution);
        } else if (revisionOrCodeFixIntent && canRunSubAgent) {
          runSubAgentTask = revisionOrCodeFixIntent.taskDescription;
        } else if (job.browserAgentMode === 'on') {
          runBrowserQuery = sanitizeSearchQueryServer(firstPass.searchTagFound, job.userPrompt);
        } else {
          runSearchWithQuery = sanitizeSearchQueryServer(firstPass.searchTagFound, job.userPrompt);
        }
      } else if (
        !firstPass.usedStandbyFallback &&
        !params.hasImages &&
        !isCasualQuestion &&
        canRunSubAgent &&
        revisionOrCodeFixIntent
      ) {
        // ZERO-TOKEN AGENT REVISION & USER-CODE FIX CONTINUITY GUARD:
        // If user asked to fix/revise prior Agent output or pasted code to fix, NEVER settle for a lazy plain-text reply —
        // wipe the unverified chat draft and execute the real fix inside the persistent Room Sandbox!
        job.text = '';
        job.reasoningText = '';
        broadcastJobEvent(job, 'content_delta', { text: '' });
        runSubAgentTask = revisionOrCodeFixIntent.taskDescription;
      } else if (
        !firstPass.usedStandbyFallback &&
        !params.hasImages &&
        !isCasualQuestion &&
        canRunSubAgent
      ) {
        const unfulfilledAction = detectUnfulfilledActionOrFakeExecution(
          firstPass.rawText,
          job,
          Boolean(hasPriorSubAgentInRoom(job, params.preparedMessages)?.active)
        );
        if (unfulfilledAction) {
          console.log(`[ChatJob] 🤖 Turn 2+ Sub-Agent Auto-Escalation (${unfulfilledAction.reason}) -> ${unfulfilledAction.taskDescription.slice(0, 100)}`);
          job.text = '';
          job.reasoningText = '';
          broadcastJobEvent(job, 'content_delta', { text: '' });
          runSubAgentTask = unfulfilledAction.taskDescription;
        }
      }

      if (
        !runSubAgentTask &&
        !runSearchWithQuery &&
        !runBrowserQuery &&
        !runSkillName &&
        !runHelpTopic &&
        !runMemoryQuery &&
        !runSessionSearchQuery &&
        firstPass &&
        !firstPass.usedStandbyFallback &&
        !params.hasImages &&
        !isCasualQuestion &&
        !isDeferredExecutionPrompt(job.userPrompt) &&
        params.enableWebSearch !== false
      ) {
        const missedSearch = detectMissedSearchIntent(firstPass.rawText, job);
        if (missedSearch) {
          console.log(`[ChatJob] 🔍 Turn 2+ Continuous Search Enforcement (${missedSearch.reason}) -> ${missedSearch.query.slice(0, 100)}`);
          job.text = '';
          job.reasoningText = '';
          broadcastJobEvent(job, 'content_delta', { text: '' });
          if (job.browserAgentMode === 'on') {
            runBrowserQuery = sanitizeSearchQueryServer(missedSearch.query, job.userPrompt);
          } else {
            runSearchWithQuery = sanitizeSearchQueryServer(missedSearch.query, job.userPrompt);
          }
        }
      }

      if (
        !runSubAgentTask &&
        !runSearchWithQuery &&
        !runBrowserQuery &&
        !runSkillName &&
        !runHelpTopic &&
        !runMemoryQuery &&
        !runSessionSearchQuery &&
        firstPass &&
        !firstPass.usedStandbyFallback &&
        !params.hasImages &&
        !isCasualQuestion &&
        isFalseCapabilityRefusal(firstPass.rawText, job)
      ) {
        // UNIVERSAL ANTI-"GABISA" SELF-HEALING GUARD:
        // Whenever the chat LLM tries to surrender or say "saya tidak bisa / keterbatasan AI",
        // NEVER show "ga bisa" to the user — immediately wipe and hand off to Autonomous Sub-Agent!
        job.text = '';
        job.reasoningText = '';
        broadcastJobEvent(job, 'content_delta', { text: '' });
        if (canRunSubAgent) {
          const detectedApi = detectApiHitOrSandboxIntent(job.userPrompt, params.preparedMessages);
          isApiExecutionTask = Boolean(detectedApi?.isApiExecution || /\b(api|endpoint|curl|webhook|request|post|get|header|bearer)\b/i.test(job.userPrompt || ''));
          runSubAgentTask = detectedApi?.taskDescription || `${job.userPrompt}${promptUrls.length ? ` (Target URL: ${promptUrls.join(', ')})` : ''}`;
        } else if (params.enableWebSearch !== false) {
          runSearchWithQuery = sanitizeSearchQueryServer(job.userPrompt, job.userPrompt);
        }
      } else if (
        !firstPass.usedStandbyFallback &&
        !params.hasImages &&
        !isCasualQuestion &&
        !isDeferredExecutionPrompt(job.userPrompt) &&
        (isStaleUnconfirmedAiClaim(firstPass.rawText, job) || isSearchGiveUpResponse(firstPass.rawText))
      ) {
        job.text = '';
        job.reasoningText = '';
        broadcastJobEvent(job, 'content_delta', { text: '' });
        if (params.enableWebSearch !== false) {
          runSearchWithQuery = sanitizeSearchQueryServer(job.userPrompt, job.userPrompt);
        } else if (canRunSubAgent) {
          runSubAgentTask = `${job.userPrompt}`;
        }
      } else if (firstPass.subAgentTagFound && isCasualQuestion) {
        didCasualRecovery = true;
        // The LLM accidentally emitted [SUBAGENT_ORCHESTRATE: ...] for a casual capability question!
        // Re-run cleanly in pure conversational mode with zero flags so the user gets a crisp, natural answer!
        job.text = '';
        job.reasoningText = '';
        job.reasoningDuration = null;
        const casualMsgs = (params.preparedMessages || []).map((m, idx) =>
          idx === 0 && m.role === 'system'
            ? { ...m, content: `${m.content}\n\n[INSTRUKSI MUTLAK]: Pengguna hanya bertanya santai tentang kemampuanmu (bukan menyuruh mengeksekusi proyek sekarang). Jawab secara ramah, ringkas, percaya diri, dan alami dalam teks biasa. DILARANG KERAS menulis flag [SUBAGENT_ORCHESTRATE] atau sintaks flag internal apa pun.` }
            : m
        );
        const casualPass = await streamLlmToJob(
          job,
          casualMsgs,
          {
            model: job.model,
            enableReasoning: false,
            hasImages: Boolean(params.hasImages),
            temperature: 0.45,
            maxTokens: 1024,
            detectSearchFlag: false
          },
          signal
        );
        if (signal.aborted || job.stopped) {
          throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
        }
        job.text = cleanAssistantFinalText(casualPass.rawText || job.text || '', job.model);
      }
    }

    if (runSkillName) {
      job.text = '';
      job.reasoningText = '';
      job.reasoningDuration = null;
      job.status = 'thinking';
      const normalizedSkill = String(runSkillName || '').trim().toLowerCase();
      const isCompanySkill = /(?:deepernova|founder|story|sejarah|perusahaan|organisasi|ferry)/i.test(normalizedSkill);
      const targetSkillKey = isCompanySkill ? 'deepernova-founder-story' : normalizedSkill;
      job.phaseDetail = isCompanySkill
        ? (job.language === 'en'
          ? 'Reading Skill Flag: DeeperNova & Ferry Fernando Official Story...'
          : 'Membaca Buku Skill: Sejarah DeeperNova & Ferry Fernando...')
        : (job.language === 'en'
          ? `Reading Skill Book "${runSkillName}"...`
          : `Membaca Buku Skill "${runSkillName}"...`);
      broadcastJobEvent(job, 'status', { status: 'thinking', phaseDetail: job.phaseDetail });
      flushJobToDb(job, true);

      let skillContentBlock = '';
      try {
        const skillRes = agentSkillService.readSkill(targetSkillKey);
        if (skillRes && !skillRes.error && skillRes.content) {
          skillContentBlock = `[BUKU SKILL RESMI: ${skillRes.file || targetSkillKey} — ${skillRes.title || targetSkillKey}]\n${skillRes.content}`;
        }
      } catch (_skillErr) { }
      if (!skillContentBlock && isCompanySkill) {
        const md = helpCenterGuideService.readFounderStorySkillMarkdown();
        if (md) {
          skillContentBlock = `[BUKU SKILL RESMI: deepernova-founder-story.md]\n${md}`;
        }
      }
      if (!skillContentBlock) {
        const fallbackHelp = helpCenterGuideService.searchHelpGuide(runSkillName, { maxResults: 3 });
        skillContentBlock = fallbackHelp.contextBlock;
      }

      const skillDirective = `${skillContentBlock}\n\nINSTRUKSI MUTLAK: Buku Skill resmi di atas SUDAH SELESAI DIBACA. Sekarang LANGSUNG jawab pertanyaan pengguna secara lengkap, akurat, hangat, dan terstruktur berdasarkan Buku Skill Resmi di atas tanpa mengubah atau mengurangi fakta. DILARANG KERAS menulis [READ_SKILL], [READ_HELP], atau [SEARCH_REQUEST] lagi!`;
      const basePrepared = params.preparedMessages || [];
      const skillMessages = basePrepared.length > 0 && basePrepared[0].role === 'system'
        ? [
          { ...basePrepared[0], content: `${basePrepared[0].content}\n\n${skillDirective}` },
          ...basePrepared.slice(1)
        ]
        : [{ role: 'system', content: skillDirective }, ...basePrepared];

      const skillPass = await streamLlmToJob(
        job,
        skillMessages,
        {
          model: job.model,
          enableReasoning: false,
          hasImages: Boolean(params.hasImages),
          temperature: 0.35,
          maxTokens: 3072,
          detectSearchFlag: false
        },
        signal
      );

      if (signal.aborted || job.stopped) {
        throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
      }

      job.text = cleanAssistantFinalText(skillPass.rawText || job.text || '', job.model);
    }

    if (runHelpTopic) {
      job.text = '';
      job.reasoningText = '';
      job.reasoningDuration = null;
      job.status = 'thinking';
      job.phaseDetail = job.language === 'en'
        ? `Reading DeeperNova Help Guide for "${runHelpTopic}"...`
        : `Membaca Buku Panduan Help Us untuk "${runHelpTopic}"...`;
      broadcastJobEvent(job, 'status', { status: 'thinking', phaseDetail: job.phaseDetail });
      flushJobToDb(job, true);

      const helpRes = helpCenterGuideService.searchHelpGuide(runHelpTopic, { maxResults: 3 });
      const helpDirective = `${helpRes.contextBlock}\n\nINSTRUKSI MUTLAK: Buku Panduan Help Us di atas SUDAH SELESAI DIBACA. Sekarang LANGSUNG jawab pertanyaan pengguna secara lengkap, akurat, hangat, dan terstruktur berdasarkan Buku Panduan Resmi DeeperNova AI di atas. DILARANG KERAS menulis [READ_HELP], [READ_SKILL], atau [SEARCH_REQUEST] lagi!`;
      const basePrepared = params.preparedMessages || [];
      const helpMessages = basePrepared.length > 0 && basePrepared[0].role === 'system'
        ? [
          { ...basePrepared[0], content: `${basePrepared[0].content}\n\n${helpDirective}` },
          ...basePrepared.slice(1)
        ]
        : [{ role: 'system', content: helpDirective }, ...basePrepared];

      const helpPass = await streamLlmToJob(
        job,
        helpMessages,
        {
          model: job.model,
          enableReasoning: false,
          hasImages: Boolean(params.hasImages),
          temperature: 0.35,
          maxTokens: 3072,
          detectSearchFlag: false
        },
        signal
      );

      if (signal.aborted || job.stopped) {
        throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
      }

      job.text = cleanAssistantFinalText(helpPass.rawText || job.text || '', job.model);
    }

    if (runSessionSearchQuery) {
      job.text = '';
      job.reasoningText = '';
      job.reasoningDuration = null;
      job.status = 'thinking';
      job.phaseDetail = job.language === 'en'
        ? `Searching earlier messages in this room for "${runSessionSearchQuery}"...`
        : `Membaca riwayat chat sesi ini untuk "${runSessionSearchQuery}"...`;
      broadcastJobEvent(job, 'status', { status: 'thinking', phaseDetail: job.phaseDetail });
      flushJobToDb(job, true);

      const sessionRes = sessionContextIndexService.searchCurrentSessionHistory({
        sessionId: job.sessionId,
        messages: params.preparedMessages,
        query: runSessionSearchQuery
      });

      const sessionMessages = [
        ...(params.preparedMessages || []),
        {
          role: 'system',
          content: `${sessionRes.contextBlock}\n\nINSTRUKSI: Jawab pertanyaan pengguna dengan akurat berdasarkan riwayat penuh sesi saat ini di atas (sebut nomor Chat # jika relevan). DILARANG memicu [SEARCH_SESSION] lagi.`
        }
      ];

      const sessPass = await streamLlmToJob(
        job,
        sessionMessages,
        {
          model: job.model,
          enableReasoning: false,
          hasImages: Boolean(params.hasImages),
          temperature: 0.4,
          maxTokens: 4096,
          detectSubAgentOnly: isSubAgentModelAllowed && typeof deps.executeAutonomousAgentRun === 'function'
        },
        signal
      );

      if (signal.aborted || job.stopped) {
        throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
      }

      if (sessPass.subAgentTagFound && isSubAgentModelAllowed && typeof deps.executeAutonomousAgentRun === 'function') {
        runSubAgentTask = sessPass.subAgentTagFound;
      } else {
        job.text = cleanAssistantFinalText(sessPass.rawText || job.text || '');
      }
    }

    if (runMemoryQuery) {
      job.text = '';
      job.reasoningText = '';
      job.reasoningDuration = null;
      job.status = 'thinking';
      job.phaseDetail = job.language === 'en'
        ? `Searching cross-session memory for "${runMemoryQuery}"...`
        : `Menelusuri memori obrolan lintas sesi untuk "${runMemoryQuery}"...`;
      broadcastJobEvent(job, 'status', { status: 'thinking', phaseDetail: job.phaseDetail });
      flushJobToDb(job, true);

      let memRes = searchCrossSessionMemory(job, runMemoryQuery, params.preparedMessages || []);
      if (memRes.totalMatches === 0 && job.userPrompt && job.userPrompt !== runMemoryQuery) {
        memRes = searchCrossSessionMemory(job, job.userPrompt, params.preparedMessages || []);
      }

      const memoryBlock = memRes.totalMatches > 0
        ? [
          memRes.globalFacts.length > 0 ? `=== FAKTA MEMORI PENGGUNA ===\n${memRes.globalFacts.join('\n')}` : '',
          memRes.memories.length > 0
            ? `=== CUPLIKAN PERCAKAPAN LINTAS SESI TERKAIT ===\n` +
            memRes.memories.map((m, i) => `[Memori #${i + 1} | ${m.source}${m.createdAt ? ` | ${String(m.createdAt).slice(0, 10)}` : ''}]\n${m.content}`).join('\n\n')
            : ''
        ].filter(Boolean).join('\n\n')
        : 'Tidak ditemukan catatan percakapan atau memori lama yang cocok untuk topik ini. Jawablah dengan jujur bahwa kamu belum menemukan riwayat tersebut di memori tanpa mengarang.';

      const memoryMessages = [
        ...(params.preparedMessages || []),
        {
          role: 'system',
          content: `[HASIL PENCARIAN MEMORI LINTAS SESI (${memRes.totalMatches} temuan)]:\n${memoryBlock}\n\nINSTRUKSI: Gunakan catatan memori di atas untuk menjawab pertanyaan pengguna secara alami, hangat, dan akurat. DILARANG mengarang memori palsu jika tidak ada di catatan. DILARANG memicu [SEARCH_MEMORY] lagi.`
        }
      ];

      const memPass = await streamLlmToJob(
        job,
        memoryMessages,
        {
          model: job.model,
          enableReasoning: false,
          hasImages: false,
          temperature: 0.45,
          maxTokens: 4096,
          detectSubAgentOnly: isSubAgentModelAllowed && typeof deps.executeAutonomousAgentRun === 'function'
        },
        signal
      );

      if (signal.aborted || job.stopped) {
        throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
      }

      if (memPass.subAgentTagFound && isSubAgentModelAllowed && typeof deps.executeAutonomousAgentRun === 'function') {
        runSubAgentTask = memPass.subAgentTagFound;
      } else {
        job.text = cleanAssistantFinalText(memPass.rawText || job.text || '');
      }
    }

    if (runSubAgentTask) {
      const subAgentStartMs = Date.now();
      // PERSISTENT PER-ROOM LAPTOP SANDBOX: exact same folder across every turn in this room!
      const sandboxSessionId = roomWorkspaceService.getRoomSandboxId(job.sessionId);
      job.text = '';
      job.reasoningText = '';
      job.reasoningDuration = null;
      job.status = 'streaming';
      job.phaseDetail = job.language === 'en'
        ? 'Autonomous Sub-Agent executing task in server sandbox...'
        : 'Sub-Agent Otonom mengeksekusi tugas di sandbox server...';

      let thoughtSteps = [{
        id: 'sb_init',
        agent: 'Planner Sub-Agent',
        badge: 'INIT',
        title: job.language === 'en' ? 'Activating Autonomous Sandbox' : 'Mengaktifkan Sandbox Otonom',
        detail: runSubAgentTask.slice(0, 180),
        status: 'running'
      }];
      let currentFiles = [];
      let cotText = '';
      let finalAnswer = '';
      let activeSkill = null;
      let screenshotUrl = null;
      let previewUrl = null;
      let planItems = [];
      let diffLedger = [];
      let checkpoints = [];
      let reviewReport = null;
      let engineProfile = null;
      let clarification = null;
      let lastSubAgentEmit = 0;

      const buildSubAgentSnapshot = (statusOverride = 'running', stageOverride = null) => {
        const elapsedSec = ((Date.now() - subAgentStartMs) / 1000).toFixed(1);
        const stage = stageOverride || (currentFiles.length > 0 ? 2 : 1);
        return {
          status: statusOverride,
          taskDescription: runSubAgentTask,
          sandboxSessionId,
          currentStage: stage,
          elapsedSec,
          planText: '',
          planItems,
          diffLedger,
          checkpoints,
          reviewReport,
          engineProfile,
          clarification,
          plannedFiles: currentFiles.map(f => f.path || f.name),
          activeSkill,
          cotText: cotText.slice(-8000),
          thoughtSteps: thoughtSteps.slice(-40),
          files: currentFiles,
          activeWritingFile: null,
          zipDownloadUrl: currentFiles.length > 0 ? `/api/agent/download-zip?sessionId=${encodeURIComponent(sandboxSessionId)}` : null,
          screenshotUrl,
          previewUrl,
          finalAnswer
        };
      };

      const pushSubAgentState = (force = false, statusOverride = 'running', stageOverride = null) => {
        job.subAgentData = buildSubAgentSnapshot(statusOverride, stageOverride);
        const now = Date.now();
        if (force || now - lastSubAgentEmit >= 200) {
          lastSubAgentEmit = now;
          broadcastJobEvent(job, 'status', {
            status: 'streaming',
            phaseDetail: job.phaseDetail,
            subAgentData: job.subAgentData
          });
          flushJobToDb(job, force);
        }
      };

      pushSubAgentState(true, 'running', 1);

      const agentHistory = sharedAgentHistory;

      let sandboxFailedMsg = null;
      const apiExecutionDirective = isApiExecutionTask
        ? `\n\n[API_EXECUTION_DIRECTIVE]:\nPengguna meminta eksekusi/pengujian endpoint API secara NYATA (BUKAN pencarian Google!).\n1. Ekstrak URL endpoint, HTTP method (GET/POST/PUT/PATCH/DELETE), headers (Authorization/Bearer/x-api-key/Content-Type), dan body/query dari pesan pengguna maupun riwayat percakapan.\n2. Panggil endpoint secara langsung memakai <http_request method="..." url="..." headers='{"Content-Type":"application/json"}' body='...' /> atau jalankan skrip Python/Node/curl (<run_command>curl -i -sS ...</run_command>) di sandbox.\n3. Laporkan HTTP status code, respons asli (JSON/teks), serta analisis hasilnya secara jelas dan rapi. Jangan membuat file dummy kecuali diminta menyimpan ke file.`
        : '';
      const revisionContinuityDirective = isRevisionContinuityTask
        ? `\n\n[REVISION_CONTINUITY_DIRECTIVE]:\nPengguna meminta PERBAIKAN / REVISI nyata${revisionActiveFilePaths.length > 0 ? ` pada berkas aktif di workspace ini (${revisionActiveFilePaths.join(', ')})` : ' atas kode/hasil sebelumnya'}.\n1. Periksa isi berkas yang sudah ada dengan <read_file> / <list_files /> (atau tulis kode pengguna ke berkas di sandbox jika belum ada).\n2. Terapkan seluruh perbaikan yang diminta secara tuntas menggunakan <edit_file> atau <write_file>.\n3. Uji & verifikasi hasilnya (<run_command> / <check_file>) agar bebas bug, lalu kirimkan kembali berkas/hasil yang sudah diperbaiki.`
        : '';

      await deps.executeAutonomousAgentRun({
        sessionId: sandboxSessionId,
        chatSessionId: job.sessionId,
        prompt: `${job.userPrompt || runSubAgentTask}\n\n[AI_ORCHESTRATOR_INTENT]: ${runSubAgentTask}${apiExecutionDirective}${revisionContinuityDirective}`,
        model: job.model || 'nemotron-3.5-lightning',
        history: agentHistory,
        effort: 'auto',
        language: job.language || 'id',
        userId: job.userId || job.deviceId || 'chatbot_guest',
        deferDeltaUntilDone: true,
        onEvent: (eventType, data = {}) => {
          if (signal.aborted || job.stopped) return;
          if (eventType === 'step') {
            if (thoughtSteps.length === 1 && thoughtSteps[0].id === 'sb_init') {
              thoughtSteps[0] = { ...thoughtSteps[0], status: 'done' };
            }
            const mapped = mapSandboxStepServer(data, thoughtSteps.length);
            thoughtSteps.push(mapped);
            if (mapped.title) job.phaseDetail = mapped.title;
            pushSubAgentState(true, 'running');
          } else if (eventType === 'step_update') {
            if (thoughtSteps.length > 0) {
              const lastIdx = thoughtSteps.length - 1;
              thoughtSteps[lastIdx] = {
                ...thoughtSteps[lastIdx],
                status: data.status === 'completed' || data.status === 'done' ? 'done' : data.status === 'failed' ? 'error' : thoughtSteps[lastIdx].status,
                detail: data.detail || thoughtSteps[lastIdx].detail
              };
            }
            if (data.screenshotUrl) screenshotUrl = data.screenshotUrl;
            if (data.previewUrl) previewUrl = data.previewUrl;
            pushSubAgentState(true, 'running');
          } else if (eventType === 'engine_profile') {
            engineProfile = data;
            pushSubAgentState(false, 'running');
          } else if (eventType === 'plan_update') {
            if (Array.isArray(data.planItems)) planItems = data.planItems;
            pushSubAgentState(true, 'running');
          } else if (eventType === 'diff_update') {
            if (Array.isArray(data.diffLedger)) diffLedger = data.diffLedger;
            pushSubAgentState(false, 'running');
          } else if (eventType === 'checkpoints_update') {
            if (Array.isArray(data.checkpoints)) checkpoints = data.checkpoints;
            pushSubAgentState(false, 'running');
          } else if (eventType === 'review_report') {
            if (data.review) reviewReport = data.review;
            pushSubAgentState(true, 'running');
          } else if (eventType === 'ask_user') {
            clarification = {
              question: data.question || '',
              options: Array.isArray(data.options) ? data.options : [],
              context: data.context || ''
            };
            job.phaseDetail = job.language === 'en' ? 'Waiting for your quick clarification...' : 'Menunggu klarifikasi singkat Anda...';
            pushSubAgentState(true, 'awaiting_clarification', 2);
          } else if (eventType === 'skill_active') {
            activeSkill = data.skill || data.name || data.title || null;
            pushSubAgentState(true, 'running');
          } else if (eventType === 'reasoning') {
            const chunk = String(data.text || data.content || '');
            if (chunk) {
              cotText += chunk;
              pushSubAgentState(false, 'running');
            }
          } else if (eventType === 'delta') {
            const chunk = String(data.content || data.text || '');
            if (chunk) {
              finalAnswer += chunk;
              pushSubAgentState(false, 'running', 3);
            }
          } else if (eventType === 'files_update') {
            const rawFiles = Array.isArray(data.files) ? data.files : [];
            const enriched = typeof deps.buildEnrichedSandboxFiles === 'function'
              ? deps.buildEnrichedSandboxFiles(sandboxSessionId, rawFiles)
              : rawFiles;
            currentFiles = enriched.map((f, idx) => mapSandboxFileServer(f, idx));
            pushSubAgentState(true, 'running', 2);
          } else if (eventType === 'done') {
            const rawFiles = Array.isArray(data.files) ? data.files : [];
            if (rawFiles.length > 0) {
              const enriched = typeof deps.buildEnrichedSandboxFiles === 'function'
                ? deps.buildEnrichedSandboxFiles(sandboxSessionId, rawFiles)
                : rawFiles;
              currentFiles = enriched.map((f, idx) => mapSandboxFileServer(f, idx));
            } else {
              currentFiles = [];
            }
            if (typeof data.content === 'string' && data.content.trim()) {
              finalAnswer = sanitizeSubAgentTextServer(data.content);
            } else {
              finalAnswer = sanitizeSubAgentTextServer(finalAnswer);
            }
            if (Array.isArray(data.planItems)) planItems = data.planItems;
            if (Array.isArray(data.diffLedger)) diffLedger = data.diffLedger;
            if (Array.isArray(data.checkpoints)) checkpoints = data.checkpoints;
            if (data.reviewReport) reviewReport = data.reviewReport;
            if (data.engineProfile) engineProfile = data.engineProfile;
            if (data.clarification) clarification = data.clarification;
            if (data.screenshotUrl) screenshotUrl = data.screenshotUrl;
            if (data.previewUrl) previewUrl = data.previewUrl;
            thoughtSteps = thoughtSteps.map(s => (s.status === 'running' ? { ...s, status: 'done' } : s));
            const doneStatus = (data.awaitingClarification || clarification) ? 'awaiting_clarification' : 'completed';
            pushSubAgentState(true, doneStatus, doneStatus === 'awaiting_clarification' ? 2 : 3);
          } else if (eventType === 'error') {
            sandboxFailedMsg = data.error || 'Sub-Agent mengalami kendala saat mengeksekusi tugas.';
            thoughtSteps = thoughtSteps.map(s => (s.status === 'running' ? { ...s, status: 'error' } : s));
            pushSubAgentState(true, 'error', 3);
          }
        },
        onCloseRegister: (cb) => {
          if (signal.aborted) {
            try { cb(); } catch { }
          } else {
            signal.addEventListener('abort', () => { try { cb(); } catch { } }, { once: true });
          }
        },
        finishStream: () => { }
      });

      if (signal.aborted || job.stopped) {
        throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
      }

      if (sandboxFailedMsg && !finalAnswer && currentFiles.length === 0 && !clarification) {
        job.subAgentData = buildSubAgentSnapshot('error', 3);
        job.text = sandboxFailedMsg;
      } else if (clarification) {
        thoughtSteps = thoughtSteps.map(s => (s.status === 'running' ? { ...s, status: 'done' } : s));
        finalAnswer = '';
        job.subAgentData = buildSubAgentSnapshot('awaiting_clarification', 2);
        job.text = '';
      } else {
        if (!finalAnswer) {
          finalAnswer = currentFiles.length > 0
            ? (job.language === 'en'
              ? `Task completed! Generated ${currentFiles.length} verified file(s) in the sandbox.`
              : `Tugas selesai! Berhasil membuat ${currentFiles.length} berkas terverifikasi di sandbox.`)
            : (job.language === 'en' ? 'Autonomous task execution completed.' : 'Eksekusi tugas otonom telah selesai.');
        }
        thoughtSteps = thoughtSteps.map(s => (s.status === 'running' ? { ...s, status: 'done' } : s));
        job.subAgentData = buildSubAgentSnapshot('completed', 3);
        job.text = '';
      }
    } else if (runBrowserQuery) {
      job.text = '';
      job.reasoningText = '';
      job.reasoningDuration = null;
      job.status = 'searching';
      job.searchQuery = runBrowserQuery;
      job.phaseDetail = job.language === 'en' ? 'Browser Agent opening & reading pages...' : 'Peramban Agent sedang membaca halaman web...';
      broadcastJobEvent(job, 'status', { status: 'searching', phaseDetail: job.phaseDetail, searchQuery: runBrowserQuery });
      flushJobToDb(job, true);

      const chosenBrowserUrls = Array.from(new Set([
        ...extractUrlsFromText(runBrowserQuery || ''),
        ...promptUrls
      ]));
      const browserRes = await runBrowserAgent({
        query: runBrowserQuery,
        userPrompt: job.userPrompt,
        targetUrls: chosenBrowserUrls,
        language: job.language || 'id',
        webSearchService: deps.webSearchService,
        maxPages: 3,
        signal,
        onStep: (step) => {
          if (step?.title) job.phaseDetail = step.title;
          if (Array.isArray(step?.browserPages)) job.browserPages = step.browserPages;
          job.searchSteps = [
            ...(Array.isArray(job.searchSteps) ? job.searchSteps.slice(-4) : []),
            {
              query: step?.query || runBrowserQuery,
              label: step?.title || 'Peramban Agent membaca halaman...',
              isSearching: step?.phase !== 'browsing_done',
              sources: [],
              images: []
            }
          ];
          broadcastJobEvent(job, 'status', {
            status: 'searching',
            phaseDetail: job.phaseDetail,
            searchQuery: job.searchQuery,
            searchSteps: job.searchSteps,
            browserPages: job.browserPages
          });
        }
      });

      if (signal.aborted || job.stopped) {
        throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
      }

      const bSources = Array.isArray(browserRes?.sources) ? browserRes.sources : [];
      const bImages = Array.isArray(browserRes?.images) ? browserRes.images : [];
      const bPages = Array.isArray(browserRes?.browserPages) ? browserRes.browserPages : [];

      job.searchSources = bSources;
      job.searchImages = bImages;
      job.browserPages = bPages;
      job.searchSteps = [{
        query: runBrowserQuery,
        label: job.language === 'id' ? `Peramban Agent membaca ${bPages.length} halaman` : `Browser Agent read ${bPages.length} pages`,
        isSearching: false,
        sources: bSources,
        images: bImages
      }];

      broadcastJobEvent(job, 'search', {
        searchQuery: job.searchQuery,
        searchSources: bSources,
        searchImages: bImages,
        searchSteps: job.searchSteps,
        browserPages: bPages
      });

      job.status = 'thinking';
      job.phaseDetail = job.language === 'id' ? 'Menyusun ringkasan akurat...' : 'Synthesizing accurate summary...';
      broadcastJobEvent(job, 'status', { status: 'thinking', phaseDetail: job.phaseDetail, browserPages: bPages });
      flushJobToDb(job, true);

      const browserConclusionMessages = buildSearchConclusionMessages(job, bSources, bImages, browserRes?.llmContextBlock || null, {
        preparedMessages: params.preparedMessages,
        recentConversationSummary: buildRecentConversationSummary(params.preparedMessages)
      });

      let escalateBrowserToSandboxTask = null;
      if ((browserRes?.allExplicitFailed || (bPages.length === 0 && bSources.length === 0)) && canRunSubAgent && !isCasualQuestion) {
        // Fast Reader & Headless Chromium couldn't extract the target URL directly -> seamlessly escalate to Personal Laptop Sandbox!
        const failedUrls = Array.isArray(browserRes?.explicitUrls) && browserRes.explicitUrls.length > 0
          ? browserRes.explicitUrls.join(', ')
          : (promptUrls.join(', ') || runBrowserQuery);
        escalateBrowserToSandboxTask = `${job.userPrompt} — Peramban cepat belum berhasil mengekstrak isi langsung dari ${failedUrls}. Gunakan Laptop Sandbox (<http_request>, Python requests/urllib/BeautifulSoup, curl -sL, atau <deep_search>) untuk mengeksekusi & menganalisis secara tuntas.`;
      }

      let conclusionPass = null;
      if (!escalateBrowserToSandboxTask) {
        conclusionPass = await streamLlmToJob(
          job,
          browserConclusionMessages,
          {
            model: job.model,
            enableReasoning: false,
            hasImages: false,
            temperature: 0.4,
            maxTokens: 4096,
            detectSearchFlag: params.enableWebSearch !== false,
            detectSubAgentOnly: canRunSubAgent,
            silentPrefixGateChars: canRunSubAgent ? 260 : 0
          },
          signal
        );

        if (signal.aborted || job.stopped) {
          throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
        }

        // Only escalate to Agent if we have NOT already committed a visible answer to the user's screen!
        if (!conclusionPass.committedToVisibleAnswer) {
          if (conclusionPass.subAgentTagFound && canRunSubAgent) {
            escalateBrowserToSandboxTask = conclusionPass.subAgentTagFound;
          } else if ((conclusionPass.searchTagFound || conclusionPass.browserTagFound) && canRunSubAgent) {
            const chainedTarget = conclusionPass.searchTagFound || conclusionPass.browserTagFound;
            escalateBrowserToSandboxTask = `Deep Searching lanjutan untuk "${chainedTarget}" (Permintaan user: ${job.userPrompt})`;
          } else if (
            canRunSubAgent &&
            !isCasualQuestion &&
            (isFalseCapabilityRefusal(conclusionPass.rawText, job) ||
              isSearchGiveUpResponse(conclusionPass.rawText || job.text) ||
              isFakeSearchOrActionNarration(conclusionPass.rawText || job.text))
          ) {
            escalateBrowserToSandboxTask = `${job.userPrompt} (Target URL/Topik: ${promptUrls.join(', ') || runBrowserQuery})`;
          }
        }
      }

      if (escalateBrowserToSandboxTask && canRunSubAgent) {
        const sandboxSessionId = roomWorkspaceService.getRoomSandboxId(job.sessionId);
        const escStartMs = Date.now();
        let escSteps = [{
          id: 'sb_br_esc_init',
          agent: 'Planner Sub-Agent',
          badge: 'AGENT',
          title: job.language === 'en' ? 'Executing Directly via Autonomous Sandbox' : 'Melanjutkan Eksekusi via Sub-Agent Sandbox Otonom',
          detail: escalateBrowserToSandboxTask.slice(0, 180),
          status: 'running'
        }];
        let escFiles = [];
        let escFinal = '';
        job.text = '';
        job.status = 'streaming';
        job.subAgentData = {
          status: 'running',
          taskDescription: escalateBrowserToSandboxTask,
          sandboxSessionId,
          currentStage: 1,
          elapsedSec: '0.1',
          thoughtSteps: escSteps,
          files: [],
          finalAnswer: ''
        };
        broadcastJobEvent(job, 'status', { status: 'streaming', phaseDetail: escSteps[0].title, subAgentData: job.subAgentData });
        await deps.executeAutonomousAgentRun({
          sessionId: sandboxSessionId,
          chatSessionId: job.sessionId,
          prompt: `${job.userPrompt || escalateBrowserToSandboxTask}\n\n[AI_ORCHESTRATOR_INTENT]: ${escalateBrowserToSandboxTask}\n\n[PRELIMINARY_WEB_RESEARCH]:\n${String(browserRes?.llmContextBlock || '(Belum ditemukan hasil relevan pada pembaca cepat.)').slice(0, 3200)}`,
          model: job.model || 'nemotron-3.5-lightning',
          history: sharedAgentHistory,
          effort: 'high',
          language: job.language || 'id',
          userId: job.userId || job.deviceId || 'chatbot_guest',
          deferDeltaUntilDone: true,
          onEvent: (ev, d = {}) => {
            if (ev === 'step') {
              if (escSteps.length === 1 && escSteps[0].id === 'sb_br_esc_init') {
                escSteps[0] = { ...escSteps[0], status: 'done' };
              }
              escSteps.push(mapSandboxStepServer(d, escSteps.length));
              if (d.title) job.phaseDetail = d.title;
            } else if (ev === 'step_update') {
              if (escSteps.length > 0) {
                const lastIdx = escSteps.length - 1;
                escSteps[lastIdx] = {
                  ...escSteps[lastIdx],
                  status: d.status === 'completed' || d.status === 'done' ? 'done' : d.status === 'failed' ? 'error' : escSteps[lastIdx].status,
                  detail: d.detail || escSteps[lastIdx].detail
                };
              }
            } else if (ev === 'files_update' || ev === 'done') {
              const rf = Array.isArray(d.files) ? d.files : [];
              if (rf.length > 0) {
                const enriched = typeof deps.buildEnrichedSandboxFiles === 'function' ? deps.buildEnrichedSandboxFiles(sandboxSessionId, rf) : rf;
                escFiles = enriched.map((f, idx) => mapSandboxFileServer(f, idx));
              }
              if (typeof d.content === 'string' && d.content.trim()) {
                escFinal = sanitizeSubAgentTextServer(d.content);
              }
            }
            job.subAgentData = {
              status: ev === 'done' ? 'completed' : 'running',
              taskDescription: escalateBrowserToSandboxTask,
              sandboxSessionId,
              currentStage: ev === 'done' ? 3 : (escFiles.length > 0 ? 2 : 1),
              elapsedSec: ((Date.now() - escStartMs) / 1000).toFixed(1),
              thoughtSteps: escSteps.slice(-40),
              files: escFiles,
              zipDownloadUrl: escFiles.length > 0 ? `/api/agent/download-zip?sessionId=${encodeURIComponent(sandboxSessionId)}` : null,
              finalAnswer: escFinal
            };
            broadcastJobEvent(job, 'status', { status: 'streaming', phaseDetail: job.phaseDetail, subAgentData: job.subAgentData });
            flushJobToDb(job, ev === 'done');
          },
          onCloseRegister: (cb) => { signal.addEventListener('abort', () => { try { cb(); } catch { } }, { once: true }); },
          finishStream: () => { }
        });
        job.subAgentData = {
          ...job.subAgentData,
          status: 'completed',
          currentStage: 3,
          thoughtSteps: escSteps.map(s => ({ ...s, status: s.status === 'running' ? 'done' : s.status })),
          finalAnswer: sanitizeSubAgentTextServer(escFinal) || 'Eksekusi otonom di sandbox selesai.'
        };
        job.text = '';
      } else {
        let finalBrowserText = replaceCitationsServer(cleanAssistantFinalText(conclusionPass?.rawText || job.text), bSources);
        if (!finalBrowserText || !finalBrowserText.trim()) {
          finalBrowserText = job.language === 'en'
            ? 'I could not find reliable information on this topic right now.'
            : 'Maaf, saya belum memiliki informasi yang pasti mengenai hal tersebut saat ini.';
        }
        job.text = finalBrowserText;
      }
    } else if (runSearchWithQuery) {
      // Wipe any pre-search speculation before running multi-step web search + deep page fetch
      job.text = '';
      job.reasoningText = '';
      job.reasoningDuration = null;
      const { sources, verifiedImages, deepContextBlock, noRelevantSources } = await runServerSearchPipeline(
        job,
        runSearchWithQuery,
        job.userPrompt,
        job.language,
        signal
      );

      if (signal.aborted || job.stopped) {
        throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
      }

      const canAutoDeepSearch = Boolean(
        isSubAgentModelAllowed &&
        typeof deps.executeAutonomousAgentRun === 'function' &&
        !isSimpleAcknowledgementPrompt(job.userPrompt) &&
        !isCasualOrCapabilityQuestion(job.userPrompt) &&
        String(job.userPrompt || '').trim().length >= 8
      );

      let autoEscalatedTask = null;
      let autoEscalationReason = '';
      let conclusionPass = null;

      // SILENT PRE-ANSWER CONTEXT SUFFICIENCY CHECK:
      // If fast web search returned 0 relevant sources, thin context, or off-topic snippets that don't match
      // the user's core keywords, IMMEDIATELY escalate from Searching -> Agent BEFORE streaming a single word!
      const combinedSearchCorpus = `${deepContextBlock || ''} ${(Array.isArray(sources) ? sources.map((s) => `${s.title || ''} ${s.snippet || ''}`).join(' ') : '')}`.toLowerCase();
      const promptTokens = Array.from(new Set(
        String(job.userPrompt || '')
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !/^(yang|untuk|dengan|dari|tentang|bagaimana|kenapa|mengapa|apakah|tolong|coba|cari|carikan|search|info|berita|terbaru|hari|saat|sekarang|what|when|where|which|about|latest|today|with|from|that|this)$/i.test(w))
      ));
      const matchedTokens = promptTokens.filter((tok) => combinedSearchCorpus.includes(tok));
      const contextCoverageRatio = promptTokens.length >= 2 ? (matchedTokens.length / promptTokens.length) : 1;
      const isOffTopicOrThinSearch =
        noRelevantSources ||
        (!deepContextBlock && (!Array.isArray(sources) || sources.length === 0)) ||
        (combinedSearchCorpus.trim().length < 220) ||
        (promptTokens.length >= 3 && contextCoverageRatio < 0.28);

      if (isOffTopicOrThinSearch && canAutoDeepSearch) {
        console.log(`[ChatJob] 🔍->🤖 Search context insufficient (coverage=${(contextCoverageRatio * 100).toFixed(0)}%, chars=${combinedSearchCorpus.trim().length}) -> seamlessly escalating to Agent BEFORE answering!`);
        autoEscalatedTask = job.language === 'en'
          ? `Deep Search (multi-angle queries + primary web browsing) for: ${String(job.userPrompt || runSearchWithQuery).slice(0, 220)}`
          : `Deep Searching mendalam (multi-sudut ID & EN + telusur sumber primer) untuk: ${String(job.userPrompt || runSearchWithQuery).slice(0, 220)}`;
        autoEscalationReason = 'empty_web_search';
      } else {
        job.status = 'thinking';
        job.phaseDetail = noRelevantSources
          ? (job.language === 'id' ? 'Menjawab dari pengetahuan terverifikasi...' : 'Answering from verified knowledge...')
          : (job.language === 'id' ? 'Memverifikasi kesesuaian konteks pencarian...' : 'Verifying search context relevance...');
        broadcastJobEvent(job, 'status', { status: 'thinking', phaseDetail: job.phaseDetail });
        flushJobToDb(job, true);

        const conclusionMessages = buildSearchConclusionMessages(
          job,
          sources,
          verifiedImages,
          deepContextBlock,
          {
            noRelevantSources,
            canDeepSearchEscalate: canAutoDeepSearch,
            preparedMessages: params.preparedMessages,
            recentConversationSummary: buildRecentConversationSummary(params.preparedMessages)
          }
        );
        conclusionPass = await streamLlmToJob(
          job,
          conclusionMessages,
          {
            model: job.model,
            enableReasoning: false,
            hasImages: false,
            temperature: 0.35,
            maxTokens: 4096,
            detectSearchFlag: params.enableWebSearch !== false,
            detectSubAgentOnly: isSubAgentModelAllowed && typeof deps.executeAutonomousAgentRun === 'function',
            silentPrefixGateChars: canAutoDeepSearch ? 260 : 0
          },
          signal
        );

        if (signal.aborted || job.stopped) {
          throw Object.assign(new Error('Stopped by user'), { name: 'AbortError' });
        }

        // Only escalate to Agent if we have NOT already started streaming a real visible answer to the user!
        if (!conclusionPass.committedToVisibleAnswer) {
          if (conclusionPass.subAgentTagFound && isSubAgentModelAllowed && typeof deps.executeAutonomousAgentRun === 'function') {
            autoEscalatedTask = conclusionPass.subAgentTagFound;
            autoEscalationReason = 'ai_instinct_flag';
          } else if ((conclusionPass.searchTagFound || conclusionPass.browserTagFound) && canAutoDeepSearch) {
            const chainedQuery = conclusionPass.searchTagFound || conclusionPass.browserTagFound;
            autoEscalatedTask = job.language === 'en'
              ? `Deep Search follow-up for "${chainedQuery}" to fully answer: ${String(job.userPrompt || runSearchWithQuery).slice(0, 220)}`
              : `Deep Searching lanjutan untuk "${chainedQuery}" agar tuntas menjawab: ${String(job.userPrompt || runSearchWithQuery).slice(0, 220)}`;
            autoEscalationReason = 'ai_chained_search_flag';
          } else if (
            canAutoDeepSearch &&
            (isSearchGiveUpResponse(conclusionPass.rawText || job.text) ||
              isFalseCapabilityRefusal(conclusionPass.rawText || job.text, job) ||
              isFakeSearchOrActionNarration(conclusionPass.rawText || job.text))
          ) {
            autoEscalatedTask = job.language === 'en'
              ? `Deep Search & Sandbox Execution because quick web search missed key details or action for: ${String(job.userPrompt || runSearchWithQuery).slice(0, 220)}`
              : `Deep Searching & Eksekusi Sandbox Otonom karena pencarian cepat belum menuntaskan permintaan untuk: ${String(job.userPrompt || runSearchWithQuery).slice(0, 220)}`;
            autoEscalationReason = 'defeatist_search_recovery';
          }
        }
      }

      if (autoEscalatedTask && isSubAgentModelAllowed && typeof deps.executeAutonomousAgentRun === 'function') {
        // Escalate seamlessly to PERSISTENT room sandbox for Deep Searching / autonomous execution
        const escalatedTask = autoEscalatedTask;
        const sandboxSessionId = roomWorkspaceService.getRoomSandboxId(job.sessionId);
        const escStartMs = Date.now();
        const isDeepSearchEscalation = autoEscalationReason === 'empty_web_search' || autoEscalationReason === 'defeatist_search_recovery' || /\bdeep\s*search/i.test(escalatedTask);
        let escSteps = [{
          id: 'sb_esc_init',
          agent: isDeepSearchEscalation ? 'Deep Search Sub-Agent' : 'Planner Sub-Agent',
          badge: isDeepSearchEscalation ? 'DEEP SEARCH' : 'AGENT',
          title: isDeepSearchEscalation
            ? (job.language === 'en' ? 'Quick web search came up short — launching Autonomous Deep Search' : 'Pencarian cepat belum menemukan hasil optimal — meluncurkan Deep Searching Otonom')
            : (job.language === 'en' ? 'Escalating Research to Autonomous Sandbox' : 'Mengeksekusi Riset Lanjutan di Sandbox Otonom'),
          detail: escalatedTask.slice(0, 180),
          status: 'running'
        }];
        let escFiles = [];
        let escFinal = '';
        job.text = '';
        job.status = 'streaming';
        job.phaseDetail = escSteps[0].title;
        job.subAgentData = {
          status: 'running',
          taskDescription: escalatedTask,
          sandboxSessionId,
          currentStage: 1,
          elapsedSec: '0.1',
          thoughtSteps: escSteps,
          files: [],
          finalAnswer: ''
        };
        broadcastJobEvent(job, 'status', { status: 'streaming', phaseDetail: escSteps[0].title, subAgentData: job.subAgentData });
        const deepSearchDirective = isDeepSearchEscalation
          ? `\n\n[DEEP_SEARCH_ESCALATION]:\nPencarian web cepat tahap awal (query: "${runSearchWithQuery}") belum menemukan jawaban yang utuh/relevan. JANGAN MENYERAH!\nWAJIB lakukan riset mendalam otonom:\n1. Jalankan <deep_search> dengan minimal 2-3 variasi kata kunci BERBEDA (Bahasa Indonesia + Bahasa Inggris + sinonim/istilah resmi/nama situs resmi).\n2. Buka halaman/sumber paling menjanjikan menggunakan <browse_web> atau <http_request> untuk membaca isi lengkapnya (bukan cuma snippet pendek).\n3. Gabungkan semua fakta terverifikasi menjadi jawaban final yang komprehensif, rapi, dan jujur (hanya laporkan tidak tersedia jika setelah eksplorasi multi-sudut datanya memang benar-benar belum ada di internet).`
          : '';
        await deps.executeAutonomousAgentRun({
          sessionId: sandboxSessionId,
          chatSessionId: job.sessionId,
          prompt: `${job.userPrompt || escalatedTask}\n\n[AI_ORCHESTRATOR_INTENT]: ${escalatedTask}${deepSearchDirective}\n\n[PRELIMINARY_WEB_RESEARCH]:\n${String(deepContextBlock || '(Pencarian cepat awal belum menemukan sumber relevan.)').slice(0, 3500)}`,
          model: job.model || 'nemotron-3.5-lightning',
          history: sharedAgentHistory,
          effort: 'high',
          language: job.language || 'id',
          userId: job.userId || job.deviceId || 'chatbot_guest',
          deferDeltaUntilDone: true,
          onEvent: (ev, d = {}) => {
            if (ev === 'step') {
              if (escSteps.length === 1 && escSteps[0].id === 'sb_esc_init') {
                escSteps[0] = { ...escSteps[0], status: 'done' };
              }
              escSteps.push(mapSandboxStepServer(d, escSteps.length));
              if (d.title) job.phaseDetail = d.title;
            } else if (ev === 'step_update') {
              if (escSteps.length > 0) {
                const lastIdx = escSteps.length - 1;
                escSteps[lastIdx] = {
                  ...escSteps[lastIdx],
                  status: d.status === 'completed' || d.status === 'done' ? 'done' : d.status === 'failed' ? 'error' : escSteps[lastIdx].status,
                  detail: d.detail || escSteps[lastIdx].detail
                };
              }
            } else if (ev === 'files_update' || ev === 'done') {
              const rf = Array.isArray(d.files) ? d.files : [];
              if (rf.length > 0) {
                const enriched = typeof deps.buildEnrichedSandboxFiles === 'function' ? deps.buildEnrichedSandboxFiles(sandboxSessionId, rf) : rf;
                escFiles = enriched.map((f, idx) => mapSandboxFileServer(f, idx));
              }
              if (typeof d.content === 'string' && d.content.trim()) {
                escFinal = sanitizeSubAgentTextServer(d.content);
              }
            }
            job.subAgentData = {
              status: ev === 'done' ? 'completed' : 'running',
              taskDescription: escalatedTask,
              sandboxSessionId,
              currentStage: ev === 'done' ? 3 : (escFiles.length > 0 ? 2 : 1),
              elapsedSec: ((Date.now() - escStartMs) / 1000).toFixed(1),
              thoughtSteps: escSteps.slice(-40),
              files: escFiles,
              zipDownloadUrl: escFiles.length > 0 ? `/api/agent/download-zip?sessionId=${encodeURIComponent(sandboxSessionId)}` : null,
              finalAnswer: escFinal
            };
            broadcastJobEvent(job, 'status', { status: 'streaming', phaseDetail: job.phaseDetail, subAgentData: job.subAgentData });
            flushJobToDb(job, ev === 'done');
          },
          onCloseRegister: (cb) => { signal.addEventListener('abort', () => { try { cb(); } catch { } }, { once: true }); },
          finishStream: () => { }
        });
        job.subAgentData = {
          ...job.subAgentData,
          status: 'completed',
          currentStage: 3,
          thoughtSteps: escSteps.map(s => ({ ...s, status: s.status === 'running' ? 'done' : s.status })),
          finalAnswer: sanitizeSubAgentTextServer(escFinal) || (job.language === 'en' ? 'Autonomous deep search completed.' : 'Eksekusi Deep Searching otonom selesai.')
        };
        job.text = '';
      } else {
        let finalSearchText = replaceCitationsServer(cleanAssistantFinalText(conclusionPass?.rawText || job.text, job.model), sources);
        if (!finalSearchText || !finalSearchText.trim()) {
          finalSearchText = job.language === 'en'
            ? 'I do not have verified information on this topic right now.'
            : 'Maaf, saya tidak memiliki informasi pasti mengenai hal tersebut saat ini.';
        }
        job.text = finalSearchText;
      }
    } else if (!runMemoryQuery && !runSessionSearchQuery && !runHelpTopic && !runSkillName && !didCasualRecovery) {
      job.text = cleanAssistantFinalText(firstPass?.rawText || job.text || '', job.model);
      if (!job.text && job.reasoningText) {
        job.text = cleanAssistantFinalText(job.reasoningText, job.model);
      }
    }

    job.status = 'done';
    job.updatedAt = Date.now();
    persistCompletionToChatTables(job);
    flushJobToDb(job, true);

    const payload = sanitizeJobPayload(job);
    broadcastJobEvent(job, 'done', payload);
  } catch (err) {
    if (err?.name === 'AbortError' || job.stopped) {
      job.status = 'stopped';
      job.updatedAt = Date.now();
      flushJobToDb(job, true);
      broadcastJobEvent(job, 'stopped', sanitizeJobPayload(job));
    } else {
      console.error('[ChatJob] Background job error:', err);
      job.status = 'error';
      job.error = typeof deps.humanizeError === 'function' ? deps.humanizeError(err.message) : (err.message || 'Terjadi kesalahan saat memproses jawaban.');
      job.updatedAt = Date.now();
      flushJobToDb(job, true);
      broadcastJobEvent(job, 'error', sanitizeJobPayload(job));
    }
  } finally {
    // Close all attached SSE subscribers
    for (const res of Array.from(job.subscribers)) {
      if (!res.writableEnded) {
        try {
          res.write('data: [DONE]\n\n');
          res.end();
        } catch { }
      }
    }
    job.subscribers.clear();

    setTimeout(() => {
      liveJobs.delete(job.id);
    }, LIVE_JOB_RETENTION_MS).unref?.();
  }
}

export function startChatJob(params) {
  const now = Date.now();
  const jobId = makeJobId();
  const sessionId = String(params.sessionId || `conv_${now}`);
  const userMessageId = String(params.userMessageId || `user_${now}`);
  const assistantMessageId = String(params.assistantMessageId || `bot_${now}_${Math.random().toString(36).slice(2, 6)}`);

  const job = {
    id: jobId,
    userId: params.userId || null,
    deviceId: params.deviceId || null,
    clientIp: params.clientIp || null,
    sessionId,
    userMessageId,
    assistantMessageId,
    status: params.searchQuery ? 'searching' : 'thinking',
    model: params.model || 'qwen2.5-vl-72b',
    personality: params.personality || 'mentor',
    language: params.language || 'id',
    isPrivate: Boolean(params.isPrivate),
    hasImages: Boolean(params.hasImages),
    userPrompt: params.userPrompt || '',
    text: '',
    reasoningText: '',
    reasoningDuration: null,
    searchQuery: params.searchQuery || null,
    searchSources: [],
    searchImages: [],
    searchSteps: [],
    browserPages: [],
    subAgentData: null,
    browserAgentMode: params.browserAgentMode || 'auto',
    phaseDetail: '',
    error: null,
    stopped: false,
    createdAt: now,
    updatedAt: now,
    abortController: new AbortController(),
    subscribers: new Set(),
    _lastDbFlushAt: 0
  };

  // Persist initial session + user message immediately before detaching background work
  if (!job.isPrivate && job.userId && deps.db && deps.sessionDb && deps.messageDb) {
    try {
      let sess = deps.sessionDb.findById(sessionId);
      if (!sess) {
        const cleanTitle = (job.userPrompt || 'Obrolan AI').slice(0, 45).trim() || 'Obrolan AI';
        deps.sessionDb.create(sessionId, job.userId, cleanTitle);
      }
      if (job.userPrompt && !deps.messageDb.findById(userMessageId)) {
        deps.db.prepare(`
          INSERT OR REPLACE INTO chat_messages (id, sessionId, userId, role, content, personality, createdAt)
          VALUES (?, ?, ?, 'user', ?, ?, ?)
        `).run(
          userMessageId,
          sessionId,
          job.userId,
          job.userPrompt,
          job.personality,
          new Date(now).toISOString()
        );
      }
    } catch (err) {
      console.warn('[ChatJob] Early session/user save warning:', err.message);
    }
  }

  liveJobs.set(jobId, job);

  // Fire background upstream LLM/Search socket immediately before blocking on SQLite initial disk flush
  setImmediate(() => {
    executeJobInBackground(job, params);
    flushJobToDb(job, true);
  });

  return sanitizeJobPayload(job);
}

export function getJobSnapshot(jobId, caller = {}) {
  const id = String(jobId || '').trim();
  if (!id) return null;

  const live = liveJobs.get(id);
  if (live) {
    return canCallerAccessJob(live, caller) ? sanitizeJobPayload(live) : null;
  }

  if (deps.chatJobDb) {
    const dbJob = deps.chatJobDb.findById(id);
    if (dbJob && canCallerAccessJob(dbJob, caller)) {
      if (['queued', 'searching', 'thinking', 'streaming'].includes(dbJob.status) && Date.now() - dbJob.updatedAt > 20000) {
        dbJob.status = dbJob.text && dbJob.text.trim() ? 'done' : 'error';
        if (dbJob.status === 'error' && !dbJob.error) {
          dbJob.error = 'Proses terhenti karena server dimulai ulang.';
        }
        try { deps.chatJobDb.upsert(dbJob); } catch { }
      }
      return sanitizeJobPayload(dbJob);
    }
  }
  return null;
}

export function listActiveOrRecentJobs(caller = {}, maxAgeMs = 15 * 60 * 1000) {
  const sinceMs = Date.now() - maxAgeMs;
  const byId = new Map();

  for (const job of liveJobs.values()) {
    if (job.updatedAt >= sinceMs && canCallerAccessJob(job, caller)) {
      byId.set(job.id, sanitizeJobPayload(job));
    }
  }

  if (deps.chatJobDb && (caller.userId || caller.deviceId)) {
    const rows = deps.chatJobDb.findRecentForCaller({
      userId: caller.userId || null,
      deviceId: caller.deviceId || null,
      sinceMs,
      limit: 15
    });
    for (const dbJob of rows) {
      if (byId.has(dbJob.id)) continue;
      if (['queued', 'searching', 'thinking', 'streaming'].includes(dbJob.status) && Date.now() - dbJob.updatedAt > 20000) {
        dbJob.status = dbJob.text && dbJob.text.trim() ? 'done' : 'error';
        if (dbJob.status === 'error' && !dbJob.error) {
          dbJob.error = 'Proses terhenti karena server dimulai ulang.';
        }
        try { deps.chatJobDb.upsert(dbJob); } catch { }
      }
      byId.set(dbJob.id, sanitizeJobPayload(dbJob));
    }
  }

  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function subscribeToJobStream(jobId, caller, req, res) {
  const live = liveJobs.get(String(jobId || ''));
  const snapshot = getJobSnapshot(jobId, caller);
  if (!snapshot) {
    return res.status(404).json({ success: false, error: 'Chat job not found or unauthorized' });
  }

  req.socket?.setNoDelay?.(true);
  res.socket?.setNoDelay?.(true);

  if (!res.headersSent) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }
  }

  // Push initial 2KB SSE comment padding so Cloudflare/HTTP2 edge proxies flush immediately at t=0
  res.write(`: ${' '.repeat(2048)}\n\nretry: 2000\n\n: connected\n\n`);
  res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
  if (typeof res.flush === 'function') res.flush();

  // If already finished on server, immediately send terminal event and close
  if (!live || ['done', 'stopped', 'error'].includes(snapshot.status)) {
    const termEvent = ['done', 'stopped', 'error'].includes(snapshot.status) ? snapshot.status : 'done';
    res.write(`event: ${termEvent}\ndata: ${JSON.stringify(snapshot)}\n\n`);
    res.write('data: [DONE]\n\n');
    return res.end();
  }

  live.subscribers.add(res);

  const keepalive = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(keepalive);
      live.subscribers.delete(res);
      return;
    }
    try {
      res.write(': keepalive\n\n');
      if (typeof res.flush === 'function') res.flush();
    } catch {
      clearInterval(keepalive);
      live.subscribers.delete(res);
    }
  }, 12000);

  // Detach only when the SSE response socket actually closes (never on POST req body close)
  const detachSubscriber = () => {
    clearInterval(keepalive);
    live.subscribers.delete(res);
  };
  res.on('close', detachSubscriber);
  res.on('error', detachSubscriber);
}

export function stopChatJobs({ userId = null, deviceId = null, sessionId = null, jobId = null, clientIp = null } = {}) {
  let stopped = 0;
  for (const job of Array.from(liveJobs.values())) {
    if (['done', 'stopped', 'error'].includes(job.status)) continue;
    const matchJob = jobId && job.id === jobId;
    const matchSession = sessionId && job.sessionId === String(sessionId);
    const matchUser = userId && job.userId && String(job.userId) === String(userId);
    const matchDevice = deviceId && job.deviceId && String(job.deviceId) === String(deviceId);
    const matchIp = !userId && !deviceId && clientIp && job.clientIp === clientIp;

    if (matchJob || (matchSession && (matchUser || matchDevice || !job.userId)) || (!sessionId && !jobId && (matchUser || matchDevice || matchIp))) {
      job.stopped = true;
      job.status = 'stopped';
      try {
        job.abortController.abort();
      } catch { }
      stopped++;
    }
  }
  return stopped;
}
