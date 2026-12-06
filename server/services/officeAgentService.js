/**
 * ============================================================================
 * 🏢 DEEPERNOVA OFFICE AGENT SERVICE (GROKBOT-GRADE AUTONOMOUS TEAM ENGINE)
 * ============================================================================
 * Features:
 *  - Multi-Bot Organization Roster + Per-Bot Isolated Memory + Shared Sandbox
 *  - Inter-Bot Delegation (`agent-bridge` mail & synchronous handoff)
 *  - Proactive Routine Scheduler (Interval / Daily / Weekly / Cron + Timezone)
 *  - AES-256-GCM Encrypted Connector Vault (Canva, Instagram, OAuth/Tokens)
 *  - Dynamic MCP Client (Streamable HTTP + safe stdio) with SSRF Shield
 *  - Lazy Schema Discovery (token-efficient) + FreeLLM Fast Pool Racing
 *  - Mandatory Human-in-the-Loop Approval Gates & Transparent Audit Ledger
 *  - Headless Puppeteer Studio Export (1080x1350 / 1080x1080 PNG/JPG visuals)
 * ============================================================================
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import fetch from 'node-fetch';
import puppeteer from 'puppeteer-core';
import { v4 as uuidv4 } from 'uuid';
import db, { officeAgentDb } from '../database.js';
import agentSandboxService from './agentSandboxService.js';
import webSearchService from '../webSearchService.js';
import { dispatchFreeLlmRequest } from '../apiProxyService.js';
import { verifySafeExternalUrlWithDns } from '../aiCyberSecurityShield.js';
import {
  renderCloudDesktopHomeHtml,
  getOAuthStateStatus,
  startUniversalMcpOAuth,
  completeUniversalMcpOAuthCallback,
  startGoogleWorkspaceOAuth,
  completeGoogleWorkspaceOAuth,
  executeGoogleWorkspaceApi,
  getPersistentBrowserState,
  getCloudBrowserAppSessions as _getCloudBrowserAppSessions,
  persistentBrowserNavigate,
  persistentBrowserReadDom,
  persistentBrowserSemanticAction,
  persistentBrowserInteract,
  subscribeCloudScreencast as _subscribeCloudScreencast,
  sendCloudInput as _sendCloudInput
} from './officeOAuthAndComputerService.js';
import {
  VERIFIED_OAUTH_MCP_REGISTRY,
  getFreshConnectionCredentials,
  executeRemoteHttpMcpSession,
  testRealProviderConnection,
  executeNativeConnectorTool,
  executeApprovedNativeConnectorAction
} from './officeRealConnectorsService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OFFICE_MEDIA_DIR = path.resolve(__dirname, '..', 'temp-files', 'office-media');
if (!fs.existsSync(OFFICE_MEDIA_DIR)) {
  fs.mkdirSync(OFFICE_MEDIA_DIR, { recursive: true });
}

const activeRoutineLocks = new Set();
let schedulerTimer = null;

// ============================================================================
// 1. OWNER & WORKSPACE IDENTITY + ENCRYPTED SECRET VAULT (AES-256-GCM)
// ============================================================================

export function normalizeOwnerKey(rawOwner) {
  const clean = String(rawOwner || 'guest_office')
    .trim()
    .replace(/[^a-zA-Z0-9_@.-]/g, '_')
    .slice(0, 80);
  return clean || 'guest_office';
}

export function getOwnerWorkspaceSandboxId(ownerKey) {
  const safe = normalizeOwnerKey(ownerKey).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
  return `office_${safe}`;
}

function getVaultMasterKey() {
  const envSecret = process.env.OFFICE_VAULT_SECRET || process.env.SESSION_SECRET || '';
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(`dpn_office_vault:${envSecret}`).digest();
  }
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)`);
    const existing = db.prepare(`SELECT value FROM app_settings WHERE key = 'office_vault_master_key'`).get();
    if (existing?.value) {
      return crypto.createHash('sha256').update(existing.value).digest();
    }
    const generated = crypto.randomBytes(32).toString('hex');
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value) VALUES ('office_vault_master_key', ?)`).run(generated);
    return crypto.createHash('sha256').update(generated).digest();
  } catch {
    return crypto.createHash('sha256').update('dpn_fallback_ephemeral_' + process.pid).digest();
  }
}

export function encryptVaultSecret(payload) {
  const key = getVaultMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
  const enc = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedCreds: enc.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64')
  };
}

export function decryptVaultSecret(encryptedCreds, ivB64, tagB64) {
  if (!encryptedCreds || !ivB64 || !tagB64) return null;
  try {
    const key = getVaultMasterKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(encryptedCreds, 'base64')),
      decipher.final()
    ]).toString('utf8');
    try {
      return JSON.parse(dec);
    } catch {
      return dec;
    }
  } catch (err) {
    console.warn('[OfficeVault] Decryption failed:', err.message);
    return null;
  }
}

export function maskSecret(str = '') {
  const s = String(str || '');
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

// ============================================================================
// 2. AUTO-PROVISIONED GROKBOT-GRADE STARTER TEAM, MEMORY, SKILL & ROUTINE
// ============================================================================

export function ensureStarterOfficeWorkspace(ownerKey) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  const existingBots = officeAgentDb.listBots(cleanOwner);
  const workspaceScope = getOwnerWorkspaceSandboxId(cleanOwner);

  // Ensure sandbox root exists
  agentSandboxService.getSandboxDir(workspaceScope);

  // Always guarantee the 4 pre-configured DeeperNova Built-in MCP servers are active & synced!
  ensureBuiltinMcpServers(cleanOwner);

  if (existingBots.length > 0) {
    // Ensure at least 1 collaborative Group Chat exists even for previously provisioned workspaces
    const existingGroups = officeAgentDb.listGroups(cleanOwner);
    if (existingGroups.length === 0) {
      const lead = existingBots.find((b) => b.isCoordinator) || existingBots[0];
      const grp = officeAgentDb.createGroup({
        id: `grp_${uuidv4().slice(0, 8)}`,
        ownerKey: cleanOwner,
        name: 'campaign-ops',
        description: 'Multi-bot launch room: Chief of Staff coordinates Canva Creative Lead & Social Growth Ops.',
        memberBotIds: existingBots.slice(0, 6).map((b) => b.id),
        leadBotId: lead?.id || ''
      });
      officeAgentDb.addGroupMessage({
        id: `gmsg_${uuidv4().slice(0, 10)}`,
        groupId: grp.id,
        ownerKey: cleanOwner,
        senderType: 'assistant',
        senderBotId: lead?.id || '',
        senderName: lead?.name || 'Chief of Staff',
        senderColor: lead?.accentColor || '#0890ff',
        content: 'Group channel **#campaign-ops** aktif. Semua anggota berbagi Cloud Computer & workspace yang sama — beri satu objektif dan tim akan berkoordinasi langsung di sini.'
      });
    }
    return { bots: existingBots, workspaceScope, seeded: false };
  }

  const now = Date.now();
  const chiefId = `bot_chief_${uuidv4().slice(0, 8)}`;
  const canvaId = `bot_canva_${uuidv4().slice(0, 8)}`;
  const socialId = `bot_social_${uuidv4().slice(0, 8)}`;

  officeAgentDb.createBot({
    id: chiefId,
    ownerKey: cleanOwner,
    name: 'Chief of Staff',
    role: 'Executive Coordinator, Multi-Bot Orchestrator & Approval Guard',
    avatar: 'crown',
    accentColor: '#6366f1',
    systemRules: 'Break complex business requests into concrete tasks, delegate design work to Canva Creative Lead and social research/publishing to Social & Growth Ops via delegate_to_bot, never publish externally without an explicit Approval Gate, and summarize concisely with created file links.',
    workspaceScope,
    model: 'nemotron-3.5-lightning',
    isCoordinator: 1,
    createdAt: now
  });

  officeAgentDb.createBot({
    id: canvaId,
    ownerKey: cleanOwner,
    name: 'Canva Creative Lead',
    role: 'Brand Designer, Canva Connect Specialist & Visual Studio',
    avatar: 'palette',
    accentColor: '#06b6d4',
    systemRules: 'Produce executive-grade Instagram/social visuals. Check Canva Connect status first; if connected use Canva tools, and always craft high-contrast typographic visuals with render_visual_poster (1080x1350 or 1080x1080) saved in the shared Office workspace.',
    workspaceScope,
    model: 'nemotron-3.5-lightning',
    isCoordinator: 0,
    createdAt: now + 10
  });

  officeAgentDb.createBot({
    id: socialId,
    ownerKey: cleanOwner,
    name: 'Social & Growth Ops',
    role: 'Instagram Publisher, Live Trend Scout & Routine Operator',
    avatar: 'megaphone',
    accentColor: '#f97316',
    systemRules: 'Research live trends via web_search, craft engaging Indonesian/English captions with strategic hashtags, validate image aspect ratios and 50/day IG rate limit, and ALWAYS stage Instagram posts via instagram.publish_post so human approval is requested first.',
    workspaceScope,
    model: 'nemotron-3.5-lightning',
    isCoordinator: 0,
    createdAt: now + 20
  });

  // Seed isolated per-bot starting rules
  officeAgentDb.addMemory({
    id: `mem_${uuidv4().slice(0, 10)}`,
    botId: chiefId,
    ownerKey: cleanOwner,
    kind: 'rule',
    content: 'All outbound publishing (Instagram feed/reel, email broadcast, webhook mutations) MUST pass through Human Approval Gate.',
    source: 'system',
    pinned: 1
  });
  officeAgentDb.addMemory({
    id: `mem_${uuidv4().slice(0, 10)}`,
    botId: canvaId,
    ownerKey: cleanOwner,
    kind: 'preference',
    content: 'Default Instagram carousel/poster size is 1080x1350 (4:5 portrait) with bold clean editorial typography and dark slate or luminous minimalist palette.',
    source: 'system',
    pinned: 1
  });
  officeAgentDb.addMemory({
    id: `mem_${uuidv4().slice(0, 10)}`,
    botId: socialId,
    ownerKey: cleanOwner,
    kind: 'rule',
    content: 'Keep Instagram Graph API publishing strictly under 50 posts / 24h and prefer JPEG/PNG staging URLs with clear CTA.',
    source: 'system',
    pinned: 1
  });

  // Seed Show-a-Bot starter skill
  officeAgentDb.createSkill({
    id: `skill_${uuidv4().slice(0, 8)}`,
    botId: chiefId,
    ownerKey: cleanOwner,
    name: 'Canva -> Instagram Campaign Pipeline',
    triggerPhrase: 'campaign instagram promo',
    steps: [
      { step: 1, actor: 'Social & Growth Ops', action: 'web_search', detail: 'Scout trending hook & audience pain points' },
      { step: 2, actor: 'Canva Creative Lead', action: 'render_visual_poster', detail: 'Produce 1080x1350 visual poster in Canva / Office Studio' },
      { step: 3, actor: 'Social & Growth Ops', action: 'instagram.publish_post', detail: 'Prepare caption & stage Human Approval Gate before live IG publish' }
    ],
    compiledMarkdown: `### Skill: Canva -> Instagram Campaign Pipeline\n1. Delegate trend scouting to **Social & Growth Ops** (\`web_search\`).\n2. Delegate 1080x1350 visual creation to **Canva Creative Lead** (\`canva\` or \`render_visual_poster\`).\n3. Draft caption + CTA and call \`instagram.publish_post\` to queue **Approval Gate** for human sign-off.`
  });

  // Seed starter routine (paused by default until user enables)
  officeAgentDb.createRoutine({
    id: `rtn_${uuidv4().slice(0, 8)}`,
    botId: chiefId,
    ownerKey: cleanOwner,
    name: 'Daily Instagram Campaign Brief (09:00 WIB)',
    prompt: 'Riset 1 topik tren industri AI/bisnis hari ini via web_search, minta Canva Creative Lead membuat 1 poster 1080x1350 di workspace, lalu siapkan draft Instagram post via Approval Gate.',
    scheduleType: 'daily',
    scheduleExpr: 'daily:09:00',
    timezone: 'Asia/Jakarta',
    approvalRequired: 1,
    allowedApps: ['web_search', 'canva', 'instagram', 'sandbox'],
    enabled: 0,
    nextRunAt: computeNextRunAt('daily', 'daily:09:00')
  });

  // Welcome message in Chief of Staff thread
  officeAgentDb.addMessage({
    id: `msg_${uuidv4().slice(0, 10)}`,
    botId: chiefId,
    ownerKey: cleanOwner,
    senderType: 'assistant',
    senderName: 'Chief of Staff',
    content: [
      '🏢 **Office Agent Siap Beroperasi.**',
      '',
      'Tim spesialis Anda sudah aktif di workspace terpadu:',
      '- **Chief of Staff** (Koordinator & Delegasi Multi-Bot)',
      '- **Canva Creative Lead** (Canva Connect & Studio Poster 1080×1350)',
      '- **Social & Growth Ops** (Instagram Graph API, Riset Tren & Routines)',
      '',
      'Hubungkan akun **Canva / Instagram / Custom MCP Server** di tab **Apps & MCP Vault**, atau langsung beri tugas seperti: *"Riset tren AI pekan ini, buatkan poster 1080x1350 untuk Instagram brand kita, dan ajukan Approval publish-nya."*'
    ].join('\n'),
    metadata: { systemWelcome: true }
  });

  officeAgentDb.addAuditLog({
    id: `aud_${uuidv4().slice(0, 10)}`,
    ownerKey: cleanOwner,
    botId: chiefId,
    sourceType: 'system',
    provider: 'office_agent',
    actionName: 'workspace.provisioned',
    status: 'ok',
    summary: 'Auto-provisioned 3 specialist Office Bots, starter skill, and guarded routine.'
  });

  // Seed default Multi-Bot Group Chat (#campaign-ops)
  const grp = officeAgentDb.createGroup({
    id: `grp_${uuidv4().slice(0, 8)}`,
    ownerKey: cleanOwner,
    name: 'campaign-ops',
    description: 'Multi-bot launch room: Chief of Staff coordinates Canva Creative Lead & Social Growth Ops.',
    memberBotIds: [chiefId, canvaId, socialId],
    leadBotId: chiefId
  });
  officeAgentDb.addGroupMessage({
    id: `gmsg_${uuidv4().slice(0, 10)}`,
    groupId: grp.id,
    ownerKey: cleanOwner,
    senderType: 'assistant',
    senderBotId: chiefId,
    senderName: 'Chief of Staff',
    senderColor: '#0890ff',
    content: 'Group channel **#campaign-ops** aktif. Tim spesialis (Chief of Staff, Canva Creative Lead, Social & Growth Ops) siap berkoordinasi langsung di satu ruang kerja.'
  });

  return { bots: officeAgentDb.listBots(cleanOwner), workspaceScope, seeded: true };
}

// ============================================================================
// 3. SCHEDULE CALCULATOR (INTERVAL / DAILY / WEEKLY / CRON)
// ============================================================================

export function computeNextRunAt(scheduleType = 'interval', scheduleExpr = 'every:60m', fromMs = Date.now()) {
  const expr = String(scheduleExpr || '').trim();
  const base = Number(fromMs) || Date.now();

  if (scheduleType === 'interval' || expr.startsWith('every:')) {
    const m = expr.match(/(\d+)\s*(m|min|h|hr|d)?/i);
    const val = Math.max(1, parseInt(m?.[1] || '60', 10));
    const unit = (m?.[2] || 'm').toLowerCase();
    const mult = unit.startsWith('d') ? 86400000 : unit.startsWith('h') ? 3600000 : 60000;
    return base + val * mult;
  }

  if (scheduleType === 'daily' || expr.startsWith('daily:')) {
    const tm = expr.replace(/^daily:/i, '').trim();
    const [hhStr, mmStr] = tm.split(':');
    const hh = Math.min(23, Math.max(0, parseInt(hhStr || '9', 10) || 0));
    const mm = Math.min(59, Math.max(0, parseInt(mmStr || '0', 10) || 0));
    const d = new Date(base);
    d.setHours(hh, mm, 0, 0);
    if (d.getTime() <= base + 5000) {
      d.setDate(d.getDate() + 1);
    }
    return d.getTime();
  }

  if (scheduleType === 'weekly' || expr.startsWith('weekly:')) {
    return base + 7 * 86400000;
  }

  // Fallback for cron expressions: compute next hour/minute match or +60m
  const parts = expr.replace(/^cron:/i, '').trim().split(/\s+/);
  if (parts.length === 5) {
    const minPart = parts[0];
    const hourPart = parts[1];
    const probe = new Date(base + 60000);
    probe.setSeconds(0, 0);
    for (let i = 0; i < 1440; i++) {
      const mOk = minPart === '*' || parseInt(minPart, 10) === probe.getMinutes();
      const hOk = hourPart === '*' || parseInt(hourPart, 10) === probe.getHours();
      if (mOk && hOk) return probe.getTime();
      probe.setMinutes(probe.getMinutes() + 1);
    }
  }
  return base + 3600000;
}

// ============================================================================
// 4. HEADLESS VISUAL RENDERER (CANVA-GRADE STUDIO POSTER IN SANDBOX)
// ============================================================================

function findChromiumExecutable() {
  const candidates = process.platform === 'win32'
    ? [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe') : '',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft\\Edge\\Application\\msedge.exe') : ''
    ]
    : ['/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/microsoft-edge'];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

async function renderStudioPosterInSandbox({ ownerKey, filename = 'campaign-poster.png', html = '', width = 1080, height = 1350 }) {
  const sandboxId = getOwnerWorkspaceSandboxId(ownerKey);
  const safeName = String(filename || 'campaign-poster.png').replace(/[^a-zA-Z0-9._-]/g, '_');
  const pngName = /\.(png|jpe?g|webp)$/i.test(safeName) ? safeName : `${safeName}.png`;
  const htmlName = `${pngName.replace(/\.[^.]+$/, '')}.html`;
  const clampW = Math.min(1920, Math.max(400, Number(width) || 1080));
  const clampH = Math.min(1920, Math.max(400, Number(height) || 1350));

  const fullHtml = html.includes('<html')
    ? html
    : `<!DOCTYPE html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0;padding:0;}body{width:${clampW}px;height:${clampH}px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;}</style></head><body>${html}</body></html>`;

  agentSandboxService.writeFile(sandboxId, `designs/${htmlName}`, fullHtml);

  const browserExe = findChromiumExecutable();
  if (!browserExe) {
    return {
      ok: true,
      mode: 'html_only',
      htmlPath: `designs/${htmlName}`,
      imagePath: null,
      note: 'Headless Chrome/Edge not installed; saved responsive HTML design source.'
    };
  }

  let browser = null;
  try {
    browser = await puppeteer.launch({
      executablePath: browserExe,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
    });
    const page = await browser.newPage();
    await page.setViewport({ width: clampW, height: clampH, deviceScaleFactor: 1 });
    await page.setContent(fullHtml, { waitUntil: 'networkidle2', timeout: 12000 }).catch(() => { });
    await new Promise((r) => setTimeout(r, 350));

    const outPath = agentSandboxService.safeResolvePath(sandboxId, `designs/${pngName}`);
    const outDir = path.dirname(outPath);
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    await page.screenshot({ path: outPath, type: pngName.endsWith('.jpg') || pngName.endsWith('.jpeg') ? 'jpeg' : 'png', quality: pngName.endsWith('.jpg') || pngName.endsWith('.jpeg') ? 92 : undefined });

    // Also copy to public media staging folder for Instagram Graph API ingestion
    const mediaId = `${Date.now()}_${pngName}`;
    fs.copyFileSync(outPath, path.join(OFFICE_MEDIA_DIR, mediaId));

    return {
      ok: true,
      mode: 'rendered_image',
      htmlPath: `designs/${htmlName}`,
      imagePath: `designs/${pngName}`,
      mediaId,
      width: clampW,
      height: clampH
    };
  } finally {
    if (browser) await browser.close().catch(() => { });
  }
}

export function getPublicMediaFilePath(mediaId = '') {
  const safe = path.basename(String(mediaId || '')).replace(/[^a-zA-Z0-9._-]/g, '');
  if (!safe) return null;
  const full = path.join(OFFICE_MEDIA_DIR, safe);
  if (fs.existsSync(full)) return full;
  return null;
}

// ============================================================================
// 5. DYNAMIC MCP CLIENT (STREAMABLE HTTP + SAFE STDIO JSON-RPC 2.0)
// ============================================================================

const SAFE_STDIO_BINARIES = new Set(['npx', 'npx.cmd', 'uvx', 'uvx.exe', 'node', 'python', 'python3']);

function parseStdioCommand(commandLine = '') {
  const raw = String(commandLine || '').trim();
  if (!raw || /[;&|><`$()]/.test(raw)) {
    throw new Error('Unsafe shell characters blocked in stdio MCP command');
  }
  const tokens = raw.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((t) => t.replace(/^"|"$/g, '')) || [];
  if (tokens.length === 0) throw new Error('Empty stdio command');
  const bin = path.basename(tokens[0]).toLowerCase();
  if (!SAFE_STDIO_BINARIES.has(bin)) {
    throw new Error(`Binary '${bin}' not in safe MCP stdio allowlist (npx, uvx, node, python)`);
  }
  return { cmd: tokens[0], args: tokens.slice(1) };
}

async function callStdioMcp(commandLine, jsonRpcPayloads = [], timeoutMs = 15000) {
  const { cmd, args } = parseStdioCommand(commandLine);
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const responses = [];
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch { }
      reject(new Error(`stdio MCP timeout (${timeoutMs}ms): ${stderr.slice(0, 200)}`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() || '';
      for (const line of lines) {
        const clean = line.trim();
        if (!clean) continue;
        try {
          const parsed = JSON.parse(clean);
          responses.push(parsed);
        } catch { }
      }
      const targetIds = new Set(jsonRpcPayloads.filter((p) => p.id !== undefined).map((p) => p.id));
      const answered = responses.filter((r) => targetIds.has(r.id));
      if (answered.length >= targetIds.size) {
        clearTimeout(timer);
        try { proc.kill('SIGTERM'); } catch { }
        resolve(responses);
      }
    });

    proc.stderr.on('data', (c) => { stderr += c.toString('utf8').slice(0, 500); });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('exit', () => {
      clearTimeout(timer);
      if (responses.length > 0) resolve(responses);
      else reject(new Error(`stdio MCP exited without JSON-RPC response: ${stderr.slice(0, 240)}`));
    });

    for (const payload of jsonRpcPayloads) {
      proc.stdin.write(JSON.stringify(payload) + '\n');
    }
  });
}

async function callHttpMcp(endpoint, authHeaderValue, payload, timeoutMs = 14000) {
  const safe = await verifySafeExternalUrlWithDns(endpoint);
  if (!safe.ok) {
    throw new Error(`MCP endpoint blocked by SSRF shield: ${safe.reason}`);
  }
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream'
  };
  if (authHeaderValue) {
    headers['Authorization'] = authHeaderValue.startsWith('Bearer ') || authHeaderValue.includes(' ')
      ? authHeaderValue
      : `Bearer ${authHeaderValue}`;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(safe.safeUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
    const ctype = resp.headers.get('content-type') || '';
    if (ctype.includes('text/event-stream') || text.startsWith('event:') || text.includes('\ndata:')) {
      const dataLines = text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
      for (let i = dataLines.length - 1; i >= 0; i--) {
        try {
          return JSON.parse(dataLines[i]);
        } catch { }
      }
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// 5A. PRE-CONFIGURED BUILT-IN DEEPERNOVA MCP SERVERS (READY OUT-OF-THE-BOX!)
// ============================================================================

const BUILTIN_MCP_PACKS = [
  {
    slug: 'research-mcp',
    name: 'DeeperNova Web & Deep Research MCP',
    endpoint: 'builtin://research-mcp',
    tools: [
      {
        name: 'search_web_live',
        description: 'Run live DeeperNova + Google hybrid web search for real-time news, trends & facts.',
        inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] }
      },
      {
        name: 'fetch_webpage_markdown',
        description: 'Fetch any public webpage (SSRF-shielded) and extract clean readable text.',
        inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }
      },
      {
        name: 'extract_news_brief',
        description: 'Gather top breaking news headlines & concise executive briefs on any topic.',
        inputSchema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] }
      },
      {
        name: 'capture_site_screenshot',
        description: 'Open any public URL in Cloud Computer Browser and capture a live visual screenshot.',
        inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }
      }
    ]
  },
  {
    slug: 'design-mcp',
    name: 'DeeperNova Creative & Canva Studio MCP',
    endpoint: 'builtin://design-mcp',
    tools: [
      {
        name: 'generate_ig_poster',
        description: 'Render a crisp 1080x1350 Instagram editorial poster PNG in shared VM & stage public media URL.',
        inputSchema: { type: 'object', properties: { filename: { type: 'string' }, title: { type: 'string' }, subtitle: { type: 'string' }, accent: { type: 'string' }, html: { type: 'string' } } }
      },
      {
        name: 'generate_square_banner',
        description: 'Render a 1080x1080 square social banner / carousel slide PNG.',
        inputSchema: { type: 'object', properties: { filename: { type: 'string' }, title: { type: 'string' }, subtitle: { type: 'string' }, accent: { type: 'string' }, html: { type: 'string' } } }
      },
      {
        name: 'generate_html_landing_page',
        description: 'Create a responsive standalone HTML page in shared VM (pages/) viewable in Pages pane.',
        inputSchema: { type: 'object', properties: { filename: { type: 'string' }, html: { type: 'string' } }, required: ['filename', 'html'] }
      }
    ]
  },
  {
    slug: 'docs-mcp',
    name: 'DeeperNova Office Docs & Analytics MCP',
    endpoint: 'builtin://docs-mcp',
    tools: [
      {
        name: 'create_executive_markdown',
        description: 'Write a structured report, SOP, or proposal Markdown file into shared Cloud VM.',
        inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] }
      },
      {
        name: 'create_csv_spreadsheet',
        description: 'Generate a clean tabular CSV dataset/tracker in shared Cloud VM.',
        inputSchema: { type: 'object', properties: { path: { type: 'string' }, headers: { type: 'array' }, rows: { type: 'array' } }, required: ['path'] }
      },
      {
        name: 'analyze_workspace_files',
        description: 'List and summarize all files stored on your shared Cloud Computer workspace.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'run_python_analytics',
        description: 'Execute a Python 3 script inside your isolated Office sandbox VM and return stdout.',
        inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] }
      }
    ]
  },
  {
    slug: 'social-mcp',
    name: 'DeeperNova Social, Canva & Automation MCP',
    endpoint: 'builtin://social-mcp',
    tools: [
      {
        name: 'canva_check_or_list',
        description: 'Check Canva Connect Vault status & list recent Canva designs.',
        inputSchema: { type: 'object', properties: { limit: { type: 'number' } } }
      },
      {
        name: 'instagram_check_quota',
        description: 'Check Instagram Graph API connection & remaining 50 posts / 24h quota.',
        inputSchema: { type: 'object', properties: {} }
      },
      {
        name: 'instagram_stage_post',
        description: 'Stage an Instagram post into mandatory Human Approval Gate before live publish.',
        inputSchema: { type: 'object', properties: { caption: { type: 'string' }, media_id: { type: 'string' }, image_url: { type: 'string' } }, required: ['caption'] }
      },
      {
        name: 'schedule_office_routine',
        description: 'Create an automated scheduled Routine (daily/interval/cron) assigned to a bot.',
        inputSchema: { type: 'object', properties: { name: { type: 'string' }, prompt: { type: 'string' }, scheduleExpr: { type: 'string' } }, required: ['name', 'prompt'] }
      }
    ]
  }
];

export function ensureBuiltinMcpServers(ownerKey) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  const existing = officeAgentDb.listMcpServers(cleanOwner);
  const existingEndpoints = new Set(existing.map((m) => m.endpoint));
  const now = Date.now();

  for (const pack of BUILTIN_MCP_PACKS) {
    if (existingEndpoints.has(pack.endpoint)) continue;
    officeAgentDb.upsertMcpServer({
      id: `mcp_builtin_${pack.slug}_${cleanOwner.slice(0, 12).replace(/[^a-zA-Z0-9]/g, '')}`,
      ownerKey: cleanOwner,
      name: pack.name,
      transport: 'builtin',
      endpoint: pack.endpoint,
      toolsJson: JSON.stringify(pack.tools),
      enabled: 1,
      lastSyncAt: now,
      lastError: ''
    });
  }
}

async function executeBuiltinMcpTool(endpoint, toolName, args = {}, ownerKey = 'guest_office') {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  const workspaceScope = getOwnerWorkspaceSandboxId(cleanOwner);

  if (toolName === 'search_web_live' || toolName === 'extract_news_brief') {
    const q = String(args?.query || args?.topic || 'AI technology latest news').trim();
    const limit = Math.min(8, Math.max(1, Number(args?.limit || 5)));
    const sr = await webSearchService.searchGoogle(q, limit);
    return {
      ok: true,
      query: q,
      results: (sr.results || []).slice(0, limit).map((r) => ({ title: r.title, url: r.url, snippet: (r.snippet || '').slice(0, 220) }))
    };
  }

  if (toolName === 'fetch_webpage_markdown') {
    const rawUrl = String(args?.url || '').trim();
    const safe = await verifySafeExternalUrlWithDns(rawUrl);
    if (!safe.ok) throw new Error(`Blocked by SSRF shield: ${safe.reason}`);
    const resp = await fetch(safe.safeUrl, { headers: { 'User-Agent': 'DeeperNova-OfficeMCP/1.0' } });
    const html = await resp.text();
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4000);
    return { ok: true, url: safe.safeUrl, status: resp.status, text: cleaned };
  }

  if (toolName === 'capture_site_screenshot') {
    return navigateCloudBrowser({ ownerKey: cleanOwner, url: String(args?.url || 'https://example.com'), triggeredBy: 'Research MCP' });
  }

  if (toolName === 'generate_ig_poster' || toolName === 'generate_square_banner') {
    const isSquare = toolName === 'generate_square_banner';
    const w = 1080;
    const h = isSquare ? 1080 : 1350;
    const accent = String(args?.accent || '#0890ff');
    const title = String(args?.title || 'DeeperNova Office Agent');
    const subtitle = String(args?.subtitle || 'Autonomous AI Operations · Ready Out of the Box');
    const fallbackHtml = `<div style="width:${w}px;height:${h}px;background:linear-gradient(145deg,#090d1a 0%,#0f172a 55%,${accent} 140%);color:#fff;padding:88px;display:flex;flex-direction:column;justify-content:space-between;font-family:'Inter',Segoe UI,sans-serif;"><div style="font-size:24px;letter-spacing:0.18em;text-transform:uppercase;color:#93c5fd;font-weight:700;">DEEPERNOVA STUDIO MCP</div><div><h1 style="font-size:82px;line-height:1.05;font-weight:800;margin-bottom:28px;">${title}</h1><p style="font-size:34px;line-height:1.45;color:#cbd5e1;max-width:860px;">${subtitle}</p></div><div style="display:flex;justify-content:space-between;align-items:center;border-top:2px solid rgba(255,255,255,0.2);padding-top:28px;font-size:26px;color:#e2e8f0;"><span>www.deepernova.com</span><span style="background:${accent};padding:10px 26px;border-radius:999px;font-weight:700;">${w}x${h}</span></div></div>`;
    return renderStudioPosterInSandbox({
      ownerKey: cleanOwner,
      filename: args?.filename || `${isSquare ? 'banner' : 'poster'}-${Date.now()}.png`,
      html: args?.html || fallbackHtml,
      width: w,
      height: h
    });
  }

  if (toolName === 'generate_html_landing_page') {
    const fname = String(args?.filename || `page-${Date.now()}.html`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const rel = fname.startsWith('pages/') ? fname : `pages/${fname}`;
    agentSandboxService.writeFile(workspaceScope, rel, String(args?.html || '<h1>Generated Page</h1>'));
    return { ok: true, path: rel };
  }

  if (toolName === 'create_executive_markdown') {
    const rel = String(args?.path || `reports/brief-${Date.now()}.md`);
    agentSandboxService.writeFile(workspaceScope, rel, String(args?.content || '# Executive Brief'));
    return { ok: true, path: rel, bytes: String(args?.content || '').length };
  }

  if (toolName === 'create_csv_spreadsheet') {
    const rel = String(args?.path || `reports/data-${Date.now()}.csv`);
    const headers = Array.isArray(args?.headers) ? args.headers : ['Item', 'Status', 'Owner'];
    const rows = Array.isArray(args?.rows) ? args.rows : [['Campaign Launch', 'Ready', 'Chief of Staff']];
    const csv = [headers.join(','), ...rows.map((r) => (Array.isArray(r) ? r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',') : String(r)))].join('\n');
    agentSandboxService.writeFile(workspaceScope, rel, csv);
    return { ok: true, path: rel, rows: rows.length };
  }

  if (toolName === 'analyze_workspace_files') {
    const files = agentSandboxService.listFiles(workspaceScope);
    return { ok: true, workspaceScope, count: files.length, files: files.slice(0, 40) };
  }

  if (toolName === 'run_python_analytics') {
    const code = String(args?.code || 'print("Office Python Analytics Ready")');
    const res = await agentSandboxService.executeInSandbox(workspaceScope, { language: 'python', code, timeoutMs: 20000 });
    return { ok: res?.exitCode === 0, stdout: res?.stdout || '', stderr: res?.stderr || '', exitCode: res?.exitCode ?? 0 };
  }

  if (toolName === 'canva_check_or_list') {
    return executeCanvaAction(cleanOwner, 'canva.list_designs', args);
  }

  if (toolName === 'instagram_check_quota') {
    return checkInstagramAccount(cleanOwner);
  }

  if (toolName === 'instagram_stage_post') {
    const bots = officeAgentDb.listBots(cleanOwner);
    const botId = bots[0]?.id || 'bot_chief';
    const approval = officeAgentDb.createApproval({
      id: `apr_${uuidv4().slice(0, 8)}`,
      ownerKey: cleanOwner,
      botId,
      provider: 'instagram',
      actionName: 'instagram.publish_post',
      riskLevel: 'high',
      title: 'Publish Instagram Post (via Social MCP)',
      payload: { caption: String(args?.caption || ''), media_id: args?.media_id || '', image_url: args?.image_url || '' },
      previewMeta: {
        mediaId: args?.media_id || '',
        publicMediaPath: args?.media_id ? `/api/office-agent/media/${encodeURIComponent(args.media_id)}` : null
      }
    });
    return { ok: true, status: 'PENDING_HUMAN_APPROVAL', approvalId: approval.id };
  }

  if (toolName === 'schedule_office_routine') {
    const bots = officeAgentDb.listBots(cleanOwner);
    const botId = bots[0]?.id || 'bot_chief';
    const expr = String(args?.scheduleExpr || 'daily:09:00');
    const type = expr.startsWith('every:') ? 'interval' : expr.startsWith('cron:') ? 'cron' : 'daily';
    const routine = officeAgentDb.createRoutine({
      id: `rtn_${uuidv4().slice(0, 8)}`,
      botId,
      ownerKey: cleanOwner,
      name: String(args?.name || 'Automated MCP Routine').slice(0, 90),
      prompt: String(args?.prompt || 'Generate daily executive update.'),
      scheduleType: type,
      scheduleExpr: expr,
      timezone: 'Asia/Jakarta',
      approvalRequired: 1,
      enabled: 1,
      nextRunAt: computeNextRunAt(type, expr)
    });
    return { ok: true, routineId: routine.id, name: routine.name, nextRunAt: routine.nextRunAt };
  }

  throw new Error(`Unknown built-in MCP tool: ${toolName}`);
}

export async function syncMcpServerTools(serverId, ownerKey) {
  const srv = officeAgentDb.getMcpServerRaw(serverId, ownerKey);
  if (!srv) throw new Error('MCP server not found');

  if (srv.transport === 'builtin' || String(srv.endpoint || '').startsWith('builtin://')) {
    const pack = BUILTIN_MCP_PACKS.find((p) => p.endpoint === srv.endpoint);
    const tools = pack ? pack.tools : [];
    const updated = officeAgentDb.upsertMcpServer({
      ...srv,
      toolsJson: JSON.stringify(tools),
      lastSyncAt: Date.now(),
      lastError: ''
    });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      sourceType: 'mcp',
      provider: srv.name,
      actionName: 'mcp.tools_list',
      status: 'ok',
      summary: `Verified ${tools.length} built-in tools on "${srv.name}"`
    });
    return { ok: true, server: updated, tools };
  }

  // Auto-refresh OAuth 2.1 Bearer token if this MCP server is linked to an OAuth provider
  if (String(srv.id || '').startsWith('mcp_oauth_')) {
    const provMatch = String(srv.id).match(/^mcp_oauth_([a-z0-9_]+)_/i);
    if (provMatch?.[1]) {
      await getFreshConnectionCredentials({
        ownerKey,
        provider: provMatch[1],
        decryptVaultSecret,
        encryptVaultSecret,
        maskSecret
      }).catch(() => {});
    }
  }
  const freshSrv = officeAgentDb.getMcpServerRaw(serverId, ownerKey) || srv;
  const decryptedAuth = decryptVaultSecret(freshSrv.authHeaderEnc, freshSrv.iv, freshSrv.authTag);
  const authVal = typeof decryptedAuth === 'object' ? decryptedAuth?.token || '' : (decryptedAuth || '');

  const initReq = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'DeeperNova-OfficeAgent', version: '2.0.0' }
    }
  };
  const listReq = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };

  try {
    let tools = [];
    if (freshSrv.transport === 'stdio') {
      const resps = await callStdioMcp(freshSrv.endpoint, [initReq, { jsonrpc: '2.0', method: 'notifications/initialized' }, listReq]);
      const listResp = resps.find((r) => r.id === 2);
      tools = Array.isArray(listResp?.result?.tools) ? listResp.result.tools : [];
    } else {
      const listResp = await executeRemoteHttpMcpSession(freshSrv.endpoint, authVal, listReq);
      tools = Array.isArray(listResp?.result?.tools) ? listResp.result.tools : [];
    }

    const updated = officeAgentDb.upsertMcpServer({
      ...srv,
      toolsJson: JSON.stringify(tools.map((t) => ({
        name: t.name,
        description: (t.description || '').slice(0, 220),
        inputSchema: t.inputSchema || {}
      }))),
      lastSyncAt: Date.now(),
      lastError: ''
    });

    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      sourceType: 'mcp',
      provider: srv.name,
      actionName: 'mcp.tools_list',
      status: 'ok',
      summary: `Synced ${tools.length} tools from MCP server "${srv.name}"`
    });
    return { ok: true, server: updated, tools };
  } catch (err) {
    officeAgentDb.upsertMcpServer({
      ...srv,
      lastSyncAt: Date.now(),
      lastError: err.message
    });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      sourceType: 'mcp',
      provider: srv.name,
      actionName: 'mcp.tools_list',
      status: 'error',
      summary: `MCP sync failed for "${srv.name}": ${err.message}`
    });
    throw err;
  }
}

export async function invokeMcpServerTool(srv, ownerKey, toolName, args = {}) {
  if (String(srv.id || '').startsWith('mcp_oauth_')) {
    const provMatch = String(srv.id).match(/^mcp_oauth_([a-z0-9_]+)_/i);
    if (provMatch?.[1]) {
      await getFreshConnectionCredentials({
        ownerKey,
        provider: provMatch[1],
        decryptVaultSecret,
        encryptVaultSecret,
        maskSecret
      }).catch(() => {});
    }
  }
  const freshSrv = officeAgentDb.getMcpServerRaw(srv.id, ownerKey) || srv;
  const decryptedAuth = decryptVaultSecret(freshSrv.authHeaderEnc, freshSrv.iv, freshSrv.authTag);
  const authVal = typeof decryptedAuth === 'object' ? decryptedAuth?.token || '' : (decryptedAuth || '');
  const callReq = {
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: toolName, arguments: args || {} }
  };

  let result;
  if (freshSrv.transport === 'builtin' || String(freshSrv.endpoint || '').startsWith('builtin://')) {
    result = await executeBuiltinMcpTool(freshSrv.endpoint, toolName, args || {}, ownerKey);
  } else if (freshSrv.transport === 'stdio') {
    const resps = await callStdioMcp(freshSrv.endpoint, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'DeeperNova-OfficeAgent', version: '2.0.0' } } },
      callReq
    ]);
    result = resps.find((r) => r.id === 10)?.result || resps[resps.length - 1];
  } else {
    const resp = await executeRemoteHttpMcpSession(freshSrv.endpoint, authVal, callReq);
    if (resp?.error) throw new Error(resp.error.message || JSON.stringify(resp.error));
    result = resp?.result ?? resp;
  }

  officeAgentDb.addAuditLog({
    id: `aud_${uuidv4().slice(0, 10)}`,
    ownerKey,
    sourceType: 'mcp',
    provider: srv.name,
    actionName: `mcp:${toolName}`,
    status: 'ok',
    summary: `Executed MCP tool ${toolName} on "${srv.name}"`
  });
  return result;
}

// ============================================================================
// 6. CANVA & INSTAGRAM REAL CONNECTORS + HUMAN APPROVAL GATES
// ============================================================================

async function executeCanvaAction(ownerKey, action, params = {}) {
  const conn = officeAgentDb.findConnectionByProviderRaw(ownerKey, 'canva');
  if (!conn) {
    return {
      ok: false,
      needsConnection: true,
      message: 'Canva belum terhubung di Apps & MCP Vault. Anda dapat menghubungkan Canva Connect OAuth/Access Token di tab Apps & MCP Vault, atau gunakan `render_visual_poster` untuk membuat poster visual 1080x1350 di Sandbox sekarang.'
    };
  }
  const creds = decryptVaultSecret(conn.encryptedCreds, conn.iv, conn.authTag);
  const token = creds?.accessToken || creds?.token || '';
  if (!token) {
    return { ok: false, message: 'Canva access token kosong atau gagal didekripsi.' };
  }

  const headers = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };
  if (action === 'canva.list_designs') {
    const resp = await fetch(`https://api.canva.com/rest/v1/designs?limit=${Math.min(20, Number(params.limit || 10))}`, { headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) return { ok: false, status: resp.status, error: data.message || JSON.stringify(data) };
    return { ok: true, items: data.items || data };
  }

  if (action === 'canva.autofill_and_export') {
    const { brand_template_id, data: fillData = {}, format = 'png' } = params;
    if (!brand_template_id) return { ok: false, error: 'brand_template_id is required for Canva autofill.' };
    const autoResp = await fetch('https://api.canva.com/rest/v1/autofills', {
      method: 'POST',
      headers,
      body: JSON.stringify({ brand_template_id, data: fillData })
    });
    const autoJson = await autoResp.json().catch(() => ({}));
    if (!autoResp.ok) return { ok: false, error: autoJson.message || JSON.stringify(autoJson) };

    const jobId = autoJson?.job?.id;
    let designId = autoJson?.job?.result?.design?.id || null;
    for (let i = 0; i < 8 && jobId && !designId; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const poll = await fetch(`https://api.canva.com/rest/v1/autofills/${jobId}`, { headers }).then((r) => r.json()).catch(() => ({}));
      if (poll?.job?.status === 'success') designId = poll?.job?.result?.design?.id;
      if (poll?.job?.status === 'failed') return { ok: false, error: poll?.job?.error?.message || 'Canva autofill failed' };
    }
    if (!designId) return { ok: false, error: 'Canva autofill timed out waiting for design_id' };

    const expResp = await fetch('https://api.canva.com/rest/v1/exports', {
      method: 'POST',
      headers,
      body: JSON.stringify({ design_id: designId, format: { type: format === 'jpg' ? 'jpg' : 'png' } })
    });
    const expJson = await expResp.json().catch(() => ({}));
    if (!expResp.ok) return { ok: false, designId, error: expJson.message || JSON.stringify(expJson) };
    const expJobId = expJson?.job?.id;
    let urls = [];
    for (let i = 0; i < 8 && expJobId && urls.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const ep = await fetch(`https://api.canva.com/rest/v1/exports/${expJobId}`, { headers }).then((r) => r.json()).catch(() => ({}));
      if (ep?.job?.status === 'success') urls = ep?.job?.urls || [];
      if (ep?.job?.status === 'failed') break;
    }
    return { ok: urls.length > 0, designId, exportUrls: urls };
  }

  return { ok: false, error: `Unknown Canva action: ${action}` };
}

async function checkInstagramAccount(ownerKey) {
  const conn = officeAgentDb.findConnectionByProviderRaw(ownerKey, 'instagram');
  if (!conn) {
    return {
      ok: false,
      needsConnection: true,
      message: 'Akun Instagram Graph API belum dihubungkan di Apps & MCP Vault. Tambahkan IG User ID & Access Token agar pengecekan kuota (50/24h) dan publikasi live aktif.'
    };
  }
  const creds = decryptVaultSecret(conn.encryptedCreds, conn.iv, conn.authTag);
  const token = creds?.accessToken || creds?.token || '';
  const igUserId = creds?.igUserId || conn.externalAccountId || '';
  if (!token || !igUserId) return { ok: false, message: 'IG User ID atau Access Token belum lengkap.' };

  const profileUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}?fields=username,followers_count,media_count&access_token=${encodeURIComponent(token)}`;
  const quotaUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/content_publishing_limit?fields=quota_usage,config&access_token=${encodeURIComponent(token)}`;
  const [profResp, quotaResp] = await Promise.all([
    fetch(profileUrl).then((r) => r.json()).catch((e) => ({ error: { message: e.message } })),
    fetch(quotaUrl).then((r) => r.json()).catch(() => ({}))
  ]);
  if (profResp?.error) return { ok: false, error: profResp.error.message || 'Graph API error' };
  return { ok: true, profile: profResp, publishingLimit: quotaResp?.data?.[0] || quotaResp };
}

async function publishInstagramPostLive(ownerKey, payload = {}, publicOrigin = '') {
  const conn = officeAgentDb.findConnectionByProviderRaw(ownerKey, 'instagram');
  if (!conn) {
    throw new Error('Instagram connection missing in Vault. Connect Instagram Business/Creator Graph API first.');
  }
  const creds = decryptVaultSecret(conn.encryptedCreds, conn.iv, conn.authTag);
  const token = creds?.accessToken || creds?.token || '';
  const igUserId = creds?.igUserId || conn.externalAccountId || '';
  if (!token || !igUserId) throw new Error('Instagram IG User ID or Access Token missing in Vault.');

  let imageUrl = String(payload.image_url || '').trim();
  if (!imageUrl && payload.media_id) {
    const base = (publicOrigin || process.env.PUBLIC_ORIGIN || 'https://www.deepernova.com').replace(/\/+$/, '');
    imageUrl = `${base}/api/office-agent/media/${encodeURIComponent(payload.media_id)}`;
  }
  if (!imageUrl || !imageUrl.startsWith('https://')) {
    throw new Error('Instagram Graph API requires a publicly reachable HTTPS `image_url`.');
  }

  const caption = String(payload.caption || '').slice(0, 2200);

  // Step 1: Create media container
  const createParams = new URLSearchParams({
    image_url: imageUrl,
    caption,
    access_token: token
  });
  const step1Resp = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`, {
    method: 'POST',
    body: createParams
  });
  const step1Json = await step1Resp.json().catch(() => ({}));
  if (!step1Resp.ok || !step1Json.id) {
    throw new Error(`Instagram container creation failed: ${step1Json?.error?.message || JSON.stringify(step1Json)}`);
  }

  const creationId = step1Json.id;
  // Step 1b: Poll container readiness
  let ready = false;
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const st = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(creationId)}?fields=status_code,status&access_token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .catch(() => ({}));
    if (st?.status_code === 'FINISHED' || st?.status_code === 'PUBLISHED') {
      ready = true;
      break;
    }
    if (st?.status_code === 'ERROR' || st?.error) {
      throw new Error(`Instagram container processing error: ${st?.error?.message || st?.status || 'ERROR'}`);
    }
  }
  if (!ready) {
    throw new Error('Instagram media container timed out before reaching FINISHED state.');
  }

  // Step 2: Publish container
  const pubParams = new URLSearchParams({
    creation_id: creationId,
    access_token: token
  });
  const step2Resp = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media_publish`, {
    method: 'POST',
    body: pubParams
  });
  const step2Json = await step2Resp.json().catch(() => ({}));
  if (!step2Resp.ok || !step2Json.id) {
    throw new Error(`Instagram media_publish failed: ${step2Json?.error?.message || JSON.stringify(step2Json)}`);
  }

  return {
    ok: true,
    publishedMediaId: step2Json.id,
    containerId: creationId,
    imageUrl
  };
}

export async function decideApproval({ ownerKey, approvalId, decision, editedPayload = null, note = '', publicOrigin = '' }) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  const approval = officeAgentDb.getApproval(approvalId, cleanOwner);
  if (!approval) throw new Error('Approval item not found');
  if (approval.status !== 'pending') {
    return { approval, alreadyDecided: true };
  }

  if (decision === 'reject') {
    const resolved = officeAgentDb.resolveApproval(approvalId, cleanOwner, 'rejected', note || 'Rejected by user', { rejected: true });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey: cleanOwner,
      botId: approval.botId,
      sourceType: 'approval',
      provider: approval.provider,
      actionName: approval.actionName,
      status: 'rejected',
      summary: `User REJECTED "${approval.title}"`
    });
    return { approval: resolved };
  }

  // Approve -> execute real guarded action
  let payload = {};
  try { payload = JSON.parse(approval.payloadJson || '{}'); } catch { }
  if (editedPayload && typeof editedPayload === 'object') {
    payload = { ...payload, ...editedPayload };
  }

  try {
    let result = { ok: true, executed: true };
    if (approval.actionName === 'instagram.publish_post') {
      result = await publishInstagramPostLive(cleanOwner, payload, publicOrigin);
    } else if (approval.actionName === 'canva.autofill_and_export') {
      result = await executeCanvaAction(cleanOwner, 'canva.autofill_and_export', payload);
      if (!result.ok) throw new Error(result.error || result.message || 'Canva execution failed');
    } else if (approval.actionName.startsWith('mcp:')) {
      const [srvId, toolName] = approval.actionName.slice(4).split('::');
      const srv = officeAgentDb.getMcpServerRaw(srvId, cleanOwner);
      if (!srv) throw new Error('Target MCP server not found');
      result = await invokeMcpServerTool(srv, cleanOwner, toolName, payload);
    } else {
      const nativeRes = await executeApprovedNativeConnectorAction({
        ownerKey: cleanOwner,
        approval,
        payload,
        decryptVaultSecret,
        encryptVaultSecret,
        maskSecret
      });
      if (nativeRes) result = nativeRes;
    }

    const resolved = officeAgentDb.resolveApproval(approvalId, cleanOwner, 'executed', note || 'Approved & executed', result);
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey: cleanOwner,
      botId: approval.botId,
      sourceType: 'approval',
      provider: approval.provider,
      actionName: approval.actionName,
      status: 'ok',
      summary: `Approved & executed "${approval.title}"`,
      detail: result
    });
    officeAgentDb.addMessage({
      id: `msg_${uuidv4().slice(0, 10)}`,
      botId: approval.botId,
      ownerKey: cleanOwner,
      senderType: 'system',
      senderName: 'Approval Guard',
      content: `✅ **Approved & Executed:** ${approval.title}`,
      metadata: { approvalId, result }
    });
    return { approval: resolved, result };
  } catch (err) {
    const resolved = officeAgentDb.resolveApproval(approvalId, cleanOwner, 'failed', note || err.message, { error: err.message });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey: cleanOwner,
      botId: approval.botId,
      sourceType: 'approval',
      provider: approval.provider,
      actionName: approval.actionName,
      status: 'error',
      summary: `Approved "${approval.title}" but execution failed: ${err.message}`
    });
    return { approval: resolved, error: err.message };
  }
}

// ============================================================================
// 7. TOKEN-EFFICIENT AGENTIC ORCHESTRATION & TOOL PARSER
// ============================================================================

function buildCompactBotSystemPrompt({ bot, ownerKey, teammates, connections, mcpServers, skills, workspaceFiles }) {
  const mems = officeAgentDb.listMemories(bot.id, ownerKey).slice(0, 10);
  const memLines = mems.length > 0
    ? mems.map((m) => `- [${m.kind.toUpperCase()}] ${m.content}`).join('\n')
    : '- (no custom memories yet)';

  const teamLines = teammates
    .filter((t) => t.id !== bot.id)
    .map((t) => `- ${t.id} ("${t.name}"): ${t.role}`)
    .join('\n') || '- (no other bots)';

  const connSummary = connections.length > 0
    ? connections.map((c) => `${c.provider}:${c.label}(${c.status})`).join(', ')
    : 'none connected yet (sandbox & web_search active)';

  const mcpIndex = mcpServers
    .filter((m) => m.enabled)
    .map((m) => {
      let names = [];
      try { names = JSON.parse(m.toolsJson || '[]').map((t) => t.name).slice(0, 8); } catch { }
      return `- ${m.name} (${m.id}): tools=[${names.join(', ') || 'not synced'}]`;
    })
    .join('\n') || '- none';

  const skillIndex = skills.slice(0, 5).map((s) => `- ${s.name}${s.triggerPhrase ? ` (trigger: ${s.triggerPhrase})` : ''}`).join('\n') || '- none';
  const fileIndex = workspaceFiles.slice(0, 10).map((f) => `${f.path} (${f.size}B)`).join(', ') || 'empty';

  return `You are **${bot.name}** — ${bot.role} inside DeeperNova Office Agent.
Custom Rules: ${bot.systemRules || 'Be crisp, executive, action-first.'}

[ISOLATED BOT MEMORY]
${memLines}

[TEAMMATES (use delegate_to_bot for specialist handoffs)]
${teamLines}

[CONNECTED APPS & CUSTOM MCP INDEX]
Apps: ${connSummary}
MCP Servers:
${mcpIndex}

[SAVED SHOW-A-BOT SKILLS]
${skillIndex}

[SHARED OFFICE SANDBOX FILES]
${fileIndex}

[TOOL PROTOCOL — CALL ANY TOOL BY EMITTING EXACT XML TAG WITH JSON BODY]
<office_tool name="TOOL_NAME">{"param":"value"}</office_tool>

Available Tools:
1. web_search: {"query":"..."} -> Live DeeperNova + Google web search
2. write_workspace_file: {"path":"reports/brief.md","content":"..."} -> Save doc/code/copy to shared Office workspace
3. read_workspace_file: {"path":"..."} -> Read file in shared workspace
4. render_visual_poster: {"filename":"ig-poster.png","width":1080,"height":1350,"html":"<div style='...'>...</div>"} -> Render studio visual PNG/JPG via headless Chromium
5. inspect_mcp_tool: {"server_id":"...","tool_name":"..."} | call_mcp_tool: {"server_id":"...","tool_name":"...","arguments":{...}} -> Execute real tools on ANY connected Remote MCP (Canva, Figma, Notion, Linear, Atlassian/Jira, Vercel, Cloudflare, Sentry, Webflow, Intercom, PayPal, HuggingFace, or Custom MCP!)
6. computer_open_app: {"app":"canva|google_docs|google_sheets|gmail|google_drive|instagram|notion|github","url":"optional https://..."} -> Open REAL web app in persistent logged-in Cloud Computer VM
7. computer_read_screen: {} -> Read live DOM, login-wall status (needsLogin), and interactive buttons/inputs on Cloud Computer
8. computer_click_element: {"target":"Blank document"} -> Semantic DOM click on visible button/link/menuitem by text, aria-label, or CSS selector!
9. computer_fill_input: {"target":"Email or phone","text":"...","pressEnter":true} -> Semantic DOM input/editor typing (works on inputs, textareas, Notion, Gmail, Google Docs!)
10. computer_click: {"x":640,"y":300} | computer_type: {"x":640,"y":300,"text":"...","pressEnter":true} | computer_press_key: {"key":"Enter|Tab|Escape"} -> Low-level Cloud Computer mouse/keyboard control
11. computer_request_takeover: {"reason":"Please sign into your Google/Canva account on Cloud VM then tell me when ready"} -> Prompts user to log in once (cookies persist permanently!)
12. google.create_doc: {"title":"...","content":"..."} | google.create_sheet: {"title":"...","rows":[[...]]} | google.list_drive_files: {} | google.list_gmail: {} -> Real Google Workspace REST API
13. github.list_repos: {"limit":10} | github.list_issues: {"repo":"owner/repo"} | github.create_issue: {"repo":"owner/repo","title":"...","body":"..."} -> Real GitHub REST API
14. slack.list_channels: {} | slack.read_channel: {"channel":"C..."} | slack.send_message: {"channel":"C...","text":"..."} (Approval Gate) -> Real Slack Web API / Webhook
15. telegram.get_updates: {} | telegram.send_message: {"chat_id":"...","text":"..."} (Approval Gate) -> Real Telegram Bot API
16. discord.send_message: {"channel_id":"...","content":"..."} (Approval Gate) -> Real Discord Bot / Webhook API
17. notion.search: {"query":"..."} | notion.create_page: {"parent_page_id":"...","title":"...","content":"..."} -> Real Notion REST API
18. canva.list_designs: {"limit":10} | canva.autofill_and_export: {"brand_template_id":"...","data":{...}} -> Real Canva REST API
19. instagram.get_account: {} | instagram.publish_post: {"caption":"...","media_id":"...","image_url":"..."} (Approval Gate) -> Real Instagram Graph API
20. whatsapp.send_message: {"to":"628...","text":"..."} (Approval Gate) -> Real WhatsApp Cloud API
21. http.call_connected_api: {"url":"...","method":"GET|POST","body":{...}} -> Call user's Custom REST / Webhook API
22. delegate_to_bot: {"target_bot":"Canva Creative Lead","task":"..."} | save_memory: {"kind":"rule|fact","content":"..."} | request_secure_form: {"provider":"...","label":"...","reason":"..."}

CRITICAL RULES (CLAUDE + GROKBOT REAL EXECUTION STANDARD):
- ZERO FICTIONAL CLAIMS: Never fabricate external URLs, fake document IDs, or pretend an action ran if the tool returned needsConnection or needsLogin.
- 3-PILLAR APP EXECUTION ORDER:
  1) If an Official Remote MCP (Canva, Figma, Notion, Linear, Atlassian, Vercel, Cloudflare, Sentry, etc.) is listed in [CONNECTED APPS & CUSTOM MCP INDEX], call its real tools via call_mcp_tool!
  2) If a Direct Native Connector (GitHub, Slack, Telegram, Discord, Google Workspace, Instagram, WhatsApp, Notion) is in Apps, call its native tool (github.*, slack.*, telegram.*, discord.*, google.*, etc.)!
  3) For web apps (Canva, Google Docs/Sheets/Gmail/Drive, Instagram, Notion, X) when no API token is linked, operate the REAL web app inside the Persistent Cloud Computer: computer_open_app -> computer_read_screen -> if needsLogin=true, call computer_request_takeover and ask the user to log in once on the live Cloud VM screen; if logged in, operate directly with computer_click_element & computer_fill_input!
- Emit at most 2 tool calls per turn, then wait for TOOL OBSERVATION.
- Respond concisely in the user's language without raw XML tags.`;
}

function parseOfficeToolCalls(text = '') {
  const calls = [];
  const regex = /<office_tool\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/office_tool>/gi;
  let m;
  while ((m = regex.exec(String(text))) !== null) {
    const toolName = m[1].trim();
    const rawBody = m[2].trim();
    let args = {};
    try {
      args = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      const jsonMatch = rawBody.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try { args = JSON.parse(jsonMatch[0]); } catch { }
      }
    }
    calls.push({ name: toolName, args });
  }
  return calls;
}

function stripOfficeToolTags(text = '') {
  return String(text || '')
    .replace(/<office_tool\s+name=["'][^"']+["']\s*>[\s\S]*?<\/office_tool>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function callOfficeLlm({ requestedModel, messages }) {
  const { response, modelUsed, platformUsed, lastError } = await dispatchFreeLlmRequest({
    requestedModel: requestedModel || 'nemotron-3.5-lightning',
    messages,
    temperature: 0.45,
    max_tokens: 2400,
    stream: false
  });
  if (!response) {
    throw lastError || new Error('All AI providers failed or are rate-limited');
  }
  const raw = await response.text();
  let content = '';
  try {
    const parsed = JSON.parse(raw);
    content = parsed?.choices?.[0]?.message?.content || parsed?.choices?.[0]?.text || '';
  } catch {
    content = raw;
  }
  return { content, modelUsed, platformUsed };
}

export async function runBotTurn({
  ownerKey,
  botId,
  userMessage,
  sourceType = 'chat',
  modelOverride = '',
  publicOrigin = '',
  depth = 0
}) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  ensureStarterOfficeWorkspace(cleanOwner);

  const bot = officeAgentDb.getBot(botId, cleanOwner);
  if (!bot) throw new Error('Office Bot not found');

  const teammates = officeAgentDb.listBots(cleanOwner);
  const connections = officeAgentDb.listConnections(cleanOwner);
  const mcpServers = officeAgentDb.listMcpServers(cleanOwner);
  const skills = officeAgentDb.listSkills(cleanOwner);
  const workspaceScope = bot.workspaceScope || getOwnerWorkspaceSandboxId(cleanOwner);
  const workspaceFiles = agentSandboxService.listFiles(workspaceScope);

  const runId = `run_${uuidv4().slice(0, 8)}`;
  const startMs = Date.now();
  officeAgentDb.updateBot(bot.id, cleanOwner, { status: 'working' });

  if (sourceType === 'chat' && depth === 0) {
    officeAgentDb.addMessage({
      id: `msg_${uuidv4().slice(0, 10)}`,
      botId: bot.id,
      ownerKey: cleanOwner,
      senderType: 'user',
      senderName: 'You',
      content: userMessage
    });
  }

  const history = officeAgentDb.listMessages(bot.id, cleanOwner, 20)
    .slice(-8)
    .map((m) => ({
      role: m.senderType === 'user' ? 'user' : 'assistant',
      content: String(m.content || '').slice(0, 1400)
    }));

  const systemPrompt = buildCompactBotSystemPrompt({
    bot,
    ownerKey: cleanOwner,
    teammates,
    connections,
    mcpServers,
    skills,
    workspaceFiles
  });

  const conversation = [
    { role: 'system', content: systemPrompt },
    ...history
  ];
  if (sourceType !== 'chat' || depth > 0 || history.length === 0 || history[history.length - 1]?.content !== userMessage) {
    conversation.push({ role: 'user', content: userMessage });
  }

  const toolSteps = [];
  const generatedArtifacts = [];
  const pendingApprovals = [];
  const bridgeEvents = [];
  const secureForms = [];
  let latestBrowserSnapshot = null;
  let finalReply = '';
  let modelUsed = bot.model || 'nemotron-3.5-lightning';
  let platformUsed = 'freellm';

  try {
    const maxIters = depth > 0 ? 3 : 5;
    for (let iter = 0; iter < maxIters; iter++) {
      const llmRes = await callOfficeLlm({
        requestedModel: modelOverride || bot.model || 'nemotron-3.5-lightning',
        messages: conversation
      });
      modelUsed = llmRes.modelUsed || modelUsed;
      platformUsed = llmRes.platformUsed || platformUsed;

      const calls = parseOfficeToolCalls(llmRes.content);
      if (calls.length === 0) {
        finalReply = stripOfficeToolTags(llmRes.content);
        break;
      }

      conversation.push({ role: 'assistant', content: llmRes.content });
      const obsChunks = [];

      for (const call of calls.slice(0, 3)) {
        const stepId = `step_${uuidv4().slice(0, 6)}`;
        let obs = {};
        try {
          if (call.name === 'web_search') {
            const q = String(call.args?.query || userMessage).trim();
            const sr = await webSearchService.searchGoogle(q, 5);
            obs = {
              ok: true,
              query: q,
              results: (sr.results || []).slice(0, 5).map((r) => ({ title: r.title, url: r.url, snippet: (r.snippet || '').slice(0, 200) }))
            };
          } else if (call.name === 'write_workspace_file') {
            const rel = String(call.args?.path || 'notes.md');
            const content = String(call.args?.content || '');
            const saved = agentSandboxService.writeFile(workspaceScope, rel, content);
            generatedArtifacts.push({ path: rel, kind: 'file', size: content.length });
            obs = { ok: true, saved: saved?.path || rel, bytes: content.length };
          } else if (call.name === 'read_workspace_file') {
            const rel = String(call.args?.path || '');
            const content = agentSandboxService.readFile(workspaceScope, rel);
            obs = { ok: true, path: rel, content: String(content || '').slice(0, 3500) };
          } else if (call.name === 'render_visual_poster') {
            const rendered = await renderStudioPosterInSandbox({
              ownerKey: cleanOwner,
              filename: call.args?.filename || `poster-${Date.now()}.png`,
              html: call.args?.html || '<h1>Campaign Visual</h1>',
              width: call.args?.width || 1080,
              height: call.args?.height || 1350
            });
            if (rendered.imagePath) {
              generatedArtifacts.push({
                path: rendered.imagePath,
                kind: 'image',
                mediaId: rendered.mediaId,
                width: rendered.width,
                height: rendered.height
              });
            }
            obs = rendered;
          } else if (call.name === 'canva.list_designs') {
            obs = await executeCanvaAction(cleanOwner, 'canva.list_designs', call.args);
          } else if (call.name === 'canva.autofill_and_export') {
            obs = await executeCanvaAction(cleanOwner, 'canva.autofill_and_export', call.args);
          } else if (call.name === 'instagram.get_account') {
            obs = await checkInstagramAccount(cleanOwner);
          } else if (call.name === 'instagram.publish_post') {
            // MANDATORY HUMAN-IN-THE-LOOP APPROVAL GATE!
            let mediaId = call.args?.media_id || '';
            if (!mediaId && generatedArtifacts.length > 0) {
              const lastImg = [...generatedArtifacts].reverse().find((a) => a.mediaId);
              if (lastImg) mediaId = lastImg.mediaId;
            }
            const approval = officeAgentDb.createApproval({
              id: `apr_${uuidv4().slice(0, 8)}`,
              ownerKey: cleanOwner,
              botId: bot.id,
              runId,
              provider: 'instagram',
              actionName: 'instagram.publish_post',
              riskLevel: 'high',
              title: 'Publish Instagram Post',
              payload: {
                caption: String(call.args?.caption || ''),
                media_id: mediaId,
                image_url: call.args?.image_url || ''
              },
              previewMeta: {
                botName: bot.name,
                mediaId,
                publicMediaPath: mediaId ? `/api/office-agent/media/${encodeURIComponent(mediaId)}` : null
              }
            });
            pendingApprovals.push(approval);
            obs = {
              ok: true,
              status: 'PENDING_HUMAN_APPROVAL',
              approvalId: approval.id,
              message: 'Staged Instagram post in Human Approval Gate. Do NOT pretend it is published yet — tell the user to click Approve & Publish.'
            };
          } else if (call.name === 'delegate_to_bot') {
            if (depth >= 2) {
              obs = { ok: false, error: 'Max inter-bot delegation depth reached (depth=2)' };
            } else {
              const targetHint = String(call.args?.target_bot || call.args?.to || '').toLowerCase();
              const taskText = String(call.args?.task || '');
              const target = teammates.find(
                (t) => t.id !== bot.id && (t.id.toLowerCase() === targetHint || t.name.toLowerCase().includes(targetHint))
              );
              if (!target) {
                obs = { ok: false, error: `Teammate "${call.args?.target_bot}" not found.` };
              } else {
                const bridgeRec = officeAgentDb.addBridgeMessage({
                  id: `brg_${uuidv4().slice(0, 8)}`,
                  ownerKey: cleanOwner,
                  fromBotId: bot.id,
                  toBotId: target.id,
                  taskSummary: taskText.slice(0, 280),
                  payload: { runId }
                });
                const subRes = await runBotTurn({
                  ownerKey: cleanOwner,
                  botId: target.id,
                  userMessage: `[DELEGATED FROM ${bot.name}]: ${taskText}`,
                  sourceType: 'bridge',
                  modelOverride,
                  publicOrigin,
                  depth: depth + 1
                });
                officeAgentDb.completeBridgeMessage(bridgeRec.id, subRes.reply.slice(0, 1200), 'completed');
                bridgeEvents.push({
                  id: bridgeRec.id,
                  from: bot.name,
                  to: target.name,
                  task: taskText,
                  summary: subRes.reply.slice(0, 320),
                  artifacts: subRes.artifacts,
                  approvals: subRes.approvals
                });
                if (Array.isArray(subRes.artifacts)) generatedArtifacts.push(...subRes.artifacts);
                if (Array.isArray(subRes.approvals)) pendingApprovals.push(...subRes.approvals);
                obs = {
                  ok: true,
                  teammate: target.name,
                  reply: subRes.reply,
                  artifactsCreated: subRes.artifacts,
                  approvalsQueued: subRes.approvals?.map((a) => a.id)
                };
              }
            }
          } else if (call.name === 'inspect_mcp_tool') {
            const srv = mcpServers.find((m) => m.id === call.args?.server_id || m.name.toLowerCase() === String(call.args?.server_id || '').toLowerCase());
            if (!srv) obs = { ok: false, error: 'MCP server not found' };
            else {
              let tools = [];
              try { tools = JSON.parse(srv.toolsJson || '[]'); } catch { }
              const found = tools.find((t) => t.name === call.args?.tool_name);
              obs = found ? { ok: true, tool: found } : { ok: false, error: `Tool '${call.args?.tool_name}' not found` };
            }
          } else if (call.name === 'call_mcp_tool') {
            const srv = officeAgentDb.getMcpServerRaw(call.args?.server_id, cleanOwner)
              || mcpServers.find((m) => m.name.toLowerCase() === String(call.args?.server_id || '').toLowerCase());
            if (!srv) obs = { ok: false, error: 'MCP server not found' };
            else {
              const rawSrv = officeAgentDb.getMcpServerRaw(srv.id, cleanOwner);
              obs = { ok: true, result: await invokeMcpServerTool(rawSrv, cleanOwner, call.args?.tool_name, call.args?.arguments || {}) };
            }
          } else if (call.name === 'save_memory') {
            const savedMem = officeAgentDb.addMemory({
              id: `mem_${uuidv4().slice(0, 10)}`,
              botId: bot.id,
              ownerKey: cleanOwner,
              kind: call.args?.kind || 'fact',
              content: String(call.args?.content || '').slice(0, 500),
              source: 'bot',
              pinned: 0
            });
            obs = { ok: true, memoryId: savedMem.id };
          } else if (call.name === 'browser_preview' || call.name === 'computer_open_app') {
            const snap = await persistentBrowserNavigate({
              ownerKey: cleanOwner,
              url: String(call.args?.url || ''),
              app: String(call.args?.app || ''),
              triggeredBy: bot.name
            });
            latestBrowserSnapshot = snap;
            obs = { ok: snap.ok, url: snap.url, title: snap.title, mediaId: snap.mediaId, persistentProfile: true };
          } else if (call.name === 'computer_read_screen') {
            const screen = await persistentBrowserReadDom({ ownerKey: cleanOwner });
            latestBrowserSnapshot = screen;
            obs = {
              ok: true,
              url: screen.url,
              title: screen.title,
              needsLogin: Boolean(screen.needsLogin),
              visibleText: (screen.visibleText || '').slice(0, 900),
              interactiveElements: (screen.interactive || []).slice(0, 28)
            };
          } else if (call.name === 'computer_click_element' || call.name === 'computer_fill_input') {
            const snap = await persistentBrowserSemanticAction({
              ownerKey: cleanOwner,
              mode: call.name === 'computer_fill_input' ? 'fill_input' : 'click_element',
              target: String(call.args?.target || call.args?.text_match || call.args?.selector || ''),
              text: String(call.args?.text || call.args?.value || ''),
              pressEnter: Boolean(call.args?.pressEnter),
              clearFirst: call.args?.clearFirst !== false
            });
            latestBrowserSnapshot = snap;
            obs = {
              ok: snap.ok,
              url: snap.url,
              title: snap.title,
              matchedElement: snap.matchedElement || null,
              step: snap.stepRecorded || null,
              error: snap.error || undefined
            };
          } else if (call.name === 'computer_click' || call.name === 'computer_type' || call.name === 'computer_press_key') {
            const actionType = call.name === 'computer_click' ? 'click' : call.name === 'computer_type' ? 'type' : 'key';
            const snap = await persistentBrowserInteract({
              ownerKey: cleanOwner,
              action: actionType,
              x: call.args?.x,
              y: call.args?.y,
              text: call.args?.text || '',
              key: call.args?.key || 'Enter',
              pressEnter: Boolean(call.args?.pressEnter)
            });
            latestBrowserSnapshot = snap;
            obs = { ok: snap.ok, url: snap.url, title: snap.title, step: snap.stepRecorded };
          } else if (call.name === 'computer_request_takeover') {
            const cur = getPersistentBrowserState(cleanOwner);
            latestBrowserSnapshot = { ...cur, requestTakeover: true, takeoverReason: String(call.args?.reason || 'Please complete login in Cloud Computer, then click Done.') };
            obs = {
              ok: true,
              status: 'TAKEOVER_REQUESTED',
              message: 'Takeover prompt opened on user screen. Ask user to log in once in Cloud Computer (cookies persist!) and tell you when ready.'
            };
          } else if (call.name.startsWith('google.')) {
            await getFreshConnectionCredentials({
              ownerKey: cleanOwner,
              provider: 'google_workspace',
              decryptVaultSecret,
              encryptVaultSecret,
              maskSecret
            }).catch(() => {});
            obs = await executeGoogleWorkspaceApi({
              ownerKey: cleanOwner,
              action: call.name,
              params: call.args || {},
              decryptVaultSecret
            });
          } else if (call.name === 'request_secure_form') {
            const formReq = {
              id: `sform_${uuidv4().slice(0, 8)}`,
              provider: String(call.args?.provider || 'custom').toLowerCase(),
              label: String(call.args?.label || `${call.args?.provider || 'App'} Account`),
              reason: String(call.args?.reason || 'Connect encrypted credentials directly to your Vault.')
            };
            secureForms.push(formReq);
            obs = {
              ok: true,
              status: 'SECURE_FORM_DISPLAYED',
              formId: formReq.id,
              message: 'Encrypted Secure Form widget displayed inline to the user. Credentials go directly into AES-256-GCM Vault and never enter chat history.'
            };
          } else {
            const nativeObs = await executeNativeConnectorTool({
              ownerKey: cleanOwner,
              bot,
              runId,
              toolName: call.name,
              args: call.args || {},
              decryptVaultSecret,
              encryptVaultSecret,
              maskSecret
            });
            if (nativeObs) {
              if (nativeObs.approvalStaged) {
                pendingApprovals.push(nativeObs.approvalStaged);
                const { approvalStaged, ...cleanObs } = nativeObs;
                obs = cleanObs;
              } else {
                obs = nativeObs;
              }
            } else {
              obs = { ok: false, error: `Unknown tool: ${call.name}` };
            }
          }
        } catch (toolErr) {
          obs = { ok: false, error: toolErr.message };
        }

        const status = obs.ok === false ? 'error' : (obs.status === 'PENDING_HUMAN_APPROVAL' ? 'pending_approval' : 'ok');
        toolSteps.push({ id: stepId, name: call.name, args: call.args, status, summary: JSON.stringify(obs).slice(0, 300) });

        officeAgentDb.addAuditLog({
          id: `aud_${uuidv4().slice(0, 10)}`,
          ownerKey: cleanOwner,
          botId: bot.id,
          sourceType,
          provider: call.name.includes('.') ? call.name.split('.')[0] : 'office_runtime',
          actionName: call.name,
          status,
          summary: `${bot.name} called ${call.name} (${status})`,
          detail: { runId, iter }
        });

        obsChunks.push(`[TOOL OBSERVATION for ${call.name}]:\n${JSON.stringify(obs).slice(0, 3200)}`);
      }

      conversation.push({
        role: 'user',
        content: `${obsChunks.join('\n\n')}\n\nProceed with the next tool step OR deliver your clean final response without any <office_tool> tags.`
      });

      if (iter === maxIters - 1) {
        const synth = await callOfficeLlm({
          requestedModel: modelOverride || bot.model || 'nemotron-3.5-lightning',
          messages: [...conversation, { role: 'user', content: 'Provide a concise final executive summary now (no XML tags).' }]
        });
        finalReply = stripOfficeToolTags(synth.content);
      }
    }
  } finally {
    officeAgentDb.updateBot(bot.id, cleanOwner, { status: 'idle' });
  }

  const durationMs = Date.now() - startMs;
  const savedAssistantMsg = officeAgentDb.addMessage({
    id: `msg_${uuidv4().slice(0, 10)}`,
    botId: bot.id,
    ownerKey: cleanOwner,
    senderType: sourceType === 'bridge' ? 'bridge' : (sourceType === 'routine' ? 'routine' : 'assistant'),
    senderName: bot.name,
    content: finalReply || 'Tugas telah diproses.',
    metadata: {
      runId,
      modelUsed,
      platformUsed,
      durationMs,
      toolSteps,
      bridgeEvents,
      artifacts: generatedArtifacts,
      approvalIds: pendingApprovals.map((a) => a.id),
      secureForms,
      browserSnapshot: latestBrowserSnapshot
    }
  });

  return {
    runId,
    botId: bot.id,
    botName: bot.name,
    reply: savedAssistantMsg.content,
    message: savedAssistantMsg,
    modelUsed,
    platformUsed,
    durationMs,
    toolSteps,
    bridgeEvents,
    artifacts: generatedArtifacts,
    approvals: pendingApprovals,
    secureForms,
    browserSnapshot: latestBrowserSnapshot
  };
}

// ============================================================================
// 8. LIVE PERSISTENT CLOUD COMPUTER (COOKIES PERSIST!) + GROUP CHATS
// ============================================================================

export function getCloudBrowserState(ownerKey) {
  return getPersistentBrowserState(normalizeOwnerKey(ownerKey));
}

export async function navigateCloudBrowser({ ownerKey, url = '', app = '', triggeredBy = 'user' }) {
  return persistentBrowserNavigate({
    ownerKey: normalizeOwnerKey(ownerKey),
    url,
    app,
    triggeredBy
  });
}

export async function readCloudBrowserDom(ownerKey) {
  return persistentBrowserReadDom({ ownerKey: normalizeOwnerKey(ownerKey) });
}

export async function interactCloudBrowser({ ownerKey, url = '', action = 'click', x = 640, y = 400, text = '', key = '', deltaY = 480, pressEnter = false }) {
  return persistentBrowserInteract({
    ownerKey: normalizeOwnerKey(ownerKey),
    url,
    action,
    x,
    y,
    text,
    key,
    deltaY,
    pressEnter
  });
}

export async function subscribeCloudScreencast(ownerKey, req, res) {
  return _subscribeCloudScreencast(normalizeOwnerKey(ownerKey), req, res);
}

export async function sendCloudInput(ownerKey, payload = {}) {
  return _sendCloudInput(normalizeOwnerKey(ownerKey), payload);
}

export async function getCloudBrowserAppSessions(ownerKey) {
  return _getCloudBrowserAppSessions(normalizeOwnerKey(ownerKey));
}

export {
  VERIFIED_OAUTH_MCP_REGISTRY,
  getOAuthStateStatus,
  testRealProviderConnection,
  renderCloudDesktopHomeHtml,
  startUniversalMcpOAuth,
  completeUniversalMcpOAuthCallback,
  startGoogleWorkspaceOAuth,
  completeGoogleWorkspaceOAuth,
  executeGoogleWorkspaceApi
};

export async function runWorkspaceTerminalCommand({ ownerKey, command = '' }) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  const workspaceScope = getOwnerWorkspaceSandboxId(cleanOwner);
  const cmd = String(command || '').trim();
  if (!cmd) throw new Error('Terminal command is required');

  const execRes = await agentSandboxService.executeInSandbox(workspaceScope, {
    command: cmd,
    timeoutMs: 20000
  });
  officeAgentDb.addAuditLog({
    id: `aud_${uuidv4().slice(0, 10)}`,
    ownerKey: cleanOwner,
    sourceType: 'chat',
    provider: 'cloud_vm',
    actionName: 'terminal.exec',
    status: execRes?.exitCode === 0 ? 'ok' : 'error',
    summary: `Executed VM command: ${cmd.slice(0, 100)}`
  });
  return {
    ok: execRes?.exitCode === 0,
    stdout: execRes?.stdout || '',
    stderr: execRes?.stderr || '',
    exitCode: execRes?.exitCode ?? 0,
    files: agentSandboxService.listFiles(workspaceScope)
  };
}

export async function runGroupTurn({ ownerKey, groupId, userMessage, modelOverride = '', publicOrigin = '' }) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  ensureStarterOfficeWorkspace(cleanOwner);
  const group = officeAgentDb.getGroup(groupId, cleanOwner);
  if (!group) throw new Error('Group Chat not found');

  let memberIds = [];
  try { memberIds = JSON.parse(group.memberBotIdsJson || '[]'); } catch { }
  const allBots = officeAgentDb.listBots(cleanOwner);
  const members = memberIds.map((id) => allBots.find((b) => b.id === id)).filter(Boolean);
  const leadBot = members.find((b) => b.id === group.leadBotId) || members[0] || allBots[0];
  if (!leadBot) throw new Error('No bots available in group');

  officeAgentDb.addGroupMessage({
    id: `gmsg_${uuidv4().slice(0, 10)}`,
    groupId: group.id,
    ownerKey: cleanOwner,
    senderType: 'user',
    senderName: 'You',
    senderColor: '#0890ff',
    content: userMessage
  });

  const teammateRosterStr = members
    .filter((m) => m.id !== leadBot.id)
    .map((m) => `${m.name} (${m.role})`)
    .join(', ');

  const groupPrompt = `[GROUP CHAT #${group.name} | Members: ${teammateRosterStr || 'Solo'}]\nCoordinate with your teammates via delegate_to_bot when specialist execution helps, then summarize clearly.\n\nUser request: ${userMessage}`;

  const leadRes = await runBotTurn({
    ownerKey: cleanOwner,
    botId: leadBot.id,
    userMessage: groupPrompt,
    sourceType: 'chat',
    modelOverride,
    publicOrigin,
    depth: 0
  });

  // Surface each delegated teammate's concrete update directly in the Group Chat transcript!
  for (const ev of (leadRes.bridgeEvents || [])) {
    const subBot = allBots.find((b) => b.name === ev.to);
    officeAgentDb.addGroupMessage({
      id: `gmsg_${uuidv4().slice(0, 10)}`,
      groupId: group.id,
      ownerKey: cleanOwner,
      senderType: 'assistant',
      senderBotId: subBot?.id || '',
      senderName: ev.to,
      senderColor: subBot?.accentColor || '#06b6d4',
      content: ev.summary || `Completed delegated task: ${ev.task}`,
      metadata: {
        delegatedBy: ev.from,
        artifacts: ev.artifacts || [],
        approvalIds: (ev.approvals || []).map((a) => a.id)
      }
    });
  }

  const savedLeadGroupMsg = officeAgentDb.addGroupMessage({
    id: `gmsg_${uuidv4().slice(0, 10)}`,
    groupId: group.id,
    ownerKey: cleanOwner,
    senderType: 'assistant',
    senderBotId: leadBot.id,
    senderName: leadBot.name,
    senderColor: leadBot.accentColor || '#0890ff',
    content: leadRes.reply,
    metadata: {
      modelUsed: leadRes.modelUsed,
      durationMs: leadRes.durationMs,
      toolSteps: leadRes.toolSteps,
      bridgeEvents: leadRes.bridgeEvents,
      artifacts: leadRes.artifacts,
      approvalIds: (leadRes.approvals || []).map((a) => a.id),
      secureForms: leadRes.secureForms || []
    }
  });

  return { groupId: group.id, leadResult: leadRes, message: savedLeadGroupMsg };
}

// ============================================================================
// 8. ROUTINE RUNNER & BACKGROUND CRON SCHEDULER
// ============================================================================

export async function executeRoutineNow(routineId, ownerKey = null, publicOrigin = '') {
  const routine = officeAgentDb.getRoutine(routineId, ownerKey);
  if (!routine) throw new Error('Routine not found');
  if (activeRoutineLocks.has(routine.id)) {
    throw new Error('Routine is currently executing');
  }
  activeRoutineLocks.add(routine.id);
  const start = Date.now();
  try {
    const res = await runBotTurn({
      ownerKey: routine.ownerKey,
      botId: routine.botId,
      userMessage: `[SCHEDULED ROUTINE: "${routine.name}" | Timezone: ${routine.timezone}]\n${routine.prompt}`,
      sourceType: 'routine',
      publicOrigin
    });
    const nextRunAt = computeNextRunAt(routine.scheduleType, routine.scheduleExpr, Date.now());
    const updated = officeAgentDb.updateRoutine(routine.id, routine.ownerKey, {
      lastRunAt: Date.now(),
      nextRunAt,
      lastStatus: res.approvals?.length ? 'pending_approval' : 'ok',
      lastSummary: (res.reply || '').slice(0, 260)
    });
    return { ok: true, routine: updated, runResult: res, durationMs: Date.now() - start };
  } catch (err) {
    const nextRunAt = computeNextRunAt(routine.scheduleType, routine.scheduleExpr, Date.now());
    const updated = officeAgentDb.updateRoutine(routine.id, routine.ownerKey, {
      lastRunAt: Date.now(),
      nextRunAt,
      lastStatus: 'error',
      lastSummary: err.message.slice(0, 260)
    });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey: routine.ownerKey,
      botId: routine.botId,
      sourceType: 'routine',
      provider: 'scheduler',
      actionName: 'routine.run',
      status: 'error',
      summary: `Routine "${routine.name}" failed: ${err.message}`
    });
    return { ok: false, routine: updated, error: err.message };
  } finally {
    activeRoutineLocks.delete(routine.id);
  }
}

export function startOfficeRoutineScheduler() {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(async () => {
    try {
      const due = officeAgentDb.listDueRoutines(Date.now());
      for (const r of due) {
        if (activeRoutineLocks.has(r.id)) continue;
        executeRoutineNow(r.id, r.ownerKey).catch((e) => {
          console.warn(`[OfficeScheduler] Routine ${r.id} error:`, e.message);
        });
      }
    } catch (err) {
      console.warn('[OfficeScheduler] Tick error:', err.message);
    }
  }, 30000);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
  console.log('⏰ [OfficeAgent] Proactive Routine Scheduler active (30s tick)');
}

export default {
  normalizeOwnerKey,
  getOwnerWorkspaceSandboxId,
  encryptVaultSecret,
  decryptVaultSecret,
  maskSecret,
  ensureStarterOfficeWorkspace,
  computeNextRunAt,
  getPublicMediaFilePath,
  syncMcpServerTools,
  invokeMcpServerTool,
  decideApproval,
  runBotTurn,
  runGroupTurn,
  getCloudBrowserState,
  navigateCloudBrowser,
  interactCloudBrowser,
  runWorkspaceTerminalCommand,
  executeRoutineNow,
  startOfficeRoutineScheduler
};
