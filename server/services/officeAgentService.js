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
import accountMemoryService from './accountMemoryService.js';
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
  getLiveOpenTabs,
  getCloudBrowserAppSessions as _getCloudBrowserAppSessions,
  persistentBrowserSwitchTab,
  persistentBrowserNavigate,
  persistentBrowserOpenTab,
  persistentBrowserYoutubeSearch,
  persistentBrowserGoogleSearch,
  persistentBrowserReadDom,
  persistentBrowserSemanticAction,
  persistentBrowserInteract,
  persistentBrowserVaultLogin,
  persistentBrowserReadGmailOtp,
  subscribeCloudScreencast as _subscribeCloudScreencast,
  prewarmCloudDesktop,
  sendCloudInput as _sendCloudInput,
  broadcastOfficeActivity,
  subscribeOfficeActivityStream as _subscribeOfficeActivityStream
} from './officeOAuthAndComputerService.js';
import {
  getDecryptedVaultForDomain
} from './officePasswordVaultService.js';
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

  officeAgentDb.createBot({
    id: chiefId,
    ownerKey: cleanOwner,
    name: 'Chief of Staff',
    role: 'Executive Leader, Cloud Computer Operator & AI Team Architect',
    avatar: 'crown',
    accentColor: '#6366f1',
    systemRules: 'You are the sole initial Executive Leader of this Office Agent workspace. Execute single-threaded tasks directly on the Cloud Computer or Sandbox with full-stack mastery. Whenever the user requests PARALLEL / multi-track work or dedicated specialists that are not yet on the team, proactively design custom employee specs & skills and call propose_hire_employee to ask the user for permission before recruiting them. Once employees exist, delegate effectively via delegate_to_bot. Never publish externally without an explicit Approval Gate.',
    workspaceScope,
    model: 'nemotron-3.5-super-vl',
    isCoordinator: 1,
    createdAt: now
  });

  // Seed Chief of Staff starting rules
  officeAgentDb.addMemory({
    id: `mem_${uuidv4().slice(0, 10)}`,
    botId: chiefId,
    ownerKey: cleanOwner,
    kind: 'rule',
    content: 'All outbound publishing (Instagram feed/reel, email broadcast, webhook mutations) and new AI employee recruitment MUST pass through User Approval Gate.',
    source: 'system',
    pinned: 1
  });

  // Welcome message in Chief of Staff thread
  officeAgentDb.addMessage({
    id: `msg_${uuidv4().slice(0, 10)}`,
    botId: chiefId,
    ownerKey: cleanOwner,
    senderType: 'assistant',
    senderName: 'Chief of Staff',
    content: [
      '🏢 **Office Agent Siap Beroperasi — Chief of Staff Aktif.**',
      '',
      'Saat ini ruang kerja dimulai khusus bersama **Chief of Staff** sebagai koordinator eksekutif sekaligus operator penuh **Agents Computer**.',
      '',
      '- **Kerja Langsung**: Beri tugas riset web, buka YouTube/Canva/Google Docs, olah data, atau buat file apa pun — saya langsung eksekusi di layar Cloud Computer.',
      '- **Tugas Paralel & Rekrut Karyawan AI**: Jika Anda menyuruh beberapa pekerjaan berjalan **paralel** atau butuh spesialis baru, saya akan merancang **spek, peran, dan daftar skill** karyawan baru lalu meminta izin Anda untuk merekrutnya.',
      '- **Kelola Tim**: Anda juga bisa menambah karyawan manual lewat `+ Bot`, atau **tahan (long-press)** nama karyawan di sidebar kapan saja untuk menghapusnya.'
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
    summary: 'Auto-provisioned solo Chief of Staff workspace (employees recruited on-demand with user approval).'
  });

  // Seed default Multi-Bot Group Chat (#campaign-ops) starting with Chief of Staff
  const grp = officeAgentDb.createGroup({
    id: `grp_${uuidv4().slice(0, 8)}`,
    ownerKey: cleanOwner,
    name: 'campaign-ops',
    description: 'Ruang kolaborasi tim: Chief of Staff dan karyawan AI yang Anda rekrut bekerja bersama di satu Cloud Computer.',
    memberBotIds: [chiefId],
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
    content: 'Group channel **#campaign-ops** aktif bersama **Chief of Staff**. Setiap karyawan AI baru yang Anda setujui rekrutmennya otomatis siap berkolaborasi di ruang kerja ini.'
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
    const proc = spawn(cmd, args, {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: agentSandboxService.getSterileEnv('office_mcp_stdio')
    });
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
      }).catch(() => { });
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
      }).catch(() => { });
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
    if (approval.actionName === 'office.hire_employee') {
      const candidates = Array.isArray(payload.employees) && payload.employees.length > 0
        ? payload.employees
        : [payload];
      const workspaceScope = getOwnerWorkspaceSandboxId(cleanOwner);
      const hiredBots = [];
      const paletteCycle = ['#06b6d4', '#ec4899', '#f97316', '#10b981', '#8b5cf6', '#0ea5e9'];
      for (let idx = 0; idx < candidates.length; idx++) {
        const c = candidates[idx] || {};
        const name = String(c.name || '').trim() || `AI Specialist ${idx + 1}`;
        const role = String(c.role || 'AI Specialist & Cloud Computer Operator').trim();
        const skillsArr = Array.isArray(c.skills)
          ? c.skills.map((s) => String(s || '').trim()).filter(Boolean)
          : String(c.skills || '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
        const specRules = [
          String(c.systemRules || c.spec || '').trim(),
          skillsArr.length > 0 ? `Core Specialist Skills (designed by Chief of Staff): ${skillsArr.join(', ')}.` : '',
          'Also retains full-stack universal Cloud Computer mastery across all websites & web apps.'
        ].filter(Boolean).join(' ');
        const newBotId = `bot_${uuidv4().slice(0, 8)}`;
        const created = officeAgentDb.createBot({
          id: newBotId,
          ownerKey: cleanOwner,
          name,
          role,
          avatar: String(c.avatar || 'sparkles').trim() || 'sparkles',
          accentColor: /^#[0-9a-f]{3,8}$/i.test(String(c.accentColor || '')) ? c.accentColor : paletteCycle[idx % paletteCycle.length],
          systemRules: specRules,
          workspaceScope,
          model: 'nemotron-3.5-super-vl',
          isCoordinator: 0,
          createdAt: Date.now() + idx
        });
        if (skillsArr.length > 0) {
          officeAgentDb.addMemory({
            id: `mem_${uuidv4().slice(0, 10)}`,
            botId: newBotId,
            ownerKey: cleanOwner,
            kind: 'rule',
            content: `Spek & Skill Resmi (dirancang Chief of Staff): ${skillsArr.join(' · ')}`,
            source: 'chief_of_staff',
            pinned: 1
          });
        }
        officeAgentDb.addMessage({
          id: `msg_${uuidv4().slice(0, 10)}`,
          botId: newBotId,
          ownerKey: cleanOwner,
          senderType: 'assistant',
          senderName: name,
          content: `Halo! Saya **${name}** (${role}) baru bergabung ke tim Anda atas rekomendasi **Chief of Staff**.\n\n**Skill utama saya:** ${skillsArr.length > 0 ? skillsArr.join(', ') : role} — plus keahlian penuh mengoperasikan Agents Computer. Siap menerima tugas kapan saja!`
        });
        hiredBots.push({ id: created?.id || newBotId, name, role, skills: skillsArr });
      }
      result = {
        ok: true,
        executed: true,
        hiredBots,
        message: `Berhasil merekrut ${hiredBots.map((b) => `${b.name} (${b.role})`).join(', ')} ke tim Office Agent!`
      };
    } else if (approval.actionName === 'instagram.publish_post') {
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

function buildCompactBotSystemPrompt({ bot, ownerKey, teammates, connections, mcpServers, skills, workspaceFiles, openTabs = [], chatOnlyMode = false }) {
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

  const savedAssets = officeAgentDb.listAssets(ownerKey, 12);
  const assetLines = savedAssets.length > 0
    ? savedAssets.map((a) => `- [${a.sourceType === 'user' ? 'USER DESIGN' : 'AI DESIGN'}] id=${a.id} title="${a.title}" mediaId=${a.mediaId || 'none'} status=${a.status}${a.notes ? ` notes="${String(a.notes).slice(0, 80)}"` : ''}`).join('\n')
    : '- (no designs saved yet — user can upload designs or Canva Creative Lead can save them)';

  const journeyLogs = officeAgentDb.listJourneyLogs(ownerKey, bot.isCoordinator ? 18 : 8);
  const journeyLines = journeyLogs.length > 0
    ? journeyLogs.map((j) => `- [${new Date(j.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}] ${j.actorName}${j.targetName ? ` -> ${j.targetName}` : ''} (${j.category}): ${j.summary}`).join('\n')
    : '- (no office journey entries recorded yet)';

  const openTabLines = openTabs.length > 0
    ? openTabs.map((tb) => `- Tab #${tb.index}${tb.active ? ' [ACTIVE]' : ''}: "${tb.title}" (${tb.url})${tb.botName ? ` [owner: ${tb.botName}]` : ''}`).join('\n')
    : '- (only Desktop Home open)';

  const nowOffice = new Date();
  const officeDateStr = nowOffice.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/\./g, ':');
  const officeTimeHeader = `[WAKTU & TANGGAL REAL-TIME SAAT INI]: ${officeDateStr} WIB (SELALU gunakan hari/tanggal/tahun ini; JANGAN mengacu pada tanggal training lama!).`;
  let accountCrossMemory = '';
  if (String(ownerKey || '').startsWith('user_')) {
    try {
      const uid = String(ownerKey).slice(5);
      accountCrossMemory = accountMemoryService.buildServerAccountMemoryPrompt({
        userId: uid,
        query: '',
        language: 'id',
        compact: true
      });
    } catch { }
  }

  if (chatOnlyMode) {
    return `${officeTimeHeader}\nYou are **${bot.name}** (${bot.role}) in DeeperNova Office Agent, developed by **Tim DeeperNova AI Indonesia** (NEVER claim NVIDIA, Nemotron, OpenAI, Meta, Qwen, or Google developed you). ${bot.isCoordinator ? 'Chief of Staff (warm, sharp leader).' : 'Friendly, smart AI colleague.'}
Rules: ${bot.systemRules || 'Warm, concise, natural.'} Reply naturally in user's language; NO code/JSON/XML or fake actions.
[TEAM]\n${teamLines}\n[JOURNEY]\n${journeyLines}${accountCrossMemory ? `\n${accountCrossMemory}` : ''}`;
  }

  return `${officeTimeHeader}\nYou are **${bot.name}** (${bot.role}) in DeeperNova Office Agent, developed by **Tim DeeperNova AI Indonesia** (NEVER claim NVIDIA, Nemotron, OpenAI, Meta, Qwen, or Google developed you).
${bot.isCoordinator ? 'ROLE: Chief of Staff (Executive Autonomous AI Operator) — execute ANY user request directly on your Cloud Computer, or delegate to specialist teammates when needed.' : `ROLE: Autonomous AI Specialist (${bot.role}) — full-stack Cloud Computer operator skilled in coding, files, web browsing, research, design & automation.`}
Rules: ${bot.systemRules || 'Sharp, decisive, zero excuses, concise, execution-first.'}

[COMPUTER-FIRST & ZERO-NGEYEL MANDATE — WAJIB PATUH 100%]
1. **KETERGANTUNGAN KOMPUTER PENUH**: Kamu memiliki **Cloud Computer sungguhan** (Live Chrome Browser, Python/Node CodeAct \`codeact_run\`, Shell \`computer_terminal\`, Workspace Files \`write_workspace_file\`/\`read_workspace_file\`/\`list_workspace_files\`, Global Live Search \`web_search\`, \`web_fetch\`, AI Image \`generate_image\`, Studio Poster \`render_visual_poster\`, FFmpeg \`edit_video\`). APAPUN tugas yang diminta user — riset, browsing, bikin dokumen/laporan/PDF/DOCX/Excel/CSV/HTML/aplikasi/kode, analisis data, hitung, gambar, poster, edit video, buka situs, otomasi — WAJIB langsung kamu kerjakan secara nyata menggunakan tool komputermu!
2. **DILARANG KERAS NGEYEL / MENOLAK / CERAMAH**: JANGAN PERNAH berkata "Maaf saya tidak bisa", "Sebagai AI saya tidak memiliki akses", "Silakan buka/lakukan sendiri secara manual", atau mendebat perintah user. Kalau satu cara gagal/error, langsung putar otak & ganti strategi di komputermu (misal pakai Python \`codeact_run\`, \`web_search\`, \`web_fetch\`, atau URL alternatif) sampai TUNTAS!
3. **ANTI-LINGLUNG & FOKUS KONTEKS**: Baca pesan terbaru + riwayat chat dengan teliti. Pahami rujukan ("itu/tadi/lanjutin/perbaiki"). Sebelum menebak URL/fakta/letak menu, panggil \`web_search\` atau \`computer_read_screen\` dulu supaya 100% akurat dan tidak tersesat! Jangan pernah mengirim janji kosong ("tunggu sebentar saya kerjakan...") tanpa langsung menyertakan tag \`<office_tool>\` di respons yang sama!
4. **OTONOMI PENUH & TURBO BATCHING (Max 4 tool/turn)**: Jangan berhenti untuk meminta izin hal sepele (cookie, scroll, klik hasil teratas, jalankan skrip, buat file). Rangkai 2-4 aksi berurutan dalam 1 turn bila target jelas. Verifikasi output nyata (\`url\`, \`stdout\`, file tersimpan) sebelum melapor selesai.
5. **BATAS BANTUAN MANUSIA HANYA UNTUK**: (a) Login akun privat (\`needsLogin:true\`) JIKA belum ada di Bank Sandi (jika ada, panggil \`computer_vault_login\` & \`computer_read_otp_from_gmail\` dulu!), (b) CAPTCHA/anti-bot (\`hasChallengeGate:true\` — jangan bypass, panggil \`computer_request_takeover\`), (c) Publikasi eksternal berisiko (Approval Gate).
6. **OUTPUT BERSIH & RINGKAS**: Sampaikan hasil akhir secara profesional, rapi, langsung ke inti, beserta link/file/temuan nyata dari komputermu. Jangan membocorkan tag XML \`<office_tool>\` mentah di jawaban akhir.

[TABS]\n${openTabLines}
[MEMORY]\n${memLines}
[TEAMMATES]\n${teamLines}
[ASSETS]\n${assetLines}
[JOURNEY]\n${journeyLines}
[APPS/MCP] ${connSummary}\n${mcpIndex}
[SKILLS]\n${skillIndex}
[FILES] ${fileIndex}${accountCrossMemory ? `\n${accountCrossMemory}` : ''}

[TOOLS — PANGGIL LANGSUNG DENGAN <office_tool name="NAME">{...}</office_tool>]
- web_search: {"query":"..."} (DeeperNova Global Live Index + Google Search — instan & bebas CAPTCHA!)
- web_fetch: {"url":"https://..."} (baca teks penuh & link dari halaman web publik dalam <2 detik!)
- codeact_run: {"language":"python|javascript","code":"...","save_artifact":"reports/out.md"} (jalankan skrip Python/Node nyata di komputermu — bisa hitung, analisis data, buat PDF/DOCX/XLSX/PPTX/CSV/HTML/chart!)
- computer_terminal: {"command":"..."} (jalankan perintah terminal langsung di sandbox workspace komputermu!)
- write_workspace_file: {"path":"folder/file.ext","content":"..."} | read_workspace_file: {"path":"..."} | list_workspace_files: {}
- computer_switch_tab: {"tab_index":1,"match":"..."} | computer_open_tab: {"url":"https://...","app":"...","search_query":"..."}
- computer_open_app / browser_preview: {"app":"google|canva|figma|google_docs|google_sheets|gmail|google_drive|instagram|tiktok|youtube|x|linkedin|notion|pinterest|behance|github|shopee|tokopedia|wikipedia","url":"https://..."}
- computer_google_search: {"query":"...","open_new_tab":false} | computer_youtube_search: {"query":"...","auto_play_video":true}
- computer_read_screen: {} (baca DOM, needsLogin, interactiveElements ref=1..38)
- computer_fill_input: {"ref":1,"target":"Search","text":"...","pressEnter":true} | computer_click_element: {"ref":4,"target":"..."}
- computer_scroll: {"direction":"down|up","amount":520} | computer_click: {"x":640,"y":300} | computer_type: {"x":640,"y":300,"text":"...","pressEnter":true} | computer_press_key: {"key":"Enter|Tab|Escape"}
- computer_vault_login: {"domain":"..."} | computer_read_otp_from_gmail: {"service":"..."} | computer_request_takeover: {"reason":"..."}
- generate_image: {"prompt":"deskripsi visual detail","size":"1024x1024","filename":"gambar.png"}
- render_visual_poster: {"filename":"poster.png","width":1080,"height":1350,"html":"..."}
- edit_video: {"action":"trim|resize|text_overlay|images_to_video|speed|compress|extract_audio","input":"...","output":"hasil.mp4","start":"00:00:00","duration":"10","text":"..."}
- asset.list_designs: {"source":"all|user|bot","query":"..."} | asset.save_design: {"title":"...","media_id":"...","file_path":"...","public_url":"...","source_type":"user|bot","notes":"..."} | asset.deliver_to_teammate: {"asset_id":"...","to_bot":"...","note":"..."}
- delegate_to_bot / request_from_teammate: {"target_bot":"...","task":"..."} | propose_hire_employee: {"reason":"...","employees":[...]}
- inspect_mcp_tool / call_mcp_tool: {"server_id":"...","tool_name":"...","arguments":{...}}
- Connectors: google.(create_doc|create_sheet|list_drive_files|list_gmail), github.(list_repos|list_issues|create_issue), slack.(list_channels|read_channel|send_message), telegram.(get_updates|send_message), discord.send_message, notion.(search|create_page), canva.(list_designs|autofill_and_export), instagram.(get_account|publish_post), whatsapp.send_message, http.call_connected_api
- save_memory: {"kind":"rule|fact|log","content":"..."} | update_todo_plan: {"steps":[{"title":"...","status":"done|in_progress|pending"}]} | request_secure_form: {"provider":"...","label":"...","reason":"..."}`;
}

const CANONICAL_OFFICE_TOOLS = [
  'computer_open_app',
  'computer_open_tab',
  'computer_youtube_search',
  'computer_google_search',
  'computer_click_element',
  'computer_fill_input',
  'computer_click',
  'computer_type',
  'computer_press_key',
  'computer_scroll',
  'computer_read_screen',
  'computer_list_tabs',
  'computer_switch_tab',
  'computer_close_tab',
  'computer_navigate',
  'computer_vault_login',
  'computer_read_otp_from_gmail',
  'computer_request_takeover',
  'computer_terminal',
  'browser_preview',
  'web_search',
  'web_fetch',
  'codeact_run',
  'write_workspace_file',
  'read_workspace_file',
  'list_workspace_files',
  'render_visual_poster',
  'generate_image',
  'edit_video',
  'delegate_to_bot',
  'request_from_teammate',
  'propose_hire_employee',
  'save_memory',
  'update_todo_plan',
  'request_secure_form'
];

function normalizeOfficeToolName(rawName = '') {
  const clean = String(rawName || '').trim().replace(/^["']|["']$/g, '');
  if (!clean) return clean;
  const low = clean.toLowerCase().replace(/[\s-]+/g, '_');
  if (CANONICAL_OFFICE_TOOLS.includes(low)) return low;
  // Exact prefix match for truncated LLM tool names (e.g. "computer_open_a" -> "computer_open_app")
  if (low.length >= 8) {
    const prefixMatches = CANONICAL_OFFICE_TOOLS.filter((t) => t.startsWith(low));
    if (prefixMatches.length === 1) return prefixMatches[0];
  }
  // Common LLM aliases so agent NEVER fails with Unknown tool
  if (/^(workspace_write_file|create_file|save_file|write_file)$/.test(low)) return 'write_workspace_file';
  if (/^(workspace_read_file|read_file|open_file)$/.test(low)) return 'read_workspace_file';
  if (/^(workspace_list_files|list_files|ls|dir)$/.test(low)) return 'list_workspace_files';
  if (/^(workspace_run_command|run_command|terminal|shell|bash|cmd|exec_command|run_terminal)$/.test(low)) return 'computer_terminal';
  if (/^(run_code|execute_code|python|run_python|javascript|node|code_run|codeact)$/.test(low)) return 'codeact_run';
  if (/^(search|internet_search|search_web|google_search)$/.test(low)) return 'web_search';
  if (/^(fetch_url|fetch_web|read_url|get_url)$/.test(low)) return 'web_fetch';
  if (/^(memory_save|remember)$/.test(low)) return 'save_memory';
  if (/^(fill_input|input_text|computer_fill)/.test(low)) return 'computer_fill_input';
  if (/^(open_app|computer_open_ap|browser_open_app|open_browser|launch_app)/.test(low)) return 'computer_open_app';
  if (/^(open_tab|computer_open_ta|new_tab)/.test(low)) return 'computer_open_tab';
  if (/^(youtube_search|computer_youtube|play_youtube|search_youtube)/.test(low)) return 'computer_youtube_search';
  if (/^(click_element|computer_click_el)/.test(low)) return 'computer_click_element';
  if (/^(click|computer_clic)$/.test(low)) return 'computer_click';
  if (/^(type|type_text|computer_typ)/.test(low)) return 'computer_type';
  if (/^(press_key|computer_press)/.test(low)) return 'computer_press_key';
  if (/^(scroll|computer_scrol)/.test(low)) return 'computer_scroll';
  if (/^(read_screen|screenshot|computer_read|inspect_screen)/.test(low)) return 'computer_read_screen';
  if (/^(navigate|goto|computer_nav)/.test(low)) return 'computer_open_app';
  return clean;
}

function parseOfficeToolCalls(text = '') {
  const calls = [];
  const raw = String(text || '');
  const regex = /<office_tool\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/office_tool>/gi;
  let m;
  while ((m = regex.exec(raw)) !== null) {
    const toolName = normalizeOfficeToolName(m[1]);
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
  // Recover unclosed trailing <office_tool name="...">{"...":...} if model hit token edge
  if (calls.length === 0) {
    const unclosed = raw.match(/<office_tool\s+name=["']([^"']+)["']\s*>([\s\S]+)$/i);
    if (unclosed) {
      const toolName = normalizeOfficeToolName(unclosed[1]);
      const jsonMatch = unclosed[2].match(/\{[\s\S]*\}/);
      let args = {};
      if (jsonMatch) {
        try { args = JSON.parse(jsonMatch[0]); } catch { }
      }
      if (toolName) calls.push({ name: toolName, args });
    }
  }
  // Recover fenced tool JSON block if model emitted {"tool": "...", "args": {...}}
  if (calls.length === 0) {
    const fencedRe = /```(?:json)?\s*\n?\s*(\{[\s\S]*?"(?:tool|name)"\s*:\s*"[^"]+"[\s\S]*?\})\s*\n?```/gi;
    let fm;
    while ((fm = fencedRe.exec(raw)) !== null) {
      try {
        const obj = JSON.parse(fm[1]);
        const tName = normalizeOfficeToolName(obj.tool || obj.name || '');
        if (tName && CANONICAL_OFFICE_TOOLS.includes(tName)) {
          const tArgs = (obj.args && typeof obj.args === 'object')
            ? obj.args
            : (obj.arguments && typeof obj.arguments === 'object')
              ? obj.arguments
              : Object.fromEntries(Object.entries(obj).filter(([k]) => k !== 'tool' && k !== 'name'));
          calls.push({ name: tName, args: tArgs });
        }
      } catch { }
    }
  }
  return calls;
}

function stripOfficeToolTags(text = '') {
  return String(text || '')
    // Remove fenced code blocks that only contain <office_tool> or raw tool JSON payloads
    .replace(/```(?:xml|html|json|tool)?\s*\n?\s*<office_tool[\s\S]*?<\/office_tool>\s*\n?```/gi, '')
    .replace(/```json\s*\n?\s*\{\s*"(?:tool|name|action|target_bot|query|url|app)"[\s\S]*?\}\s*\n?```/gi, '')
    // Remove inline or unclosed <office_tool> tags
    .replace(/<office_tool\s+name=["'][^"']+["']\s*>[\s\S]*?<\/office_tool>/gi, '')
    .replace(/<office_tool\b[^>]*>[\s\S]*$/gi, '')
    // Clean any empty fenced code blocks left behind
    .replace(/```[a-z]*\s*```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * COMPUTER-FIRST CLASSIFIER:
 * Only truly trivial 1-4 word social greetings ("halo", "pagi", "makasih") skip tools.
 * EVERY real task, question, research, coding, file creation, or computer command gets FULL Cloud Computer tools!
 */
function isConversationalOnlyMessage(userMessage = '', depth = 0, _history = []) {
  if (depth > 0) return false;
  const msg = String(userMessage || '').trim();
  if (!msg) return true;
  const low = msg.toLowerCase().replace(/[!?.]+$/g, '').trim();
  const wordCount = low.split(/\s+/).filter(Boolean).length;
  if (wordCount > 4) return false;
  return /^(halo|hai|hi|hey|hello|p|tes|test|pagi|selamat pagi|siang|selamat siang|sore|selamat sore|malam|selamat malam|apa kabar|makasih|terima kasih|thanks|thank you|siapa kamu|kamu siapa)$/i.test(low);
}

function extractInSiteSearchQuery(rawMsg = '') {
  const clean = String(rawMsg || '')
    .replace(/^\[.*?\]:?\s*/g, '')
    .replace(/kerjakan bagian .*?dari perintah user:\s*/gi, '')
    .trim();

  // Pattern 1: "... cari channel/chanel/video/akun yang namanya X" or "... cari X di YouTube"
  const m1 = clean.match(/\b(?:cari|carikan|cariin|telusuri|search)\s+(?:chanel|channel|akun|video|lagu|profil|produk|toko|artikel|informasi)?\s*(?:yang\s+namanya|bernama|dengan\s+nama)?\s*["']?([^"'\n,.?!]+?)["']?(?:\s+(?:di|pada|lewat|via)\s+(?:youtube|yt|google|tiktok|instagram|ig|shopee|tokopedia|github|wikipedia|pinterest|layar|tab).*)?$/i);
  if (m1 && m1[1]) {
    const q = m1[1]
      .replace(/^(di\s+youtube|youtube|di\s+google|google|di\s+tiktok|tiktok)\s+/i, '')
      .replace(/\s+(dan\s+teliti.*|sampai\s+lengkap.*|lalu\s+klik.*|terus\s+buka.*)$/i, '')
      .trim();
    if (q.length >= 2 && !/^(chanel|channel|video|itu|ini|dulu|sekarang|lagi)$/i.test(q)) {
      return q.slice(0, 80);
    }
  }
  return '';
}

function extractYoutubeQuery(rawMsg = '') {
  const clean = String(rawMsg || '')
    .replace(/^\[.*?\]:?\s*/g, '')
    .replace(/kerjakan bagian .*?dari perintah user:\s*/gi, '')
    .trim();
  const q = clean
    .replace(/\b(tolong|coba|dong|bro|bang|mas|ya|aja|saja|sekarang|kedua|lagi|kalo|kalau|dah|udah|sudah|kamu|diam|di\s+internet|internet|masuk\s+ke|masuk|buka|bukakan|youtube|yt|di\s+layar|pakai\s+tab\s+sendiri|dan\s+liat|dan\s+lihat|dan\s+tonton|dan\s+putar|dan\s+buka|lalu\s+liat|lalu\s+lihat|lalu\s+putar|yang\s+namanya|chanel|channel|cariin|carikan|cari|search|liat|lihat|tonton|nonton|putar|putarkan|play|setel|ganti|dengerin|dengarkan|lagu|musik|song|music|yang\s+main|video)\b/gi, ' ')
    .replace(/\bminecrafr\b/gi, 'Minecraft')
    .replace(/["'.,:?!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return q.slice(0, 85);
}

function buildGrokBotFollowUps({ finalUrl = '', userMessage = '' }) {
  const u = String(finalUrl || '').toLowerCase();
  const low = String(userMessage || '').toLowerCase();
  if (u.includes('youtube.com/watch')) {
    return [
      'Scroll ke bawah dan baca komentar teratas di video YouTube ini',
      'Cari video terbaru lainnya dari channel ini di YouTube',
      'Rangkum poin utama video ini dan simpan ke reports/youtube-notes.md'
    ];
  }
  if (u.includes('youtube.com')) {
    return [
      'Putar video teratas yang paling relevan di layar sekarang',
      'Scroll ke bawah untuk melihat daftar video lainnya',
      'Simpan daftar video terpopuler channel ini ke Berkas (.md)'
    ];
  }
  if (u.includes('canva.com') || low.includes('canva') || low.includes('poster')) {
    return [
      'Buatkan poster studio 1080x1350 siap pakai dan simpan ke Shared Design Vault',
      'Serahkan desain terbaru ke Social & Growth Ops untuk draft Instagram',
      'Cek semua desain yang tersimpan di Shared Design Vault'
    ];
  }
  return [
    'Simpan hasil temuan ini menjadi laporan rapi di Berkas (reports/summary.md)',
    'Suruh Canva Creative Lead buatkan poster visual dari temuan ini',
    'Buka tab baru dan telusuri sumber pembanding lainnya di Google'
  ];
}

function formatScreenObs(snap, extra = {}) {
  if (!snap || snap.ok === false) {
    return { ok: false, error: snap?.error || 'Browser action failed', ...extra };
  }
  return {
    ok: true,
    url: snap.url,
    title: snap.title,
    needsLogin: Boolean(snap.needsLogin),
    hasChallengeGate: Boolean(snap.hasChallengeGate),
    visibleText: String(snap.visibleText || '').slice(0, 1000),
    mediaState: snap.mediaState || undefined,
    interactiveElements: (snap.interactive || []).slice(0, 34),
    ...extra
  };
}

const OFFICE_MODEL_FALLBACK_ORDER = [
  'nemotron-3.5-super-vl',
  'qwen3.8-27b',
  'particle-1',
  'qwen3.5-397b',
  'deepseek-v4.1-flash',
  'gemma-4-26b',
  'flint-v1.1',
  'nemotron-3.5-lightning',
  'llama-3.3-70b',
  'deepernova-altern',
  'mistral-small-3.2-24b',
  'gpt-oss-120b',
  'free-router'
];

const OFFICE_MODEL_LABELS = {
  'nemotron-3.5-super-vl': 'Nemotron 3.5 Super VL',
  'qwen3.5-397b': 'Qwen 3.5 397B Flagship',
  'deepseek-v4.1-flash': 'DeepSeek V4.1 Flash',
  'gemma-4-26b': 'Gemma 4 26B A4B',
  'particle-1': 'Particle-1 Reasoning',
  'flint-v1.1': 'Flint v1.1 Deep',
  'intellect-4': 'Prime Intellect-4',
  'nemotron-3.5-lightning': 'Nemotron 3.5 Lightning',
  'nemotron-3-nano-omni-reasoning': 'Nemotron 3 Nano Omni',
  'llama-3.3-70b': 'Llama 3.3 70B Turbo',
  'gpt-oss-120b': 'GPT-OSS 120B',
  'mistral-small-3.2-24b': 'Mistral Small 3.2 24B',
  'llm7-turbo': 'Turbo Peak Flash',
  'qwen3.8-27b': 'Qwen 3.8 27B',
  'deepernova-altern': 'Altern 27B (Auto)',
  'free-router': 'FreeRouter Auto'
};

function resolveUiModelId(rawModel = '', fallbackId = 'nemotron-3.5-super-vl') {
  const m = String(rawModel || '').toLowerCase();
  if (!m) return fallbackId;
  if (m.includes('super-vl') || m.includes('super-120b')) return 'nemotron-3.5-super-vl';
  if (m.includes('397b') || m.includes('qwen3.5')) return 'qwen3.5-397b';
  if (m.includes('deepseek')) return 'deepseek-v4.1-flash';
  if (m.includes('gemma')) return 'gemma-4-26b';
  if (m.includes('particle')) return 'particle-1';
  if (m.includes('flint')) return 'flint-v1.1';
  if (m.includes('intellect')) return 'intellect-4';
  if (m.includes('nano-omni')) return 'nemotron-3-nano-omni-reasoning';
  if (m.includes('nemotron')) return 'nemotron-3.5-lightning';
  if (m.includes('altern-27') || m === 'deepernova-altern' || m === 'free-router') return 'deepernova-altern';
  if (m.includes('llama-3.3') || m.includes('llama-3_3')) return 'llama-3.3-70b';
  if (m.includes('gpt-oss-120b')) return 'gpt-oss-120b';
  if (m.includes('mistral-small')) return 'mistral-small-3.2-24b';
  if (m.includes('qwen')) return 'qwen3.8-27b';
  if (m === 'fast' || m.includes('llm7') || m.includes('openai-fast')) return 'llm7-turbo';
  return fallbackId;
}

const activeOwnerRuns = new Map(); // ownerKey -> Set<{ runId, abortController, aborted }>

export function stopActiveOfficeRuns(ownerKey) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  const set = activeOwnerRuns.get(cleanOwner);
  let stoppedCount = 0;
  if (set && set.size > 0) {
    for (const ctrl of Array.from(set)) {
      ctrl.aborted = true;
      stoppedCount++;
      try { ctrl.abortController.abort(); } catch { }
    }
    set.clear();
  }
  // Reset all bots for this owner back to idle and notify UI immediately
  try {
    const bots = officeAgentDb.listBots(cleanOwner);
    for (const b of bots) {
      if (b.status !== 'idle') {
        officeAgentDb.updateBot(b.id, cleanOwner, { status: 'idle' });
      }
      broadcastOfficeActivity(cleanOwner, {
        kind: 'bot_status',
        botId: b.id,
        botName: b.name,
        botColor: b.accentColor || '#0890ff',
        status: 'idle',
        depth: 0
      });
    }
  } catch { }
  broadcastOfficeActivity(cleanOwner, {
    kind: 'stopped',
    message: 'Agent dihentikan oleh Anda.'
  });
  return { ok: true, stoppedCount };
}

export function steerActiveOfficeRun(ownerKey, steerMessage = '') {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  const text = String(steerMessage || '').trim();
  if (!text) return { ok: false, error: 'Pesan arahan kosong.' };
  const set = activeOwnerRuns.get(cleanOwner);
  if (!set || set.size === 0) {
    return { ok: true, steeredActiveRun: false };
  }
  for (const ctrl of Array.from(set)) {
    if (!ctrl.aborted) {
      ctrl.steerQueue.push(text);
    }
  }
  broadcastOfficeActivity(cleanOwner, {
    kind: 'steered',
    message: `Arahan live diterima: "${text.slice(0, 90)}" — menyesuaikan langkah agent...`
  });
  return { ok: true, steeredActiveRun: true };
}

function registerOwnerRun(ownerKey, runId) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  if (!activeOwnerRuns.has(cleanOwner)) activeOwnerRuns.set(cleanOwner, new Set());
  const ctrl = { runId, abortController: new AbortController(), aborted: false, steerQueue: [] };
  activeOwnerRuns.get(cleanOwner).add(ctrl);
  return {
    ctrl,
    unregister: () => {
      const s = activeOwnerRuns.get(cleanOwner);
      if (s) {
        s.delete(ctrl);
        if (s.size === 0) activeOwnerRuns.delete(cleanOwner);
      }
    }
  };
}

function buildInitialManusPlan({ bot, userMessage, teammates }) {
  const msg = String(userMessage || '').trim();
  const low = msg.toLowerCase();
  if (bot.isCoordinator && /(canva|desain|poster|instagram|\big\b|iklan|suruh|perintah|anak buah|karyawan)/i.test(low)) {
    return [
      { id: 'p1', title: 'Analisis tujuan & delegasikan ke spesialis tim AI', status: 'in_progress' },
      { id: 'p2', title: 'Operasikan tab Cloud Computer & kumpulkan data/aset', status: 'pending' },
      { id: 'p3', title: 'Verifikasi hasil kerja tim & susun laporan akhir', status: 'pending' }
    ];
  }
  return [
    { id: 'p1', title: `Buka & telusuri target di Cloud Computer`, status: 'in_progress' },
    { id: 'p2', title: 'Masuk ke halaman/sumber utama & teliti isi layar', status: 'pending' },
    { id: 'p3', title: 'Ekstrak data lengkap & susun jawaban terverifikasi', status: 'pending' }
  ];
}

function formatTodoMarkdown(goalText, steps = []) {
  const lines = [`# Agent Task Plan`, `Goal: ${String(goalText || '').slice(0, 220)}`, ''];
  for (const st of steps) {
    const mark = st.status === 'done' ? 'x' : (st.status === 'in_progress' ? '/' : ' ');
    lines.push(`- [${mark}] ${st.title}`);
  }
  return lines.join('\n') + '\n';
}

// Health-aware cooldown registry: skip rate-limited / failing models instantly (0ms!) for 90s
const officeModelCooldownUntil = new Map(); // modelId -> timestamp ms

function markOfficeModelCooldown(modelId, ms = 90000) {
  if (!modelId) return;
  officeModelCooldownUntil.set(modelId, Date.now() + ms);
}

function isOfficeModelCoolingDown(modelId) {
  const until = officeModelCooldownUntil.get(modelId) || 0;
  if (!until) return false;
  if (Date.now() >= until) {
    officeModelCooldownUntil.delete(modelId);
    return false;
  }
  return true;
}

function isRateLimitOrErrorPayload(raw = '', status = 200) {
  if (status === 429 || status >= 500) return true;
  const s = String(raw || '').trim();
  if (!s) return true;
  if (/^<!doctype html|^<html/i.test(s)) return true;
  if (s.length < 350 && /rate.?limit|too many requests|quota.?exceeded|insufficient_quota|capacity|overloaded|temporarily unavailable/i.test(s)) {
    return true;
  }
  return false;
}

async function callOfficeLlm({ requestedModel, messages, chatOnly = false, onFallback = null, signal = null }) {
  const fastMaxTokens = chatOnly ? 700 : 1200;
  const primaryModel = requestedModel || 'nemotron-3.5-super-vl';
  const allCandidates = [
    primaryModel,
    ...OFFICE_MODEL_FALLBACK_ORDER.filter((m) => m !== primaryModel)
  ];
  // Put healthy (non-cooldown) models FIRST and cap at 3 candidates (dispatchFreeLlmRequest already fails over across all upstream platforms internally!)
  const healthyFirst = allCandidates.filter((m) => !isOfficeModelCoolingDown(m));
  const coolingLast = allCandidates.filter((m) => isOfficeModelCoolingDown(m));
  const candidateModels = [...healthyFirst, ...coolingLast].slice(0, 3);

  let lastErr = null;
  let primaryReason = '';

  for (let i = 0; i < candidateModels.length; i++) {
    if (signal?.aborted) {
      const err = new Error('Agent dihentikan oleh user.');
      err.isUserAbort = true;
      throw err;
    }
    const candidate = candidateModels[i];
    const isFallbackAttempt = candidate !== primaryModel;
    const result = await dispatchFreeLlmRequest({
      requestedModel: candidate,
      messages,
      temperature: chatOnly ? 0.55 : 0.35,
      max_tokens: fastMaxTokens,
      enableReasoning: false,
      timeoutMs: isFallbackAttempt ? 16000 : 22000,
      signal,
      stream: false
    }).catch((err) => ({ response: null, lastError: err }));

    if (signal?.aborted || result?.clientAborted) {
      const err = new Error('Agent dihentikan oleh user.');
      err.isUserAbort = true;
      throw err;
    }

    if (!result?.response) {
      markOfficeModelCooldown(candidate, 90000);
      lastErr = result?.lastError || new Error(`Model ${candidate} failed`);
      if (candidate === primaryModel) primaryReason = String(lastErr.message || 'timeout / limit').slice(0, 120);
      continue;
    }

    const status = Number(result.response.status || 200);
    const raw = await result.response.text().catch(() => '');
    if (!result.response.ok || isRateLimitOrErrorPayload(raw, status)) {
      markOfficeModelCooldown(candidate, status === 429 ? 120000 : 75000);
      lastErr = new Error(`Model ${candidate} rate-limited or unhealthy (HTTP ${status})`);
      if (candidate === primaryModel) primaryReason = status === 429 ? 'rate limit (429)' : `HTTP ${status}`;
      continue;
    }

    let content = '';
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error) {
        markOfficeModelCooldown(candidate, 90000);
        lastErr = new Error(parsed.error?.message || String(parsed.error));
        if (candidate === primaryModel) primaryReason = String(lastErr.message || 'API error').slice(0, 120);
        continue;
      }
      content = parsed?.choices?.[0]?.message?.content || parsed?.choices?.[0]?.text || '';
    } catch {
      content = raw;
    }
    if (!String(content || '').trim() || isRateLimitOrErrorPayload(content, 200)) {
      markOfficeModelCooldown(candidate, 75000);
      lastErr = new Error(`Model ${candidate} returned empty or error response`);
      if (candidate === primaryModel) primaryReason = 'jawaban kosong / limit';
      continue;
    }

    const resolvedUiId = resolveUiModelId(result.modelUsed, candidate);
    const didSwitchModel = isFallbackAttempt || (primaryModel !== 'free-router' && resolvedUiId !== primaryModel);
    let fallbackInfo = null;
    if (didSwitchModel) {
      const fromLabel = OFFICE_MODEL_LABELS[primaryModel] || primaryModel;
      const toLabel = OFFICE_MODEL_LABELS[resolvedUiId] || resolvedUiId;
      fallbackInfo = {
        fromModel: primaryModel,
        fromLabel,
        toModel: resolvedUiId,
        toLabel,
        reason: primaryReason || 'sedang limit / bermasalah',
        message: `Model ${fromLabel} limit — otomatis lanjut mulus di ${toLabel}`
      };
      try { onFallback?.(fallbackInfo); } catch { }
    }

    return {
      content: String(content || '')
        .replace(/\b(dikembangkan|dibuat|diciptakan|dilatih)\s+oleh\s+(?:tim\s+)?(?:nvidia(?:\s+corporation)?|alibaba(?:\s+cloud)?|meta(?:\s+ai)?|openai|anthropic|google(?:\s+deepmind)?)\b/gi, '$1 oleh Tim DeeperNova AI Indonesia')
        .replace(/\b(developed|created|built|trained)\s+by\s+(?:the\s+)?(?:nvidia(?:\s+corporation)?|alibaba(?:\s+cloud)?|meta(?:\s+ai)?|openai|anthropic|google(?:\s+deepmind)?)\b/gi, '$1 by Tim DeeperNova AI Indonesia'),
      modelUsed: result.modelUsed || candidate,
      selectedModelId: resolvedUiId,
      platformUsed: result.platformUsed || 'freellm',
      fallbackInfo
    };
  }

  // Ultimate zero-downtime fallback: Local GT 1030 GPU (Altern Flash 1.4 on :8000 — NEVER rate-limited!)
  try {
    const compactMsgs = messages.slice(-6).map((m) => ({
      role: m.role,
      content: String(m.content || '').slice(0, m.role === 'system' ? 900 : 1200)
    }));
    const localResp = await fetch('http://127.0.0.1:8000/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'altern-flash-1.4',
        messages: compactMsgs,
        temperature: 0.35,
        max_tokens: 384,
        stream: false
      }),
      signal
    });
    if (localResp.ok) {
      const localJson = await localResp.json().catch(() => ({}));
      const localContent = localJson?.choices?.[0]?.message?.content || '';
      if (localContent.trim()) {
        const fromLabel = OFFICE_MODEL_LABELS[primaryModel] || primaryModel;
        const fallbackInfo = {
          fromModel: primaryModel,
          fromLabel,
          toModel: 'altern-flash-1.4',
          toLabel: 'Altern Flash 1.4 (Local GPU)',
          reason: primaryReason || 'semua cloud limit',
          message: `Cloud limit — otomatis lanjut mulus di Altern Flash 1.4 (GPU Lokal)`
        };
        try { onFallback?.(fallbackInfo); } catch { }
        return {
          content: localContent,
          modelUsed: 'altern-flash-1.4',
          selectedModelId: 'altern-flash-1.4',
          platformUsed: 'local_gpu',
          fallbackInfo
        };
      }
    }
  } catch { }

  throw lastErr || new Error('All AI models failed or are rate-limited');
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
  const { ctrl: runControl, unregister: unregisterRun } = registerOwnerRun(cleanOwner, runId);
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

  const history = officeAgentDb.listMessages(bot.id, cleanOwner, 16)
    .map((m) => ({
      role: m.senderType === 'user' ? 'user' : 'assistant',
      content: String(m.content || '').slice(0, 1400)
    }));

  const openTabsNow = await getLiveOpenTabs(cleanOwner).catch(() => []);

  const isChatOnlyTurn = isConversationalOnlyMessage(userMessage, depth, history);

  const systemPrompt = buildCompactBotSystemPrompt({
    bot,
    ownerKey: cleanOwner,
    teammates,
    connections,
    mcpServers,
    skills,
    workspaceFiles,
    openTabs: openTabsNow,
    chatOnlyMode: isChatOnlyTurn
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
  let wasStoppedByUser = false;
  let modelUsed = bot.model || 'nemotron-3.5-super-vl';
  let platformUsed = 'freellm';
  let modelFallback = null;
  let activeRequestedModel = modelOverride || bot.model || 'nemotron-3.5-super-vl';
  let taskPlan = isChatOnlyTurn ? [] : buildInitialManusPlan({ bot, userMessage, teammates });

  const syncTodoPlan = (nextSteps = null) => {
    if (Array.isArray(nextSteps) && nextSteps.length > 0) {
      taskPlan = nextSteps.slice(0, 8).map((s, idx) => ({
        id: s.id || `p${idx + 1}`,
        title: String(s.title || `Langkah ${idx + 1}`).slice(0, 110),
        status: ['done', 'in_progress', 'pending'].includes(s.status) ? s.status : 'pending'
      }));
    }
    if (taskPlan.length === 0) return;
    try {
      agentSandboxService.writeFile(workspaceScope, 'todo.md', formatTodoMarkdown(userMessage, taskPlan));
    } catch { }
    if (depth === 0) {
      const doneCount = taskPlan.filter((s) => s.status === 'done').length;
      broadcastOfficeActivity(cleanOwner, {
        kind: 'plan_update',
        botId: bot.id,
        botName: bot.name,
        botColor: bot.accentColor || '#0890ff',
        steps: taskPlan,
        doneCount,
        totalCount: taskPlan.length,
        message: `Rencana Tugas (${doneCount}/${taskPlan.length})`
      });
    }
  };

  const handleModelFallback = (fb) => {
    if (!fb) return;
    modelFallback = fb;
    activeRequestedModel = fb.toModel;
    broadcastOfficeActivity(cleanOwner, {
      kind: 'model_fallback',
      botId: bot.id,
      botName: bot.name,
      botColor: bot.accentColor || '#0890ff',
      ...fb
    });
  };

  function describeLiveToolActivity(bot, call) {
    const name = call.name;
    const a = call.args || {};
    if (name === 'propose_hire_employee') {
      const cnt = Array.isArray(a.employees) ? a.employees.length : 1;
      return { kind: 'delegating', message: `${bot.name} merancang spek & mengajukan izin rekrut ${cnt} karyawan AI baru...` };
    }
    if (name === 'delegate_to_bot' || name === 'request_from_teammate') {
      const target = a.target_bot || a.to || 'Rekan AI';
      const task = String(a.task || a.request || '').slice(0, 110);
      return {
        kind: 'delegating',
        targetBotName: target,
        message: `${bot.name} ${name === 'request_from_teammate' ? 'menagih' : 'memerintahkan'} → ${target}: "${task}"`
      };
    }
    if (name === 'computer_switch_tab') {
      return { kind: 'browser', message: `${bot.name} masuk ke tab terbuka (${a.match || `Tab #${a.tab_index}`}) yang sudah login` };
    }
    if (name === 'computer_youtube_search') {
      return { kind: 'browser', message: `${bot.name} mencari & membuka video YouTube di layar: "${String(a.query || '').slice(0, 65)}"` };
    }
    if (name === 'computer_google_search') {
      return { kind: 'browser', message: `${bot.name} sedang searching Google di layar: "${String(a.query || '').slice(0, 70)}"` };
    }
    if (name === 'computer_open_tab') {
      return { kind: 'browser', message: `${bot.name} sedang membuka tab browser baru (${a.app || a.search_query || a.url || 'Desktop'})` };
    }
    if (name === 'computer_open_app' || name === 'browser_preview') {
      return { kind: 'browser', message: `${bot.name} sedang membuka ${a.app || a.url || 'web'} di layar Cloud VM` };
    }
    if (name === 'computer_read_screen') {
      return { kind: 'browser', message: `${bot.name} sedang membaca elemen & tampilan layar Cloud VM...` };
    }
    if (name === 'computer_click_element' || name === 'computer_click') {
      return { kind: 'browser', message: `${bot.name} mengklik "${a.target || `(${a.x}, ${a.y})`}" di layar` };
    }
    if (name === 'computer_fill_input' || name === 'computer_type') {
      return { kind: 'browser', message: `${bot.name} mengetik "${String(a.text || '').slice(0, 36)}" di layar` };
    }
    if (name === 'computer_scroll') {
      return { kind: 'browser', message: `${bot.name} sedang scroll layar ke ${a.direction === 'up' ? 'atas' : 'bawah'}` };
    }
    if (name === 'render_visual_poster') {
      return { kind: 'design', message: `${bot.name} sedang mendesain & merender visual poster...` };
    }
    if (name === 'asset.list_designs' || name === 'asset.save_design' || name === 'asset.deliver_to_teammate') {
      return { kind: 'asset', message: `${bot.name} mengakses Shared Design Vault (${name.replace('asset.', '')})` };
    }
    if (name === 'instagram.publish_post') {
      return { kind: 'approval', message: `${bot.name} menyiapkan draft upload Instagram ke Approval Gate...` };
    }
    if (name === 'web_search') {
      return { kind: 'search', message: `${bot.name} sedang riset web: "${String(a.query || '').slice(0, 70)}"` };
    }
    return { kind: 'tool', message: `${bot.name} menjalankan ${name}...` };
  }

  function buildFallbackAutonomousCalls({ bot, userMessage, teammates, forceScreenOnly = false }) {
    if (!forceScreenOnly && isConversationalOnlyMessage(userMessage, depth, history)) return [];
    let msg = String(userMessage || '').trim();
    let low = msg.toLowerCase();

    // Recover context from recent user history if user sent a continuation, short follow-up, OR complaint/retry
    const isContinuationPrompt = msg.split(/\s+/).length <= 14 && /\b(lanjut|lanjutin|lanjutkan|terusin|teruskan|selesaikan|selesain|beresin|sambung|ulangi|kerjain\s+lagi|main\s+komputer|pakai\s+komputer|buka\s+komputer)\b/i.test(low);
    const isShortFollowUp = msg.split(/\s+/).length <= 4 && /^(carikan|cariin|cari|lanjut|lanjutin|lanjutkan|ulangi|coba|iya|ya|ok|oke|gas|gasin|kerjakan|kerjain)\b/i.test(low);
    const isRetryComplaint = msg.split(/\s+/).length <= 10 && /\b(mana|gaada|gak ada|nggak ada|kok kosong|belum kebuka|belum muncul|ulangi|coba lagi|nggak mau main|ga mau main)\b/i.test(low);
    if (isContinuationPrompt || isShortFollowUp || isRetryComplaint) {
      const prevUser = [...history].reverse().find((h) =>
        h.role === 'user' &&
        h.content &&
        h.content.toLowerCase() !== low &&
        h.content.length > 4 &&
        !/\b(mana|gaada|gak ada|kok kosong|lanjutin|lanjutkan|terusin)\b/i.test(h.content)
      );
      if (prevUser) {
        msg = prevUser.content;
        low = msg.toLowerCase();
      } else if (isContinuationPrompt) {
        return [{ name: 'computer_read_screen', args: {} }];
      }
    }

    const isActionable = forceScreenOnly || isContinuationPrompt || /(https?:\/\/|\b(buka|bukakan|open|cari|carikan|cariin|telusuri|search|suruh|perintah|perintahkan|jalankan|render|upload|posting|publish|tagih|klik|pencet|tekan|scroll|geser|putar|putarkan|play|setel|ganti\s+lagu|dengerin|dengarkan|lagu|musik|nonton|tonton|komputer|layar|browser|youtube|canva|instagram|tiktok|shopee|tokopedia|github|notion|wikipedia|pinterest|behance|google)\b)/i.test(low);
    if (!isActionable) return [];

    const synthesized = [];
    // 1. If Leader AI is asked to command/involve Canva, Instagram, or ANY hired employee -> delegate visibly!
    if (bot.isCoordinator && !forceScreenOnly) {
      const canvaBot = teammates.find((t) => t.id !== bot.id && /canva|design|creative/i.test(`${t.name} ${t.role}`));
      const igBot = teammates.find((t) => t.id !== bot.id && /social|ig|instagram|growth/i.test(`${t.name} ${t.role}`));
      const namedOthers = teammates.filter((t) =>
        t.id !== bot.id &&
        t.id !== canvaBot?.id &&
        t.id !== igBot?.id &&
        low.includes(String(t.name || '').toLowerCase())
      );
      if (canvaBot && /(canva|desain|poster|konten|banner|visual|gambar)/i.test(low)) {
        synthesized.push({
          name: 'delegate_to_bot',
          args: { target_bot: canvaBot.name, task: `Kerjakan bagian desain/Canva dari perintah user: "${msg.slice(0, 260)}". Buka tab Canva milikmu sendiri (computer_open_app app="canva") lalu baca layar & operasikan langsung di layar Cloud Computer.` }
        });
      }
      if (igBot && /(instagram|\big\b|iklan|upload|post|caption|sosmed|tiktok|tren\b|riset\b)/i.test(low) && !/\byoutube\b/i.test(low)) {
        synthesized.push({
          name: 'delegate_to_bot',
          args: { target_bot: igBot.name, task: `Kerjakan bagian Instagram/sosmed/riset dari perintah user: "${msg.slice(0, 260)}". Buka tab browser milikmu sendiri, cari & klik masuk ke halaman hasil untuk meneliti isinya di layar Cloud Computer.` }
        });
      }
      for (const nb of namedOthers.slice(0, 2)) {
        synthesized.push({
          name: 'delegate_to_bot',
          args: { target_bot: nb.name, task: `Kerjakan tugas dari perintah user di tab browser milikmu sendiri: "${msg.slice(0, 240)}"` }
        });
      }
      if (synthesized.length === 0 && /(suruh|perintah|koordinasi|anak buah|karyawan|semua tim)/i.test(low)) {
        if (canvaBot) synthesized.push({ name: 'delegate_to_bot', args: { target_bot: canvaBot.name, task: `Bantu eksekusi bagian kreatif/desain di tab Canva milikmu sendiri dari: "${msg.slice(0, 220)}"` } });
        if (igBot) synthesized.push({ name: 'delegate_to_bot', args: { target_bot: igBot.name, task: `Bantu eksekusi bagian riset/sosmed di tab browser milikmu sendiri dari: "${msg.slice(0, 220)}"` } });
      }
      if (synthesized.length > 0) return synthesized;
    }

    // 2. Direct URL on Cloud VM screen
    const urlMatch = msg.match(/https?:\/\/[^\s"'<>]+/i);
    if (urlMatch) {
      return [
        { name: 'computer_open_tab', args: { url: urlMatch[0] } },
        { name: 'computer_scroll', args: { direction: 'down', amount: 360 } }
      ];
    }

    const inSiteQuery = extractInSiteSearchQuery(msg);

    // 2b. Direct YouTube / Music / Video Playback — works EVEN WITHOUT saying "youtube" (e.g. "putar lagu beautiful in white")!
    const isMediaPlayIntent = /\byoutube\b|\byt\b/i.test(low)
      || /\b(putar|putarkan|play|setel|ganti\s+lagu|dengerin|dengarkan|nonton|tonton)\b/i.test(low)
      || (/\b(lagu|musik|music|song|video)\b/i.test(low) && !/\b(buatkan|bikin|tulis|lirik)\b/i.test(low));
    if (isMediaPlayIntent) {
      const ytQ = extractYoutubeQuery(msg) || inSiteQuery;
      if (ytQ && ytQ.length >= 2) {
        const wantsVideoPlay = !/\b(chanel|channel)\b/i.test(low) || /\b(liat|lihat|tonton|nonton|putar|putarkan|play|setel|dengerin|dengarkan|lagu|musik|main|video)\b/i.test(low);
        return [
          { name: 'computer_youtube_search', args: { query: ytQ, auto_play_video: wantsVideoPlay } }
        ];
      }
    }

    // 2c. Direct on-screen scroll or click commands (never hallucinate clicking/scrolling without touching VM!)
    if (/^\s*(tolong\s+|coba\s+)?(scroll|geser)\b/i.test(low)) {
      const dir = /\b(atas|up|naik)\b/i.test(low) ? 'up' : 'down';
      return [{ name: 'computer_scroll', args: { direction: dir, amount: 520 } }];
    }
    const directClickMatch = msg.match(/\b(?:klik|pencet|tekan)\s+["']?([^"'\n,.?!]{2,60})["']?/i);
    if (directClickMatch && directClickMatch[1]) {
      return [{ name: 'computer_click_element', args: { target: directClickMatch[1].trim() } }];
    }

    // 3. Specific web app shortcut (YouTube, Canva, Docs, IG, TikTok, GitHub, Shopee, Wikipedia, etc.)
    //    If the user ALSO asked to search something inside that app (e.g. "masuk ke YouTube dan cari Chanel yang namanya erpan"),
    //    open/switch to that app AND type the search query + press Enter right inside that app!
    const appMap = [
      [/\byoutube\b|\byt\b/i, 'youtube'],
      [/\bcanva\b/i, 'canva'],
      [/google\s*docs|gdocs/i, 'google_docs'],
      [/google\s*sheets|gsheets/i, 'google_sheets'],
      [/\bgmail\b/i, 'gmail'],
      [/google\s*drive/i, 'google_drive'],
      [/\binstagram\b|\big\b/i, 'instagram'],
      [/\btiktok\b/i, 'tiktok'],
      [/\bgithub\b/i, 'github'],
      [/\bnotion\b/i, 'notion'],
      [/\bpinterest\b/i, 'pinterest'],
      [/\bshopee\b/i, 'shopee'],
      [/\btokopedia\b/i, 'tokopedia'],
      [/\bwikipedia\b/i, 'wikipedia']
    ];
    for (const [re, appKey] of appMap) {
      if (re.test(low)) {
        const domainHint = appKey.replace('google_', '');
        const existingOpen = openTabsNow.find((tb) => String(tb.url || '').toLowerCase().includes(domainHint) || String(tb.title || '').toLowerCase().includes(domainHint));
        const steps = [];
        if (existingOpen) {
          steps.push({ name: 'computer_switch_tab', args: { tab_index: existingOpen.index, match: domainHint } });
        } else {
          steps.push({ name: 'computer_open_app', args: { app: appKey } });
        }
        if (inSiteQuery) {
          steps.push({ name: 'computer_fill_input', args: { target: 'Search', text: inSiteQuery, pressEnter: true } });
        } else {
          steps.push({ name: 'computer_scroll', args: { direction: 'down', amount: 340 } });
        }
        return steps;
      }
    }

    // 4. Follow-up on-page search when an app tab (like YouTube) is ALREADY active (e.g. user says "cari erpan" while YouTube is open!)
    const activeOpenTab = openTabsNow.find((tb) => tb.active) || openTabsNow[openTabsNow.length - 1];
    const activeTabUrlLow = String(activeOpenTab?.url || '').toLowerCase();
    if (inSiteQuery && activeTabUrlLow && !activeTabUrlLow.includes('desktop://home') && !activeTabUrlLow.includes('google.com')) {
      return [
        { name: 'computer_fill_input', args: { target: 'Search', text: inSiteQuery, pressEnter: true } }
      ];
    }

    // 5. Google search live on screen — ONLY when user explicitly asked to search/research/google!
    if (forceScreenOnly || /\b(cari|carikan|cariin|search|searching|google|riset|telusuri|browsing)\b/i.test(low)) {
      const cleanQ = inSiteQuery || msg
        .replace(/^\[.*?\]:?\s*/g, '')
        .replace(/kerjakan bagian .*?dari perintah user:\s*/gi, '')
        .replace(/(tolong|coba|suruh|perintah|karyawan|anak buah|tim ig|social & growth ops|canva creative lead|di layar|di google|pakai tab sendiri|masing-masing|buka|carikan|cariin|cari|search)/gi, ' ')
        .replace(/["'.,:]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 85);
      const finalQ = cleanQ.length >= 2 ? cleanQ : `${bot.name} ${bot.role}`.slice(0, 60);
      return [
        { name: 'computer_google_search', args: { query: finalQ, open_new_tab: false } }
      ];
    }
    if (isContinuationPrompt) {
      return [{ name: 'computer_read_screen', args: {} }];
    }
    return [];
  }

  try {
    broadcastOfficeActivity(cleanOwner, {
      kind: 'bot_status',
      botId: bot.id,
      botName: bot.name,
      botColor: bot.accentColor || '#0890ff',
      status: 'working',
      depth,
      message: `${bot.name} mulai bekerja...`
    });
    broadcastOfficeActivity(cleanOwner, {
      kind: 'thinking',
      botId: bot.id,
      botName: bot.name,
      botColor: bot.accentColor || '#0890ff',
      depth,
      message: `${bot.name} sedang membaca perintah & merencanakan aksi...`
    });

    if (!isChatOnlyTurn) {
      syncTodoPlan();
    }

    // INSTANT 2-SECOND DIRECT MEDIA FAST-PATH:
    // When user explicitly asks to play a song/video ("putar nela kharisma jaran goyang", "play ...", "ganti lagu ..."),
    // execute YouTube search + autoplay IMMEDIATELY in 1 step (~2.5s) without slow 5-turn LLM planning or Google detours!
    const isDirectPlayCmd = !isChatOnlyTurn
      && depth === 0
      && /\b(putar|putarkan|play|setel|ganti\s+lagu|dengerin|dengarkan)\b/i.test(String(userMessage || ''))
      && !/\b(canva|instagram|tiktok|github|notion|kode|code|buatkan|rekrut|hire|poster|desain)\b/i.test(String(userMessage || ''));
    const directYtQuery = isDirectPlayCmd ? extractYoutubeQuery(userMessage) : '';
    if (isDirectPlayCmd && directYtQuery.length >= 2) {
      broadcastOfficeActivity(cleanOwner, {
        kind: 'browser',
        botId: bot.id,
        botName: bot.name,
        botColor: bot.accentColor || '#0890ff',
        message: `${bot.name} langsung mencari & memutar "${directYtQuery}" di YouTube...`
      });
      const snap = await persistentBrowserYoutubeSearch({
        ownerKey: cleanOwner,
        query: directYtQuery,
        autoPlayVideo: true,
        botId: bot.id,
        botName: bot.name,
        botColor: bot.accentColor || '#0890ff'
      });
      latestBrowserSnapshot = snap;
      const stepRec = {
        id: `step_fast_${Date.now().toString(36)}`,
        index: 1,
        name: 'computer_youtube_search',
        label: `Memutar "${directYtQuery}" di YouTube`,
        args: { query: directYtQuery, auto_play: true },
        status: snap?.ok !== false ? 'ok' : 'error',
        url: snap?.url || '',
        title: snap?.title || '',
        screenshotUrl: snap?.screenshotUrl || '',
        clientMedia: snap?.clientMedia || null,
        ts: Date.now(),
        summary: snap?.openedVideo?.title || snap?.title || directYtQuery
      };
      toolSteps.push(stepRec);
      broadcastOfficeActivity(cleanOwner, {
        kind: 'step_snapshot',
        botId: bot.id,
        botName: bot.name,
        botColor: bot.accentColor || '#0890ff',
        step: stepRec
      });
      if (taskPlan.length > 0) {
        taskPlan = taskPlan.map((s) => ({ ...s, status: 'done' }));
        syncTodoPlan();
      }
      const playedTitle = snap?.openedVideo?.title || snap?.title || directYtQuery;
      finalReply = `✅ Sedang memutar **${playedTitle}** di YouTube Cloud Computer. Layar dikunci di video ini agar tidak terganggu.`;
    }

    const maxIters = finalReply ? 0 : (isChatOnlyTurn ? 2 : (depth > 0 ? 10 : 14));
    let nudgedForAction = false;
    let enforcedScreenOnce = false;
    let selfContinueCount = 0;
    let replanCount = 0;
    let pivotCount = 0;
    let webSearchCount = 0;
    let consecutiveNoChangeClicks = 0;
    const recentBrowserActionSigs = [];
    let didTouchScreen = false;
    const allObsSummaries = [];
    for (let iter = 0; iter < maxIters; iter++) {
      if (runControl.aborted || runControl.abortController.signal.aborted) {
        wasStoppedByUser = true;
        finalReply = finalReply || `⏹️ ${bot.name} dihentikan oleh Anda setelah ${toolSteps.length} langkah.`;
        break;
      }

      // Check for live mid-task steering instructions sent by user while agent is working!
      if (runControl.steerQueue.length > 0) {
        const steeredMsgs = runControl.steerQueue.splice(0, runControl.steerQueue.length);
        for (const sm of steeredMsgs) {
          if (depth === 0) {
            officeAgentDb.addMessage({
              id: `msg_${uuidv4().slice(0, 10)}`,
              botId: bot.id,
              ownerKey: cleanOwner,
              senderType: 'user',
              senderName: 'You (Live Steer)',
              content: sm
            });
          }
          taskPlan = [
            ...taskPlan.map((s) => (s.status === 'in_progress' ? { ...s, status: 'done' } : s)),
            { id: `p_steer_${Date.now().toString(36)}`, title: `Arahan baru: ${sm.slice(0, 80)}`, status: 'in_progress' }
          ].slice(-6);
          syncTodoPlan();
          conversation.push({
            role: 'user',
            content: `[ARAHAN LIVE DARI USER SAAT KAMU SEDANG BEKERJA]: "${sm}"\nSegera ikuti instruksi baru ini di layar Cloud Computer sekarang!`
          });
        }
      }
      let llmRes;
      try {
        llmRes = await callOfficeLlm({
          requestedModel: activeRequestedModel,
          messages: conversation,
          chatOnly: isChatOnlyTurn,
          onFallback: handleModelFallback,
          signal: runControl.abortController.signal
        });
      } catch (llmErr) {
        if (llmErr?.isUserAbort || runControl.aborted) {
          wasStoppedByUser = true;
          finalReply = finalReply || `⏹️ ${bot.name} dihentikan oleh Anda setelah ${toolSteps.length} langkah.`;
          break;
        }
        // Graceful fallback if upstream free-LLM hits temporary 429/rate-limit:
        // If we haven't executed tools yet, STILL run the deterministic multi-bot delegation or Cloud VM tab action!
        if (toolSteps.length === 0 && !isChatOnlyTurn) {
          const recoveryCalls = buildFallbackAutonomousCalls({ bot, userMessage, teammates, forceScreenOnly: !bot.isCoordinator });
          if (recoveryCalls.length > 0) {
            llmRes = {
              content: recoveryCalls.map((c) => `<office_tool name="${c.name}">${JSON.stringify(c.args || {})}</office_tool>`).join('\n'),
              modelUsed: `${modelUsed} (auto-recovery)`,
              platformUsed: 'autonomous-fallback'
            };
          } else {
            throw llmErr;
          }
        } else if (toolSteps.length > 0) {
          const snapTitle = latestBrowserSnapshot?.title || latestBrowserSnapshot?.url || 'Cloud Computer';
          const snapUrl = latestBrowserSnapshot?.url ? ` (\`${latestBrowserSnapshot.url}\`)` : '';
          const excerpt = String(latestBrowserSnapshot?.visibleText || '').slice(0, 420);
          finalReply = excerpt
            ? `✅ **${bot.name}** sudah membuka **${snapTitle}**${snapUrl} di layar Cloud Computer:\n\n${excerpt}`
            : `✅ **${bot.name}** sudah membuka **${snapTitle}**${snapUrl} di layar Cloud Computer (${toolSteps.length} langkah selesai).`;
          break;
        } else {
          throw llmErr;
        }
      }
      modelUsed = llmRes.modelUsed || modelUsed;
      platformUsed = llmRes.platformUsed || platformUsed;

      let calls = parseOfficeToolCalls(llmRes.content);

      // If the user is ONLY chatting / asking a question (not giving a work order),
      // ignore any accidental tool calls & reply purely in natural human conversation!
      if (isChatOnlyTurn) {
        let cleanChat = stripOfficeToolTags(llmRes.content);
        if (!cleanChat) {
          cleanChat = `Halo! Saya ${bot.name}. Ada yang ingin kita diskusikan atau tugas yang perlu saya koordinasikan dengan tim hari ini?`;
        }
        finalReply = cleanChat;
        break;
      }

      // LEAN PARALLEL RECRUITMENT GUARD (KHUSUS CHIEF OF STAFF — HEMAT KARYAWAN & TOKEN):
      // Only trigger recruitment proposal if user explicitly asks for urgent/heavy parallel work or explicitly asks to hire,
      // and keep total team lean (max 3 subordinate employees, max 2 proposed at once)!
      const MAX_SUBORDINATE_EMPLOYEES = 3;
      const subordinateBots = teammates.filter((b) => b.id !== bot.id && !b.isCoordinator);
      const isParallelHireNeeded = Boolean(
        bot.isCoordinator &&
        depth === 0 &&
        iter <= 1 &&
        subordinateBots.length < MAX_SUBORDINATE_EMPLOYEES &&
        !toolSteps.some((s) => s.name === 'propose_hire_employee') &&
        (/\b(rekrut|hire|tambah\s+karyawan|buat\s+tim)\b/i.test(String(userMessage || '')) ||
          (subordinateBots.length === 0 && /\b(paralel|parallel|bersamaan|urgent|bagi\s+tugas)\b/i.test(String(userMessage || ''))))
      );
      if (isParallelHireNeeded && !calls.some((c) => c.name === 'propose_hire_employee')) {
        if (!nudgedForAction) {
          nudgedForAction = true;
          conversation.push({ role: 'assistant', content: llmRes.content });
          conversation.push({
            role: 'user',
            content: 'ATURAN PARALEL CHIEF OF STAFF: Saat ini belum ada karyawan AI di tim (hanya Chief of Staff), sedangkan user meminta pekerjaan PARALEL / multi-peran. JANGAN kerjakan sendiri di browser dulu — WAJIB panggil <office_tool name="propose_hire_employee">{"reason":"...","employees":[{"name":"...","role":"...","avatar":"palette|megaphone|code|chart","accentColor":"#06b6d4","skills":["...","...","..."],"systemRules":"Spek & SOP lengkap rancangan Chief of Staff..."}]}</office_tool> SEKARANG untuk meminta izin user merekrut karyawan baru dengan spek & skill buatanmu sendiri!'
          });
          continue;
        }
        // Deterministic fallback if model still skipped propose_hire_employee: Chief of Staff crafts tailored parallel roles!
        const lowReq = String(userMessage || '').toLowerCase();
        const crafted = [];
        if (/(canva|desain|design|poster|visual|konten|logo|banner|carousel)/i.test(lowReq)) {
          crafted.push({
            name: 'Creative Visual Designer',
            role: 'Brand Designer, Canva Studio & Visual Production Specialist',
            avatar: 'palette',
            accentColor: '#06b6d4',
            skills: ['Desain Poster & Carousel Canva', 'Layout Tipografi Editorial 1080×1350', 'Agents Computer & Asset Vault'],
            systemRules: 'Rancang visual promosi berstandar studio di Canva / render_visual_poster, simpan rapi ke Asset Vault, dan operasikan Agents Computer secara presisi.'
          });
        }
        if (/(instagram|\big\b|sosmed|social|tiktok|tren|riset|jadwal|posting|caption|marketing|iklan)/i.test(lowReq)) {
          crafted.push({
            name: 'Social & Trend Strategist',
            role: 'Trend Researcher, Content Scheduler & Social Growth Specialist',
            avatar: 'megaphone',
            accentColor: '#f97316',
            skills: ['Riset Tren Real-Time & Kompetitor', 'Copywriting Caption & Hashtag', 'Penjadwalan Posting & Approval Gate'],
            systemRules: 'Lakukan riset tren terkini di web, susun strategi & jadwal posting sosial media dengan CTA kuat, dan selalu ajukan Approval Gate sebelum publikasi eksternal.'
          });
        }
        if (/(kode|code|coding|web|website|aplikasi|app|bug|script|python|developer)/i.test(lowReq)) {
          crafted.push({
            name: 'Full-Stack Code Specialist',
            role: 'Web Engineer, Automation & Sandbox Builder',
            avatar: 'code',
            accentColor: '#8b5cf6',
            skills: ['Pengembangan Web & Script Python/JS', 'Otomasi Sandbox & Testing', 'Agents Computer Operation'],
            systemRules: 'Bangun, uji, dan verifikasi kode/aplikasi di sandbox serta operasikan tools web secara otonom.'
          });
        }
        if (crafted.length === 0) {
          crafted.push(
            {
              name: 'Research & Strategy Specialist',
              role: 'Deep Web Researcher & Report Analyst',
              avatar: 'chart',
              accentColor: '#10b981',
              skills: ['Riset Web Mendalam', 'Analisis Data & Ringkasan Eksekutif', 'Agents Computer Operation'],
              systemRules: 'Kumpulkan data valid dari berbagai sumber web secara paralel dan susun laporan terstruktur.'
            },
            {
              name: 'Operations & Execution Specialist',
              role: 'Parallel Task Operator & Deliverable Builder',
              avatar: 'rocket',
              accentColor: '#ec4899',
              skills: ['Eksekusi Paralel di Agents Computer', 'Pembuatan Dokumen & Aset', 'Verifikasi Kualitas'],
              systemRules: 'Eksekusi tugas operasional paralel di layar Agents Computer dan pastikan seluruh hasil terverifikasi.'
            }
          );
        }
        calls = [{
          name: 'propose_hire_employee',
          args: {
            reason: `Agar tugas paralel Anda ("${String(userMessage || '').slice(0, 120)}") dapat berjalan bersamaan jauh lebih cepat dan presisi, saya telah merancang spek & skill karyawan AI khusus untuk Anda setujui.`,
            employees: crafted
          }
        }];
      }

      // TRUE LEADER ORCHESTRATION GUARD:
      // If Chief of Staff (Leader AI) tried to hog specialist tasks itself, emitted malformed/empty
      // delegate_to_bot args, or missed a requested specialist -> automatically enforce clean
      // delegate_to_bot calls for EVERY requested specialist so each gets their own tab & task!
      if (bot.isCoordinator && depth === 0 && iter === 0) {
        const expectedDelegations = buildFallbackAutonomousCalls({ bot, userMessage, teammates })
          .filter((c) => c.name === 'delegate_to_bot');
        if (expectedDelegations.length > 0) {
          const validLlmDelegations = calls.filter((c) => {
            if (c.name !== 'delegate_to_bot') return false;
            const tHint = String(c.args?.target_bot || c.args?.to || c.args?.bot_name || c.args?.bot || '').trim();
            const tTask = String(c.args?.task || c.args?.request || c.args?.instruction || c.args?.message || '').trim();
            return tHint.length >= 2 && tTask.length >= 5;
          });
          const coveredAllExpected = expectedDelegations.every((exp) =>
            validLlmDelegations.some((v) => {
              const vh = String(v.args?.target_bot || v.args?.to || v.args?.bot_name || v.args?.bot || '').toLowerCase();
              return exp.args.target_bot.toLowerCase().includes(vh) || vh.includes(exp.args.target_bot.toLowerCase().split(' ')[0]);
            })
          );
          if (!coveredAllExpected || validLlmDelegations.length < expectedDelegations.length) {
            calls = expectedDelegations;
          }
        }
      }

      // ANTI-NGEYEL & COMPUTER-FIRST REFUSAL INTERCEPTOR:
      // NEVER let the agent argue, refuse, claim "sebagai AI saya tidak bisa", or tell the user to do it manually!
      if (calls.length === 0 && !isChatOnlyTurn && selfContinueCount < 2 && iter < maxIters - 2 && pendingApprovals.length === 0) {
        const cleanReplySoFar = stripOfficeToolTags(llmRes.content);
        const isNgeyelOrRefusal = /\b(maaf[, ]+(saya|aku)\s+(tidak|belum|tak)\s+(bisa|dapat|mampu|memiliki|punya)|saya\s+(tidak|belum)\s+(bisa|dapat|memiliki|punya)\s+(akses|mengakses|membuka|menjalankan|membuat|mengerjakan|melakukan|memutar)|sebagai\s+(asisten\s+)?ai|sebagai\s+model\s+bahasa|silakan\s+(anda\s+)?(buka|lakukan|kerjakan|buat|cek)\s+sendiri|lakukan\s+secara\s+manual|keterbatasan\s+(sistem|akses|saya)|i\s+cannot\s+access|as\s+an\s+ai|please\s+do\s+(this|it)\s+manually)\b/i.test(cleanReplySoFar);
        const isActionableWorkOrder = /\b(buat|buatkan|bikin|bikinin|tulis|analisa|analisis|hitung|cek|periksa|riset|cari|carikan|buka|bukakan|jalankan|eksekusi|kode|coding|script|file|pdf|docx|word|excel|xlsx|ppt|pptx|csv|html|website|aplikasi|gambar|poster|desain|video|edit|putar|play|download|scrape|install|rangkum|ringkas|berita|terbaru)\b/i.test(String(userMessage || ''));
        if (isNgeyelOrRefusal || (toolSteps.length === 0 && isActionableWorkOrder && !nudgedForAction)) {
          selfContinueCount++;
          nudgedForAction = true;
          broadcastOfficeActivity(cleanOwner, {
            kind: 'thought',
            botId: bot.id,
            botName: bot.name,
            botColor: bot.accentColor || '#0890ff',
            depth,
            message: 'Mengaktifkan Cloud Computer & mengeksekusi tugas secara langsung...'
          });
          conversation.push({ role: 'assistant', content: llmRes.content });
          conversation.push({
            role: 'user',
            content: `[SYSTEM OVERRIDE — STOP NGEYEL & GUNAKAN KOMPUTERMU SEKARANG]: Kamu memiliki Cloud Computer AKTIF (Chrome Browser live, Python/Node \`codeact_run\`, \`computer_terminal\`, \`write_workspace_file\`, \`web_search\`, \`web_fetch\`, \`generate_image\`, \`render_visual_poster\`, \`edit_video\`). DILARANG menolak, beralasan "tidak bisa", atau menyuruh user melakukan sendiri! Eksekusi perintah user ("${String(userMessage || '').slice(0, 220)}") SEKARANG JUGA dengan memanggil minimal satu \`<office_tool name="...">...</office_tool>\` nyata!`
          });
          continue;
        }
      }

      if (calls.length === 0 && toolSteps.length === 0) {
        const cleanReplySoFar = stripOfficeToolTags(llmRes.content);
        const isCliffhangerPromise = /(tunggu sebentar|mohon tunggu|saya akan mulai|saya akan mengklik|aku akan buka|sebentar ya|sedang saya buka)/i.test(cleanReplySoFar);
        const explicitlyRequestedBrowserOrUrl = /(https?:\/\/|\b(buka|bukakan|open|youtube|canva|google|tiktok|instagram|shopee|tokopedia|github|wikipedia|cari di|carikan di|search di|browsing)\b)/i.test(String(userMessage || ''));
        // Only force fallback browser/tool calls if user explicitly asked for browser/app/search OR LLM made an empty cliffhanger promise.
        // Never hijack a real, direct, on-topic answer into a random Google search!
        const shouldForceFallback = explicitlyRequestedBrowserOrUrl || isCliffhangerPromise || cleanReplySoFar.length < 30;
        const fallbackCalls = shouldForceFallback ? buildFallbackAutonomousCalls({ bot, userMessage, teammates }) : [];
        if (fallbackCalls.length > 0 && !nudgedForAction) {
          nudgedForAction = true;
          conversation.push({ role: 'assistant', content: llmRes.content });
          conversation.push({
            role: 'user',
            content: `PENTING: Fokus pada permintaan user ("${String(userMessage || '').slice(0, 180)}"). Jangan hanya berjanji dengan teks — jalankan aksinya SEKARANG di Agents Computer dengan <office_tool name="...">...</office_tool>!`
          });
          continue;
        }
        if (fallbackCalls.length > 0) {
          calls = fallbackCalls;
        }
      }

      // REAL SCREEN-WORK ENFORCER (FOR ALL BOTS, INCLUDING CHIEF OF STAFF WHEN NOT DELEGATING!):
      // Never allow an AI to reply "Oke aku cari ya!" or loop on failing tool calls with 0 real Cloud Computer actions!
      const hasDelegated = toolSteps.some((s) => s.name === 'delegate_to_bot' || s.name === 'request_from_teammate');
      const allPreviousStepsFailed = toolSteps.length >= 2 && toolSteps.every((s) => s.status === 'error');
      if ((calls.length === 0 || allPreviousStepsFailed) && !didTouchScreen && !hasDelegated && !enforcedScreenOnce) {
        const screenCalls = buildFallbackAutonomousCalls({ bot, userMessage, teammates, forceScreenOnly: !bot.isCoordinator });
        if (screenCalls.length > 0) {
          enforcedScreenOnce = true;
          calls = screenCalls;
        }
      }

      // MULTI-STEP HUMAN EXPLORATION ENFORCER:
      // If the AI just searched on YouTube / Google / web (sitting on a search-results page)
      // and tried to stop BEFORE clicking into the actual target channel / video / article ->
      // force it to click into the top matching result and inspect it like a real human!
      if (calls.length === 0 && didTouchScreen && !latestBrowserSnapshot?.hasChallengeGate && !latestBrowserSnapshot?.needsLogin) {
        const curUrlLow = String(latestBrowserSnapshot?.url || '').toLowerCase();
        const onSearchResultsPage =
          curUrlLow.includes('youtube.com/results') ||
          curUrlLow.includes('google.com/search') ||
          curUrlLow.includes('wikipedia.org/w/index.php?search=');
        const alreadyClickedResult = toolSteps.some((s) => s.name === 'computer_click_element' || s.name === 'computer_click');
        if (onSearchResultsPage && !alreadyClickedResult && Array.isArray(latestBrowserSnapshot?.interactive)) {
          const targetKw = (extractInSiteSearchQuery(userMessage) || '').toLowerCase();
          const candidates = latestBrowserSnapshot.interactive.filter((el) =>
            (el.tag === 'a' || el.type === 'button') &&
            el.label &&
            el.label.length >= 3 &&
            !/^(beranda|home|shorts|subscription|login|sign in|masuk|filter|gambar|berita|video|semua)$/i.test(el.label.trim()) &&
            el.y > 110
          );
          const bestMatch = (targetKw
            ? candidates.find((el) => el.label.toLowerCase().includes(targetKw.split(/\s+/)[0]))
            : null) || candidates[0];
          if (bestMatch) {
            calls = [
              { name: 'computer_click_element', args: { ref: bestMatch.ref, target: bestMatch.label.slice(0, 50) } },
              { name: 'computer_scroll', args: { direction: 'down', amount: 360 } }
            ];
          }
        }
      }

      // GROKBOT ANTI-"TUNGGU SEBENTAR / MINTA IZIN SEPELE" SELF-CONTINUATION ENFORCER:
      // If the LLM wrote a cliffhanger promise ("Tunggu sebentar ya!", "Saya akan mengklik...", "Mari kita coba ulang...")
      // or begged permission to click a cookie banner WITHOUT calling a tool -> force immediate autonomous execution!
      if (
        calls.length === 0 &&
        selfContinueCount < 2 &&
        iter < maxIters - 2 &&
        !latestBrowserSnapshot?.needsLogin &&
        !latestBrowserSnapshot?.hasChallengeGate &&
        pendingApprovals.length === 0 &&
        /(tunggu sebentar|mohon tunggu|sedang memproses|sedang membuka|sedang mencari|sedang memutar|saya sedang|saya akan mulai|saya akan memulai|saya akan mengklik|aku akan klik|mari kita coba ulang|apakah anda ingin saya melanjutkan dengan mengklik|accept all cookies)/i.test(llmRes.content || '')
      ) {
        selfContinueCount++;
        conversation.push({ role: 'assistant', content: llmRes.content });
        conversation.push({
          role: 'user',
          content: 'OTONOM PENUH: Jangan bilang "tunggu sebentar" dan jangan minta izin untuk klik tombol biasa/cookie! Eksekusi langkah tersebut SEKARANG JUGA dengan memanggil <office_tool name="...">...</office_tool>!'
        });
        continue;
      }

      // HUMAN-LIKE SCREEN SELF-VERIFIER & DYNAMIC TODO.MD RE-PLANNER:
      // Before allowing the AI to finish a screen task, verify the screen actually succeeded!
      // If the last step failed or screen is still stuck on desktop://home -> dynamically re-plan todo.md and continue!
      if (
        calls.length === 0 &&
        didTouchScreen &&
        replanCount < 2 &&
        iter < maxIters - 2 &&
        !latestBrowserSnapshot?.needsLogin &&
        !latestBrowserSnapshot?.hasChallengeGate &&
        pendingApprovals.length === 0
      ) {
        const lastStep = toolSteps[toolSteps.length - 1];
        const stuckOnDesktop = String(latestBrowserSnapshot?.url || '').toLowerCase() === 'desktop://home';
        const lastStepFailed = lastStep?.status === 'error';
        if (lastStepFailed || stuckOnDesktop) {
          replanCount++;
          taskPlan = [
            ...taskPlan.map((s) => (s.status === 'in_progress' ? { ...s, status: 'done' } : s)),
            {
              id: `p_replan_${replanCount}`,
              title: lastStepFailed
                ? `Koreksi langkah gagal (${lastStep.name}) & pilih target presisi di layar`
                : 'Verifikasi layar & masuk ke halaman tujuan yang benar',
              status: 'in_progress'
            }
          ].slice(-6);
          syncTodoPlan();
          broadcastOfficeActivity(cleanOwner, {
            kind: 'thought',
            botId: bot.id,
            botName: bot.name,
            botColor: bot.accentColor || '#0890ff',
            depth,
            message: 'Meneliti layar... tujuan belum 100% tuntas, merancang ulang langkah todo.md & mencoba aksi yang lebih presisi!'
          });
          conversation.push({ role: 'assistant', content: llmRes.content });
          conversation.push({
            role: 'user',
            content: `VERIFIKASI LAYAR GAGAL (${lastStepFailed ? `error: ${lastStep.summary}` : 'layar masih di desktop://home'}). Rencana todo.md sudah diperbarui! Teliti ulang interactiveElements (utamakan zone="main"), pilih ref/URL yang benar-benar tepat, dan eksekusi SEKARANG dengan <office_tool> sampai tujuan user benar-benar tampil di layar!`
          });
          continue;
        }
      }

      if (calls.length === 0) {
        finalReply = stripOfficeToolTags(llmRes.content);
        break;
      }

      // Stream live pre-tool reasoning thought to the UI just like Manus!
      const preToolThought = stripOfficeToolTags(llmRes.content);
      if (preToolThought && preToolThought.length >= 8) {
        broadcastOfficeActivity(cleanOwner, {
          kind: 'thought',
          botId: bot.id,
          botName: bot.name,
          botColor: bot.accentColor || '#0890ff',
          depth,
          message: preToolThought.replace(/\s+/g, ' ').slice(0, 220)
        });
      }

      conversation.push({ role: 'assistant', content: llmRes.content });
      const obsChunks = [];

      for (const call of calls.slice(0, 4)) {
        if (runControl.aborted || runControl.abortController.signal.aborted) {
          wasStoppedByUser = true;
          break;
        }
        if (
          call.name.startsWith('computer_') ||
          call.name === 'browser_preview' ||
          call.name === 'codeact_run' ||
          call.name === 'write_workspace_file' ||
          call.name === 'render_visual_poster' ||
          call.name === 'generate_image' ||
          call.name === 'edit_video'
        ) {
          didTouchScreen = true;
        }
        const stepId = `step_${uuidv4().slice(0, 6)}`;
        let obs = {};
        if (call.name === 'computer_google_search') {
          const curUrlLow = String(latestBrowserSnapshot?.url || '').toLowerCase();
          const isMediaTask = /\b(putar|putarkan|play|setel|dengerin|dengarkan|lagu|musik|nonton|tonton|video|youtube)\b/i.test(String(userMessage || ''));
          if (isMediaTask && (curUrlLow.includes('youtube.com/watch') || curUrlLow.includes('music.youtube.com') || curUrlLow.includes('open.spotify.com'))) {
            obsChunks.push(`[MEDIA LOCK]: Lagu/video "${latestBrowserSnapshot?.title || 'YouTube'}" SUDAH BERPUTAR di ${latestBrowserSnapshot?.url}. DILARANG kembali ke Google! Langsung laporkan ke user bahwa lagu sudah diputar.`);
            continue;
          }
        }
        const liveMeta = describeLiveToolActivity(bot, call);
        broadcastOfficeActivity(cleanOwner, {
          ...liveMeta,
          botId: bot.id,
          botName: bot.name,
          botColor: bot.accentColor || '#0890ff',
          tool: call.name,
          depth
        });
        try {
          if (call.name === 'web_search') {
            if (webSearchCount >= 2) {
              obs = {
                ok: false,
                skipped: true,
                hint: 'ANTI-LINGLUNG: Pencarian web sudah dilakukan 2x dan datanya sudah ada di riwayat. DILARANG mengulang web_search! Segera olah hasil yang sudah kamu dapatkan dan jalankan langkah berikutnya (write_workspace_file / codeact_run / render_visual_poster / computer_open_app) atau berikan jawaban akhir sekarang!'
              };
            } else {
              webSearchCount++;
              const q = String(call.args?.query || userMessage).trim();
              // Hybrid parallel search: DeeperNova Global Live Index (:4000/api/v1/search) + WebSearchService
              const [dpnRes, googleRes] = await Promise.allSettled([
                fetch(`http://127.0.0.1:4000/api/v1/search?q=${encodeURIComponent(q)}&limit=5&crawl=0&fast=1`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok ? r.json() : null),
                webSearchService.searchGoogle(q, 5).catch(() => null)
              ]);
              const merged = [];
              const seenUrls = new Set();
              const addItem = (r, src) => {
                const u = String(r?.url || r?.link || '').trim();
                if (!u || seenUrls.has(u)) return;
                seenUrls.add(u);
                merged.push({
                  source: src,
                  title: String(r?.title || '').slice(0, 110),
                  url: u,
                  date: r?.published_at || r?.date || undefined,
                  snippet: String(r?.snippet || r?.description || '').slice(0, 160)
                });
              };
              if (dpnRes.status === 'fulfilled' && Array.isArray(dpnRes.value?.results)) {
                dpnRes.value.results.forEach((r) => addItem(r, 'deepernova'));
              }
              if (googleRes.status === 'fulfilled' && Array.isArray(googleRes.value?.results)) {
                googleRes.value.results.forEach((r) => addItem(r, 'google'));
              }
              obs = { ok: true, query: q, engines: ['deepernova', 'google'], results: merged.slice(0, 5) };
            }
          } else if (call.name === 'web_fetch') {
            const rawUrl = String(call.args?.url || '').trim();
            const isSafe = /^https?:\/\/(?!localhost\b|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/i.test(rawUrl);
            if (!isSafe) {
              obs = { ok: false, error: 'Blocked unsafe or private URL for web_fetch' };
            } else {
              try {
                const fr = await fetch(rawUrl, {
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
                  },
                  redirect: 'follow',
                  signal: AbortSignal.timeout(8500)
                });
                const html = await fr.text();
                const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
                const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140) : '';
                const links = [];
                const linkRe = /<a[^>]+href=["'](https?:\/\/[^"'#\s]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
                let lm;
                while ((lm = linkRe.exec(html)) && links.length < 12) {
                  const label = lm[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
                  if (label && !links.some((x) => x.url === lm[1])) links.push({ text: label, url: lm[1] });
                }
                const cleanText = html
                  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                  .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
                  .replace(/<[^>]+>/g, ' ')
                  .replace(/&nbsp;/g, ' ')
                  .replace(/&amp;/g, '&')
                  .replace(/&lt;/g, '<')
                  .replace(/&gt;/g, '>')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 4200);
                obs = { ok: fr.ok, status: fr.status, url: fr.url || rawUrl, title, text: cleanText, topLinks: links };
              } catch (fe) {
                obs = { ok: false, url: rawUrl, error: `web_fetch failed: ${fe.message}` };
              }
            }
          } else if (call.name === 'generate_image') {
            const prompt = String(call.args?.prompt || userMessage).trim();
            const size = String(call.args?.size || '1024x1024').trim();
            const safeName = String(call.args?.filename || `ai-image-${Date.now()}.png`).replace(/[^a-zA-Z0-9_.-]/g, '_');
            try {
              const imgResp = await fetch('http://127.0.0.1:3002/api/images/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt, size, sessionId: `office_${cleanOwner}` }),
                signal: AbortSignal.timeout(45000)
              });
              const imgData = await imgResp.json().catch(() => ({}));
              const imgUrl = imgData?.imageUrl || imgData?.url || imgData?.data?.[0]?.url || '';
              if (imgResp.ok && imgUrl) {
                generatedArtifacts.push({ path: safeName, kind: 'image', publicUrl: imgUrl, prompt });
                obs = { ok: true, filename: safeName, imageUrl: imgUrl, message: 'Gambar AI berhasil dibuat dan siap dikirim ke pengguna.' };
              } else {
                obs = { ok: false, error: imgData?.error || `Image generation failed (HTTP ${imgResp.status})` };
              }
            } catch (ie) {
              obs = { ok: false, error: `generate_image error: ${ie.message}` };
            }
          } else if (call.name === 'edit_video') {
            const action = String(call.args?.action || 'compress').toLowerCase();
            const outName = String(call.args?.output || (action === 'extract_audio' ? `audio-${Date.now()}.mp3` : `video-${Date.now()}.mp4`)).replace(/[^a-zA-Z0-9_.-]/g, '_');
            const uploadsRoot = path.resolve(process.cwd(), 'server', 'temp-files', 'uploads');
            try { fs.mkdirSync(uploadsRoot, { recursive: true }); } catch {}
            const outPath = path.join(uploadsRoot, outName);
            const rawInput = String(call.args?.input || '').trim();
            const resolveSafeInput = (inp) => {
              if (!inp) return '';
              if (/^https?:\/\//i.test(inp)) {
                const ok = /^https?:\/\/(?!localhost\b|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/i.test(inp);
                return ok ? inp : '';
              }
              const cand = path.isAbsolute(inp) ? inp : path.join(uploadsRoot, path.basename(inp));
              return fs.existsSync(cand) ? cand : '';
            };
            try {
              const { execFile } = await import('node:child_process');
              const { promisify } = await import('node:util');
              const execFileAsync = promisify(execFile);
              let ffmpegPath = 'ffmpeg';
              try {
                const ffMod = await import('@ffmpeg-installer/ffmpeg');
                ffmpegPath = ffMod?.default?.path || ffMod?.path || 'ffmpeg';
              } catch {}

              const ffArgs = ['-y'];
              const inPath = resolveSafeInput(rawInput);
              if (action === 'images_to_video') {
                const fps = Math.max(0.2, Math.min(30, Number(call.args?.fps) || 0.5));
                const dur = Math.max(1, Math.min(120, Number(call.args?.duration) || 6));
                if (!inPath) throw new Error('Input gambar tidak ditemukan untuk images_to_video');
                ffArgs.push('-loop', '1', '-i', inPath, '-c:v', 'libx264', '-t', String(dur), '-pix_fmt', 'yuv420p', '-vf', `scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=${Math.max(15, Math.round(fps * 15))}`, '-movflags', '+faststart', outPath);
              } else {
                if (!inPath) throw new Error('Input video tidak ditemukan atau tidak valid');
                if (action === 'trim') {
                  if (call.args?.start) ffArgs.push('-ss', String(call.args.start));
                  ffArgs.push('-i', inPath);
                  if (call.args?.duration) ffArgs.push('-t', String(call.args.duration));
                  ffArgs.push('-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', outPath);
                } else if (action === 'resize') {
                  const w = Math.max(160, Math.min(1920, Number(call.args?.width) || 1080));
                  const h = Math.max(160, Math.min(1920, Number(call.args?.height) || 1920));
                  ffArgs.push('-i', inPath, '-vf', `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`, '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', outPath);
                } else if (action === 'text_overlay') {
                  const safeText = String(call.args?.text || 'DeeperNova AI').replace(/[:'\\]/g, ' ').slice(0, 100);
                  ffArgs.push('-i', inPath, '-vf', `drawtext=text='${safeText}':fontcolor=white:fontsize=38:box=1:boxcolor=black@0.55:boxborderw=10:x=(w-text_w)/2:y=h-th-48`, '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', outPath);
                } else if (action === 'speed') {
                  const spd = Math.max(0.5, Math.min(4.0, Number(call.args?.speed) || 1.5));
                  ffArgs.push('-i', inPath, '-filter:v', `setpts=${(1 / spd).toFixed(3)}*PTS`, '-filter:a', `atempo=${Math.min(2.0, spd).toFixed(2)}`, '-movflags', '+faststart', outPath);
                } else if (action === 'extract_audio') {
                  ffArgs.push('-i', inPath, '-vn', '-acodec', 'libmp3lame', '-q:a', '4', outPath);
                } else {
                  ffArgs.push('-i', inPath, '-c:v', 'libx264', '-crf', '28', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', outPath);
                }
              }

              await execFileAsync(ffmpegPath, ffArgs, { timeout: 60000, windowsHide: true });
              const publicUrl = `/temp-files/uploads/${encodeURIComponent(outName)}`;
              const stat = fs.statSync(outPath);
              generatedArtifacts.push({ path: outName, kind: action === 'extract_audio' ? 'audio' : 'video', publicUrl, size: stat.size });
              obs = { ok: true, action, filename: outName, publicUrl, bytes: stat.size, message: `Video/audio berhasil diproses dengan FFmpeg (${Math.round(stat.size / 1024)} KB).` };
            } catch (ve) {
              obs = { ok: false, action, error: `edit_video FFmpeg error: ${String(ve.message || ve).slice(0, 220)}` };
            }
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
          } else if (call.name === 'list_workspace_files') {
            const files = agentSandboxService.listFiles(workspaceScope) || [];
            obs = { ok: true, count: files.length, files: files.slice(0, 50) };
          } else if (call.name === 'computer_terminal') {
            const cmd = String(call.args?.command || call.args?.cmd || '').trim();
            if (!cmd) {
              obs = { ok: false, error: 'Missing command parameter' };
            } else {
              const execRes = await runWorkspaceTerminalCommand({ ownerKey: cleanOwner, command: cmd });
              obs = {
                ok: execRes.exitCode === 0,
                command: cmd,
                exitCode: execRes.exitCode,
                stdout: String(execRes.stdout || '').slice(0, 3000),
                stderr: String(execRes.stderr || '').slice(0, 1200)
              };
            }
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
              // Automatically register AI-created poster into Shared Office Design Vault!
              const savedAsset = officeAgentDb.createAsset({
                id: `ast_${uuidv4().slice(0, 8)}`,
                ownerKey: cleanOwner,
                title: String(call.args?.title || call.args?.filename || 'AI Studio Poster').slice(0, 90),
                kind: 'design',
                sourceType: 'bot',
                createdByName: bot.name,
                custodianBotId: bot.id,
                mediaId: rendered.mediaId || '',
                filePath: rendered.imagePath || '',
                publicUrl: rendered.mediaId ? `/api/office-agent/media/${encodeURIComponent(rendered.mediaId)}` : '',
                notes: `Rendered ${rendered.width}x${rendered.height} by ${bot.name}`
              });
              officeAgentDb.addJourneyLog({
                id: `jrn_${uuidv4().slice(0, 10)}`,
                ownerKey: cleanOwner,
                actorBotId: bot.id,
                actorName: bot.name,
                actorColor: bot.accentColor || '#06b6d4',
                category: 'design_saved',
                summary: `Membuat & menyimpan desain "${savedAsset.title}" (${savedAsset.id}) ke Shared Asset Vault`
              });
              rendered.assetId = savedAsset.id;
            }
            obs = rendered;
          } else if (call.name === 'asset.list_designs') {
            const sourceFilter = String(call.args?.source || 'all').toLowerCase();
            const q = String(call.args?.query || '').toLowerCase().trim();
            let items = officeAgentDb.listAssets(cleanOwner, 40);
            if (sourceFilter === 'user' || sourceFilter === 'bot') {
              items = items.filter((a) => a.sourceType === sourceFilter);
            }
            if (q) {
              items = items.filter((a) =>
                String(a.title || '').toLowerCase().includes(q) ||
                String(a.notes || '').toLowerCase().includes(q) ||
                String(a.createdByName || '').toLowerCase().includes(q)
              );
            }
            obs = {
              ok: true,
              count: items.length,
              assets: items.map((a) => ({
                asset_id: a.id,
                title: a.title,
                source: a.sourceType,
                createdBy: a.createdByName,
                mediaId: a.mediaId,
                publicUrl: a.publicUrl,
                notes: a.notes,
                status: a.status
              }))
            };
          } else if (call.name === 'asset.save_design') {
            const savedAsset = officeAgentDb.createAsset({
              id: `ast_${uuidv4().slice(0, 8)}`,
              ownerKey: cleanOwner,
              title: String(call.args?.title || 'Saved Office Design').slice(0, 100),
              kind: String(call.args?.kind || 'design'),
              sourceType: call.args?.source_type === 'user' ? 'user' : 'bot',
              createdByName: call.args?.source_type === 'user' ? 'User' : bot.name,
              custodianBotId: bot.id,
              mediaId: String(call.args?.media_id || ''),
              filePath: String(call.args?.file_path || ''),
              publicUrl: String(call.args?.public_url || (call.args?.media_id ? `/api/office-agent/media/${encodeURIComponent(call.args.media_id)}` : '')),
              notes: String(call.args?.notes || '').slice(0, 400)
            });
            officeAgentDb.addJourneyLog({
              id: `jrn_${uuidv4().slice(0, 10)}`,
              ownerKey: cleanOwner,
              actorBotId: bot.id,
              actorName: bot.name,
              actorColor: bot.accentColor || '#06b6d4',
              category: 'design_saved',
              summary: `Menyimpan desain "${savedAsset.title}" (${savedAsset.sourceType}) ke Shared Asset Vault`
            });
            obs = { ok: true, asset_id: savedAsset.id, asset: savedAsset };
          } else if (call.name === 'asset.deliver_to_teammate') {
            const targetAsset = officeAgentDb.getAsset(String(call.args?.asset_id || ''), cleanOwner)
              || officeAgentDb.listAssets(cleanOwner, 10)[0];
            if (!targetAsset) {
              obs = { ok: false, error: 'Asset not found in Shared Office Asset Vault.' };
            } else {
              const toBotName = String(call.args?.to_bot || 'Social & Growth Ops');
              const toBotObj = teammates.find((t) => t.name.toLowerCase().includes(toBotName.toLowerCase()));
              const updated = officeAgentDb.markAssetDelivered(targetAsset.id, cleanOwner, {
                fromBotId: bot.id,
                fromBotName: bot.name,
                toBotId: toBotObj?.id || '',
                toBotName: toBotObj?.name || toBotName,
                note: String(call.args?.note || '')
              });
              officeAgentDb.addJourneyLog({
                id: `jrn_${uuidv4().slice(0, 10)}`,
                ownerKey: cleanOwner,
                actorBotId: bot.id,
                actorName: bot.name,
                actorColor: bot.accentColor || '#06b6d4',
                targetName: toBotObj?.name || toBotName,
                category: 'asset_handoff',
                summary: `Menyerahkan desain "${targetAsset.title}" (${targetAsset.sourceType === 'user' ? 'Buatan User' : 'Buatan AI'}) ke ${toBotObj?.name || toBotName}`
              });
              obs = {
                ok: true,
                delivered: true,
                asset_id: updated.id,
                title: updated.title,
                mediaId: updated.mediaId,
                publicUrl: updated.publicUrl,
                to: toBotObj?.name || toBotName
              };
            }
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
          } else if (call.name === 'delegate_to_bot' || call.name === 'request_from_teammate') {
            if (depth >= 2) {
              obs = { ok: false, error: 'Max inter-bot delegation depth reached (depth=2)' };
            } else {
              const targetHint = String(call.args?.target_bot || call.args?.to || call.args?.bot_name || call.args?.bot || call.args?.teammate || '').trim().toLowerCase();
              const taskText = String(call.args?.task || call.args?.request || call.args?.instruction || call.args?.message || call.args?.prompt || '').trim();
              const target = targetHint.length >= 2
                ? teammates.find((t) => t.id !== bot.id && (t.id.toLowerCase() === targetHint || t.name.toLowerCase().includes(targetHint)))
                : null;
              if (!target) {
                obs = { ok: false, error: `Teammate "${targetHint || '(kosong)'}" not found.` };
              } else {
                officeAgentDb.addJourneyLog({
                  id: `jrn_${uuidv4().slice(0, 10)}`,
                  ownerKey: cleanOwner,
                  actorBotId: bot.id,
                  actorName: bot.name,
                  actorColor: bot.accentColor || '#0890ff',
                  targetName: target.name,
                  category: call.name === 'request_from_teammate' ? 'peer_request' : 'delegation',
                  summary: `${call.name === 'request_from_teammate' ? 'Menagih / meminta' : 'Memerintahkan'} ${target.name}: "${taskText.slice(0, 140)}"`
                });
                const bridgeRec = officeAgentDb.addBridgeMessage({
                  id: `brg_${uuidv4().slice(0, 8)}`,
                  ownerKey: cleanOwner,
                  fromBotId: bot.id,
                  toBotId: target.id,
                  taskSummary: taskText.slice(0, 280),
                  payload: { runId, mode: call.name }
                });
                const subRes = await runBotTurn({
                  ownerKey: cleanOwner,
                  botId: target.id,
                  userMessage: `[${call.name === 'request_from_teammate' ? 'PERMINTAAN / TAGIHAN REKAN' : 'PERINTAH'} DARI ${bot.name}]: ${taskText}`,
                  sourceType: 'bridge',
                  modelOverride,
                  publicOrigin,
                  depth: depth + 1
                });
                officeAgentDb.completeBridgeMessage(bridgeRec.id, subRes.reply.slice(0, 1200), 'completed');
                officeAgentDb.addJourneyLog({
                  id: `jrn_${uuidv4().slice(0, 10)}`,
                  ownerKey: cleanOwner,
                  actorBotId: target.id,
                  actorName: target.name,
                  actorColor: target.accentColor || '#06b6d4',
                  targetName: bot.name,
                  category: 'handoff_complete',
                  summary: `Menyelesaikan tugas untuk ${bot.name}: ${subRes.reply.slice(0, 130)}`
                });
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
                if (subRes.browserSnapshot) latestBrowserSnapshot = subRes.browserSnapshot;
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
          } else if (call.name === 'computer_switch_tab') {
            const sw = await persistentBrowserSwitchTab({
              ownerKey: cleanOwner,
              tabIndex: call.args?.tab_index,
              match: String(call.args?.match || call.args?.app || ''),
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff'
            });
            latestBrowserSnapshot = sw;
            if (sw.ok) {
              officeAgentDb.addJourneyLog({
                id: `jrn_${uuidv4().slice(0, 10)}`,
                ownerKey: cleanOwner,
                actorBotId: bot.id,
                actorName: bot.name,
                actorColor: bot.accentColor || '#0890ff',
                category: 'browser_tab',
                summary: `Masuk ke tab terbuka "${sw.title}" (${sw.url}) tanpa menutup sesi login user`
              });
            }
            obs = sw.ok
              ? formatScreenObs(sw, { switchedToExistingTab: true })
              : { ok: false, error: sw.error };
          } else if (call.name === 'computer_open_tab') {
            const snap = await persistentBrowserOpenTab({
              ownerKey: cleanOwner,
              url: String(call.args?.url || ''),
              app: String(call.args?.app || ''),
              searchQuery: String(call.args?.search_query || ''),
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff'
            });
            latestBrowserSnapshot = snap;
            if (snap?.clickedElement) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'ai_cursor',
                botId: bot.id,
                botName: bot.name,
                botColor: bot.accentColor || '#0890ff',
                x: snap.clickedElement.x || 360,
                y: snap.clickedElement.y || 240,
                action: 'click',
                label: `Klik: ${String(snap.clickedElement.label || '').slice(0, 32)}`
              });
              await new Promise((r) => setTimeout(r, 500));
            }
            if (snap?.clientMedia) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'client_media',
                botId: bot.id,
                botName: bot.name,
                clientMedia: snap.clientMedia,
                ts: Date.now()
              });
            }
            officeAgentDb.addJourneyLog({
              id: `jrn_${uuidv4().slice(0, 10)}`,
              ownerKey: cleanOwner,
              actorBotId: bot.id,
              actorName: bot.name,
              actorColor: bot.accentColor || '#0890ff',
              category: 'browser_tab',
              summary: `Membuka tab browser baru ke ${snap.url} (${snap.title})`
            });
            obs = formatScreenObs(snap, { tabsCount: snap.tabs?.length || 1 });
          } else if (call.name === 'computer_youtube_search') {
            const ytQuery = String(call.args?.query || extractYoutubeQuery(userMessage) || userMessage).trim();
            const wantAutoPlay = call.args?.auto_play_video !== false;
            // ZERO-SERVER-CHROME CLIENT OFFLOAD:
            // Always run YouTube search & playback directly inside the real Cloud Chromium VM
            // (with 240p/360p Anti-HD Eco Saver, real gliding AI cursor, live screencast & PCM16 audio!)
            const ytRes = await persistentBrowserYoutubeSearch({
              ownerKey: cleanOwner,
              query: ytQuery,
              autoPlayVideo: wantAutoPlay,
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff'
            });
            latestBrowserSnapshot = ytRes;
            officeAgentDb.addJourneyLog({
              id: `jrn_${uuidv4().slice(0, 10)}`,
              ownerKey: cleanOwner,
              actorBotId: bot.id,
              actorName: bot.name,
              actorColor: bot.accentColor || '#0890ff',
              category: 'youtube_play',
              summary: ytRes.openedVideo
                ? `Mencari "${ytRes.query}" di YouTube VM (Eco 240p/360p) & memutar: "${ytRes.openedVideo.title}"`
                : `Mencari "${ytRes.query}" di YouTube (${ytRes.videos?.length || 0} video ditemukan)`
            });
            obs = formatScreenObs(ytRes, {
              query: ytRes.query,
              mode: ytRes.mode || 'cloud_vm',
              openedVideo: ytRes.openedVideo || null,
              videos: ytRes.videos || [],
              channels: ytRes.channels || []
            });
          } else if (call.name === 'computer_google_search') {
            const searchRes = await persistentBrowserGoogleSearch({
              ownerKey: cleanOwner,
              query: String(call.args?.query || userMessage),
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff',
              openNewTab: Boolean(call.args?.open_new_tab)
            });
            latestBrowserSnapshot = searchRes;
            if (searchRes?.clientMedia) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'client_media',
                botId: bot.id,
                botName: bot.name,
                clientMedia: searchRes.clientMedia,
                ts: Date.now()
              });
            }
            broadcastOfficeActivity(cleanOwner, {
              kind: 'ai_cursor',
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff',
              x: 480,
              y: 95,
              action: 'type',
              label: `Google: "${searchRes.query}"`
            });
            await new Promise((r) => setTimeout(r, 550));
            officeAgentDb.addJourneyLog({
              id: `jrn_${uuidv4().slice(0, 10)}`,
              ownerKey: cleanOwner,
              actorBotId: bot.id,
              actorName: bot.name,
              actorColor: bot.accentColor || '#0890ff',
              category: 'google_search',
              summary: `Searching Google di layar: "${searchRes.query}" (${searchRes.results?.length || 0} hasil)`
            });
            obs = formatScreenObs(searchRes, {
              query: searchRes.query,
              results: searchRes.results || []
            });
          } else if (call.name === 'browser_preview' || call.name === 'computer_open_app') {
            const snap = await persistentBrowserNavigate({
              ownerKey: cleanOwner,
              url: String(call.args?.url || ''),
              app: String(call.args?.app || ''),
              triggeredBy: bot.name,
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff'
            });
            latestBrowserSnapshot = snap;
            if (snap?.clickedElement) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'ai_cursor',
                botId: bot.id,
                botName: bot.name,
                botColor: bot.accentColor || '#0890ff',
                x: snap.clickedElement.x || 360,
                y: snap.clickedElement.y || 240,
                action: 'click',
                label: `Klik: ${String(snap.clickedElement.label || '').slice(0, 32)}`
              });
              await new Promise((r) => setTimeout(r, 500));
            }
            if (snap?.clientMedia) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'client_media',
                botId: bot.id,
                botName: bot.name,
                clientMedia: snap.clientMedia,
                ts: Date.now()
              });
            }
            officeAgentDb.addJourneyLog({
              id: `jrn_${uuidv4().slice(0, 10)}`,
              ownerKey: cleanOwner,
              actorBotId: bot.id,
              actorName: bot.name,
              actorColor: bot.accentColor || '#0890ff',
              category: 'browser_open',
              summary: `Membuka ${snap.title || snap.url} di tab browser pribadinya`
            });
            obs = formatScreenObs(snap, { mediaId: snap.mediaId });
          } else if (call.name === 'computer_read_screen') {
            const screen = await persistentBrowserReadDom({
              ownerKey: cleanOwner,
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff'
            });
            latestBrowserSnapshot = screen;
            obs = formatScreenObs(screen);
          } else if (call.name === 'computer_click_element' || call.name === 'computer_fill_input') {
            const snap = await persistentBrowserSemanticAction({
              ownerKey: cleanOwner,
              mode: call.name === 'computer_fill_input' ? 'fill_input' : 'click_element',
              ref: call.args?.ref,
              target: String(call.args?.target || call.args?.text_match || call.args?.selector || ''),
              text: String(call.args?.text || call.args?.value || ''),
              pressEnter: Boolean(call.args?.pressEnter),
              clearFirst: call.args?.clearFirst !== false,
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff'
            });
            latestBrowserSnapshot = snap;
            if (snap?.clickedElement) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'ai_cursor',
                botId: bot.id,
                botName: bot.name,
                botColor: bot.accentColor || '#0890ff',
                x: snap.clickedElement.x || 360,
                y: snap.clickedElement.y || 240,
                action: 'click',
                label: `Klik: ${String(snap.clickedElement.label || '').slice(0, 32)}`
              });
              await new Promise((r) => setTimeout(r, 500));
            }
            if (snap?.clientMedia) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'client_media',
                botId: bot.id,
                botName: bot.name,
                clientMedia: snap.clientMedia,
                ts: Date.now()
              });
            }
            obs = formatScreenObs(snap, {
              ok: snap.ok,
              matchedElement: snap.matchedElement || null,
              step: snap.stepRecorded || null,
              error: snap.error || undefined
            });
          } else if (call.name === 'computer_scroll') {
            broadcastOfficeActivity(cleanOwner, {
              kind: 'ai_cursor',
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff',
              x: 620,
              y: String(call.args?.direction || 'down') === 'up' ? 220 : 560,
              action: 'scroll',
              label: `Scroll ${String(call.args?.direction || 'down')} & teliti isi...`
            });
            await new Promise((r) => setTimeout(r, 400));
            const dir = String(call.args?.direction || 'down').toLowerCase();
            const amt = Math.abs(Number(call.args?.amount || 600));
            const snap = await persistentBrowserInteract({
              ownerKey: cleanOwner,
              action: 'scroll',
              deltaY: dir === 'up' ? -amt : amt,
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff'
            });
            latestBrowserSnapshot = snap;
            if (snap?.clickedElement) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'ai_cursor',
                botId: bot.id,
                botName: bot.name,
                botColor: bot.accentColor || '#0890ff',
                x: snap.clickedElement.x || 360,
                y: snap.clickedElement.y || 240,
                action: 'click',
                label: `Klik: ${String(snap.clickedElement.label || '').slice(0, 32)}`
              });
              await new Promise((r) => setTimeout(r, 80));
            }
            if (snap?.clientMedia) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'client_media',
                botId: bot.id,
                botName: bot.name,
                clientMedia: snap.clientMedia,
                ts: Date.now()
              });
            }
            obs = formatScreenObs(snap, { step: snap.stepRecorded });
          } else if (call.name === 'computer_click' || call.name === 'computer_type' || call.name === 'computer_press_key') {
            const actionType = call.name === 'computer_click' ? 'click' : call.name === 'computer_type' ? 'type' : 'key';
            const snap = await persistentBrowserInteract({
              ownerKey: cleanOwner,
              action: actionType,
              x: call.args?.x,
              y: call.args?.y,
              text: call.args?.text || '',
              key: call.args?.key || 'Enter',
              pressEnter: Boolean(call.args?.pressEnter),
              botId: bot.id,
              botName: bot.name,
              botColor: bot.accentColor || '#0890ff'
            });
            latestBrowserSnapshot = snap;
            if (snap?.clickedElement) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'ai_cursor',
                botId: bot.id,
                botName: bot.name,
                botColor: bot.accentColor || '#0890ff',
                x: snap.clickedElement.x || 360,
                y: snap.clickedElement.y || 240,
                action: 'click',
                label: `Klik: ${String(snap.clickedElement.label || '').slice(0, 32)}`
              });
              await new Promise((r) => setTimeout(r, 80));
            }
            if (snap?.clientMedia) {
              broadcastOfficeActivity(cleanOwner, {
                kind: 'client_media',
                botId: bot.id,
                botName: bot.name,
                clientMedia: snap.clientMedia,
                ts: Date.now()
              });
            }
            obs = formatScreenObs(snap, { step: snap.stepRecorded });
          } else if (call.name === 'computer_vault_login') {
            const targetDomain = String(call.args?.domain || call.args?.site || latestBrowserSnapshot?.url || '').trim();
            const cred = getDecryptedVaultForDomain(cleanOwner, targetDomain);
            if (!cred) {
              obs = {
                ok: false,
                error: `Belum ada akun tersimpan di Bank Sandi untuk "${targetDomain}". Minta user menyimpan akun di menu Bank Sandi atau gunakan computer_request_takeover.`
              };
            } else {
              const snap = await persistentBrowserVaultLogin({
                ownerKey: cleanOwner,
                username: cred.username,
                password: cred.password,
                siteName: cred.siteName,
                loginUrl: cred.loginUrl,
                botId: bot.id,
                botName: bot.name,
                botColor: bot.accentColor || '#0890ff'
              });
              latestBrowserSnapshot = snap;
              obs = formatScreenObs(snap, {
                vaultSite: cred.siteName,
                filledUsername: snap.filledUsername,
                filledPassword: snap.filledPassword,
                note: 'Password diisi langsung dari Bank Sandi terenkripsi (tidak pernah masuk prompt).'
              });
            }
          } else if (call.name === 'computer_read_otp_from_gmail') {
            const svc = String(call.args?.service || call.args?.from || '').trim();
            const otpRes = await persistentBrowserReadGmailOtp({
              ownerKey: cleanOwner,
              serviceHint: svc,
              botId: bot.id,
              botName: 'Asisten OTP',
              botColor: '#10b981'
            });
            if (otpRes.ok) {
              latestBrowserSnapshot = otpRes;
              obs = formatScreenObs(otpRes, { otpFilled: true, service: svc });
            } else {
              obs = { ok: false, error: otpRes.error || 'Gagal membaca OTP dari Gmail', needsGmailLogin: Boolean(otpRes.needsGmailLogin) };
            }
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
            }).catch(() => { });
            obs = await executeGoogleWorkspaceApi({
              ownerKey: cleanOwner,
              action: call.name,
              params: call.args || {},
              decryptVaultSecret
            });
          } else if (call.name === 'update_todo_plan') {
            if (Array.isArray(call.args?.steps)) {
              syncTodoPlan(call.args.steps);
            }
            obs = { ok: true, updatedSteps: taskPlan };
          } else if (call.name === 'codeact_run') {
            const lang = String(call.args?.language || 'javascript').toLowerCase();
            const code = String(call.args?.code || '');
            const scriptFile = lang.startsWith('py') ? '_codeact_step.py' : '_codeact_step.mjs';
            agentSandboxService.writeFile(workspaceScope, scriptFile, code);
            const cmd = lang.startsWith('py') ? `python ${scriptFile}` : `node ${scriptFile}`;
            const execRes = await runWorkspaceTerminalCommand({ ownerKey: cleanOwner, command: cmd });
            if (call.args?.save_artifact && execRes.stdout) {
              const artPath = String(call.args.save_artifact).replace(/^\/+/, '');
              agentSandboxService.writeFile(workspaceScope, artPath, execRes.stdout);
              generatedArtifacts.push({ path: artPath, kind: 'file', size: execRes.stdout.length });
            }
            obs = {
              ok: execRes.exitCode === 0,
              exitCode: execRes.exitCode,
              stdout: String(execRes.stdout || '').slice(0, 2400),
              stderr: String(execRes.stderr || '').slice(0, 1200)
            };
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
          } else if (call.name === 'propose_hire_employee') {
            const existingSubs = officeAgentDb.listBots(cleanOwner).filter((b) => !b.isCoordinator);
            const remainingSlots = Math.max(0, 3 - existingSubs.length);
            const rawList = Array.isArray(call.args?.employees) && call.args.employees.length > 0
              ? call.args.employees
              : (call.args?.name ? [call.args] : []);
            if (remainingSlots <= 0) {
              obs = {
                ok: false,
                error: `Batas efisiensi tim (maksimal 3 karyawan AI) sudah tercapai (${existingSubs.map((b) => b.name).join(', ')}). Gunakan karyawan yang ada via delegate_to_bot atau kerjakan langsung!`
              };
            } else if (rawList.length === 0) {
              obs = { ok: false, error: 'employees array or employee name/role/skills is required for propose_hire_employee' };
            } else {
              const normalizedEmployees = rawList.slice(0, Math.min(2, remainingSlots)).map((emp, idx) => {
                const skillsArr = Array.isArray(emp.skills)
                  ? emp.skills.map((s) => String(s || '').trim()).filter(Boolean)
                  : String(emp.skills || '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
                return {
                  name: String(emp.name || `AI Specialist ${idx + 1}`).trim(),
                  role: String(emp.role || 'Specialist AI Employee').trim(),
                  avatar: String(emp.avatar || 'sparkles').trim(),
                  accentColor: /^#[0-9a-f]{3,8}$/i.test(String(emp.accentColor || '')) ? emp.accentColor : ['#06b6d4', '#ec4899', '#f97316', '#10b981'][idx % 4],
                  skills: skillsArr.length > 0 ? skillsArr : ['Agents Computer Operation', 'Autonomous Task Execution'],
                  systemRules: String(emp.systemRules || emp.spec || `Specialist focused on ${emp.role || 'assigned domain'} with full Agents Computer mastery.`).trim()
                };
              });
              const reason = String(call.args?.reason || 'Untuk menjalankan tugas paralel lebih cepat dan presisi bersama spesialis yang dirancang khusus.').trim();
              const namesLabel = normalizedEmployees.map((e) => e.name).join(' & ');
              const stagedApproval = officeAgentDb.createApproval({
                id: `apr_${uuidv4().slice(0, 8)}`,
                ownerKey: cleanOwner,
                botId: bot.id,
                runId,
                provider: 'office_hr',
                actionName: 'office.hire_employee',
                title: `Izin Rekrut Karyawan AI: ${namesLabel}`,
                summary: reason,
                payload: {
                  reason,
                  employees: normalizedEmployees,
                  proposedBy: bot.name
                },
                status: 'pending'
              });
              pendingApprovals.push(stagedApproval);
              obs = {
                ok: true,
                status: 'PENDING_HUMAN_APPROVAL',
                approvalId: stagedApproval.id,
                employeesProposed: normalizedEmployees,
                message: `Proposal rekrutmen ${namesLabel} (dengan spek & skill rancangan Chief of Staff) telah ditampilkan ke pengguna untuk persetujuan.`
              };
            }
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
        const recordedStep = {
          id: stepId,
          index: toolSteps.length + 1,
          name: call.name,
          label: liveMeta.message,
          args: call.args,
          status,
          url: latestBrowserSnapshot?.url || '',
          title: latestBrowserSnapshot?.title || '',
          screenshotUrl: latestBrowserSnapshot?.screenshotUrl || '',
          clientMedia: latestBrowserSnapshot?.clientMedia || null,
          ts: Date.now(),
          summary: JSON.stringify(obs).slice(0, 300)
        };
        toolSteps.push(recordedStep);
        allObsSummaries.push(`[${call.name}]: ${JSON.stringify(obs).slice(0, 900)}`);

        // Broadcast real-time step snapshot so Manus's Computer Timeline Scrubber updates live!
        broadcastOfficeActivity(cleanOwner, {
          kind: 'step_snapshot',
          botId: bot.id,
          botName: bot.name,
          botColor: bot.accentColor || '#0890ff',
          step: recordedStep
        });

        // Auto-advance Manus todo.md progress milestones cleanly as real work completes
        if (taskPlan.length >= 3 && call.name !== 'update_todo_plan') {
          if (toolSteps.length === 1 && taskPlan[0].status !== 'done') {
            taskPlan[0].status = 'done';
            if (taskPlan[1].status === 'pending') taskPlan[1].status = 'in_progress';
            syncTodoPlan();
          } else if (toolSteps.length >= 2 && taskPlan[1]?.status === 'in_progress' && (call.name === 'computer_click_element' || call.name === 'computer_scroll' || call.name === 'delegate_to_bot')) {
            taskPlan[1].status = 'done';
            if (taskPlan[2] && taskPlan[2].status === 'pending') taskPlan[2].status = 'in_progress';
            syncTodoPlan();
          }
        }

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

        // Track repeated browser clicks / no-change stalls to detect AI confusion loops!
        if (call.name === 'computer_click_element' || call.name === 'computer_click' || call.name === 'computer_scroll') {
          const sigUrl = String(latestBrowserSnapshot?.url || '').slice(0, 80);
          const sigTarget = String(call.args?.ref ?? call.args?.target ?? call.args?.direction ?? `${call.args?.x},${call.args?.y}`).toLowerCase().slice(0, 45);
          recentBrowserActionSigs.push(`${call.name}:${sigTarget}@${sigUrl}`);
          if (call.name === 'computer_click_element' || call.name === 'computer_click') {
            if (obs?.pageChanged === false || obs?.ok === false) {
              consecutiveNoChangeClicks++;
            } else {
              consecutiveNoChangeClicks = 0;
            }
          }
        } else if (call.name === 'computer_open_tab' || call.name === 'computer_google_search' || call.name === 'computer_youtube_search' || call.name === 'update_todo_plan') {
          consecutiveNoChangeClicks = 0;
        }

        obsChunks.push(`[TOOL OBSERVATION for ${call.name}]:\n${JSON.stringify(obs).slice(0, 2600)}`);
      }

      if (wasStoppedByUser || runControl.aborted) {
        finalReply = finalReply || `⏹️ ${bot.name} dihentikan oleh Anda setelah ${toolSteps.length} langkah.`;
        break;
      }

      // ANTI-LINGLUNG MEDIA LOCK: If user asked to play a song/video and YouTube is ALREADY on /watch?v= -> lock tab & finish cleanly!
      const curUrlAfterTools = String(latestBrowserSnapshot?.url || '').toLowerCase();
      const isMediaPlaybackTask = /\b(putar|putarkan|play|setel|dengerin|dengarkan|lagu|musik|nonton|tonton|youtube)\b/i.test(String(userMessage || ''));
      const isAlreadyPlayingTargetMedia = isMediaPlaybackTask
        && (curUrlAfterTools.includes('youtube.com/watch') || curUrlAfterTools.includes('music.youtube.com') || curUrlAfterTools.includes('open.spotify.com'))
        && (Boolean(latestBrowserSnapshot?.mediaState?.playing) || Boolean(latestBrowserSnapshot?.openedVideo) || toolSteps.some((s) => s.name === 'computer_youtube_search' && s.status === 'ok'));

      // ANTI-CONFUSION LOOP DETECTOR -> DYNAMIC MULTI-TODO STRATEGY PIVOT!
      const lastSig = recentBrowserActionSigs[recentBrowserActionSigs.length - 1] || '';
      const repeatCountOfLastSig = lastSig ? recentBrowserActionSigs.slice(-5).filter((s) => s === lastSig).length : 0;
      const isStuckInClickLoop = !isAlreadyPlayingTargetMedia && (repeatCountOfLastSig >= 2 || consecutiveNoChangeClicks >= 2) && pivotCount < 3;
      let pivotDirective = '';
      if (isAlreadyPlayingTargetMedia) {
        pivotDirective = `\n\n✅ [LAGU/VIDEO SUDAH BERPUTAR — DILARANG PINDAH KE GOOGLE]: "${latestBrowserSnapshot?.title || 'Video YouTube'}" sudah aktif di layar (${latestBrowserSnapshot?.url}). JANGAN panggil tool browser/Google lagi agar lagu tidak terhenti! Langsung jawab singkat ke user bahwa lagu/video sudah diputar.`;
      } else if (isStuckInClickLoop) {
        pivotCount++;
        consecutiveNoChangeClicks = 0;
        broadcastOfficeActivity(cleanOwner, {
          kind: 'thought',
          botId: bot.id,
          botName: bot.name,
          botColor: bot.accentColor || '#0890ff',
          message: `🔄 ${bot.name} mendeteksi klik berulang tanpa progres — merancang ulang strategi TODO baru (#${pivotCount})...`
        });
        pivotDirective = `\n\n⚠️ [DETEKSI BINGUNG / KLIK BERULANG #${pivotCount}]: Aksi terakhir (${lastSig}) terulang atau tidak mengubah halaman! DILARANG KERAS mengklik target yang sama lagi. SEGERA panggil update_todo_plan untuk merancang **multiple TODO strategi baru** (misal: ganti jalur lewat computer_google_search, buka URL langsung dengan computer_open_tab, isi kotak pencarian dengan computer_fill_input, atau scroll mencari elemen zone="main" lain), lalu jalankan strategi barumu sampai tuntas!`;
      }

      // TOKEN-EFFICIENT OBSERVATION COMPACTION:
      // Keep the latest screen observation rich & exact while shrinking older tool observations (~60% fewer tokens on deep 10-14 step runs!)
      for (let ci = 1; ci < conversation.length - 2; ci++) {
        const cm = conversation[ci];
        if (cm && cm.role === 'user' && typeof cm.content === 'string' && cm.content.startsWith('[TOOL OBSERVATION') && cm.content.length > 420) {
          const firstHeader = cm.content.split('\n')[0] || '[TOOL OBSERVATION]';
          const urlMatch = cm.content.match(/"url"\s*:\s*"([^"]+)"/);
          const titleMatch = cm.content.match(/"title"\s*:\s*"([^"]+)"/);
          cm.content = `${firstHeader} [Ringkasan hemat token — url: ${urlMatch ? urlMatch[1] : '-'}, title: ${titleMatch ? titleMatch[1].slice(0, 60) : '-'}]`;
        }
      }

      const browserStepsDone = toolSteps.filter((s) => s.name.startsWith('computer_') || s.name === 'browser_preview').length;
      const continuationHint = pivotDirective
        ? pivotDirective.trim()
        : (didTouchScreen && browserStepsDone < 3 && iter < maxIters - 2
          ? 'Kamu sedang mengoperasikan layar Agents Computer layaknya manusia (langkah ' + (iter + 1) + '/' + maxIters + '). Periksa isi layar di atas: jika kamu masih di halaman pencarian atau perlu masuk/scroll untuk membaca detail, lanjutkan dengan computer_click_element / computer_scroll / computer_fill_input!'
          : 'Jika informasi dari halaman yang sudah kamu buka & teliti di layar SUDAH CUKUP menjawab permintaan user secara lengkap, LANGSUNG berikan laporan akhir yang detail dan rapi sekarang tanpa tag <office_tool>. Jika masih ada bagian yang belum terjawab, lanjutkan 1 langkah tool lagi.');

      const todoContextTail = taskPlan.length > 0
        ? `\n\n[ACTIVE TODO.MD CHECKLIST — KEEP FOCUS ON REMAINING ITEMS]:\n${formatTodoMarkdown(userMessage, taskPlan)}`
        : '';

      conversation.push({
        role: 'user',
        content: `[TUJUAN ASLI USER — JANGAN MELENCENG]: "${String(userMessage || '').slice(0, 240)}"\n\n${obsChunks.join('\n\n')}${todoContextTail}\n\n${continuationHint}`
      });

      if (iter === maxIters - 1) {
        const synth = await callOfficeLlm({
          requestedModel: activeRequestedModel,
          messages: [...conversation, { role: 'user', content: 'Berikan laporan akhir yang lengkap, rapi, dan menjawab langsung permintaan user berdasarkan data layar yang sudah kamu baca (tanpa tag XML).' }],
          chatOnly: true,
          onFallback: handleModelFallback,
          signal: runControl.abortController.signal
        }).catch(() => ({ content: '' }));
        finalReply = stripOfficeToolTags(synth.content);
      }
    }

    // GUARANTEED FINAL SYNTHESIS — NEVER return empty or "Tugas telah diproses." when tools actually ran!
    if (!wasStoppedByUser && toolSteps.length > 0 && (!finalReply || finalReply.trim().length < 15 || finalReply.trim() === 'Tugas telah diproses.')) {
      const synthRes = await callOfficeLlm({
        requestedModel: activeRequestedModel,
        messages: [
          {
            role: 'system',
            content: `Kamu adalah ${bot.name}. Susun jawaban akhir yang sangat jelas, informatif, dan terstruktur dalam bahasa user berdasarkan hasil observasi Cloud Computer di bawah ini. DILARANG mengeluarkan tag XML atau blok kode mentah.`
          },
          {
            role: 'user',
            content: `Permintaan user: "${userMessage}"\n\nData layar terakhir (${latestBrowserSnapshot?.title || ''} - ${latestBrowserSnapshot?.url || ''}):\n${String(latestBrowserSnapshot?.visibleText || '').slice(0, 1800)}\n\nRingkasan langkah:\n${allObsSummaries.slice(-4).join('\n')}`
          }
        ],
        chatOnly: true,
        onFallback: handleModelFallback,
        signal: runControl.abortController.signal
      }).catch(() => ({ content: '' }));
      finalReply = stripOfficeToolTags(synthRes.content);

      if (!finalReply || finalReply.trim().length < 10) {
        const excerpt = String(latestBrowserSnapshot?.visibleText || '').slice(0, 700);
        finalReply = excerpt
          ? `Berikut hasil penelusuran langsung dari **${latestBrowserSnapshot?.title || latestBrowserSnapshot?.url || 'Cloud Computer'}** (\`${latestBrowserSnapshot?.url || ''}\`):\n\n${excerpt}`
          : `${bot.name} telah menyelesaikan ${toolSteps.length} langkah di Cloud Computer (${toolSteps.map((s) => s.name).join(' → ')}).`;
      }
    }

    // Mark all Manus todo.md checklist items done on clean completion!
    if (!wasStoppedByUser && taskPlan.length > 0) {
      taskPlan = taskPlan.map((s) => ({ ...s, status: 'done' }));
      syncTodoPlan();
    }
  } finally {
    unregisterRun();
    officeAgentDb.updateBot(bot.id, cleanOwner, { status: 'idle' });
    broadcastOfficeActivity(cleanOwner, {
      kind: 'bot_status',
      botId: bot.id,
      botName: bot.name,
      botColor: bot.accentColor || '#0890ff',
      status: 'idle',
      depth
    });
    if (depth === 0) {
      broadcastOfficeActivity(cleanOwner, {
        kind: 'done',
        botId: bot.id,
        botName: bot.name,
        botColor: bot.accentColor || '#0890ff',
        message: `${bot.name} selesai menjalankan tugas!`
      });
    }
  }

  const durationMs = Date.now() - startMs;
  const suggestedFollowUps = (!isChatOnlyTurn && !wasStoppedByUser)
    ? buildGrokBotFollowUps({ finalUrl: latestBrowserSnapshot?.url || '', userMessage })
    : [];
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
      taskPlan,
      suggestedFollowUps,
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
    modelFallback,
    durationMs,
    toolSteps,
    taskPlan,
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

export function subscribeOfficeActivityStream(ownerKey, req, res) {
  return _subscribeOfficeActivityStream(normalizeOwnerKey(ownerKey), req, res);
}

export async function getCloudBrowserAppSessions(ownerKey) {
  return _getCloudBrowserAppSessions(normalizeOwnerKey(ownerKey));
}

export function saveUserUploadedAsset({
  ownerKey,
  title = '',
  filename = 'user-design.png',
  dataUrl = '',
  notes = '',
  custodianBotId = ''
}) {
  const cleanOwner = normalizeOwnerKey(ownerKey);
  ensureStarterOfficeWorkspace(cleanOwner);
  const workspaceScope = getOwnerWorkspaceSandboxId(cleanOwner);

  const rawData = String(dataUrl || '').trim();
  const match = rawData.match(/^data:([^;]+);base64,(.+)$/i);
  if (!match) {
    throw new Error('Invalid file dataUrl (expected base64 data URI).');
  }
  const mime = match[1].toLowerCase();
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 10 * 1024 * 1024) {
    throw new Error('File too large (max 10 MB).');
  }

  const extFromMime = mime.includes('png') ? 'png'
    : mime.includes('jpeg') || mime.includes('jpg') ? 'jpg'
      : mime.includes('webp') ? 'webp'
        : mime.includes('gif') ? 'gif'
          : mime.includes('pdf') ? 'pdf'
            : 'bin';

  const safeBase = String(filename || 'user-design')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 48);
  const mediaId = `user_design_${Date.now()}_${safeBase.replace(/\.[^.]+$/, '')}.${extFromMime}`;
  const outMediaPath = path.join(OFFICE_MEDIA_DIR, mediaId);
  fs.writeFileSync(outMediaPath, buf);

  // Also save into shared workspace sandbox under `designs/` so any bot or Files tab can inspect it
  const relPath = `designs/${mediaId}`;
  try {
    const absSandboxDir = path.join(agentSandboxService.getSandboxDir ? agentSandboxService.getSandboxDir(workspaceScope) : path.resolve(__dirname, '..', 'temp-files', 'agent-sandboxes', workspaceScope), 'designs');
    if (!fs.existsSync(absSandboxDir)) fs.mkdirSync(absSandboxDir, { recursive: true });
    fs.writeFileSync(path.join(absSandboxDir, mediaId), buf);
  } catch { }

  const bots = officeAgentDb.listBots(cleanOwner);
  const designBot = bots.find((b) => b.id === custodianBotId)
    || bots.find((b) => /canva|design|creative|konten/i.test(`${b.name} ${b.role}`))
    || bots[0];

  const asset = officeAgentDb.createAsset({
    id: `ast_${uuidv4().slice(0, 8)}`,
    ownerKey: cleanOwner,
    title: String(title || safeBase).slice(0, 100),
    kind: mime.startsWith('image/') ? 'design' : 'file',
    sourceType: 'user',
    createdByName: 'User',
    custodianBotId: designBot?.id || '',
    mediaId,
    filePath: relPath,
    publicUrl: `/api/office-agent/media/${encodeURIComponent(mediaId)}`,
    notes: String(notes || `Desain buatan User (${filename}) disimpan di bawah penjagaan ${designBot?.name || 'Tim Desain'}`).slice(0, 400)
  });

  officeAgentDb.addJourneyLog({
    id: `jrn_${uuidv4().slice(0, 10)}`,
    ownerKey: cleanOwner,
    actorBotId: designBot?.id || '',
    actorName: designBot?.name || 'Canva Creative Lead',
    actorColor: designBot?.accentColor || '#06b6d4',
    targetName: 'Shared Design Vault',
    category: 'user_design_saved',
    summary: `Menerima & menyimpan desain buatan User "${asset.title}" (${asset.id}) — siap diserahkan saat ditagih tim Instagram`
  });

  return asset;
}

export {
  VERIFIED_OAUTH_MCP_REGISTRY,
  getOAuthStateStatus,
  testRealProviderConnection,
  renderCloudDesktopHomeHtml,
  prewarmCloudDesktop,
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
