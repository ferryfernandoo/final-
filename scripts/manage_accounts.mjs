#!/usr/bin/env node
/**
 * DeeperNova Multi-Account FreeLLM & Provider Pool Manager
 *
 * Usage:
 *   node scripts/manage_accounts.mjs status
 *   node scripts/manage_accounts.mjs add <auto|groq|gemini|cerebras|openrouter|mistral|cohere|nvidia|llm7|siliconflow|freellmapi> <key1,key2,...> [label]
 *   node scripts/manage_accounts.mjs import <path-to-txt-or-env-or-json>
 *   node scripts/manage_accounts.mjs sync-gateway
 *   node scripts/manage_accounts.mjs test
 *
 * Zero server restart needed: server/apiProxyService.js hot-reloads server/freellm_accounts.json automatically!
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import fetch from 'node-fetch';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const ACCOUNTS_PATH = path.join(ROOT_DIR, 'server', 'freellm_accounts.json');
const FREELLM_DIR = path.resolve(ROOT_DIR, '..', 'freellmapi');
const FREELLM_ENV_PATH = path.join(FREELLM_DIR, '.env');
const FREELLM_DB_PATH = path.join(FREELLM_DIR, 'server', 'data', 'freeapi.db');
const FREELLM_ENC_FILE = path.join(FREELLM_DIR, 'server', 'data', '.encryption-key');

if (fs.existsSync(ENV_PATH)) {
  dotenv.config({ path: ENV_PATH });
}

const SUPPORTED_PLATFORMS = new Set([
  'freellmapi',
  'groq',
  'gemini',
  'cerebras',
  'openrouter',
  'mistral',
  'cohere',
  'nvidia',
  'llm7',
  'siliconflow',
  'github'
]);

function maskKey(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '(empty)';
  if (s.startsWith('__KEYLESS_')) return '(keyless-pool)';
  if (s.length <= 8) return `${s.slice(0, 2)}****`;
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

function detectPlatformFromKey(key = '', hintName = '') {
  const k = String(key || '').trim();
  const h = String(hintName || '').toLowerCase();
  if (k.startsWith('gsk_')) return 'groq';
  if (k.startsWith('AIza')) return 'gemini';
  if (k.startsWith('sk-or-v1-') || k.startsWith('sk-or-')) return 'openrouter';
  if (k.startsWith('csk-')) return 'cerebras';
  if (k.startsWith('nvapi-')) return 'nvidia';
  if (k.startsWith('ghp_') || k.startsWith('github_pat_')) return 'github';
  if (k.startsWith('fllm_') || k.startsWith('sk-fllm')) return 'freellmapi';

  if (h.includes('groq')) return 'groq';
  if (h.includes('gemini') || h.includes('google')) return 'gemini';
  if (h.includes('openrouter')) return 'openrouter';
  if (h.includes('cerebras')) return 'cerebras';
  if (h.includes('mistral')) return 'mistral';
  if (h.includes('cohere')) return 'cohere';
  if (h.includes('nvidia')) return 'nvidia';
  if (h.includes('llm7')) return 'llm7';
  if (h.includes('silicon')) return 'siliconflow';
  if (h.includes('freellm')) return 'freellmapi';
  return null;
}

function normalizePlatform(raw = '') {
  const p = String(raw || '').trim().toLowerCase();
  if (p === 'google' || p === 'aistudio') return 'gemini';
  if (p === 'freellm' || p === 'gateway') return 'freellmapi';
  return p;
}

function loadAccountsFile() {
  const fallback = {
    _comment: 'Pool multi-akun aktif DeeperNova (hot-reload otomatis tanpa restart server).',
    version: 1,
    groq: [],
    gemini: [],
    cerebras: [],
    openrouter: [],
    mistral: [],
    cohere: [],
    nvidia: [],
    llm7: [],
    siliconflow: [],
    accounts: []
  };
  if (!fs.existsSync(ACCOUNTS_PATH)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(ACCOUNTS_PATH, 'utf8'));
    return { ...fallback, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch (_) {
    return fallback;
  }
}

function saveAccountsFile(data) {
  data.updatedAt = new Date().toISOString();
  fs.writeFileSync(ACCOUNTS_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function resolveFreellmEncryptionKey() {
  if (fs.existsSync(FREELLM_ENV_PATH)) {
    const parsed = dotenv.parse(fs.readFileSync(FREELLM_ENV_PATH, 'utf8'));
    const hex = String(parsed.ENCRYPTION_KEY || '').trim();
    if (/^[0-9a-fA-F]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
  }
  if (fs.existsSync(FREELLM_ENC_FILE)) {
    const hex = fs.readFileSync(FREELLM_ENC_FILE, 'utf8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
  }
  return null;
}

function encryptForFreellmDb(plainText, keyBuf) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return { encrypted, iv: iv.toString('hex'), authTag };
}

function decryptFromFreellmDb(encrypted, iv, authTag, keyBuf) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, Buffer.from(iv, 'hex'), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(authTag, 'hex'));
  let out = decipher.update(encrypted, 'hex', 'utf8');
  out += decipher.final('utf8');
  return out;
}

function syncKeysToLocalFreellmDb(entriesToSync = [], ensureAnonymousLlm7 = true) {
  if (!fs.existsSync(FREELLM_DB_PATH)) {
    return { synced: 0, skipped: 0, available: false };
  }
  const keyBuf = resolveFreellmEncryptionKey();
  if (!keyBuf) {
    return { synced: 0, skipped: 0, available: false, reason: 'No ENCRYPTION_KEY found for freellmapi' };
  }

  let Database;
  try {
    Database = require('better-sqlite3');
  } catch (_) {
    return { synced: 0, skipped: 0, available: false, reason: 'better-sqlite3 unavailable' };
  }

  const db = new Database(FREELLM_DB_PATH);
  let synced = 0;
  let skipped = 0;
  try {
    const existingRows = db.prepare('SELECT id, platform, encrypted_key, iv, auth_tag FROM api_keys').all();
    const existingSet = new Set();
    for (const r of existingRows) {
      try {
        const plain = decryptFromFreellmDb(r.encrypted_key, r.iv, r.auth_tag, keyBuf);
        existingSet.add(`${r.platform}|${plain}`);
      } catch (_) { }
    }

    const insertStmt = db.prepare(`
      INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled)
      VALUES (?, ?, ?, ?, ?, 'healthy', 1)
    `);

    if (ensureAnonymousLlm7 && !existingSet.has('llm7|no-key')) {
      const enc = encryptForFreellmDb('no-key', keyBuf);
      insertStmt.run('llm7', 'DeeperNova Keyless Pool', enc.encrypted, enc.iv, enc.authTag);
      existingSet.add('llm7|no-key');
      synced++;
    }

    const platformMap = {
      gemini: 'google',
      groq: 'groq',
      cerebras: 'cerebras',
      openrouter: 'openrouter',
      mistral: 'mistral',
      cohere: 'cohere',
      nvidia: 'nvidia',
      llm7: 'llm7',
      siliconflow: 'siliconflow'
    };

    for (const item of entriesToSync) {
      const mappedPlatform = platformMap[item.platform];
      const apiKey = String(item.apiKey || '').trim();
      if (!mappedPlatform || !apiKey) continue;
      const sig = `${mappedPlatform}|${apiKey}`;
      if (existingSet.has(sig)) {
        skipped++;
        continue;
      }
      const enc = encryptForFreellmDb(apiKey, keyBuf);
      insertStmt.run(mappedPlatform, item.label || 'DeeperNova Pool', enc.encrypted, enc.iv, enc.authTag);
      existingSet.add(sig);
      synced++;
    }
  } finally {
    db.close();
  }

  return { synced, skipped, available: true };
}

function collectAllConfiguredProviderEntries(accountsData) {
  const list = [];
  for (const p of ['groq', 'gemini', 'cerebras', 'openrouter', 'mistral', 'cohere', 'nvidia', 'llm7', 'siliconflow']) {
    const arr = Array.isArray(accountsData[p]) ? accountsData[p] : [];
    arr.forEach((k, idx) => {
      const clean = String(k || '').trim();
      if (clean && !clean.startsWith('PASTE_')) {
        list.push({ platform: p, apiKey: clean, label: `${p}#${idx + 1}` });
      }
    });
  }
  if (Array.isArray(accountsData.accounts)) {
    for (const acc of accountsData.accounts) {
      if (acc && acc.enabled !== false && acc.platform && acc.apiKey) {
        list.push({
          platform: normalizePlatform(acc.platform),
          apiKey: String(acc.apiKey).trim(),
          label: acc.label || acc.platform
        });
      }
    }
  }
  const envPairs = [
    ['groq', ['GROQ_API_KEYS', 'GROQ_API_KEY']],
    ['gemini', ['GEMINI_API_KEYS', 'GEMINI_API_KEY', 'GOOGLE_API_KEYS', 'GOOGLE_API_KEY']],
    ['cerebras', ['CEREBRAS_API_KEYS', 'CEREBRAS_API_KEY']],
    ['openrouter', ['OPENROUTER_API_KEYS', 'OPENROUTER_API_KEY']],
    ['mistral', ['MISTRAL_API_KEYS', 'MISTRAL_API_KEY']],
    ['cohere', ['COHERE_API_KEYS', 'COHERE_API_KEY']],
    ['nvidia', ['NVIDIA_API_KEYS', 'NVIDIA_API_KEY']],
    ['llm7', ['LLM7_API_KEYS', 'LLM7_API_KEY']],
    ['siliconflow', ['SILICONFLOW_API_KEYS', 'SILICONFLOW_API_KEY']]
  ];
  for (const [platform, envNames] of envPairs) {
    for (const en of envNames) {
      const vals = String(process.env[en] || '').split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
      vals.forEach((apiKey, idx) => list.push({ platform, apiKey, label: `env:${en}#${idx + 1}` }));
    }
  }
  return list;
}

async function cmdStatus() {
  const { getEffectiveFreeLlmTargets } = await import('../server/apiProxyService.js');
  const targets = getEffectiveFreeLlmTargets();
  console.log('\n=== DEEPERNOVA MULTI-ACCOUNT POOL STATUS (:3001) ===');
  console.log(`Total Active Upstream Routes : ${targets.length}`);
  console.log(`Keyed Accounts               : ${targets.filter((t) => !t.keyless).length}`);
  console.log(`Built-in Keyless Pools       : ${targets.filter((t) => t.keyless).length}`);
  console.log('----------------------------------------------------');
  for (const t of targets) {
    console.log(`- [${t.platform.padEnd(11)}] ${t.id.padEnd(20)} | ${maskKey(t.apiKey).padEnd(16)} | ${t.label}`);
  }

  if (fs.existsSync(FREELLM_DB_PATH)) {
    try {
      const Database = require('better-sqlite3');
      const db = new Database(FREELLM_DB_PATH, { readonly: true });
      const rows = db.prepare('SELECT platform, status, enabled, COUNT(*) as cnt FROM api_keys GROUP BY platform, status, enabled').all();
      db.close();
      console.log('\n=== FREELLMAPI GATEWAY DB POOL (:3005) ===');
      for (const r of rows) {
        console.log(`- ${String(r.platform).padEnd(12)} : ${r.cnt} account(s) (status=${r.status}, enabled=${r.enabled})`);
      }
    } catch (_) { }
  }
  console.log('');
}

function addKeyIntoData(data, platform, apiKey, label = '', url = '') {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || cleanKey.startsWith('PASTE_')) return false;
  const p = normalizePlatform(platform);
  if (!SUPPORTED_PLATFORMS.has(p)) {
    throw new Error(`Unsupported platform "${platform}". Supported: ${[...SUPPORTED_PLATFORMS].join(', ')}`);
  }

  if (p === 'freellmapi' || url) {
    if (!Array.isArray(data.accounts)) data.accounts = [];
    const exists = data.accounts.some(
      (a) => normalizePlatform(a.platform) === p && String(a.apiKey || '').trim() === cleanKey && String(a.url || '') === String(url || '')
    );
    if (exists) return false;
    data.accounts.push({
      platform: p,
      label: label || `${p} Account #${data.accounts.length + 1}`,
      ...(url ? { url } : {}),
      apiKey: cleanKey,
      enabled: true
    });
    return true;
  }

  if (!Array.isArray(data[p])) data[p] = [];
  if (data[p].includes(cleanKey)) return false;
  data[p].push(cleanKey);
  return true;
}

async function cmdAdd(platformArg, keysArg, labelArg = '') {
  if (!platformArg || !keysArg) {
    console.error('Usage: node scripts/manage_accounts.mjs add <auto|platform> <key1,key2,...> [label]');
    process.exit(1);
  }
  const data = loadAccountsFile();
  const rawKeys = String(keysArg).split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
  let added = 0;
  const toSync = [];

  for (const k of rawKeys) {
    const resolvedPlatform = platformArg.toLowerCase() === 'auto'
      ? detectPlatformFromKey(k, labelArg)
      : normalizePlatform(platformArg);
    if (!resolvedPlatform) {
      console.warn(`[SKIP] Could not auto-detect platform for key ${maskKey(k)}. Specify platform explicitly (e.g. mistral, cohere, llm7).`);
      continue;
    }
    if (addKeyIntoData(data, resolvedPlatform, k, labelArg)) {
      added++;
      console.log(`[ADDED] ${resolvedPlatform} -> ${maskKey(k)}`);
    } else {
      console.log(`[EXISTS] ${resolvedPlatform} -> ${maskKey(k)}`);
    }
    toSync.push({ platform: resolvedPlatform, apiKey: k, label: labelArg || 'DeeperNova CLI' });
  }

  saveAccountsFile(data);
  const gw = syncKeysToLocalFreellmDb(toSync, true);
  console.log(`\nSaved ${added} new account(s) to server/freellm_accounts.json (hot-reloaded automatically).`);
  if (gw.available) {
    console.log(`Synced ${gw.synced} new row(s) to FreeLLMAPI Gateway (:3005) DB.`);
  }
}

async function cmdImport(filePathArg) {
  if (!filePathArg || !fs.existsSync(filePathArg)) {
    console.error('Usage: node scripts/manage_accounts.mjs import <file-path>');
    process.exit(1);
  }
  const raw = fs.readFileSync(filePathArg, 'utf8');
  const data = loadAccountsFile();
  let added = 0;

  if (filePathArg.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(raw);
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v) && SUPPORTED_PLATFORMS.has(normalizePlatform(k))) {
        for (const keyStr of v) {
          if (addKeyIntoData(data, k, keyStr)) added++;
        }
      }
    }
  } else {
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (trimmed.includes('=')) {
        const idx = trimmed.indexOf('=');
        const kName = trimmed.slice(0, idx).trim();
        const kVal = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
        for (const subKey of kVal.split(/[,;]+/).map((s) => s.trim()).filter(Boolean)) {
          const p = detectPlatformFromKey(subKey, kName);
          if (p && addKeyIntoData(data, p, subKey, kName)) added++;
        }
      } else {
        const p = detectPlatformFromKey(trimmed);
        if (p && addKeyIntoData(data, p, trimmed)) added++;
      }
    }
  }

  saveAccountsFile(data);
  const allEntries = collectAllConfiguredProviderEntries(data);
  const gw = syncKeysToLocalFreellmDb(allEntries, true);
  console.log(`Imported ${added} new account(s) into server/freellm_accounts.json. Gateway synced: ${gw.synced}.`);
}

async function cmdTest() {
  const { getEffectiveFreeLlmTargets, getUpstreamModelPlan } = await import('../server/apiProxyService.js');
  const targets = getEffectiveFreeLlmTargets();
  console.log(`\nTesting ${targets.length} active upstream pools/accounts (Zero-Thinking Fast TTFT mode)...\n`);

  const plan = getUpstreamModelPlan('nemotron-3.5-lightning', { hasImages: false, enableReasoning: false });
  const results = await Promise.all(targets.map(async (target) => {
    const models = plan.modelsByPlatform[target.platform] || plan.candidateModels;
    const model = models[0];
    if (!model) return { id: target.id, platform: target.platform, ok: false, ms: 0, detail: 'No text model' };
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const body = {
        model,
        messages: [{ role: 'user', content: 'Balas 1 kata saja: SIAP' }],
        max_tokens: 32,
        temperature: 0.2,
        stream: false
      };
      if (target.platform === 'freellmapi' || target.platform === 'kilo' || target.platform === 'openrouter') {
        body.reasoning_effort = 'none';
        body.reasoning = { effort: 'none' };
      }
      const resp = await fetch(target.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(target.keyless ? {} : { Authorization: `Bearer ${target.apiKey}` }),
          ...(target.extraHeaders || {})
        },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      const ms = Date.now() - t0;
      if (!resp.ok) {
        return { id: target.id, platform: target.platform, model, ok: false, ms, detail: `HTTP ${resp.status}` };
      }
      const json = await resp.json();
      const txt = String(json?.choices?.[0]?.message?.content || '').trim().slice(0, 30);
      return { id: target.id, platform: target.platform, model, ok: true, ms, detail: txt || '(ok)' };
    } catch (err) {
      clearTimeout(timer);
      return { id: target.id, platform: target.platform, model, ok: false, ms: Date.now() - t0, detail: err.message.slice(0, 50) };
    }
  }));

  for (const r of results) {
    const badge = r.ok ? '✅ OK  ' : '⚠️ FAIL';
    console.log(`${badge} | ${r.id.padEnd(20)} | ${String(r.model || '-').padEnd(34)} | ${String(r.ms + 'ms').padStart(7)} | ${r.detail}`);
  }
  console.log('');
}

const [, , subcmd = 'status', arg1, arg2, arg3] = process.argv;
if (subcmd === 'status') {
  await cmdStatus();
} else if (subcmd === 'add') {
  await cmdAdd(arg1, arg2, arg3);
} else if (subcmd === 'import') {
  await cmdImport(arg1);
} else if (subcmd === 'sync-gateway') {
  const data = loadAccountsFile();
  const entries = collectAllConfiguredProviderEntries(data);
  const res = syncKeysToLocalFreellmDb(entries, true);
  console.log('Gateway sync result:', res);
} else if (subcmd === 'test') {
  await cmdTest();
} else {
  console.log('Unknown command. Available commands: status, add, import, sync-gateway, test');
}
