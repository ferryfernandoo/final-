/**
 * ============================================================================
 * 🌐 DEEPERNOVA REAL APP CONNECTORS: UNIVERSAL MCP OAUTH 2.1 (CANVA/NOTION/LINEAR),
 *    GOOGLE WORKSPACE REAL REST API & PERSISTENT GROK-BOT CLOUD CHROMIUM VM
 * ============================================================================
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import fetch from 'node-fetch';
import puppeteer from 'puppeteer-core';
import { v4 as uuidv4 } from 'uuid';
import db, { officeAgentDb } from '../database.js';
import { verifySafeExternalUrlWithDns } from '../aiCyberSecurityShield.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OFFICE_MEDIA_DIR = path.resolve(__dirname, '..', 'temp-files', 'office-media');
const OFFICE_PROFILES_DIR = path.resolve(__dirname, '..', 'temp-files', 'office-profiles');

if (!fs.existsSync(OFFICE_MEDIA_DIR)) fs.mkdirSync(OFFICE_MEDIA_DIR, { recursive: true });
if (!fs.existsSync(OFFICE_PROFILES_DIR)) fs.mkdirSync(OFFICE_PROFILES_DIR, { recursive: true });

// ============================================================================
// 1. UNIVERSAL MCP OAUTH 2.1 + PKCE + RFC 7591 DYNAMIC CLIENT REGISTRATION
//    (Enables real 1-click Canva, Notion, Linear & any remote OAuth MCP!)
// ============================================================================

export const OFFICIAL_OAUTH_MCP_APPS = {
  canva: {
    provider: 'canva',
    name: 'Canva Official MCP',
    mcpUrl: 'https://mcp.canva.com/mcp',
    fallbackScopes: 'profile:read design:meta:read design:content:read design:content:write folder:read asset:read asset:write brandtemplate:content:read'
  },
  notion: {
    provider: 'notion',
    name: 'Notion Official MCP',
    mcpUrl: 'https://mcp.notion.com/mcp',
    fallbackScopes: ''
  },
  linear: {
    provider: 'linear',
    name: 'Linear Official MCP',
    mcpUrl: 'https://mcp.linear.app/mcp',
    fallbackScopes: ''
  }
};

const pendingOAuthStates = new Map(); // state -> { ownerKey, provider, name, mcpUrl, issuer, tokenEndpoint, clientId, redirectUri, codeVerifier, createdAt }

// Purge stale OAuth states older than 15 minutes
setInterval(() => {
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const [k, v] of pendingOAuthStates.entries()) {
    if (v.createdAt < cutoff) pendingOAuthStates.delete(k);
  }
}, 5 * 60 * 1000).unref?.();

function toBase64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function generatePkcePair() {
  const codeVerifier = toBase64Url(crypto.randomBytes(32));
  const codeChallenge = toBase64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

function getCachedDcrClient(cacheKey) {
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)`);
    const row = db.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(cacheKey);
    return row?.value ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

function saveCachedDcrClient(cacheKey, data) {
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)`);
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)`).run(cacheKey, JSON.stringify(data));
  } catch {}
}

async function discoverMcpOAuthMetadata(mcpUrl) {
  const parsed = new URL(mcpUrl);
  const origin = `${parsed.protocol}//${parsed.host}`;

  let authServerOrigin = origin;
  let resourceScopes = [];

  try {
    const prResp = await fetch(`${origin}/.well-known/oauth-protected-resource`, { timeout: 8000 });
    if (prResp.ok) {
      const pr = await prResp.json();
      if (Array.isArray(pr.authorization_servers) && pr.authorization_servers[0]) {
        authServerOrigin = String(pr.authorization_servers[0]).replace(/\/+$/, '');
      }
      if (Array.isArray(pr.scopes_supported)) {
        resourceScopes = pr.scopes_supported;
      }
    }
  } catch {}

  const asResp = await fetch(`${authServerOrigin}/.well-known/oauth-authorization-server`, { timeout: 8000 });
  if (!asResp.ok) {
    throw new Error(`OAuth 2.1 metadata discovery failed at ${authServerOrigin} (HTTP ${asResp.status})`);
  }
  const asMeta = await asResp.json();
  if (!asMeta.authorization_endpoint || !asMeta.token_endpoint) {
    throw new Error('MCP OAuth server missing authorization_endpoint or token_endpoint');
  }
  return {
    issuer: asMeta.issuer || authServerOrigin,
    authorizationEndpoint: asMeta.authorization_endpoint,
    tokenEndpoint: asMeta.token_endpoint,
    registrationEndpoint: asMeta.registration_endpoint || '',
    scopesSupported: resourceScopes.length > 0 ? resourceScopes : (asMeta.scopes_supported || [])
  };
}

export async function startUniversalMcpOAuth({ ownerKey, provider = 'canva', mcpUrl = '', name = '', publicOrigin = 'https://www.deepernova.com' }) {
  const preset = OFFICIAL_OAUTH_MCP_APPS[String(provider || '').toLowerCase()];
  const targetMcpUrl = String(mcpUrl || preset?.mcpUrl || '').trim();
  const displayName = String(name || preset?.name || `${provider} MCP`).trim();
  if (!targetMcpUrl) throw new Error('MCP URL is required for OAuth discovery');

  const safe = await verifySafeExternalUrlWithDns(targetMcpUrl);
  if (!safe.ok) throw new Error(`Blocked by SSRF shield: ${safe.reason}`);

  const meta = await discoverMcpOAuthMetadata(safe.safeUrl);
  const cleanOrigin = String(publicOrigin || 'https://www.deepernova.com').replace(/\/+$/, '');
  const redirectUri = `${cleanOrigin}/api/office-agent/oauth/mcp/callback`;

  const cacheKey = `mcp_dcr:${meta.issuer}:${redirectUri}`;
  let dcr = getCachedDcrClient(cacheKey);
  if (!dcr?.client_id) {
    if (!meta.registrationEndpoint) {
      throw new Error(`MCP OAuth server ${meta.issuer} does not expose RFC 7591 registration_endpoint`);
    }
    const regResp = await fetch(meta.registrationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        client_name: 'DeeperNova Office Agent',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none'
      })
    });
    const regJson = await regResp.json().catch(() => ({}));
    if (!regResp.ok || !regJson.client_id) {
      throw new Error(`Dynamic Client Registration failed: ${regJson.error_description || regJson.error || JSON.stringify(regJson)}`);
    }
    dcr = { client_id: regJson.client_id, client_secret: regJson.client_secret || '' };
    saveCachedDcrClient(cacheKey, dcr);
  }

  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = toBase64Url(crypto.randomBytes(20));

  pendingOAuthStates.set(state, {
    ownerKey,
    provider: String(provider || 'custom_mcp').toLowerCase(),
    name: displayName,
    mcpUrl: safe.safeUrl,
    issuer: meta.issuer,
    tokenEndpoint: meta.tokenEndpoint,
    clientId: dcr.client_id,
    clientSecret: dcr.client_secret || '',
    redirectUri,
    codeVerifier,
    createdAt: Date.now()
  });

  const scopeStr = preset?.fallbackScopes || (meta.scopesSupported || []).slice(0, 12).join(' ');
  const authUrl = new URL(meta.authorizationEndpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', dcr.client_id);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);
  if (scopeStr) authUrl.searchParams.set('scope', scopeStr);

  return {
    ok: true,
    authorizeUrl: authUrl.toString(),
    state,
    provider: String(provider || 'custom_mcp').toLowerCase(),
    name: displayName,
    clientId: dcr.client_id
  };
}

export async function completeUniversalMcpOAuthCallback({ code, state, encryptVaultSecret, maskSecret, syncMcpServerTools }) {
  const entry = pendingOAuthStates.get(state);
  if (!entry) {
    throw new Error('OAuth session expired or invalid state. Please click Connect again.');
  }
  pendingOAuthStates.delete(state);

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: String(code),
    redirect_uri: entry.redirectUri,
    client_id: entry.clientId,
    code_verifier: entry.codeVerifier
  });
  if (entry.clientSecret) {
    form.set('client_secret', entry.clientSecret);
  }

  const tokenResp = await fetch(entry.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
    body: form.toString()
  });
  const tokenJson = await tokenResp.json().catch(() => ({}));
  if (!tokenResp.ok || !tokenJson.access_token) {
    throw new Error(`Token exchange failed: ${tokenJson.error_description || tokenJson.error || JSON.stringify(tokenJson)}`);
  }

  const accessToken = tokenJson.access_token;
  const refreshToken = tokenJson.refresh_token || '';
  const expiresAt = tokenJson.expires_in ? Date.now() + Number(tokenJson.expires_in) * 1000 : null;
  const scopes = tokenJson.scope || '';

  // 1. Encrypt & store in office_connections Vault
  const connEnc = encryptVaultSecret({
    accessToken,
    refreshToken,
    tokenEndpoint: entry.tokenEndpoint,
    clientId: entry.clientId
  });
  officeAgentDb.upsertConnection({
    id: `conn_oauth_${entry.provider}_${entry.ownerKey.slice(0, 10).replace(/[^a-zA-Z0-9]/g, '')}`,
    ownerKey: entry.ownerKey,
    provider: entry.provider,
    label: `${entry.name} (Official OAuth)`,
    externalAccountId: entry.clientId,
    authType: 'oauth2',
    encryptedCreds: connEnc.encryptedCreds,
    iv: connEnc.iv,
    authTag: connEnc.authTag,
    scopes,
    expiresAt,
    meta: {
      tokenPreview: maskSecret(accessToken),
      hasRefreshToken: Boolean(refreshToken),
      mcpUrl: entry.mcpUrl,
      oauthConnected: true
    },
    status: 'connected'
  });

  // 2. Register & sync live Remote MCP server with the real Bearer OAuth token!
  const mcpAuthEnc = encryptVaultSecret({ token: `Bearer ${accessToken}` });
  const srvId = `mcp_oauth_${entry.provider}_${entry.ownerKey.slice(0, 10).replace(/[^a-zA-Z0-9]/g, '')}`;
  officeAgentDb.upsertMcpServer({
    id: srvId,
    ownerKey: entry.ownerKey,
    name: entry.name,
    transport: 'streamable_http',
    endpoint: entry.mcpUrl,
    authHeaderEnc: mcpAuthEnc.encryptedCreds,
    iv: mcpAuthEnc.iv,
    authTag: mcpAuthEnc.authTag,
    toolsJson: '[]',
    enabled: 1
  });

  let toolsDiscovered = 0;
  let syncWarning = '';
  try {
    const synced = await syncMcpServerTools(srvId, entry.ownerKey);
    toolsDiscovered = (synced.tools || []).length;
  } catch (err) {
    syncWarning = err.message;
  }

  officeAgentDb.addAuditLog({
    id: `aud_${uuidv4().slice(0, 10)}`,
    ownerKey: entry.ownerKey,
    sourceType: 'vault',
    provider: entry.provider,
    actionName: 'oauth.connected',
    status: 'ok',
    summary: `Connected real ${entry.name} via OAuth 2.1 PKCE (${toolsDiscovered} live MCP tools discovered)`
  });

  return {
    ok: true,
    provider: entry.provider,
    name: entry.name,
    serverId: srvId,
    toolsDiscovered,
    syncWarning
  };
}

// ============================================================================
// 2. GOOGLE WORKSPACE OAUTH 2.0 + REAL REST API (DOCS, SHEETS, DRIVE, GMAIL, CAL)
// ============================================================================

export function startGoogleWorkspaceOAuth({ ownerKey, publicOrigin = 'https://www.deepernova.com', customClientId = '', customClientSecret = '' }) {
  const clientId = String(customClientId || process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(customClientSecret || process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      needsCloudBrowserOrKeys: true,
      message: 'GOOGLE_CLIENT_ID belum diset di server. Anda tetap bisa langsung pakai Google Workspace (Docs, Sheets, Gmail, Drive) secara REAL melalui Cloud Computer Persistent Browser — cukup klik "Open Google Docs / Gmail" lalu login sekali di layar VM!'
    };
  }
  const cleanOrigin = String(publicOrigin || 'https://www.deepernova.com').replace(/\/+$/, '');
  const redirectUri = `${cleanOrigin}/api/office-agent/oauth/google/callback`;
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = toBase64Url(crypto.randomBytes(20));

  pendingOAuthStates.set(state, {
    ownerKey,
    provider: 'google_workspace',
    name: 'Google Workspace',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    clientId,
    clientSecret,
    redirectUri,
    codeVerifier,
    createdAt: Date.now()
  });

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('scope', [
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/documents',
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/gmail.send',
    'https://www.googleapis.com/auth/calendar.events'
  ].join(' '));

  return { ok: true, authorizeUrl: authUrl.toString(), state };
}

export async function completeGoogleWorkspaceOAuth({ code, state, encryptVaultSecret, maskSecret }) {
  const entry = pendingOAuthStates.get(state);
  if (!entry || entry.provider !== 'google_workspace') {
    throw new Error('Google OAuth session expired or invalid.');
  }
  pendingOAuthStates.delete(state);

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: String(code),
    redirect_uri: entry.redirectUri,
    client_id: entry.clientId,
    client_secret: entry.clientSecret,
    code_verifier: entry.codeVerifier
  });

  const resp = await fetch(entry.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json.access_token) {
    throw new Error(`Google token exchange failed: ${json.error_description || json.error || JSON.stringify(json)}`);
  }

  const enc = encryptVaultSecret({
    accessToken: json.access_token,
    refreshToken: json.refresh_token || '',
    clientId: entry.clientId,
    clientSecret: entry.clientSecret
  });

  officeAgentDb.upsertConnection({
    id: `conn_oauth_google_${entry.ownerKey.slice(0, 10).replace(/[^a-zA-Z0-9]/g, '')}`,
    ownerKey: entry.ownerKey,
    provider: 'google_workspace',
    label: 'Google Workspace (Docs · Sheets · Drive · Gmail)',
    authType: 'oauth2',
    encryptedCreds: enc.encryptedCreds,
    iv: enc.iv,
    authTag: enc.authTag,
    scopes: json.scope || '',
    expiresAt: json.expires_in ? Date.now() + Number(json.expires_in) * 1000 : null,
    meta: { tokenPreview: maskSecret(json.access_token), oauthConnected: true },
    status: 'connected'
  });

  return { ok: true, provider: 'google_workspace', name: 'Google Workspace' };
}

export async function executeGoogleWorkspaceApi({ ownerKey, action, params = {}, decryptVaultSecret }) {
  const conn = officeAgentDb.findConnectionByProviderRaw(ownerKey, 'google_workspace');
  if (!conn) {
    return {
      ok: false,
      needsConnection: true,
      tip: 'Google Workspace API token belum terhubung. Anda bisa langsung pakai tool `computer_open_app` (app="google_docs"|"google_sheets"|"gmail") untuk mengoperasikan Google Workspace REAL di Cloud Computer Browser!'
    };
  }
  const creds = decryptVaultSecret(conn.encryptedCreds, conn.iv, conn.authTag);
  const token = creds?.accessToken || '';
  if (!token) return { ok: false, error: 'Google access token empty' };

  const headers = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };

  if (action === 'google.create_doc') {
    const title = String(params.title || 'Untitled Office Document');
    const bodyText = String(params.content || '');
    const createResp = await fetch('https://docs.googleapis.com/v1/documents', {
      method: 'POST',
      headers,
      body: JSON.stringify({ title })
    });
    const doc = await createResp.json().catch(() => ({}));
    if (!createResp.ok || !doc.documentId) {
      return { ok: false, error: doc?.error?.message || JSON.stringify(doc) };
    }
    if (bodyText) {
      await fetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(doc.documentId)}:batchUpdate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          requests: [{ insertText: { location: { index: 1 }, text: bodyText } }]
        })
      }).catch(() => {});
    }
    return {
      ok: true,
      documentId: doc.documentId,
      title,
      url: `https://docs.google.com/document/d/${doc.documentId}/edit`
    };
  }

  if (action === 'google.create_sheet') {
    const title = String(params.title || 'Office Sheet');
    const rows = Array.isArray(params.rows) ? params.rows : [];
    const resp = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers,
      body: JSON.stringify({ properties: { title } })
    });
    const sheet = await resp.json().catch(() => ({}));
    if (!resp.ok || !sheet.spreadsheetId) {
      return { ok: false, error: sheet?.error?.message || JSON.stringify(sheet) };
    }
    if (rows.length > 0) {
      await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheet.spreadsheetId)}/values/A1:append?valueInputOption=USER_ENTERED`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ values: rows })
      }).catch(() => {});
    }
    return {
      ok: true,
      spreadsheetId: sheet.spreadsheetId,
      title,
      url: sheet.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${sheet.spreadsheetId}/edit`
    };
  }

  if (action === 'google.list_drive_files') {
    const resp = await fetch('https://www.googleapis.com/drive/v3/files?pageSize=15&fields=files(id,name,mimeType,webViewLink,modifiedTime)', { headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) return { ok: false, error: data?.error?.message || JSON.stringify(data) };
    return { ok: true, files: data.files || [] };
  }

  if (action === 'google.list_gmail') {
    const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=8', { headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) return { ok: false, error: data?.error?.message || JSON.stringify(data) };
    return { ok: true, messages: data.messages || [] };
  }

  return { ok: false, error: `Unknown Google action: ${action}` };
}

// ============================================================================
// 3. PERSISTENT GROK-BOT CLOUD CHROMIUM VM (COOKIES & LOGINS PERSIST ON DISK!)
// ============================================================================

export const CLOUD_APP_SHORTCUTS = {
  canva: 'https://www.canva.com/',
  google_docs: 'https://docs.google.com/document/u/0/',
  google_sheets: 'https://docs.google.com/spreadsheets/u/0/',
  gmail: 'https://mail.google.com/',
  google_drive: 'https://drive.google.com/',
  google_calendar: 'https://calendar.google.com/',
  instagram: 'https://www.instagram.com/',
  notion: 'https://www.notion.so/'
};

const persistentBrowsers = new Map(); // ownerKey -> { browser, page, url, title, mediaId, screenshotUrl, updatedAt, status, busy }

function findChromiumExe() {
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

// Auto-sleep idle persistent Chromium processes after 20 minutes (cookies remain safely on disk!)
setInterval(async () => {
  const cutoff = Date.now() - 20 * 60 * 1000;
  for (const [key, sess] of persistentBrowsers.entries()) {
    if (sess.updatedAt < cutoff && !sess.busy) {
      persistentBrowsers.delete(key);
      try { await sess.browser.close(); } catch {}
    }
  }
}, 3 * 60 * 1000).unref?.();

function isBrowserAlive(browser) {
  if (!browser) return false;
  if (typeof browser.connected === 'boolean') return browser.connected;
  if (typeof browser.isConnected === 'function') return browser.isConnected();
  return true;
}

async function ensurePersistentSession(ownerKey) {
  const safeOwner = String(ownerKey || 'guest_office').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const existing = persistentBrowsers.get(safeOwner);
  if (existing && isBrowserAlive(existing.browser)) {
    try {
      if (existing.page && !existing.page.isClosed()) {
        existing.updatedAt = Date.now();
        return existing;
      }
      existing.page = await existing.browser.newPage();
      await existing.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
      existing.updatedAt = Date.now();
      return existing;
    } catch {}
  }

  const exe = findChromiumExe();
  if (!exe) throw new Error('Chromium/Edge executable not found on Cloud Computer.');

  const profileDir = path.join(OFFICE_PROFILES_DIR, safeOwner);
  if (!fs.existsSync(profileDir)) fs.mkdirSync(profileDir, { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: exe,
    headless: true,
    userDataDir: profileDir,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-blink-features=AutomationControlled',
      '--window-size=1280,800'
    ]
  });

  const pages = await browser.pages();
  const page = pages[0] || await browser.newPage();
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

  const sess = {
    ownerKey: safeOwner,
    browser,
    page,
    url: 'about:blank',
    title: 'Persistent Cloud Computer Ready',
    mediaId: null,
    screenshotUrl: null,
    updatedAt: Date.now(),
    status: 'online',
    persistentProfile: true,
    busy: false
  };
  persistentBrowsers.set(safeOwner, sess);
  return sess;
}

async function capturePersistentSnapshot(sess) {
  const finalUrl = sess.page.url();
  const title = (await sess.page.title().catch(() => '')) || finalUrl;
  const mediaId = `vm_${Date.now()}_${sess.ownerKey.slice(0, 12)}.jpg`;
  const outPath = path.join(OFFICE_MEDIA_DIR, mediaId);
  await sess.page.screenshot({ path: outPath, type: 'jpeg', quality: 82 });

  sess.url = finalUrl;
  sess.title = title;
  sess.mediaId = mediaId;
  sess.screenshotUrl = `/api/office-agent/media/${encodeURIComponent(mediaId)}`;
  sess.updatedAt = Date.now();
  sess.status = 'online';

  return {
    ok: true,
    url: sess.url,
    title: sess.title,
    mediaId: sess.mediaId,
    screenshotUrl: sess.screenshotUrl,
    updatedAt: sess.updatedAt,
    status: 'online',
    persistentProfile: true
  };
}

export function getPersistentBrowserState(ownerKey) {
  const safeOwner = String(ownerKey || 'guest_office').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const sess = persistentBrowsers.get(safeOwner);
  if (!sess) {
    return {
      url: 'about:blank',
      title: 'Persistent Cloud Computer Ready',
      mediaId: null,
      screenshotUrl: null,
      updatedAt: null,
      status: 'idle',
      persistentProfile: true
    };
  }
  return {
    url: sess.url,
    title: sess.title,
    mediaId: sess.mediaId,
    screenshotUrl: sess.screenshotUrl,
    updatedAt: sess.updatedAt,
    status: isBrowserAlive(sess.browser) ? 'online' : 'idle',
    persistentProfile: true
  };
}

export async function persistentBrowserNavigate({ ownerKey, url = '', app = '', triggeredBy = 'User' }) {
  let targetUrl = String(url || '').trim();
  if (!targetUrl && app && CLOUD_APP_SHORTCUTS[String(app).toLowerCase()]) {
    targetUrl = CLOUD_APP_SHORTCUTS[String(app).toLowerCase()];
  }
  if (!targetUrl) throw new Error('URL or app shortcut is required');
  if (!/^https?:\/\//i.test(targetUrl)) targetUrl = `https://${targetUrl}`;

  const safe = await verifySafeExternalUrlWithDns(targetUrl);
  if (!safe.ok) throw new Error(`Blocked by SSRF shield: ${safe.reason}`);

  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    await sess.page.goto(safe.safeUrl, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1100));
    const snap = await capturePersistentSnapshot(sess);
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      sourceType: 'chat',
      provider: 'cloud_browser',
      actionName: 'browser.navigate',
      status: 'ok',
      summary: `${triggeredBy} opened ${snap.url} in Persistent Cloud Computer`
    });
    return snap;
  } finally {
    sess.busy = false;
  }
}

export async function persistentBrowserReadDom({ ownerKey }) {
  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    const domInfo = await sess.page.evaluate(() => {
      const visibleText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1800);
      const interactive = [];
      const els = document.querySelectorAll('a, button, input, textarea, [role="button"], [contenteditable="true"], select');
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 6 || rect.height < 6 || rect.bottom < 0 || rect.top > 820) continue;
        const label = (
          el.getAttribute('aria-label') ||
          el.getAttribute('placeholder') ||
          el.innerText ||
          el.value ||
          el.getAttribute('title') ||
          ''
        ).replace(/\s+/g, ' ').trim().slice(0, 70);
        if (!label && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') continue;
        interactive.push({
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute('type') || el.getAttribute('role') || '',
          label: label || el.tagName.toLowerCase(),
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(rect.top + rect.height / 2)
        });
        if (interactive.length >= 35) break;
      }
      return { visibleText, interactive };
    });
    const snap = await capturePersistentSnapshot(sess);
    return { ...snap, ...domInfo };
  } finally {
    sess.busy = false;
  }
}

export async function persistentBrowserInteract({ ownerKey, url = '', action = 'click', x = 640, y = 400, text = '', key = '', deltaY = 480, pressEnter = false }) {
  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    if (url && sess.page.url() === 'about:blank') {
      const safe = await verifySafeExternalUrlWithDns(url);
      if (safe.ok) {
        await sess.page.goto(safe.safeUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
        await new Promise((r) => setTimeout(r, 700));
      }
    }

    let stepDetail = '';
    if (action === 'click') {
      const cx = Math.min(1275, Math.max(5, Math.round(Number(x) || 640)));
      const cy = Math.min(795, Math.max(5, Math.round(Number(y) || 400)));
      await sess.page.mouse.click(cx, cy);
      await new Promise((r) => setTimeout(r, 950));
      stepDetail = `Click (${cx}, ${cy}) on ${sess.page.url()}`;
    } else if (action === 'type') {
      if (x !== undefined && y !== undefined && x !== null && y !== null) {
        const cx = Math.min(1275, Math.max(5, Math.round(Number(x))));
        const cy = Math.min(795, Math.max(5, Math.round(Number(y))));
        await sess.page.mouse.click(cx, cy);
        await new Promise((r) => setTimeout(r, 200));
      }
      if (text) {
        await sess.page.keyboard.type(String(text).slice(0, 600), { delay: 18 });
      }
      if (pressEnter) {
        await sess.page.keyboard.press('Enter');
      }
      await new Promise((r) => setTimeout(r, 850));
      stepDetail = `Type "${String(text).slice(0, 40)}"`;
    } else if (action === 'key') {
      const k = String(key || 'Enter').trim();
      await sess.page.keyboard.press(k);
      await new Promise((r) => setTimeout(r, 600));
      stepDetail = `Press key ${k}`;
    } else if (action === 'scroll') {
      const dy = Math.min(2000, Math.max(-2000, Math.round(Number(deltaY) || 480)));
      await sess.page.evaluate((d) => window.scrollBy(0, d), dy);
      await new Promise((r) => setTimeout(r, 450));
      stepDetail = `Scroll ${dy}px`;
    } else if (action === 'back') {
      await sess.page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 700));
      stepDetail = 'Navigate Back';
    } else if (action === 'reload') {
      await sess.page.reload({ waitUntil: 'domcontentloaded', timeout: 12000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 800));
      stepDetail = 'Reload page';
    }

    const snap = await capturePersistentSnapshot(sess);
    return {
      ...snap,
      stepRecorded: { action: `browser.${action}`, detail: stepDetail }
    };
  } finally {
    sess.busy = false;
  }
}

export default {
  OFFICIAL_OAUTH_MCP_APPS,
  CLOUD_APP_SHORTCUTS,
  startUniversalMcpOAuth,
  completeUniversalMcpOAuthCallback,
  startGoogleWorkspaceOAuth,
  completeGoogleWorkspaceOAuth,
  executeGoogleWorkspaceApi,
  getPersistentBrowserState,
  persistentBrowserNavigate,
  persistentBrowserReadDom,
  persistentBrowserInteract
};
