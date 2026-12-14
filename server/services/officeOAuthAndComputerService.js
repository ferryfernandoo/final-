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
import { VERIFIED_OAUTH_MCP_REGISTRY } from './officeRealConnectorsService.js';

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
  ...VERIFIED_OAUTH_MCP_REGISTRY
};

const pendingOAuthStates = new Map(); // state -> { ownerKey, provider, name, mcpUrl, transport, issuer, tokenEndpoint, clientId, redirectUri, codeVerifier, createdAt }
const completedOAuthResults = new Map(); // state -> { status: 'pending'|'completed'|'error', provider, name, toolsDiscovered, error, updatedAt }

export function getOAuthStateStatus(state) {
  if (!state) return { status: 'unknown' };
  if (completedOAuthResults.has(state)) return completedOAuthResults.get(state);
  if (pendingOAuthStates.has(state)) return { status: 'pending' };
  return { status: 'unknown' };
}

// Purge stale OAuth states older than 15 minutes
setInterval(() => {
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const [k, v] of pendingOAuthStates.entries()) {
    if (v.createdAt < cutoff) pendingOAuthStates.delete(k);
  }
  for (const [k, v] of completedOAuthResults.entries()) {
    if ((v.updatedAt || 0) < cutoff) completedOAuthResults.delete(k);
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
  } catch { }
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
  } catch { }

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
    transport: preset?.transport || (/\/sse(\?|$)/i.test(safe.safeUrl) ? 'sse' : 'streamable_http'),
    issuer: meta.issuer,
    tokenEndpoint: meta.tokenEndpoint,
    clientId: dcr.client_id,
    clientSecret: dcr.client_secret || '',
    redirectUri,
    codeVerifier,
    createdAt: Date.now()
  });
  completedOAuthResults.set(state, { status: 'pending', provider: String(provider || 'custom_mcp').toLowerCase(), name: displayName, updatedAt: Date.now() });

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
    transport: entry.transport || (/\/sse(\?|$)/i.test(entry.mcpUrl) ? 'sse' : 'streamable_http'),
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

  completedOAuthResults.set(state, {
    status: 'completed',
    ok: true,
    provider: entry.provider,
    name: entry.name,
    toolsDiscovered,
    syncWarning,
    updatedAt: Date.now()
  });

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
      }).catch(() => { });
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
      }).catch(() => { });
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
  home: 'desktop://home',
  google: 'https://www.google.com/',
  canva: 'https://www.canva.com/',
  figma: 'https://www.figma.com/',
  google_docs: 'https://docs.google.com/document/u/0/',
  google_sheets: 'https://docs.google.com/spreadsheets/u/0/',
  gmail: 'https://mail.google.com/',
  google_drive: 'https://drive.google.com/',
  google_calendar: 'https://calendar.google.com/',
  instagram: 'https://www.instagram.com/',
  tiktok: 'https://www.tiktok.com/',
  youtube: 'https://www.youtube.com/',
  x: 'https://x.com/',
  twitter: 'https://x.com/',
  linkedin: 'https://www.linkedin.com/',
  notion: 'https://www.notion.so/',
  pinterest: 'https://www.pinterest.com/',
  behance: 'https://www.behance.net/',
  dribbble: 'https://dribbble.com/',
  github: 'https://github.com/',
  shopee: 'https://shopee.co.id/',
  tokopedia: 'https://www.tokopedia.com/',
  wikipedia: 'https://id.wikipedia.org/'
};

const persistentBrowsers = new Map(); // ownerKey -> session state + live CDP screencast subscribers
const inFlightLaunches = new Map(); // ownerKey -> launch Promise lock
const activitySubscribers = new Map(); // ownerKey -> Set<res> (receives live agent_activity even when VM pane is closed!)

export function broadcastOfficeActivity(ownerKey, eventPayload = {}) {
  const safeOwner = String(ownerKey || 'guest_office').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const fullEvent = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ts: Date.now(),
    ...eventPayload
  };
  const sess = persistentBrowsers.get(safeOwner);
  if (sess?.subscribers && sess.subscribers.size > 0) {
    broadcastToSubscribers(sess, 'agent_activity', fullEvent);
  }
  const extraSubs = activitySubscribers.get(safeOwner);
  if (extraSubs && extraSubs.size > 0) {
    for (const sub of Array.from(extraSubs)) {
      const ok = writeSseEvent(sub, 'agent_activity', fullEvent);
      if (!ok) extraSubs.delete(sub);
    }
  }
  return fullEvent;
}

export function subscribeOfficeActivityStream(ownerKey, req, res) {
  const safeOwner = String(ownerKey || 'guest_office').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  writeSseEvent(res, 'connected', { ownerKey: safeOwner, ts: Date.now() });

  if (!activitySubscribers.has(safeOwner)) {
    activitySubscribers.set(safeOwner, new Set());
  }
  const set = activitySubscribers.get(safeOwner);
  set.add(res);

  const keepAlive = setInterval(() => {
    try { if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n'); } catch { }
  }, 15000);

  const cleanup = () => {
    clearInterval(keepAlive);
    set.delete(res);
    if (set.size === 0) activitySubscribers.delete(safeOwner);
  };
  req.on('close', cleanup);
  req.on('aborted', cleanup);
}

function getDesktopHomeUrl() {
  const port = process.env.PORT || 3001;
  return `http://127.0.0.1:${port}/api/office-agent/desktop-home`;
}

function formatDisplayUrl(rawUrl) {
  if (!rawUrl || rawUrl === 'about:blank') return 'desktop://home';
  if (rawUrl.includes('/api/office-agent/desktop-home')) return 'desktop://home';
  return rawUrl;
}

export function renderCloudDesktopHomeHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=1280, initial-scale=1" />
<title>DeeperNova Cloud OS Desktop</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px;
    height: 800px;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    background:
      radial-gradient(900px 560px at 14% 12%, rgba(56, 189, 248, 0.26), transparent 62%),
      radial-gradient(840px 540px at 88% 18%, rgba(129, 140, 248, 0.24), transparent 60%),
      radial-gradient(760px 520px at 52% 96%, rgba(52, 211, 153, 0.18), transparent 62%),
      linear-gradient(155deg, #f3f7ff 0%, #eef4ff 48%, #f8fafc 100%);
    color: #0f172a;
    display: flex;
    flex-direction: column;
    user-select: none;
  }
  .topbar {
    height: 44px;
    padding: 0 24px;
    background: rgba(255, 255, 255, 0.8);
    backdrop-filter: blur(18px);
    border-bottom: 1px solid rgba(15, 23, 42, 0.08);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
    font-weight: 600;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: #10b981;
    box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.18);
  }
  .chip {
    font-size: 11.5px;
    padding: 3px 10px;
    border-radius: 999px;
    background: rgba(8, 144, 255, 0.12);
    color: #0284c7;
    font-weight: 700;
  }
  .status-right {
    display: flex;
    align-items: center;
    gap: 16px;
    color: #334155;
    font-variant-numeric: tabular-nums;
  }
  .main {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 28px 64px 40px;
    gap: 30px;
  }
  .hero {
    text-align: center;
  }
  .hero h1 {
    font-size: 40px;
    font-weight: 800;
    letter-spacing: -0.03em;
    background: linear-gradient(135deg, #0f172a 0%, #1d4ed8 58%, #0284c7 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    margin-bottom: 8px;
  }
  .hero p {
    font-size: 15px;
    color: #475569;
    font-weight: 500;
  }
  .search-form {
    width: 680px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px 8px 20px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.94);
    border: 1.5px solid rgba(15, 23, 42, 0.1);
    box-shadow: 0 14px 36px rgba(15, 23, 42, 0.08);
  }
  .search-form input {
    flex: 1;
    border: none;
    outline: none;
    background: transparent;
    font-size: 16px;
    color: #0f172a;
  }
  .search-form button {
    border: none;
    border-radius: 999px;
    padding: 11px 24px;
    background: linear-gradient(135deg, #0890ff, #2563eb);
    color: #ffffff;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    box-shadow: 0 6px 18px rgba(37, 99, 235, 0.28);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(5, 168px);
    gap: 18px;
  }
  .app-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 18px 14px;
    border-radius: 22px;
    background: rgba(255, 255, 255, 0.88);
    border: 1px solid rgba(15, 23, 42, 0.08);
    box-shadow: 0 10px 26px rgba(15, 23, 42, 0.05);
    text-decoration: none;
    color: #0f172a;
    transition: transform 0.14s ease, box-shadow 0.14s ease, border-color 0.14s ease;
  }
  .app-tile:hover {
    transform: translateY(-4px);
    border-color: rgba(8, 144, 255, 0.45);
    box-shadow: 0 18px 34px rgba(8, 144, 255, 0.14);
  }
  .app-icon {
    width: 60px;
    height: 60px;
    border-radius: 17px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #ffffff;
    font-size: 22px;
    font-weight: 800;
    letter-spacing: -0.02em;
    box-shadow: 0 10px 20px rgba(15, 23, 42, 0.16);
  }
  .app-name {
    font-size: 14px;
    font-weight: 700;
  }
  .app-sub {
    font-size: 11.5px;
    color: #64748b;
  }
  .dock {
    height: 46px;
    margin: 0 auto 18px;
    padding: 0 22px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.86);
    border: 1px solid rgba(15, 23, 42, 0.09);
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.06);
    display: flex;
    align-items: center;
    gap: 14px;
    font-size: 12.5px;
    color: #334155;
    font-weight: 600;
  }
  .dock b { color: #0284c7; }
</style>
</head>
<body>
  <div class="topbar">
    <div class="brand">
      <span class="dot"></span>
      <span>DeeperNova Cloud Computer</span>
      <span class="chip">LIVE CHROMIUM · PERSISTENT LOGIN</span>
    </div>
    <div class="status-right">
      <span>1280 × 800 HD</span>
      <span id="clock">--:--</span>
    </div>
  </div>

  <div class="main">
    <div class="hero">
      <h1>Your Real Cloud Desktop</h1>
      <p>Click any app below, search the web, or let Office Agent operate Canva &amp; Google Workspace live</p>
    </div>

    <form class="search-form" id="searchForm">
      <input id="q" type="text" placeholder="Search Google or type any website URL (e.g. canva.com, docs.google.com)..." autocomplete="off" />
      <button type="submit">Open</button>
    </form>

    <div class="grid">
      <a class="app-tile" href="https://www.canva.com">
        <div class="app-icon" style="background:linear-gradient(135deg,#00c4cc,#7d2ae8);">Cv</div>
        <div class="app-name">Canva</div>
        <div class="app-sub">Live Design Studio</div>
      </a>
      <a class="app-tile" href="https://docs.google.com/document/u/0/">
        <div class="app-icon" style="background:linear-gradient(135deg,#4285f4,#1a73e8);">Doc</div>
        <div class="app-name">Google Docs</div>
        <div class="app-sub">Real Documents</div>
      </a>
      <a class="app-tile" href="https://docs.google.com/spreadsheets/u/0/">
        <div class="app-icon" style="background:linear-gradient(135deg,#34a853,#0f9d58);">Xls</div>
        <div class="app-name">Google Sheets</div>
        <div class="app-sub">Spreadsheets</div>
      </a>
      <a class="app-tile" href="https://mail.google.com">
        <div class="app-icon" style="background:linear-gradient(135deg,#ea4335,#d93025);">M</div>
        <div class="app-name">Gmail</div>
        <div class="app-sub">Live Inbox</div>
      </a>
      <a class="app-tile" href="https://drive.google.com">
        <div class="app-icon" style="background:linear-gradient(135deg,#fbbc04,#34a853);">Drv</div>
        <div class="app-name">Google Drive</div>
        <div class="app-sub">Cloud Storage</div>
      </a>
      <a class="app-tile" href="https://www.instagram.com">
        <div class="app-icon" style="background:linear-gradient(135deg,#f58529,#dd2a7b,#8134af);">IG</div>
        <div class="app-name">Instagram</div>
        <div class="app-sub">Creator Studio</div>
      </a>
      <a class="app-tile" href="https://www.notion.so">
        <div class="app-icon" style="background:linear-gradient(135deg,#1e293b,#0f172a);">N</div>
        <div class="app-name">Notion</div>
        <div class="app-sub">Team Wiki</div>
      </a>
      <a class="app-tile" href="https://www.youtube.com">
        <div class="app-icon" style="background:linear-gradient(135deg,#ff0000,#cc0000);">YT</div>
        <div class="app-name">YouTube</div>
        <div class="app-sub">Media &amp; Research</div>
      </a>
      <a class="app-tile" href="https://github.com">
        <div class="app-icon" style="background:linear-gradient(135deg,#334155,#0f172a);">GH</div>
        <div class="app-name">GitHub</div>
        <div class="app-sub">Code &amp; Issues</div>
      </a>
      <a class="app-tile" href="https://www.google.com">
        <div class="app-icon" style="background:linear-gradient(135deg,#4285f4,#34a853);">G</div>
        <div class="app-name">Google</div>
        <div class="app-sub">Web Browser</div>
      </a>
    </div>
  </div>

  <div class="dock">
    <span>Interactive Live Stream</span>
    <span>•</span>
    <span><b>Click, Scroll &amp; Type</b> directly on this screen</span>
    <span>•</span>
    <button id="testChimeBtn" type="button" style="border:none;background:linear-gradient(135deg,#0ea5e9,#2563eb);color:#fff;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">🔊 Test Suara VM</button>
  </div>

  <script>
    function tick() {
      var el = document.getElementById('clock');
      if (el) el.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
    tick();
    setInterval(tick, 1000);
    var chimeBtn = document.getElementById('testChimeBtn');
    if (chimeBtn) {
      chimeBtn.addEventListener('click', function () {
        try {
          var Ctx = window.AudioContext || window.webkitAudioContext;
          var ctx = new Ctx();
          ctx.resume();
          var notes = [523.25, 659.25, 783.99];
          notes.forEach(function (freq, idx) {
            var osc = ctx.createOscillator();
            var g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = freq;
            var t0 = ctx.currentTime + idx * 0.14;
            g.gain.setValueAtTime(0.001, t0);
            g.gain.exponentialRampToValueAtTime(0.24, t0 + 0.03);
            g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
            osc.connect(g);
            g.connect(ctx.destination);
            osc.start(t0);
            osc.stop(t0 + 0.25);
          });
        } catch (e) {}
      });
    }
    document.getElementById('searchForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var raw = (document.getElementById('q').value || '').trim();
      if (!raw) return;
      if (/^https?:\\/\\//i.test(raw)) {
        window.location.href = raw;
      } else if (/^[a-z0-9-]+(\\.[a-z0-9-]+)+(\\/.*)?$/i.test(raw) && !raw.includes(' ')) {
        window.location.href = 'https://' + raw;
      } else {
        window.location.href = 'https://www.google.com/search?q=' + encodeURIComponent(raw);
      }
    });
  </script>
</body>
</html>`;
}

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

// Auto-clean Chromium cache bloat while preserving Cookies/Login Data (prevents multi-GB disk bloat!)
function pruneProfileCache(profileDir) {
  if (!profileDir || !fs.existsSync(profileDir)) return;
  const bloatDirs = [
    path.join(profileDir, 'Default', 'Cache'),
    path.join(profileDir, 'Default', 'Code Cache'),
    path.join(profileDir, 'Default', 'GPUCache'),
    path.join(profileDir, 'Default', 'Service Worker', 'CacheStorage'),
    path.join(profileDir, 'GrShaderCache'),
    path.join(profileDir, 'ShaderCache'),
    path.join(profileDir, 'GraphiteDawnCache')
  ];
  for (const dir of bloatDirs) {
    try {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    } catch { }
  }
}

// Auto-sleep idle persistent Chromium processes after 60 seconds (cookies remain safely on disk!)
// Keeps Data Center RAM at 0 MB when Office Agent VM is not actively watched or used.
setInterval(async () => {
  const cutoff = Date.now() - 60 * 1000;
  for (const [key, sess] of persistentBrowsers.entries()) {
    if (sess.updatedAt < cutoff && !sess.busy && (!sess.subscribers || sess.subscribers.size === 0)) {
      persistentBrowsers.delete(key);
      try { await stopScreencast(sess); } catch { }
      try { await sess.browser.close(); } catch { }
      if (sess.profileDir) pruneProfileCache(sess.profileDir);
    }
  }
}, 25 * 1000).unref?.();

function isBrowserAlive(browser) {
  if (!browser) return false;
  if (typeof browser.connected === 'boolean') return browser.connected;
  if (typeof browser.isConnected === 'function') return browser.isConnected();
  return true;
}

async function getSessionTabs(sess) {
  if (!sess || !isBrowserAlive(sess.browser)) return [];
  try {
    const pages = await sess.browser.pages();
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (p.isClosed()) continue;
      const rawUrl = p.url();
      const title = (await p.title().catch(() => '')) || formatDisplayUrl(rawUrl);
      out.push({
        index: i,
        url: formatDisplayUrl(rawUrl),
        title: title.slice(0, 48),
        active: p === sess.page,
        botId: p.__dpnBotId || p.__dpnActiveBotId || '',
        botName: p.__dpnBotName || p.__dpnActiveBotName || '',
        botColor: p.__dpnBotColor || p.__dpnActiveBotColor || '',
        ownerType: (p.__dpnBotId || p.__dpnActiveBotId) ? 'bot' : 'user'
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Broadcasts live AI mouse cursor position & action over SSE so the user visibly watches
 * each AI employee glide the cursor, click, type, and scroll on the Cloud Computer screen!
 */
function emitAiCursor(sess, { botId = '', botName = '', botColor = '#0890ff', x = 640, y = 400, action = 'move', label = '' } = {}) {
  if (!sess) return;
  const payload = {
    kind: 'ai_cursor',
    botId: botId || sess.page?.__dpnBotId || sess.page?.__dpnActiveBotId || '',
    botName: botName || sess.page?.__dpnBotName || sess.page?.__dpnActiveBotName || 'AI Agent',
    botColor: botColor || sess.page?.__dpnBotColor || sess.page?.__dpnActiveBotColor || '#0890ff',
    x: Math.min(1275, Math.max(5, Math.round(Number(x) || 640))),
    y: Math.min(795, Math.max(5, Math.round(Number(y) || 400))),
    action,
    label: String(label || '').slice(0, 72),
    ts: Date.now()
  };
  broadcastToSubscribers(sess, 'ai_cursor', payload);
  broadcastOfficeActivity(sess.ownerKey, payload);
}

async function broadcastTabsUpdate(sess) {
  if (!sess || !isBrowserAlive(sess.browser)) return [];
  try {
    const tabs = await getSessionTabs(sess);
    sess.cachedTabs = tabs;
    const rawUrl = sess.page && !sess.page.isClosed() ? sess.page.url() : sess.url;
    const displayUrl = formatDisplayUrl(rawUrl);
    const title = (sess.page && !sess.page.isClosed() ? await sess.page.title().catch(() => '') : '') || sess.title || displayUrl;
    sess.url = displayUrl;
    sess.title = title;
    broadcastToSubscribers(sess, 'meta', {
      url: displayUrl,
      title,
      tabs,
      ts: Date.now()
    });
    return tabs;
  } catch {
    return sess.cachedTabs || [];
  }
}

/**
 * Ensures an AI employee operates on its OWN dedicated Chromium tab (never clobbering teammates' tabs!).
 */
async function ensureBotTab(sess, { botId = '', botName = '', botColor = '', forceNewTab = false } = {}) {
  if (!sess || !isBrowserAlive(sess.browser)) return sess?.page;
  const pages = (await sess.browser.pages()).filter((p) => !p.isClosed());

  const createFreshTab = async () => {
    // Keep max 3 tabs per workspace so VM RAM stays ultra-low!
    if (pages.length >= 3) {
      const oldestOther = pages.find((p) => p !== sess.page) || pages[0];
      if (oldestOther) await oldestOther.close().catch(() => { });
    }
    const newPage = await sess.browser.newPage();
    await newPage.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    await newPage.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
    attachPageMetadataHooks(sess, newPage);
    if (botId) newPage.__dpnBotId = botId;
    if (botName) newPage.__dpnBotName = botName;
    if (botColor) newPage.__dpnBotColor = botColor;
    sess.page = newPage;
    await newPage.bringToFront().catch(() => { });
    if (sess.subscribers && sess.subscribers.size > 0) {
      await ensureScreencastRunning(sess);
    }
    await broadcastTabsUpdate(sess);
    return newPage;
  };

  if (forceNewTab) {
    return createFreshTab();
  }

  if (botId) {
    // Stay on current page if it is already owned or actively operated by this bot!
    if (sess.page && !sess.page.isClosed() && (sess.page.__dpnBotId === botId || sess.page.__dpnActiveBotId === botId)) {
      if (botName) sess.page.__dpnActiveBotName = botName;
      if (botColor) sess.page.__dpnActiveBotColor = botColor;
      return sess.page;
    }
    const owned = [...pages].reverse().find((p) => p.__dpnBotId === botId);
    if (owned) {
      if (botName) owned.__dpnBotName = botName;
      if (botColor) owned.__dpnBotColor = botColor;
      sess.page = owned;
      await owned.bringToFront().catch(() => { });
      if (sess.subscribers && sess.subscribers.size > 0) {
        await ensureScreencastRunning(sess);
      }
      await broadcastTabsUpdate(sess);
      return owned;
    }

    // Always open a dedicated new tab for this AI employee so User's Desktop Home tab AND every teammate's tab stay separate & clearly labeled!
    return createFreshTab();
  }

  return sess.page;
}

function writeSseEvent(res, eventName, payloadObj) {
  try {
    if (res.writableEnded || res.destroyed) return false;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payloadObj)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function broadcastToSubscribers(sess, eventName, payloadObj) {
  if (!sess?.subscribers || sess.subscribers.size === 0) return;
  for (const sub of Array.from(sess.subscribers)) {
    const ok = writeSseEvent(sub, eventName, payloadObj);
    if (!ok) sess.subscribers.delete(sub);
  }
}

async function stopScreencast(sess) {
  if (!sess) return;
  sess.screencastActive = false;
  if (sess.cdp) {
    try { await sess.cdp.send('Page.stopScreencast'); } catch { }
    try { await sess.cdp.detach(); } catch { }
    sess.cdp = null;
  }
}

async function pushFreshFrameToSubscribers(sess) {
  if (!sess || !sess.page || sess.page.isClosed()) return null;
  try {
    const base64 = await sess.page.screenshot({ type: 'jpeg', quality: 72, encoding: 'base64' });
    const rawUrl = sess.page.url();
    const displayUrl = formatDisplayUrl(rawUrl);
    const title = (await sess.page.title().catch(() => '')) || displayUrl;
    const tabs = await getSessionTabs(sess);
    sess.url = displayUrl;
    sess.title = title;
    sess.lastFrameBase64 = base64;
    sess.updatedAt = Date.now();
    sess.lastBroadcastAt = Date.now();
    const payload = {
      frame: base64,
      url: displayUrl,
      title,
      tabs,
      ts: sess.updatedAt,
      status: 'live'
    };
    broadcastToSubscribers(sess, 'frame', payload);
    return payload;
  } catch {
    return null;
  }
}

async function ensureScreencastRunning(sess) {
  if (!sess || !sess.page || sess.page.isClosed()) return;
  if (sess.screencastActive && sess.cdp && sess.cdpPage === sess.page) return;
  await stopScreencast(sess);

  try {
    const cdp = await sess.page.createCDPSession();
    sess.cdp = cdp;
    sess.cdpPage = sess.page;
    sess.screencastActive = true;

    cdp.on('Page.screencastFrame', async (params) => {
      // Always ACK immediately so Chromium keeps sending frames smoothly
      cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => { });
      if (!params?.data) return;

      sess.lastFrameBase64 = params.data;
      const now = Date.now();
      sess.updatedAt = now;

      if (!sess.subscribers || sess.subscribers.size === 0) return;
      if (now - (sess.lastBroadcastAt || 0) < 140) return; // ~7 FPS cap: crisp & ultra-low CPU/RAM
      sess.lastBroadcastAt = now;

      const rawUrl = sess.page && !sess.page.isClosed() ? sess.page.url() : sess.url;
      const displayUrl = formatDisplayUrl(rawUrl);
      sess.url = displayUrl;
      const tabs = sess.cachedTabs || [];
      broadcastToSubscribers(sess, 'frame', {
        frame: params.data,
        url: displayUrl,
        title: sess.title || displayUrl,
        tabs,
        ts: now,
        status: 'live'
      });
    });

    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 54,
      maxWidth: 1024,
      maxHeight: 640,
      everyNthFrame: 2
    });
  } catch (err) {
    sess.screencastActive = false;
    console.warn('[CloudComputer] CDP startScreencast warning:', err.message);
  }
}

function attachPageMetadataHooks(sess, page) {
  if (!page || page.__dpnHooksAttached) return;
  page.__dpnHooksAttached = true;

  // Install real-time Web Audio + <video>/<audio> PCM16 capture tap for live VM sound streaming!
  installPageAudioTap(sess, page).catch(() => { });
  // Install YouTube Eco Saver (locks playback to 240p/max 360p — prevents HD/1080p/4K RAM & CPU spikes!)
  installYouTubeEcoSaver(page).catch(() => { });

  page.on('framenavigated', async (frame) => {
    if (frame !== page.mainFrame()) return;
    if (sess.page !== page) return;
    try {
      const displayUrl = formatDisplayUrl(page.url());
      const title = (await page.title().catch(() => '')) || displayUrl;
      sess.url = displayUrl;
      sess.title = title;
      sess.cachedTabs = await getSessionTabs(sess);
      broadcastToSubscribers(sess, 'meta', {
        url: displayUrl,
        title,
        tabs: sess.cachedTabs,
        ts: Date.now()
      });
      setTimeout(() => {
        if (sess.subscribers && sess.subscribers.size > 0 && sess.page === page) {
          pushFreshFrameToSubscribers(sess).catch(() => { });
        }
      }, 450);
    } catch { }
  });

  page.on('load', async () => {
    if (sess.page !== page) return;
    try {
      sess.title = (await page.title().catch(() => '')) || formatDisplayUrl(page.url());
      sess.cachedTabs = await getSessionTabs(sess);
      if (sess.subscribers && sess.subscribers.size > 0) {
        await pushFreshFrameToSubscribers(sess);
      }
    } catch { }
  });
}

async function installPageAudioTap(sess, page) {
  if (!page || page.__dpnAudioTapInstalled) return;
  page.__dpnAudioTapInstalled = true;

  try {
    await page.exposeFunction('__dpnPushVmAudio', (b64Pcm16, sampleRate, peak) => {
      try {
        if (!b64Pcm16 || sess.page !== page) return;
        if (!sess.subscribers || sess.subscribers.size === 0) return;
        if (Number(peak) < 0.0015) return; // Silence gate: zero bandwidth when silent
        broadcastToSubscribers(sess, 'audio', {
          pcm: b64Pcm16,
          sampleRate: Number(sampleRate) || 32000,
          peak: Math.min(1, Number(peak) || 0),
          ts: Date.now()
        });
      } catch { }
    });
  } catch { }

  const injectScript = () => {
    if (window.__dpnVmAudioHookActive) return;
    window.__dpnVmAudioHookActive = true;

    let tapCtx = null;
    let tapGain = null;
    let tapProc = null;
    let lastMediaTapAt = 0;
    const PROC_BUF = 4096;   // ~85ms rock-solid studio chunks (4x fewer SSE packets, zero Tunnel stutter!)
    const origConnect = AudioNode.prototype.connect;

    // Studio-clear native sample-rate PCM16 encoder (ZERO resampling aliasing, true L+R stereo mix, soft limiter!)
    function encodeCleanPcm16(inputBuffer, srcSr) {
      const ch0 = inputBuffer.getChannelData(0);
      const ch1 = inputBuffer.numberOfChannels > 1 ? inputBuffer.getChannelData(1) : null;
      const len = ch0.length;
      let peak = 0;
      const pcm16 = new Int16Array(len);
      for (let i = 0; i < len; i++) {
        let s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        const a = Math.abs(s);
        if (a > peak) peak = a;
        // Transparent soft limiter so loud music/voices never clip harshly
        if (a > 0.92) {
          s = Math.tanh(s);
        }
        pcm16[i] = s < 0 ? Math.max(-32768, Math.round(s * 32768)) : Math.min(32767, Math.round(s * 32767));
      }
      if (peak < 0.0012) return null;

      const bytes = new Uint8Array(pcm16.buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return { b64: btoa(bin), sr: Math.round(srcSr || 48000), peak };
    }

    function ensureTapGraph() {
      if (tapCtx && tapGain) {
        if (tapCtx.state === 'suspended') tapCtx.resume().catch(() => { });
        return { ctx: tapCtx, gain: tapGain };
      }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      tapCtx = new Ctx({ latencyHint: 'playback' });
      tapCtx.__dpnIsTapContext = true; // CRITICAL: never mirror our own tap context (prevents double-audio echo!)
      tapGain = tapCtx.createGain();
      tapGain.gain.value = 1.0;
      tapProc = tapCtx.createScriptProcessor(PROC_BUF, 2, 1);

      tapProc.onaudioprocess = (ev) => {
        if (typeof window.__dpnPushVmAudio !== 'function') return;
        const encoded = encodeCleanPcm16(ev.inputBuffer, tapCtx.sampleRate || 48000);
        if (!encoded) return;
        lastMediaTapAt = Date.now();
        try {
          window.__dpnPushVmAudio(encoded.b64, encoded.sr, Number(encoded.peak.toFixed(4)));
        } catch { }
      };

      const silentSink = tapCtx.createGain();
      silentSink.gain.value = 0;
      origConnect.call(tapGain, tapProc);
      origConnect.call(tapProc, silentSink);
      origConnect.call(silentSink, tapCtx.destination);
      if (tapCtx.state === 'suspended') tapCtx.resume().catch(() => { });
      return { ctx: tapCtx, gain: tapGain };
    }

    // 1. Intercept Web Audio API nodes connecting to AudioDestinationNode (for pure WebAudio apps/games)
    AudioNode.prototype.connect = function (dest, ...rest) {
      const res = origConnect.call(this, dest, ...rest);
      try {
        if (
          dest &&
          dest.context &&
          !dest.context.__dpnIsTapContext &&
          dest === dest.context.destination &&
          this !== tapProc &&
          this !== tapGain &&
          !this.__dpnTapped
        ) {
          this.__dpnTapped = true;
          const ctx = dest.context;
          if (!ctx.__dpnMirrorProc) {
            const mProc = ctx.createScriptProcessor(PROC_BUF, 2, 1);
            const mZero = ctx.createGain();
            mZero.gain.value = 0;
            mProc.onaudioprocess = (ev) => {
              if (typeof window.__dpnPushVmAudio !== 'function') return;
              // Yield to primary <video>/<audio> tap so BOTH never emit simultaneously (zero echo/doubling!)
              if (Date.now() - lastMediaTapAt < 450) return;
              const encoded = encodeCleanPcm16(ev.inputBuffer, ctx.sampleRate || 48000);
              if (!encoded) return;
              try { window.__dpnPushVmAudio(encoded.b64, encoded.sr, Number(encoded.peak.toFixed(4))); } catch { }
            };
            origConnect.call(mProc, mZero);
            origConnect.call(mZero, ctx.destination);
            ctx.__dpnMirrorProc = mProc;
          }
          origConnect.call(this, ctx.__dpnMirrorProc);
        }
      } catch { }
      return res;
    };

    // 2. Hook all <video> and <audio> elements (YouTube, Instagram Reels, TikTok, HTML5 players)
    //    Route ONLY into tapGain -> silentSink (NEVER also to destination) so there is ZERO double echo!
    function hookMediaElement(el) {
      if (!el || el.__dpnAudioHooked) return;
      el.__dpnAudioHooked = true;
      const attach = () => {
        try {
          const g = ensureTapGraph();
          if (!g) return;
          // Prefer createMediaElementSource so we own the sole clean audio output path (silences host speaker echo!)
          try {
            const mes = g.ctx.createMediaElementSource(el);
            origConnect.call(mes, g.gain);
            return;
          } catch { }
          if (typeof el.captureStream === 'function') {
            const ms = el.captureStream();
            if (ms && ms.getAudioTracks().length > 0) {
              const src = g.ctx.createMediaStreamSource(ms);
              origConnect.call(src, g.gain);
              el.muted = false;
              el.volume = 1;
            }
          }
        } catch { }
      };
      el.addEventListener('play', attach, { once: true });
      if (!el.paused) attach();
    }

    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      hookMediaElement(this);
      return origPlay.apply(this, args);
    };

    const scanMedia = () => {
      try {
        document.querySelectorAll('video, audio').forEach(hookMediaElement);
      } catch { }
    };
    scanMedia();
    setInterval(scanMedia, 2000);
  };

  try {
    await page.evaluateOnNewDocument(injectScript);
    await page.evaluate(injectScript).catch(() => { });
  } catch { }
}

// ============================================================================
// YOUTUBE ULTRA-ECO SAVER: LOCK PLAYBACK TO 240p (MAX 360p), NEVER HD/1080p!
// Saves massive RAM, CPU decode, and Cloudflare Tunnel bandwidth on the VM.
// ============================================================================
async function installYouTubeEcoSaver(page) {
  if (!page || page.__dpnYtEcoInstalled) return;
  page.__dpnYtEcoInstalled = true;

  const ytEcoScript = () => {
    if (window.__dpnYtEcoActive) return;
    window.__dpnYtEcoActive = true;

    const host = String(location.hostname || '').toLowerCase();
    if (!host.includes('youtube.com') && !host.includes('youtu.be')) return;

    // 1. Pre-seed YouTube's localStorage quality preference to 240p & low bandwidth estimate
    try {
      const now = Date.now();
      const exp = now + 30 * 24 * 60 * 60 * 1000;
      localStorage.setItem('yt-player-quality', JSON.stringify({
        data: JSON.stringify({ quality: 240, previousQuality: 240 }),
        expiration: exp,
        creation: now
      }));
      localStorage.setItem('yt-player-bandwidth', JSON.stringify({
        data: JSON.stringify({ bandwidth: 250000, bps: 250000 }),
        expiration: exp,
        creation: now
      }));
      sessionStorage.setItem('yt-player-quality', JSON.stringify({
        data: JSON.stringify({ quality: 240, previousQuality: 240 }),
        expiration: exp,
        creation: now
      }));
    } catch { }

    // 2. Disable heavy GPU/RAM visual bloat on YouTube (ambient blur glow & hover inline previews)
    try {
      const style = document.createElement('style');
      style.id = 'dpn-yt-eco-css';
      style.textContent = `
        #cinematics, #cinematics-container, .ytp-ambient-mode-canvas { display: none !important; }
        ytd-video-preview, #video-preview { display: none !important; }
      `;
      (document.head || document.documentElement).appendChild(style);
    } catch { }

    // 3. Enforce 240p ('small') / max 360p ('medium') ONCE per video ID (NEVER reset MSE buffer every 2.5s!)
    const ALLOWED_ECO = new Set(['tiny', 'small', 'medium']);
    let lastEnforcedVid = '';
    const enforceEcoQuality = () => {
      try {
        // Auto-dismiss YouTube's "Video paused. Continue watching?" popup if it appears
        const confirmBtn = document.querySelector('yt-confirm-dialog-renderer #confirm-button button, tp-yt-paper-dialog #confirm-button');
        if (confirmBtn && confirmBtn.offsetParent !== null) {
          confirmBtn.click();
        }

        const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
        if (!player) return;

        // Auto-recover if YouTube player hits "Something went wrong" / "Terjadi kesalahan"
        const errEl = document.querySelector('.ytp-error-content-wrap, yt-playability-error-supported-renderers');
        const errTxt = (errEl?.innerText || '').toLowerCase();
        if (errEl && (errTxt.includes('something went wrong') || errTxt.includes('terjadi kesalahan') || errTxt.includes('sign in to confirm'))) {
          const mVid = location.search.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
          if (mVid && !location.pathname.startsWith('/embed/')) {
            location.replace('https://www.youtube.com/embed/' + mVid[1] + '?autoplay=1&rel=0');
            return;
          }
        }

        const vid = (typeof player.getVideoData === 'function' ? player.getVideoData()?.video_id : '') || location.href;
        const cur = typeof player.getPlaybackQuality === 'function' ? String(player.getPlaybackQuality() || '') : '';

        // Only apply range lock once per video OR if YouTube tries to jump above 360p (HD)
        if (vid !== lastEnforcedVid) {
          lastEnforcedVid = vid;
          if (typeof player.setPlaybackQualityRange === 'function') {
            player.setPlaybackQualityRange('small', 'medium');
          }
          if (cur && !ALLOWED_ECO.has(cur) && typeof player.setPlaybackQuality === 'function') {
            player.setPlaybackQuality('small');
          }
        } else if (cur && !ALLOWED_ECO.has(cur) && typeof player.setPlaybackQuality === 'function') {
          player.setPlaybackQuality('small');
        }
      } catch { }
    };

    enforceEcoQuality();
    setInterval(enforceEcoQuality, 4000);
  };

  try {
    await page.evaluateOnNewDocument(ytEcoScript);
    await page.evaluate(ytEcoScript).catch(() => { });
  } catch { }
}

const SERVER_BROWSER_VM_ENABLED = process.env.ENABLE_SERVER_BROWSER_VM !== '0';
const clientOffloadSessions = new Map();

async function clientOffloadFetchPage(ownerKey, rawUrl = '', app = '') {
  let targetUrl = String(rawUrl || '').trim();
  const appLower = String(app || '').toLowerCase();
  if (!targetUrl && appLower && CLOUD_APP_SHORTCUTS[appLower]) {
    targetUrl = CLOUD_APP_SHORTCUTS[appLower];
  }
  if (!targetUrl || targetUrl === 'desktop://home' || targetUrl === 'home') {
    const homeSnap = {
      ok: true,
      mode: 'client_native',
      url: 'desktop://home',
      title: 'Agents Browser (Client-Side • 0 MB Server RAM)',
      visibleText: 'Client-side browser ready on user device.',
      clientMedia: null
    };
    clientOffloadSessions.set(ownerKey, homeSnap);
    return homeSnap;
  }
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(targetUrl) && !targetUrl.includes(' '))
      ? `https://${targetUrl}`
      : `https://www.google.com/search?q=${encodeURIComponent(targetUrl)}`;
  }

  const ytMatch = targetUrl.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/i);
  let title = targetUrl;
  let visibleText = '';
  const interactive = [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8'
      },
      signal: controller.signal
    });
    clearTimeout(timer);
    if (resp.ok) {
      const html = await resp.text();
      const tMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (tMatch && tMatch[1]) {
        title = tMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140);
      }
      // Extract up to 12 real navigable links from the HTML so AI can multi-hop browse like Manus (0 MB Chrome!)
      const seenHref = new Set([targetUrl]);
      const linkMatches = [...html.matchAll(/<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{1,160}?)<\/a>/gi)];
      for (const lm of linkMatches) {
        if (interactive.length >= 12) break;
        const rawHref = String(lm[1] || '').trim();
        const rawLabel = String(lm[2] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (!rawHref || rawLabel.length < 4 || /^(javascript:|mailto:|tel:)/i.test(rawHref)) continue;
        try {
          const absUrl = new URL(rawHref, targetUrl).href;
          if (!/^https?:\/\//i.test(absUrl) || seenHref.has(absUrl)) continue;
          seenHref.add(absUrl);
          const idx = interactive.length;
          interactive.push({
            ref: idx + 1,
            tag: 'a',
            type: 'link',
            zone: 'main',
            label: rawLabel.slice(0, 90),
            href: absUrl,
            x: 340 + (idx % 2) * 260,
            y: 190 + Math.floor(idx / 2) * 78
          });
        } catch { }
      }
      visibleText = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 2200);
    }
  } catch { }

  const clientMedia = ytMatch
    ? {
      type: 'youtube',
      videoId: ytMatch[1],
      title,
      url: targetUrl,
      embedUrl: `https://www.youtube.com/embed/${ytMatch[1]}?autoplay=1&rel=0&playsinline=1`,
      offloadedToClient: true
    }
    : {
      type: 'web',
      title,
      url: targetUrl,
      visibleText: visibleText.slice(0, 1200),
      offloadedToClient: true
    };

  const snap = {
    ok: true,
    mode: 'client_native',
    pageChanged: true,
    url: targetUrl,
    title,
    visibleText: visibleText || `Halaman ${title} (${targetUrl}) dibuka langsung di browser perangkat user (0 MB RAM server).`,
    interactive,
    tabs: [{ index: 0, active: true, url: targetUrl, title }],
    clientMedia
  };
  clientOffloadSessions.set(ownerKey, snap);
  return snap;
}

async function clientOffloadGoogleSearch(ownerKey, cleanQuery = '') {
  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(cleanQuery)}&hl=id`;
  let results = [];
  try {
    const resp = await fetch(`http://127.0.0.1:4000/api/v1/search?q=${encodeURIComponent(cleanQuery)}&limit=8`);
    if (resp.ok) {
      const data = await resp.json();
      const rawList = Array.isArray(data.results) ? data.results : [];
      const qTokens = cleanQuery.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
      const scored = rawList.map((r) => {
        const title = String(r.title || r.url || '').slice(0, 140);
        const url = String(r.url || '');
        const snippet = String(r.snippet || r.description || '').slice(0, 240);
        const hay = `${title} ${snippet} ${url}`.toLowerCase();
        const overlap = qTokens.length === 0 ? 1 : qTokens.filter((t) => hay.includes(t)).length;
        const isGoogleRssRedirect = url.includes('news.google.com/rss/articles/');
        return { title, url, snippet, overlap, penalty: isGoogleRssRedirect ? -0.5 : 0 };
      }).filter((r) => r.url && r.overlap > 0);
      scored.sort((a, b) => (b.overlap + b.penalty) - (a.overlap + a.penalty));
      results = scored.slice(0, 8).map((r, i) => ({
        index: i + 1,
        title: r.title,
        url: r.url,
        snippet: r.snippet
      }));
    }
  } catch { }

  const visibleText = results.length > 0
    ? results.map((r) => `[${r.index}] ${r.title} (${r.url}): ${r.snippet}`).join('\n')
    : `Pencarian "${cleanQuery}" dibuka langsung di perangkat pengguna (${searchUrl}).`;

  // Real interactive links so the AI clicks into the top matching website like a human!
  const interactive = results.map((r, i) => ({
    ref: i + 1,
    tag: 'a',
    type: 'link',
    zone: 'main',
    label: r.title,
    href: r.url,
    x: 340,
    y: 175 + i * 74
  }));

  const clientMedia = {
    type: 'search',
    query: cleanQuery,
    title: `Google: ${cleanQuery}`,
    url: searchUrl,
    results,
    offloadedToClient: true
  };
  const snap = {
    ok: true,
    mode: 'client_native',
    pageChanged: true,
    query: cleanQuery,
    url: searchUrl,
    title: `Google: ${cleanQuery}`,
    visibleText,
    results,
    interactive,
    tabs: [{ index: 0, active: true, url: searchUrl, title: `Google: ${cleanQuery}` }],
    clientMedia
  };
  clientOffloadSessions.set(ownerKey, snap);
  return snap;
}

async function ensurePersistentSession(ownerKey) {
  const safeOwner = String(ownerKey || 'guest_office').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const existing = persistentBrowsers.get(safeOwner);
  if (existing && isBrowserAlive(existing.browser)) {
    try {
      if (existing.page && !existing.page.isClosed()) {
        existing.updatedAt = Date.now();
        if (existing.page.url() === 'about:blank') {
          await existing.page.goto(getDesktopHomeUrl(), { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => { });
          existing.url = 'desktop://home';
          existing.title = 'DeeperNova Cloud OS Desktop';
        }
        return existing;
      }
      existing.page = await existing.browser.newPage();
      await existing.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
      await existing.page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
      attachPageMetadataHooks(existing, existing.page);
      await existing.page.goto(getDesktopHomeUrl(), { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => { });
      existing.url = 'desktop://home';
      existing.title = 'DeeperNova Cloud OS Desktop';
      existing.updatedAt = Date.now();
      return existing;
    } catch { }
  }

  if (inFlightLaunches.has(safeOwner)) {
    return inFlightLaunches.get(safeOwner);
  }

  const launchPromise = (async () => {
    if (!SERVER_BROWSER_VM_ENABLED) {
      throw new Error('Server Browser VM dimatikan untuk menghemat RAM Data Center; browser berjalan 100% di perangkat user.');
    }
    const exe = findChromiumExe();
    if (!exe) throw new Error('Chromium/Edge executable not found on Cloud Computer.');

    // Enforce max 1 concurrent Chromium VM globally so server RAM NEVER multiplies!
    for (const [otherKey, otherSess] of persistentBrowsers.entries()) {
      if (otherKey !== safeOwner && !otherSess.busy) {
        persistentBrowsers.delete(otherKey);
        try { await stopScreencast(otherSess); } catch { }
        try { await otherSess.browser.close(); } catch { }
        if (otherSess.profileDir) pruneProfileCache(otherSess.profileDir);
      }
    }

    const profileDir = path.join(OFFICE_PROFILES_DIR, safeOwner);
    if (!fs.existsSync(profileDir)) fs.mkdirSync(profileDir, { recursive: true });
    pruneProfileCache(profileDir);

    const browser = await puppeteer.launch({
      executablePath: exe,
      headless: 'new',
      ignoreDefaultArgs: ['--enable-automation'],
      protocolTimeout: 60000,
      userDataDir: profileDir,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-blink-features=AutomationControlled',
        '--autoplay-policy=no-user-gesture-required',
        '--lang=id-ID,id,en-US,en',
        '--window-size=1280,800',
        '--renderer-process-limit=1',
        '--process-per-site',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--disable-translate',
        '--disable-default-apps',
        '--disable-component-update',
        '--disable-domain-reliability',
        '--disable-client-side-phishing-detection',
        '--no-first-run',
        '--no-default-browser-check',
        '--disk-cache-size=20971520',
        '--media-cache-size=16777216',
        '--js-flags=--max-old-space-size=256'
      ]
    });

    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36');
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7' });
    await page.evaluateOnNewDocument(() => {
      try {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        if (!window.chrome) window.chrome = { runtime: {} };
        Object.defineProperty(navigator, 'languages', { get: () => ['id-ID', 'id', 'en-US', 'en'] });
      } catch { }
    });

    const sess = {
      ownerKey: safeOwner,
      profileDir,
      browser,
      page,
      url: 'desktop://home',
      title: 'DeeperNova Cloud OS Desktop',
      mediaId: null,
      screenshotUrl: null,
      updatedAt: Date.now(),
      status: 'online',
      persistentProfile: true,
      busy: false,
      subscribers: new Set(),
      cdp: null,
      cdpPage: null,
      screencastActive: false,
      lastFrameBase64: null,
      lastBroadcastAt: 0,
      cachedTabs: []
    };

    attachPageMetadataHooks(sess, page);

    // Auto-switch to new popup/blank tabs opened by target="_blank" links AND inherit bot ownership so ensureBotTab never yanks back to an empty tab!
    browser.on('targetcreated', async (target) => {
      if (target.type() !== 'page') return;
      try {
        const openerPage = sess.page;
        const newPage = await target.page();
        if (!newPage) return;
        if (openerPage && !openerPage.isClosed()) {
          if (openerPage.__dpnBotId) newPage.__dpnBotId = openerPage.__dpnBotId;
          if (openerPage.__dpnBotName) newPage.__dpnBotName = openerPage.__dpnBotName;
          if (openerPage.__dpnBotColor) newPage.__dpnBotColor = openerPage.__dpnBotColor;
          if (openerPage.__dpnActiveBotId) newPage.__dpnActiveBotId = openerPage.__dpnActiveBotId;
          if (openerPage.__dpnActiveBotName) newPage.__dpnActiveBotName = openerPage.__dpnActiveBotName;
          if (openerPage.__dpnActiveBotColor) newPage.__dpnActiveBotColor = openerPage.__dpnActiveBotColor;
        }
        await newPage.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 }).catch(() => { });
        await newPage.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36').catch(() => { });
        attachPageMetadataHooks(sess, newPage);
        sess.page = newPage;
        sess.cachedTabs = await getSessionTabs(sess);
        if (sess.subscribers && sess.subscribers.size > 0) {
          await ensureScreencastRunning(sess);
          setTimeout(() => pushFreshFrameToSubscribers(sess).catch(() => { }), 120);
        }
      } catch { }
    });

    if (page.url() === 'about:blank') {
      await page.goto(getDesktopHomeUrl(), { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => { });
    }
    sess.url = formatDisplayUrl(page.url());
    sess.title = (await page.title().catch(() => '')) || 'DeeperNova Cloud OS Desktop';
    sess.cachedTabs = await getSessionTabs(sess);

    persistentBrowsers.set(safeOwner, sess);
    return sess;
  })();

  inFlightLaunches.set(safeOwner, launchPromise);
  try {
    return await launchPromise;
  } finally {
    inFlightLaunches.delete(safeOwner);
  }
}

export function prewarmCloudDesktop(_ownerKey) {
  // Zero-RAM On-Demand Policy: do NOT pre-launch 400MB Chromium on page open;
  // spawn Puppeteer strictly on-demand when an interactive server-browser task runs!
}

export async function subscribeCloudScreencast(ownerKey, req, res) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  if (!SERVER_BROWSER_VM_ENABLED) {
    writeSseEvent(res, 'status', {
      state: 'client_offload',
      message: 'Browser berjalan 100% di perangkat Anda (0 MB RAM Server)'
    });
    res.end();
    return;
  }

  writeSseEvent(res, 'status', { state: 'booting', message: 'Starting Live Cloud Desktop...' });

  let sess;
  try {
    sess = await ensurePersistentSession(ownerKey);
  } catch (err) {
    writeSseEvent(res, 'error', { message: err.message || 'Failed to launch Cloud Computer' });
    res.end();
    return;
  }

  sess.subscribers.add(res);
  sess.cachedTabs = await getSessionTabs(sess);

  // Immediately push first live JPEG frame so the user sees the bright desktop in <1s
  await pushFreshFrameToSubscribers(sess);
  await ensureScreencastRunning(sess);

  // Keepalive ping every 15s (prevents Cloudflare Tunnel / proxy idle timeout)
  const keepAlive = setInterval(() => {
    try {
      if (!res.writableEnded && !res.destroyed) {
        res.write(': ping\n\n');
      }
    } catch { }
  }, 15000);

  const cleanup = () => {
    clearInterval(keepAlive);
    sess.subscribers.delete(res);
    if (sess.subscribers.size === 0) {
      stopScreencast(sess).catch(() => { });
    }
  };

  req.on('close', cleanup);
  req.on('aborted', cleanup);
}

export async function sendCloudInput(ownerKey, payload = {}) {
  const sess = await ensurePersistentSession(ownerKey);
  const {
    action = 'click',
    x = 640,
    y = 400,
    button = 'left',
    deltaX = 0,
    deltaY = 320,
    text = '',
    key = '',
    pressEnter = false,
    ctrlKey = false,
    shiftKey = false,
    altKey = false,
    metaKey = false,
    index = 0
  } = payload;

  sess.updatedAt = Date.now();
  const cx = Math.min(1279, Math.max(1, Math.round(Number(x) || 640)));
  const cy = Math.min(799, Math.max(1, Math.round(Number(y) || 400)));
  let stepDetail = '';

  if (action === 'click') {
    await sess.page.mouse.click(cx, cy, { button: button === 'right' ? 'right' : 'left' });
    stepDetail = `Click (${cx}, ${cy})`;
  } else if (action === 'dblclick') {
    await sess.page.mouse.click(cx, cy, { clickCount: 2 });
    stepDetail = `Double click (${cx}, ${cy})`;
  } else if (action === 'wheel') {
    const dx = Math.min(1800, Math.max(-1800, Math.round(Number(deltaX) || 0)));
    const dy = Math.min(1800, Math.max(-1800, Math.round(Number(deltaY) || 320)));
    await sess.page.mouse.move(cx, cy);
    await sess.page.mouse.wheel({ deltaX: dx, deltaY: dy });
    stepDetail = `Scroll (${dx}, ${dy})`;
  } else if (action === 'type') {
    if (payload.x !== undefined && payload.y !== undefined && payload.x !== null && payload.y !== null) {
      await sess.page.mouse.click(cx, cy);
    }
    if (text) {
      await sess.page.keyboard.type(String(text).slice(0, 800), { delay: 2 });
    }
    if (pressEnter) {
      await sess.page.keyboard.press('Enter');
    }
    stepDetail = `Type "${String(text).slice(0, 40)}"`;
  } else if (action === 'key') {
    const k = String(key || 'Enter').trim();
    const mods = [];
    if (ctrlKey) mods.push('Control');
    if (shiftKey) mods.push('Shift');
    if (altKey) mods.push('Alt');
    if (metaKey) mods.push('Meta');
    for (const m of mods) await sess.page.keyboard.down(m).catch(() => { });
    await sess.page.keyboard.press(k).catch(() => { });
    for (const m of mods.reverse()) await sess.page.keyboard.up(m).catch(() => { });
    stepDetail = `Key ${mods.length ? `${mods.join('+')}+` : ''}${k}`;
  } else if (action === 'back') {
    await sess.page.goBack({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => { });
    stepDetail = 'Navigate Back';
  } else if (action === 'forward') {
    await sess.page.goForward({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => { });
    stepDetail = 'Navigate Forward';
  } else if (action === 'reload') {
    await sess.page.reload({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => { });
    stepDetail = 'Reload page';
  } else if (action === 'home') {
    await sess.page.goto(getDesktopHomeUrl(), { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => { });
    stepDetail = 'Open Cloud OS Desktop Home';
  } else if (action === 'new_tab') {
    const newPage = await sess.browser.newPage();
    await newPage.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    await newPage.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
    attachPageMetadataHooks(sess, newPage);
    sess.page = newPage;
    await newPage.goto(getDesktopHomeUrl(), { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => { });
    await newPage.bringToFront().catch(() => { });
    if (sess.subscribers.size > 0) await ensureScreencastRunning(sess);
    stepDetail = 'Open New Tab';
  } else if (action === 'switch_tab') {
    const pages = (await sess.browser.pages()).filter((p) => !p.isClosed());
    const target = pages[Number(index)];
    if (target) {
      sess.page = target;
      await target.bringToFront().catch(() => { });
      if (sess.subscribers.size > 0) await ensureScreencastRunning(sess);
      stepDetail = `Switch to Tab ${Number(index) + 1}`;
    }
  } else if (action === 'focus_bot_tab') {
    const targetBotId = String(payload.botId || '').trim();
    if (targetBotId) {
      const pages = (await sess.browser.pages()).filter((p) => !p.isClosed());
      const owned = pages.find((p) => p.__dpnBotId === targetBotId);
      if (owned) {
        sess.page = owned;
        await owned.bringToFront().catch(() => { });
        if (sess.subscribers.size > 0) await ensureScreencastRunning(sess);
        stepDetail = `Focused ${owned.__dpnBotName || targetBotId}'s tab`;
      }
    }
  } else if (action === 'close_tab') {
    const pages = (await sess.browser.pages()).filter((p) => !p.isClosed());
    const target = pages[Number(index)];
    if (pages.length <= 1 && target) {
      await target.goto(getDesktopHomeUrl(), { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => { });
      stepDetail = 'Reset tab to Desktop Home';
    } else if (target) {
      const wasActive = target === sess.page;
      await target.close().catch(() => { });
      if (wasActive) {
        const remaining = (await sess.browser.pages()).filter((p) => !p.isClosed());
        sess.page = remaining[Math.max(0, Number(index) - 1)] || remaining[0];
        if (sess.page) {
          await sess.page.bringToFront().catch(() => { });
          if (sess.subscribers.size > 0) await ensureScreencastRunning(sess);
        }
      }
      stepDetail = `Closed Tab ${Number(index) + 1}`;
    }
  }

  // Schedule a crisp frame push right after action settles (ensures static UI state updates immediately)
  setTimeout(async () => {
    try {
      sess.cachedTabs = await getSessionTabs(sess);
      await pushFreshFrameToSubscribers(sess);
    } catch { }
  }, action === 'wheel' || action === 'key' ? 120 : 280);

  const tabs = await getSessionTabs(sess);
  sess.cachedTabs = tabs;
  sess.url = formatDisplayUrl(sess.page.url());
  sess.title = (await sess.page.title().catch(() => '')) || sess.url;

  return {
    ok: true,
    url: sess.url,
    title: sess.title,
    tabs,
    stepRecorded: { action: `browser.${action}`, detail: stepDetail }
  };
}

async function extractLiveScreenDom(page) {
  if (!page || page.isClosed()) {
    return { visibleText: '', needsLogin: false, hasChallengeGate: false, interactive: [] };
  }
  try {
    return await page.evaluate(() => {
      const visibleText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 2200);
      const titleText = (document.title || '').toLowerCase();
      const urlLower = (location.href || '').toLowerCase();
      const lowBody = visibleText.slice(0, 600).toLowerCase();

      const hasChallengeGate =
        titleText.includes('just a moment') ||
        lowBody.includes('verify you are human') ||
        (lowBody.includes('rayid:') && lowBody.includes('help centre'));

      const hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
      const needsLogin = hasPasswordField
        || urlLower.includes('accounts.google.com/v3/signin')
        || urlLower.includes('accounts.google.com/servicelogin')
        || urlLower.includes('canva.com/login')
        || urlLower.includes('instagram.com/accounts/login')
        || urlLower.includes('github.com/login')
        || urlLower.includes('notion.so/login');

      // Clear stale refs before indexing visible elements
      document.querySelectorAll('[data-dpn-ref]').forEach((n) => n.removeAttribute('data-dpn-ref'));

      const interactive = [];
      let nextRef = 1;

      // Prioritize visible inputs/searchbars FIRST, then primary organic result headings/cards, then general buttons/links!
      const inputEls = Array.from(document.querySelectorAll(
        'input:not([type="hidden"]), textarea, [contenteditable="true"], [role="searchbox"], [role="textbox"], [role="combobox"]'
      ));
      const primaryResultLinks = Array.from(document.querySelectorAll(
        'a h3, ytd-channel-renderer a#main-link, ytd-video-renderer a#video-title, article a[href]'
      )).map((n) => (n.tagName === 'A' ? n : n.closest('a'))).filter(Boolean);
      const actionEls = Array.from(document.querySelectorAll(
        'a[href], button, [role="button"], [role="menuitem"], [role="tab"], [role="option"], select'
      ));

      const seen = new Set();
      for (const el of [...inputEls, ...primaryResultLinks, ...actionEls]) {
        if (seen.has(el)) continue;
        seen.add(el);
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8 || rect.bottom < 2 || rect.top > 795 || rect.right < 2 || rect.left > 1275) continue;

        const tag = el.tagName.toLowerCase();
        const nameAttr = el.getAttribute('name') || '';
        const placeholder = el.getAttribute('placeholder') || '';
        const aria = el.getAttribute('aria-label') || '';
        const titleAttr = el.getAttribute('title') || '';
        const rawText = (el.innerText || el.value || '').replace(/\s+/g, ' ').trim();
        let label = (aria || placeholder || rawText || titleAttr || nameAttr || '').replace(/\s+/g, ' ').trim().slice(0, 85);

        const isEditable = tag === 'input' || tag === 'textarea' || el.isContentEditable ||
          ['searchbox', 'textbox', 'combobox'].includes(el.getAttribute('role') || '');
        if (!label && !isEditable) continue;
        if (isEditable && nameAttr && !label.toLowerCase().includes(nameAttr.toLowerCase())) {
          label = label ? `${label} (name=${nameAttr})` : `input (name=${nameAttr})`;
        }

        const cx = Math.min(1274, Math.max(4, Math.round(rect.left + rect.width / 2)));
        const cy = Math.min(794, Math.max(4, Math.round(rect.top + rect.height / 2)));

        // Surgical hit-test: skip elements occluded by sticky headers/overlays/modals!
        const hitEl = document.elementFromPoint(cx, cy);
        if (hitEl && hitEl !== el && !el.contains(hitEl) && !hitEl.contains(el)) {
          continue;
        }

        const inModal = Boolean(el.closest('[role="dialog"], dialog, [aria-modal="true"]'));
        const zone = inModal ? 'modal' : (cy < 88 ? 'header' : (cx < 225 ? 'sidebar' : 'main'));

        const refId = nextRef++;
        el.setAttribute('data-dpn-ref', String(refId));
        const item = {
          ref: refId,
          tag,
          zone,
          type: el.getAttribute('type') || el.getAttribute('role') || (el.isContentEditable ? 'editor' : ''),
          label: label || tag,
          x: cx,
          y: cy
        };
        if (tag === 'a' && el.href && el.href.startsWith('http')) {
          item.href = el.href.slice(0, 120);
        }
        interactive.push(item);
        if (interactive.length >= 38) break;
      }

      return { visibleText, needsLogin, hasChallengeGate, interactive };
    });
  } catch {
    return { visibleText: '', needsLogin: false, hasChallengeGate: false, interactive: [] };
  }
}

async function settleSpaAndCookieConsent(page) {
  if (!page || page.isClosed()) return;
  try {
    const u = (page.url() || '').toLowerCase();
    // Wait up to 2.2s for heavy SPA frameworks (YouTube Polymer, Canva, IG) to hydrate real DOM text
    if (u.includes('youtube.com') || u.includes('canva.com') || u.includes('instagram.com') || u.includes('tiktok.com')) {
      await page.waitForFunction(
        () => (document.body?.innerText || '').trim().length > 140,
        { timeout: 850 }
      ).catch(() => { });
    }
    // Autonomously skip YouTube ads & dismiss non-auth cookie/promo popups (NEVER touching login/CAPTCHA gates!)
    await page.evaluate(() => {
      const skipAd = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, button.ytp-ad-skip-button-modern');
      if (skipAd) {
        try { skipAd.click(); } catch { }
      }
      const exactLabels = new Set([
        'accept all cookies',
        'accept all',
        'accept cookies',
        'allow all cookies',
        'terima semua cookie',
        'terima semua',
        'izinkan semua cookie',
        'skip ad',
        'lewati iklan',
        'no thanks',
        'lain kali',
        'tidak, terima kasih'
      ]);
      const btns = document.querySelectorAll('button, [role="button"]');
      for (const b of btns) {
        const txt = (b.innerText || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (exactLabels.has(txt)) {
          const r = b.getBoundingClientRect();
          if (r.width > 10 && r.height > 10) {
            b.click();
            break;
          }
        }
      }
    }).catch(() => { });
  } catch { }
}

async function capturePersistentSnapshot(sess) {
  await settleSpaAndCookieConsent(sess.page);
  const finalUrl = formatDisplayUrl(sess.page.url());
  const title = (await sess.page.title().catch(() => '')) || finalUrl;
  const domInfo = await extractLiveScreenDom(sess.page);
  const mediaState = await sess.page.evaluate(() => {
    const v = document.querySelector('video');
    if (!v) return null;
    return {
      playing: !v.paused && !v.ended && v.readyState > 2,
      paused: Boolean(v.paused),
      muted: Boolean(v.muted),
      currentTimeSec: Math.round(v.currentTime || 0),
      durationSec: Number.isFinite(v.duration) ? Math.round(v.duration) : 0
    };
  }).catch(() => null);
  const mediaId = `vm_${Date.now()}_${sess.ownerKey.slice(0, 12)}.jpg`;
  const outPath = path.join(OFFICE_MEDIA_DIR, mediaId);

  // Non-blocking 5s screenshot race so ad-heavy sites NEVER stall an agent turn for 180s!
  let buf = await Promise.race([
    sess.page.screenshot({ path: outPath, type: 'jpeg', quality: 80 }).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), 5000))
  ]);
  if (!buf && sess.lastFrameBase64) {
    try {
      buf = Buffer.from(sess.lastFrameBase64, 'base64');
      fs.writeFileSync(outPath, buf);
    } catch { }
  }
  const tabs = await getSessionTabs(sess);

  sess.url = finalUrl;
  sess.title = title;
  sess.mediaId = mediaId;
  sess.screenshotUrl = `/api/office-agent/media/${encodeURIComponent(mediaId)}`;
  sess.updatedAt = Date.now();
  sess.status = 'online';
  sess.cachedTabs = tabs;
  sess.lastFrameBase64 = Buffer.isBuffer(buf) ? buf.toString('base64') : null;

  if (sess.lastFrameBase64 && sess.subscribers && sess.subscribers.size > 0) {
    broadcastToSubscribers(sess, 'frame', {
      frame: sess.lastFrameBase64,
      url: finalUrl,
      title,
      tabs,
      ts: sess.updatedAt,
      status: 'live'
    });
  }

  return {
    ok: true,
    url: sess.url,
    title: sess.title,
    tabs,
    mediaId: sess.mediaId,
    screenshotUrl: sess.screenshotUrl,
    updatedAt: sess.updatedAt,
    status: 'online',
    persistentProfile: true,
    mediaState,
    ...domInfo
  };
}

export function getPersistentBrowserState(ownerKey) {
  const safeOwner = String(ownerKey || 'guest_office').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const sess = persistentBrowsers.get(safeOwner);
  if (!sess) {
    return {
      url: 'desktop://home',
      title: 'DeeperNova Cloud OS Desktop',
      tabs: [],
      mediaId: null,
      screenshotUrl: null,
      updatedAt: null,
      status: 'ready',
      persistentProfile: true
    };
  }
  return {
    url: sess.url,
    title: sess.title,
    tabs: sess.cachedTabs || [],
    mediaId: sess.mediaId,
    screenshotUrl: sess.screenshotUrl,
    updatedAt: sess.updatedAt,
    status: isBrowserAlive(sess.browser) ? 'online' : 'ready',
    persistentProfile: true
  };
}

export async function getLiveOpenTabs(ownerKey) {
  const safeOwner = String(ownerKey || 'guest_office').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const sess = persistentBrowsers.get(safeOwner);
  if (!sess || !isBrowserAlive(sess.browser)) return [];
  const tabs = await getSessionTabs(sess);
  sess.cachedTabs = tabs;
  return tabs;
}

/**
 * Switches directly into an ALREADY-OPEN Chromium tab (by index OR by matching URL/title keyword like "instagram", "canva", "docs")
 * WITHOUT reloading or losing the user's logged-in session!
 */
export async function persistentBrowserSwitchTab({ ownerKey, tabIndex = null, match = '', botId = '', botName = '', botColor = '' }) {
  if (!SERVER_BROWSER_VM_ENABLED) {
    return clientOffloadSessions.get(ownerKey) || clientOffloadFetchPage(ownerKey, 'desktop://home', '');
  }
  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    const pages = (await sess.browser.pages()).filter((p) => !p.isClosed());
    let targetPage = null;

    if (tabIndex !== null && tabIndex !== undefined && tabIndex !== '' && !Number.isNaN(Number(tabIndex))) {
      targetPage = pages[Number(tabIndex)] || null;
    }

    if (!targetPage && match) {
      const q = String(match).toLowerCase().trim();
      for (const p of pages) {
        const u = (p.url() || '').toLowerCase();
        const t = (await p.title().catch(() => '')).toLowerCase();
        if (u.includes(q) || t.includes(q)) {
          targetPage = p;
          break;
        }
      }
    }

    if (!targetPage) {
      return { ok: false, error: `Tidak ditemukan tab terbuka yang cocok dengan "${match || tabIndex}".` };
    }

    if (botId) targetPage.__dpnActiveBotId = botId;
    if (botName) targetPage.__dpnActiveBotName = botName;
    if (botColor) targetPage.__dpnActiveBotColor = botColor;
    sess.page = targetPage;
    await targetPage.bringToFront().catch(() => { });
    if (sess.subscribers && sess.subscribers.size > 0) {
      await ensureScreencastRunning(sess);
    }
    await broadcastTabsUpdate(sess);
    if (botId || botName) {
      emitAiCursor(sess, { botId, botName, botColor, x: 640, y: 360, action: 'move', label: `Masuk ke tab "${match || 'terbuka'}"` });
    }
    const snap = await capturePersistentSnapshot(sess);
    return {
      ...snap,
      switchedToExistingTab: true
    };
  } finally {
    sess.busy = false;
  }
}

export async function persistentBrowserNavigate({
  ownerKey,
  url = '',
  app = '',
  triggeredBy = 'User',
  botId = '',
  botName = '',
  botColor = '',
  forceNewTab = false
}) {
  if (!SERVER_BROWSER_VM_ENABLED) {
    return clientOffloadFetchPage(ownerKey, url, app);
  }
  let targetUrl = String(url || '').trim();
  const appLower = String(app || '').toLowerCase();
  if (!targetUrl && appLower && CLOUD_APP_SHORTCUTS[appLower]) {
    targetUrl = CLOUD_APP_SHORTCUTS[appLower];
  }
  if (!targetUrl) throw new Error('URL or app shortcut is required');

  const isDesktopHome = targetUrl === 'desktop://home' || targetUrl === 'home' || appLower === 'home';
  let finalTarget = targetUrl;

  if (isDesktopHome) {
    finalTarget = getDesktopHomeUrl();
  } else {
    if (!/^https?:\/\//i.test(targetUrl)) {
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(targetUrl) && !targetUrl.includes(' ')) {
        targetUrl = `https://${targetUrl}`;
      } else {
        targetUrl = `https://www.google.com/search?q=${encodeURIComponent(targetUrl)}`;
      }
    }
    const safe = await verifySafeExternalUrlWithDns(targetUrl);
    if (!safe.ok) throw new Error(`Blocked by SSRF shield: ${safe.reason}`);
    finalTarget = safe.safeUrl;
  }

  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    // SMART EXISTING-TAB REUSE: If the user ALREADY opened & logged into this web app (e.g. instagram.com, canva.com, docs.google.com),
    // switch straight into THAT open tab instead of opening a duplicate tab or reloading their logged-in session!
    if (!isDesktopHome && !forceNewTab) {
      try {
        const targetParsed = new URL(finalTarget);
        const targetHost = targetParsed.hostname.replace(/^www\./, '').toLowerCase();
        const isRootOrAppShortcut = Boolean(appLower) || targetParsed.pathname === '/' || targetParsed.pathname === '/document/u/0/' || targetParsed.pathname === '/spreadsheets/u/0/';
        const pages = (await sess.browser.pages()).filter((p) => !p.isClosed());
        const existingTab = pages.find((p) => {
          try {
            const pHost = new URL(p.url()).hostname.replace(/^www\./, '').toLowerCase();
            return pHost === targetHost || pHost.endsWith(`.${targetHost}`) || targetHost.endsWith(`.${pHost}`);
          } catch {
            return false;
          }
        });
        if (existingTab) {
          if (botId) existingTab.__dpnActiveBotId = botId;
          if (botName) existingTab.__dpnActiveBotName = botName;
          if (botColor) existingTab.__dpnActiveBotColor = botColor;
          sess.page = existingTab;
          await existingTab.bringToFront().catch(() => { });
          if (sess.subscribers && sess.subscribers.size > 0) {
            await ensureScreencastRunning(sess);
          }
          await broadcastTabsUpdate(sess);
          if (botId || botName) {
            emitAiCursor(sess, { botId, botName: botName || triggeredBy, botColor, x: 640, y: 340, action: 'move', label: `Membuka ${targetHost}` });
          }
          if (!isRootOrAppShortcut && existingTab.url() !== finalTarget) {
            await existingTab.goto(finalTarget, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => { });
            await new Promise((r) => setTimeout(r, 220));
          }
          const snap = await capturePersistentSnapshot(sess);
          return { ...snap, reusedExistingTab: true };
        }
      } catch { }
    }

    if (botId || forceNewTab) {
      await ensureBotTab(sess, { botId, botName: botName || triggeredBy, botColor, forceNewTab });
    }
    if (botId || botName) {
      emitAiCursor(sess, { botId, botName: botName || triggeredBy, botColor, x: 640, y: 260, action: 'move', label: `Membuka ${formatDisplayUrl(finalTarget).slice(0, 42)}` });
    }
    await sess.page.goto(finalTarget, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => { });
    await new Promise((r) => setTimeout(r, isDesktopHome ? 100 : 280));
    if (!isDesktopHome && (botId || botName)) {
      await sess.page.mouse.move(640, 340, { steps: 4 }).catch(() => { });
      emitAiCursor(sess, { botId, botName: botName || triggeredBy, botColor, x: 640, y: 340, action: 'move', label: `Memeriksa tampilan halaman` });
    }
    const snap = await capturePersistentSnapshot(sess);
    officeAgentDb.addAuditLog({
      id: `aud_${uuidv4().slice(0, 10)}`,
      ownerKey,
      botId: botId || '',
      sourceType: 'chat',
      provider: 'cloud_browser',
      actionName: forceNewTab ? 'browser.open_tab' : 'browser.navigate',
      status: 'ok',
      summary: `${triggeredBy} opened ${snap.url} in ${forceNewTab ? 'a new ' : ''}Cloud Computer tab`
    });
    return snap;
  } finally {
    sess.busy = false;
  }
}

export async function persistentBrowserOpenTab({
  ownerKey,
  url = '',
  app = '',
  searchQuery = '',
  botId = '',
  botName = '',
  botColor = ''
}) {
  const targetUrl = searchQuery
    ? `https://www.google.com/search?q=${encodeURIComponent(String(searchQuery).trim())}&hl=id`
    : (url || (!app ? 'desktop://home' : ''));
  return persistentBrowserNavigate({
    ownerKey,
    url: targetUrl,
    app,
    triggeredBy: botName || 'AI Employee',
    botId,
    botName,
    botColor,
    forceNewTab: true
  });
}

/**
 * Performs a real visual Google Search LIVE on the AI employee's own Cloud Computer tab
 * and extracts clickable search result links so the bot can enter any website freely!
 */
export async function persistentBrowserYoutubeSearch({
  ownerKey,
  query = '',
  autoPlayVideo = true,
  botId = '',
  botName = '',
  botColor = ''
}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) throw new Error('YouTube search query is required');
  const ytSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}`;

  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    await ensureBotTab(sess, { botId, botName: botName || 'AI Employee', botColor, forceNewTab: false });
    emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: 580, y: 34, action: 'type', label: `YouTube: "${cleanQuery.slice(0, 36)}"` });
    await sess.page.goto(ytSearchUrl, { waitUntil: 'domcontentloaded', timeout: 22000 }).catch(() => { });
    await sess.page.waitForFunction(
      () => document.querySelectorAll('ytd-video-renderer a#video-title, ytd-channel-renderer a#main-link, a[href*="/watch?v="]').length > 0,
      { timeout: 2500 }
    ).catch(() => { });
    await settleSpaAndCookieConsent(sess.page);
    await new Promise((r) => setTimeout(r, 180));

    const items = await sess.page.evaluate(() => {
      const videos = [];
      const channels = [];
      const seen = new Set();

      document.querySelectorAll('ytd-channel-renderer').forEach((ch) => {
        const a = ch.querySelector('a#main-link, a[href*="/@"], a[href*="/channel/"], a[href*="/c/"]');
        const title = (ch.querySelector('#channel-title, yt-formatted-string#text')?.innerText || a?.innerText || '').replace(/\s+/g, ' ').trim();
        if (a?.href && title && !seen.has(a.href)) {
          seen.add(a.href);
          const r = a.getBoundingClientRect();
          channels.push({ title, url: a.href, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
        }
      });

      document.querySelectorAll('ytd-video-renderer, ytd-rich-item-renderer').forEach((vr) => {
        const a = vr.querySelector('a#video-title, a#video-title-link, a[href*="/watch?v="]');
        if (!a || !a.href || !a.href.includes('/watch?v=') || seen.has(a.href)) return;
        const title = (a.getAttribute('title') || a.innerText || '').replace(/\s+/g, ' ').trim();
        if (!title) return;
        seen.add(a.href);
        const channel = (vr.querySelector('#channel-name, ytd-channel-name')?.innerText || '').replace(/\s+/g, ' ').trim();
        const meta = (vr.querySelector('#metadata-line')?.innerText || '').replace(/\s+/g, ' ').trim();
        const r = a.getBoundingClientRect();
        videos.push({
          title,
          channel,
          meta,
          url: a.href,
          x: Math.min(1260, Math.max(40, Math.round(r.left + Math.min(r.width, 360) / 2))),
          y: Math.min(780, Math.max(40, Math.round(r.top + Math.max(16, r.height / 2))))
        });
      });

      if (videos.length === 0) {
        document.querySelectorAll('a[href*="/watch?v="]').forEach((a) => {
          if (!a.href || seen.has(a.href)) return;
          const title = (a.getAttribute('title') || a.getAttribute('aria-label') || a.innerText || '').replace(/\s+/g, ' ').trim();
          if (title.length < 4) return;
          seen.add(a.href);
          const r = a.getBoundingClientRect();
          videos.push({
            title: title.slice(0, 120),
            channel: '',
            meta: '',
            url: a.href,
            x: Math.min(1260, Math.max(40, Math.round(r.left + Math.min(r.width || 240, 360) / 2))),
            y: Math.min(780, Math.max(40, Math.round(r.top + Math.max(16, (r.height || 30) / 2))))
          });
        });
      }

      return { videos: videos.slice(0, 8), channels: channels.slice(0, 4) };
    });

    let openedVideo = null;
    if (autoPlayVideo && items.videos.length > 0) {
      const picked = items.videos[0];
      openedVideo = picked;
      emitAiCursor(sess, {
        botId,
        botName: botName || 'AI Employee',
        botColor,
        x: picked.x || 480,
        y: picked.y || 280,
        action: 'click',
        label: `Memutar "${picked.title.slice(0, 34)}"`
      });
      await sess.page.mouse.move(picked.x || 480, picked.y || 280, { steps: 5 }).catch(() => { });
      await sess.page.goto(picked.url, { waitUntil: 'domcontentloaded', timeout: 22000 }).catch(() => { });
      await new Promise((r) => setTimeout(r, 550));
      // Ensure HTML5 <video> starts playing smoothly so live video & VM audio stream immediately!
      await sess.page.evaluate(() => {
        const v = document.querySelector('video');
        if (v && v.paused) v.play().catch(() => { });
      }).catch(() => { });
    }

    const snap = await capturePersistentSnapshot(sess);
    return {
      ...snap,
      query: cleanQuery,
      videos: items.videos,
      channels: items.channels,
      openedVideo
    };
  } finally {
    sess.busy = false;
  }
}

export async function persistentBrowserGoogleSearch({
  ownerKey,
  query = '',
  botId = '',
  botName = '',
  botColor = '',
  openNewTab = false
}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) throw new Error('Search query is required');
  if (!SERVER_BROWSER_VM_ENABLED) {
    return clientOffloadGoogleSearch(ownerKey, cleanQuery);
  }
  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(cleanQuery)}&hl=id`;

  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    await ensureBotTab(sess, { botId, botName: botName || 'AI Employee', botColor, forceNewTab: openNewTab });
    emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: 540, y: 180, action: 'type', label: `Google: "${cleanQuery.slice(0, 40)}"` });
    await sess.page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => { });
    await new Promise((r) => setTimeout(r, 300));

    // Visibly scroll & glide AI cursor across the search results on screen!
    await sess.page.mouse.move(420, 340, { steps: 4 }).catch(() => { });
    emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: 420, y: 340, action: 'scroll', label: `Membaca hasil Google "${cleanQuery.slice(0, 32)}"` });
    await sess.page.evaluate(() => window.scrollBy({ top: 260, behavior: 'smooth' })).catch(() => { });
    await new Promise((r) => setTimeout(r, 140));

    const results = await sess.page.evaluate(() => {
      const out = [];
      const seen = new Set();
      const headings = document.querySelectorAll('a h3');
      for (const h3 of headings) {
        const a = h3.closest('a');
        if (!a || !a.href) continue;
        const href = a.href;
        if (!href.startsWith('http') || href.includes('google.com/search') || seen.has(href)) continue;
        seen.add(href);
        const container = a.closest('div.g, div[data-hveid]') || a.parentElement?.parentElement;
        const snippet = (container?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 220);
        out.push({ title: (h3.innerText || '').trim(), url: href, snippet });
        if (out.length >= 8) break;
      }
      return out;
    });

    // CAPTCHA-FREE SOVEREIGN FALLBACK: If Google shows /sorry CAPTCHA or returns 0 results,
    // immediately query DeeperNova Search (:4000, 145 GB index, 0% CAPTCHA, ~25ms!)
    let finalResults = results;
    const curUrlAfterGoogle = String(sess.page.url() || '').toLowerCase();
    if (curUrlAfterGoogle.includes('/sorry') || finalResults.length === 0) {
      try {
        const dpnResp = await fetch(`http://127.0.0.1:4000/api/v1/search?q=${encodeURIComponent(cleanQuery)}&limit=8`, { timeout: 4000 });
        if (dpnResp.ok) {
          const dpnData = await dpnResp.json();
          if (Array.isArray(dpnData?.results) && dpnData.results.length > 0) {
            finalResults = dpnData.results.slice(0, 8).map((r) => ({
              title: r.title || r.url,
              url: r.url || r.link,
              snippet: String(r.snippet || '').slice(0, 220)
            }));
          }
        }
      } catch { }
    }

    const snap = await capturePersistentSnapshot(sess);
    return {
      ...snap,
      query: cleanQuery,
      results: finalResults
    };
  } finally {
    sess.busy = false;
  }
}

export async function persistentBrowserReadDom({ ownerKey, botId = '', botName = '', botColor = '' }) {
  if (!SERVER_BROWSER_VM_ENABLED) {
    return clientOffloadSessions.get(ownerKey) || clientOffloadFetchPage(ownerKey, 'desktop://home', '');
  }
  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    if (botId) await ensureBotTab(sess, { botId, botName, botColor, forceNewTab: false });
    return await capturePersistentSnapshot(sess);
  } finally {
    sess.busy = false;
  }
}

/**
 * Semantic DOM Web App Operator (How GrokBot / Manus / Claude Computer-Use operates real Web Apps!)
 * Supports pinpoint [data-dpn-ref="N"] element refs PLUS semantic text / aria-label / placeholder / multilingual search-box matching.
 */
export async function persistentBrowserSemanticAction({
  ownerKey,
  mode = 'click_element', // 'click_element' | 'fill_input'
  ref = null,
  target = '',
  text = '',
  pressEnter = false,
  clearFirst = true,
  botId = '',
  botName = '',
  botColor = ''
}) {
  if (!SERVER_BROWSER_VM_ENABLED) {
    const cur = clientOffloadSessions.get(ownerKey);
    if (mode === 'fill_input' && text) {
      return clientOffloadGoogleSearch(ownerKey, text);
    }
    const items = Array.isArray(cur?.interactive) ? cur.interactive : [];
    const refNum = ref !== null && ref !== undefined && ref !== '' && !Number.isNaN(Number(ref)) ? Number(ref) : null;
    const tLow = String(target || '').toLowerCase();
    const matched = (refNum ? items.find((it) => it.ref === refNum) : null)
      || (tLow ? items.find((it) => String(it.label || '').toLowerCase().includes(tLow)) : null)
      || items[0];
    if (matched && matched.href) {
      const nextSnap = await clientOffloadFetchPage(ownerKey, matched.href, '');
      return {
        ...nextSnap,
        clickedElement: { ref: matched.ref, label: matched.label, x: matched.x || 340, y: matched.y || 220 }
      };
    }
    return cur || clientOffloadFetchPage(ownerKey, 'desktop://home', '');
  }
  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    if (botId) await ensureBotTab(sess, { botId, botName, botColor, forceNewTab: false });
    const query = String(target || '').trim();
    const refNum = ref !== null && ref !== undefined && ref !== '' && !Number.isNaN(Number(ref)) ? Number(ref) : null;

    const matched = await sess.page.evaluate(({ modeName, q, rNum }) => {
      const qLow = q.toLowerCase();
      const selectorPool = modeName === 'fill_input'
        ? 'input:not([type="hidden"]), textarea, [contenteditable="true"], .kix-appview-editor, [role="textbox"], [role="combobox"], [role="searchbox"]'
        : 'ytd-video-renderer a#video-title, ytd-rich-item-renderer a#video-title-link, button, a, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], input[type="submit"], input[type="button"], [tabindex]';

      let best = null;
      let bestScore = 0;

      // 0. Exact indexed element ref match ([data-dpn-ref="N"]) — verify against target text if provided so stale refs after page navigation never misclick!
      if (rNum !== null) {
        const byRef = document.querySelector(`[data-dpn-ref="${rNum}"]`);
        if (byRef) {
          const r = byRef.getBoundingClientRect();
          if (r.width > 4 && r.height > 4) {
            const refText = (byRef.getAttribute('aria-label') || byRef.getAttribute('placeholder') || byRef.innerText || byRef.getAttribute('name') || '').toLowerCase();
            const qWords = qLow.split(/\s+/).filter((w) => w.length >= 4 && !/^(search|cari|telusuri|button|link|youtube|https)$/i.test(w));
            const matchesTargetHint = qWords.length === 0 || qWords.some((w) => refText.includes(w));
            if (matchesTargetHint) {
              best = byRef;
            }
          }
        }
      }

      // 1. Smart multilingual search-bar resolver when filling search on YouTube, Google, IG, TikTok, Shopee, GitHub, etc.
      if (!best && modeName === 'fill_input' && (!qLow || /(search|cari|telusuri|pencarian|query|find)/i.test(qLow))) {
        const searchSelectors = [
          'input[name="search_query"]',
          'input#search',
          'input[name="q"]',
          'input[type="search"]',
          '[role="searchbox"]',
          'input[placeholder*="Search" i]',
          'input[placeholder*="Telusuri" i]',
          'input[placeholder*="Cari" i]',
          'input[aria-label*="Search" i]',
          'input[aria-label*="Telusuri" i]',
          'input[aria-label*="Cari" i]'
        ];
        for (const sel of searchSelectors) {
          const el = document.querySelector(sel);
          if (el) {
            const r = el.getBoundingClientRect();
            if (r.width > 12 && r.height > 10) {
              best = el;
              break;
            }
          }
        }
      }

      // 2. Direct CSS selector match if valid
      if (!best && q && (/^[#.\[]/.test(q) || q.includes('['))) {
        try {
          const direct = document.querySelector(q);
          if (direct) {
            const r = direct.getBoundingClientRect();
            if (r.width > 4 && r.height > 4) best = direct;
          }
        } catch { }
      }

      // 3. Semantic text / aria-label / placeholder / title match
      if (!best) {
        const candidates = Array.from(document.querySelectorAll(selectorPool));
        for (const el of candidates) {
          const r = el.getBoundingClientRect();
          if (r.width < 5 || r.height < 5 || r.bottom < 0 || r.right < 0) continue;
          const texts = [
            el.getAttribute('aria-label') || '',
            el.getAttribute('placeholder') || '',
            el.getAttribute('title') || '',
            el.getAttribute('name') || '',
            (el.innerText || '').slice(0, 120),
            el.value || ''
          ].map((s) => s.replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean);

          if (!qLow && modeName === 'fill_input') {
            best = el;
            break;
          }

          const cx = Math.min(1274, Math.max(4, Math.round(r.left + r.width / 2)));
          const cy = Math.min(794, Math.max(4, Math.round(r.top + r.height / 2)));
          const hitEl = document.elementFromPoint(cx, cy);
          if (hitEl && hitEl !== el && !el.contains(hitEl) && !hitEl.contains(el)) continue;

          const inModal = Boolean(el.closest('[role="dialog"], dialog, [aria-modal="true"]'));
          const zoneBonus = (inModal || (cy >= 88 && cx >= 225)) ? 18 : 0;

          const qTokens = qLow.split(/\s+/).filter((w) => w.length >= 2);
          for (const t of texts) {
            let sc = 0;
            if (t === qLow) sc = 100;
            else if (t.startsWith(qLow)) sc = 86;
            else if (t.includes(qLow)) sc = 74;
            else if (qLow.includes(t) && t.length >= 4) sc = 48;
            else if (qTokens.length >= 2) {
              const hitCount = qTokens.filter((tok) => t.includes(tok)).length;
              if (hitCount >= Math.ceil(qTokens.length * 0.6)) {
                sc = Math.round((hitCount / qTokens.length) * 72);
              }
            }
            if (sc > 0) sc += zoneBonus;
            if (sc > bestScore) {
              bestScore = sc;
              best = el;
            }
          }
        }
      }

      if (!best) return { found: false };
      best.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const rect = best.getBoundingClientRect();
      // Briefly highlight locked element on screen so human observer & precision check confirm exact target!
      try {
        const prevOutline = best.style.outline;
        const prevOffset = best.style.outlineOffset;
        best.style.outline = '2.5px solid #0890ff';
        best.style.outlineOffset = '2px';
        setTimeout(() => {
          try { best.style.outline = prevOutline; best.style.outlineOffset = prevOffset; } catch { }
        }, 420);
      } catch { }
      const anchorEl = best.tagName === 'A' ? best : best.closest?.('a');
      const resolvedHref = anchorEl?.href && /^https?:\/\//i.test(anchorEl.href) ? anchorEl.href : '';
      return {
        found: true,
        tag: best.tagName.toLowerCase(),
        label: (best.getAttribute('aria-label') || best.getAttribute('placeholder') || best.innerText || best.getAttribute('name') || '').replace(/\s+/g, ' ').trim().slice(0, 60),
        x: Math.min(1275, Math.max(5, Math.round(rect.left + rect.width / 2))),
        y: Math.min(795, Math.max(5, Math.round(rect.top + rect.height / 2))),
        isInput: best.tagName === 'INPUT' || best.tagName === 'TEXTAREA',
        href: resolvedHref
      };
    }, { modeName: mode, q: query, rNum: refNum });

    if (!matched.found) {
      const snap = await capturePersistentSnapshot(sess);
      return {
        ok: false,
        ...snap,
        error: `Element matching "${refNum !== null ? `ref=${refNum} / ` : ''}${query}" not found on current screen (${sess.url}). Pick a valid ref or label from interactiveElements.`
      };
    }

    emitAiCursor(sess, {
      botId,
      botName: botName || 'AI Employee',
      botColor,
      x: matched.x,
      y: matched.y,
      action: mode === 'fill_input' ? 'type' : 'click',
      label: mode === 'fill_input'
        ? `Mengetik "${String(text).slice(0, 28)}"`
        : `Mengklik "${matched.label || query || `ref#${refNum}`}"`
    });
    const urlBeforeClick = sess.page.url();
    await sess.page.mouse.move(matched.x, matched.y, { steps: 4 }).catch(() => { });
    await sess.page.mouse.click(matched.x, matched.y);
    await new Promise((r) => setTimeout(r, 60));

    if (mode === 'fill_input') {
      if (clearFirst && matched.isInput) {
        await sess.page.keyboard.down('Control');
        await sess.page.keyboard.press('a');
        await sess.page.keyboard.up('Control');
        await sess.page.keyboard.press('Backspace');
      }
      if (text) {
        await sess.page.keyboard.type(String(text).slice(0, 1500), { delay: 3 });
      }
      if (pressEnter) {
        await new Promise((r) => setTimeout(r, 40));
        await sess.page.keyboard.press('Enter');
      }
      await new Promise((r) => setTimeout(r, pressEnter ? 550 : 250));
    } else {
      await new Promise((r) => setTimeout(r, 380));
      if (matched.href && sess.page.url() === urlBeforeClick && matched.href !== urlBeforeClick && !matched.href.includes('google.com/search')) {
        const safe = await verifySafeExternalUrlWithDns(matched.href).catch(() => ({ ok: false }));
        if (safe.ok) {
          await sess.page.goto(safe.safeUrl, { waitUntil: 'domcontentloaded', timeout: 18000 }).catch(() => { });
          await new Promise((r) => setTimeout(r, 320));
        }
      }
    }

    const snap = await capturePersistentSnapshot(sess);
    const urlAfterClick = sess.page.url();
    return {
      ...snap,
      matchedElement: matched,
      pageChanged: urlAfterClick !== urlBeforeClick,
      urlBefore: formatDisplayUrl(urlBeforeClick),
      stepRecorded: {
        action: `browser.${mode}`,
        detail: mode === 'fill_input'
          ? `Fill "${matched.label || query}" with "${String(text).slice(0, 35)}"`
          : `Click element "${matched.label || query}" at (${matched.x}, ${matched.y})`
      }
    };
  } finally {
    sess.busy = false;
  }
}

/**
 * Checks which real web apps currently have an active authenticated session cookie
 * inside the user's persistent Cloud Computer profile (checks ONLY cookie domain/name, NEVER values!).
 */
export async function getCloudBrowserAppSessions(ownerKey) {
  const safeOwner = String(ownerKey || 'guest_office').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const sess = persistentBrowsers.get(safeOwner);
  const empty = {
    vmRunning: false,
    google_workspace: false,
    canva: false,
    instagram: false,
    notion: false,
    github: false,
    figma: false
  };
  if (!sess || !isBrowserAlive(sess.browser) || !sess.page || sess.page.isClosed()) {
    return empty;
  }

  try {
    const tmpCdp = await sess.page.createCDPSession();
    const { cookies = [] } = await tmpCdp.send('Network.getAllCookies');
    await tmpCdp.detach().catch(() => { });

    const hasCookie = (domainSub, names) => cookies.some((c) => {
      const d = String(c.domain || '').toLowerCase();
      return d.includes(domainSub) && names.includes(c.name);
    });

    return {
      vmRunning: true,
      google_workspace: hasCookie('google.com', ['SID', '__Secure-1PSID', '__Secure-3PSID']),
      canva: hasCookie('canva.com', ['cat', 'uas']),
      instagram: hasCookie('instagram.com', ['sessionid']),
      notion: hasCookie('notion.so', ['token_v2']),
      github: hasCookie('github.com', ['user_session']),
      figma: hasCookie('figma.com', ['__Host-figma.authn'])
    };
  } catch {
    return { ...empty, vmRunning: true };
  }
}

export async function persistentBrowserInteract({ ownerKey, url = '', action = 'click', x = 640, y = 400, text = '', key = '', deltaY = 480, pressEnter = false, botId = '', botName = '', botColor = '' }) {
  if (!SERVER_BROWSER_VM_ENABLED) {
    return url ? clientOffloadFetchPage(ownerKey, url, '') : (clientOffloadSessions.get(ownerKey) || clientOffloadFetchPage(ownerKey, 'desktop://home', ''));
  }
  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    if (botId) await ensureBotTab(sess, { botId, botName, botColor, forceNewTab: false });
    if (url && sess.page.url() === 'about:blank') {
      const safe = await verifySafeExternalUrlWithDns(url);
      if (safe.ok) {
        await sess.page.goto(safe.safeUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => { });
        await new Promise((r) => setTimeout(r, 700));
      }
    }

    let stepDetail = '';
    if (action === 'click') {
      const cx = Math.min(1275, Math.max(5, Math.round(Number(x) || 640)));
      const cy = Math.min(795, Math.max(5, Math.round(Number(y) || 400)));
      emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: cx, y: cy, action: 'click', label: `Mengklik (${cx}, ${cy})` });
      await sess.page.mouse.move(cx, cy, { steps: 10 }).catch(() => { });
      await sess.page.mouse.click(cx, cy);
      await new Promise((r) => setTimeout(r, 950));
      stepDetail = `Click (${cx}, ${cy}) on ${sess.page.url()}`;
    } else if (action === 'type') {
      if (x !== undefined && y !== undefined && x !== null && y !== null) {
        const cx = Math.min(1275, Math.max(5, Math.round(Number(x))));
        const cy = Math.min(795, Math.max(5, Math.round(Number(y))));
        emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: cx, y: cy, action: 'type', label: `Mengetik "${String(text).slice(0, 30)}"` });
        await sess.page.mouse.move(cx, cy, { steps: 8 }).catch(() => { });
        await sess.page.mouse.click(cx, cy);
        await new Promise((r) => setTimeout(r, 200));
      } else {
        emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: 640, y: 400, action: 'type', label: `Mengetik "${String(text).slice(0, 30)}"` });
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
      emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: 640, y: 400, action: 'type', label: `Menekan tombol ${k}` });
      await sess.page.keyboard.press(k);
      await new Promise((r) => setTimeout(r, 600));
      stepDetail = `Press key ${k}`;
    } else if (action === 'scroll') {
      const dy = Math.min(2000, Math.max(-2000, Math.round(Number(deltaY) || 480)));
      emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: 640, y: dy > 0 ? 540 : 240, action: 'scroll', label: `Scroll layar ke ${dy > 0 ? 'bawah' : 'atas'}` });
      await sess.page.evaluate((d) => window.scrollBy({ top: d, behavior: 'smooth' }), dy);
      await new Promise((r) => setTimeout(r, 550));
      stepDetail = `Scroll ${dy}px`;
    } else if (action === 'back') {
      await sess.page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => { });
      await new Promise((r) => setTimeout(r, 700));
      stepDetail = 'Navigate Back';
    } else if (action === 'reload') {
      await sess.page.reload({ waitUntil: 'domcontentloaded', timeout: 12000 }).catch(() => { });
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

/**
 * 🔐 ZERO-TOKEN BANK SANDI AUTO-LOGIN
 * Fills username/email and password directly on the Cloud Computer page from the user's
 * AES-256-GCM encrypted vault WITHOUT ever exposing the raw password to the LLM!
 */
export async function persistentBrowserVaultLogin({
  ownerKey,
  username,
  password,
  siteName = '',
  loginUrl = '',
  botId = '',
  botName = '',
  botColor = ''
}) {
  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  try {
    if (loginUrl && /^https?:\/\//i.test(loginUrl)) {
      const cur = (sess.page.url() || '').toLowerCase();
      if (cur === 'about:blank' || cur.includes('desktop://home')) {
        await sess.page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 18000 }).catch(() => { });
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    emitAiCursor(sess, { botId, botName: botName || 'AI Employee', botColor, x: 540, y: 320, action: 'type', label: `🔐 Bank Sandi: Login ${siteName || 'akun'}` });

    // Step 1: Locate & fill email/username input if visible
    const userField = await sess.page.evaluate(() => {
      const sels = [
        'input[type="email"]',
        'input[autocomplete="username"]',
        'input[name*="email" i]',
        'input[name*="user" i]',
        'input[name*="login" i]',
        'input[name*="identifier" i]',
        'input[id*="email" i]',
        'input[id*="user" i]',
        'input[type="text"]'
      ];
      for (const s of sels) {
        const els = document.querySelectorAll(s);
        for (const el of els) {
          const r = el.getBoundingClientRect();
          if (r.width > 60 && r.height > 18 && r.top >= 0 && r.top < 780) {
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
          }
        }
      }
      return null;
    }).catch(() => null);

    if (userField && username) {
      await sess.page.mouse.move(userField.x, userField.y, { steps: 4 }).catch(() => { });
      await sess.page.mouse.click(userField.x, userField.y).catch(() => { });
      await sess.page.keyboard.down('Control');
      await sess.page.keyboard.press('a');
      await sess.page.keyboard.up('Control');
      await sess.page.keyboard.press('Backspace');
      await sess.page.keyboard.type(String(username), { delay: 4 });
      await new Promise((r) => setTimeout(r, 150));
    }

    // Check if password field is already visible; if not (2-step login like Google/Canva), press Enter / click Next!
    const findPassField = async () => sess.page.evaluate(() => {
      const els = document.querySelectorAll('input[type="password"], input[autocomplete="current-password"]');
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.width > 60 && r.height > 18 && r.top >= 0 && r.top < 780) {
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }
      }
      return null;
    }).catch(() => null);

    let passField = await findPassField();
    if (!passField && userField) {
      await sess.page.keyboard.press('Enter').catch(() => { });
      await new Promise((r) => setTimeout(r, 1400));
      passField = await findPassField();
    }

    let filledPassword = false;
    if (passField && password) {
      await sess.page.mouse.move(passField.x, passField.y, { steps: 4 }).catch(() => { });
      await sess.page.mouse.click(passField.x, passField.y).catch(() => { });
      await sess.page.keyboard.down('Control');
      await sess.page.keyboard.press('a');
      await sess.page.keyboard.up('Control');
      await sess.page.keyboard.press('Backspace');
      await sess.page.keyboard.type(String(password), { delay: 4 });
      await new Promise((r) => setTimeout(r, 120));
      await sess.page.keyboard.press('Enter').catch(() => { });
      filledPassword = true;
      await new Promise((r) => setTimeout(r, 1400));
    }

    const snap = await capturePersistentSnapshot(sess);
    return {
      ...snap,
      vaultUsed: true,
      filledUsername: Boolean(userField),
      filledPassword,
      stepRecorded: {
        action: 'browser.vault_login',
        detail: `Bank Sandi auto-login for ${siteName || 'account'} (user:${Boolean(userField)}, pass:${filledPassword})`
      }
    };
  } finally {
    sess.busy = false;
  }
}

/**
 * 📩 ZERO-TOKEN AUTONOMOUS OTP HELPER (Sub-Agent Gmail Reader)
 * Opens a helper tab to the user's logged-in Gmail inbox, reads the latest 4-8 digit OTP code
 * matching serviceHint (e.g. Canva, Google, Facebook, Instagram), closes the helper tab,
 * and automatically types the OTP into any visible verification input on the active login tab!
 */
export async function persistentBrowserReadGmailOtp({
  ownerKey,
  serviceHint = '',
  botId = '',
  botName = 'Asisten OTP',
  botColor = '#10b981'
}) {
  const sess = await ensurePersistentSession(ownerKey);
  sess.busy = true;
  const originalPage = sess.page;
  let mailPage = null;
  try {
    broadcastOfficeActivity(ownerKey, {
      kind: 'delegating',
      botId,
      botName: botName || 'Asisten OTP',
      botColor,
      message: `🔐 Asisten OTP membuka Gmail untuk membaca kode verifikasi ${serviceHint || 'login'}...`
    });

    mailPage = await sess.browser.newPage();
    await mailPage.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    await mailPage.goto('https://mail.google.com/mail/u/0/#inbox', { waitUntil: 'domcontentloaded', timeout: 18000 }).catch(() => { });
    await new Promise((r) => setTimeout(r, 1600));

    const mailUrl = (mailPage.url() || '').toLowerCase();
    if (mailUrl.includes('accounts.google.com') || mailUrl.includes('/signin')) {
      return {
        ok: false,
        needsGmailLogin: true,
        error: 'Gmail belum login di Cloud Computer. Simpan akun Google di Bank Sandi atau login Gmail 1x di layar Cloud Computer agar Asisten OTP bisa membaca kode otomatis.'
      };
    }

    // Scan top inbox rows for matching serviceHint + OTP code in subject/snippet, or click top matching email
    const hintLow = String(serviceHint || '').toLowerCase().trim();
    const extracted = await mailPage.evaluate((hint) => {
      const rows = Array.from(document.querySelectorAll('tr.zA')).slice(0, 10);
      const otpRe = /\b(\d{4,8})\b/;
      for (const row of rows) {
        const txt = (row.innerText || '').replace(/\s+/g, ' ').trim();
        const low = txt.toLowerCase();
        if (hint && !low.includes(hint) && !low.includes('kode') && !low.includes('code') && !low.includes('verif') && !low.includes('otp')) {
          continue;
        }
        const m = txt.match(otpRe);
        if (m) {
          return { otp: m[1], preview: txt.slice(0, 140), clicked: false };
        }
      }
      // Click first matching row so we can read full email body
      for (const row of rows) {
        const low = (row.innerText || '').toLowerCase();
        if (!hint || low.includes(hint) || low.includes('kode') || low.includes('code') || low.includes('verif') || low.includes('otp')) {
          row.click();
          return { otp: null, preview: (row.innerText || '').slice(0, 120), clicked: true };
        }
      }
      return { otp: null, preview: '', clicked: false };
    }, hintLow).catch(() => ({ otp: null, preview: '', clicked: false }));

    let otpCode = extracted.otp;
    if (!otpCode && extracted.clicked) {
      await new Promise((r) => setTimeout(r, 1100));
      otpCode = await mailPage.evaluate(() => {
        const bodyTxt = (document.querySelector('div.a3s, div[role="main"]')?.innerText || document.body?.innerText || '').replace(/\s+/g, ' ');
        // Prefer 6-digit codes first, then 4-8 digits near OTP/code/verification words
        const near = bodyTxt.match(/(?:code|kode|otp|verifikasi|verification|pin)[^0-9]{0,35}(\d{4,8})\b/i);
        if (near) return near[1];
        const six = bodyTxt.match(/\b(\d{6})\b/);
        return six ? six[1] : null;
      }).catch(() => null);
    }

    try { await mailPage.close(); } catch { }
    mailPage = null;

    if (!otpCode) {
      return {
        ok: false,
        error: `Belum ditemukan email kode OTP terbaru untuk "${serviceHint || 'login'}" di inbox Gmail.`
      };
    }

    // Switch back to Leader's login page & auto-fill OTP if an OTP input is visible!
    if (originalPage && !originalPage.isClosed()) {
      sess.page = originalPage;
      await originalPage.bringToFront().catch(() => { });
      const otpInput = await originalPage.evaluate(() => {
        const sels = [
          'input[autocomplete="one-time-code"]',
          'input[name*="otp" i]',
          'input[name*="code" i]',
          'input[name*="pin" i]',
          'input[placeholder*="kode" i]',
          'input[placeholder*="code" i]',
          'input[inputmode="numeric"]',
          'input[type="tel"]',
          'input[type="text"]'
        ];
        for (const s of sels) {
          const el = document.querySelector(s);
          if (el) {
            const r = el.getBoundingClientRect();
            if (r.width > 24 && r.height > 18 && r.top >= 0 && r.top < 780) {
              return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
            }
          }
        }
        return null;
      }).catch(() => null);

      if (otpInput) {
        emitAiCursor(sess, { botId, botName: 'Asisten OTP → Leader', botColor, x: otpInput.x, y: otpInput.y, action: 'type', label: `Mengisi OTP ${otpCode}` });
        await originalPage.mouse.click(otpInput.x, otpInput.y).catch(() => { });
        await originalPage.keyboard.type(String(otpCode), { delay: 10 });
        await new Promise((r) => setTimeout(r, 150));
        await originalPage.keyboard.press('Enter').catch(() => { });
        await new Promise((r) => setTimeout(r, 1200));
      }
    }

    const snap = await capturePersistentSnapshot(sess);
    return {
      ...snap,
      ok: true,
      otp: otpCode,
      service: serviceHint || 'login',
      stepRecorded: { action: 'browser.gmail_otp', detail: `Asisten OTP membaca & mengisi kode verifikasi (${serviceHint || 'login'})` }
    };
  } finally {
    if (mailPage && !mailPage.isClosed()) {
      try { await mailPage.close(); } catch { }
    }
    if (originalPage && !originalPage.isClosed()) {
      sess.page = originalPage;
    }
    sess.busy = false;
  }
}

export default {
  OFFICIAL_OAUTH_MCP_APPS,
  CLOUD_APP_SHORTCUTS,
  renderCloudDesktopHomeHtml,
  getOAuthStateStatus,
  startUniversalMcpOAuth,
  completeUniversalMcpOAuthCallback,
  startGoogleWorkspaceOAuth,
  completeGoogleWorkspaceOAuth,
  executeGoogleWorkspaceApi,
  getPersistentBrowserState,
  getLiveOpenTabs,
  getCloudBrowserAppSessions,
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
  subscribeCloudScreencast,
  prewarmCloudDesktop,
  sendCloudInput,
  broadcastOfficeActivity,
  subscribeOfficeActivityStream
};
