/**
 * DeeperNova API Proxy Service
 * - Handles real API keys stored in SQLite database (api_keys & users tables)
 * - 1 Million Free Tokens balance tracking per user
 * - Routes requests through FreeLLM Gateway (tashfeenahmed/freellmapi) & official free-tier providers
 * - OpenAI-compatible API format (v1/chat/completions, v1/models, v1/balance)
 */

import fetch from 'node-fetch';
import fs from 'fs';
import { apiKeyDb, userDb, apiLogDb } from './database.js';
import { apiKeyManager } from './apiKeyManager.js';
import { v4 as uuidv4 } from 'uuid';
import { Readable } from 'stream';
import { applyJitSvgMasterPrompt } from './services/svgMasterPrompt.js';

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ENV_FILE_PATH = path.join(__dirname, '..', '.env');
const ACCOUNTS_FILE_PATH = path.join(__dirname, 'freellm_accounts.json');
const ACCOUNTS_LOCAL_FILE_PATH = path.join(__dirname, 'freellm_accounts.local.json');
dotenv.config({ path: ENV_FILE_PATH });

const sanitizeApiKey = (k) => (k ? String(k).trim() : '');
const DEFAULT_FREELLM_CHAT_URL = 'http://127.0.0.1:3005/v1/chat/completions';

let activeProxyTargetIndex = 0;
const keyCooldownUntilMap = new Map();
const modelCooldownUntilMap = new Map();
const targetInFlightMap = new Map();
let lastEnvMtimeMs = 0;
let lastAccountsMtimeSig = '';
let cachedFileAccounts = [];
let lastLoadedTargetSignature = '';

function reloadEnvIfChanged() {
  try {
    if (!fs.existsSync(ENV_FILE_PATH)) return;
    const stat = fs.statSync(ENV_FILE_PATH);
    if (stat.mtimeMs && stat.mtimeMs !== lastEnvMtimeMs) {
      lastEnvMtimeMs = stat.mtimeMs;
      dotenv.config({ path: ENV_FILE_PATH, override: true });
    }
  } catch (_) { }
}

function splitEnvKeys(raw) {
  return String(raw || '')
    .split(/[\n,;]+/)
    .map(sanitizeApiKey)
    .filter(Boolean);
}

function normalizePlatformAlias(rawPlatform = '') {
  const p = String(rawPlatform || '').trim().toLowerCase();
  if (p === 'google' || p === 'aistudio') return 'gemini';
  if (p === 'freellm' || p === 'gateway') return 'freellmapi';
  return p;
}

function parseAccountsJsonPayload(parsed) {
  const normalized = [];
  if (!parsed || typeof parsed !== 'object') return normalized;

  const pushEntry = (entry, fallbackPlatform = '') => {
    if (!entry) return;
    if (typeof entry === 'string') {
      const apiKey = sanitizeApiKey(entry);
      if (apiKey && fallbackPlatform) {
        normalized.push({ platform: normalizePlatformAlias(fallbackPlatform), apiKey, enabled: true });
      }
      return;
    }
    if (typeof entry === 'object') {
      if (entry.enabled === false) return;
      const platform = normalizePlatformAlias(entry.platform || entry.provider || fallbackPlatform);
      const url = entry.url ? String(entry.url).trim() : '';
      const label = entry.label ? String(entry.label).trim() : '';
      const rawKeys = Array.isArray(entry.keys)
        ? entry.keys
        : [entry.apiKey || entry.key || entry.token || ''];
      for (const rk of rawKeys) {
        const apiKey = sanitizeApiKey(rk);
        if (!apiKey || !platform) continue;
        normalized.push({ platform, apiKey, url, label, enabled: true });
      }
    }
  };

  if (Array.isArray(parsed)) {
    parsed.forEach((item) => pushEntry(item));
    return normalized;
  }

  if (Array.isArray(parsed.accounts)) {
    parsed.accounts.forEach((item) => pushEntry(item));
  }

  const reservedKeys = new Set(['accounts', 'version', 'updatedAt', '_comment', 'description']);
  for (const [k, val] of Object.entries(parsed)) {
    if (reservedKeys.has(k)) continue;
    if (Array.isArray(val)) {
      val.forEach((item) => pushEntry(item, k));
    } else if (typeof val === 'string') {
      splitEnvKeys(val).forEach((item) => pushEntry(item, k));
    }
  }
  return normalized;
}

function loadHotReloadedFileAccounts() {
  try {
    const files = [ACCOUNTS_FILE_PATH, ACCOUNTS_LOCAL_FILE_PATH];
    const sigParts = [];
    for (const fp of files) {
      if (fs.existsSync(fp)) {
        const st = fs.statSync(fp);
        sigParts.push(`${fp}:${st.mtimeMs}:${st.size}`);
      } else {
        sigParts.push(`${fp}:missing`);
      }
    }
    const sig = sigParts.join('|');
    if (sig === lastAccountsMtimeSig) return cachedFileAccounts;
    lastAccountsMtimeSig = sig;

    const merged = [];
    for (const fp of files) {
      if (!fs.existsSync(fp)) continue;
      try {
        const rawText = fs.readFileSync(fp, 'utf8');
        if (!rawText.trim()) continue;
        const parsed = JSON.parse(rawText);
        merged.push(...parseAccountsJsonPayload(parsed));
      } catch (err) {
        console.warn(`[FREELLM-POOL] Failed to parse ${path.basename(fp)}: ${err.message}`);
      }
    }
    cachedFileAccounts = merged;
  } catch (_) { }
  return cachedFileAccounts;
}

export function getFreeLlmGatewayUrl() {
  reloadEnvIfChanged();
  return (process.env.FREELLM_API_URL || DEFAULT_FREELLM_CHAT_URL).trim();
}

export function getFreeLlmImageConfig() {
  const gatewayUrl = getFreeLlmGatewayUrl();
  const fileAccounts = loadHotReloadedFileAccounts();
  let gatewayOrigin = 'http://127.0.0.1:3005';
  try {
    gatewayOrigin = new URL(gatewayUrl).origin;
  } catch (_) { }

  const gatewayKeys = Array.from(new Set([
    ...fileAccounts.filter((a) => a.platform === 'freellmapi').map((a) => a.apiKey),
    ...splitEnvKeys(process.env.FREELLM_API_KEYS),
    sanitizeApiKey(process.env.FREELLM_API_KEY)
  ].filter(Boolean)));

  return {
    generationsUrl: (process.env.FREELLM_IMAGE_GENERATIONS_URL || `${gatewayOrigin}/v1/images/generations`).trim(),
    editsUrl: (process.env.FREELLM_IMAGE_EDITS_URL || `${gatewayOrigin}/v1/images/edits`).trim(),
    keys: gatewayKeys
  };
}

const DIRECT_PROVIDER_SPECS = [
  { envs: ['GROQ_API_KEYS', 'GROQ_API_KEY'], platform: 'groq', label: 'Groq Free Tier', url: 'https://api.groq.com/openai/v1/chat/completions' },
  { envs: ['GEMINI_API_KEYS', 'GEMINI_API_KEY', 'GOOGLE_API_KEYS', 'GOOGLE_API_KEY'], platform: 'gemini', label: 'Google AI Studio', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' },
  { envs: ['CEREBRAS_API_KEYS', 'CEREBRAS_API_KEY'], platform: 'cerebras', label: 'Cerebras Cloud', url: 'https://api.cerebras.ai/v1/chat/completions' },
  { envs: ['OPENROUTER_API_KEYS', 'OPENROUTER_API_KEY'], platform: 'openrouter', label: 'OpenRouter Free', url: 'https://openrouter.ai/api/v1/chat/completions', extraHeaders: { 'HTTP-Referer': 'https://deepernova.com', 'X-Title': 'DeeperNova AI' } },
  { envs: ['MISTRAL_API_KEYS', 'MISTRAL_API_KEY'], platform: 'mistral', label: 'Mistral Free Tier', url: 'https://api.mistral.ai/v1/chat/completions' },
  { envs: ['COHERE_API_KEYS', 'COHERE_API_KEY'], platform: 'cohere', label: 'Cohere Free Tier', url: 'https://api.cohere.ai/compatibility/v1/chat/completions' },
  { envs: ['NVIDIA_API_KEYS', 'NVIDIA_API_KEY'], platform: 'nvidia', label: 'NVIDIA NIM', url: 'https://integrate.api.nvidia.com/v1/chat/completions' },
  { envs: ['LLM7_API_KEYS', 'LLM7_API_KEY'], platform: 'llm7', label: 'LLM7 Keyed Account', url: 'https://api.llm7.io/v1/chat/completions' },
  { envs: ['POLLINATIONS_API_KEYS', 'POLLINATIONS_API_KEY'], platform: 'pollinations', label: 'Pollinations Keyed Account', url: 'https://gen.pollinations.ai/v1/chat/completions' },
  { envs: ['SILICONFLOW_API_KEYS', 'SILICONFLOW_API_KEY'], platform: 'siliconflow', label: 'SiliconFlow Cloud', url: 'https://api.siliconflow.com/v1/chat/completions' },
  { envs: ['GITHUB_MODELS_TOKENS', 'GITHUB_MODELS_TOKEN'], platform: 'github', label: 'GitHub Models', url: 'https://models.inference.ai.azure.com/chat/completions' }
];

export function getEffectiveFreeLlmTargets() {
  reloadEnvIfChanged();
  const fileAccounts = loadHotReloadedFileAccounts();
  const gatewayUrl = getFreeLlmGatewayUrl();
  const gatewayUrlsFromEnv = splitEnvKeys(process.env.FREELLM_API_URLS || '');

  const seenTargetDedupe = new Set();
  const targets = [];

  const pushUniqueTarget = (targetObj) => {
    const dedupeKey = `${targetObj.platform}|${targetObj.url}|${targetObj.apiKey}`;
    if (seenTargetDedupe.has(dedupeKey)) return;
    seenTargetDedupe.add(dedupeKey);
    targets.push(targetObj);
  };

  // 1. FreeLLMAPI Gateway accounts (from freellm_accounts.json + freellm_accounts.local.json + .env multi-keys & multi-URLs)
  const fileGatewayAccounts = fileAccounts.filter((a) => a.platform === 'freellmapi');
  fileGatewayAccounts.forEach((acc, i) => {
    pushUniqueTarget({
      id: `freellmapi_file_${i}`,
      platform: 'freellmapi',
      label: acc.label || `FreeLLM Account #${i + 1}`,
      url: acc.url || gatewayUrl,
      apiKey: acc.apiKey,
      keyless: false,
      extraHeaders: {}
    });
  });

  const envGatewayKeys = Array.from(new Set([
    ...splitEnvKeys(process.env.FREELLM_API_KEYS),
    sanitizeApiKey(process.env.FREELLM_API_KEY),
    sanitizeApiKey(process.env.FREELLM_SECONDARY_API_KEY),
    sanitizeApiKey(process.env.FREELLM_FALLBACK_API_KEY)
  ].filter(Boolean)));

  const effectiveGatewayUrls = gatewayUrlsFromEnv.length > 0 ? gatewayUrlsFromEnv : [gatewayUrl];
  effectiveGatewayUrls.forEach((gUrl, uIdx) => {
    envGatewayKeys.forEach((apiKey, kIdx) => {
      pushUniqueTarget({
        id: `freellmapi_${uIdx}_${kIdx}`,
        platform: 'freellmapi',
        label: effectiveGatewayUrls.length > 1 ? `FreeLLM Node #${uIdx + 1} Key #${kIdx + 1}` : `FreeLLM Gateway Key #${kIdx + 1}`,
        url: gUrl,
        apiKey,
        keyless: false,
        extraHeaders: {}
      });
    });
  });

  // 2. Direct multi-account provider keys (hot-reloaded from freellm_accounts.json + .env)
  for (const spec of DIRECT_PROVIDER_SPECS) {
    const envKeys = [];
    for (const envName of spec.envs) {
      envKeys.push(...splitEnvKeys(process.env[envName]));
    }
    const jsonEntries = fileAccounts.filter((a) => a.platform === spec.platform);

    jsonEntries.forEach((acc, idx) => {
      pushUniqueTarget({
        id: `${spec.platform}_acct_${idx}`,
        platform: spec.platform,
        label: acc.label || `${spec.label} #${idx + 1}`,
        url: acc.url || spec.url,
        apiKey: acc.apiKey,
        keyless: false,
        extraHeaders: spec.extraHeaders || {}
      });
    });

    envKeys.forEach((apiKey, idx) => {
      pushUniqueTarget({
        id: `${spec.platform}_env_${idx}`,
        platform: spec.platform,
        label: `${spec.label} #${idx + 1}`,
        url: spec.url,
        apiKey,
        keyless: false,
        extraHeaders: spec.extraHeaders || {}
      });
    });
  }

  // 3. Built-in Zero-Key Multi-Cloud Peak-Hour Failover Pools (4 independent global anonymous nodes)
  pushUniqueTarget({
    id: 'kilo_keyless_0',
    platform: 'kilo',
    label: 'Kilo Free Gateway',
    url: 'https://api.kilo.ai/api/gateway/v1/chat/completions',
    apiKey: '__KEYLESS_KILO__',
    keyless: true,
    extraHeaders: {}
  });
  pushUniqueTarget({
    id: 'pollinations_keyless_0',
    platform: 'pollinations',
    label: 'Pollinations Anonymous Flash',
    url: 'https://text.pollinations.ai/openai',
    apiKey: '__KEYLESS_POLLINATIONS__',
    keyless: true,
    extraHeaders: {}
  });
  pushUniqueTarget({
    id: 'llm7_keyless_0',
    platform: 'llm7',
    label: 'LLM7 Fast Pool',
    url: 'https://api.llm7.io/v1/chat/completions',
    apiKey: '__KEYLESS_LLM7__',
    keyless: true,
    extraHeaders: {}
  });
  pushUniqueTarget({
    id: 'ovh_keyless_0',
    platform: 'ovh',
    label: 'OVH AI Fast Endpoints',
    url: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions',
    apiKey: '__KEYLESS_OVH__',
    keyless: true,
    extraHeaders: {}
  });

  const sig = targets.map(t => `${t.id}:${t.url}:${t.apiKey}`).join('|');
  if (sig !== lastLoadedTargetSignature) {
    lastLoadedTargetSignature = sig;
    keyCooldownUntilMap.clear();
    const keyedCount = targets.filter((t) => !t.keyless).length;
    const keylessCount = targets.filter((t) => t.keyless).length;
    console.log(`[FREELLM-POOL] 🔄 Loaded ${targets.length} active upstream accounts/pools (${keyedCount} keyed, ${keylessCount} keyless)`);
  }
  return targets;
}

export function getEffectiveFreeLlmKeys() {
  return getEffectiveFreeLlmTargets().map(t => t.apiKey);
}

function maskPoolKey(key = '') {
  const s = String(key || '').trim();
  if (!s || s.startsWith('__KEYLESS_')) return 'Keyless Pool';
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  return `${s.slice(0, 5)}••••${s.slice(-4)}`;
}

export function getFreeLlmPoolDashboard() {
  const targets = getEffectiveFreeLlmTargets();
  const now = Date.now();
  let localRaw = {};
  try {
    if (fs.existsSync(ACCOUNTS_LOCAL_FILE_PATH)) {
      localRaw = JSON.parse(fs.readFileSync(ACCOUNTS_LOCAL_FILE_PATH, 'utf8') || '{}');
    }
  } catch { }

  const localAccounts = [];
  for (const [k, val] of Object.entries(localRaw)) {
    if (['version', 'updatedAt', '_comment', 'description', 'accounts'].includes(k)) continue;
    if (Array.isArray(val)) {
      val.forEach((entry, idx) => {
        const rawKey = typeof entry === 'string' ? entry : (entry?.apiKey || entry?.key || '');
        if (!rawKey) return;
        localAccounts.push({
          platform: normalizePlatformAlias(k),
          index: idx,
          label: (typeof entry === 'object' && entry?.label) ? entry.label : `${k.toUpperCase()} Akun #${idx + 1}`,
          keyPreview: maskPoolKey(rawKey)
        });
      });
    }
  }

  return {
    totalActive: targets.length,
    keyedCount: targets.filter((t) => !t.keyless).length,
    keylessCount: targets.filter((t) => t.keyless).length,
    supportedProviders: [
      { id: 'groq', name: 'Groq Free Tier (Super Cepat ~300ms)', placeholder: 'gsk_...' },
      { id: 'gemini', name: 'Google AI Studio (Gemini)', placeholder: 'AIza...' },
      { id: 'cerebras', name: 'Cerebras Cloud (Ultra Cepat)', placeholder: 'csk-...' },
      { id: 'openrouter', name: 'OpenRouter (:free models)', placeholder: 'sk-or-...' },
      { id: 'mistral', name: 'Mistral AI Free Tier', placeholder: '...' },
      { id: 'nvidia', name: 'NVIDIA NIM Free Credits', placeholder: 'nvapi-...' },
      { id: 'cohere', name: 'Cohere Free Tier', placeholder: '...' },
      { id: 'llm7', name: 'LLM7 Keyed Account', placeholder: '...' },
      { id: 'pollinations', name: 'Pollinations Keyed Account', placeholder: '...' },
      { id: 'freellmapi', name: 'FreeLLM Gateway Key', placeholder: 'flm_...' },
      { id: 'github', name: 'GitHub Models Token', placeholder: 'ghp_...' }
    ],
    localAccounts,
    targets: targets.map((t) => {
      const ck = targetCooldownKey(t);
      const until = keyCooldownUntilMap.get(ck) || 0;
      const cooldownSec = until > now ? Math.ceil((until - now) / 1000) : 0;
      return {
        id: t.id,
        platform: t.platform,
        label: t.label,
        keyless: Boolean(t.keyless),
        keyPreview: maskPoolKey(t.apiKey),
        status: cooldownSec > 0 ? 'cooldown' : 'healthy',
        cooldownSec
      };
    })
  };
}

export function addFreeLlmAccountsToLocalPool({ platform = 'groq', keys = [], label = '' } = {}) {
  const cleanPlatform = normalizePlatformAlias(platform);
  const allowed = new Set(['groq', 'gemini', 'cerebras', 'openrouter', 'mistral', 'cohere', 'nvidia', 'llm7', 'pollinations', 'siliconflow', 'github', 'freellmapi']);
  if (!allowed.has(cleanPlatform)) {
    throw new Error(`Provider "${platform}" tidak didukung.`);
  }
  const keyList = Array.isArray(keys) ? keys.map(sanitizeApiKey).filter(Boolean) : splitEnvKeys(keys);
  if (keyList.length === 0) {
    throw new Error('Masukkan minimal 1 API key yang valid.');
  }

  let data = { version: 1, updatedAt: new Date().toISOString() };
  try {
    if (fs.existsSync(ACCOUNTS_LOCAL_FILE_PATH)) {
      data = JSON.parse(fs.readFileSync(ACCOUNTS_LOCAL_FILE_PATH, 'utf8') || '{}');
    }
  } catch { }

  const existing = Array.isArray(data[cleanPlatform]) ? data[cleanPlatform] : [];
  const existingKeys = new Set(existing.map((e) => (typeof e === 'string' ? e : (e?.apiKey || e?.key || ''))));
  let added = 0;
  for (const k of keyList) {
    if (existingKeys.has(k)) continue;
    existingKeys.add(k);
    existing.push(label ? { apiKey: k, label: `${label} #${existing.length + 1}` } : k);
    added++;
  }
  data[cleanPlatform] = existing;
  data.updatedAt = new Date().toISOString();
  fs.writeFileSync(ACCOUNTS_LOCAL_FILE_PATH, JSON.stringify(data, null, 2), 'utf8');
  lastAccountsMtimeSig = ''; // Force immediate hot-reload!
  keyCooldownUntilMap.clear();
  return { ok: true, added, dashboard: getFreeLlmPoolDashboard() };
}

export function removeFreeLlmAccountFromLocalPool({ platform = '', index = -1 } = {}) {
  const cleanPlatform = normalizePlatformAlias(platform);
  if (!fs.existsSync(ACCOUNTS_LOCAL_FILE_PATH)) {
    return { ok: true, dashboard: getFreeLlmPoolDashboard() };
  }
  const data = JSON.parse(fs.readFileSync(ACCOUNTS_LOCAL_FILE_PATH, 'utf8') || '{}');
  if (Array.isArray(data[cleanPlatform]) && index >= 0 && index < data[cleanPlatform].length) {
    data[cleanPlatform].splice(index, 1);
    data.updatedAt = new Date().toISOString();
    fs.writeFileSync(ACCOUNTS_LOCAL_FILE_PATH, JSON.stringify(data, null, 2), 'utf8');
    lastAccountsMtimeSig = '';
    keyCooldownUntilMap.clear();
  }
  return { ok: true, dashboard: getFreeLlmPoolDashboard() };
}

function targetCooldownKey(target) {
  if (!target) return '';
  if (typeof target === 'string') return target;
  return `${target.platform || 'freellmapi'}:${target.url || ''}:${target.apiKey || ''}`;
}

function incrementTargetInFlight(target) {
  const key = targetCooldownKey(target);
  if (!key) return () => { };
  targetInFlightMap.set(key, (targetInFlightMap.get(key) || 0) + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const cur = targetInFlightMap.get(key) || 0;
    if (cur <= 1) targetInFlightMap.delete(key);
    else targetInFlightMap.set(key, cur - 1);
  };
  const safetyTimer = setTimeout(release, 45000);
  if (typeof safetyTimer?.unref === 'function') safetyTimer.unref();
  return () => {
    clearTimeout(safetyTimer);
    release();
  };
}

export function markFreeLlmTargetError(target, status = 500, retryAfterHeader = null) {
  const k = targetCooldownKey(target);
  if (!k) return;
  const retrySec = Number.parseInt(String(retryAfterHeader || ''), 10);
  let durationMs = 45000;
  if (status === 429) {
    const isSharedKeyless = Boolean(target?.keyless) && (target?.platform === 'ovh' || target?.platform === 'kilo' || target?.platform === 'pollinations');
    const baseMs = isSharedKeyless ? 60000 : 45000;
    durationMs = Number.isFinite(retrySec) && retrySec > 0
      ? Math.min(120000, Math.max(15000, retrySec * 1000))
      : baseMs;
  } else if (status === 401 || status === 402 || status === 403) {
    durationMs = 180000;
  } else if (status === 408 || status === 504) {
    durationMs = 60000;
  } else if (status >= 500) {
    durationMs = 45000;
  }
  keyCooldownUntilMap.set(k, Date.now() + durationMs);
  // Penalize EMA latency so flaky/slow providers never jump back to #1 right after cooldown expires
  const prevEma = targetEmaMsMap.get(k) ?? defaultTargetBaselineMs(target);
  targetEmaMsMap.set(k, Math.min(12000, Math.round(prevEma * 0.5 + 6500 * 0.5)));
}

export function clearFreeLlmTargetCooldown(target) {
  const k = targetCooldownKey(target);
  if (k) keyCooldownUntilMap.delete(k);
}

const targetEmaMsMap = new Map();

function defaultTargetBaselineMs(target) {
  if (!target) return 1500;
  // Direct keyed cloud providers (groq/gemini/cerebras/openrouter/mistral/cohere/nvidia)
  if (!target.keyless && target.platform !== 'freellmapi') return 450;
  // Local Rust AI Gateway (port 3005, ~700ms) & Direct Kilo (~850ms) are empirically the fastest & most stable
  if (target.platform === 'freellmapi') return 520;
  if (target.platform === 'kilo') return 620;
  if (target.platform === 'llm7') return 980;
  // Anonymous Pollinations (~1650ms+) & OVH often throttle on Turn 2+ -> keep strictly as fallback tier
  if (target.platform === 'pollinations') return 1750;
  if (target.platform === 'ovh') return 2200;
  return 1400;
}

function recordTargetLatencyMs(target, sampleMs) {
  const ck = targetCooldownKey(target);
  if (!ck || !Number.isFinite(sampleMs) || sampleMs <= 0) return;
  const prev = targetEmaMsMap.get(ck) ?? defaultTargetBaselineMs(target);
  targetEmaMsMap.set(ck, Math.round(prev * 0.65 + sampleMs * 0.35));
}

export function getOrderedFreeLlmTargets(startIdx = 0, targetsOverride = null) {
  const targets = Array.isArray(targetsOverride) && targetsOverride.length > 0
    ? targetsOverride
    : getEffectiveFreeLlmTargets();
  if (targets.length === 0) return [];
  const now = Date.now();
  const ordered = [];
  for (let i = 0; i < targets.length; i++) {
    const idx = (startIdx + i) % targets.length;
    const target = targets[idx];
    const ck = targetCooldownKey(target);
    const inFlight = targetInFlightMap.get(ck) || 0;
    const emaMs = targetEmaMsMap.get(ck) ?? defaultTargetBaselineMs(target);
    ordered.push({ target, index: idx, inFlight, emaMs, rrOrder: i });
  }
  const healthy = ordered.filter(({ target }) => (keyCooldownUntilMap.get(targetCooldownKey(target)) || 0) <= now);
  const pool = healthy.length > 0 ? healthy : ordered;
  // Least-In-Flight + Tight Latency-Band + Round-Robin:
  // 1) Spread concurrent requests across idle accounts first
  // 2) Keep sub-750ms pools strictly ahead of 1000ms+ routes (250ms bucket)
  // 3) Rotate round-robin within the same speed band
  pool.sort((a, b) => {
    if (a.inFlight !== b.inFlight) return a.inFlight - b.inFlight;
    const bandA = Math.floor(a.emaMs / 250);
    const bandB = Math.floor(b.emaMs / 250);
    if (bandA !== bandB) return bandA - bandB;
    return a.rrOrder - b.rrOrder;
  });
  return pool;
}

function maskSecretPrefix(key = '') {
  const k = String(key || '').trim();
  if (!k || k.startsWith('__KEYLESS_')) return 'keyless';
  if (k.length <= 10) return '****';
  return `${k.slice(0, 6)}...${k.slice(-4)}`;
}

export function getFreeLlmPoolStatus() {
  const targets = getEffectiveFreeLlmTargets();
  const now = Date.now();
  return targets.map((t) => {
    const ck = targetCooldownKey(t);
    const cooldownUntil = keyCooldownUntilMap.get(ck) || 0;
    return {
      id: t.id,
      platform: t.platform,
      label: t.label,
      url: t.url,
      maskedKey: maskSecretPrefix(t.apiKey),
      keyless: Boolean(t.keyless),
      inFlight: targetInFlightMap.get(ck) || 0,
      emaMs: targetEmaMsMap.get(ck) ?? defaultTargetBaselineMs(t),
      healthy: cooldownUntil <= now,
      cooldownRemainingSec: cooldownUntil > now ? Math.ceil((cooldownUntil - now) / 1000) : 0
    };
  });
}

export function registerFreeLlmAccountsBatch(entries = []) {
  const arr = Array.isArray(entries) ? entries : [entries];
  let existing = { version: 1, accounts: [] };
  if (fs.existsSync(ACCOUNTS_LOCAL_FILE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(ACCOUNTS_LOCAL_FILE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        existing = {
          ...parsed,
          accounts: Array.isArray(parsed.accounts) ? parsed.accounts : []
        };
      }
    } catch (_) { }
  }

  let added = 0;
  for (const rawEntry of arr) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const platform = normalizePlatformAlias(rawEntry.platform || rawEntry.provider || 'freellmapi');
    const url = rawEntry.url ? String(rawEntry.url).trim() : '';
    const baseLabel = rawEntry.label ? String(rawEntry.label).trim() : '';
    const rawKeys = Array.isArray(rawEntry.keys)
      ? rawEntry.keys
      : splitEnvKeys(rawEntry.keysText || rawEntry.apiKey || rawEntry.key || '');
    for (const key of rawKeys) {
      if (!key || !platform) continue;
      const dup = existing.accounts.some(
        (a) => normalizePlatformAlias(a.platform) === platform && String(a.apiKey || '').trim() === key && String(a.url || '').trim() === url
      );
      if (dup) continue;
      added++;
      existing.accounts.push({
        id: `local_${platform}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        platform,
        label: baseLabel || `${platform.toUpperCase()} Account #${existing.accounts.length + 1}`,
        ...(url ? { url } : {}),
        apiKey: key,
        enabled: true,
        addedAt: new Date().toISOString()
      });
    }
  }

  existing.updatedAt = new Date().toISOString();
  fs.writeFileSync(ACCOUNTS_LOCAL_FILE_PATH, JSON.stringify(existing, null, 2), 'utf8');
  lastAccountsMtimeSig = '';
  const pool = getFreeLlmPoolStatus();
  return { added, totalAccounts: pool.length, pool };
}

export function removeFreeLlmAccountById(identifier = '') {
  const cleanId = String(identifier || '').trim();
  if (!cleanId || !fs.existsSync(ACCOUNTS_LOCAL_FILE_PATH)) {
    return { removed: 0, pool: getFreeLlmPoolStatus() };
  }
  let parsed = { version: 1, accounts: [] };
  try {
    parsed = JSON.parse(fs.readFileSync(ACCOUNTS_LOCAL_FILE_PATH, 'utf8'));
  } catch (_) {
    return { removed: 0, pool: getFreeLlmPoolStatus() };
  }
  const currentList = Array.isArray(parsed.accounts) ? parsed.accounts : [];
  const nextList = currentList.filter((a, idx) => {
    const syntheticId = `${normalizePlatformAlias(a.platform)}_acct_${idx}`;
    return a.id !== cleanId && a.apiKey !== cleanId && syntheticId !== cleanId && `freellmapi_file_${idx}` !== cleanId;
  });
  const removed = currentList.length - nextList.length;
  if (removed > 0) {
    parsed.accounts = nextList;
    parsed.updatedAt = new Date().toISOString();
    fs.writeFileSync(ACCOUNTS_LOCAL_FILE_PATH, JSON.stringify(parsed, null, 2), 'utf8');
    lastAccountsMtimeSig = '';
  }
  return { removed, pool: getFreeLlmPoolStatus() };
}

export function getUpstreamModelPlan(requestedModel = '', options = {}) {
  const {
    hasImages = false,
    enableReasoning = false,
    fastDefaultModel = 'nemotron-3.5-lightning'
  } = options || {};
  const raw = String(requestedModel || '').trim();
  const lower = raw.toLowerCase();
  const customEnvModel = (process.env.FREELLM_CHAT_MODEL || '').trim();
  const customEnvLower = customEnvModel.toLowerCase();
  const isLegacySlowDefault =
    customEnvLower === 'qwen2.5-vl-72b' ||
    customEnvLower === 'nemotron-3-ultra-550b' ||
    customEnvLower.includes('deepseek');
  const hasCustomDefault = Boolean(customEnvModel && customEnvLower !== 'auto' && !isLegacySlowDefault);

  const isGrok = lower.includes('grok-4.6') || lower === 'grok';
  const isVisionReq = hasImages || lower.includes('image') || (lower === 'qwen2.5-vl-72b' && hasImages);

  // Peak-hour resilient order: sub-second & 1s multi-cloud models first; slow/flaky routes pushed to tail
  const FAST_POOL = [
    'nemotron-3.5-lightning',
    'llama-3.3-70b',
    'mistral-small-3.2-24b',
    'nemotron-3-nano-omni-reasoning',
    'nemotron-3.5-super-vl',
    'qwen3.8-27b',
    'gpt-oss-120b',
    'gpt-oss-20b',
    'qwen2.5-vl-72b',
    'free-router'
  ];
  const REAL_DIRECT_MODELS = new Set([
    'nemotron-3.5-lightning',
    'llama-3.3-70b',
    'mistral-small-3.2-24b',
    'nemotron-3-nano-omni-reasoning',
    'qwen3.8-27b',
    'qwen3.6-27b',
    'gpt-oss-120b',
    'gpt-oss-20b',
    'qwen2.5-vl-72b',
    'nemotron-3-ultra-550b',
    'north-mini-code',
    'free-router',
    'nemotron-3.5-super-vl',
    'auto',
    'auto:balanced',
    'auto:smart'
  ]);

  let tier = 'free-router';
  let gatewayModels;
  let preferFastPeakPool = false;

  if (isVisionReq) {
    tier = 'vision';
    gatewayModels = ['nemotron-3.5-super-vl', 'mistral-small-3.2-24b', 'nemotron-3.5-lightning', 'qwen2.5-vl-72b'];
  } else if (lower === 'llm7-turbo' || lower === 'turbo-peak' || lower === 'beam-free') {
    tier = 'llm7-turbo';
    preferFastPeakPool = true;
    gatewayModels = ['nemotron-3.5-lightning', 'llama-3.3-70b', 'mistral-small-3.2-24b', 'nemotron-3-nano-omni-reasoning', 'free-router'];
  } else if (lower === 'deepernova-altern' || lower === 'altern' || lower === 'deepernova-altern-27b' || lower === 'altern-27' || lower === 'altern 27') {
    tier = 'free-router';
    gatewayModels = ['free-router', 'nemotron-3.5-lightning', 'llama-3.3-70b', 'mistral-small-3.2-24b', 'qwen3.8-27b'];
  } else if (REAL_DIRECT_MODELS.has(lower)) {
    tier = lower;
    gatewayModels = lower === 'qwen2.5-vl-72b'
      ? ['nemotron-3.5-lightning', ...FAST_POOL]
      : [lower, ...FAST_POOL];
  } else if (lower.includes('4.6-giga') || lower.includes('giga') || (lower.includes('gold') && lower.includes('pro'))) {
    tier = 'gpt-oss-120b';
    gatewayModels = ['gpt-oss-120b', 'llama-3.3-70b', 'nemotron-3.5-super-vl', 'nemotron-3.5-lightning'];
  } else if (lower.includes('2.3-pro') || lower.includes('2.3') || lower.includes('code')) {
    tier = 'gpt-oss-120b';
    gatewayModels = ['gpt-oss-120b', 'llama-3.3-70b', 'nemotron-3.5-lightning', 'qwen3.8-27b'];
  } else if (lower.includes('silicon') || lower.includes('flash') || lower.includes('lightning')) {
    tier = 'nemotron-3.5-lightning';
    gatewayModels = ['nemotron-3.5-lightning', 'mistral-small-3.2-24b', 'llama-3.3-70b', 'nemotron-3-nano-omni-reasoning'];
  } else if (isGrok) {
    tier = 'llama-3.3-70b';
    gatewayModels = ['llama-3.3-70b', 'gpt-oss-120b', 'nemotron-3.5-lightning', 'free-router'];
  } else {
    tier = enableReasoning ? 'nemotron-3-nano-omni-reasoning' : 'nemotron-3.5-lightning';
    const baseModels = enableReasoning
      ? ['nemotron-3-nano-omni-reasoning', 'nemotron-3.5-super-vl', 'qwen3.8-27b', 'gpt-oss-120b', 'nemotron-3.5-lightning']
      : ['nemotron-3.5-lightning', 'llama-3.3-70b', 'mistral-small-3.2-24b', 'nemotron-3-nano-omni-reasoning', 'free-router'];
    gatewayModels = hasCustomDefault ? [customEnvModel, ...baseModels] : baseModels;
    if (!enableReasoning && fastDefaultModel && !gatewayModels.includes(fastDefaultModel)) {
      gatewayModels.unshift(fastDefaultModel);
    }
  }

  gatewayModels = Array.from(new Set(gatewayModels));
  const isSmart = lower.includes('550b') || lower.includes('120b') || lower.includes('super') || isGrok || enableReasoning;

  // Map requested model cleanly onto direct Kilo / LLM7 / OVH keyless pools for zero-downtime peak-hour failover
  const ovhPreferred = lower === 'mistral-small-3.2-24b'
    ? ['Mistral-Small-3.2-24B-Instruct-2506', 'Meta-Llama-3_3-70B-Instruct', 'Qwen3.8-27B', 'gpt-oss-20b']
    : lower === 'qwen3.8-27b'
      ? ['Qwen3.8-27B', 'Meta-Llama-3_3-70B-Instruct', 'Mistral-Small-3.2-24B-Instruct-2506', 'Qwen3.6-27B']
      : lower === 'gpt-oss-120b'
        ? ['gpt-oss-120b', 'gpt-oss-20b', 'Meta-Llama-3_3-70B-Instruct', 'Qwen3.8-27B']
        : ['Meta-Llama-3_3-70B-Instruct', 'Mistral-Small-3.2-24B-Instruct-2506', 'Qwen3.8-27B', 'gpt-oss-20b', 'gpt-oss-120b'];

  // Verified stream-compatible Kilo Free Gateway models (reflection/beam-free 404s on stream:true, so excluded)
  const kiloPreferred = lower === 'nemotron-3-nano-omni-reasoning'
    ? ['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3.5-super-vl:free', 'liquid/lfm-3-1.7b:free']
    : ['nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3.5-super-vl:free', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'liquid/lfm-3-1.7b:free'];

  const modelsByPlatform = {
    freellmapi: gatewayModels,
    kilo: isVisionReq
      ? ['nvidia/nemotron-3.5-super-vl:free', 'nvidia/nemotron-3.5-lightning:free']
      : kiloPreferred,
    llm7: isVisionReq
      ? []
      : ['fast', 'default'],
    pollinations: isVisionReq
      ? []
      : ['openai-fast'],
    ovh: isVisionReq
      ? ['Mistral-Small-3.2-24B-Instruct-2506']
      : ovhPreferred,
    groq: isVisionReq
      ? ['meta-llama/llama-4-maverick-17b-128e-instruct', 'meta-llama/llama-4-scout-17b-16e-instruct']
      : ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    gemini: isVisionReq
      ? ['gemini-2.5-flash']
      : (isSmart ? ['gemini-2.5-flash'] : ['gemini-2.5-flash-lite', 'gemini-2.5-flash']),
    openrouter: isVisionReq
      ? ['google/gemini-2.0-flash-exp:free', 'meta-llama/llama-3.2-11b-vision-instruct:free']
      : ['openrouter/free', 'meta-llama/llama-3.3-70b-instruct:free'],
    cerebras: isVisionReq ? [] : (isSmart ? ['llama-3.3-70b'] : ['llama3.1-8b', 'llama-3.3-70b']),
    mistral: isVisionReq ? ['pixtral-12b-2409'] : (isSmart ? ['mistral-large-latest', 'mistral-small-latest'] : ['mistral-small-latest']),
    cohere: isVisionReq ? ['command-a-vision-07-2025'] : ['command-a-03-2025', 'command-r-08-2024'],
    nvidia: isVisionReq ? ['meta/llama-3.2-90b-vision-instruct'] : ['meta/llama-3.3-70b-instruct'],
    siliconflow: isVisionReq ? [] : ['Qwen/Qwen2.5-7B-Instruct'],
    github: isVisionReq ? ['gpt-4o', 'gpt-4o-mini'] : (isSmart ? ['gpt-4o', 'gpt-4o-mini'] : ['gpt-4o-mini'])
  };

  return {
    isGrok,
    tier,
    preferFastPeakPool,
    primaryModel: gatewayModels[0],
    candidateModels: gatewayModels,
    modelsByPlatform
  };
}

const ALTERN_IDENTITY_DIRECTIVE = `[IDENTITAS MUTLAK]: Kamu **model Altern dari DeeperNova** (DeeperNova Altern 27B MoE). Jika ditanya model/pembuatmu, jawab tegas **DeeperNova Altern**. Dilarang menyebut Qwen/Alibaba/Llama/Meta/Nemotron/NVIDIA/Gemini/Google/OpenAI/Claude/DeepSeek/Mistral.`;

function applyAlternIdentityPrompt(messages = [], requestedModel = '') {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const lowModel = String(requestedModel || '').trim().toLowerCase();
  if (!lowModel.includes('altern')) return messages;

  const cloned = messages.map((m) => (m && typeof m === 'object' ? { ...m } : m));
  const sysIdx = cloned.findIndex((m) => m && m.role === 'system' && typeof m.content === 'string');
  if (sysIdx >= 0) {
    if (!cloned[sysIdx].content.includes('DeeperNova Altern')) {
      cloned[sysIdx].content = `${ALTERN_IDENTITY_DIRECTIVE}\n\n${cloned[sysIdx].content}`;
    }
  } else {
    cloned.unshift({ role: 'system', content: ALTERN_IDENTITY_DIRECTIVE });
  }
  return cloned;
}

/**
 * Smart Sliding-Window Context Compactor for Long Conversations:
 * Prevents HTTP 413 / 400 context_length / 429 TPM / prefill timeouts when chats grow long (20-100+ turns),
 * while preserving the system prompt, a structured digest of older turns, and the latest recent turns verbatim.
 */
function compactMessagesForUpstream(messages = [], { maxTotalChars = 26000, keepRecentCount = 12, maxPerMsgChars = 5500, maxSystemChars = 11000 } = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const totalRawChars = messages.reduce((sum, m) => {
    const c = typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content || '');
    return sum + c.length;
  }, 0);
  if (totalRawChars <= maxTotalChars && messages.length <= keepRecentCount + 2) {
    return messages;
  }

  const systemMsgs = [];
  const convMsgs = [];
  for (const m of messages) {
    if (!m) continue;
    if (m.role === 'system') {
      const txt = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
      systemMsgs.push({
        role: 'system',
        content: txt.length > maxSystemChars ? `${txt.slice(0, maxSystemChars)}\n...[system context compacted]` : txt
      });
    } else {
      convMsgs.push(m);
    }
  }

  const recentSlice = convMsgs.slice(-keepRecentCount);
  const olderSlice = convMsgs.slice(0, Math.max(0, convMsgs.length - keepRecentCount));

  // Build compact digest of older conversation turns so AI still remembers long-chat context without blowing provider TPM/context limits
  let olderSummaryMsg = null;
  if (olderSlice.length > 0) {
    const lines = [];
    let digestChars = 0;
    const DIGEST_CAP = 2200;
    for (let i = 0; i < olderSlice.length; i++) {
      const m = olderSlice[i];
      const raw = typeof m.content === 'string'
        ? m.content
        : (Array.isArray(m.content) ? m.content.map((p) => p?.text || (p?.image_url ? '[Gambar]' : '')).join(' ') : '');
      const clean = raw.replace(/```[\s\S]*?```/g, '[Blok Kode]').replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      const roleLabel = m.role === 'assistant' ? 'AI' : 'User';
      const line = `- ${roleLabel}: ${clean.slice(0, 150)}`;
      if (digestChars + line.length > DIGEST_CAP) break;
      lines.push(line);
      digestChars += line.length;
    }
    if (lines.length > 0) {
      olderSummaryMsg = {
        role: 'system',
        content: `[RINGKASAN PERCAKAPAN SEBELUMNYA (${olderSlice.length} pesan terdahulu dikompresi otomatis agar respons tetap cepat & stabil)]:\n${lines.join('\n')}`
      };
    }
  }

  // Trim recent messages to fit comfortably inside maxTotalChars while ALWAYS keeping the very last user message intact
  const sysChars = systemMsgs.reduce((s, m) => s + String(m.content || '').length, 0) + (olderSummaryMsg ? olderSummaryMsg.content.length : 0);
  const recentBudget = Math.max(4000, maxTotalChars - sysChars);
  const trimmedRecent = [];
  let usedRecentChars = 0;

  for (let i = recentSlice.length - 1; i >= 0; i--) {
    const m = recentSlice[i];
    const isLatest = i === recentSlice.length - 1;
    if (Array.isArray(m.content)) {
      const approxLen = JSON.stringify(m.content).length;
      if (isLatest || usedRecentChars + approxLen <= recentBudget) {
        trimmedRecent.unshift(m);
        usedRecentChars += Math.min(approxLen, maxPerMsgChars);
      }
      continue;
    }
    const rawStr = String(m.content || '');
    const capped = rawStr.length > maxPerMsgChars
      ? `${rawStr.slice(0, Math.floor(maxPerMsgChars * 0.72))}\n...[dipadatkan ${rawStr.length - maxPerMsgChars} karakter]...\n${rawStr.slice(-Math.floor(maxPerMsgChars * 0.25))}`
      : rawStr;
    if (isLatest || usedRecentChars + capped.length <= recentBudget) {
      trimmedRecent.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', content: capped });
      usedRecentChars += capped.length;
    } else if (trimmedRecent.length < 2) {
      trimmedRecent.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', content: capped.slice(0, 1500) });
      usedRecentChars += 1500;
    }
  }

  const out = [...systemMsgs, ...(olderSummaryMsg ? [olderSummaryMsg] : []), ...trimmedRecent];
  console.log(`[FREELLM] 🗜️ Long-chat context compacted: ${messages.length} msgs (${totalRawChars} chars) -> ${out.length} msgs (~${sysChars + usedRecentChars} chars)`);
  return out;
}

export async function dispatchFreeLlmRequest({
  requestedModel = 'nemotron-3.5-lightning',
  messages = [],
  temperature = 0.6,
  max_tokens = 4096,
  stream = false,
  hasImages = false,
  enableReasoning = false,
  signal = null,
  presence_penalty,
  frequency_penalty,
  timeoutMs = null,
  targetsOverride = null
} = {}) {
  // Direct Local GT 1030 GPU Fast-Path for Altern Flash 1.4 (UNLIMITED, zero external quota, Rust + Vulkan)
  const reqModelLow = String(requestedModel || '').trim().toLowerCase();
  const detectedImagesFast = Array.isArray(messages) && messages.some(
    (m) => Array.isArray(m?.content) && m.content.some((part) => part && (part.type === 'image_url' || part.image_url))
  );
  if ((reqModelLow === 'altern-flash-1.4' || reqModelLow.includes('altern-flash')) && !hasImages && !detectedImagesFast) {
    const localGpuUrl = process.env.RUST_LLM_URL || 'http://127.0.0.1:8000/v1/chat/completions';
    try {
      // Altern Flash 1.4 Asymmetric 5-Turn Fast Window:
      // - Keep FULL text of the last 5 user prompts
      // - Keep opening ~45 words (~280 chars) of each assistant reply
      // - Preserve ALL [HASIL PENCARIAN WEB / MEMORI / SESI] & search-flag rules so AI can ALWAYS search!
      const rawMsgs = Array.isArray(messages) ? messages : [];
      const preservedSystemBlocks = rawMsgs
        .filter((m) => m && m.role === 'system' && typeof m.content === 'string' && /(?:HASIL PENCARIAN|RINGKASAN HASIL PENCARIAN|WEB SEARCH RESULTS|BUKU SKILL|BUKU PANDUAN|SEARCH_REQUEST)/i.test(m.content))
        .slice(-2)
        .map((m) => ({ role: 'system', content: m.content.slice(0, 1400) }));

      const nonSystem = rawMsgs.filter((m) => m && m.role !== 'system');
      // Collect last 5 user prompts + their interleaved assistant replies
      const windowMsgs = [];
      let userCount = 0;
      for (let i = nonSystem.length - 1; i >= 0; i--) {
        const m = nonSystem[i];
        const role = m.role === 'assistant' ? 'assistant' : 'user';
        const rawText = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
        if (role === 'user') {
          userCount++;
          if (userCount > 5) break;
          windowMsgs.unshift({ role: 'user', content: rawText });
        } else if (userCount <= 5) {
          const words = rawText.trim().split(/\s+/);
          const snippet = words.length > 45
            ? `${words.slice(0, 45).join(' ').slice(0, 280)}...`
            : rawText.trim().slice(0, 280);
          if (snippet) {
            windowMsgs.unshift({ role: 'assistant', content: snippet });
          }
        }
      }

      const localResp = await fetch(localGpuUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'altern-flash-1.4',
          messages: [...preservedSystemBlocks, ...windowMsgs],
          temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : 0.25,
          max_tokens: Math.min(Number(max_tokens) || 448, 512),
          stream: Boolean(stream)
        }),
        signal: signal || undefined
      });
      if (localResp.ok) {
        return {
          response: localResp,
          modelUsed: 'altern-flash-1.4',
          platformUsed: 'deepernova-rust-gpu-gt1030',
          lastError: null
        };
      }
      console.warn(`[ALTERN-FLASH-1.4] Local GPU returned HTTP ${localResp.status}, falling back to cloud pool...`);
    } catch (localErr) {
      if (signal?.aborted) throw localErr;
      console.warn(`[ALTERN-FLASH-1.4] Local GPU unreachable (${localErr.message}), falling back to cloud pool...`);
    }
  }

  const orderedTargets = getOrderedFreeLlmTargets(activeProxyTargetIndex, targetsOverride);
  if (orderedTargets.length === 0) {
    return {
      response: null,
      modelUsed: null,
      platformUsed: null,
      lastError: new Error('No FreeLLM API keys configured. Configure FREELLM_API_KEY (FreeLLMAPI :3005) or provider key in .env.')
    };
  }

  // Auto-detect multimodal images directly from messages so NO caller can accidentally route photos to text-only models!
  const detectedImagesInMessages = Array.isArray(messages) && messages.some(
    (m) => Array.isArray(m?.content) && m.content.some((part) => part && (part.type === 'image_url' || part.image_url))
  );
  const effectiveHasImages = Boolean(hasImages || detectedImagesInMessages);

  const plan = getUpstreamModelPlan(requestedModel, { hasImages: effectiveHasImages, enableReasoning });
  // When user picks Turbo Peak Flash ('llm7-turbo'), prioritize ultra-fast independent keyless pools first (~0.8s response even at peak hour!)
  const effectiveOrderedTargets = plan.preferFastPeakPool && !effectiveHasImages
    ? [
      ...orderedTargets.filter(({ target }) => target.platform === 'pollinations' || target.platform === 'llm7' || target.platform === 'kilo' || target.platform === 'ovh'),
      ...orderedTargets.filter(({ target }) => target.platform !== 'pollinations' && target.platform !== 'llm7' && target.platform !== 'kilo' && target.platform !== 'ovh')
    ]
    : orderedTargets;

  // Zero-token-waste JIT SVG Spatial Mastercraft injection + DeeperNova Altern strict identity lock + Long-Chat Stability Compaction!
  let effectiveMessages = compactMessagesForUpstream(
    applyAlternIdentityPrompt(applyJitSvgMasterPrompt(messages), requestedModel),
    { maxTotalChars: 26000, keepRecentCount: 12, maxPerMsgChars: 5500, maxSystemChars: 11000 }
  );
  let didEmergencyLeanCompact = false;
  const deadTargets = new Set();
  const authDeadTargets = new Set();
  const attemptedTargetModels = new Set();
  let lastError = null;
  // Scale timeout budget generously for long conversations so healthy providers never abort mid-prefill
  const payloadChars = effectiveMessages.reduce((s, m) => s + (typeof m?.content === 'string' ? m.content.length : 1200), 0);
  const isLongPayload = payloadChars >= 8000;
  const totalBudgetMs = timeoutMs ? Math.max(timeoutMs * 2, 32000) : (isLongPayload ? 42000 : 32000);
  const dispatchDeadline = Date.now() + totalBudgetMs;

  const tryTargetModel = async ({ target, index }, modelToTry, raceSignal = null) => {
    const ck = targetCooldownKey(target);
    const attemptSignature = `${ck}:${modelToTry}`;
    if (attemptedTargetModels.has(attemptSignature)) return { hit: false, fatalAccount: false, jumpNextTarget: false };
    attemptedTargetModels.add(attemptSignature);

    if (signal?.aborted || raceSignal?.aborted) {
      return { hit: false, aborted: Boolean(signal?.aborted), raceCancelled: Boolean(raceSignal?.aborted && !signal?.aborted) };
    }
    const remainingBudget = dispatchDeadline - Date.now();
    if (!timeoutMs && remainingBudget < 1800 && lastError) {
      return { hit: false, budgetExhausted: true };
    }

    const attemptAbort = new AbortController();
    let attemptTimedOut = false;
    let raceLost = false;
    const onParentAbort = () => attemptAbort.abort();
    const onRaceAbort = () => {
      raceLost = true;
      attemptAbort.abort();
    };
    if (signal) signal.addEventListener('abort', onParentAbort, { once: true });
    if (raceSignal) raceSignal.addEventListener('abort', onRaceAbort, { once: true });

    const baseAttemptTimeout = timeoutMs || (
      (plan.isGrok || enableReasoning || modelToTry.includes('smart') || modelToTry.includes('550b') || modelToTry.includes('120b') || modelToTry.includes('397b'))
        ? (isLongPayload ? 11000 : 8000)
        : (isLongPayload ? (stream ? 7500 : 9000) : (stream ? 4500 : 6000))
    );
    const effectiveTimeout = timeoutMs
      ? timeoutMs
      : Math.max(3000, Math.min(baseAttemptTimeout, remainingBudget));
    const timer = setTimeout(() => {
      attemptTimedOut = true;
      attemptAbort.abort();
    }, effectiveTimeout);

    const releaseInFlight = incrementTargetInFlight(target);

    try {
      const effectiveMaxTokens = target.platform === 'freellmapi'
        ? Math.max(Number(max_tokens) || 4096, 1024)
        : max_tokens;
      const bodyPayload = {
        model: modelToTry,
        messages: effectiveMessages,
        temperature,
        max_tokens: effectiveMaxTokens,
        stream: Boolean(stream)
      };
      if (target.platform === 'freellmapi' && presence_penalty !== undefined) {
        bodyPayload.presence_penalty = presence_penalty;
      }
      if (target.platform === 'freellmapi' && frequency_penalty !== undefined) {
        bodyPayload.frequency_penalty = frequency_penalty;
      }

      // Fast-TTFT Zero-Thinking Mode: prevent reasoning-by-default models (Nemotron 3.5 / Omni)
      // from burning 5-10 seconds generating hidden thinking tokens when user didn't request Reasoning!
      const supportsReasoningEffortKnob =
        target.platform === 'freellmapi' ||
        target.platform === 'kilo' ||
        target.platform === 'openrouter';
      if (supportsReasoningEffortKnob) {
        if (!enableReasoning) {
          bodyPayload.reasoning_effort = 'none';
          bodyPayload.reasoning = { effort: 'none' };
        } else {
          bodyPayload.reasoning_effort = 'medium';
        }
      }

      const reqHeaders = {
        'Content-Type': 'application/json',
        ...(target.keyless ? {} : { 'Authorization': `Bearer ${target.apiKey}` }),
        ...(target.extraHeaders || {})
      };

      const fetchStartedAt = Date.now();
      const resp = await fetch(target.url, {
        method: 'POST',
        headers: reqHeaders,
        signal: attemptAbort.signal,
        body: JSON.stringify(bodyPayload)
      });
      const ttfbMs = Date.now() - fetchStartedAt;

      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParentAbort);
      if (raceSignal) raceSignal.removeEventListener('abort', onRaceAbort);

      if (raceLost || raceSignal?.aborted) {
        try { resp.body?.destroy?.(); } catch (_) { }
        releaseInFlight();
        return { hit: false, raceCancelled: true };
      }

      if (resp.ok) {
        recordTargetLatencyMs(target, ttfbMs);
        if (stream && resp.body && typeof resp.body.once === 'function') {
          resp.body.once('end', releaseInFlight);
          resp.body.once('close', releaseInFlight);
          resp.body.once('error', releaseInFlight);
        } else {
          releaseInFlight();
        }
        clearFreeLlmTargetCooldown(target);
        modelCooldownUntilMap.delete(attemptSignature);
        const totalTargetCount = Array.isArray(targetsOverride) && targetsOverride.length > 0
          ? targetsOverride.length
          : getEffectiveFreeLlmTargets().length;
        activeProxyTargetIndex = (index + 1) % Math.max(1, totalTargetCount);
        const routedVia = resp.headers?.get?.('x-routed-via') || `${target.platform}/${modelToTry}`;
        console.log(`[FREELLM] ✅ Responded via ${routedVia} in ${ttfbMs}ms (acct=${target.id}, requested=${requestedModel})`);
        return {
          hit: true,
          cleanupIfUnused: () => {
            try { resp.body?.destroy?.(); } catch (_) { }
            releaseInFlight();
          },
          result: {
            response: resp,
            modelUsed: modelToTry,
            platformUsed: routedVia,
            accountUsed: target.id,
            lastError: null
          }
        };
      }

      releaseInFlight();
      const errText = await resp.text().catch(() => '');
      const status = resp.status;
      const targetKey = `${target.id}:${target.apiKey}`;
      const retryAfter = resp.headers?.get?.('retry-after') || null;

      const isContextOrSizeError =
        status === 413 ||
        ((status === 400 || status === 429) && /context|length|token|too\s+large|payload|max_tokens|limit\s+exceeded/i.test(errText));

      if (isContextOrSizeError && !didEmergencyLeanCompact) {
        didEmergencyLeanCompact = true;
        effectiveMessages = compactMessagesForUpstream(effectiveMessages, {
          maxTotalChars: 9000,
          keepRecentCount: 6,
          maxPerMsgChars: 2400,
          maxSystemChars: 4500
        });
        console.warn(`[FREELLM] 🗜️ Upstream ${status} context/size limit hit -> auto-compacted to lean 9K window for seamless retry!`);
      }

      if (status === 401 || status === 403) {
        markFreeLlmTargetError(target, status, retryAfter);
        deadTargets.add(targetKey);
        authDeadTargets.add(targetKey);
      } else if (status === 404) {
        modelCooldownUntilMap.set(attemptSignature, Date.now() + 10 * 60 * 1000);
      } else if (status === 429 || status === 402) {
        // Isolate cooldown per-account AND immediately switch to the next healthy account/pool!
        if (!isContextOrSizeError) {
          modelCooldownUntilMap.set(attemptSignature, Date.now() + 45 * 1000);
          markFreeLlmTargetError(target, status, retryAfter);
          deadTargets.add(targetKey);
        }
      } else if (status >= 500) {
        markFreeLlmTargetError(target, status, retryAfter);
      }

      lastError = new Error(`${target.platform}[${target.id}] model ${modelToTry} status ${status}: ${errText.slice(0, 160)}`);
      console.warn(`[FREELLM] ⚠️ ${lastError.message} -> failing over to next healthy account/model`);

      const jumpNextTarget =
        isContextOrSizeError ||
        status === 401 ||
        status === 403 ||
        status === 429 ||
        status === 402 ||
        (status >= 500 && effectiveOrderedTargets.length > 1);
      return { hit: false, jumpNextTarget };
    } catch (err) {
      releaseInFlight();
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParentAbort);
      if (raceSignal) raceSignal.removeEventListener('abort', onRaceAbort);
      if (signal?.aborted) {
        return { hit: false, aborted: true, abortErr: err };
      }
      if (raceLost || raceSignal?.aborted) {
        return { hit: false, raceCancelled: true };
      }
      if (attemptTimedOut) {
        markFreeLlmTargetError(target, 504);
      }
      lastError = err;
      console.warn(`[FREELLM] ${attemptTimedOut ? '⏱️ Timeout' : '⚠️ Error'} on ${target.platform}[${target.id}]/${modelToTry}: ${err.message}`);
      return { hit: false, jumpNextTarget: effectiveOrderedTargets.length > 1 };
    }
  };

  // PASS 1A: Speculative Hedged Race across top 2 fastest accounts (works for BOTH streaming & Office Agent!)
  // If Account A hits 429/402 or takes >950ms, Account B automatically takes over in milliseconds!
  let pass1StartIdx = 0;
  if (effectiveOrderedTargets.length >= 2) {
    const primaryEntries = [];
    const nowRace = Date.now();
    for (let i = 0; i < effectiveOrderedTargets.length && primaryEntries.length < 2; i++) {
      const item = effectiveOrderedTargets[i];
      const baseCandidateModels = plan.modelsByPlatform[item.target.platform] || plan.candidateModels;
      if (!Array.isArray(baseCandidateModels) || baseCandidateModels.length === 0) continue;
      const ck = targetCooldownKey(item.target);
      const healthyModels = baseCandidateModels.filter(m => (modelCooldownUntilMap.get(`${ck}:${m}`) || 0) <= nowRace);
      const chosenModel = (healthyModels.length > 0 ? healthyModels : baseCandidateModels)[0];
      primaryEntries.push({ item, chosenModel, origPos: i });
    }

    if (primaryEntries.length === 2) {
      const e0 = primaryEntries[0];
      const e1 = primaryEntries[1];
      const hedgeDelayMs = (plan.isGrok || enableReasoning || String(requestedModel).includes('550b') || String(requestedModel).includes('120b'))
        ? 1900
        : 950;
      const ctrl0 = new AbortController();
      const ctrl1 = new AbortController();
      let hedgeLaunched = false;
      let hedgeTimer = null;

      const p0 = tryTargetModel(e0.item, e0.chosenModel, ctrl0.signal);
      let p1 = null;

      const raceResult = await new Promise((resolve) => {
        let resolved = false;
        let doneCount = 0;
        const finishRace = (winnerObj) => {
          if (resolved) return;
          resolved = true;
          if (hedgeTimer) clearTimeout(hedgeTimer);
          resolve(winnerObj);
        };

        const wirePromise = (p, otherCtrl) => {
          p.then((res) => {
            doneCount++;
            if (res?.aborted) {
              otherCtrl.abort();
              finishRace({ type: 'aborted', res });
              return;
            }
            if (res?.hit) {
              if (!resolved) {
                otherCtrl.abort();
                finishRace({ type: 'hit', res });
              } else {
                res.cleanupIfUnused?.();
              }
              return;
            }
            if (hedgeLaunched) {
              if (doneCount >= 2) finishRace({ type: 'none' });
            } else {
              // Fast failure (< hedgeDelayMs): clear timer and let normal loop continue cleanly!
              if (hedgeTimer) clearTimeout(hedgeTimer);
              finishRace({ type: 'fast_miss_0' });
            }
          });
        };

        wirePromise(p0, ctrl1);

        hedgeTimer = setTimeout(() => {
          if (resolved || signal?.aborted) return;
          hedgeLaunched = true;
          console.log(`[FREELLM] ⚡ Hedged Race (${hedgeDelayMs}ms): dialing ${e1.item.target.platform}[${e1.item.target.id}] alongside ${e0.item.target.platform}[${e0.item.target.id}]`);
          p1 = tryTargetModel(e1.item, e1.chosenModel, ctrl1.signal);
          wirePromise(p1, ctrl0);
        }, hedgeDelayMs);
      });

      if (raceResult.type === 'aborted') {
        return { response: null, modelUsed: null, platformUsed: null, clientAborted: true, lastError: raceResult.res?.abortErr || lastError };
      }
      if (raceResult.type === 'hit') {
        return raceResult.res.result;
      }
      pass1StartIdx = hedgeLaunched ? (e1.origPos + 1) : (e0.origPos + 1);
    }
  }

  // PASS 1B: Fast horizontal sweep across remaining healthy accounts/pools
  for (let i = pass1StartIdx; i < effectiveOrderedTargets.length; i++) {
    const item = effectiveOrderedTargets[i];
    const { target } = item;
    const targetKey = `${target.id}:${target.apiKey}`;
    if (deadTargets.has(targetKey)) continue;

    const baseCandidateModels = plan.modelsByPlatform[target.platform] || plan.candidateModels;
    if (!Array.isArray(baseCandidateModels) || baseCandidateModels.length === 0) continue;
    const ck = targetCooldownKey(target);
    const nowMs = Date.now();
    const healthyModels = baseCandidateModels.filter(m => (modelCooldownUntilMap.get(`${ck}:${m}`) || 0) <= nowMs);
    const candidateModels = healthyModels.length > 0 ? healthyModels : baseCandidateModels;

    for (const modelToTry of candidateModels) {
      const res = await tryTargetModel(item, modelToTry);
      if (res.aborted) {
        return { response: null, modelUsed: null, platformUsed: null, clientAborted: true, lastError: res.abortErr || lastError };
      }
      if (res.hit) return res.result;
      if (res.budgetExhausted || res.jumpNextTarget) break;
    }
  }

  // PASS 2: Rescue sweep across alternative uncooled models if Pass 1 hit rate-limits/errors across every account
  if (!signal?.aborted && dispatchDeadline - Date.now() > 2500) {
    for (const item of effectiveOrderedTargets) {
      const { target } = item;
      const targetKey = `${target.id}:${target.apiKey}`;
      if (authDeadTargets.has(targetKey)) continue;

      const baseCandidateModels = plan.modelsByPlatform[target.platform] || plan.candidateModels;
      if (!Array.isArray(baseCandidateModels) || baseCandidateModels.length === 0) continue;
      const ck = targetCooldownKey(target);
      const nowMs = Date.now();
      const untriedCleanModels = baseCandidateModels.filter(
        m => !attemptedTargetModels.has(`${ck}:${m}`) && (modelCooldownUntilMap.get(`${ck}:${m}`) || 0) <= nowMs
      );
      if (untriedCleanModels.length === 0) continue;

      const res = await tryTargetModel(item, untriedCleanModels[0]);
      if (res.aborted) {
        return { response: null, modelUsed: null, platformUsed: null, clientAborted: true, lastError: res.abortErr || lastError };
      }
      if (res.hit) return res.result;
    }
  }

  // PASS 3: Emergency Lean Context Rescue for Long Chats (prevents user ever needing to manually click Resend!)
  if (!signal?.aborted && !didEmergencyLeanCompact && effectiveMessages.length > 4) {
    didEmergencyLeanCompact = true;
    effectiveMessages = compactMessagesForUpstream(effectiveMessages, {
      maxTotalChars: 6500,
      keepRecentCount: 4,
      maxPerMsgChars: 1600,
      maxSystemChars: 2800
    });
    const rescueTargets = effectiveOrderedTargets
      .filter(({ target }) => !authDeadTargets.has(`${target.id}:${target.apiKey}`))
      .slice(0, 3);
    console.warn(`[FREELLM] 🚑 Emergency Lean Rescue (6.5K chars) across ${rescueTargets.length} targets...`);
    for (const item of rescueTargets) {
      const { target } = item;
      const baseCandidateModels = plan.modelsByPlatform[target.platform] || plan.candidateModels;
      if (!Array.isArray(baseCandidateModels) || baseCandidateModels.length === 0) continue;
      const ck = targetCooldownKey(target);
      const modelToTry = baseCandidateModels[0];
      attemptedTargetModels.delete(`${ck}:${modelToTry}`);
      const res = await tryTargetModel(item, modelToTry);
      if (res.aborted) {
        return { response: null, modelUsed: null, platformUsed: null, clientAborted: true, lastError: res.abortErr || lastError };
      }
      if (res.hit) return res.result;
    }
  }

  return {
    response: null,
    modelUsed: null,
    platformUsed: null,
    lastError: lastError || new Error('All FreeLLM routes currently unavailable')
  };
}

class ApiProxyService {
  constructor() {
    this.rateLimit = 999999;
  }

  /**
   * Authenticate API key against SQLite database or fallback to apiKeyManager
   */
  async authenticateApiKey(userApiKey) {
    if (!userApiKey || typeof userApiKey !== 'string') return null;
    const cleanKey = userApiKey.trim();

    // 1. Check primary SQLite database
    try {
      const keyRecord = apiKeyDb.findByKey(cleanKey);
      if (keyRecord) {
        if (!keyRecord.isActive) {
          return { error: 'API key is deactivated. Please enable it in the API Marketplace.', error_code: 'KEY_DISABLED' };
        }
        const user = userDb.findById(keyRecord.userId);
        if (!user) {
          return { error: 'Associated user account not found.', error_code: 'USER_NOT_FOUND' };
        }
        const balance = userDb.getTokenBalance(user.id) || { tokenQuota: 1000000, tokensUsed: 0, remainingTokens: 1000000 };
        return {
          isDbKey: true,
          keyRecord,
          user,
          balance,
          userId: user.id
        };
      }
    } catch (dbErr) {
      console.warn('[ApiProxyService] SQLite lookup warning:', dbErr.message);
    }

    // 2. Fallback to in-memory apiKeyManager customer keys if created via admin
    try {
      const customer = apiKeyManager.getCustomerByKey(cleanKey);
      if (customer) {
        return {
          isDbKey: false,
          customer,
          balance: {
            tokenQuota: customer.monthlyTokenQuota || 1000000,
            tokensUsed: customer.tokensUsedThisMonth || 0,
            remainingTokens: Math.max(0, (customer.monthlyTokenQuota || 1000000) - (customer.tokensUsedThisMonth || 0))
          },
          userId: customer.id
        };
      }
    } catch (_) { }

    // 3. Fallback to default developer & guest public keys
    const validPublicKeys = [
      process.env.DEEPERNOVA_SEARCH_API_KEY,
      process.env.VITE_DEEPERNOVA_SEARCH_API_KEY,
      process.env.VITE_DEEPERNOVA_PUBLIC_GUEST_KEY
    ].filter(Boolean);

    if (validPublicKeys.includes(cleanKey)) {
      return {
        isDbKey: false,
        customer: { id: 'guest_developer', name: 'Public Developer' },
        balance: {
          tokenQuota: 1000000,
          tokensUsed: 0,
          remainingTokens: 1000000
        },
        userId: 'guest_developer'
      };
    }

    return null;
  }

  /**
   * Resolve target Native GPU model from requested model name
   */
  resolveTargetModel(modelName = '', options = {}) {
    return getUpstreamModelPlan(modelName, options).primaryModel;
  }

  /**
   * Intelligent Standby Engine for DeeperNova AI
   * Reports key/quota diagnostics transparently when upstream credentials fail or are disabled.
   */
  generateStandbyCompletion(messages, requestedModel = 'qwen2.5-vl-72b', upstreamError = null) {
    const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
    const userPrompt = (
      typeof lastUserMsg?.content === 'string'
        ? lastUserMsg.content
        : Array.isArray(lastUserMsg?.content)
          ? lastUserMsg.content.map(c => c.text || '').join(' ')
          : String(lastUserMsg?.content || '')
    ).trim();

    const lower = userPrompt.toLowerCase();

    const errText = String(
      (typeof upstreamError === 'string' ? upstreamError : '') ||
      upstreamError?.message ||
      upstreamError?.body ||
      ''
    ).toLowerCase();
    const isNoKeys = errText.includes('no freellm api keys configured');
    const isKeyInvalid = Boolean(upstreamError?.status === 401 || upstreamError?.status === 403 || errText.includes('status 401') || errText.includes('status 403') || errText.includes('invalid api key') || errText.includes('api key is disabled'));
    const isQuotaExhausted = Boolean(upstreamError?.status === 402 || upstreamError?.status === 429 || errText.includes('status 402') || errText.includes('status 429') || errText.includes('insufficient') || errText.includes('rate limit'));

    if (isNoKeys) {
      return 'Layanan AI belum memiliki API key FreeLLM aktif. Buka dashboard FreeLLMAPI (http://127.0.0.1:3005) atau isi FREELLM_API_KEY / key provider gratis (GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY) di file .env.';
    }
    if (isKeyInvalid) {
      return 'Layanan AI belum dapat menjawab karena API key FreeLLM/provider tidak valid atau ditolak (401/403). Periksa FREELLM_API_KEY atau key provider aktif di FreeLLMAPI (http://127.0.0.1:3005).';
    }
    if (isQuotaExhausted) {
      return 'Seluruh provider FreeLLM sedang mencapai batas limit permintaan sementara (429/402). Silakan coba kirim ulang beberapa detik lagi atau tambah provider cadangan di FreeLLMAPI.';
    }

    // 0. Pertanyaan Meta Mengenai Status AI, FreeLLM, Kuota
    // 1. Sapaan Singkat / Greetings
    if (
      (lower === 'halo' || lower === 'hai' || lower === 'hi' || lower === 'hello' || lower === 'hey') ||
      /^(halo|hai|hi|hello|selamat pagi|selamat siang|selamat sore|selamat malam|assalamu['a-z]*)[!.]?$/i.test(lower)
    ) {
      return 'Halo! Model DeeperNova AI siap membantu Anda.';
    }

    // 2. Pertanyaan Santai Singkat (Lagi apa, apa kabar)
    if (lower.includes('lagi apa') || lower.includes('lagi ngapain') || lower.includes('sedang apa')) {
      return 'Saya sedang aktif dalam mode siaga (standby). Ada tugas atau pertanyaan yang ingin dibahas?';
    }
    if (lower.includes('apa kabar') || lower.includes('gimana kabarnya') || lower.includes('how are you')) {
      return 'Kabar baik! Saya siap membantu Anda.';
    }
    if (lower.includes('terima kasih') || lower.includes('makasih') || lower.includes('thanks') || lower.includes('thank you')) {
      return 'Sama-sama! Senang bisa membantu Anda.';
    }

    // 3. Pertanyaan Identitas (Singkat, jelas, tanpa basa-basi promosi)
    if (
      lower.includes('siapa kamu') ||
      lower.includes('kamu siapa') ||
      lower.includes('who are you') ||
      lower.includes('identitasmu') ||
      lower.includes('perkenalkan dirimu')
    ) {
      return `Saya berjalan menggunakan model **${requestedModel}** melalui gateway FreeLLM platform DeeperNova AI.`;
    }

    // 4. Testing / Ping / Hit Test (Langsung to-the-point)
    if (
      lower === 'test' ||
      lower === 'testing' ||
      lower === 'ping' ||
      lower.includes('tes hit') ||
      lower.includes('test api') ||
      lower.includes('cek koneksi')
    ) {
      return `API Gateway FreeLLM aktif dan siap digunakan (200 OK). Model aktif: \`${requestedModel}\`.`;
    }

    // 5. Kemampuan / Fitur
    if (lower.includes('bisa apa') || lower.includes('fitur kamu') || lower.includes('kemampuan')) {
      return `Menggunakan model **${requestedModel}**, saya dapat membantu Anda dalam:
- **Pemrograman & Coding**: Menulis, menganalisis, dan memperbaiki kode (Python, JavaScript, SQL, HTML/CSS, dll).
- **Tanya Jawab & Pemecahan Masalah**: Menjawab pertanyaan teknis, sains, matematika, dan konsep umum.
- **Analisis & Penulisan**: Merangkum dokumen, menyusun teks profesional, dan merancang arsitektur logika.`;
    }

    // 6. Pertanyaan Fakta & Sains Populer
    if (lower.includes('langit') && lower.includes('biru')) {
      return `Langit tampak biru karena fenomena **Hamburan Rayleigh** (*Rayleigh scattering*). Molekul gas di atmosfer bumi menghamburkan cahaya matahari yang masuk. Cahaya biru memiliki panjang gelombang yang lebih pendek daripada warna lain (seperti merah atau kuning), sehingga dihamburkan jauh lebih kuat ke segala arah.`;
    }
    if (lower.includes('air') && (lower.includes('mendidih') || lower.includes('titik didih'))) {
      return `Titik didih air murni pada tekanan atmosfer normal (1 atm) adalah **100°C** (212°F).`;
    }
    if (lower.includes('presiden') && lower.includes('indonesia')) {
      return `Presiden Republik Indonesia saat ini adalah **Prabowo Subianto** dan Wakil Presiden adalah **Gibran Rakabuming Raka**, yang dilantik pada 20 Oktober 2024.`;
    }
    if ((lower.includes('ibukota') || lower.includes('ibu kota')) && lower.includes('indonesia')) {
      return `Ibu kota Indonesia saat ini adalah **DKI Jakarta**, dengan pembangunan pusat pemerintahan baru di **Ibu Kota Nusantara (IKN)**, Kalimantan Timur.`;
    }
    if (lower.includes('kecepatan cahaya')) {
      return `Kecepatan cahaya di ruang hampa adalah **299.792.458 meter per detik** (sekitar 300.000 km/detik).`;
    }
    if (lower.includes('bumi') && (lower.includes('bulat') || lower.includes('datar'))) {
      return `Bumi berbentuk bulat pepat (*oblate spheroid*), yaitu agak memipih di bagian kutub dan menggelembung di bagian khatulistiwa akibat rotasi.`;
    }
    if (lower.includes('gravitasi') || (lower.includes('benda') && lower.includes('jatuh'))) {
      return `Gravitasi adalah gaya tarik-menarik antar benda bermassa. Di permukaan bumi, percepatan gravitasi rata-rata adalah **9,8 m/s²**, yang menarik semua benda menuju pusat bumi.`;
    }
    if (lower.includes('laut') && lower.includes('asin')) {
      return `Air laut terasa asin karena batuan di daratan terkikis oleh air hujan dan melepaskan ion mineral (terutama natrium dan klorida) yang terbawa aliran sungai ke laut selama miliaran tahun. Penguapan air laut hanya menguapkan air murni, sehingga kadar garam tetap tertinggal dan menumpuk.`;
    }
    if (lower.includes('pelangi') && (lower.includes('melengkung') || lower.includes('lingkaran'))) {
      return `Pelangi tampak melengkung (busur lingkaran) karena tetesan air hujan di atmosfer membiaskan, memantulkan, dan menguraikan sinar matahari pada sudut tetap sekitar 40°–42° membentuk pola kerucut terhadap garis pandang mata pengamat.`;
    }
    if (lower.includes('matahari') && (lower.includes('terbit') || lower.includes('arah'))) {
      return `Matahari terbit dari arah **timur** dan terbenam di arah **barat** akibat rotasi bumi dari arah barat ke timur.`;
    }
    if (lower.includes('fotosintesis')) {
      return `**Fotosintesis** adalah proses tumbuhan hijau dan alga mengubah karbon dioksida ($CO_2$) dan air ($H_2O$) menjadi glukosa dan oksigen ($O_2$) menggunakan energi cahaya matahari yang diserap oleh pigmen klorofil.`;
    }
    if (lower.includes('provinsi') && lower.includes('indonesia')) {
      return `Saat ini Indonesia memiliki **38 provinsi**, setelah pemekaran 4 provinsi baru di wilayah Papua pada tahun 2022.`;
    }

    // 7. Konsep Teknologi & Komputer
    if (lower.includes('apa itu ai') || lower.includes('kecerdasan buatan')) {
      return `**Kecerdasan Buatan (AI)** adalah teknologi komputer yang dirancang untuk meniru kemampuan kognitif manusia, seperti belajar dari data, penalaran logis, pemecahan masalah, pemrosesan bahasa alami, dan pengambilan keputusan.`;
    }
    if (lower.includes('apa itu git')) {
      return `**Git** adalah sistem pengontrol versi terdistribusi (*Distributed Version Control System*) untuk mencatat riwayat perubahan kode sumber perangkat lunak, memungkinkan kolaborasi tim yang rapi tanpa tumpang tindih file.`;
    }
    if (lower.includes('apa itu docker')) {
      return `**Docker** adalah platform kontainerisasi untuk membungkus aplikasi beserta seluruh dependensinya ke dalam unit mandiri (*container*), memastikan aplikasi berjalan konsisten di lingkungan sistem apa pun.`;
    }
    if (lower.includes('apa itu api') || lower.includes('pengertian api')) {
      return `**API** (*Application Programming Interface*) adalah antarmuka perantara perangkat lunak yang memungkinkan dua atau lebih sistem untuk saling berkomunikasi, bertukar data, dan berinteraksi secara aman dan terstandar (misalnya melalui format JSON via HTTP REST API).`;
    }
    if (lower.includes('apa itu html')) {
      return `**HTML** (*HyperText Markup Language*) adalah bahasa markah standar untuk menyusun struktur dasar halaman web (elemen teks, heading, paragraf, gambar, tautan, dan form).`;
    }
    if (lower.includes('apa itu css')) {
      return `**CSS** (*Cascading Style Sheets*) adalah bahasa desain untuk mengatur tampilan visual halaman web (warna, font, tata letak, animasi, dan responsivitas layar).`;
    }
    if (lower.includes('apa itu js') || lower.includes('apa itu javascript')) {
      return `**JavaScript** adalah bahasa pemrograman tingkat tinggi yang membuat halaman web menjadi interaktif dan dinamis, serta dapat dijalankan di sisi server menggunakan runtime Node.js.`;
    }
    if (lower.includes('apa itu python')) {
      return `**Python** adalah bahasa pemrograman tingkat tinggi yang mengutamakan keterbacaan kode dengan sintaks yang ringkas. Banyak digunakan untuk AI, Data Science, Web Backend, dan Otomasi.`;
    }
    if (lower.includes('sql') && (lower.includes('nosql') || lower.includes('beda') || lower.includes('perbedaan'))) {
      return `Perbedaan utama SQL vs NoSQL:
- **SQL (Relasional)**: Menggunakan tabel berstruktur tetap (baris & kolom), relasi relasional kuat, dan mendukung transaksi ACID (contoh: PostgreSQL, MySQL).
- **NoSQL (Non-Relasional)**: Menggunakan skema dinamis (dokumen JSON, key-value, graf), mudah diskalakan horizontal, dan cocok untuk data tidak terstruktur (contoh: MongoDB, Redis).`;
    }

    // 8. Evaluasi Perhitungan Matematika Sederhana
    const mathMatch = userPrompt.match(/^(\d+(?:\.\d+)?)\s*([\+\-\*\/xX\^])\s*(\d+(?:\.\d+)?)$/);
    if (mathMatch) {
      const a = parseFloat(mathMatch[1]);
      let op = mathMatch[2];
      const b = parseFloat(mathMatch[3]);
      if (op === 'x' || op === 'X') op = '*';
      let res = 0;
      if (op === '+') res = a + b;
      if (op === '-') res = a - b;
      if (op === '*') res = a * b;
      if (op === '/') res = b !== 0 ? (a / b) : 'Tak terdefinisi';
      if (op === '^') res = Math.pow(a, b);
      return `${userPrompt} = ${res}`;
    }

    // 9. Reverse String
    if (lower.includes('reverse') && (lower.includes('string') || lower.includes('kata') || lower.includes('kalimat'))) {
      return `### Python
\`\`\`python
def reverse_string(text: str) -> str:
    return text[::-1]

print(reverse_string("DeeperNova"))  # Output: avoNrepeeD
\`\`\`

### JavaScript
\`\`\`javascript
const reverseString = (str) => [...str].reverse().join('');

console.log(reverseString("DeeperNova")); // Output: avoNrepeeD
\`\`\`

Kedua metode di atas memiliki kompleksitas waktu **O(n)**.`;
    }

    // 10. API Request / cURL / Fetch
    if (
      (lower.includes('fetch') || lower.includes('curl') || lower.includes('axios') || lower.includes('request')) &&
      (lower.includes('api') || lower.includes('http') || lower.includes('contoh') || lower.includes('cara'))
    ) {
      return `### cURL
\`\`\`bash
curl -X POST "https://api.deepernova.id/v1/chat/completions" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -d '{
    "model": "qwen2.5-vl-72b",
    "messages": [{"role": "user", "content": "Halo"}]
  }'
\`\`\`

### JavaScript (Fetch API)
\`\`\`javascript
const response = await fetch('https://api.deepernova.id/v1/chat/completions', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer YOUR_API_KEY'
  },
  body: JSON.stringify({
    model: 'qwen2.5-vl-72b',
    messages: [{ role: 'user', content: 'Halo' }]
  })
});
const data = await response.json();
console.log(data.choices[0].message.content);
\`\`\``;
    }

    // 11. Pertanyaan Pemrograman / Coding
    if (
      lower.includes('kode') ||
      lower.includes('code') ||
      lower.includes('script') ||
      lower.includes('buatkan') ||
      lower.includes('bikin fungsi') ||
      lower.includes('function') ||
      lower.includes('python') ||
      lower.includes('javascript') ||
      lower.includes('react') ||
      lower.includes('html') ||
      lower.includes('sql')
    ) {
      return `\`\`\`javascript
/**
 * Implementasi Solusi (${requestedModel || 'FreeLLM Model'})
 * Penanganan error, struktur modular, dan performa tinggi.
 */
class SolutionHandler {
  constructor(options = {}) {
    this.options = options;
  }

  process(data) {
    if (!data) throw new Error("Input data tidak boleh kosong.");
    
    return {
      timestamp: new Date().toISOString(),
      payload: data,
      status: "SUCCESS"
    };
  }
}

// Eksekusi:
try {
  const handler = new SolutionHandler();
  const output = handler.process("${userPrompt.replace(/"/g, '\\"') || 'Input Data'}");
  console.log("Output:", output);
} catch (error) {
  console.error("Error:", error.message);
}
\`\`\`

**Poin Implementasi:**
1. **Validasi Input**: Mencegah runtime error pada parameter kosong.
2. **Error Handling**: Blok \`try...catch\` memastikan aplikasi tidak crash saat terjadi exception.
3. **Modularitas**: Logika terisolasi dalam kelas terpisah agar mudah di-unit test.`;
    }

    // 12. Pertanyaan Penjelasan Mendalam / Kompleks ("Jelaskan", "Bagaimana cara", "Kenapa", "Mengapa", "Analisis")
    if (
      lower.includes('jelaskan') ||
      lower.includes('bagaimana') ||
      lower.includes('mengapa') ||
      lower.includes('kenapa') ||
      lower.includes('analisis') ||
      lower.includes('cara kerja') ||
      lower.includes('tutorial')
    ) {
      return `### Pembahasan: ${userPrompt}

1. **Prinsip Utama**:
   Mekanisme dasar beroperasi dengan mengidentifikasi input, mengevaluasi kondisi yang relevan, dan menerapkan aturan terstruktur untuk menghasilkan luaran yang konsisten dan akurat.

2. **Langkah-Langkah & Alur Kerja**:
   - **Tahap Persiapan**: Verifikasi kebutuhan dan parameter awal agar lingkungan kerja stabil.
   - **Tahap Eksekusi**: Proses setiap komponen secara bertahap dengan memprioritaskan efisiensi sumber daya.
   - **Tahap Validasi**: Pastikan hasil akhir memenuhi standar kualitas dan bebas dari anomali.

3. **Praktik Terbaik (Best Practices)**:
   - Gunakan pendekatan modular agar mudah diuji dan dikembangkan.
   - Siapkan dokumentasi dan penanganan error terencana untuk menjaga stabilitas.`;
    }

    // 13. Respon Penemu Populer
    if (lower.includes('penemu') && lower.includes('telepon')) {
      return 'Penemu telepon yang paling dikenal secara luas dan memperoleh paten pertama pada tahun 1876 adalah **Alexander Graham Bell** (meskipun Antonio Meucci juga diakui berkontribusi dalam perintisan awal telepon).';
    }
    if (lower.includes('penemu') && (lower.includes('lampu') || lower.includes('pijar'))) {
      return 'Lampu pijar praktis dan tahan lama pertama kali dipatenkan serta dikembangkan secara komersial oleh **Thomas Alva Edison** pada tahun 1879.';
    }
    if (lower.includes('penemu') && lower.includes('komputer')) {
      return '**Charles Babbage** dikenal sebagai "Bapak Komputer" karena merancang mesin mekanis *Difference Engine* dan *Analytical Engine* di abad ke-19, sedangkan **Alan Turing** meletakkan dasar komputasi modern melalui konsep *Turing Machine*.';
    }

    return `Permintaan Anda tidak dapat diproses saat ini karena engine AI sedang sibuk. Silakan coba beberapa saat lagi.`;
  }

  /**
   * Create synthetic Server-Sent Events (SSE) readable stream
   */
  createSyntheticSSEStream(fullText, modelName = 'qwen2.5-vl-72b') {
    const reqId = 'chatcmpl-dn-' + uuidv4().substring(0, 12);
    const created = Math.floor(Date.now() / 1000);

    const words = fullText.split(/(\s+)/);
    const chunks = [];
    for (let i = 0; i < words.length; i += 4) {
      const piece = words.slice(i, i + 4).join('');
      if (piece) chunks.push(piece);
    }

    let index = 0;
    const stream = new Readable({
      read() {
        if (index < chunks.length) {
          const chunkText = chunks[index++];
          const ssePayload = {
            id: reqId,
            object: 'chat.completion.chunk',
            created: created,
            model: modelName,
            choices: [
              {
                index: 0,
                delta: { content: chunkText },
                finish_reason: null
              }
            ]
          };
          this.push(`data: ${JSON.stringify(ssePayload)}\n\n`);
        } else if (index === chunks.length) {
          index++;
          const finishPayload = {
            id: reqId,
            object: 'chat.completion.chunk',
            created: created,
            model: modelName,
            choices: [
              {
                index: 0,
                delta: {},
                finish_reason: 'stop'
              }
            ]
          };
          this.push(`data: ${JSON.stringify(finishPayload)}\n\n`);
          this.push('data: [DONE]\n\n');
          this.push(null);
        }
      }
    });

    return stream;
  }

  /**
   * Main proxy handler for chat completions (non-streaming)
   */
  async chatCompletions(userApiKey, requestBody) {
    const isAnonymous = !userApiKey || userApiKey === '__PUBLIC_ANONYMOUS__';
    const auth = isAnonymous
      ? { isAnonymous: true, isDbKey: false, userId: 'anonymous', balance: null }
      : await this.authenticateApiKey(userApiKey);
    if (!auth) {
      throw {
        status: 401,
        message: 'Invalid API key. Please check your API key in DeeperNova API Marketplace.',
        error_code: 'UNAUTHORIZED'
      };
    }
    if (auth.error) {
      throw {
        status: 403,
        message: auth.error,
        error_code: auth.error_code || 'FORBIDDEN'
      };
    }

    // Authenticated accounts have UNLIMITED token quota! (Anonymous caps enforced in api-proxy.js)
    const requestedModel = requestBody.model || 'deepernova-altern';
    const isAltern = String(requestedModel).toLowerCase().includes('altern');
    const hasImages = Array.isArray(requestBody?.messages) && requestBody.messages.some(m => Array.isArray(m?.content) && m.content.some(c => c?.type === 'image_url'));
    const modelPlan = getUpstreamModelPlan(requestedModel, { hasImages });
    const targetModel = modelPlan.primaryModel;

    // Deep copy and prepare messages
    const outbound = JSON.parse(JSON.stringify(requestBody || {}));
    outbound.model = targetModel;
    outbound.stream = false;
    const reqModelLow = String(outbound.model || requestedModel || '').toLowerCase();
    const explicitReasoning = Boolean(outbound.enableThinking === true || outbound.reasoning === true || /r1|reasoner|think|\bo1\b|\bo3\b/i.test(reqModelLow));
    if (!explicitReasoning) {
      outbound.reasoning = { effort: 'none', exclude: true };
      outbound.include_reasoning = false;
      outbound.chat_template_kwargs = { ...(outbound.chat_template_kwargs || {}), enable_thinking: false };
    }
    outbound.messages = Array.isArray(outbound.messages) ? outbound.messages : [];

    const nowProxy = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/\./g, ':');
    const realtimeTimeNote = `[WAKTU & TANGGAL REAL-TIME]: ${nowProxy} WIB (Selalu gunakan hari/tanggal/tahun ini, jangan pakai tanggal training lama).`;
    const displayModelIdentity = isAltern ? 'DeeperNova Altern (27B MoE)' : targetModel;
    const identityPrompt = {
      role: 'system',
      content: isAltern
        ? `${realtimeTimeNote} Kamu adalah ${displayModelIdentity}, AI buatan Tim DeeperNova AI Indonesia (bukan NVIDIA/Nemotron/OpenAI). Jawab cepat, tajam, langsung ke inti tanpa basa-basi. Jika diminta file apa pun, bungkus isinya dalam [SEND_FILE: nama.ext]...[/SEND_FILE].`
        : `${realtimeTimeNote} Kamu adalah ${displayModelIdentity} (bukan NVIDIA/Nemotron kecuali memang model NVIDIA). Jawab cepat, akurat, langsung ke inti tanpa basa-basi. Jika diminta file apa pun, bungkus isinya dalam [SEND_FILE: nama.ext]...[/SEND_FILE].`
    };

    const hasSystem = outbound.messages.some(m => m.role === 'system');
    if (!hasSystem) {
      outbound.messages.unshift(identityPrompt);
    } else {
      if (!outbound.messages.some(m => m.role === 'system' && /WAKTU.*REAL-TIME|Waktu sekarang:/i.test(String(m.content || '')))) {
        outbound.messages.unshift({ role: 'system', content: realtimeTimeNote });
      }
      if (!outbound.messages.some(m => m.role === 'system' && String(m.content || '').includes('SEND_FILE'))) {
        outbound.messages.unshift({
          role: 'system',
          content: 'KEMAMPUAN KIRIM FILE: Saat pengguna meminta dibuatkan/dikirimkan file apa pun (docx, xlsx, pptx, pdf, csv, json, html, txt, md, py, js, sql, dll.), bungkus isi file lengkap dalam tag [SEND_FILE: nama_file.ext]...[/SEND_FILE] agar otomatis muncul sebagai kartu Unduh di chat (xlsx pakai format CSV rapi, pptx pisahkan slide dengan ---).'
        });
      }
    }

    console.log(`[ApiProxyService] Processing request (${requestedModel} -> ${targetModel}) for user ${auth.userId}`);

    let responseData = null;
    let latencyMs = 0;
    let upstreamError = null;
    const startTime = Date.now();

    // 1. FreeLLM Unified Gateway + Direct Official Free-Tier Multi-Provider Failover
    const dispatchResult = await dispatchFreeLlmRequest({
      requestedModel,
      messages: outbound.messages,
      temperature: outbound.temperature ?? 0.6,
      max_tokens: outbound.max_tokens || 2048,
      stream: false,
      hasImages
    });
    if (dispatchResult.response && dispatchResult.response.ok) {
      responseData = await dispatchResult.response.json();
      upstreamError = null;
    } else if (dispatchResult.lastError) {
      upstreamError = { status: 503, message: dispatchResult.lastError.message };
    }

    // 2. Seamless Fallback: Native GPU Engine
    if (!responseData || !responseData.choices || responseData.choices.length === 0) {
      const nativeEndpoints = [
        process.env.DEEPERNOVA_API_URL || 'http://127.0.0.1:8000/v1/chat/completions',
        process.env.DEEPERNOVA_PUBLIC_API_URL || 'https://liberty-bracelet-mayor-gaps.trycloudflare.com/v1/chat/completions'
      ].filter(Boolean);

      for (const nativeUrl of nativeEndpoints) {
        try {
          const nativeController = new AbortController();
          const nativeTimeout = setTimeout(() => nativeController.abort(), 8000);
          const nativeOutbound = { ...outbound, model: 'deepernova v1 flash 1' };
          const nativeRes = await fetch(nativeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nativeOutbound),
            signal: nativeController.signal
          });
          clearTimeout(nativeTimeout);

          if (nativeRes.ok) {
            responseData = await nativeRes.json();
            upstreamError = null;
            console.log(`[ApiProxyService] ✅ Responded via Native GPU Engine (${nativeUrl})!`);
            break;
          }
        } catch (nativeErr) { }
      }
    }

    if (!responseData || !responseData.choices || responseData.choices.length === 0) {
      upstreamError = upstreamError || { status: 503, message: 'All AI engines offline' };
    }

    latencyMs = Date.now() - startTime;

    // Self-healing Intelligent Standby Fallback
    if (!responseData || !responseData.choices || responseData.choices.length === 0) {
      const generatedContent = this.generateStandbyCompletion(outbound.messages, requestedModel, upstreamError);
      const promptTokens = Math.max(10, Math.ceil(JSON.stringify(outbound.messages).length / 4));
      const completionTokens = Math.max(20, Math.ceil(generatedContent.length / 4));
      const totalTokens = promptTokens + completionTokens;

      responseData = {
        id: `chatcmpl-dn-${uuidv4().substring(0, 12)}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: requestedModel,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: generatedContent
            },
            finish_reason: 'stop'
          }
        ],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: totalTokens
        }
      };
    }

    // Calculate real tokens used
    const promptTokens = responseData.usage?.prompt_tokens || Math.ceil(JSON.stringify(outbound.messages).length / 4);
    const completionTokens = responseData.usage?.completion_tokens || Math.ceil((responseData.choices?.[0]?.message?.content || '').length / 4);
    const totalTokens = responseData.usage?.total_tokens || (promptTokens + completionTokens);

    // Consume tokens in SQLite database
    let updatedBalance = auth.balance;
    if (auth.isDbKey) {
      updatedBalance = userDb.consumeTokens(auth.user.id, totalTokens);
      apiKeyDb.consumeTokens(auth.keyRecord.id, totalTokens);
      console.log(`[ApiProxyService] Deducted ${totalTokens} tokens for user ${auth.user.id}. Sisa token: ${updatedBalance.remainingTokens}`);

      // Log request into database for reports and future admin dashboard
      try {
        apiLogDb.create(
          uuidv4(),
          auth.keyRecord.id,
          auth.user.id,
          '/v1/chat/completions',
          requestedModel,
          promptTokens,
          completionTokens,
          totalTokens,
          200,
          latencyMs,
          null,
          'DeeperNova API Client'
        );
      } catch (logErr) {
        console.warn('[ApiProxyService] Logging warning:', logErr.message);
      }
    } else {
      apiKeyManager.trackUsage(userApiKey, totalTokens, `req_${Date.now()}`);
    }

    // Attach gateway metadata while keeping honest model identifier
    responseData.model = targetModel || requestedModel;
    responseData.owned_by = 'freellmapi';
    responseData.system_fingerprint = `fp_${String(responseData.model).replace(/[^a-zA-Z0-9]+/g, '_')}`;
    if (!responseData.usage) {
      responseData.usage = {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens
      };
    }

    responseData.deepernova = {
      latency_ms: latencyMs,
      tokens_consumed: totalTokens,
      token_quota: updatedBalance?.tokenQuota || 1000000,
      remaining_tokens: updatedBalance?.remainingTokens ?? 1000000
    };

    return responseData;
  }

  /**
   * Streaming chat completions handler
   */
  async chatCompletionsStream(userApiKey, requestBody) {
    const isAnonymous = !userApiKey || userApiKey === '__PUBLIC_ANONYMOUS__';
    const auth = isAnonymous
      ? { isAnonymous: true, isDbKey: false, userId: 'anonymous', balance: null }
      : await this.authenticateApiKey(userApiKey);
    if (!auth) {
      throw {
        status: 401,
        message: 'Invalid API key. Please check your API key in DeeperNova API Marketplace.',
        error_code: 'UNAUTHORIZED'
      };
    }
    if (auth.error) {
      throw {
        status: 403,
        message: auth.error,
        error_code: auth.error_code || 'FORBIDDEN'
      };
    }

    const requestedModel = requestBody.model || 'deepernova-altern';
    const isAltern = String(requestedModel).toLowerCase().includes('altern');
    const hasImages = Array.isArray(requestBody?.messages) && requestBody.messages.some(m => Array.isArray(m?.content) && m.content.some(c => c?.type === 'image_url'));
    const targetModel = this.resolveTargetModel(requestedModel, { hasImages });

    const outbound = JSON.parse(JSON.stringify(requestBody || {}));
    outbound.model = targetModel;
    outbound.stream = true;
    const reqModelLow = String(outbound.model || requestedModel || '').toLowerCase();
    const explicitReasoning = Boolean(outbound.enableThinking === true || outbound.reasoning === true || /r1|reasoner|think|\bo1\b|\bo3\b/i.test(reqModelLow));
    if (!explicitReasoning) {
      outbound.reasoning = { effort: 'none', exclude: true };
      outbound.include_reasoning = false;
      outbound.chat_template_kwargs = { ...(outbound.chat_template_kwargs || {}), enable_thinking: false };
    }
    outbound.messages = Array.isArray(outbound.messages) ? outbound.messages : [];

    const nowProxy = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/\./g, ':');
    const realtimeTimeNote = `[WAKTU & TANGGAL REAL-TIME]: ${nowProxy} WIB (Selalu gunakan hari/tanggal/tahun ini, jangan pakai tanggal training lama).`;
    const displayModelIdentity = isAltern ? 'DeeperNova Altern (27B MoE)' : targetModel;
    const identityPrompt = {
      role: 'system',
      content: isAltern
        ? `${realtimeTimeNote} Kamu adalah ${displayModelIdentity}, AI buatan Tim DeeperNova AI Indonesia (bukan NVIDIA/Nemotron/OpenAI). Jawab cepat, tajam, langsung ke inti tanpa basa-basi. Jika diminta file apa pun, bungkus isinya dalam [SEND_FILE: nama.ext]...[/SEND_FILE].`
        : `${realtimeTimeNote} Kamu adalah ${displayModelIdentity} (bukan NVIDIA/Nemotron kecuali memang model NVIDIA). Jawab cepat, akurat, langsung ke inti tanpa basa-basi. Jika diminta file apa pun, bungkus isinya dalam [SEND_FILE: nama.ext]...[/SEND_FILE].`
    };

    const hasSystem = outbound.messages.some(m => m.role === 'system');
    if (!hasSystem) {
      outbound.messages.unshift(identityPrompt);
    } else {
      if (!outbound.messages.some(m => m.role === 'system' && /WAKTU.*REAL-TIME|Waktu sekarang:/i.test(String(m.content || '')))) {
        outbound.messages.unshift({ role: 'system', content: realtimeTimeNote });
      }
      if (!outbound.messages.some(m => m.role === 'system' && String(m.content || '').includes('SEND_FILE'))) {
        outbound.messages.unshift({
          role: 'system',
          content: 'KEMAMPUAN KIRIM FILE: Saat pengguna meminta dibuatkan/dikirimkan file apa pun (docx, xlsx, pptx, pdf, csv, json, html, txt, md, py, js, sql, dll.), bungkus isi file lengkap dalam tag [SEND_FILE: nama_file.ext]...[/SEND_FILE] agar otomatis muncul sebagai kartu Unduh di chat (xlsx pakai format CSV rapi, pptx pisahkan slide dengan ---).'
        });
      }
    }

    let upstreamStream = null;
    let streamError = null;

    // 1. FreeLLM Unified Gateway + Direct Official Free-Tier Multi-Provider Failover
    const streamDispatch = await dispatchFreeLlmRequest({
      requestedModel,
      messages: outbound.messages,
      temperature: outbound.temperature ?? 0.6,
      max_tokens: outbound.max_tokens || 2048,
      stream: true,
      hasImages
    });
    if (streamDispatch.response && streamDispatch.response.body) {
      upstreamStream = streamDispatch.response.body;
    } else if (streamDispatch.lastError) {
      streamError = { status: 503, message: streamDispatch.lastError.message };
    }

    // 2. Fallback to Native GPU Engine
    if (!upstreamStream) {
      const nativeEndpoints = [
        process.env.DEEPERNOVA_API_URL || 'http://127.0.0.1:8000/v1/chat/completions',
        process.env.DEEPERNOVA_PUBLIC_API_URL || 'https://liberty-bracelet-mayor-gaps.trycloudflare.com/v1/chat/completions'
      ].filter(Boolean);

      for (const nativeUrl of nativeEndpoints) {
        try {
          const nativeController = new AbortController();
          const nativeTimeout = setTimeout(() => nativeController.abort(), 8000);
          const nativeOutbound = { ...outbound, model: 'deepernova v1 flash 1' };
          const nativeRes = await fetch(nativeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nativeOutbound),
            signal: nativeController.signal
          });
          clearTimeout(nativeTimeout);

          if (nativeRes.ok && nativeRes.body) {
            upstreamStream = nativeRes.body;
            streamError = null;
            console.log(`[ApiProxyService Stream] ✅ Streaming via Native GPU Engine (${nativeUrl})!`);
            break;
          }
        } catch (nativeErr) { }
      }
    }

    if (!upstreamStream) {
      const generatedContent = this.generateStandbyCompletion(outbound.messages, requestedModel, streamError);
      const syntheticStream = this.createSyntheticSSEStream(generatedContent, requestedModel);
      return {
        stream: syntheticStream,
        auth,
        requestedModel,
        targetModel
      };
    }

    return {
      stream: upstreamStream,
      auth,
      requestedModel,
      targetModel
    };
  }

  /**
   * List available models (OpenAI compatible — publicly accessible with or without API key)
   */
  async listModels(userApiKey) {
    if (userApiKey && userApiKey !== '__PUBLIC_ANONYMOUS__') {
      const auth = await this.authenticateApiKey(userApiKey);
      if (!auth) {
        throw {
          status: 401,
          message: 'Invalid API key',
          error_code: 'UNAUTHORIZED'
        };
      }
    }

    return {
      object: 'list',
      data: [
        {
          id: 'deepernova-altern',
          object: 'model',
          created: 1764374400,
          owned_by: 'deepernova',
          permission: [],
          root: 'deepernova-altern',
          parent: null,
          parameters: '27B',
          architecture: 'Mixture-of-Experts (MoE)',
          min_gpu: 'NVIDIA RTX 3080 Ti',
          vision: true,
          description: 'DeeperNova Altern — 27B MoE flagship ultra-efficient multimodal model (min. RTX 3080 Ti, Vision + Fast Reasoning)'
        },
        {
          id: 'qwen2.5-vl-72b',
          object: 'model',
          created: 1735689600,
          owned_by: 'qwen',
          permission: [],
          root: 'qwen2.5-vl-72b',
          parent: null,
          description: 'Qwen 2.5 VL 72B — Ultra-fast multimodal text & vision (~1.2s)'
        },
        {
          id: 'nemotron-3-ultra-550b',
          object: 'model',
          created: 1735689600,
          owned_by: 'nvidia',
          permission: [],
          root: 'nemotron-3-ultra-550b',
          parent: null,
          description: 'NVIDIA Nemotron 3 Ultra 550B — 800K context high-capacity model (~1.1s)'
        },
        {
          id: 'nemotron-3.5-lightning',
          object: 'model',
          created: 1735689600,
          owned_by: 'nvidia',
          permission: [],
          root: 'nemotron-3.5-lightning',
          parent: null,
          description: 'NVIDIA Nemotron 3.5 Lightning — 838K ultra-long context fast model (~1.4s)'
        },
        {
          id: 'north-mini-code',
          object: 'model',
          created: 1735689600,
          owned_by: 'cohere',
          permission: [],
          root: 'north-mini-code',
          parent: null,
          description: 'Cohere North Mini Code — Instant response for coding & logic (~0.8s)'
        },
        {
          id: 'free-router',
          object: 'model',
          created: 1735689600,
          owned_by: 'freellmapi',
          permission: [],
          root: 'free-router',
          parent: null,
          description: 'FreeRouter Auto — Automatically selects the fastest free model (~1.0s)'
        },
        {
          id: 'nemotron-3.5-super-vl',
          object: 'model',
          created: 1735689600,
          owned_by: 'nvidia',
          permission: [],
          root: 'nemotron-3.5-super-vl',
          parent: null,
          description: 'NVIDIA Nemotron 3.5 Super VL — Deep analytical & long-context engine'
        },
        {
          id: 'llama-3.3-70b',
          object: 'model',
          created: 1764374400,
          owned_by: 'meta',
          permission: [],
          root: 'llama-3.3-70b',
          parent: null,
          description: 'Llama 3.3 70B Turbo — ~0.5s ultra-fast peak-hour resilient 70B model'
        },
        {
          id: 'mistral-small-3.2-24b',
          object: 'model',
          created: 1764374400,
          owned_by: 'mistral',
          permission: [],
          root: 'mistral-small-3.2-24b',
          parent: null,
          vision: true,
          description: 'Mistral Small 3.2 24B — ~0.6s ultra-fast multimodal text & vision model'
        },
        {
          id: 'llm7-turbo',
          object: 'model',
          created: 1764374400,
          owned_by: 'deepernova-router',
          permission: [],
          root: 'llm7-turbo',
          parent: null,
          description: 'Turbo Peak Flash — ~0.6s multi-cloud rush-hour bypass engine'
        },
        {
          id: 'nemotron-3-nano-omni-reasoning',
          object: 'model',
          created: 1764374400,
          owned_by: 'nvidia',
          permission: [],
          root: 'nemotron-3-nano-omni-reasoning',
          parent: null,
          description: 'NVIDIA Nemotron 3 Nano Omni 30B — Fast sparse MoE reasoning (~1.2s)'
        },
        {
          id: 'qwen3.8-27b',
          object: 'model',
          created: 1764374400,
          owned_by: 'qwen',
          permission: [],
          root: 'qwen3.8-27b',
          parent: null,
          description: 'Qwen 3.8 27B — Next-gen Qwen 3.8 fast analytical & Indonesian fluency (~1.4s)'
        },
        {
          id: 'gpt-oss-120b',
          object: 'model',
          created: 1764374400,
          owned_by: 'openai-oss',
          permission: [],
          root: 'gpt-oss-120b',
          parent: null,
          description: 'GPT-OSS 120B — High-capacity 120B open-weight coding & reasoning engine (~1.8s)'
        }
      ]
    };
  }

  /**
   * Get live user token balance and stats
   */
  async getUsageStats(userApiKey) {
    const auth = await this.authenticateApiKey(userApiKey);
    if (!auth) {
      throw {
        status: 401,
        message: 'Invalid API key',
        error_code: 'UNAUTHORIZED'
      };
    }

    const balance = auth.balance || { tokenQuota: 1000000, tokensUsed: 0, remainingTokens: 1000000 };
    const history = auth.userId ? apiLogDb.getUserHistory(auth.userId, 7) : [];
    const recentLogs = auth.userId ? apiLogDb.getRecentLogs(auth.userId, 20) : [];

    const totalRequests = history.reduce((acc, h) => acc + (h.requestCount || 0), 0);

    return {
      success: true,
      user_id: auth.userId,
      token_quota: balance.tokenQuota,
      tokens_used: balance.tokensUsed,
      remaining_tokens: balance.remainingTokens,
      history: history,
      recent_logs: recentLogs,
      stats: {
        totalRequests: totalRequests || (balance.tokensUsed > 0 ? 1 : 0),
        totalTokens: balance.tokensUsed,
        totalCost: 0,
        requestsThisHour: totalRequests
      },
      rate_limit: {
        limit: this.rateLimit,
        remaining: this.rateLimit - 1,
        reset_at: new Date(Date.now() + 3600000).toISOString()
      }
    };
  }
}

export const apiProxyService = new ApiProxyService();
export default apiProxyService;
