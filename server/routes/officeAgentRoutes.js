/**
 * ============================================================================
 * 🏢 DEEPERNOVA OFFICE AGENT API ROUTES (/api/office-agent)
 * ============================================================================
 */

import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import fetch from 'node-fetch';
import { v4 as uuidv4 } from 'uuid';
import { officeAgentDb } from '../database.js';
import agentSandboxService from '../services/agentSandboxService.js';
import { verifySafeExternalUrlWithDns } from '../aiCyberSecurityShield.js';
import {
  listVaultEntries,
  saveVaultEntry,
  deleteVaultEntry
} from '../services/officePasswordVaultService.js';
import {
  getFreeLlmPoolDashboard,
  addFreeLlmAccountsToLocalPool,
  removeFreeLlmAccountFromLocalPool
} from '../apiProxyService.js';
import officeAgentService, {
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
  stopActiveOfficeRuns,
  steerActiveOfficeRun,
  getCloudBrowserState,
  getCloudBrowserAppSessions,
  saveUserUploadedAsset,
  navigateCloudBrowser,
  readCloudBrowserDom,
  interactCloudBrowser,
  renderCloudDesktopHomeHtml,
  subscribeCloudScreencast,
  prewarmCloudDesktop,
  subscribeOfficeActivityStream,
  sendCloudInput,
  runWorkspaceTerminalCommand,
  VERIFIED_OAUTH_MCP_REGISTRY,
  getOAuthStateStatus,
  testRealProviderConnection,
  startUniversalMcpOAuth,
  completeUniversalMcpOAuthCallback,
  startGoogleWorkspaceOAuth,
  completeGoogleWorkspaceOAuth,
  executeRoutineNow
} from '../services/officeAgentService.js';
import { persistentBrowserGoogleSearch, persistentBrowserNavigate } from '../services/officeOAuthAndComputerService.js';
import webSearchService from '../webSearchService.js';

const router = express.Router();

const GUEST_FREE_CREDITS = 30;
const CREDIT_COSTS = {
  botRun: 10,
  groupRun: 10,
  routineRun: 10,
  terminal: 5,
  navigate: 2
};
const GUEST_CREDITS_FILE = path.resolve(process.cwd(), 'server', 'data', 'office-agent', 'guest-credits.json');
let guestCreditsCache = null;

function loadGuestCreditsStore() {
  if (guestCreditsCache) return guestCreditsCache;
  try {
    if (fs.existsSync(GUEST_CREDITS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(GUEST_CREDITS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        guestCreditsCache = {
          devices: parsed.devices && typeof parsed.devices === 'object' ? parsed.devices : {},
          ips: parsed.ips && typeof parsed.ips === 'object' ? parsed.ips : {}
        };
        return guestCreditsCache;
      }
    }
  } catch { }
  guestCreditsCache = { devices: {}, ips: {} };
  return guestCreditsCache;
}

function saveGuestCreditsStore() {
  if (!guestCreditsCache) return;
  try {
    const dir = path.dirname(GUEST_CREDITS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(GUEST_CREDITS_FILE, JSON.stringify(guestCreditsCache, null, 2), 'utf8');
  } catch (err) {
    console.warn('[OfficeAgent Credits] Failed to save store:', err.message);
  }
}

function isAuthenticatedOfficeUser(req) {
  return Boolean(
    (req.isAuthenticated && req.isAuthenticated() && req.user?.id) ||
    (req.user?.id && !req.user?.guest) ||
    req.session?.userId
  );
}

function getClientIpKey(req) {
  const rawIp = String(
    req.headers['cf-connecting-ip'] ||
    (req.headers['x-forwarded-for'] || '').toString().split(',')[0] ||
    req.ip ||
    req.socket?.remoteAddress ||
    ''
  ).trim();
  if (!rawIp || rawIp === '127.0.0.1' || rawIp === '::1' || rawIp === '::ffff:127.0.0.1') {
    return null; // Don't couple distinct local test/dev device IDs on loopback
  }
  return crypto.createHash('sha256').update(`dpn_office_ip_${rawIp}`).digest('hex').slice(0, 20);
}

function getOfficeCreditStatus(req, ownerKey) {
  if (isAuthenticatedOfficeUser(req)) {
    return {
      isAuthenticated: true,
      unlimited: true,
      total: null,
      used: 0,
      remaining: null,
      exhausted: false,
      costPerMessage: CREDIT_COSTS.botRun
    };
  }
  const store = loadGuestCreditsStore();
  const deviceUsed = Number(store.devices[ownerKey]?.used || 0);
  const ipKey = getClientIpKey(req);
  const ipUsed = ipKey ? Number(store.ips[ipKey]?.used || 0) : 0;
  const used = Math.min(GUEST_FREE_CREDITS, Math.max(deviceUsed, ipUsed));
  const remaining = Math.max(0, GUEST_FREE_CREDITS - used);
  return {
    isAuthenticated: false,
    unlimited: false,
    total: GUEST_FREE_CREDITS,
    used,
    remaining,
    exhausted: remaining <= 0,
    costPerMessage: CREDIT_COSTS.botRun
  };
}

function enforceAndConsumeGuestCredits(req, res, ownerKey, cost = CREDIT_COSTS.botRun, actionLabel = 'aksi ini') {
  if (isAuthenticatedOfficeUser(req)) {
    return { allowed: true, credits: getOfficeCreditStatus(req, ownerKey) };
  }
  const current = getOfficeCreditStatus(req, ownerKey);
  if (current.remaining < cost || current.remaining <= 0) {
    res.status(402).json({
      success: false,
      code: 'LOGIN_REQUIRED',
      requireLogin: true,
      credits: current,
      error: `Kredit gratis Office Agent Anda sudah habis (${current.remaining}/${GUEST_FREE_CREDITS}). Silakan login terlebih dahulu untuk melanjutkan ${actionLabel}.`
    });
    return { allowed: false, credits: current };
  }
  const store = loadGuestCreditsStore();
  const nextUsed = Math.min(GUEST_FREE_CREDITS, current.used + cost);
  const now = new Date().toISOString();
  store.devices[ownerKey] = { used: nextUsed, updatedAt: now };
  const ipKey = getClientIpKey(req);
  if (ipKey) {
    store.ips[ipKey] = { used: nextUsed, updatedAt: now };
  }
  saveGuestCreditsStore();
  return { allowed: true, credits: getOfficeCreditStatus(req, ownerKey) };
}

function isAuthenticatedOfficeUser(req) {
  return Boolean(
    (req.isAuthenticated && req.isAuthenticated() && req.user?.id) ||
    req.user?.id ||
    req.session?.userId
  );
}

function isOfficeServerAdmin(req) {
  const hasProxyHeaders = Boolean(
    req.headers['cf-connecting-ip'] ||
    req.headers['cf-ray'] ||
    req.headers['x-forwarded-for'] ||
    req.headers['x-forwarded-host'] ||
    req.headers['x-vercel-id'] ||
    req.headers['x-real-ip']
  );
  const rawRemote = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  const isGenuineLocal = !hasProxyHeaders && (rawRemote === '127.0.0.1' || rawRemote === '::1');
  const authUser = (req.isAuthenticated && req.isAuthenticated() && req.user) ? req.user : req.user;
  const isAdminUser = Boolean(authUser && (authUser.role === 'admin' || authUser.isAdmin === true));
  return isGenuineLocal || isAdminUser;
}

function escapeHtmlOffice(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeInlineJsonOffice(obj) {
  return JSON.stringify(obj || {}).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

function resolveOwnerKey(req) {
  // SECURITY: Never trust x-office-owner or query.ownerKey from unauthenticated requests (prevents account impersonation).
  const authUserId = (req.isAuthenticated && req.isAuthenticated() && req.user?.id)
    ? String(req.user.id).trim()
    : String(req.user?.id || req.session?.userId || '').trim();
  if (authUserId) {
    return normalizeOwnerKey(authUserId);
  }
  const deviceId = String(req.headers['x-device-id'] || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  if (deviceId && deviceId.length >= 10) {
    return normalizeOwnerKey(`guest_${deviceId}`);
  }
  return 'guest_office';
}

function resolvePublicOrigin(req) {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').toString().split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || 'www.deepernova.com').toString().split(',')[0].trim();
  if (host.includes('localhost') || host.includes('127.0.0.1')) {
    return process.env.PUBLIC_ORIGIN || 'https://www.deepernova.com';
  }
  return `${proto}://${host}`;
}

function buildMaskedConnection(c) {
  let meta = {};
  try { meta = JSON.parse(c.metaJson || '{}'); } catch {}
  return {
    id: c.id,
    ownerKey: c.ownerKey,
    provider: c.provider,
    label: c.label,
    externalAccountId: c.externalAccountId,
    authType: c.authType,
    scopes: c.scopes,
    expiresAt: c.expiresAt,
    meta,
    status: c.status,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  };
}

// ----------------------------------------------------------------------------
// 1. BOOTSTRAP ENTIRE OFFICE AGENT STUDIO
// ----------------------------------------------------------------------------
router.get('/bootstrap', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { bots, workspaceScope, seeded } = ensureStarterOfficeWorkspace(ownerKey);
    const botId = req.query.botId || bots[0]?.id || '';

    const connections = officeAgentDb.listConnections(ownerKey).map(buildMaskedConnection);
    const mcpServers = officeAgentDb.listMcpServers(ownerKey).map((m) => {
      let tools = [];
      try { tools = JSON.parse(m.toolsJson || '[]'); } catch {}
      return { ...m, tools };
    });
    const routines = officeAgentDb.listRoutines(ownerKey);
    const skills = officeAgentDb.listSkills(ownerKey);
    const approvals = officeAgentDb.listApprovals(ownerKey);
    const bridgeMessages = officeAgentDb.listBridgeMessages(ownerKey, 30);
    const auditLogs = officeAgentDb.listAuditLogs(ownerKey, 80);
    const workspaceFiles = agentSandboxService.listFiles(workspaceScope);

    const memoriesByBot = {};
    const messagesByBot = {};
    for (const b of bots) {
      memoriesByBot[b.id] = officeAgentDb.listMemories(b.id, ownerKey);
      messagesByBot[b.id] = officeAgentDb.listMessages(b.id, ownerKey, 80);
    }

    const groups = officeAgentDb.listGroups(ownerKey).map((g) => {
      let memberBotIds = [];
      try { memberBotIds = JSON.parse(g.memberBotIdsJson || '[]'); } catch {}
      return { ...g, memberBotIds };
    });
    const groupMessagesById = {};
    for (const g of groups) {
      groupMessagesById[g.id] = officeAgentDb.listGroupMessages(g.id, ownerKey, 80);
    }
    const computerState = getCloudBrowserState(ownerKey);
    // Pre-warm the persistent Cloud Computer desktop in the background so it renders LIVE immediately with zero clicks!
    prewarmCloudDesktop(ownerKey);
    const browserSessions = await getCloudBrowserAppSessions(ownerKey);
    const assets = officeAgentDb.listAssets(ownerKey, 50);
    const journeyLogs = officeAgentDb.listJourneyLogs(ownerKey, 80);
    const credits = getOfficeCreditStatus(req, ownerKey);

    res.json({
      success: true,
      ownerKey,
      credits,
      workspaceScope,
      seeded,
      activeBotId: botId,
      bots,
      memoriesByBot,
      messagesByBot,
      groups,
      groupMessagesById,
      computerState,
      browserSessions,
      assets,
      journeyLogs,
      oauthMcpProviders: Object.keys(VERIFIED_OAUTH_MCP_REGISTRY),
      bridgeMessages,
      routines,
      connections,
      mcpServers,
      skills,
      approvals,
      auditLogs,
      workspaceFiles
    });
  } catch (err) {
    console.error('[OfficeAgent API] Bootstrap error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 2. BOTS & PER-BOT MEMORY
// ----------------------------------------------------------------------------
router.post('/bots', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { name, role, avatar, accentColor, systemRules, model } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, error: 'Bot name is required' });
    }
    const workspaceScope = getOwnerWorkspaceSandboxId(ownerKey);
    const bot = officeAgentDb.createBot({
      id: `bot_${uuidv4().slice(0, 8)}`,
      ownerKey,
      name: String(name).trim().slice(0, 60),
      role: String(role || 'Autonomous Office Specialist').trim().slice(0, 140),
      avatar: avatar || 'bot',
      accentColor: accentColor || '#10b981',
      systemRules: String(systemRules || '').slice(0, 2000),
      workspaceScope,
      model: model || 'nemotron-3.5-lightning',
      isCoordinator: 0
    });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      botId: bot.id,
      sourceType: 'system',
      provider: 'office_agent',
      actionName: 'bot.created',
      status: 'ok',
      summary: `Created specialist bot "${bot.name}"`
    });
    res.json({ success: true, bot });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.patch('/bots/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const bot = officeAgentDb.updateBot(req.params.id, ownerKey, req.body || {});
    if (!bot) return res.status(404).json({ success: false, error: 'Bot not found' });
    res.json({ success: true, bot });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/bots/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const bot = officeAgentDb.getBot(req.params.id, ownerKey);
    if (!bot) return res.status(404).json({ success: false, error: 'Bot not found' });
    if (bot.isCoordinator) {
      return res.status(400).json({ success: false, error: 'Chief of Staff coordinator cannot be deleted.' });
    }
    officeAgentDb.deleteBot(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/bots/:id/memories', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { kind = 'fact', content = '', pinned = false } = req.body || {};
    if (!String(content).trim()) {
      return res.status(400).json({ success: false, error: 'Memory content is required' });
    }
    const mem = officeAgentDb.addMemory({
      id: `mem_${uuidv4().slice(0, 10)}`,
      botId: req.params.id,
      ownerKey,
      kind,
      content: String(content).trim().slice(0, 800),
      source: 'user',
      pinned: pinned ? 1 : 0
    });
    res.json({ success: true, memory: mem });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/memories/:memId', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.deleteMemory(req.params.memId, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/bots/:id/messages', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.clearMessages(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 3. EXECUTE BOT TURN (CHAT / MULTI-BOT BRIDGE / TOOLS / APPROVAL STAGING)
// ----------------------------------------------------------------------------
router.post('/bots/:id/run', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { message, model } = req.body || {};
    if (!String(message || '').trim()) {
      return res.status(400).json({ success: false, error: 'Prompt message is required' });
    }
    const creditGate = enforceAndConsumeGuestCredits(req, res, ownerKey, CREDIT_COSTS.botRun, 'mengirim perintah ke Office Agent');
    if (!creditGate.allowed) return;
    const result = await runBotTurn({
      ownerKey,
      botId: req.params.id,
      userMessage: String(message).trim(),
      sourceType: 'chat',
      modelOverride: model || '',
      publicOrigin: resolvePublicOrigin(req)
    });
    const workspaceFiles = agentSandboxService.listFiles(getOwnerWorkspaceSandboxId(ownerKey));
    const approvals = officeAgentDb.listApprovals(ownerKey);
    const auditLogs = officeAgentDb.listAuditLogs(ownerKey, 80);
    const bridgeMessages = officeAgentDb.listBridgeMessages(ownerKey, 30);
    const assets = officeAgentDb.listAssets(ownerKey, 50);
    const journeyLogs = officeAgentDb.listJourneyLogs(ownerKey, 80);
    res.json({
      success: true,
      credits: creditGate.credits,
      result,
      workspaceFiles,
      approvals,
      auditLogs,
      bridgeMessages,
      assets,
      journeyLogs
    });
  } catch (err) {
    console.error('[OfficeAgent API] Run error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 4. ROUTINES (PROACTIVE CRON / INTERVAL SCHEDULER)
// ----------------------------------------------------------------------------
router.post('/routines', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { botId, name, prompt, scheduleType = 'interval', scheduleExpr = 'every:60m', timezone = 'Asia/Jakarta', approvalRequired = true, allowedApps, enabled = true } = req.body || {};
    if (!name || !prompt || !botId) {
      return res.status(400).json({ success: false, error: 'botId, name, and prompt are required' });
    }
    const routine = officeAgentDb.createRoutine({
      id: `rtn_${uuidv4().slice(0, 8)}`,
      botId,
      ownerKey,
      name: String(name).trim().slice(0, 100),
      prompt: String(prompt).trim().slice(0, 2000),
      scheduleType,
      scheduleExpr,
      timezone,
      approvalRequired: approvalRequired ? 1 : 0,
      allowedApps: Array.isArray(allowedApps) ? allowedApps : ['web_search', 'canva', 'instagram', 'sandbox'],
      enabled: enabled ? 1 : 0,
      nextRunAt: enabled ? computeNextRunAt(scheduleType, scheduleExpr) : null
    });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      botId,
      sourceType: 'routine',
      provider: 'scheduler',
      actionName: 'routine.created',
      status: 'ok',
      summary: `Created routine "${routine.name}" (${routine.scheduleExpr})`
    });
    res.json({ success: true, routine });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.patch('/routines/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const patch = { ...(req.body || {}) };
    if (patch.enabled !== undefined || patch.scheduleType || patch.scheduleExpr) {
      const existing = officeAgentDb.getRoutine(req.params.id, ownerKey);
      if (existing) {
        const nextType = patch.scheduleType || existing.scheduleType;
        const nextExpr = patch.scheduleExpr || existing.scheduleExpr;
        const isEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(existing.enabled);
        patch.nextRunAt = isEnabled ? computeNextRunAt(nextType, nextExpr) : null;
      }
    }
    const routine = officeAgentDb.updateRoutine(req.params.id, ownerKey, patch);
    if (!routine) return res.status(404).json({ success: false, error: 'Routine not found' });
    res.json({ success: true, routine });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/routines/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.deleteRoutine(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/routines/:id/run', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const creditGate = enforceAndConsumeGuestCredits(req, res, ownerKey, CREDIT_COSTS.routineRun, 'menjalankan rutinitas otomatis');
    if (!creditGate.allowed) return;
    const out = await executeRoutineNow(req.params.id, ownerKey, resolvePublicOrigin(req));
    const approvals = officeAgentDb.listApprovals(ownerKey);
    const auditLogs = officeAgentDb.listAuditLogs(ownerKey, 80);
    res.json({ success: true, credits: creditGate.credits, ...out, approvals, auditLogs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 5. AES-256-GCM ENCRYPTED CONNECTOR VAULT (CANVA, INSTAGRAM, OAUTH, API KEYS)
// ----------------------------------------------------------------------------
router.post('/connections', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const {
      id,
      provider,
      label,
      externalAccountId = '',
      authType = 'token',
      accessToken = '',
      refreshToken = '',
      igUserId = '',
      scopes = '',
      meta = {}
    } = req.body || {};

    if (!provider || !label) {
      return res.status(400).json({ success: false, error: 'provider and label are required' });
    }

    const secretObj = {
      accessToken: String(accessToken || '').trim(),
      refreshToken: String(refreshToken || '').trim(),
      igUserId: String(igUserId || externalAccountId || '').trim()
    };
    const enc = secretObj.accessToken || secretObj.refreshToken
      ? encryptVaultSecret(secretObj)
      : { encryptedCreds: '', iv: '', authTag: '' };

    const maskedMeta = {
      ...meta,
      tokenPreview: secretObj.accessToken ? maskSecret(secretObj.accessToken) : (meta.tokenPreview || ''),
      hasRefreshToken: Boolean(secretObj.refreshToken)
    };

    const conn = officeAgentDb.upsertConnection({
      id: id || `conn_${provider}_${uuidv4().slice(0, 6)}`,
      ownerKey,
      provider: String(provider).trim().toLowerCase(),
      label: String(label).trim().slice(0, 80),
      externalAccountId: String(igUserId || externalAccountId || '').trim(),
      authType,
      encryptedCreds: enc.encryptedCreds,
      iv: enc.iv,
      authTag: enc.authTag,
      scopes: String(scopes || '').slice(0, 300),
      meta: maskedMeta,
      status: 'connected'
    });

    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      sourceType: 'vault',
      provider: conn.provider,
      actionName: 'vault.connection_saved',
      status: 'ok',
      summary: `Saved encrypted ${conn.provider} connection "${conn.label}" (${maskedMeta.tokenPreview || 'AES-256-GCM'})`
    });
    res.json({ success: true, connection: buildMaskedConnection(conn) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/connections/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.deleteConnection(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/connections/:id/test', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const conn = officeAgentDb.getConnectionRaw(req.params.id, ownerKey);
    if (!conn) return res.status(404).json({ success: false, error: 'Connection not found' });
    const out = await testRealProviderConnection({
      conn,
      ownerKey,
      decryptVaultSecret,
      encryptVaultSecret,
      maskSecret
    });
    return res.json(out);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 6. DYNAMIC CUSTOM MCP SERVERS (STREAMABLE HTTP + SAFE STDIO)
// ----------------------------------------------------------------------------
router.post('/mcp', async (req, res) => {
  try {
    if (!isAuthenticatedOfficeUser(req)) {
      return res.status(401).json({ success: false, error: 'Login diperlukan untuk mendaftarkan server MCP.' });
    }
    const ownerKey = resolveOwnerKey(req);
    const { id, name, transport = 'streamable_http', endpoint, authHeader = '', enabled = true } = req.body || {};
    if (!name || !endpoint) {
      return res.status(400).json({ success: false, error: 'MCP server name and endpoint/command are required' });
    }
    const cleanTransport = String(transport || 'streamable_http').trim().toLowerCase();
    const isBuiltin = cleanTransport === 'builtin' || String(endpoint).startsWith('builtin://');
    if (cleanTransport === 'stdio') {
      if (!isOfficeServerAdmin(req)) {
        return res.status(403).json({ success: false, error: 'Akses ditolak: Transport stdio lokal hanya diizinkan untuk administrator server.' });
      }
    } else if (!isBuiltin) {
      if (cleanTransport !== 'streamable_http') {
        return res.status(400).json({ success: false, error: 'Transport MCP tidak didukung (gunakan streamable_http).' });
      }
      const safe = await verifySafeExternalUrlWithDns(endpoint);
      if (!safe.ok) {
        return res.status(400).json({ success: false, error: `Blocked by SSRF shield: ${safe.reason}` });
      }
    }

    const enc = authHeader ? encryptVaultSecret({ token: String(authHeader).trim() }) : { encryptedCreds: '', iv: '', authTag: '' };
    const srv = officeAgentDb.upsertMcpServer({
      id: id || `mcp_${uuidv4().slice(0, 8)}`,
      ownerKey,
      name: String(name).trim().slice(0, 80),
      transport,
      endpoint: String(endpoint).trim().slice(0, 500),
      authHeaderEnc: enc.encryptedCreds,
      iv: enc.iv,
      authTag: enc.authTag,
      toolsJson: '[]',
      enabled: enabled ? 1 : 0
    });

    let syncError = null;
    let tools = [];
    try {
      const synced = await syncMcpServerTools(srv.id, ownerKey);
      tools = synced.tools || [];
    } catch (err) {
      syncError = err.message;
    }

    const fresh = officeAgentDb.getMcpServerRaw(srv.id, ownerKey);
    let savedTools = [];
    try { savedTools = JSON.parse(fresh?.toolsJson || '[]'); } catch {}
    const needsOAuth = Boolean(syncError && /HTTP 401|Unauthorized/i.test(syncError) && !authHeader);
    res.json({
      success: true,
      server: {
        id: fresh.id,
        ownerKey: fresh.ownerKey,
        name: fresh.name,
        transport: fresh.transport,
        endpoint: fresh.endpoint,
        tools: savedTools,
        enabled: fresh.enabled,
        lastSyncAt: fresh.lastSyncAt,
        lastError: fresh.lastError
      },
      toolsDiscovered: tools.length,
      syncError,
      needsOAuth
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/mcp/:id/sync', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const out = await syncMcpServerTools(req.params.id, ownerKey);
    res.json({ success: true, tools: out.tools, server: out.server });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post('/mcp/:id/invoke', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const srv = officeAgentDb.getMcpServerRaw(req.params.id, ownerKey);
    if (!srv) return res.status(404).json({ success: false, error: 'MCP server not found' });
    const result = await invokeMcpServerTool(srv, ownerKey, req.body?.toolName, req.body?.arguments || {});
    res.json({ success: true, result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.delete('/mcp/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.deleteMcpServer(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 7. SHOW-A-BOT SKILLS COMPILER
// ----------------------------------------------------------------------------
router.post('/skills', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { botId = '', name, triggerPhrase = '', steps = [] } = req.body || {};
    if (!name || !Array.isArray(steps) || steps.length === 0) {
      return res.status(400).json({ success: false, error: 'Skill name and steps[] are required' });
    }
    const cleanSteps = steps.map((s, idx) => ({
      step: idx + 1,
      actor: String(s.actor || 'Chief of Staff').trim(),
      action: String(s.action || 'custom').trim(),
      detail: String(s.detail || '').trim()
    }));
    const compiledMarkdown = `### Skill: ${String(name).trim()}\n` +
      cleanSteps.map((s) => `${s.step}. **${s.actor}** -> \`${s.action}\`: ${s.detail}`).join('\n');

    const skill = officeAgentDb.createSkill({
      id: `skill_${uuidv4().slice(0, 8)}`,
      botId,
      ownerKey,
      name: String(name).trim().slice(0, 100),
      triggerPhrase: String(triggerPhrase).trim().slice(0, 120),
      steps: cleanSteps,
      compiledMarkdown
    });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      botId,
      sourceType: 'system',
      provider: 'show_a_bot',
      actionName: 'skill.compiled',
      status: 'ok',
      summary: `Compiled Show-a-Bot Skill "${skill.name}" (${cleanSteps.length} steps)`
    });
    res.json({ success: true, skill });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/skills/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.deleteSkill(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 8. HUMAN-IN-THE-LOOP APPROVAL GATES & TRANSPARENT AUDIT LEDGER
// ----------------------------------------------------------------------------
router.post('/approvals/:id/decide', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { decision = 'approve', editedPayload = null, note = '' } = req.body || {};
    const out = await decideApproval({
      ownerKey,
      approvalId: req.params.id,
      decision: decision === 'reject' ? 'reject' : 'approve',
      editedPayload,
      note,
      publicOrigin: resolvePublicOrigin(req)
    });
    const approvals = officeAgentDb.listApprovals(ownerKey);
    const auditLogs = officeAgentDb.listAuditLogs(ownerKey, 80);
    res.json({ success: !out.error, ...out, approvals, auditLogs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/audit', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    res.json({ success: true, auditLogs: officeAgentDb.listAuditLogs(ownerKey, 120) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 8B. BANK SANDI (AES-256-GCM ENCRYPTED PASSWORD VAULT FOR AUTONOMOUS LOGIN)
// ----------------------------------------------------------------------------
router.get('/vault', (req, res) => {
  try {
    if (!isAuthenticatedOfficeUser(req)) {
      return res.status(401).json({ success: false, error: 'Login diperlukan untuk mengakses Bank Sandi.' });
    }
    const ownerKey = resolveOwnerKey(req);
    res.json({ success: true, entries: listVaultEntries(ownerKey) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/vault', (req, res) => {
  try {
    if (!isAuthenticatedOfficeUser(req)) {
      return res.status(401).json({ success: false, error: 'Login diperlukan untuk menyimpan ke Bank Sandi.' });
    }
    const ownerKey = resolveOwnerKey(req);
    const saved = saveVaultEntry(ownerKey, req.body || {});
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      sourceType: 'vault',
      provider: 'bank_sandi',
      actionName: 'vault.save',
      status: 'ok',
      summary: `Saved encrypted credentials for ${saved.siteName} (${saved.domain})`
    });
    res.json({ success: true, entry: saved, entries: listVaultEntries(ownerKey) });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.delete('/vault/:id', (req, res) => {
  try {
    if (!isAuthenticatedOfficeUser(req)) {
      return res.status(401).json({ success: false, error: 'Login diperlukan untuk menghapus dari Bank Sandi.' });
    }
    const ownerKey = resolveOwnerKey(req);
    deleteVaultEntry(ownerKey, req.params.id);
    res.json({ success: true, entries: listVaultEntries(ownerKey) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 9. SHARED SANDBOX WORKSPACE FILES & PUBLIC MEDIA STAGING FOR INSTAGRAM
// ----------------------------------------------------------------------------
router.get('/workspace/files', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const sandboxId = getOwnerWorkspaceSandboxId(ownerKey);
    res.json({ success: true, workspaceScope: sandboxId, files: agentSandboxService.listFiles(sandboxId) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/workspace/file', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const sandboxId = getOwnerWorkspaceSandboxId(ownerKey);
    const relPath = String(req.query.path || '');
    const fullPath = agentSandboxService.safeResolvePath(sandboxId, relPath);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ success: false, error: 'File not found in workspace' });
    }
    if (req.query.download === '1') {
      return res.download(fullPath, path.basename(fullPath));
    }
    res.sendFile(fullPath);
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Public CORS-friendly staging endpoint for Instagram Graph API container ingestion
router.get('/media/:mediaId', (req, res) => {
  try {
    const filePath = getPublicMediaFilePath(req.params.mediaId);
    if (!filePath) return res.status(404).send('Not found');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(filePath);
  } catch {
    res.status(404).send('Not found');
  }
});

// ----------------------------------------------------------------------------
// 10. WEBHOOK RECEIVER (INSTAGRAM META HUB.CHALLENGE + HMAC-SHA256)
// ----------------------------------------------------------------------------
router.get('/webhooks/:provider', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = req.query['hub.challenge'];
  const expected = String(process.env.OFFICE_WEBHOOK_VERIFY_TOKEN || process.env.META_VERIFY_TOKEN || '').trim();
  if (!expected) {
    return res.status(503).json({ success: false, error: 'Webhook verify token not configured on server' });
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(token, 'utf8');
  const matches = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (mode === 'subscribe' && matches && challenge) {
    return res.status(200).send(String(challenge));
  }
  return res.status(403).json({ success: false, error: 'Webhook verification failed' });
});

router.post('/webhooks/:provider', (req, res) => {
  try {
    const provider = String(req.params.provider || 'custom').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const signature = String(req.headers['x-hub-signature-256'] || '').trim();
    const appSecret = String(process.env.META_APP_SECRET || process.env.OFFICE_WEBHOOK_SECRET || '').trim();
    if (!appSecret) {
      return res.status(503).json({ success: false, error: 'Webhook secret not configured on server' });
    }
    if (!signature.startsWith('sha256=')) {
      return res.status(401).json({ success: false, error: 'Missing X-Hub-Signature-256 header' });
    }
    const expectedSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(JSON.stringify(req.body || {})).digest('hex');
    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return res.status(401).json({ success: false, error: 'Invalid X-Hub-Signature-256' });
    }
    const ownerKey = 'system_webhook';
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      sourceType: 'webhook',
      provider,
      actionName: 'webhook.received',
      status: 'ok',
      summary: `Verified inbound webhook from ${provider}`,
      detail: { keys: Object.keys(req.body || {}) }
    });
    res.status(200).json({ received: true, provider });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 11. MULTI-BOT GROUP CHATS (2-6 BOTS COLLABORATIVE CHANNELS)
// ----------------------------------------------------------------------------
router.post('/groups', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { name, description = '', memberBotIds = [], leadBotId = '' } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, error: 'Group name is required' });
    }
    const cleanMembers = Array.isArray(memberBotIds) ? memberBotIds.slice(0, 6) : [];
    const group = officeAgentDb.createGroup({
      id: `grp_${uuidv4().slice(0, 8)}`,
      ownerKey,
      name: String(name).trim().replace(/^#/, '').slice(0, 50),
      description: String(description).trim().slice(0, 200),
      memberBotIds: cleanMembers,
      leadBotId: leadBotId || cleanMembers[0] || ''
    });
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      sourceType: 'system',
      provider: 'office_agent',
      actionName: 'group.created',
      status: 'ok',
      summary: `Created multi-bot group #${group.name} (${cleanMembers.length} bots)`
    });
    res.json({ success: true, group: { ...group, memberBotIds: cleanMembers } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/groups/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.deleteGroup(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/groups/:id/messages', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.clearGroupMessages(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/groups/:id/run', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { message, model } = req.body || {};
    if (!String(message || '').trim()) {
      return res.status(400).json({ success: false, error: 'Prompt message is required' });
    }
    const creditGate = enforceAndConsumeGuestCredits(req, res, ownerKey, CREDIT_COSTS.groupRun, 'menjalankan diskusi grup AI');
    if (!creditGate.allowed) return;
    const result = await runGroupTurn({
      ownerKey,
      groupId: req.params.id,
      userMessage: String(message).trim(),
      modelOverride: model || '',
      publicOrigin: resolvePublicOrigin(req)
    });
    res.json({ success: true, credits: creditGate.credits, result });
  } catch (err) {
    console.error('[OfficeAgent API] Group run error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 12. LIVE CLOUD COMPUTER (REAL-TIME CDP STREAM, DIRECT INPUT & TERMINAL)
// ----------------------------------------------------------------------------
router.get('/desktop-home', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(renderCloudDesktopHomeHtml());
});

router.get('/activity/stream', (req, res) => {
  const ownerKey = resolveOwnerKey(req);
  subscribeOfficeActivityStream(ownerKey, req, res);
});

router.get('/computer/stream', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    await subscribeCloudScreencast(ownerKey, req, res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: err.message });
    }
  }
});

router.post('/computer/input', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const result = await sendCloudInput(ownerKey, req.body || {});
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.get('/computer/state', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const workspaceScope = getOwnerWorkspaceSandboxId(ownerKey);
    res.json({
      success: true,
      workspaceScope,
      computerState: getCloudBrowserState(ownerKey),
      files: agentSandboxService.listFiles(workspaceScope)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/computer/browser/navigate', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const rawUrl = String(req.body?.url || '').trim();
    if (rawUrl) {
      const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : (/^[a-z]+:/i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
      const safe = await verifySafeExternalUrlWithDns(normalizedUrl);
      if (!safe.ok) {
        return res.status(400).json({ success: false, error: `Blocked by SSRF shield: ${safe.reason}` });
      }
      req.body.url = safe.safeUrl || normalizedUrl;
    }
    const isHomeNav = String(req.body?.app || '').toLowerCase() === 'home' && !req.body?.url;
    let credits = getOfficeCreditStatus(req, ownerKey);
    if (!isHomeNav) {
      const creditGate = enforceAndConsumeGuestCredits(req, res, ownerKey, CREDIT_COSTS.navigate, 'membuka website di Cloud Computer');
      if (!creditGate.allowed) return;
      credits = creditGate.credits;
    }
    const state = await navigateCloudBrowser({
      ownerKey,
      url: req.body?.url || '',
      app: req.body?.app || '',
      triggeredBy: 'User (Live Desktop)'
    });
    res.json({ success: true, credits, computerState: state });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post('/computer/browser/read', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const screen = await readCloudBrowserDom(ownerKey);
    res.json({ success: true, screen });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post('/computer/browser/action', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const state = await interactCloudBrowser({
      ownerKey,
      url: req.body?.url || '',
      action: req.body?.action || 'click',
      x: req.body?.x,
      y: req.body?.y,
      text: req.body?.text || '',
      key: req.body?.key || '',
      pressEnter: Boolean(req.body?.pressEnter),
      deltaY: req.body?.deltaY
    });
    res.json({ success: true, computerState: state });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 13. REAL 1-CLICK OFFICIAL OAUTH 2.1 (CANVA, NOTION, LINEAR MCP & GOOGLE WORKSPACE)
// ----------------------------------------------------------------------------
router.post('/oauth/mcp/start', async (req, res) => {
  try {
    if (!isAuthenticatedOfficeUser(req)) {
      return res.status(401).json({ success: false, error: 'Login diperlukan untuk menghubungkan OAuth MCP.' });
    }
    const ownerKey = resolveOwnerKey(req);
    const { provider = 'canva', mcpUrl = '', name = '' } = req.body || {};
    const out = await startUniversalMcpOAuth({
      ownerKey,
      provider,
      mcpUrl,
      name,
      publicOrigin: resolvePublicOrigin(req)
    });
    res.json({ success: true, ...out });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.get('/oauth/status', (req, res) => {
  const state = String(req.query?.state || '');
  res.json({ success: true, ...getOAuthStateStatus(state) });
});

router.get('/oauth/mcp/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query || {};
  const emitScript = (payloadObj) => `
    (function(){
      var msg = ${safeInlineJsonOffice(payloadObj)};
      try { if (window.opener) window.opener.postMessage(msg, window.location.origin); } catch(e){}
      try { var bc = new BroadcastChannel('dpn_office_oauth'); bc.postMessage(msg); bc.close(); } catch(e){}
      try { localStorage.setItem('dpn_office_oauth_event', JSON.stringify(Object.assign({}, msg, { ts: Date.now() }))); } catch(e){}
      setTimeout(function(){ window.close(); }, 950);
    })();
  `;
  if (error || !code || !state) {
    const rawMsg = String(error_description || error || 'OAuth authorization cancelled');
    const safeMsg = escapeHtmlOffice(rawMsg);
    return res.status(400).send(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h2>OAuth Cancelled</h2><p>${safeMsg}</p><script>${emitScript({ type: 'dpn_office_oauth_done', ok: false, error: rawMsg })}</script></body></html>`);
  }
  try {
    const out = await completeUniversalMcpOAuthCallback({
      code: String(code),
      state: String(state),
      encryptVaultSecret,
      maskSecret,
      syncMcpServerTools
    });
    const safeName = escapeHtmlOffice(out.name || '');
    const safeCount = Number(out.toolsDiscovered) || 0;
    return res.status(200).send(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h2>✅ Connected ${safeName}!</h2><p>${safeCount} official live MCP tools synced to your DeeperNova Office Agent.</p><script>${emitScript({ type: 'dpn_office_oauth_done', ok: true, provider: out.provider, name: out.name, toolsDiscovered: safeCount })}</script></body></html>`);
  } catch (err) {
    const rawMsg = err.message || 'OAuth token exchange failed';
    const safeMsg = escapeHtmlOffice(rawMsg);
    return res.status(400).send(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h2>OAuth Error</h2><p>${safeMsg}</p><script>${emitScript({ type: 'dpn_office_oauth_done', ok: false, error: rawMsg })}</script></body></html>`);
  }
});

router.post('/oauth/google/start', (req, res) => {
  try {
    if (!isAuthenticatedOfficeUser(req)) {
      return res.status(401).json({ success: false, error: 'Login diperlukan untuk menghubungkan Google Workspace.' });
    }
    const ownerKey = resolveOwnerKey(req);
    const out = startGoogleWorkspaceOAuth({
      ownerKey,
      publicOrigin: resolvePublicOrigin(req),
      customClientId: req.body?.clientId || '',
      customClientSecret: req.body?.clientSecret || ''
    });
    res.json({ success: Boolean(out.ok), ...out });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.get('/oauth/google/callback', async (req, res) => {
  const { code, state, error } = req.query || {};
  if (error || !code || !state) {
    return res.status(400).send(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h2>Google OAuth Cancelled</h2><script>try{window.opener&&window.opener.postMessage({type:'dpn_office_oauth_done',ok:false,error:'Cancelled'},window.location.origin);}catch(e){}setTimeout(()=>window.close(),1500);</script></body></html>`);
  }
  try {
    const out = await completeGoogleWorkspaceOAuth({
      code: String(code),
      state: String(state),
      encryptVaultSecret,
      maskSecret
    });
    return res.status(200).send(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h2>✅ Google Workspace Connected!</h2><script>if(window.opener){try{window.opener.postMessage({type:'dpn_office_oauth_done',ok:true,provider:'google_workspace',name:'Google Workspace'},window.location.origin);}catch(e){}setTimeout(()=>window.close(),1000);}else{setTimeout(()=>location.href='/office-agent',1200);}</script></body></html>`);
  } catch (err) {
    return res.status(400).send(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:32px;text-align:center;"><h2>Google OAuth Error</h2><p>${escapeHtmlOffice(err.message || 'OAuth Error')}</p></body></html>`);
  }
});

router.post('/assets/upload', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const { title = '', filename = 'user-design.png', dataUrl = '', notes = '', custodianBotId = '' } = req.body || {};
    if (!dataUrl) {
      return res.status(400).json({ success: false, error: 'File dataUrl is required' });
    }
    const asset = saveUserUploadedAsset({
      ownerKey,
      title,
      filename,
      dataUrl,
      notes,
      custodianBotId
    });
    res.json({
      success: true,
      asset,
      assets: officeAgentDb.listAssets(ownerKey, 50),
      journeyLogs: officeAgentDb.listJourneyLogs(ownerKey, 80)
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.delete('/assets/:id', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    officeAgentDb.deleteAsset(req.params.id, ownerKey);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/journey', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    res.json({ success: true, journeyLogs: officeAgentDb.listJourneyLogs(ownerKey, 80) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/computer/terminal', async (req, res) => {
  try {
    if (!isAuthenticatedOfficeUser(req)) {
      return res.status(401).json({ success: false, error: 'Login diperlukan untuk menjalankan terminal Cloud Computer.' });
    }
    const ownerKey = resolveOwnerKey(req);
    const creditGate = enforceAndConsumeGuestCredits(req, res, ownerKey, CREDIT_COSTS.terminal, 'menjalankan perintah terminal');
    if (!creditGate.allowed) return;
    const result = await runWorkspaceTerminalCommand({
      ownerKey,
      command: req.body?.command || ''
    });
    res.json({ success: true, credits: creditGate.credits, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post('/runs/stop', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const out = stopActiveOfficeRuns(ownerKey);
    res.json({ success: true, ...out });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/runs/steer', (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const out = steerActiveOfficeRun(ownerKey, req.body?.message || '');
    res.json({ success: true, ...out });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 13. MULTI-ACCOUNT FREELLM POOL (STRICT SERVER ADMIN / LOCALHOST OPERATOR ONLY)
// ----------------------------------------------------------------------------
router.get('/llm-pool', (req, res) => {
  try {
    if (!isOfficeServerAdmin(req)) {
      return res.status(403).json({ success: false, error: 'Akses ditolak: Pengelolaan LLM pool global hanya untuk administrator server.' });
    }
    res.json({ success: true, pool: getFreeLlmPoolDashboard() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/llm-pool', (req, res) => {
  try {
    if (!isOfficeServerAdmin(req)) {
      return res.status(403).json({ success: false, error: 'Akses ditolak: Pengelolaan LLM pool global hanya untuk administrator server.' });
    }
    const { platform = 'groq', keys = '', label = '' } = req.body || {};
    const out = addFreeLlmAccountsToLocalPool({ platform, keys, label });
    res.json({ success: true, added: out.added, pool: out.dashboard });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.delete('/llm-pool', (req, res) => {
  try {
    if (!isOfficeServerAdmin(req)) {
      return res.status(403).json({ success: false, error: 'Akses ditolak: Pengelolaan LLM pool global hanya untuk administrator server.' });
    }
    const { platform = '', index = -1 } = req.body || {};
    const out = removeFreeLlmAccountFromLocalPool({ platform, index: Number(index) });
    res.json({ success: true, pool: out.dashboard });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// ----------------------------------------------------------------------------
// 14. OFFICE BROWSER AGENT (RUN UNTIL GOAL VERIFIED)
// ----------------------------------------------------------------------------
router.post('/computer/agent/run', async (req, res) => {
  try {
    const ownerKey = resolveOwnerKey(req);
    const botId = String(req.body?.botId || '').trim();
    const task = String(req.body?.task || '').trim();
    const url = String(req.body?.url || '').trim();
    if (!botId) return res.status(400).json({ success: false, error: 'Bot ID is required' });
    if (!task && !url) return res.status(400).json({ success: false, error: 'Task or target URL is required' });
    if (url) {
      const normalizedUrl = /^https?:\/\//i.test(url) ? url : (/^[a-z]+:/i.test(url) ? url : `https://${url}`);
      const safe = await verifySafeExternalUrlWithDns(normalizedUrl);
      if (!safe.ok) {
        return res.status(400).json({ success: false, error: `Blocked by SSRF shield: ${safe.reason}` });
      }
    }

    const creditGate = enforceAndConsumeGuestCredits(req, res, ownerKey, CREDIT_COSTS.botRun, 'menjalankan Browser Agent sampai selesai');
    if (!creditGate.allowed) return;

    const searchQuery = extractOfficeGoogleSearchQuery([url ? `Target browser: ${url}` : '', task].filter(Boolean).join('\n'));
    const explicitGoogleSearch = /\b(?:cari|carikan|cariin|telusuri|search(?:ing)?|googling)\b/i.test(`${url}\n${task}`) || /google/i.test(task);

    if (explicitGoogleSearch && searchQuery) {
      const bot = officeAgentDb.getBot(botId, ownerKey);
      let searchRes = await persistentBrowserGoogleSearch({
        ownerKey,
        query: searchQuery,
        botId,
        botName: bot?.name || 'Office Agent',
        botColor: bot?.accentColor || '#0890ff',
        openNewTab: true
      });
      const googleBlocked = /google\.com\/sorry|traffic.*tidak wajar|unusual traffic|captcha/i.test(`${searchRes?.url || ''} ${searchRes?.visibleText || ''}`);
      if (googleBlocked || (Array.isArray(searchRes?.results) && searchRes.results.length === 0)) {
        const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(searchQuery)}&cc=id&setlang=id-ID`;
        searchRes = await persistentBrowserNavigate({
          ownerKey,
          url: bingUrl,
          triggeredBy: bot?.name || 'Office Agent',
          botId,
          botName: bot?.name || 'Office Agent',
          botColor: bot?.accentColor || '#0890ff'
        });
      }
      let results = Array.isArray(searchRes?.results) ? searchRes.results.slice(0, 5) : [];
      if (results.length === 0) {
        try {
          const hybrid = await webSearchService.searchGoogle(searchQuery, 5, 'id');
          if (hybrid?.success && Array.isArray(hybrid.results)) {
            results = hybrid.results.slice(0, 5).map((item) => ({
              title: String(item?.title || item?.name || '').trim(),
              url: String(item?.url || item?.link || '').trim(),
              snippet: String(item?.snippet || item?.description || '').trim()
            })).filter((item) => item.title || item.url);
          }
        } catch {}
      }
      const verifiedResults = results.map((item, idx) => ({ rank: idx + 1, title: String(item?.title || '').trim(), url: String(item?.url || '').trim(), snippet: String(item?.snippet || '').trim() })).filter((item) => item.title || item.url);
      const toolSteps = [{
        id: `step_google_${Date.now()}`,
        index: 1,
        name: 'computer_google_search',
        label: `${bot?.name || 'Office Agent'} mencari: ${searchQuery}`,
        args: { query: searchQuery, open_new_tab: true },
        status: searchRes?.ok === false ? 'error' : 'ok',
        url: searchRes?.url || 'https://www.google.com/search',
        title: searchRes?.title || 'Google Search',
        screenshotUrl: searchRes?.screenshotUrl || '',
        ts: Date.now(),
        summary: `Query asli: ${searchQuery}; ${verifiedResults.length} hasil terverifikasi dari layar Google.`
      }];
      const taskPlan = [
        { id: 'p1', title: `Pertahankan query: ${searchQuery}`, status: 'done' },
        { id: 'p2', title: 'Cari & buka Google Search', status: 'done' },
        { id: 'p3', title: 'Verifikasi hasil yang tampil', status: verifiedResults.length ? 'done' : 'in_progress' }
      ];
      const reply = verifiedResults.length
        ? `✅ Pencarian Google selesai untuk **${searchQuery}**.\n\n${verifiedResults.map((item) => `${item.rank}. **${item.title || item.url}**\n${item.snippet || 'Hasil ditampilkan di Google.'}\n${item.url}`).join('\n\n')}`
        : `❌ Pencarian untuk **${searchQuery}** tidak menemukan hasil yang bisa diverifikasi di layar Google.`;
      const deterministic = {
        runId: `run_browser_${Date.now().toString(36)}`,
        botId,
        botName: bot?.name || 'Office Agent',
        reply,
        finalReply: reply,
        toolSteps,
        taskPlan,
        artifacts: [],
        browserSnapshot: searchRes,
        verifiedSearch: { query: searchQuery, results: verifiedResults }
      };

      officeAgentDb.addMessage({
        id: `msg_${uuidv4().slice(0, 10)}`,
        botId,
        ownerKey,
        senderType: 'assistant',
        senderName: bot?.name || 'Office Agent',
        content: reply,
        metadataJson: JSON.stringify({ runId: deterministic.runId, toolSteps, taskPlan, browserSnapshot: searchRes, verifiedSearch: deterministic.verifiedSearch })
      });
      res.json({ success: true, credits: creditGate.credits, result: deterministic, computerState: getCloudBrowserState(ownerKey) });
      return;
    }

    const browserMessage = [
      url ? `Target browser: ${url}` : '',
      task || 'Operasikan situs browser ini dan selesaikan tugas yang terlihat.'
    ].filter(Boolean).join('\n');

    const result = await runBotTurn({
      ownerKey,
      botId,
      userMessage: browserMessage,
      sourceType: 'chat',
      modelOverride: req.body?.model || '',
      publicOrigin: resolvePublicOrigin(req),
      browserTaskMode: true
    });

    res.json({
      success: true,
      credits: creditGate.credits,
      result,
      computerState: getCloudBrowserState(ownerKey)
    });
  } catch (err) {
    console.error('[OfficeAgent BrowserLoop] Run error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

function extractOfficeGoogleSearchQuery(rawText = '') {
  let text = String(rawText || '')
    .replace(/^Target browser:[^\n]*\n?/i, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const patterns = [
    /(?:cari|carikan|cariin|telusuri|search(?:ing)?|googling)\s+(?:di\s+google\s+)?(?:tentang\s+|mengenai\s+|kata\s+kunci\s+)?["“]?(.+?)["”]?$/i,
    /(?:buka\s+(?:google|situs\s+google)\s+(?:lalu\s+)?(?:cari|search)\s+)["“]?(.+?)["”]?$/i,
    /(?:google\s+(?:cari|search)\s+)["“]?(.+?)["”]?$/i
  ];

  let query = '';
  for (const re of patterns) {
    const match = text.match(re);
    if (match?.[1]) {
      query = match[1].trim();
      break;
    }
  }

  if (!query) {
    const lower = text.toLowerCase();
    if (lower.includes('google')) {
      const before = text.slice(0, lower.indexOf('google')).trim();
      query = before || text.replace(/^.*?google\s*/i, '').trim();
    }
  }

  query = query
    .replace(/^(?:tolong\s+)?(?:cari|carikan|cariin|telusuri|search(?:ing)?|googling)\s+/i, '')
    .replace(/\s+(?:di|pada|lewat|via)\s+(?:google|layar|browser).*$/i, '')
    .replace(/\b(?:buka|klik|masuk|jangan|dan)\s+(?:hasil|tab|halaman|pencarian).*$/i, '')
    .replace(/[.!?,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  return query;
}

export default router;
