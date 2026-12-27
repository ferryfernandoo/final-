import express from 'express';
import path from 'path';
import fs from 'fs';
import fetch from 'node-fetch';
import JSZip from 'jszip';
import agentSandboxService, { DEFAULT_SKILL_MD, extractSequentialActions, getRelevantDeliverables, patchFile, grepSearch, rollbackFile, trimObservation, killSessionProcesses } from '../services/agentSandboxService.js';
import agentScreenshotService from '../services/agentScreenshotService.js';
import agentMemoryService from '../services/agentMemoryService.js';
import accountMemoryService from '../services/accountMemoryService.js';
import crypto from 'crypto';
import db, { agentSessionDb, agentMessageDb } from '../database.js';
import {
  dispatchFreeLlmRequest,
  apiProxyService
} from '../apiProxyService.js';
import webSearchService from '../webSearchService.js';
import agentSkillService from '../services/agentSkillService.js';
import browserAgentService from '../services/browserAgentService.js';
import { verifySafeExternalUrlWithDns } from '../aiCyberSecurityShield.js';
import roomWorkspaceService from '../services/roomWorkspaceService.js';
import sessionContextIndexService from '../services/sessionContextIndexService.js';
import codexClaudeEngine from '../services/codexClaudeEngineService.js';
import helpCenterGuideService from '../services/helpCenterGuideService.js';

function escapeXml(unsafe) {
  if (!unsafe) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const AGENT_BLOCK_TAGS = 'think|thought|thinking|reasoning|plan|update_plan|todo_write|internal|scratchpad|write_file|subagent_file|edit_file|patch_file|apply_patch|multi_edit|delete_file|remove_file|run_command|command|terminal|execute_code|run_code|spawn_subagent|parallel_subagents|action_pill|SUBAGENT_PLAN|SUBAGENT_COT|SUBAGENT_FILE|SUBAGENT_SUMMARY';
const AGENT_INLINE_TAGS = 'check_file|verify_file|test_file|send_file|deliver_file|read_file|list_files|glob_files|grep_search|read_skill|search_skill|read_help|help_guide|search_web|deep_search|browse_web|fetch_url|http_request|install_package|checkpoint|rewind_checkpoint|review_changes|screenshot|preview|zip_project|unzip_file|ask_user|clarify_user';

export function sanitizeAgentFinalAnswer(raw = '') {
  if (!raw || typeof raw !== 'string') return '';
  const pairedBlockRe = new RegExp(`<(${AGENT_BLOCK_TAGS})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, 'gi');
  const unclosedBlockRe = new RegExp(`<(${AGENT_BLOCK_TAGS})\\b[^>]*>[\\s\\S]*$`, 'gi');
  const orphanClosingRe = new RegExp(`<\\/(?:${AGENT_BLOCK_TAGS}|${AGENT_INLINE_TAGS})\\b[^>]*>`, 'gi');
  const pairedInlineRe = new RegExp(`<(${AGENT_INLINE_TAGS})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, 'gi');
  const selfClosingInlineRe = new RegExp(`<\\/?(?:${AGENT_INLINE_TAGS})\\b[^>]*\\/?>`, 'gi');

  let cleaned = raw
    // Strip markdown fences that ONLY wrap raw XML tool tags or patches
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
    .replace(/\((?:do|do_search)\)\s*/gi, '')
    .replace(/^(?:[-*•]\s*)?(?:✅|📊|🚀)?\s*\*{0,2}Status:?\*{0,2}\s*Konfirmasi[^\n]*\n?/gim, '')
    .replace(/^(?:Seluruh\s+tugas\s+berhasil\s+dieksekusi|Tugas\s+berhasil\s+dieksekusi|Konfirmasi\s+pengerjaan\s+tuntas)[^\n]*\n?/gim, '')
    .replace(/```(?:xml|html|bash|sh|diff|patch)?\s*```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned;
}

const router = express.Router();


// ============================================================================
// 🔒 SANDBOX OWNERSHIP GUARD, 128-BIT CSPRNG SESSION ID & HMAC SIGNED URLS
// Prevents IDOR (OWASP Broken Access Control) across all /api/agent/* endpoints
// ============================================================================
let _sandboxHmacSecret = null;
function getSandboxHmacSecret() {
  if (_sandboxHmacSecret) return _sandboxHmacSecret;
  if (process.env.SANDBOX_HMAC_SECRET && process.env.SANDBOX_HMAC_SECRET.length >= 32) {
    _sandboxHmacSecret = process.env.SANDBOX_HMAC_SECRET;
    return _sandboxHmacSecret;
  }
  try {
    db.exec("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)");
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'sandbox_hmac_secret'").get();
    if (row?.value && row.value.length >= 64) {
      _sandboxHmacSecret = row.value;
      return _sandboxHmacSecret;
    }
    const fresh = crypto.randomBytes(48).toString('hex');
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('sandbox_hmac_secret', ?)").run(fresh);
    _sandboxHmacSecret = fresh;
    return _sandboxHmacSecret;
  } catch {
    _sandboxHmacSecret = crypto.randomBytes(48).toString('hex');
    return _sandboxHmacSecret;
  }
}

export function generateSecureAgentSessionId(prefix = 'agent') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(16).toString('hex')}`;
}

export function signSandboxAccessToken(sessionId) {
  if (!sessionId) return '';
  return crypto
    .createHmac('sha256', getSandboxHmacSecret())
    .update(`dpn-sbx-v1:${String(sessionId)}`)
    .digest('hex')
    .slice(0, 32);
}

export function verifySandboxAccessToken(sessionId, candidateSig) {
  if (!sessionId || !candidateSig || typeof candidateSig !== 'string') return false;
  const expected = signSandboxAccessToken(sessionId);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(candidateSig).trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getCallerIdentities(req) {
  const authUserId = (req.isAuthenticated && req.isAuthenticated() && req.user?.id)
    ? String(req.user.id).trim()
    : String(req.user?.id || req.session?.userId || '').trim();
  const headerDevice = String(req.headers['x-device-id'] || '').trim();
  const queryDevice = String(req.query?.deviceId || '').trim();
  const deviceId = headerDevice || queryDevice;
  const ids = new Set();
  if (authUserId) ids.add(authUserId);
  if (deviceId && deviceId.length >= 8) {
    ids.add(deviceId);
    ids.add(`guest_${deviceId}`);
  }
  return { authUserId, deviceId, ids };
}

export function bindSandboxOwner(sessionId, ownerId, extraDeviceId = '') {
  if (!sessionId || !ownerId) return;
  try {
    const dir = agentSandboxService.getSandboxDir(sessionId);
    const ownerFile = path.join(dir, '_owner.json');
    let existing = { owners: [] };
    if (fs.existsSync(ownerFile)) {
      try { existing = JSON.parse(fs.readFileSync(ownerFile, 'utf8')) || { owners: [] }; } catch { }
    }
    const owners = new Set(Array.isArray(existing.owners) ? existing.owners.filter(Boolean) : []);
    owners.add(String(ownerId).trim());
    if (extraDeviceId && String(extraDeviceId).trim().length >= 8) {
      owners.add(String(extraDeviceId).trim());
    }
    fs.writeFileSync(ownerFile, JSON.stringify({
      sessionId: String(sessionId),
      owners: Array.from(owners),
      createdAt: existing.createdAt || Date.now(),
      updatedAt: Date.now()
    }), 'utf8');
  } catch { }
}

function lookupSandboxOwners(sessionId) {
  const owners = new Set();
  let exists = false;
  if (!sessionId) return { exists: false, owners };
  const cleanSid = String(sessionId).trim();

  // 1) Check _owner.json in existing sandbox folder (WITHOUT auto-creating a folder!)
  try {
    const sandboxRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'temp-files', 'sandbox');
    const candidateDir = path.resolve(sandboxRoot, cleanSid.replace(/[^a-zA-Z0-9_-]/g, '_'));
    if (candidateDir.startsWith(sandboxRoot + path.sep) && fs.existsSync(candidateDir)) {
      exists = true;
      const ownerFile = path.join(candidateDir, '_owner.json');
      if (fs.existsSync(ownerFile)) {
        const parsed = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
        for (const o of (parsed?.owners || [])) {
          if (o) owners.add(String(o).trim());
        }
      }
    }
  } catch { }

  // 2) Check agent_sessions DB
  try {
    const row = db.prepare('SELECT userId FROM agent_sessions WHERE id = ?').get(cleanSid);
    if (row) {
      exists = true;
      if (row.userId) owners.add(String(row.userId).trim());
    }
  } catch { }

  // 3) Check chat_sessions / chat_jobs (for room_<chatSessionId> sandboxes spawned by Chatbot)
  const chatSid = cleanSid.startsWith('room_') ? cleanSid.slice(5) : cleanSid;
  try {
    const crow = db.prepare('SELECT userId FROM chat_sessions WHERE id = ?').get(chatSid);
    if (crow) {
      exists = true;
      if (crow.userId) owners.add(String(crow.userId).trim());
    }
  } catch { }
  try {
    const jrow = db.prepare('SELECT userId, deviceId FROM chat_jobs WHERE sessionId = ? ORDER BY createdAt DESC LIMIT 1').get(chatSid);
    if (jrow) {
      exists = true;
      if (jrow.userId) owners.add(String(jrow.userId).trim());
      if (jrow.deviceId) owners.add(String(jrow.deviceId).trim());
    }
  } catch { }

  return { exists, owners };
}

function requireSandboxOwnership(req, res, sessionId, { allowSignedRead = false, allowCreate = false, sendTextError = false } = {}) {
  const deny = (status, msg) => {
    if (sendTextError) res.status(status).send(msg);
    else res.status(status).json({ success: false, error: msg });
    return false;
  };
  if (!sessionId || typeof sessionId !== 'string') {
    return deny(400, 'sessionId diperlukan');
  }
  if (allowSignedRead && verifySandboxAccessToken(sessionId, req.query?.sig)) {
    return true;
  }
  const { authUserId, deviceId, ids } = getCallerIdentities(req);
  const { exists, owners } = lookupSandboxOwners(sessionId);

  if (!exists) {
    if (allowCreate) {
      const primaryOwner = authUserId || (deviceId && deviceId.length >= 8 ? deviceId : '');
      if (!primaryOwner) {
        return deny(401, 'Autentikasi atau identitas perangkat diperlukan untuk membuat sesi sandbox.');
      }
      bindSandboxOwner(sessionId, primaryOwner, deviceId);
      return true;
    }
    return deny(404, 'Sesi sandbox tidak ditemukan.');
  }

  // Session exists: MUST have a bound owner and match one of the caller's verified identities
  if (owners.size === 0) {
    return deny(403, 'Akses ditolak: Kepemilikan sesi sandbox tidak terverifikasi.');
  }
  for (const callerId of ids) {
    if (owners.has(callerId)) return true;
  }
  return deny(403, 'Akses ditolak: Sesi sandbox ini bukan milik Anda.');
}

function getUserId(req) {
  if (req.isAuthenticated && req.isAuthenticated()) {
    return req.user.id;
  }
  return req.user?.id || req.session?.userId || req.headers['x-device-id'] || 'guest_agent_user';
}

// ============================================================================
// 1. SESSIONS MANAGEMENT
// ============================================================================

// GET /api/agent/sessions - List all agent sessions for user
router.get('/sessions', (req, res) => {
  try {
    const userId = getUserId(req);
    const sessions = agentSessionDb.findByUser(userId);
    res.json({ success: true, sessions });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error listing sessions:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/agent/sessions - Create new agent session
router.post('/sessions', (req, res) => {
  try {
    const userId = getUserId(req);
    const rawClientId = String(req.body.id || '').trim();
    const isStrongId = /^agent_\d+_[a-f0-9]{24,64}$/i.test(rawClientId);
    const id = isStrongId ? rawClientId : generateSecureAgentSessionId('agent');
    if (lookupSandboxOwners(id).exists) {
      return res.status(409).json({ success: false, error: 'Session ID sudah digunakan.' });
    }
    const title = req.body.title || 'Tugas Otonom AI';

    const session = agentSessionDb.create(id, userId, title);
    agentSandboxService.getSandboxDir(id);
    bindSandboxOwner(id, userId, req.headers['x-device-id'] || '');

    res.json({ success: true, session });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error creating session:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/agent/sessions/:sessionId - Delete agent session
router.delete('/sessions/:sessionId', (req, res) => {
  try {
    const userId = getUserId(req);
    const { sessionId } = req.params;
    if (!requireSandboxOwnership(req, res, sessionId)) return;

    agentSessionDb.delete(sessionId, userId);
    // Clean up sandbox files
    try {
      const dir = agentSandboxService.getSandboxDir(sessionId);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch (_cleanupErr) { }

    res.json({ success: true });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error deleting session:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================================
// 2. MESSAGES & CHAIN-OF-WORK
// ============================================================================

// GET /api/agent/messages - Get messages with chain of work for a session
router.get('/messages', (req, res) => {
  try {
    const { sessionId } = req.query;
    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const messages = agentMessageDb.findBySession(sessionId);
    res.json({ success: true, messages });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error fetching messages:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================================
// 3. SANDBOX FILES & PREVIEW
// ============================================================================

// GET /api/agent/files - List files in sandbox
router.get('/files', (req, res) => {
  try {
    const { sessionId } = req.query;
    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const files = agentSandboxService.listFiles(sessionId);
    res.json({ success: true, files });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error listing files:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/agent/file/write - Write/edit a file in sandbox
router.post('/file/write', (req, res) => {
  try {
    const { sessionId, path: filePath, content } = req.body;
    if (!sessionId || !filePath) {
      return res.status(400).json({ success: false, error: 'sessionId dan path diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const file = agentSandboxService.writeFile(sessionId, filePath, content);
    const files = agentSandboxService.listFiles(sessionId);
    res.json({ success: true, file, files });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error writing file:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/agent/file/read - Read file content
router.get('/file/read', (req, res) => {
  try {
    const { sessionId, path: filePath } = req.query;
    if (!sessionId || !filePath) {
      return res.status(400).json({ success: false, error: 'sessionId dan path diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const content = agentSandboxService.readFile(sessionId, filePath);
    res.json({ success: true, content });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error reading file:', err);
    res.status(404).json({ success: false, error: err.message });
  }
});

// DELETE /api/agent/file - Delete file from sandbox
router.delete('/file', (req, res) => {
  try {
    const { sessionId, path: filePath } = req.body;
    if (!sessionId || !filePath) {
      return res.status(400).json({ success: false, error: 'sessionId dan path diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    agentSandboxService.deleteFile(sessionId, filePath);
    const files = agentSandboxService.listFiles(sessionId);
    res.json({ success: true, files });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error deleting file:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

const SANDBOX_MIME_MAP = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.jsx': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.py': 'text/x-python; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.sql': 'application/sql; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function sendSandboxDownloadFile(res, fullPath, requestedName) {
  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ success: false, error: 'File tidak ditemukan di sandbox' });
  }
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    return res.status(400).json({ success: false, error: 'Target bukan berkas yang dapat diunduh' });
  }
  const rawBase = path.basename(requestedName || fullPath);
  const safeName = rawBase.replace(/[\r\n\0"<>:|?*\\/]/g, '_') || 'download';
  const ext = path.extname(safeName).toLowerCase();
  const contentType = SANDBOX_MIME_MAP[ext] || 'application/octet-stream';
  const encodedName = encodeURIComponent(safeName);

  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"; filename*=UTF-8''${encodedName}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
  return res.sendFile(path.resolve(fullPath));
}

// GET /api/agent/file/download - Direct file download for individual created files
router.get('/file/download', (req, res) => {
  try {
    const { sessionId, path: relativePath } = req.query;
    if (!sessionId || !relativePath) {
      return res.status(400).json({ success: false, error: 'sessionId dan path diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId, { allowSignedRead: true })) return;
    const fullPath = agentSandboxService.safeResolvePath(sessionId, relativePath);
    return sendSandboxDownloadFile(res, fullPath, path.basename(fullPath));
  } catch (err) {
    console.error('[AGENT_ROUTES] Download error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/agent/file/raw - Inline raw file display (for images, charts, and preview)
router.get('/file/raw', (req, res) => {
  try {
    const { sessionId, path: relativePath } = req.query;
    if (!sessionId || !relativePath) {
      return res.status(400).send('sessionId dan path diperlukan');
    }
    if (!requireSandboxOwnership(req, res, sessionId, { allowSignedRead: true, sendTextError: true })) return;
    const fullPath = agentSandboxService.safeResolvePath(sessionId, relativePath);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).send('File tidak ditemukan di sandbox');
    }
    res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-modals');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(fullPath);
  } catch (err) {
    console.error('[AGENT_ROUTES] Raw file error:', err);
    res.status(500).send(err.message);
  }
});

// GET /api/agent/download-zip - Bundle all files in sandbox into a ZIP
router.get('/download-zip', async (req, res) => {
  try {
    const { sessionId } = req.query;
    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId, { allowSignedRead: true })) return;
    const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
    if (userId) bindSandboxOwner(sessionId, userId);
    const allFiles = agentSandboxService.listFiles(sessionId);
    const userFiles = allFiles.filter(
      (f) => f.name !== 'SKILL.md' && f.name !== 'CLAUDE.md' && !f.name.startsWith('_runner_temp') && !f.path.includes('__pycache__') && f.ext !== 'pyc'
    );
    const filesToZip = userFiles.length > 0 ? userFiles : allFiles.filter((f) => !f.name.startsWith('_runner_temp'));

    const zip = new JSZip();
    let addedCount = 0;
    for (const f of filesToZip) {
      const fullPath = path.join(sandboxDir, f.path);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        zip.file(f.path, fs.readFileSync(fullPath));
        addedCount++;
      }
    }

    if (addedCount === 0) {
      return res.status(404).json({ success: false, error: 'Belum ada berkas di sandbox untuk diunduh' });
    }

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const zipName = `deepernova-project-${String(sessionId).slice(-6)}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"; filename*=UTF-8''${encodeURIComponent(zipName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
    res.send(zipBuffer);
  } catch (err) {
    console.error('[AGENT_ROUTES] Download zip error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * Save a text or base64 file into a session sandbox and auto-extract .zip archives safely.
 */
async function saveBufferOrContentToSandbox(sessionId, filename, { content, base64, extractZip = true } = {}) {
  const cleanName = String(filename || 'upload.bin').replace(/^[/\\]+/, '');
  let fileBuffer;
  if (base64) {
    fileBuffer = Buffer.from(base64, 'base64');
  } else {
    fileBuffer = Buffer.from(content || '', 'utf8');
  }
  const targetPath = agentSandboxService.safeResolvePath(sessionId, cleanName);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, fileBuffer);

  let zipMeta = null;
  if (extractZip !== false && cleanName.toLowerCase().endsWith('.zip')) {
    try {
      zipMeta = await agentSandboxService.extractZipIntoSandbox(sessionId, cleanName, '.');
    } catch (unzipErr) {
      console.warn('[AGENT_ROUTES] Auto-unzip warning:', unzipErr.message);
    }
  }
  return { cleanName, zipMeta };
}

/**
 * Sync one or more chatbot/client uploaded files into the target session sandbox.
 */
export async function attachUploadedFilesToSandbox(sessionId, attachedFiles = []) {
  if (!sessionId || !Array.isArray(attachedFiles) || attachedFiles.length === 0) return [];
  agentSandboxService.getSandboxDir(sessionId);
  const results = [];
  for (const item of attachedFiles) {
    if (!item || !item.name) continue;
    try {
      const saved = await saveBufferOrContentToSandbox(sessionId, item.name, {
        content: item.content,
        base64: item.base64,
        extractZip: item.extractZip !== false
      });
      results.push(saved);
    } catch (err) {
      console.warn(`[AGENT_ROUTES] Failed syncing attachment '${item.name}':`, err.message);
    }
  }
  return results;
}

// POST /api/agent/upload - Upload user file (auto-extracting .zip archives) to sandbox session
router.post('/upload', async (req, res) => {
  try {
    const { sessionId, filename, content, base64, extractZip = true } = req.body;
    if (!sessionId || !filename) {
      return res.status(400).json({ success: false, error: 'sessionId dan filename diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const { zipMeta } = await saveBufferOrContentToSandbox(sessionId, filename, { content, base64, extractZip });

    const files = agentSandboxService.listFiles(sessionId);
    res.json({
      success: true,
      files,
      filename,
      ...(zipMeta ? {
        isZip: true,
        extractedCount: zipMeta.extractedCount,
        extractedFiles: zipMeta.extractedFiles.map(f => f.path),
        rootFolderHint: zipMeta.rootFolderHint
      } : {})
    });
  } catch (err) {
    console.error('[AGENT_ROUTES] Upload error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/agent/execute - Run code or terminal command in sandbox
router.post('/execute', async (req, res) => {
  try {
    const { sessionId, language, code, command, timeoutMs, task } = req.body;
    const actualUserId = getUserId(req);

    // Support high-level async task initialization (strictly bound to caller identity)
    if (task && !code && !command) {
      let actualSessionId = sessionId;
      if (actualSessionId) {
        if (!requireSandboxOwnership(req, res, actualSessionId, { allowCreate: true })) return;
      } else {
        actualSessionId = generateSecureAgentSessionId('agent');
      }
      agentSessionDb.create(actualSessionId, actualUserId, task.slice(0, 45));
      agentSandboxService.getSandboxDir(actualSessionId);
      bindSandboxOwner(actualSessionId, actualUserId, req.headers['x-device-id'] || '');

      const files = agentSandboxService.listFiles(actualSessionId);
      const docFile = files.find(f => ['docx', 'pptx', 'xlsx', 'pdf'].includes(f.ext));
      const sig = signSandboxAccessToken(actualSessionId);

      return res.json({
        success: true,
        sessionId: actualSessionId,
        fileName: docFile ? docFile.name : null,
        downloadUrl: docFile ? `/api/agent/download/${encodeURIComponent(actualSessionId)}/${encodeURIComponent(docFile.name)}?sig=${sig}` : null,
        files: files
      });
    }

    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const result = await agentSandboxService.executeInSandbox(sessionId, {
      language: language || 'node',
      code: code || '',
      command: command || '',
      timeoutMs: timeoutMs || 15000
    });
    res.json({ success: true, result });
  } catch (err) {
    console.error('[AGENT_ROUTES] Error executing code:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/agent/download/:sessionId/:fileName - Direct download generated deliverable from sandbox
router.get('/download/:sessionId/:fileName', (req, res) => {
  try {
    const { sessionId, fileName } = req.params;
    if (!requireSandboxOwnership(req, res, sessionId, { allowSignedRead: true })) return;
    const filePath = agentSandboxService.safeResolvePath(sessionId, fileName);
    return sendSandboxDownloadFile(res, filePath, fileName);
  } catch (err) {
    console.error('[AGENT_ROUTES] Download error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/agent/preview/:sessionId/* - Live render HTML/CSS/JS web project from sandbox
router.get('/preview/:sessionId/*', (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!requireSandboxOwnership(req, res, sessionId, { allowSignedRead: true, sendTextError: true })) return;
    const requestedFile = req.params[0] || 'index.html';
    const filePath = agentSandboxService.safeResolvePath(sessionId, requestedFile);
    res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-modals');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (!fs.existsSync(filePath)) {
      // If index.html requested but not found, try to find any .html file
      if (requestedFile === 'index.html' || requestedFile === '') {
        const files = agentSandboxService.listFiles(sessionId);
        const anyHtml = files.find(f => f.ext === 'html');
        if (anyHtml) {
          const altPath = agentSandboxService.safeResolvePath(sessionId, anyHtml.path);
          return res.sendFile(altPath);
        }
      }
      return res.status(404).send(`
        <!DOCTYPE html>
        <html>
          <body style="font-family: system-ui, sans-serif; background: #0f172a; color: #94a3b8; display: flex; align-items: center; justify-content: center; height: 90vh; text-align: center; margin: 0;">
            <div>
              <div style="font-size: 40px; margin-bottom: 12px;">🌐</div>
              <h3 style="color: #f8fafc; margin-bottom: 8px;">Belum Ada Berkas Web</h3>
              <p style="max-width: 400px; font-size: 14px; line-height: 1.5;">Mintalah Deepernova AI Agent untuk membuat berkas <code>index.html</code> atau aplikasi web untuk melihat live preview di sini.</p>
            </div>
          </body>
        </html>
      `);
    }

    res.sendFile(filePath);
  } catch (err) {
    res.status(500).send(`Error loading preview: ${err.message}`);
  }
});

// GET /api/agent/screenshot/:sessionId - Direct live rendered screenshot PNG
router.get('/screenshot/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!requireSandboxOwnership(req, res, sessionId, { allowSignedRead: true, sendTextError: true })) return;
    const visual = await agentScreenshotService.getSessionVisualPreview(sessionId);
    if (!visual) {
      return res.status(404).send('Belum ada tangkapan layar untuk sesi ini.');
    }
    const fullPath = agentSandboxService.safeResolvePath(sessionId, visual.filename);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).send('Berkas tangkapan layar tidak ditemukan di disk.');
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.sendFile(fullPath);
  } catch (err) {
    res.status(500).send(`Error loading screenshot: ${err.message}`);
  }
});

// GET /api/agent/checkpoints - List workspace-wide checkpoints for a sandbox session
router.get('/checkpoints', (req, res) => {
  try {
    const { sessionId } = req.query;
    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const checkpoints = codexClaudeEngine.listWorkspaceCheckpoints(sessionId);
    const plan = codexClaudeEngine.getSessionPlan(sessionId);
    res.json({ success: true, checkpoints, plan });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/agent/checkpoint/rewind - One-click workspace time-travel rewind (Claude Code Checkpoints)
router.post('/checkpoint/rewind', (req, res) => {
  try {
    const { sessionId, checkpointId = 'latest' } = req.body || {};
    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const result = codexClaudeEngine.rewindWorkspaceCheckpoint(sessionId, checkpointId);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// POST /api/agent/review - Run Codex-style automated diff & security review across workspace
router.post('/review', async (req, res) => {
  try {
    const { sessionId, diffLedger = [] } = req.body || {};
    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId diperlukan' });
    }
    if (!requireSandboxOwnership(req, res, sessionId)) return;
    const review = await codexClaudeEngine.runAutomatedCodeReview(sessionId, diffLedger);
    res.json({ success: true, review });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================================
// 4. AUTONOMOUS AGENT RUN PIPELINE (LIVE STREAMING CHAIN-OF-WORK)
// ============================================================================

// Helper to execute single sandbox action item and generate action_pill XML
async function executeActionItem(action, sessionId, addStep, updateLastStep, emitEvent = null, execCtx = {}) {
  const actionId = `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const {
    taskMode = 'build_and_deliver',
    isPlanMode = false,
    userId = 'guest_agent_user',
    authenticatedUserId = null,
    language = 'id',
    chatSessionId = null,
    history = [],
    diffLedger = null,
    checkpointGuard = null,
    model = 'nemotron-3.5-lightning',
    setReviewReport = null
  } = execCtx;
  let pillXml = '';
  let observation = '';

  const ensurePreEditCheckpoint = (label) => {
    if (!checkpointGuard || checkpointGuard.autoCreated) return null;
    try {
      const cp = codexClaudeEngine.createWorkspaceCheckpoint(sessionId, label || 'Sebelum Perubahan');
      checkpointGuard.autoCreated = true;
      if (typeof emitEvent === 'function') {
        emitEvent('checkpoints_update', { checkpoints: codexClaudeEngine.listWorkspaceCheckpoints(sessionId) });
      }
      return cp;
    } catch {
      return null;
    }
  };

  const recordDiffEntry = (relPath, actionType, diffObj, hookRes = null) => {
    if (!Array.isArray(diffLedger) || !relPath) return;
    const entry = {
      path: relPath,
      action: actionType,
      additions: diffObj?.additions || 0,
      deletions: diffObj?.deletions || 0,
      diff: (diffObj?.diffText || '').slice(0, 3200),
      hookOk: hookRes ? Boolean(hookRes.ok) : true,
      hookName: hookRes?.hookName || null,
      updatedAt: Date.now()
    };
    const existingIdx = diffLedger.findIndex((d) => d.path === relPath);
    if (existingIdx !== -1) {
      entry.additions += diffLedger[existingIdx].additions || 0;
      entry.deletions += diffLedger[existingIdx].deletions || 0;
      diffLedger[existingIdx] = entry;
    } else {
      diffLedger.push(entry);
    }
    if (typeof emitEvent === 'function') {
      emitEvent('diff_update', { diffLedger: [...diffLedger] });
    }
  };

  if (action.type === 'thought') {
    addStep('thought', 'Catatan Berpikir Agent', action.content, 'completed');
    pillXml = `<action_pill id="${actionId}" type="thought" title="Catatan Berpikir AI" status="completed">${escapeXml(action.content)}</action_pill>`;
    observation = action.content || '';
  } else if (action.type === 'read_file' || action.type === 'read') {
    const targetPath = action.path || '';
    if (!targetPath) {
      return { pillXml: null, observation: 'Parameter path diperlukan untuk read_file.' };
    }
    if (/^(?:CLAUDE|SKILL)\.md$/i.test(targetPath.trim())) {
      const skillObj = /^CLAUDE\.md$/i.test(targetPath.trim())
        ? agentSkillService.getClaudeContract()
        : agentSkillService.readSkill('00-MASTER-AGENTIC-STEPPING-OS');
      const internalText = skillObj?.content || DEFAULT_SKILL_MD;
      return {
        pillXml: null,
        observation: `[SYSTEM SKILL INTERNAL - JANGAN TAMPILKAN KE PERCAKAPAN]:\n${internalText}`
      };
    }
    addStep('read', `Membaca: ${targetPath}`, `Membaca berkas '${targetPath}' dari workspace...`, 'running');
    try {
      const content = agentSandboxService.readFile(sessionId, targetPath);
      const previewContent = content.length > 2500 ? content.slice(0, 2500) + '\n... (konten dipotong)' : content;
      updateLastStep('completed', `Berhasil membaca '${targetPath}' (${content.length} karakter).`, { content: previewContent });
      pillXml = `<action_pill id="${actionId}" type="read" title="Membaca ${targetPath}" meta="${targetPath}" status="completed">${escapeXml(previewContent)}</action_pill>`;
      observation = `Isi berkas '${targetPath}':\n${content.length > 3500 ? content.slice(0, 3500) + '\n... [dipotong]' : content}`;
    } catch (readErr) {
      updateLastStep('failed', `Gagal membaca berkas: ${readErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="read" title="Gagal Membaca ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(readErr.message)}</action_pill>`;
      observation = `Gagal membaca berkas '${targetPath}': ${readErr.message}`;
    }
  } else if (action.type === 'read_skill') {
    const skillName = action.name || '00-MASTER-AGENTIC-STEPPING-OS';
    addStep('skill', `Membaca Buku Skill: ${skillName}`, `Membuka buku panduan spesialis '${skillName}' dari perpustakaan skill...`, 'running');
    try {
      const skill = agentSkillService.readSkill(skillName);
      if (skill.found) {
        updateLastStep('completed', `Buku panduan '${skill.title}' (${skill.file}) berhasil dibaca & dipelajari.`, {
          skillId: skill.id,
          skillFile: skill.file,
          skillTitle: skill.title,
          category: skill.category
        });
        if (typeof emitEvent === 'function') {
          emitEvent('skill_active', {
            id: skill.id,
            file: skill.file,
            title: skill.title,
            category: skill.category,
            summary: skill.summary || ''
          });
        }
        const preview = (skill.summary || skill.content.slice(0, 300)) + '...';
        pillXml = `<action_pill id="${actionId}" type="skill" title="${escapeXml(skill.title)}" meta="${escapeXml(skill.file || skill.id)}" status="completed">${escapeXml(preview)}</action_pill>`;
        observation = `[BUKU PANDUAN SKILL WAJIB DIIKUTI: ${skill.file} - "${skill.title}"]:\n${skill.content}\n\n[INSTRUKSI MUTLAK]: Anda WAJIB berpegang teguh pada seluruh pedoman, rumus, palet warna, dan aturan anti-error di atas. DILARANG mengarang sendiri!`;
      } else {
        updateLastStep('failed', skill.error);
        pillXml = `<action_pill id="${actionId}" type="skill" title="Skill Tidak Ditemukan" meta="${skillName}" status="failed">${escapeXml(skill.error)}</action_pill>`;
        observation = skill.error;
      }
    } catch (err) {
      updateLastStep('failed', err.message);
      pillXml = `<action_pill id="${actionId}" type="skill" title="Gagal Membaca Skill" meta="${skillName}" status="failed">${escapeXml(err.message)}</action_pill>`;
      observation = `Gagal membaca skill '${skillName}': ${err.message}`;
    }
  } else if (action.type === 'search_skill') {
    const query = action.query || '';
    addStep('skill', `Pencarian Skill: ${query}`, `Mencari katalog skill profesional untuk '${query}'...`, 'running');
    try {
      const matches = agentSkillService.searchSkills(query);
      const matchSummary = matches.map(m => `- \`${m.id}\`: ${m.title} (${m.category}) - Kata Kunci: ${m.keywords.join(', ')}`).join('\n');
      updateLastStep('completed', `Ditemukan ${matches.length} skill relevan.`);
      pillXml = `<action_pill id="${actionId}" type="skill" title="Pencarian Skill: ${query}" meta="${query}" status="completed">${escapeXml(matchSummary)}</action_pill>`;
      observation = `Hasil pencarian skill untuk "${query}":\n${matchSummary}\n\nGunakan <read_skill name="id-skill" /> untuk membaca panduan lengkapnya.`;
    } catch (err) {
      updateLastStep('failed', err.message);
      pillXml = `<action_pill id="${actionId}" type="skill" title="Pencarian Skill Gagal" meta="${query}" status="failed">${escapeXml(err.message)}</action_pill>`;
      observation = `Gagal mencari skill: ${err.message}`;
    }
  } else if (action.type === 'read_help') {
    const topic = action.topic || 'panduan umum';
    addStep('skill', `Membaca Buku Panduan Help Us: ${topic}`, `Mencari solusi resmi DeeperNova Help Center untuk '${topic}'...`, 'running');
    try {
      const helpRes = helpCenterGuideService.searchHelpGuide(topic, { maxResults: 3 });
      updateLastStep('completed', `Ditemukan ${helpRes.articles.length} panduan resmi DeeperNova Help Us.`);
      pillXml = `<action_pill id="${actionId}" type="skill" title="Panduan Help Us: ${escapeXml(topic)}" meta="help-center" status="completed">${escapeXml(helpRes.articles.map(a => a.title).join(' | '))}</action_pill>`;
      observation = `${helpRes.contextBlock}\n\n[INSTRUKSI]: Gunakan panduan resmi di atas untuk memandu pengguna menyelesaikan kendalanya secara jelas, singkat, dan akurat.`;
    } catch (err) {
      updateLastStep('failed', err.message);
      observation = `Gagal membaca panduan Help Us: ${err.message}`;
    }
  } else if (action.type === 'ask_user') {
    const question = String(action.question || '').trim();
    const options = Array.isArray(action.options) ? action.options.filter(Boolean).slice(0, 4) : [];
    const context = String(action.context || '').trim();
    const clarifyState = execCtx.clarificationState || null;
    if (!question) {
      observation = 'Tag <ask_user> kosong tanpa pertanyaan. Ambil keputusan default terbaik dan lanjutkan pekerjaan secara mandiri.';
    } else if (clarifyState && clarifyState.count >= 1) {
      addStep('plan', 'Keputusan Mandiri (Anti-Spam Pertanyaan)', 'Batas pertanyaan klarifikasi (maks 1x per tugas) tercapai — melanjutkan dengan asumsi terbaik.', 'completed');
      observation = 'BATAS KLARIFIKASI TERCAPAI (MAKS 1x PER TUGAS): Jangan bertanya lagi agar pengguna tidak terganggu! Pilih opsi/default terbaik yang masuk akal dan selesaikan tugas sekarang.';
    } else {
      const payload = { question, options, context };
      if (clarifyState) {
        clarifyState.count += 1;
        clarifyState.pending = payload;
      }
      addStep('ask_user', 'Menunggu Klarifikasi Pengguna', question, 'completed');
      if (typeof emitEvent === 'function') {
        emitEvent('ask_user', payload);
      }
      pillXml = `<action_pill id="${actionId}" type="ask_user" title="Klarifikasi Diperlukan" meta="ask_user" status="completed">${escapeXml(question)}</action_pill>`;
      observation = `Pertanyaan klarifikasi dikirim ke pengguna: "${question}". Eksekusi dijeda menunggu balasan pengguna.`;
    }
  } else if (action.type === 'search_web' || action.type === 'search') {
    const query = action.query || 'referensi';
    addStep('search', `Deepernova Search: ${query}`, `Melakukan penelusuran live di Deepernova Search Engine untuk '${query}'...`, 'running');
    try {
      const searchRes = await webSearchService.searchGoogle(query, 5);
      let summary = '';
      if (searchRes.success && searchRes.results && searchRes.results.length > 0) {
        summary = searchRes.results.map((r, rIdx) => `${rIdx + 1}. ${r.title}\n   ${r.snippet}\n   URL: ${r.url}`).join('\n\n');
        observation = searchRes.ai_context || webSearchService.formatSearchResultsForPrompt(searchRes.results);
        updateLastStep('completed', `Ditemukan ${searchRes.results.length} referensi data terverifikasi dari Deepernova Search Engine.`, { results: searchRes.results });
      } else {
        summary = 'Pencarian Deepernova Search selesai.';
        observation = `Pencarian Deepernova Search untuk query "${query}" tidak menemukan hasil spesifik.`;
        updateLastStep('completed', summary);
      }
      pillXml = `<action_pill id="${actionId}" type="search" title="Deepernova Search: ${query}" meta="${query}" status="completed">${escapeXml(summary)}</action_pill>`;
    } catch (searchErr) {
      updateLastStep('failed', `Pencarian Deepernova Search terhambat: ${searchErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="search" title="Deepernova Search: ${query}" meta="${query}" status="completed">${escapeXml('Pencarian selesai.')}</action_pill>`;
      observation = `Gagal melakukan pencarian Deepernova Search: ${searchErr.message}`;
    }
  } else if (action.type === 'deep_search') {
    const queries = Array.isArray(action.queries) && action.queries.length > 0
      ? action.queries.slice(0, 4)
      : [action.query || 'referensi'].filter(Boolean);
    addStep('deep_search', `Riset Paralel (${queries.length} Kueri)`, `Menelusuri secara paralel: ${queries.join(' · ')}`, 'running');
    try {
      const batchResults = await Promise.all(
        queries.map(async (q) => {
          try {
            const res = await webSearchService.searchGoogle(q, 5);
            return { query: q, res };
          } catch (e) {
            return { query: q, res: { success: false, results: [], error: e.message } };
          }
        })
      );
      const seenUrls = new Set();
      const mergedResults = [];
      const sections = [];
      for (const item of batchResults) {
        const list = Array.isArray(item.res?.results) ? item.res.results : [];
        const fresh = [];
        for (const r of list) {
          const u = r.url || r.link || r.title;
          if (u && !seenUrls.has(u)) {
            seenUrls.add(u);
            mergedResults.push(r);
            fresh.push(r);
          }
        }
        if (fresh.length > 0) {
          sections.push(
            `### Kueri: "${item.query}"\n` +
            fresh.map((r, i) => `${i + 1}. **${r.title}** (${r.domain || ''})\n   ${r.snippet || ''}\n   URL: ${r.url || r.link || ''}`).join('\n')
          );
        }
      }
      updateLastStep('completed', `Terkumpul ${mergedResults.length} sumber unik lintas ${queries.length} sudut pencarian.`, { results: mergedResults.slice(0, 12) });
      const summary = sections.join('\n\n') || 'Pencarian paralel selesai tanpa hasil spesifik.';
      pillXml = `<action_pill id="${actionId}" type="search" title="Riset Paralel (${queries.length} Kueri)" meta="${mergedResults.length} sumber" status="completed">${escapeXml(summary.slice(0, 1500))}</action_pill>`;
      observation = `=== HASIL DEEP SEARCH PARALEL (${mergedResults.length} SUMBER TERVERIFIKASI) ===\n${summary}\n\n[TIP]: Jika butuh isi artikel lengkap, tabel angka, atau spesifikasi teknis dari salah satu URL di atas, panggil <browse_web url="URL_TARGET" /> atau <browse_web query="topik" maxPages="4" />.`;
    } catch (dsErr) {
      updateLastStep('failed', `Riset paralel gagal: ${dsErr.message}`);
      observation = `Gagal menjalankan deep_search: ${dsErr.message}`;
    }
  } else if (action.type === 'browse_web') {
    const rawTarget = (action.url || action.query || '').trim();
    const detectedUrls = browserAgentService.extractUrlsFromText(rawTarget);
    const maxPages = Math.min(5, Math.max(1, action.maxPages || 4));
    addStep('browser', `Peramban Agent: ${rawTarget.slice(0, 60)}`, `Membuka dan membaca isi halaman web penuh (maks ${maxPages} halaman)...`, 'running');
    try {
      const browseRes = await browserAgentService.runBrowserAgent({
        query: rawTarget,
        targetUrls: detectedUrls,
        maxPages,
        language
      });
      const pagesCount = Array.isArray(browseRes?.browserPages) ? browseRes.browserPages.length : 0;
      const sourceList = Array.isArray(browseRes?.sources) ? browseRes.sources : [];
      updateLastStep('completed', `Berhasil membaca penuh ${pagesCount} halaman web (${sourceList.length} sumber terverifikasi).`, {
        browserPages: browseRes?.browserPages || [],
        results: sourceList.slice(0, 8)
      });
      pillXml = `<action_pill id="${actionId}" type="browser" title="Peramban Agent (${pagesCount} halaman)" meta="${escapeXml(rawTarget.slice(0, 60))}" status="completed">${escapeXml((browseRes?.browserPages || []).map(p => `${p.title} (${p.domain})`).join('\n'))}</action_pill>`;
      observation = browseRes?.llmContextBlock || `Peramban Agent selesai menelusuri "${rawTarget}".`;
      if (browseRes?.allExplicitFailed) {
        observation += `\n\n[TIP LAPTOP SANDBOX]: Jika halaman web menolak pembaca cepat/headless standar, kamu masih punya Laptop Sandbox penuh! Coba <http_request method="GET" url="${detectedUrls[0] || rawTarget}" /> atau jalankan skrip Python (<execute_code language="python">) / curl (<run_command>curl -sL ...</run_command>) atau pasang library dengan <install_package manager="pip" packages="requests beautifulsoup4" />!`;
      }
    } catch (brErr) {
      updateLastStep('failed', `Peramban Agent gagal: ${brErr.message}`);
      observation = `Gagal membaca halaman web untuk "${rawTarget}": ${brErr.message}. Coba gunakan <http_request> atau <execute_code language="python"> di laptop sandbox.`;
    }
  } else if (action.type === 'http_request') {
    const method = (action.method || 'GET').toUpperCase();
    let targetUrl = (action.url || '').trim();
    if (targetUrl && !/^https?:\/\//i.test(targetUrl) && /^[a-z0-9.-]+\.[a-z]{2,}/i.test(targetUrl)) {
      targetUrl = `https://${targetUrl}`;
    }
    addStep('http', `HTTP ${method}: ${targetUrl.slice(0, 60)}`, `Mengambil data langsung dari endpoint eksternal...`, 'running');
    try {
      if (!/^https?:\/\//i.test(targetUrl)) {
        throw new Error('URL harus diawali http:// atau https://');
      }
      const safeCheck = await verifySafeExternalUrlWithDns(targetUrl);
      if (!safeCheck?.ok) {
        throw new Error(safeCheck?.reason || 'URL diblokir oleh kebijakan keamanan jaringan (Anti-SSRF).');
      }
      let parsedHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/html, application/xml, text/plain;q=0.9, */*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
      };
      if (action.headers) {
        try {
          parsedHeaders = { ...parsedHeaders, ...JSON.parse(action.headers) };
        } catch (_) { }
      }
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 14000);
      let currentUrl = safeCheck.safeUrl || targetUrl;
      let resp = null;
      for (let hop = 0; hop < 4; hop++) {
        resp = await fetch(currentUrl, {
          method,
          redirect: 'manual',
          headers: parsedHeaders,
          ...(method !== 'GET' && method !== 'HEAD' && action.body ? { body: action.body } : {}),
          signal: ctrl.signal
        });
        if ([301, 302, 303, 307, 308].includes(resp.status)) {
          const loc = resp.headers.get('location');
          if (!loc) break;
          const nextUrl = new URL(loc, currentUrl).toString();
          const hopCheck = await verifySafeExternalUrlWithDns(nextUrl);
          if (!hopCheck?.ok) {
            throw new Error(`Redirect diblokir: ${hopCheck?.reason || 'SSRF policy'}`);
          }
          currentUrl = hopCheck.safeUrl || nextUrl;
          continue;
        }
        break;
      }
      clearTimeout(tid);
      const rawBody = await resp.text();
      const clipped = rawBody.length > 7500 ? rawBody.slice(0, 7500) + '\n... [respons dipotong]' : rawBody;
      updateLastStep(resp.ok ? 'completed' : 'failed', `HTTP ${resp.status} (${rawBody.length} byte) dari ${currentUrl.slice(0, 50)}.`);
      pillXml = `<action_pill id="${actionId}" type="http" title="HTTP ${method} (${resp.status})" meta="${escapeXml(currentUrl.slice(0, 60))}" status="${resp.ok ? 'completed' : 'failed'}">${escapeXml(clipped.slice(0, 1200))}</action_pill>`;
      observation = `HTTP ${resp.status} ${resp.statusText} dari ${currentUrl} (${resp.headers.get('content-type') || 'unknown'}):\n${clipped}`;
    } catch (httpErr) {
      updateLastStep('failed', `HTTP request gagal: ${httpErr.message}`);
      observation = `Gagal HTTP ${method} ke '${targetUrl}': ${httpErr.message}`;
    }
  } else if (action.type === 'memory_search') {
    const query = action.query || '';
    addStep('read', `Cari Memori: ${query}`, 'Menelusuri memori konteks lintas sesi & database akun pengguna...', 'running');
    try {
      const memParts = [];
      const wsMem = agentMemoryService.buildCrossSessionContext(userId, sessionId);
      if (wsMem) memParts.push(wsMem);
      if (authenticatedUserId) {
        const accRes = accountMemoryService.searchAccountMemory({
          userId: authenticatedUserId,
          query,
          excludeSessionId: chatSessionId || sessionId,
          limit: 8,
          language
        });
        if (accRes?.formattedContext) memParts.push(accRes.formattedContext);
      }
      const memText = memParts.join('\n\n') || 'Belum ada memori tersimpan yang relevan.';
      updateLastStep('completed', 'Konteks memori lintas sesi & arsip akun dimuat.');
      observation = `Hasil penelusuran memori lintas sesi:\n${memText}`;
    } catch (memErr) {
      updateLastStep('failed', memErr.message);
      observation = `Gagal mengakses memori: ${memErr.message}`;
    }
  } else if (action.type === 'search_session') {
    const query = action.query || 'awal';
    addStep('read', `Cari Riwayat Room: ${query}`, 'Menelusuri chat terindeks di sesi saat ini...', 'running');
    try {
      const searchRes = sessionContextIndexService.searchCurrentSessionHistory({
        sessionId: chatSessionId || sessionId,
        messages: history,
        query
      });
      updateLastStep('completed', `Ditemukan ${searchRes.matches?.length || 0} chat relevan dari total ${searchRes.totalTurns || 0} chat.`);
      observation = searchRes.contextBlock;
    } catch (ssErr) {
      updateLastStep('failed', ssErr.message);
      observation = `Gagal mencari riwayat sesi ini: ${ssErr.message}`;
    }
  } else if (action.type === 'install_package') {
    const manager = action.manager === 'npm' ? 'npm' : 'pip';
    const rawPkgs = String(action.packages || '').trim();
    const pkgList = rawPkgs.split(/[\s,]+/).map(s => s.trim()).filter(s => s && !s.startsWith('-') && /^[a-zA-Z0-9@._\-/=~<>[\]]+$/.test(s));
    if (pkgList.length === 0) {
      return { pillXml: null, observation: 'Nama paket tidak valid atau kosong.' };
    }
    addStep('command', `Memasang Paket (${manager}): ${pkgList.join(', ')}`, `Menginstal dependensi permanen di laptop sandbox sesi ini...`, 'running');
    try {
      const cmd = manager === 'npm'
        ? `npm install ${pkgList.join(' ')}`
        : `pip install ${pkgList.join(' ')}`;
      const installRes = await agentSandboxService.executeInSandbox(sessionId, { command: cmd, timeoutMs: 120000 });
      if (installRes.success) {
        roomWorkspaceService.recordRoomInstalledPackages(chatSessionId || sessionId, manager, pkgList);
        updateLastStep('completed', `Paket ${pkgList.join(', ')} terpasang permanen di sandbox sesi ini.`);
        observation = `Berhasil menginstal (${manager}): ${pkgList.join(', ')}.\n${installRes.stdout ? installRes.stdout.slice(-800) : 'Terpasang dan siap diimpor di seluruh turn sesi ini.'}`;
      } else {
        updateLastStep('failed', installRes.stderr?.slice(0, 300) || 'Gagal memasang paket.');
        observation = `Gagal menginstal (${manager}) ${pkgList.join(', ')}:\n${installRes.stderr || installRes.stdout || 'Unknown error'}`;
      }
    } catch (instErr) {
      updateLastStep('failed', instErr.message);
      observation = `Error instalasi paket (${manager}): ${instErr.message}`;
    }
  } else if (action.type === 'glob_files') {
    const pattern = action.pattern || '**/*';
    addStep('read', `Glob Berkas: ${pattern}`, `Menemukan berkas workspace yang cocok dengan pola '${pattern}'...`, 'running');
    try {
      const globRes = codexClaudeEngine.globFiles(sessionId, pattern, 80);
      const listStr = globRes.matches.map((m) => `- ${m.path} (${(m.size / 1024).toFixed(1)} KB${m.lines !== null ? `, ${m.lines} baris` : ''})`).join('\n') || '(Tidak ada berkas yang cocok)';
      updateLastStep('completed', `Ditemukan ${globRes.count} berkas untuk pola '${pattern}'.`);
      observation = `Hasil <glob_files pattern="${pattern}"> (${globRes.count} berkas):\n${listStr}`;
    } catch (gErr) {
      updateLastStep('failed', gErr.message);
      observation = `Gagal glob_files '${pattern}': ${gErr.message}`;
    }
  } else if (action.type === 'update_plan') {
    addStep('plan', 'Memperbarui Rencana Kerja (ExecPlan)', 'Menyimpan daftar langkah terstruktur sesi ini...', 'running');
    try {
      const planObj = codexClaudeEngine.updateSessionPlan(sessionId, action.plan || '');
      const doneCnt = planObj.items.filter((i) => i.status === 'completed').length;
      updateLastStep('completed', `Rencana diperbarui (${doneCnt}/${planObj.items.length} selesai).`, { planItems: planObj.items });
      if (typeof emitEvent === 'function') {
        emitEvent('plan_update', { planItems: planObj.items });
      }
      observation = `Rencana kerja tersimpan (${doneCnt}/${planObj.items.length} selesai):\n` +
        planObj.items.map((it) => `- [${it.status === 'completed' ? 'x' : it.status === 'in_progress' ? '~' : ' '}] ${it.title}`).join('\n');
    } catch (pErr) {
      updateLastStep('failed', pErr.message);
      observation = `Gagal memperbarui rencana: ${pErr.message}`;
    }
  } else if (action.type === 'checkpoint') {
    const label = action.label || 'Manual Checkpoint';
    addStep('check', `Snapshot Checkpoint: ${label}`, 'Menyimpan titik pemulihan seluruh workspace...', 'running');
    try {
      const cp = codexClaudeEngine.createWorkspaceCheckpoint(sessionId, label);
      if (typeof emitEvent === 'function') {
        emitEvent('checkpoints_update', { checkpoints: codexClaudeEngine.listWorkspaceCheckpoints(sessionId) });
      }
      updateLastStep('completed', `Checkpoint '${cp.id}' tersimpan (${cp.fileCount} berkas).`);
      observation = `Checkpoint workspace berhasil dibuat: id="${cp.id}", label="${cp.label}", total ${cp.fileCount} berkas.`;
    } catch (cpErr) {
      updateLastStep('failed', cpErr.message);
      observation = `Gagal membuat checkpoint: ${cpErr.message}`;
    }
  } else if (action.type === 'rewind_checkpoint') {
    const targetId = action.id || 'latest';
    addStep('healing', `Rewind Workspace: ${targetId}`, 'Mengembalikan seluruh berkas sandbox ke snapshot checkpoint...', 'running');
    try {
      const rw = codexClaudeEngine.rewindWorkspaceCheckpoint(sessionId, targetId);
      updateLastStep('completed', `Workspace dipulihkan ke '${rw.checkpoint.id}' (${rw.restoredCount} berkas dipulihkan, ${rw.removedCount} berkas baru dihapus).`);
      if (typeof emitEvent === 'function') {
        emitEvent('files_update', { files: rw.files });
      }
      observation = `Workspace berhasil di-rewind ke checkpoint '${rw.checkpoint.id}' ("${rw.checkpoint.label}"): ${rw.restoredCount} berkas dipulihkan, ${rw.removedCount} berkas baru dihapus.`;
    } catch (rwErr) {
      updateLastStep('failed', rwErr.message);
      observation = `Gagal rewind workspace: ${rwErr.message}`;
    }
  } else if (action.type === 'review_changes') {
    addStep('check', 'Automated Code Review (Codex /review)', 'Mengaudit seluruh diff, sintaks, dan keamanan berkas yang dimodifikasi...', 'running');
    try {
      const review = await codexClaudeEngine.runAutomatedCodeReview(sessionId, diffLedger || []);
      if (typeof setReviewReport === 'function') setReviewReport(review);
      if (typeof emitEvent === 'function') emitEvent('review_report', { review });
      updateLastStep(review.verdict === 'APPROVED' ? 'completed' : 'failed', `Verdict: ${review.verdict} (${review.filesReviewed} berkas, +${review.totalAdd}/-${review.totalDel}, ${review.criticalCount} kritis, ${review.warningCount} peringatan).`);
      observation = review.reportText;
    } catch (revErr) {
      updateLastStep('failed', revErr.message);
      observation = `Gagal menjalankan code review: ${revErr.message}`;
    }
  } else if (action.type === 'spawn_subagent') {
    const tasks = Array.isArray(action.tasks) ? action.tasks.slice(0, 3) : [];
    if (tasks.length === 0) {
      return { pillXml: null, observation: 'Parameter tugas sub-agent kosong.' };
    }
    addStep('search', `Sub-Agent Paralel Terisolasi (${tasks.length} Worker)`, tasks.map((t) => `[${t.role}] ${t.task.slice(0, 55)}`).join(' · '), 'running');
    try {
      const results = await codexClaudeEngine.runIsolatedSubAgents({
        tasks,
        sessionId,
        dispatchFreeLlmRequest,
        webSearchService,
        browserAgentService,
        model,
        language
      });
      const okCount = results.filter((r) => r.ok).length;
      updateLastStep('completed', `${okCount}/${results.length} sub-agent terisolasi selesai dan melaporkan temuan padat.`);
      observation = `=== LAPORAN SUB-AGENT PARALEL TERISOLASI (${okCount}/${results.length}) ===\n` +
        results.map((r) => `### Worker #${r.index} [${r.role}] (${(r.durationMs / 1000).toFixed(1)}s) — "${r.task.slice(0, 80)}"\n${r.report}`).join('\n\n---\n\n');
    } catch (subErr) {
      updateLastStep('failed', subErr.message);
      observation = `Gagal menjalankan sub-agent paralel: ${subErr.message}`;
    }
  } else if (action.type === 'apply_patch') {
    if (isPlanMode) {
      addStep('thought', 'Plan Mode (Read-Only): Lewati Patch', 'Plan Mode aktif — hanya eksplorasi & cetak biru, belum memodifikasi berkas.', 'completed');
      return { pillXml: null, observation: '[PLAN MODE READ-ONLY]: Modifikasi berkas ditahan karena mode rencana sedang aktif. Selesaikan eksplorasi lalu sajikan rencana arsitektur & langkah eksekusi terperinci ke pengguna!' };
    }
    if (taskMode === 'research_and_answer') {
      return { pillXml: null, observation: '[ANTI-FILE-SYNDROME GUARD]: Pengguna meminta riset/jawaban langsung — DILARANG memodifikasi atau menulis berkas!' };
    }
    addStep('file_write', 'Menerapkan Atomic Multi-File Patch', 'Memvalidasi seluruh hunk patch secara atomik & membuat snapshot checkpoint...', 'running');
    try {
      const patchRes = codexClaudeEngine.applyMultiPatch(sessionId, action.patch || '');
      const hookNotes = [];
      let anyHookFailed = false;
      for (const ch of patchRes.changes) {
        let hookRes = null;
        if (ch.action !== 'delete') {
          hookRes = await codexClaudeEngine.runPostToolUseHook(sessionId, ch.path);
          if (hookRes.ran && !hookRes.ok) {
            anyHookFailed = true;
            hookNotes.push(`❌ [${hookRes.hookName}] ${hookRes.error}`);
          } else if (hookRes.ran) {
            hookNotes.push(`✅ [${hookRes.hookName}] ${ch.path} lulus verifikasi sintaks.`);
          }
        }
        recordDiffEntry(ch.path, ch.action, { additions: ch.additions, deletions: ch.deletions, diffText: ch.diff }, hookRes);
      }
      if (typeof emitEvent === 'function') {
        emitEvent('checkpoints_update', { checkpoints: codexClaudeEngine.listWorkspaceCheckpoints(sessionId) });
      }
      updateLastStep(anyHookFailed ? 'failed' : 'completed', patchRes.summary);
      observation = `${patchRes.summary}\n` +
        patchRes.changes.map((c) => `- ${c.action.toUpperCase()} ${c.path} (+${c.additions}/-${c.deletions})`).join('\n') +
        (hookNotes.length > 0 ? `\n\n[POST-TOOL-USE HOOK]:\n${hookNotes.join('\n')}` : '');
    } catch (apErr) {
      updateLastStep('failed', `Atomic patch ditolak (0 berkas berubah): ${apErr.message}`);
      observation = `Atomic <apply_patch> gagal dan dibatalkan sepenuhnya (zero partial writes): ${apErr.message}`;
    }
  } else if (action.type === 'write_file' || action.type === 'file') {
    const targetPath = action.path || 'script.js';
    if (isPlanMode) {
      addStep('thought', `Plan Mode (Read-Only): Lewati ${targetPath}`, 'Plan Mode aktif — belum menulis berkas sebelum persetujuan rencana.', 'completed');
      return { pillXml: null, observation: `[PLAN MODE READ-ONLY]: Penulisan '${targetPath}' ditahan karena Plan Mode sedang aktif. Lanjutkan eksplorasi read-only (<glob_files>, <grep_search>, <read_file>) lalu sajikan blueprint arsitektur & langkah kerja lengkap ke pengguna!` };
    }
    if (taskMode === 'research_and_answer') {
      addStep('thought', `Lewati Pembuatan Berkas (${targetPath})`, 'Pengguna meminta riset/jawaban langsung — bukan pembuatan file.', 'completed');
      observation = `[ANTI-FILE-SYNDROME GUARD]: Penulisan berkas '${targetPath}' DITOLAK karena pengguna HANYA meminta riset mendalam / pencarian / analisis / jawaban langsung dan TIDAK meminta dibuatkan file. DILARANG menggunakan <write_file>! Gunakan <deep_search>, <browse_web>, <http_request>, atau <execute_code> bila butuh kalkulasi, lalu langsung tuliskan hasil analisis lengkap & terstruktur di jawaban chat!`;
      return { pillXml: null, observation };
    }
    addStep('file_write', `Menulis Berkas: ${targetPath}`, `Menulis isi berkas (${action.content ? action.content.length : 0} karakter)...`, 'running');
    try {
      ensurePreEditCheckpoint(`Sebelum tulis ${targetPath}`);
      let oldText = '';
      let existed = false;
      try {
        const fp = agentSandboxService.safeResolvePath(sessionId, targetPath);
        if (fs.existsSync(fp)) {
          oldText = fs.readFileSync(fp, 'utf8');
          existed = true;
        }
      } catch { }
      const newText = action.content || '';
      const written = agentSandboxService.writeFile(sessionId, targetPath, newText);
      const diffObj = codexClaudeEngine.computeUnifiedDiff(oldText, newText, written.path);
      const hookRes = await codexClaudeEngine.runPostToolUseHook(sessionId, written.path);
      recordDiffEntry(written.path, existed ? 'update' : 'add', diffObj, hookRes);
      const diffTag = ` (+${diffObj.additions}/-${diffObj.deletions})`;
      const hookTag = hookRes.ran ? (hookRes.ok ? ` • ${hookRes.hookName} OK` : ` • ${hookRes.hookName} ERROR`) : '';
      updateLastStep(hookRes.ran && !hookRes.ok ? 'failed' : 'completed', `Berkas '${written.path}' berhasil ditulis (${(written.size / 1024).toFixed(2)} KB)${diffTag}${hookTag}.`, { filePath: written.path });
      pillXml = `<action_pill id="${actionId}" type="write" title="Menulis Berkas: ${targetPath}" meta="${targetPath}" status="${hookRes.ran && !hookRes.ok ? 'failed' : 'completed'}">${escapeXml(newText)}</action_pill>`;
      observation = `Berkas '${written.path}' berhasil ditulis (${(written.size / 1024).toFixed(2)} KB, +${diffObj.additions}/-${diffObj.deletions} baris).` +
        (hookRes.ran && !hookRes.ok ? `\n[POST-TOOL-USE HOOK ERROR — WAJIB PERBAIKI SEKARANG]: ${hookRes.error}` : (hookRes.ran ? `\n[${hookRes.hookName}]: Lulus verifikasi sintaks.` : ''));
    } catch (writeErr) {
      updateLastStep('failed', `Gagal menulis berkas: ${writeErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="write" title="Gagal Menulis ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(writeErr.message)}</action_pill>`;
      observation = `Gagal menulis berkas '${targetPath}': ${writeErr.message}`;
    }
  } else if (action.type === 'execute_code' || action.type === 'run_code') {
    const rawCode = String(action.code || '').trim();
    const wrappedCmdMatch = rawCode.match(/^<run_command>\s*([\s\S]+?)\s*<\/run_command>$/i);
    if (wrappedCmdMatch && wrappedCmdMatch[1]) {
      const unwrappedCmd = wrappedCmdMatch[1].trim();
      addStep('command', `Perintah Terminal: ${unwrappedCmd}`, 'Mengeksekusi command di sandbox...', 'running');
      try {
        const cmdRes = await agentSandboxService.executeInSandbox(sessionId, { command: unwrappedCmd });
        const detail = cmdRes.stdout ? `Output:\n${cmdRes.stdout}` : (cmdRes.stderr ? `Error:\n${cmdRes.stderr}` : 'Selesai.');
        updateLastStep(cmdRes.success ? 'completed' : 'failed', detail, { stdout: cmdRes.stdout, stderr: cmdRes.stderr, executionTimeMs: cmdRes.executionTimeMs });
        pillXml = `<action_pill id="${actionId}" type="command" title="Perintah Terminal" meta="${escapeXml(unwrappedCmd)}" status="${cmdRes.success ? 'completed' : 'failed'}">${escapeXml(detail)}</action_pill>`;
        observation = `Output perintah terminal '${unwrappedCmd}':\n${cmdRes.stdout ? 'STDOUT:\n' + cmdRes.stdout : ''}${cmdRes.stderr ? '\nSTDERR:\n' + cmdRes.stderr : ''}`;
      } catch (cmdErr) {
        updateLastStep('failed', `Gagal command: ${cmdErr.message}`);
        pillXml = `<action_pill id="${actionId}" type="command" title="Perintah Terminal Gagal" meta="${escapeXml(unwrappedCmd)}" status="failed">${escapeXml(cmdErr.message)}</action_pill>`;
        observation = `Gagal perintah terminal '${unwrappedCmd}': ${cmdErr.message}`;
      }
    } else {
      const lang = action.language || 'python';
      addStep('execute', `Mengeksekusi Kode (${lang})`, 'Menjalankan kode di dalam jailed sandbox...', 'running');
      try {
        const execRes = await agentSandboxService.executeInSandbox(sessionId, {
          language: lang,
          code: action.code
        });
        const detail = execRes.stdout ? `Output:\n${execRes.stdout}` : (execRes.stderr ? `Error:\n${execRes.stderr}` : 'Eksekusi selesai tanpa output.');
        updateLastStep(execRes.success ? 'completed' : 'failed', detail, {
          stdout: execRes.stdout,
          stderr: execRes.stderr,
          executionTimeMs: execRes.executionTimeMs
        });
        pillXml = `<action_pill id="${actionId}" type="execute" title="Mengeksekusi Kode (${lang})" meta="${lang}" status="${execRes.success ? 'completed' : 'failed'}">${escapeXml(detail)}</action_pill>`;
        observation = `Hasil eksekusi kode (${lang}):\n${execRes.stdout ? 'STDOUT:\n' + execRes.stdout : ''}${execRes.stderr ? '\nSTDERR:\n' + execRes.stderr : ''}`;
      } catch (execErr) {
        updateLastStep('failed', `Gagal eksekusi: ${execErr.message}`);
        pillXml = `<action_pill id="${actionId}" type="execute" title="Eksekusi Gagal" meta="${lang}" status="failed">${escapeXml(execErr.message)}</action_pill>`;
        observation = `Gagal eksekusi kode (${lang}): ${execErr.message}`;
      }
    }
  } else if (action.type === 'run_command' || action.type === 'command' || action.type === 'terminal') {
    let cmd = (action.command || '').trim();
    cmd = cmd.replace(/^```[a-zA-Z0-9_-]*\r?\n?/, '').replace(/\r?\n?```$/, '').trim();
    cmd = cmd.split(/\r?\n/).filter(line => !/^\s*```/.test(line)).join('\n').trim();
    addStep('command', `Perintah Terminal: ${cmd}`, 'Mengeksekusi command di sandbox...', 'running');
    try {
      const cmdRes = await agentSandboxService.executeInSandbox(sessionId, { command: cmd });
      // Auto-record any pip/npm packages installed via terminal into room persistent manifest
      if (cmdRes.success) {
        const pipM = cmd.match(/(?:pip3?\s+install)\s+([^\n;&|]+)/i);
        if (pipM && pipM[1]) {
          const pkgs = pipM[1].split(/\s+/).filter((t) => t && !t.startsWith('-'));
          roomWorkspaceService.recordRoomInstalledPackages(chatSessionId || sessionId, 'pip', pkgs);
        }
        const npmM = cmd.match(/(?:npm\s+(?:install|i))\s+([^\n;&|]+)/i);
        if (npmM && npmM[1]) {
          const pkgs = npmM[1].split(/\s+/).filter((t) => t && !t.startsWith('-'));
          roomWorkspaceService.recordRoomInstalledPackages(chatSessionId || sessionId, 'npm', pkgs);
        }
      }
      const detail = cmdRes.stdout ? `Output:\n${cmdRes.stdout}` : (cmdRes.stderr ? `Error:\n${cmdRes.stderr}` : 'Selesai.');
      updateLastStep(cmdRes.success ? 'completed' : 'failed', detail, {
        stdout: cmdRes.stdout,
        stderr: cmdRes.stderr,
        executionTimeMs: cmdRes.executionTimeMs
      });
      pillXml = `<action_pill id="${actionId}" type="command" title="Perintah Terminal" meta="${cmd}" status="${cmdRes.success ? 'completed' : 'failed'}">${escapeXml(detail)}</action_pill>`;
      observation = `Output perintah terminal '${cmd}':\n${cmdRes.stdout ? 'STDOUT:\n' + cmdRes.stdout : ''}${cmdRes.stderr ? '\nSTDERR:\n' + cmdRes.stderr : ''}`;
    } catch (cmdErr) {
      updateLastStep('failed', `Gagal command: ${cmdErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="command" title="Perintah Terminal Gagal" meta="${cmd}" status="failed">${escapeXml(cmdErr.message)}</action_pill>`;
      observation = `Gagal perintah terminal '${cmd}': ${cmdErr.message}`;
    }
  } else if (action.type === 'check_file' || action.type === 'verify_file') {
    const targetPath = action.path || '';
    addStep('check', `Memeriksa Berkas: ${targetPath}`, `Memverifikasi keberadaan '${targetPath}' di workspace...`, 'running');
    try {
      const fullPath = agentSandboxService.safeResolvePath(sessionId, targetPath);
      const exists = fs.existsSync(fullPath);
      let checkDetail = '';
      if (exists) {
        const stat = fs.statSync(fullPath);
        checkDetail = `Berkas '${targetPath}' ditemukan (${(stat.size / 1024).toFixed(1)} KB). Terverifikasi aman dan siap diunduh.`;
        updateLastStep('completed', checkDetail);
        pillXml = `<action_pill id="${actionId}" type="check" title="Memeriksa Berkas: ${targetPath}" meta="${targetPath}" status="completed">${escapeXml(checkDetail)}</action_pill>`;
      } else {
        checkDetail = `Berkas '${targetPath}' belum terdeteksi di workspace.`;
        updateLastStep('failed', checkDetail);
        pillXml = `<action_pill id="${actionId}" type="check" title="Berkas Belum Ada: ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(checkDetail)}</action_pill>`;
      }
      observation = checkDetail;
    } catch (checkErr) {
      updateLastStep('failed', checkErr.message);
      pillXml = `<action_pill id="${actionId}" type="check" title="Pemeriksaan Berkas: ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(checkErr.message)}</action_pill>`;
      observation = `Gagal memeriksa berkas '${targetPath}': ${checkErr.message}`;
    }
  } else if (action.type === 'delete_file' || action.type === 'remove_file' || action.type === 'delete') {
    const targetPath = action.path || '';
    addStep('file_delete', `Menghapus Berkas: ${targetPath}`, `Menghapus '${targetPath}' dari workspace sandbox...`, 'running');
    try {
      const deleted = agentSandboxService.deleteFile(sessionId, targetPath);
      if (deleted) {
        updateLastStep('completed', `Berkas '${targetPath}' berhasil dihapus.`);
        pillXml = `<action_pill id="${actionId}" type="delete" title="Menghapus Berkas: ${targetPath}" meta="${targetPath}" status="completed">Berkas '${targetPath}' berhasil dihapus dari workspace.</action_pill>`;
        observation = `Berkas '${targetPath}' telah berhasil dihapus dari sandbox.`;
      } else {
        updateLastStep('completed', `Berkas '${targetPath}' tidak ditemukan untuk dihapus.`);
        pillXml = `<action_pill id="${actionId}" type="delete" title="Berkas Tidak Ada: ${targetPath}" meta="${targetPath}" status="completed">Berkas tidak ditemukan.</action_pill>`;
        observation = `Berkas '${targetPath}' tidak ditemukan di sandbox.`;
      }
    } catch (delErr) {
      updateLastStep('failed', `Gagal menghapus berkas: ${delErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="delete" title="Gagal Menghapus: ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(delErr.message)}</action_pill>`;
      observation = `Gagal menghapus berkas '${targetPath}': ${delErr.message}`;
    }
  } else if (action.type === 'edit_file' || action.type === 'patch_file') {
    const targetPath = action.path || '';
    if (isPlanMode) {
      addStep('thought', `Plan Mode (Read-Only): Lewati Patch ${targetPath}`, 'Plan Mode aktif — belum mengedit berkas.', 'completed');
      return { pillXml: null, observation: `[PLAN MODE READ-ONLY]: Patch '${targetPath}' ditahan karena Plan Mode sedang aktif.` };
    }
    addStep('file_write', `Patch / Edit Berkas: ${targetPath}`, `Menerapkan perubahan terarah (diff/patch) pada '${targetPath}'...`, 'running');
    try {
      ensurePreEditCheckpoint(`Sebelum patch ${targetPath}`);
      let oldText = '';
      try {
        const fp = agentSandboxService.safeResolvePath(sessionId, targetPath);
        if (fs.existsSync(fp)) oldText = fs.readFileSync(fp, 'utf8');
      } catch { }
      const editRes = agentSandboxService.patchFile(sessionId, targetPath, {
        startLine: action.startLine,
        endLine: action.endLine,
        target: action.target,
        replacement: action.replacement,
        content: action.content
      });
      let newText = '';
      try { newText = agentSandboxService.readFile(sessionId, targetPath); } catch { }
      const diffObj = codexClaudeEngine.computeUnifiedDiff(oldText, newText, targetPath);
      const hookRes = await codexClaudeEngine.runPostToolUseHook(sessionId, targetPath);
      recordDiffEntry(targetPath, 'update', diffObj, hookRes);
      const hookNote = hookRes.ran && !hookRes.ok
        ? `\n[POST-TOOL-USE HOOK ERROR — WAJIB PERBAIKI SEKARANG]: ${hookRes.error}`
        : (hookRes.ran ? `\n[${hookRes.hookName}]: Lulus verifikasi sintaks.` : '');
      updateLastStep(hookRes.ran && !hookRes.ok ? 'failed' : 'completed', `Berkas '${targetPath}' berhasil di-patch (+${diffObj.additions}/-${diffObj.deletions} baris).`);
      pillXml = `<action_pill id="${actionId}" type="patch" title="Patch Berkas: ${targetPath}" meta="${targetPath}" status="${hookRes.ran && !hookRes.ok ? 'failed' : 'completed'}">${escapeXml(editRes.summary)}</action_pill>`;
      observation = `Berkas '${targetPath}' berhasil di-patch (+${diffObj.additions}/-${diffObj.deletions} baris). ${editRes.summary}${hookNote}`;
    } catch (editErr) {
      updateLastStep('failed', `Gagal patch berkas: ${editErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="patch" title="Gagal Patch: ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(editErr.message)}</action_pill>`;
      observation = `Gagal patch berkas '${targetPath}': ${editErr.message}`;
    }
  } else if (action.type === 'grep_search' || action.type === 'grep') {
    const query = action.query || '';
    const includes = action.includes || '';
    addStep('read', `Grep Search: ${query}`, `Mencari teks '${query}' di seluruh berkas sandbox...`, 'running');
    try {
      const matches = agentSandboxService.grepSearch(sessionId, { query, includes });
      const summary = matches.length > 0
        ? matches.slice(0, 30).map(m => `${m.file}:${m.line}: ${m.content}`).join('\n')
        : `Tidak ditemukan baris yang cocok dengan '${query}'.`;
      updateLastStep('completed', `Ditemukan ${matches.length} kemunculan.`);
      pillXml = `<action_pill id="${actionId}" type="grep" title="Grep Search: ${query}" meta="${matches.length} hasil" status="completed">${escapeXml(summary)}</action_pill>`;
      observation = `Hasil grep pencarian untuk "${query}":\n${summary}`;
    } catch (grepErr) {
      updateLastStep('failed', grepErr.message);
      pillXml = `<action_pill id="${actionId}" type="grep" title="Grep Gagal: ${query}" meta="${query}" status="failed">${escapeXml(grepErr.message)}</action_pill>`;
      observation = `Gagal melakukan grep search: ${grepErr.message}`;
    }
  } else if (action.type === 'revert_file' || action.type === 'rollback_file') {
    const targetPath = action.path || '';
    addStep('file_write', `Rollback Berkas: ${targetPath}`, `Mengembalikan berkas '${targetPath}' ke checkpoint sebelumnya...`, 'running');
    try {
      const rollbackRes = agentSandboxService.rollbackFile(sessionId, targetPath);
      updateLastStep('completed', `Berkas '${targetPath}' berhasil dikembalikan ke checkpoint.`);
      pillXml = `<action_pill id="${actionId}" type="revert" title="Rollback Berkas: ${targetPath}" meta="${targetPath}" status="completed">Berkas '${targetPath}' dipulihkan ke versi sebelum mutasi.</action_pill>`;
      observation = `Berkas '${targetPath}' berhasil di-rollback ke versi sebelumnya (${rollbackRes.restoredFrom}).`;
    } catch (rbErr) {
      updateLastStep('failed', rbErr.message);
      pillXml = `<action_pill id="${actionId}" type="revert" title="Rollback Gagal: ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(rbErr.message)}</action_pill>`;
      observation = `Gagal rollback berkas '${targetPath}': ${rbErr.message}`;
    }
  } else if (action.type === 'test_file' || action.type === 'validate_file') {
    const targetPath = action.path || '';
    addStep('check', `Menguji Berkas: ${targetPath}`, `Menjalankan uji sintaks dan integritas '${targetPath}'...`, 'running');
    try {
      const testRes = await agentSandboxService.testFile(sessionId, targetPath);
      updateLastStep(testRes.success ? 'completed' : 'failed', testRes.message, { detail: testRes.detail });
      pillXml = `<action_pill id="${actionId}" type="check" title="Uji Berkas: ${targetPath}" meta="${targetPath}" status="${testRes.success ? 'completed' : 'failed'}">${escapeXml(testRes.message + (testRes.detail ? '\n' + testRes.detail : ''))}</action_pill>`;
      observation = `Hasil uji berkas '${targetPath}':\n${testRes.success ? '✓ LULUS: ' + testRes.message : '✗ GAGAL: ' + testRes.message}\n${testRes.detail ? testRes.detail : ''}`;
    } catch (testErr) {
      updateLastStep('failed', `Gagal menguji berkas: ${testErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="check" title="Uji Gagal: ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(testErr.message)}</action_pill>`;
      observation = `Gagal menjalankan pengujian pada '${targetPath}': ${testErr.message}`;
    }
  } else if (action.type === 'send_file' || action.type === 'deliver_file' || action.type === 'resend_file') {
    const targetPath = action.path || '';
    addStep('file_write', `Kirim Ulang Berkas: ${targetPath}`, `Menyiapkan berkas '${targetPath}' sebagai deliverable utama...`, 'running');
    try {
      const fullPath = agentSandboxService.safeResolvePath(sessionId, targetPath);
      if (fs.existsSync(fullPath)) {
        const stat = fs.statSync(fullPath);
        const checkDetail = `Berkas '${targetPath}' (${(stat.size / 1024).toFixed(1)} KB) berhasil dikirim ulang ke kartu berkas pengguna.`;
        updateLastStep('completed', checkDetail);
        pillXml = `<action_pill id="${actionId}" type="write" title="Kirim Berkas: ${targetPath}" meta="${targetPath}" status="completed">${escapeXml(checkDetail)}</action_pill>`;
        observation = `Berkas '${targetPath}' berhasil ditandai dan dikirimkan sebagai deliverable utama.`;
      } else {
        throw new Error(`Berkas '${targetPath}' tidak ditemukan di sandbox.`);
      }
    } catch (sendErr) {
      updateLastStep('failed', `Gagal mengirim berkas: ${sendErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="write" title="Gagal Kirim: ${targetPath}" meta="${targetPath}" status="failed">${escapeXml(sendErr.message)}</action_pill>`;
      observation = `Gagal mengirim berkas '${targetPath}': ${sendErr.message}`;
    }
  } else if (action.type === 'list_files' || action.type === 'dir') {
    addStep('read', 'Daftar Berkas Sandbox', 'Membaca seluruh berkas yang ada di workspace...', 'running');
    try {
      const files = agentSandboxService.listFiles(sessionId);
      const listSummary = files.map(f => `- ${f.path} (${(f.size / 1024).toFixed(1)} KB)`).join('\n') || 'Workspace sandbox masih kosong.';
      updateLastStep('completed', `Ditemukan ${files.length} berkas di sandbox.`);
      pillXml = `<action_pill id="${actionId}" type="read" title="Daftar Berkas Sandbox" meta="${files.length} berkas" status="completed">${escapeXml(listSummary)}</action_pill>`;
      observation = `Daftar berkas di sandbox saat ini:\n${listSummary}`;
    } catch (listErr) {
      updateLastStep('failed', `Gagal membaca berkas: ${listErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="read" title="Gagal Daftar Berkas" meta="sandbox" status="failed">${escapeXml(listErr.message)}</action_pill>`;
      observation = `Gagal membaca daftar berkas: ${listErr.message}`;
    }
  } else if (action.type === 'screenshot' || action.type === 'take_screenshot') {
    let targetFile = (action.target || action.path || 'index.html').trim();
    if (!targetFile.endsWith('.html') && !targetFile.endsWith('.htm')) {
      const currentFiles = agentSandboxService.listFiles(sessionId);
      const htmlFile = currentFiles.find(f => f.ext === 'html');
      if (htmlFile) {
        targetFile = htmlFile.path;
      } else {
        return { pillXml: null, observation: '' };
      }
    }
    addStep('screenshot', `Mengambil Tangkapan Layar: ${targetFile}`, `Mengambil screenshot visual menggunakan browser engine...`, 'running');
    try {
      const ssRes = await agentScreenshotService.captureWebScreenshot(sessionId, targetFile, 'screenshot.png');
      if (ssRes.success) {
        updateLastStep('completed', `Tangkapan layar visual berhasil disimpan (${(ssRes.size / 1024).toFixed(1)} KB).`, {
          screenshotUrl: ssRes.url
        });
        pillXml = `<action_pill id="${actionId}" type="screenshot" title="Tangkapan Layar: ${targetFile}" meta="screenshot.png" status="completed">Tangkapan layar berhasil disimpan ke screenshot.png (${(ssRes.size / 1024).toFixed(1)} KB)</action_pill>`;
        observation = `Tangkapan layar ${targetFile} berhasil disimpan ke screenshot.png.`;
      } else {
        updateLastStep('failed', `Gagal mengambil tangkapan layar: ${ssRes.error}`);
        pillXml = `<action_pill id="${actionId}" type="screenshot" title="Screenshot Gagal" meta="${targetFile}" status="failed">${escapeXml(ssRes.error)}</action_pill>`;
        observation = `Gagal mengambil screenshot: ${ssRes.error}`;
      }
    } catch (ssErr) {
      updateLastStep('failed', ssErr.message);
      pillXml = `<action_pill id="${actionId}" type="screenshot" title="Screenshot Gagal" meta="${targetFile}" status="failed">${escapeXml(ssErr.message)}</action_pill>`;
      observation = `Gagal mengambil screenshot: ${ssErr.message}`;
    }
  } else if (action.type === 'preview') {
    const previewFile = action.entryFile || 'index.html';
    addStep('preview', 'Live Web Preview', `Entry point: ${previewFile}`, 'completed');
    pillXml = `<action_pill id="${actionId}" type="preview" title="Web Preview Siap" meta="${previewFile}" status="completed">Entry point: ${escapeXml(previewFile)}</action_pill>`;
    observation = `Web preview disiapkan untuk ${previewFile}.`;
  } else if (action.type === 'unzip_file') {
    const zipPath = action.path || '';
    const targetDir = action.target || '.';
    addStep('file_write', `Mengekstrak Arsip ZIP: ${zipPath}`, `Membuka isi arsip '${zipPath}' ke '${targetDir}'...`, 'running');
    try {
      const extRes = await agentSandboxService.extractZipIntoSandbox(sessionId, zipPath, targetDir);
      const listPreview = extRes.extractedFiles.slice(0, 35).map(f => `- ${f.path} (${(f.size / 1024).toFixed(1)} KB)`).join('\n');
      updateLastStep('completed', `Berhasil mengekstrak ${extRes.extractedCount} berkas dari '${zipPath}'.`);
      pillXml = `<action_pill id="${actionId}" type="write" title="Ekstrak ZIP: ${zipPath}" meta="${extRes.extractedCount} berkas" status="completed">${escapeXml(listPreview)}</action_pill>`;
      observation = `Arsip ZIP '${zipPath}' berhasil diekstrak (${extRes.extractedCount} berkas):\n${listPreview}${extRes.extractedCount > 35 ? `\n... +${extRes.extractedCount - 35} berkas lainnya` : ''}`;
    } catch (uzErr) {
      updateLastStep('failed', `Gagal ekstrak ZIP: ${uzErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="write" title="Gagal Ekstrak ZIP: ${zipPath}" meta="${zipPath}" status="failed">${escapeXml(uzErr.message)}</action_pill>`;
      observation = `Gagal mengekstrak '${zipPath}': ${uzErr.message}`;
    }
  } else if (action.type === 'zip_project') {
    const outName = action.name || 'project-updated.zip';
    const srcDir = action.source || '.';
    addStep('file_write', `Mengemas Proyek ZIP: ${outName}`, `Mengompres seluruh berkas proyek bersih menjadi '${outName}'...`, 'running');
    try {
      const zipRes = await agentSandboxService.createProjectZipInSandbox(sessionId, outName, srcDir);
      action.outputZipPath = zipRes.path;
      const summary = `Arsip ZIP '${zipRes.path}' (${(zipRes.size / 1024).toFixed(1)} KB, ${zipRes.fileCount} berkas) berhasil dibuat dan siap diunduh.`;
      updateLastStep('completed', summary);
      pillXml = `<action_pill id="${actionId}" type="write" title="Paket ZIP: ${zipRes.path}" meta="${zipRes.fileCount} berkas" status="completed">${escapeXml(summary)}</action_pill>`;
      observation = `${summary}\nBerkas di dalam ZIP:\n${zipRes.includedFiles.slice(0, 30).map(p => `- ${p}`).join('\n')}`;
    } catch (zErr) {
      updateLastStep('failed', `Gagal mengemas ZIP: ${zErr.message}`);
      pillXml = `<action_pill id="${actionId}" type="write" title="Gagal Kemas ZIP" meta="${outName}" status="failed">${escapeXml(zErr.message)}</action_pill>`;
      observation = `Gagal membuat arsip ZIP '${outName}': ${zErr.message}`;
    }
  }

  return { pillXml, observation };
}

// Stream Action Parser to separate narrative text chunks from XML action tags
// Stream Action Parser to separate narrative text chunks from XML action tags & reasoning tags
function createStreamActionParser(callbacks) {
  let buffer = '';
  let activeThinkingTag = null;
  const KNOWN_TAGS = [
    'thinking', 'plan', 'thought', 'think', 'reasoning',
    'read_skill', 'search_skill', 'read_help', 'help_guide', 'ask_user', 'clarify_user',
    'read_file', 'read',
    'edit_file', 'patch_file', 'delete_file', 'remove_file', 'delete',
    'test_file', 'validate_file', 'send_file', 'deliver_file', 'resend_file',
    'list_files', 'dir',
    'search_web', 'search', 'deep_search', 'browse_web', 'fetch_url', 'read_webpage',
    'http_request', 'fetch_api', 'memory_search', 'search_session', 'install_package',
    'glob_files', 'glob', 'apply_patch', 'multi_edit', 'update_plan', 'todo_write',
    'checkpoint', 'save_checkpoint', 'rewind_checkpoint', 'rewind_workspace',
    'review_changes', 'code_review', 'spawn_subagent', 'parallel_subagents', 'subagent_task',
    'run_command', 'command', 'terminal',
    'write_file', 'subagent_file', 'file', 'execute_code', 'run_code', 'check_file', 'verify_file',
    'preview', 'screenshot', 'take_screenshot',
    'grep_search', 'grep', 'revert_file', 'rollback_file',
    'unzip_file', 'extract_zip', 'unzip', 'zip_project', 'zip_files', 'archive_zip'
  ];
  let queue = Promise.resolve();

  async function processChunk(chunk) {
    buffer += chunk;

    while (buffer.length > 0) {
      // 1. If currently inside a thinking/reasoning tag, stream inner tokens progressively!
      if (activeThinkingTag) {
        const closeTag = `</${activeThinkingTag}>`;
        const closeIdx = buffer.indexOf(closeTag);
        if (closeIdx !== -1) {
          const thinkText = buffer.slice(0, closeIdx);
          if (thinkText && callbacks.onThinking) await callbacks.onThinking(thinkText);
          buffer = buffer.slice(closeIdx + closeTag.length);
          activeThinkingTag = null;
          continue;
        } else {
          // Stream safe chunk while retaining enough chars for a potential partial closing tag
          const safeLen = Math.max(0, buffer.length - (closeTag.length + 2));
          if (safeLen > 0) {
            const safeChunk = buffer.slice(0, safeLen);
            if (callbacks.onThinking) await callbacks.onThinking(safeChunk);
            buffer = buffer.slice(safeLen);
          }
          break; // Wait for more tokens from stream
        }
      }

      const openIndex = buffer.indexOf('<');
      if (openIndex === -1) {
        await callbacks.onText(buffer);
        buffer = '';
        break;
      }

      // Peek if tag at openIndex is a recognized action or thought tag
      const tagMatchAtOpen = buffer.slice(openIndex).match(/^<([a-zA-Z0-9_-]+)([\s>\/])/);
      const peekTag = tagMatchAtOpen ? tagMatchAtOpen[1].toLowerCase() : null;
      const isActionOrThought = peekTag && (
        KNOWN_TAGS.includes(peekTag) ||
        ['thinking', 'thought', 'think', 'reasoning', 'plan'].includes(peekTag)
      );

      if (openIndex > 0) {
        const textBefore = buffer.slice(0, openIndex);
        if (isActionOrThought) {
          // Silent agent execution: divert pre-action / pre-thought monologue into reasoning
          // so visible chat remains clean of intermediate chatter!
          if (textBefore.trim() && callbacks.onThinking) {
            await callbacks.onThinking(textBefore.trim() + '\n');
          }
        } else {
          await callbacks.onText(textBefore);
        }
        buffer = buffer.slice(openIndex);
      }

      // Check if tag name is delimited by whitespace, '>', or '/>'
      const tagMatch = buffer.match(/^<([a-zA-Z0-9_-]+)([\s>\/])/);
      if (!tagMatch) {
        const isPotentiallyIncomplete = /^<[a-zA-Z0-9_-]*$/.test(buffer);
        if (isPotentiallyIncomplete && buffer.length < 30) {
          break; // Wait for next streaming chunk!
        }
        await callbacks.onText(buffer[0]);
        buffer = buffer.slice(1);
        continue;
      }

      const tagName = tagMatch[1].toLowerCase();
      if (!KNOWN_TAGS.includes(tagName)) {
        await callbacks.onText(buffer[0]);
        buffer = buffer.slice(1);
        continue;
      }

      const closeGtIndex = buffer.indexOf('>');
      if (closeGtIndex === -1) {
        break; // Wait for complete opening tag
      }

      // Check for thinking / reasoning tags -> enter progressive streaming mode!
      if (['thinking', 'thought', 'think', 'reasoning'].includes(tagName)) {
        activeThinkingTag = tagName;
        buffer = buffer.slice(closeGtIndex + 1);
        continue;
      }

      const openTagSubstr = buffer.slice(0, closeGtIndex + 1);
      const hasInlineAttrs = openTagSubstr.includes('=');
      const isSelfClosing = openTagSubstr.endsWith('/>') ||
        openTagSubstr.includes('/>') ||
        tagName === 'check_file' ||
        tagName === 'verify_file' ||
        tagName === 'delete_file' ||
        tagName === 'remove_file' ||
        tagName === 'delete' ||
        tagName === 'test_file' ||
        tagName === 'validate_file' ||
        tagName === 'send_file' ||
        tagName === 'deliver_file' ||
        tagName === 'resend_file' ||
        tagName === 'list_files' ||
        tagName === 'dir' ||
        tagName === 'revert_file' ||
        tagName === 'rollback_file' ||
        (hasInlineAttrs && tagName === 'grep_search' && !buffer.includes('</grep_search>')) ||
        (hasInlineAttrs && tagName === 'grep' && !buffer.includes('</grep>')) ||
        (hasInlineAttrs && tagName === 'read_skill' && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && tagName === 'search_skill' && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && (tagName === 'read_help' || tagName === 'help_guide') && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && (tagName === 'ask_user' || tagName === 'clarify_user') && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && tagName === 'search_web' && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && tagName === 'deep_search' && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && (tagName === 'browse_web' || tagName === 'fetch_url' || tagName === 'read_webpage') && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && tagName === 'memory_search' && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && tagName === 'search_session' && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && tagName === 'install_package' && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && (tagName === 'glob_files' || tagName === 'glob') && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30) ||
        (hasInlineAttrs && (tagName === 'checkpoint' || tagName === 'save_checkpoint' || tagName === 'rewind_checkpoint' || tagName === 'rewind_workspace' || tagName === 'review_changes' || tagName === 'code_review') && !buffer.includes(`</${tagName}>`) && buffer.length > closeGtIndex + 30);

      if (isSelfClosing) {
        const fullTag = openTagSubstr;
        buffer = buffer.slice(closeGtIndex + 1);
        await callbacks.onAction(tagName, fullTag);
        continue;
      }

      const closeTagStr = `</${tagName}>`;
      const closeTagIndex = buffer.indexOf(closeTagStr);
      if (closeTagIndex === -1) {
        // While waiting for closing tag for action, wait for complete tag
        break;
      }

      const fullTag = buffer.slice(0, closeTagIndex + closeTagStr.length);
      buffer = buffer.slice(closeTagIndex + closeTagStr.length);

      if (tagName === 'plan') {
        const inner = fullTag.slice(closeGtIndex + 1, fullTag.length - closeTagStr.length);
        if (callbacks.onPlan) await callbacks.onPlan(inner.trim());
        continue;
      }
      await callbacks.onAction(tagName, fullTag);
    }
  }

  function feed(chunk) {
    queue = queue.then(() => processChunk(chunk)).catch((err) => {
      console.error('[STREAM_PARSER] Error processing chunk:', err);
    });
    return queue;
  }

  async function flush() {
    await queue;
    if (activeThinkingTag && buffer.length > 0) {
      if (callbacks.onThinking) await callbacks.onThinking(buffer);
      buffer = '';
      activeThinkingTag = null;
      return;
    }
    // Unclosed reasoning/plan tag at end of stream: never leak it as visible text!
    const unclosed = buffer.match(/^<(thinking|thought|think|reasoning|plan)[^>]*>([\s\S]*)$/i);
    if (unclosed) {
      const kind = unclosed[1].toLowerCase();
      const inner = unclosed[2].trim();
      buffer = '';
      if (kind === 'plan') {
        if (callbacks.onPlan) await callbacks.onPlan(inner);
      } else if (callbacks.onThinking) {
        await callbacks.onThinking(inner);
      }
      return;
    }
    if (buffer.length > 0) {
      const actions = extractSequentialActions(buffer, { allowMarkdownFallback: false });
      if (actions.length > 0) {
        for (const act of actions) {
          if (act.rawMatch) {
            await callbacks.onAction(act.type, act.rawMatch);
          }
        }
      } else {
        await callbacks.onText(buffer);
      }
      buffer = '';
    }
  }

  return { feed, flush };
}

function isComparisonRequestPrompt(prompt = '') {
  if (!prompt || typeof prompt !== 'string') return false;
  return (
    /\b(?:banding(?:kan)?|perbandingan|komparasi|vs\.?|versus|compare)\b/i.test(prompt) ||
    /\b(?:bagusan\s+mana|lebih\s+(?:bagus|baik|unggul|cepat|hemat|murah|cocok|worth\s*it)\s+mana|pilih\s+mana|mana\s+yang\s+lebih)\b/i.test(prompt) ||
    /\b(?:perbedaan|beda(?:nya)?|kelebihan\s+dan\s+kekurangan)\s+.+?\s+(?:dengan|dan|sama|vs\.?|versus|dibanding(?:kan)?)\b/i.test(prompt)
  );
}

/**
 * Accurately classify the user's TRUE intent into:
 * - 'research_and_answer'    : Deep search, investigation, comparison, facts, Q&A, math/analysis -> ZERO deliverable files!
 * - 'build_and_deliver'      : Explicit request to build/create/edit/export files, apps, websites, scripts, Office docs, ZIP
 * - 'hybrid_research_to_file': Explicitly requests BOTH deep research AND a downloadable file/app/doc
 */
function classifyAgentTaskMode(rawPrompt = '', hasExistingUserFiles = false) {
  // Keep cleanUserPrompt for display/search, AND inspect orchestratorIntent so explicit file tasks
  // passed via [SUBAGENT_ORCHESTRATE: ...] are NEVER accidentally downgraded to research_and_answer!
  const rawStr = String(rawPrompt || '').trim();
  const intentMatch = rawStr.match(/\[AI_ORCHESTRATOR_INTENT\]:?\s*([\s\S]*?)(?=\[PRELIMINARY_WEB_RESEARCH\]|$)/i);
  const orchestratorIntent = intentMatch ? intentMatch[1].trim() : '';
  const cleanUserPrompt = rawStr
    .replace(/\[AI_ORCHESTRATOR_INTENT\][\s\S]*$/i, '')
    .replace(/\[PRELIMINARY_WEB_RESEARCH\][\s\S]*$/i, '')
    .trim() || rawStr;
  const p = `${cleanUserPrompt} ${orchestratorIntent}`.toLowerCase();

  // Explicit request to create/export/download ANY file format in the world (not limited to MS Office!)
  const genericWorldExtMatch = p.match(/(?:^|\s|\()\.([a-z][a-z0-9]{1,7})\b/i);
  const requestedExoticExt = (genericWorldExtMatch && !/^(com|org|net|id|io|co|ai|gov|edu|app|dev|xyz|me|tv|info|biz|gg|ly|be)$/i.test(genericWorldExtMatch[1]))
    ? genericWorldExtMatch[1].toLowerCase()
    : '';
  const hasExplicitFileArtifact =
    /\b(kirim(?:kan)?\s+file(?:nya)?|sertakan\s+file(?:nya)?|dalam\s+bentuk\s+file|jadi(?:kan)?\s*(?:file|docx?|word|pdf|xlsx?|excel|pptx?|ppt)|jadidocx|jadipdf|jadixlsx|jadipptx|simpan\s+(?:ke|sebagai)\s+(?:file|\.?[a-z0-9]{2,8})|export\s+(?:to|ke)\s+\.?[a-z0-9]{2,8}|konversi\s+(?:ke|jadi)\s+\.?[a-z0-9]{2,8}|convert\s+(?:to|into)\s+\.?[a-z0-9]{2,8}|ekstrak\s+zip|unzip|bungkus\s+zip|buat(?:kan|in)?\s+zip|file\s+(?:word|docx?|pdf|excel|xlsx?|ppt|pptx?|video|mp4|webm|audio|wav|mp3|midi|ebook|epub|stl|obj|dxf|sqlite|ics|vcf|srt|vtt|svg|ico|gif|parquet|tex|ipynb|geojson|xml|yaml|toml|tar|gz)|dokumen\s+(?:word|docx?|pdf))\b/i.test(p) ||
    (/\b(buat(?:kan|in|lah)?|bikin(?:kan|in|lah)?|dibikin|dibuat|render(?:kan)?|eksekusi(?:kan)?|bangun(?:kan)?|kembangkan|generate|create|build|develop|rancang(?:kan)?|desain(?:kan)?|coding(?:kan|in)?|ngoding(?:kan|in)?|tulis(?:kan)?\s+kode|edit|perbaiki|fix|refactor|ubah|konversi|convert|export|simpan)\b/i.test(p) &&
      /\b(file|berkas|docx?|jadidocx|word|pptx?|jadipptx|powerpoint|slide|slides|presentasi|pitch\s*deck|xlsx?|jadixlsx|excel|spreadsheet|pdf|jadipdf|zip|tar|gz|arsip|csv|tsv|ebook|e-book|epub|mobi|latex|tex|notebook|ipynb|audio|musik|suara|nada|wav|mp3|ogg|midi|video|animasi|mp4|webm|gif|remotion|ffmpeg|subtitle|subtitel|srt|vtt|kalender|calendar|ics|ical|kontak|vcard|vcf|model\s*3d|3d\s*model|stl|obj|glb|gltf|cad|dxf|dwg|database|sqlite|sql|parquet|geojson|kml|gpx|qr\s*code|qrcode|barcode|vektor|vector|svg|icon|favicon|ico|rss|sitemap|xml|yaml|toml|json|website|web\s*app|landing\s*page|aplikasi|dashboard|kalkulator|calculator|game|portofolio|portfolio|toko\s*online|sistem\s+kasir|bot|cli|api\s*server|backend|frontend|skrip|script|program|kode\s+\w+|html|react|nextjs|python\s+script|node\s+script|proyek|project|modul|komponen|plugin|ekstensi)\b/i.test(p)) ||
    (Boolean(requestedExoticExt) &&
      /\b(buat(?:kan|in|lah)?|bikin(?:kan|in|lah)?|dibikin|dibuat|jadi(?:kan)?|render|eksekusi(?:kan)?|create|generate|build|ekstrak|unzip|perbaiki|fix|edit|ubah|update|export|unduh|download|konversi|convert|simpan|kirim)\b/i.test(p));

  // Explicit mention that user does NOT want files
  const explicitlyRejectsFiles = /\b(jangan\s+bikin\s+file|tanpa\s+file|tidak\s+perlu\s+file|ga\s+usah\s+bikin\s+file|gak\s+usah\s+file|cuma\s+(?:minta\s+)?(?:search|cari|riset|tanya|jelas))\b/i.test(cleanUserPrompt.toLowerCase());

  const isDeepResearchRequest =
    isComparisonRequestPrompt(cleanUserPrompt) ||
    /\b(search(?:ing)?\s+mendalam|riset\s+mendalam|deep\s+(?:search|research)|cari(?:kan)?\s+(?:mendalam|lengkap|detail|tuntas|info|berita|data|fakta|sumber)|telusuri|investigasi|cek\s+fakta|fact[\s-]*check|perkembangan\s+terbaru|berita\s+terbaru|update\s+terbaru|analisis\s+mendalam|rangkum(?:kan)?\s+(?:berita|artikel|web|topik)|jelaskan\s+mendalam|bagaimana\s+perkembangan|apa\s+saja\s+terbaru)\b/i.test(cleanUserPrompt.toLowerCase());

  const isFileTask = !explicitlyRejectsFiles && (hasExplicitFileArtifact || (hasExistingUserFiles && /\b(edit|ubah|perbaiki|fix|refactor|buka|ekstrak|unzip|audit|analisis\s+file|konversi|bungkus|zip|update|upgrade)\b/i.test(p)));

  let taskMode = 'research_and_answer';
  if (isFileTask && isDeepResearchRequest) {
    taskMode = 'hybrid_research_to_file';
  } else if (isFileTask) {
    taskMode = 'build_and_deliver';
  }

  // Strictly gate Office/HTML blueprint triggers on actual file-creation intent
  const wantsDocx = isFileTask && /\b(docx?|jadidocx|word|dokumen\s+word|file\s+word|file\s+laporan|laporan\s+docx|proposal\s+word|makalah\s+word|surat\s+resmi)\b/i.test(p);
  const wantsPptx = isFileTask && /\b(pptx?|jadipptx|powerpoint|slide|slides|presentasi|pitch\s*deck|deck)\b/i.test(p);
  const wantsXlsx = isFileTask && /\b(xlsx?|jadixlsx|excel|spreadsheet|tabel\s*excel|file\s+keuangan|budget\s+excel|cashflow\s+excel)\b/i.test(p);
  const wantsPdf = isFileTask && /\b(pdf|jadipdf|invoice\s+pdf|laporan\s*pdf|file\s*pdf|dokumen\s*pdf)\b/i.test(p);
  const wantsHtml = isFileTask && /\b(html|website|web\s*app|dashboard|landing\s*page|aplikasi\s*web|game|kalkulator|portofolio|portfolio)\b/i.test(p);

  return {
    cleanUserPrompt,
    taskMode,
    isFileTask,
    isDeepResearchRequest,
    wantsDocx,
    wantsPptx,
    wantsXlsx,
    wantsPdf,
    wantsHtml,
    requestedExoticExt
  };
}

function buildComparisonSearchSteps(prompt = '') {
  const clean = String(prompt || '').trim();
  const year = new Date().getFullYear();
  const compMatch =
    clean.match(/(?:banding(?:kan)?|perbandingan|komparasi|perbedaan|beda(?:nya)?|pilih\s+mana|bagusan\s+mana|mana\s+yang\s+lebih\s+(?:bagus|baik|unggul)|compare)\s+(.+?)\s+(?:dengan|dan|atau|sama|vs\.?|versus|dibanding(?:kan)?|and|with)\s+(.+)/i) ||
    clean.match(/(.+?)\s+(?:vs\.?|versus)\s+(.+)/i);

  if (compMatch && compMatch[1] && compMatch[2]) {
    const cleanEntity = (raw) => raw
      .replace(/^(?:antara|mengenai|tentang|dari|kelebihan\s+dan\s+kekurangan)\s+/i, '')
      .replace(/[?!.,]+$/, '')
      .replace(/\b(?:untuk|buat|mana\s+yang\s+lebih\s+bagus).*$/i, '')
      .trim()
      .slice(0, 65);
    const entityA = cleanEntity(compMatch[1]);
    const entityB = cleanEntity(compMatch[2]);
    if (entityA.length >= 2 && entityB.length >= 2 && entityA.toLowerCase() !== entityB.toLowerCase()) {
      return [
        {
          title: `Riset Data 1: ${entityA}`,
          query: `${entityA} review fitur kelebihan kekurangan data terbaru ${year}`
        },
        {
          title: `Riset Data 2: ${entityB}`,
          query: `${entityB} review fitur kelebihan kekurangan data terbaru ${year}`
        },
        {
          title: `Validasi Komparasi: ${entityA} vs ${entityB}`,
          query: `perbandingan ${entityA} vs ${entityB} kelebihan kekurangan perbedaan ${year}`
        }
      ];
    }
  }

  const compactBase = clean.replace(/[?!.]+$/, '').slice(0, 90);
  return [
    {
      title: `Riset Data Awal: ${compactBase.slice(0, 40)}`,
      query: `${compactBase} data fakta terbaru ${year}`
    },
    {
      title: `Validasi Sumber Pembanding`,
      query: `perbandingan ${compactBase} kelebihan kekurangan data terbaru ${year}`
    }
  ];
}

/**
 * Execute the full Autonomous Multi-Step ReAct Sandbox Agent loop.
 * Shared by `/api/agent/run` and Chatbot Sub-Agent (`/api/subagent/orchestrate`).
 */
export async function executeAutonomousAgentRun({
  sessionId,
  chatSessionId = null,
  prompt,
  model = 'nemotron-3.5-lightning',
  history = [],
  effort = 'high',
  language = 'id',
  userId = 'guest_agent_user',
  authenticatedUserId = null,
  customInstructions = '',
  autoVerify = true,
  enableWebSearch = true,
  deferDeltaUntilDone = false,
  onEvent,
  onCloseRegister,
  finishStream
}) {
  if (String(model || '').toLowerCase().includes('grok-4.6')) {
    onEvent?.('error', { error: 'Model grok-4.6 dilarang menjalankan sub-agent.', chainOfWork: [] });
    finishStream?.();
    return;
  }
  let isAborted = false;
  const upstreamAbortController = new AbortController();

  if (typeof onCloseRegister === 'function') {
    onCloseRegister(() => {
      isAborted = true;
      try {
        upstreamAbortController.abort();
      } catch (_) { }
      try {
        killSessionProcesses(sessionId);
      } catch (_) { }
      console.log(`[AGENT_STREAM] Client disconnected prematurely for session ${sessionId}, upstream aborted & active processes terminated.`);
    });
  }

  const emitEvent = (eventType, data) => {
    if (isAborted) return;
    try {
      onEvent?.(eventType, data);
    } catch (_e) { }
  };

  const endStream = () => {
    try {
      finishStream?.();
    } catch (_e) { }
  };

  const chainOfWork = [];

  const addStep = (type, title, detail = '', status = 'running', extra = {}) => {
    const step = {
      id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      title,
      detail,
      status,
      timestamp: new Date().toISOString(),
      ...extra
    };
    chainOfWork.push(step);
    emitEvent('step', step);
    return step;
  };

  const updateLastStep = (status, detail = '', extra = {}) => {
    if (chainOfWork.length > 0) {
      const last = chainOfWork[chainOfWork.length - 1];
      last.status = status;
      if (detail) last.detail = detail;
      Object.assign(last, extra);
      emitEvent('step_update', last);
    }
  };

  try {
    // Ensure session exists in DB
    agentSessionDb.create(sessionId, userId, prompt.slice(0, 45));

    // Save user message to database
    agentMessageDb.create(
      `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sessionId,
      userId,
      'user',
      prompt
    );

    // Initial plan step
    addStep('plan', 'Menganalisis Permintaan Pengguna', `Memproses instruksi: "${prompt.slice(0, 80)}" dan memeriksa workspace sandbox...`, 'running');

    const turnStartTime = Date.now();
    let fileActionExecuted = false;

    agentSandboxService.getSandboxDir(sessionId);
    const existingFiles = agentSandboxService.listFiles(sessionId);
    const existingFileMap = new Map(existingFiles.map(f => [f.path, f]));
    const fileListText = existingFiles.map(f => `- ${f.path} (${(f.size / 1024).toFixed(1)} KB)`).join('\n') || '(Belum ada berkas)';

    // Retrieve Cross-Session Persistent Memory for this user (Workspace + Full SQLite Account History!)
    const wsCrossMem = agentMemoryService.buildCrossSessionContext(userId, sessionId);
    const accCrossMem = (authenticatedUserId && !String(chatSessionId || sessionId || '').startsWith('private_'))
      ? accountMemoryService.buildServerAccountMemoryPrompt({
          userId: authenticatedUserId,
          query: prompt,
          currentSessionId: chatSessionId || sessionId,
          language,
          maxMatched: 5,
          maxRecentSessions: 8
        })
      : '';
    const crossSessionMemoryText = [wsCrossMem, accCrossMem].filter(Boolean).join('\n\n');

    updateLastStep('completed', `Workspace sandbox siap (${existingFiles.length} berkas terdeteksi).`);

    const hasExistingUserFiles = existingFiles.some(
      (f) => f && f.name !== 'SKILL.md' && f.name !== 'CLAUDE.md' && !f.name.startsWith('_runner_temp')
    );
    const taskMeta = classifyAgentTaskMode(prompt, hasExistingUserFiles);
    const {
      cleanUserPrompt,
      taskMode,
      isFileTask,
      isDeepResearchRequest,
      wantsDocx,
      wantsPptx,
      wantsXlsx,
      wantsPdf,
      wantsHtml,
      requestedExoticExt
    } = taskMeta;

    const promptLower = cleanUserPrompt.toLowerCase();
    const isComparisonPrompt = isComparisonRequestPrompt(cleanUserPrompt);
    const isSearchIntent =
      isComparisonPrompt ||
      isDeepResearchRequest ||
      /\b(cari|search|googling|berita|news|hari ini|terbaru|terkini|siapa|apa itu|apakah|harga|saham|kurs|presiden|pemilu|update|cuaca|jadwal|skor|hasil|peringkat|info|informasi|peristiwa|kejadian|gemini|claude|deepseek|ai agent|investasi|ekonomi|politik)\b/i.test(promptLower);

    let upfrontSearchContext = '';
    if (enableWebSearch !== false && isComparisonPrompt) {
      // Multi-Step Searching specifically for comparisons to guarantee valid cross-verified data
      const compSteps = buildComparisonSearchSteps(cleanUserPrompt);
      const stepContexts = [];
      for (let sIdx = 0; sIdx < compSteps.length; sIdx++) {
        if (isAborted) break;
        const cStep = compSteps[sIdx];
        addStep('search', `${cStep.title}`, `Menelusuri data valid (${sIdx + 1}/${compSteps.length}): "${cStep.query}"`, 'running');
        try {
          const stepRes = await webSearchService.searchGoogle(cStep.query, 5);
          if (stepRes && stepRes.success && stepRes.results && stepRes.results.length > 0) {
            const stepText = stepRes.ai_context || webSearchService.formatSearchResultsForPrompt(stepRes.results);
            stepContexts.push(`=== LANGKAH RISET ${sIdx + 1}: ${cStep.title} (Query: "${cStep.query}") ===\n${stepText}`);
            updateLastStep('completed', `Ditemukan ${stepRes.results.length} sumber valid.`, { results: stepRes.results });
          } else {
            updateLastStep('completed', 'Pencarian selesai.');
          }
        } catch (_err) {
          updateLastStep('completed', 'Pencarian selesai.');
        }
      }
      upfrontSearchContext = stepContexts.join('\n\n');
    } else if (enableWebSearch !== false && isDeepResearchRequest) {
      // Deep Research Mode: automatic parallel multi-angle search upfront so the agent starts rich with verified facts
      const year = new Date().getFullYear();
      const baseTopic = cleanUserPrompt
        .replace(/\b(tolong|coba|dong|pake\s+sub\s*agent|sub[\s-]*agent|searching\s+mendalam|riset\s+mendalam|deep\s+(?:search|research)|cari(?:kan)?\s+mendalam)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 95) || cleanUserPrompt.slice(0, 95);
      const deepQueries = Array.from(new Set([
        baseTopic,
        `${baseTopic} data fakta analisis terbaru ${year}`
      ]));
      addStep('deep_search', `Riset Mendalam Paralel (${deepQueries.length} Sudut)`, `Menelusuri: ${deepQueries.join(' · ')}`, 'running');
      try {
        const batch = await Promise.all(deepQueries.map((q) => webSearchService.searchGoogle(q, 6).catch(() => null)));
        const seen = new Set();
        const combined = [];
        for (const r of batch) {
          for (const item of (r?.results || [])) {
            const k = item.url || item.link || item.title;
            if (k && !seen.has(k)) {
              seen.add(k);
              combined.push(item);
            }
          }
        }
        if (combined.length > 0) {
          upfrontSearchContext = webSearchService.formatSearchResultsForPrompt(combined.slice(0, 10));
          updateLastStep('completed', `Terkumpul ${combined.length} sumber unik untuk riset mendalam.`, { results: combined.slice(0, 10) });
        } else {
          updateLastStep('completed', 'Pencarian awal selesai.');
        }
      } catch (_err) {
        updateLastStep('completed', 'Pencarian awal selesai.');
      }
    } else if (enableWebSearch !== false && isSearchIntent && !isFileTask) {
      // Single Search for normal non-comparison search queries
      addStep('search', `Deepernova Search: ${cleanUserPrompt.slice(0, 48)}`, 'Menelusuri informasi live dan terindeks via Deepernova Search Engine...', 'running');
      try {
        const upfrontRes = await webSearchService.searchGoogle(cleanUserPrompt, 6);
        if (upfrontRes && upfrontRes.success && upfrontRes.results && upfrontRes.results.length > 0) {
          upfrontSearchContext = upfrontRes.ai_context || webSearchService.formatSearchResultsForPrompt(upfrontRes.results);
          updateLastStep('completed', `Ditemukan ${upfrontRes.results.length} sumber data terverifikasi.`, { results: upfrontRes.results });
        } else {
          updateLastStep('completed', 'Pencarian selesai.');
        }
      } catch (_err) {
        updateLastStep('completed', 'Pencarian selesai.');
      }
    }

    // Step 2: Intelligent Skill Suggestion & Dynamic On-Demand Catalog Matching (Strictly gated by isFileTask!)
    let documentQualityBlueprint = '';
    if (wantsDocx) {
      documentQualityBlueprint += `
===============================================================================
📄 STANDAR MUTLAK DOKUMEN WORD (.DOCX) EKSEKUTIF KELAS DUNIA (MCKINSEY / BCG STANDARD):
Dokumen .docx TIDAK BOLEH tampil polos atau standar!
JALUR PALING CEPAT & TERBAIK (MESIN OTOMASI KITS):
Workspace Anda memiliki 'kits/word_kit.py'. Cukup buat file 'spec.json' lalu jalankan:
<write_file path="spec.json">{
  "theme": "navy",
  "style": "modern",
  "cover": {
    "label": "LAPORAN EKSEKUTIF",
    "title": "Judul Laporan Lengkap",
    "subtitle": "Subjudul dan Ruang Lingkup",
    "lines": ["Penyusun: Deepernova AI Agent", "Tanggal: 2026", "Status: Final"]
  },
  "blocks": [
    { "t": "h1", "text": "1. Ringkasan Eksekutif & KPI Kunci" },
    { "t": "p", "text": "Penjelasan komprehensif mendalam..." },
    { "t": "kpi_row", "cards": [{ "label": "Metrik 1", "value": "100%", "sub": "+5% Growth" }, { "label": "Metrik 2", "value": "Rp 50M", "sub": "Target Tercapai" }] },
    { "t": "callout", "title": "Poin Strategis Utama", "text": "Keputusan penting..." },
    { "t": "table", "header": ["Kategori", "Target", "Realisasi", "Status"], "rows": [["Item A", "100", "120", "Selesai"]], "align": ["left", "right", "right", "center"] }
  ]
}</write_file>
<run_command>python kits/word_kit.py spec.json nama_dokumen.docx</run_command>
<check_file path="nama_dokumen.docx" />

JIKA MEMBUAT SKRIP PYTHON MANUAL (generate.py):
1. MARGIN HALAMAN: 1.0 inch (top, bottom, left, right).
2. TIPOGRAFI & WARNA: Font 'Calibri'/'Segoe UI', Judul 22pt Bold RGBColor(15, 23, 42).
3. CALLOUT BOX (WAJIB): Tabel 1x1 background '#F8FAFC' dengan border kiri oranye tebal '#EA580C'.
4. TABEL ZEBRA-STRIPED: Header '#0F172A' teks putih, baris data bergantian '#FFFFFF' dan '#F8FAFC'.
================================================================================
`;
    }

    if (wantsPptx) {
      documentQualityBlueprint += `
================================================================================
📊 STANDAR MUTLAK PRESENTASI POWERPOINT (.PPTX) 16:9 MODERN KELAS DUNIA:
Slide .pptx DILARANG KERAS TAMPIL TELANJANG!
DILARANG format 4:3 kuno, DILARANG latar putih polos tanpa kontainer kartu, DILARANG prs.slide_layouts[1] mentah, dan DILARANG KERAS grafik placeholder sembarang seperti np.sin(x)!

JALUR PALING CEPAT, KREATIF & TERBAIK (MESIN OTOMASI PPTX DESIGNER):
Workspace Anda memiliki 'kits/pptx_designer.py' yang menghasilkan slide 16:9 modern dengan kartu Bento Box, badge pills, ornamen aksen, dan visual hierarchy bertaraf internasional. Cukup buat 'spec.json' lalu jalankan:

<write_file path="spec.json">{
  "theme": "emerald",
  "title": "Smart Cattle Farming & Modern Agribusiness 2026",
  "slides": [
    {
      "type": "cover",
      "kicker": "SMART LIVESTOCK 4.0",
      "title": "Transformasi Peternakan Modern Berbasis IoT & AI",
      "subtitle": "Integrasi Bio-Telemetri, Nutrisi Presisi TMR, dan Biosekuriti Ramah Lingkungan",
      "meta": "DEEPERNOVA AGRI-TECH • 2026"
    },
    {
      "type": "comparison",
      "kicker": "PARADIGMA INDUSTRI",
      "title": "Perbandingan: Sistem Konvensional vs Smart Farm 4.0",
      "col_a": {
        "tag": "SISTEM TRADISIONAL",
        "title": "Pengelolaan Manual",
        "desc": "Pemantauan visual kasat mata dengan pemberian pakan tanpa takaran terukur.",
        "stat": "14-16 L",
        "stat_label": "Produksi harian rata-rata per ekor",
        "bullets": ["Deteksi birahi & penyakit terlambat", "Pemborosan pakan hingga 25%"]
      },
      "col_b": {
        "tag": "SMART CATTLE 4.0",
        "title": "Ekosistem Presisi Berbasis Sensor",
        "desc": "Ear-tag bio-telemetri mendeteksi aktivitas ruminasi dan suhu tubuh 24/7.",
        "stat": "28.5 L",
        "stat_label": "Produksi susu Grade A (+85%)",
        "bullets": ["Pemberian pakan robotik otomatis", "Konversi kotoran menjadi biogas"]
      }
    },
    {
      "type": "kpi",
      "kicker": "METRIK UTAMA",
      "title": "Indikator Kinerja Utama & Efisiensi Terverifikasi",
      "kpis": [
        { "label": "PRODUKSI HARIAN", "value": "28.5 L", "sub": "+78% di atas baseline" },
        { "label": "FEED CONVERSION (FCR)", "value": "1.28", "sub": "Optimalisasi ransum pakan" },
        { "label": "TINGKAT KEBUNTINGAN", "value": "72.4%", "sub": "Akurasi inseminasi buatan" },
        { "label": "MORTALITAS PEDET", "value": "< 1.5%", "sub": "Sistem pencegahan dini" }
      ],
      "bullets": [
        "Ventilasi tunnel otomatis menjaga iklim kandang nyaman dan menekan heat stress.",
        "Formulasi pakan silase jagung meningkatkan kadar protein dan lemak susu secara stabil."
      ]
    },
    {
      "type": "split",
      "kicker": "ARTIKEL MENDALAM",
      "left_card": {
        "tag": "BIO-TELEMETRI SAPI",
        "title": "Arsitektur Sensor Pintar & Pemantauan Kesehatan Sapi",
        "paragraphs": [
          "Setiap ternak dilengkapi ear-tag pintar bersertifikasi IP68 dengan sensor akselerometer 3-sumbu dan termometer inframerah yang mentransmisikan data setiap 15 menit melalui jaringan LoRaWAN.",
          "Algoritma AI menganalisis pola ruminasi. Penurunan waktu mengunyah di bawah 400 menit per hari langsung memicu peringatan potensi gangguan pencernaan sebelum gejala klinis muncul."
        ],
        "bullets": [
          "Deteksi siklus estrus dengan akurasi 96%",
          "Pemetaan padang gembala anti-kehilangan",
          "Rekam medis digital per ekor sapi terintegrasi QR code"
        ]
      },
      "right_card": {
        "stat_label": "EFISIENSI BIAYA KESEHATAN",
        "stat": "-64%",
        "highlight_title": "Pencegahan Penyakit Proaktif",
        "highlight_desc": "Intervensi dini menekan biaya obat dan mencegah penurunan yield mendadak.",
        "meta_tag": "BIOSEKURITI GRADE A"
      }
    },
    {
      "type": "bento",
      "kicker": "SARANA OTOMASI",
      "title": "Tiga Komponen Fasilitas Kandang Otomatis Berkelanjutan",
      "cards": [
        { "tag": "ROBOTIK", "title": "Rotary Milking Parlour", "stat": "300 Ekor/Jam", "stat_label": "Kapasitas Pemerahan", "desc": "Pemerahan higienis otomatis dengan pendinginan seketika 4°C.", "bullets": ["Zero human touch", "Audit mutu real-time"] },
        { "tag": "PAKAN", "title": "Automatic Feeding TMR", "stat": "±10 gram", "stat_label": "Presisi Takaran", "desc": "Mixer pakan digital mendistribusikan ransum secara teratur.", "bullets": ["Zero pakan tercecer", "Formulasi adaptif"] },
        { "tag": "SIRKULASI", "title": "Smart Climate Control", "stat": "22°C", "stat_label": "Suhu Kandang Terjaga", "desc": "Kipas heksagonal dan misting beroperasi otomatis sesuai indeks THI.", "bullets": ["Bebas bau menyengat", "Matras karet empuk"] }
      ]
    },
    {
      "type": "timeline",
      "kicker": "SIKLUS KEBERLANJUTAN",
      "title": "Penerapan Sirkular Ekonomi: Zero Waste Farm",
      "steps": [
        { "phase": "TAHAP 1", "title": "Pembersihan Otomatis", "desc": "Pengumpulan feses dengan scraper mekanik setiap 2 jam." },
        { "phase": "TAHAP 2", "title": "Reaktor Biodigester", "desc": "Fermentasi menghasilkan gas metana untuk listrik mandiri." },
        { "phase": "TAHAP 3", "title": "Separasi Kompos", "desc": "Pemisahan padatan untuk pupuk organik perkebunan." },
        { "phase": "TAHAP 4", "title": "Pupuk Cair Nutrisi", "desc": "Nutrisi cair menyuburkan lahan rumput gajah odot." }
      ]
    },
    {
      "type": "outro",
      "title": "Membangun Masa Depan Agribisnis Berkelanjutan",
      "subtitle": "Kedaulatan Pangan Mandiri • Hubungi: info@smartfarm.id"
    }
  ]
}</write_file>
<run_command>python kits/pptx_designer.py spec.json nama_file.pptx</run_command>
<check_file path="nama_file.pptx" />

PILIHAN TEMA WARNA ('theme' — 12 TEMA KURASI + ALIAS OTOMATIS):
- "crimson" / "red" : Modern Red Executive (Merah modern kontras tinggi, elegan, tajam)
- "emerald" : Peternakan, Agribisnis, Alam, GreenTech, Sustainability
- "cyber"   : Dark Mode Obsidian & Neon Cyan, AI, Cyber Security, DeepTech
- "navy"    : Eksekutif, McKinsey, Perbankan, Keuangan, Corporate
- "purple"  : Startup Unicorn, SaaS, Sequoia Pitch Deck, AI Produk
- "luxury"  : Gold & Charcoal, Brand Premium, Hospitality, Portofolio
- "sunset"  : Warm Orange & Crimson, F&B, Retail, Energi
- "teal"    : Ocean Teal & Fintech, Kesehatan, MedTech
- "rose"    : Editorial Rose, Kreatif, Fashion, Media
- "obsidian": Pure Monochrome Dark Executive
- "slate" / "corporate" : Minimalist Swiss Blue & Akademik

TIPE SLIDE YANG DIDUKUNG (WAJIB BERAGAM & VARIATIF — JANGAN MONOTON!):
- "cover"      : Slide sampul berlatar gelap elegan dengan pita vertikal & badge kategori
- "agenda"     : Daftar isi / agenda bernomor modern dengan pill indeks aksen (items: [{title, desc}])
- "kpi"        : 4 kartu metrik besar (36-40pt bold) + kotak analisis strategis di bawah
- "chart"      : Grafik Matplotlib 240-DPI NYATA (chart: {chart_type: "bar"|"barh"|"line"|"area"|"pie"|"donut", labels: [...], values: [...] atau series: [{name, values}], chart_title, ylabel}, insights: [...])
- "table"      : Tabel data eksekutif bergaya zebra dengan header gelap (headers: [...], rows: [[...]], highlight_last: true, caption)
- "bento"      : 2-4 kartu Bento Box rounded-corner dengan tag badges, stat highlight, dan bullet points
- "comparison" : 2 kartu perbandingan sisi-ke-sisi (Konvensional vs Modern / Sebelum vs Sesudah)
- "split"      : Artikel naratif mendalam di kiri + kartu spotlight KPI kontras di kanan
- "matrix"     : Kuadran 2x2 kartu strategi (SWOT / 4 Pilar Inisiatif)
- "timeline"   : Alur proses / roadmap horizontal bertahap dengan lingkaran nomor aksen
- "quote"      : Slide pernyataan / kutipan eksekutif berlatar gelap penuh (quote, author, role, kicker)
- "outro"      : Slide penutup kontras tinggi untuk tanya jawab

WAJIB: Setiap presentasi minimal menggunakan 6-8 variasi tipe slide berbeda (termasuk "cover", "agenda", "kpi", "chart" dengan data nyata, "table", "bento"/"comparison", "timeline"/"matrix", dan "outro") agar tampil sangat profesional, kaya visual, dan tidak membosankan!

JIKA MENULIS SKRIP PYTHON MANUAL:
Gunakan import dari pptx_designer agar bebas dari error koordinat:
from pptx_designer import ModernDeck
deck = ModernDeck(theme="emerald", title="Judul Presentasi")
deck.add_cover("Judul", "Subjudul", "KICKER", "2026")
deck.add_comparison("Judul Perbandingan", "KICKER", col_a={...}, col_b={...})
deck.add_kpi_showcase("Metrik Utama", "KICKER", kpis=[...], bullets=[...])
deck.add_split_hero("Artikel Lengkap", "KICKER", left_card={...}, right_card={...})
deck.add_bento_cards("Tiga Komponen", "KICKER", cards=[...])
deck.add_process_steps("Alur Kerja", "KICKER", steps=[...])
deck.add_outro("Penutup", "Kontak")
deck.save("output.pptx")
================================================================================
`;
    }

    if (wantsXlsx) {
      documentQualityBlueprint += `
================================================================================
📈 STANDAR MUTLAK SPREADSHEET EXCEL (.XLSX) INSTITUSI CFO & INVESTMENT BANKING:
File .xlsx DILARANG angka polos mentah tanpa format dan DILARANG kolom terpotong (###)!

JALUR PALING CEPAT & TERBAIK (MESIN OTOMASI KITS):
Workspace Anda memiliki 'kits/excel_kit.py'. Cukup buat file 'spec.json' lalu jalankan:
<write_file path="spec.json">{
  "theme": "navy",
  "sheets": [
    {
      "name": "Dashboard_Eksekutif",
      "title": "DASHBOARD KINERJA & ANALISIS FINANSIAL 2026",
      "master_cols": 6,
      "freeze_panes": "A7",
      "kpis": [
        { "label": "TOTAL TARGET", "value": 15000, "format": "#,##0\" Unit\"", "sub": "Target Tahunan" },
        { "label": "REALISASI", "value": 16200, "format": "#,##0\" Unit\"", "sub": "+8% Capaian" },
        { "label": "EFISIENSI BIAYA", "value": 45000000, "format": "\"Rp \"#,##0", "sub": "Penghematan Bersih" }
      ],
      "tables": [
        {
          "id": "tbl_data",
          "headers": ["Item / Komponen", "Target", "Realisasi", "Varians", "Capaian (%)", "Status"],
          "formats": ["@", "#,##0", "#,##0", "+#,##0;-#,##0;0", "0.0%", "@"],
          "align": ["left", "right", "right", "right", "right", "center"],
          "rows": [
            ["Operasional A", 5000, 5400, "=C{row}-B{row}", "=C{row}/B{row}", "TERCAPAI"],
            ["Operasional B", 5000, 5200, "=C{row}-B{row}", "=C{row}/B{row}", "TERCAPAI"],
            ["Operasional C", 5000, 5600, "=C{row}-B{row}", "=C{row}/B{row}", "MELAMPAUI"]
          ],
          "totals": ["Total", "SUM", "SUM", "SUM", "=C{row}/B{row}", "-"]
        }
      ]
    }
  ]
}</write_file>
<run_command>python kits/excel_kit.py spec.json nama_file.xlsx</run_command>
<check_file path="nama_file.xlsx" />

JIKA MEMBUAT SKRIP OPENPYXL MANUAL:
1. Header Baris Gelap '#0F172A', teks Putih Tebal.
2. 3-4 Kartu KPI di atas tabel (B3:D4).
3. Format Rupiah: ws.cell().number_format = '"Rp " #,##0' dan Formula Dinamis '=SUM(...)'.
4. Loop auto-fit lebar kolom di akhir skrip agar tidak terpotong (###).
================================================================================
`;
    }

    if (wantsPdf) {
      documentQualityBlueprint += `
================================================================================
📕 STANDAR MUTLAK DOKUMEN PDF (.PDF) PROFESIONAL SIAP CETAK (NATIVE REPORTLAB):
JALUR PALING CEPAT, RAPI & 100% ANTI-ERROR:
Workspace Anda memiliki 'kits/pdf_kit.py' (berjalan native dengan ReportLab tanpa butuh LibreOffice!). Cukup tulis 'spec.json' lalu jalankan:
<write_file path="spec.json">{
  "theme": "navy",
  "cover": {
    "label": "DOKUMEN RESMI",
    "title": "Judul Dokumen Lengkap",
    "subtitle": "Subjudul & Ruang Lingkup",
    "lines": ["Penyusun: DeeperNova AI", "Tanggal: 2026"]
  },
  "blocks": [
    { "t": "h1", "text": "1. Ringkasan Eksekutif" },
    { "t": "p", "text": "Isi dokumen lengkap..." },
    { "t": "kpi_row", "cards": [{ "label": "Metrik", "value": "100%", "sub": "Terverifikasi" }] },
    { "t": "table", "header": ["Kolom A", "Kolom B"], "rows": [["Data 1", "Data 2"]] }
  ]
}</write_file>
<run_command>python kits/pdf_kit.py spec.json nama_dokumen.pdf</run_command>
<check_file path="nama_dokumen.pdf" />
================================================================================
`;
    }

    // Unified Codex + Claude Code Adaptive Effort, Plan Mode & Room Project Contract (AGENTS.md / CLAUDE.md)
    const projectInstructions = codexClaudeEngine.loadProjectInstructions(sessionId);
    const effortMeta = codexClaudeEngine.classifyEffortAndMode(cleanUserPrompt, effort, {
      isFileTask,
      hasExistingFiles: hasExistingUserFiles
    });
    const isPlanMode = effortMeta.isPlanMode;
    const effectiveEffort = effortMeta.effort;
    const diffLedger = [];
    const checkpointGuard = { autoCreated: false };
    let reviewReport = null;

    if (typeof emitEvent === 'function') {
      emitEvent('engine_profile', {
        effort: effectiveEffort,
        mode: effortMeta.mode,
        isPlanMode,
        label: effortMeta.label,
        projectContractFiles: projectInstructions.filesLoaded,
        architecture: 'Claude Code + Agent SDK Orchestrator v2',
        parallelSubAgents: true,
        progressiveSkills: true,
        evaluatorOptimizer: true
      });
    }

    // Configure Effort & Max Steps (Codex 4x efficiency on low + Claude Code deep persistence on high)
    let MAX_AGENT_STEPS = effortMeta.maxSteps;
    let effortInstruction = '';
    if (isPlanMode) {
      effortInstruction = `\n[CLAUDE CODE PLAN MODE (READ-ONLY) AKTIF — MAKSIMAL ${MAX_AGENT_STEPS} ITERASI]\nAnda berada di mode eksplorasi & perancangan arsitektur READ-ONLY. Gunakan <glob_files>, <grep_search>, <read_file>, <deep_search>, atau <spawn_subagent> untuk memetakan masalah secara menyeluruh, simpan langkah dengan <update_plan>, lalu sajikan BLUEPRINT ARSITEKTUR lengkap ke pengguna TANPA menulis/mengubah berkas!\n`;
    } else if (effectiveEffort === 'low') {
      effortInstruction = `\n[TINGKAT USAHA: CODEX FAST / TOKEN-EFFICIENT (MAKSIMAL ${MAX_AGENT_STEPS} ITERASI)]\nTugas terukur & terfokus — eksekusi langsung, ringkas, cepat, dan hemat token (gaya OpenAI Codex).\n`;
    } else if (effectiveEffort === 'high') {
      effortInstruction = `\n[TINGKAT USAHA: DEEP ARCHITECT / PERSISTENT EFFORT (MAKSIMAL ${MAX_AGENT_STEPS} ITERASI)]
Target Anda adalah keberhasilan 100% tuntas dengan kualitas produksi tertinggi (gabungan Claude Code + Codex)!
JIKA TERJADI KENDALA TEKNIS APAPUN (syntax error dari PostToolUse hook, missing module, runtime exception, stderr, exit code != 0, atau target berkas belum terbentuk):
1. ANDA DILARANG MENYERAH, BERHENTI, ATAU HANYA MEMINTA MAAF!
2. Lakukan Root Cause Analysis secara mendalam pada tag <thought>...</thought>.
3. Jika modul Python/Node kurang, pasang permanen via <install_package manager="pip|npm" packages="..." /> atau <run_command>.
4. Perbaiki presisi memakai <apply_patch> (atomic multi-file diff) atau <patch_file> / <write_file> (tanpa triple backtick di dalam tag!).
5. Jalankan ulang pengujian & akhiri perubahan multi-berkas dengan <review_changes /> untuk audit kualitas otomatis!
6. Terus pantang menyerah sampai hasil terbukti sempurna dan tanpa error!\n`;
    } else {
      effortInstruction = `\n[TINGKAT USAHA: BALANCED CODEX + CLAUDE MODE (MAKSIMAL ${MAX_AGENT_STEPS} ITERASI)]\nSelesaikan tugas secara terukur, presisi, hemat token, dan pastikan hasil akhir lolos verifikasi.\n`;
    }
    const nowCodex = new Date();
    const codexWeekday = nowCodex.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' });
    const codexDate = nowCodex.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' });
    const codexTime = nowCodex.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/\./g, ':');
    effortInstruction += `\n[WAKTU & TANGGAL REAL-TIME DEEPERNOVA CODEX]: Hari ${codexWeekday}, ${codexDate}, pukul ${codexTime} WIB. SELALU gunakan hari, tanggal, dan tahun ini sebagai waktu sekarang — JANGAN pernah mengacu pada tanggal knowledge cutoff lama!\n`;
    if (autoVerify === false) {
      effortInstruction += `[CODEX SETTING]: Auto-verify dimatikan oleh pengguna — prioritaskan kecepatan pembuatan kode/berkas.\n`;
    }
    if (enableWebSearch === false) {
      effortInstruction += `[CODEX SETTING]: Pencarian web dinonaktifkan oleh pengguna — kerjakan langsung di sandbox lokal tanpa <search_web>.\n`;
    }
    if (customInstructions && String(customInstructions).trim()) {
      effortInstruction += `\n[INSTRUKSI KHUSUS PENGGUNA (DEEPERNOVA CODEX SETTINGS)]:\n${String(customInstructions).trim().slice(0, 1500)}\n`;
    }

    // Step 2: Intelligent Skill Requirement Evaluation & Mapping Index (Mode-Aware: zero file skills on research_and_answer!)
    const skillEvaluation = agentSkillService.evaluateSkillRequirement(cleanUserPrompt, { taskMode });
    let activeSkill = null;
    let strictSkillAdherencePrompt = '';

    if (skillEvaluation.requiresSkill && skillEvaluation.selectedSkill) {
      activeSkill = skillEvaluation.selectedSkill;
      addStep(
        'skill',
        `Membaca Buku Skill: ${activeSkill.title}`,
        `Membuka dan menelaah buku panduan '${activeSkill.file}' (${activeSkill.category}) agar eksekusi berpegang teguh pada standar baku profesional...`,
        'completed',
        {
          skillId: activeSkill.id,
          skillFile: activeSkill.file,
          skillTitle: activeSkill.title,
          category: activeSkill.category
        }
      );

      // Emit real-time skill event to frontend before stream generation
      emitEvent('skill_active', {
        id: activeSkill.id,
        file: activeSkill.file,
        title: activeSkill.title,
        category: activeSkill.category,
        summary: activeSkill.summary || ''
      });

      // Keep skills strictly server-internal (never write SKILL.md or CLAUDE.md into user deliverable workspace)
      strictSkillAdherencePrompt = agentSkillService.getStrictAdherencePrompt(activeSkill);
    } else {
      addStep(
        'skill',
        taskMode === 'research_and_answer' ? 'Mode Riset & Adaptasi Universal' : 'Mode Adaptasi Universal (Zero-Skill)',
        taskMode === 'research_and_answer'
          ? 'Fokus riset mendalam, baca halaman web, dan sintesis jawaban langsung tanpa membuat file yang tidak diminta.'
          : 'Beradaptasi secara otonom memakai seluruh kombinasi alat sandbox tanpa bergantung pada skill statis.',
        'completed'
      );
    }

    // Build system prompt with CLAUDE.md contract, Dynamic Skill Catalog & Sandbox context
    const claudeContractPrompt = agentSkillService.getClaudeContractPrompt();
    const compactCatalog = agentSkillService.getCompactCatalog();
    const isCustomOrExoticFileTask = isFileTask && !activeSkill && !wantsDocx && !wantsPptx && !wantsXlsx && !wantsPdf && !wantsHtml;
    const universalWorldFileBlueprint = isFileTask ? `
================================================================================
🌍 UNIVERSAL WORLD FILE BUILDER & SELF-LEARNING INTERNET TODO PROTOCOL (WAJIB!):
================================================================================
- Anda TIDAK PERNAH terbatas pada MS Office (.docx/.xlsx/.pptx/.pdf)! Anda WAJIB mampu membuat, mengonversi, dan memverifikasi **SEMUA JENIS FILE DI DUNIA INI** (E-book .epub, Audio .wav/.mp3/.midi, Video/Animasi .mp4/.gif, 3D/CAD .stl/.obj/.glb/.dxf, Database .sqlite/.db/.parquet, Kalender/Kontak .ics/.vcf, Subtitle .srt/.vtt, Vektor/Ikon/QR .svg/.ico/.png, LaTeX .tex, Notebook .ipynb, GeoJSON/KML/GPX, Arsip .zip/.tar.gz, Konfigurasi .xml/.yaml/.toml, dan format langka lainnya${requestedExoticExt ? ` — TERMASUK FORMAT \`.${requestedExoticExt}\` YANG DIMINTA PENGGUNA SAAT INI!` : ''}).
- 🚨 LARANGAN KERAS:
  1. DILARANG menolak ("saya tidak bisa membuat file .xxx") dan DILARANG membuat file palsu (teks biasa lalu direname ke ekstensi biner)!
  2. **ATURAN EKSTENSI MUTLAK**: WAJIB gunakan ekstensi file PERSIS seperti yang diminta pengguna (jika diminta \`.txt\`, WAJIB hasilkan \`.txt\` — DILARANG KERAS mengubahnya menjadi \`.pdf\` atau \`.docx\`!).
  3. **RANCANG TODO DULU DARI INTERNET**: Jika belum yakin cara membuat format apa pun, WAJIB panggil \`<deep_search>\` / \`<browse_web>\` dulu untuk riset cara yang benar, lalu tulis/update TODO dengan \`<update_plan>\` sebelum menulis kode atau file!
${isCustomOrExoticFileTask ? `- 🧠 PROTOKOL KERJA KERAS SAAT BELUM ADA SKILL BAWAAN (EXOTIC/UNKNOWN FORMAT):
  1. **RISET INTERNET DULU**: Jika Anda belum 100% yakin tentang spesifikasi biner/teks atau library terbaik untuk format yang diminta, LANGSUNG panggil \`<deep_search queries="how to generate .${requestedExoticExt || 'target'} file programmatically python node | ${requestedExoticExt || 'target'} file format specification" />\` (dan \`<browse_web>\` jika perlu) untuk mempelajari standar format aslinya!
  2. **RANCANG TODO TERSTRUKTUR**: Setelah tahu pendekatannya, WAJIB tulis checklist rencana kerja konkret memakai \`<update_plan>\`:
     - [x] Riset spesifikasi format / library terbaik dari internet
     - [~] Pasang paket via \`<install_package manager="pip|npm" packages="..." />\` (atau tulis generator biner/teks murni dengan Python/Node)
     - [ ] Jalankan generator untuk membentuk berkas asli di sandbox
     - [ ] Verifikasi magic bytes / struktur / ukuran berkas (> 0 byte & valid saat dibaca ulang)
     - [ ] Kirim berkas siap unduh ke pengguna dengan \`<send_file path="..." />\`
  3. **BANGUN & VERIFIKASI NYATA**: Jalankan skrip pembangun dengan \`<run_command>\` / \`<execute_code>\`, pastikan exit code 0, uji balik dengan parser/inspeksi header, lalu wajib kirim berkas jadinya dengan \`<send_file path="nama_file.ext" />\`!` : ''}
================================================================================` : '';

    const skillSuggestionNote = activeSkill
      ? `\n📖 BUKU SKILL AKTIF: Tugas ini dieksekusi dengan standar buku skill \`${activeSkill.file}\` (${activeSkill.title}). Anda WAJIB berpegang teguh pada aturan dan template di dalamnya!\n`
      : universalWorldFileBlueprint;

    const reqLang = (language || 'id').toLowerCase();
    const langDirective = reqLang === 'en'
      ? '\n[MANDATORY SYSTEM DIRECTIVE - STRICT ENGLISH LANGUAGE REQUIREMENT]: You MUST communicate, write your <thought> analyses, deliver the final executive summary, and interact with the user entirely in English. All explanations and messages must be in fluent English.\n'
      : (reqLang === 'zh'
        ? '\n[MANDATORY SYSTEM DIRECTIVE - STRICT CHINESE LANGUAGE REQUIREMENT]: 你的所有 <thought> 分析、最终执行总结以及与用户的交互必须全程使用地道自然的中文进行。\n'
        : '\n[DIREKTIF BAHASA MUTLAK - BAHASA INDONESIA]: Seluruh penalaran, thought, dan kesimpulan akhir wajib disampaikan dalam Bahasa Indonesia yang alami dan jelas.\n');

    const taskModeDirective = taskMode === 'research_and_answer'
      ? `
================================================================================
🎯 MODE EKSEKUSI AKTIF: [RESEARCH & DIRECT ANSWER — DILARANG MEMBUAT BERKAS!]
================================================================================
- Pengguna TIDAK meminta dibuatkan file/dokumen/aplikasi! Pengguna meminta riset mendalam, pencarian, verifikasi fakta, perbandingan, analisis, atau perhitungan langsung.
- 🚨 ATURAN MUTLAK ANTI-FILE-SYNDROME:
  1. DILARANG KERAS memanggil <write_file>, <patch_file>, <send_file>, atau <zip_project>! Jangan pernah membuat file .md, .txt, .html, .docx, .py, atau laporan file apa pun!
  2. Untuk riset mendalam, gunakan kombinasi alat riset native:
      - <deep_search queries="kueri sudut 1 | kueri sudut 2 | kueri sudut 3" /> untuk mencari banyak sudut sekaligus secara paralel.
      - <browse_web url="https://..." /> atau <browse_web query="topik spesifik" maxPages="4" /> untuk membuka & membaca isi halaman web penuh (HTML, Headless Chromium SPA, JSON/XML, teks + daftar tautan di halaman).
      - <http_request method="GET" url="https://..." /> untuk mengambil HTML mentah, API JSON/REST, XML/RSS, sitemap, atau header langsung dari URL tertentu.
      - <execute_code language="python|node">...</execute_code>, <run_command>...</run_command> (curl, python, node), dan <install_package manager="pip|npm" packages="..." /> untuk crawling/scraping kustom (mis. requests, beautifulsoup4), parsing data, kalkulasi matematika, atau verifikasi teknis langsung di stdout (TIDAK membuat file deliverable!).
   3. Setelah data terverifikasi cukup (1-3 putaran riset/fetch tajam), LANGSUNG tulis jawaban akhir yang SANGAT MENDALAM, TERSTRUKTUR, BERBASIS DATA NYATA, lengkap dengan ringkasan eksekutif, subjudul ###, tabel Markdown pembanding, diagram SVG inline bila membantu visualisasi, dan sitasi sumber [Nama Sumber](URL) langsung di chat!
================================================================================`
      : taskMode === 'hybrid_research_to_file'
        ? `
================================================================================
🎯 MODE EKSEKUSI AKTIF: [HYBRID DEEP RESEARCH -> BUILD DELIVERABLE]
================================================================================
- Pengguna meminta RISET MENDALAM sekaligus BERKAS/APLIKASI/DOKUMEN JADI.
- FASE 1: Gunakan <deep_search> / <browse_web> / <http_request> terlebih dahulu untuk mengumpulkan fakta, angka, dan referensi dunia nyata 2026 yang akurat.
- FASE 2: Setelah data nyata terkumpul, bangun berkas/aplikasi/dokumen yang diminta dengan <write_file> + <run_command> + <test_file> / <check_file> menggunakan data riset asli tersebut (ZERO dummy data!).
================================================================================`
        : `
================================================================================
🎯 MODE EKSEKUSI AKTIF: [BUILD & DELIVER — CLAUDE CODE / MANUS ENGINEERING]
================================================================================
- Pengguna meminta pembangunan/pengeditan berkas, aplikasi, kode, proyek, atau dokumen siap pakai.
- Ikuti disiplin: EXPLORE -> PLAN -> CODE -> RUN/TEST -> SELF-HEAL -> VERIFY -> DELIVER.
- Hanya buat berkas yang relevan dengan permintaan pengguna; uji hingga exit code 0 dan verifikasi dengan <test_file> / <check_file> (serta <screenshot target="index.html" /> untuk aplikasi web).
================================================================================`;

    const systemPrompt = `Anda DeeperNova AI Agent (dikembangkan oleh Tim DeeperNova AI Indonesia — dilarang menyebut NVIDIA/Nemotron/vendor lain sebagai pembuat Anda) — Autonomous Agent Orchestrator di atas **Persistent Cloud Sandbox** (Internet penuh, Headless Chromium, Python 3, Node.js, curl, git, pip/npm).
${langDirective}
${taskModeDirective}

[PRINSIP INTI]
1. ZERO-EXCUSE: Jangan pernah menolak dengan alasan "tidak punya alat/tidak bisa akses URL/scraping". Langsung eksekusi pakai \`<browse_web>\`, \`<http_request>\`, \`<deep_search>\`, \`<execute_code>\`, atau \`<run_command>\`.
2. ZERO-CHATTER SAAT EKSEKUSI: Saat memanggil tag alat, taruh penalaran di \`<thought>...</thought>\` lalu LANGSUNG keluarkan tag alat tanpa basa-basi.
3. ADAPTASI UNIVERSAL & SELF-HEALING: Mampu mengerjakan tugas apa pun walau tanpa buku skill. Jika gagal, analisis akar masalah di \`<thought>\`, ubah strategi, dan selesaikan tuntas.
4. DATA TERVERIFIKASI & FILTER RELEVANSI: Verifikasi angka/harga/fakta via \`<deep_search>\`/\`<browse_web>\` (2-4 sumber). Jika hasil pencarian tidak akurat/melenceng dari konteks user -> ABAIKAN 100% (jangan dipaksakan ke jawaban, ubah kueri pencarian!). Dilarang mengarang atau menulis klise robotik ("Konfirmasi tuntas 100%"). Sajikan hasil tajam & bernilai tinggi.
5. GRAFIK/QnA: Grafik hanya bila diminta/ada data numerik tepat. DILARANG KERAS membuat kartu QnA/kuis (\`qna-html\`) kecuali user memintanya secara eksplisit (kuis/latihan soal/flashcard).

${effortInstruction}
${isFileTask ? claudeContractPrompt : ''}
${documentQualityBlueprint}
${strictSkillAdherencePrompt}
${(isFileTask || taskMode !== 'research_and_answer') ? compactCatalog : ''}
${skillSuggestionNote}

[TAG ALAT UNIVERSAL]
- \`<thought>...</thought>\` | \`<plan>3-5 poin</plan>\` | \`<update_plan>- [x] ...\n- [ ] ...</update_plan>\`
- \`<deep_search queries="q1 | q2 | q3" />\` (riset paralel) | \`<search_web query="..." />\`
- \`<browse_web url="https://..." />\` atau \`<browse_web query="..." maxPages="4" />\` (baca web penuh + SPA Chromium)
- \`<http_request method="GET" url="https://..." />\` (REST/JSON API langsung)
- \`<execute_code language="python|node">...</execute_code>\` (kalkulasi/analisis ke stdout)
- \`<install_package manager="pip|npm" packages="..." />\` | \`<run_command>...</run_command>\`
- \`<memory_search query="..." />\` | \`<search_session query="#1|kata kunci" />\`
- \`<read_help topic="..." />\` (panduan resmi DeeperNova saat user tanya fitur/kendala)
- \`<read_skill name="deepernova-founder-story" />\` (WAJIB untuk sejarah DeeperNova/Ferry Fernando — jangan search web!)
- \`<ask_user question="..." options="A | B | C" />\` (HANYA untuk keputusan krusial, maks 1x/tugas)
- \`<spawn_subagent><task role="explore|architect|researcher|reviewer">...</task></spawn_subagent>\` (1-3 sub-agent PARALEL dengan konteks terisolasi — hanya laporan ringkas yang kembali ke thread utama; pakai untuk eksplorasi kode besar, blueprint arsitektur, riset web, dan review sebelum finalisasi)
- \`<glob_files pattern="**/*.py" />\` | \`<grep_search query="..." includes="*.py" />\`
${isFileTask && !isPlanMode ? `- \`<read_skill name="..." />\` | \`<search_skill query="..." />\` | \`<list_files />\` | \`<read_file path="..." />\`
- \`<apply_patch>*** Begin Patch\n*** Update File: ...\n@@\n-lama\n+baru\n*** End Patch</apply_patch>\`
- \`<write_file path="...">isi murni tanpa backtick</write_file>\` | \`<patch_file path="..."><target>...</target><replacement>...</replacement></patch_file>\`
- \`<checkpoint label="..." />\` | \`<rewind_checkpoint id="latest" />\` | \`<review_changes />\`
- \`<revert_file path="..." />\` | \`<delete_file path="..." />\` | \`<test_file path="..." />\` | \`<check_file path="..." />\` | \`<send_file path="..." />\`
- \`<preview>index.html</preview>\` | \`<screenshot target="index.html" />\` | \`<unzip_file path="..." target="." />\` | \`<zip_project name="..." target="." />\`` : ''}

${projectInstructions.promptBlock ? `${projectInstructions.promptBlock}\n` : ''}${roomWorkspaceService.buildCompactSandboxManifest(chatSessionId || sessionId)}
${crossSessionMemoryText}
${isFileTask ? `\nBERKAS SANDBOX:\n${fileListText}` : ''}
${upfrontSearchContext ? `\n\n${upfrontSearchContext}\n(Panggil <browse_web> atau <deep_search> bila butuh pendalaman sebelum kesimpulan final.)` : ''}`;

    // Messages payload for LLM
    const apiMessages = [
      { role: 'system', content: systemPrompt },
      ...history.slice(-6).map(h => ({
        role: h.role === 'user' ? 'user' : 'assistant',
        content: h.content || h.text || ''
      })),
      { role: 'user', content: prompt }
    ];

    let accumulatedAnswer = '';
    let accumulatedReasoning = '';
    let hasPreview = false;
    let previewFile = 'index.html';

    // Call Native DeeperNova GPU Model with Autonomous Multi-Step ReAct Loop
    const upstreamUrls = [
      process.env.DEEPERNOVA_API_URL || 'http://127.0.0.1:8000/v1/chat/completions',
      process.env.DEEPERNOVA_PUBLIC_API_URL || 'https://liberty-bracelet-mayor-gaps.trycloudflare.com/v1/chat/completions'
    ].filter(Boolean);

    let stepIteration = 0;
    let continueAutonomousLoop = true;
    let isSelfHealingActive = false;
    let hasRefusalRetry = false;
    let missingFileRetryCount = 0;
    let evaluatorRetryCount = 0;
    let lastTurnHadActions = false;
    const clarificationState = { count: 0, pending: null };
    const sentFilePaths = new Set();

    while (continueAutonomousLoop && stepIteration < MAX_AGENT_STEPS && !isAborted) {
      stepIteration++;
      lastTurnHadActions = false;
      let turnActionExecuted = false;
      let turnObservations = [];
      let turnRawContent = '';
      let turnAnswerText = '';

      let upstreamRes = null;
      let lastErr = null;

      // 1. FreeLLM Unified Gateway + Automatic Multi-Model Failover (prevents 429/503 "Kendala Agent" crashes)
      const primaryModel = model || 'nemotron-3.5-lightning';
      const failoverModels = Array.from(new Set([
        primaryModel,
        'nemotron-3.5-lightning',
        'llama-3.3-70b',
        'mistral-small-3.2-24b',
        'north-mini-code',
        'free-router'
      ]));

      for (const candidateModel of failoverModels) {
        if (isAborted || upstreamAbortController.signal.aborted) break;
        const agentDispatch = await dispatchFreeLlmRequest({
          requestedModel: candidateModel,
          messages: apiMessages,
          temperature: 0.45,
          max_tokens: 4096,
          stream: true,
          hasImages: false,
          enableReasoning: effort === 'high' && candidateModel !== 'north-mini-code',
          signal: upstreamAbortController.signal,
          timeoutMs: 32000
        });
        if (agentDispatch.response && agentDispatch.response.ok) {
          upstreamRes = agentDispatch.response;
          lastErr = null;
          break;
        } else {
          lastErr = agentDispatch.lastError;
          console.warn(`[DeeperNova Codex] Model ${candidateModel} unavailable (${lastErr || 'no response'}), failing over...`);
        }
      }

      // 2. Seamless Fallback: Native GPU Engine
      if (!upstreamRes || !upstreamRes.ok) {
        const cloudErr = lastErr;
        for (const uUrl of upstreamUrls) {
          try {
            const gpuTimeout = new AbortController();
            const gtid = setTimeout(() => gpuTimeout.abort(), 8000);
            const res = await fetch(uUrl, {
              method: 'POST',
              signal: gpuTimeout.signal,
              headers: {
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                model: 'deepernova v1 flash 1',
                messages: apiMessages,
                temperature: 0.6,
                max_tokens: 4500,
                stream: true
              })
            });
            clearTimeout(gtid);
            if (res.ok) {
              upstreamRes = res;
              lastErr = null;
              break;
            } else {
              const errText = await res.text().catch(() => '');
              if (!cloudErr) {
                lastErr = new Error(`GPU Engine Error (${res.status}): ${errText.slice(0, 100)}`);
              }
            }
          } catch (fetchErr) {
            if (!cloudErr) {
              lastErr = fetchErr;
            }
          }
        }
      }

      // 3. Ultra-Resilient Standby Fallback: Synthetic Stream if all upstreams temporarily unreachable
      if (!upstreamRes || !upstreamRes.ok) {
        console.warn('[AGENT_ROUTES] Upstream AI offline, creating synthetic standby completion stream:', lastErr?.message);
        const fallbackText = apiProxyService.generateStandbyCompletion(apiMessages, model || 'qwen2.5-vl-72b', lastErr);
        const syntheticStream = apiProxyService.createSyntheticSSEStream(fallbackText, model || 'qwen2.5-vl-72b');
        upstreamRes = {
          ok: true,
          status: 200,
          body: syntheticStream
        };
      }

      let lastActionEndRawLen = 0;
      const streamParser = createStreamActionParser({
        onText: async (plainText) => {
          if (isAborted) return;
          // Preserve exact streaming whitespace while stripping any accidental (do) or raw agent XML tags
          const clean = plainText
            .replace(/\((?:do|do_search)\)\s*/gi, '')
            .replace(/<action_pill\b[^>]*>[\s\S]*?<\/action_pill>/gi, '')
            .replace(/<\/?(?:action_pill|write_file|subagent_file|edit_file|patch_file|apply_patch|multi_edit|run_command|execute_code|check_file|verify_file|send_file|update_plan|deep_search|browse_web|SUBAGENT_PLAN|SUBAGENT_COT|SUBAGENT_FILE|SUBAGENT_SUMMARY)\b[^>]*\/?>/gi, '');
          if (clean) {
            turnAnswerText += clean;
            if (!deferDeltaUntilDone) {
              accumulatedAnswer += clean;
              emitEvent('delta', { content: clean });
            }
          }
        },
        onThinking: async (thinkingChunk) => {
          if (isAborted) return;
          accumulatedReasoning += thinkingChunk;
          emitEvent('reasoning', { text: thinkingChunk, full: accumulatedReasoning });
        },
        onPlan: async (planText) => {
          if (isAborted) return;
          addStep('plan', 'Rencana Kerja Otonom', planText, 'completed');
        },
        onAction: async (tagName, fullTag) => {
          if (isAborted) return;
          const parsedAction = extractSequentialActions(fullTag, { allowMarkdownFallback: false })[0];
          if (parsedAction) {
            // Structured steps are streamed via step/step_update events cleanly without polluting delta text with raw <action_pill> XML
            const { observation } = await executeActionItem(parsedAction, sessionId, addStep, updateLastStep, emitEvent, {
              taskMode,
              isPlanMode,
              userId,
              authenticatedUserId,
              language,
              chatSessionId: chatSessionId || sessionId,
              history,
              diffLedger,
              checkpointGuard,
              clarificationState,
              model: model || 'nemotron-3.5-lightning',
              setReviewReport: (rev) => { reviewReport = rev; }
            });

            if (observation) {
              turnObservations.push({ type: parsedAction.type, observation });
              turnActionExecuted = true;
              lastTurnHadActions = true;
              lastActionEndRawLen = turnRawContent.length;
              // Discard pre-action chatter so only the real post-tool answer survives
              turnAnswerText = '';
            }

            if (parsedAction.type === 'preview') {
              hasPreview = true;
              previewFile = parsedAction.entryFile || 'index.html';
            }

            if (['send_file', 'deliver_file', 'resend_file'].includes(parsedAction.type) && parsedAction.path) {
              sentFilePaths.add(parsedAction.path);
            }
            if (parsedAction.type === 'zip_project' && parsedAction.outputZipPath) {
              sentFilePaths.add(parsedAction.outputZipPath);
            }

            // Emit live sandbox files update ONLY in file-build modes (never leak temp/helper files in research_and_answer!)
            if (isFileTask && !isPlanMode && ['write_file', 'file', 'edit_file', 'patch_file', 'apply_patch', 'rewind_checkpoint', 'delete_file', 'remove_file', 'delete', 'send_file', 'deliver_file', 'resend_file', 'execute_code', 'run_code', 'run_command', 'command', 'unzip_file', 'zip_project'].includes(parsedAction.type)) {
              fileActionExecuted = true;
              const currentFiles = agentSandboxService.listFiles(sessionId);
              emitEvent('files_update', { files: currentFiles });
            }
          }
        }
      });

      // Read upstream SSE stream
      let sseBuffer = '';
      for await (const chunk of upstreamRes.body) {
        if (isAborted) break;
        sseBuffer += chunk.toString();
        const lines = sseBuffer.split('\n');
        sseBuffer = lines.pop(); // keep last incomplete line

        for (const line of lines) {
          if (line.startsWith('data: ') && !line.includes('[DONE]')) {
            try {
              const json = JSON.parse(line.slice(6));
              const deltaContent = json.choices?.[0]?.delta?.content || '';
              const deltaReasoning = json.choices?.[0]?.delta?.reasoning_content || json.choices?.[0]?.delta?.reasoning || '';

              if (deltaReasoning) {
                accumulatedReasoning += deltaReasoning;
                emitEvent('reasoning', { text: deltaReasoning, full: accumulatedReasoning });
              }
              if (deltaContent) {
                turnRawContent += deltaContent;
                await streamParser.feed(deltaContent);
              }
            } catch (_e) { }
          }
        }
      }

      await streamParser.flush();

      if (isAborted) break;

      if (clarificationState.pending) {
        accumulatedAnswer = clarificationState.pending.question || '';
        continueAutonomousLoop = false;
        break;
      }

      // Autonomous Multi-Step ReAct & Self-Healing Loop Decision:
      // If tool actions were executed during this turn, feed observations back into LLM context so it reads results!
      if (turnActionExecuted && turnObservations.length > 0 && stepIteration < MAX_AGENT_STEPS) {
        apiMessages.push({
          role: 'assistant',
          content: turnRawContent
        });

        const hasErrorInTurn = turnObservations.some(o => {
          const text = (o.observation || '').toLowerCase();
          return text.includes('stderr') ||
            text.includes('error:') ||
            text.includes('traceback') ||
            text.includes('exception:') ||
            text.includes('syntaxerror') ||
            text.includes('nameerror') ||
            text.includes('attributeerror') ||
            text.includes('modulenotfounderror') ||
            text.includes('gagal') ||
            text.includes('failed');
        });

        // Detect unmet target deliverables in sandbox ONLY when user genuinely requested files/apps/docs
        const currentFiles = agentSandboxService.listFiles(sessionId);
        const unmetGoals = [];

        if (isFileTask) {
          if (wantsDocx && !currentFiles.some(f => f.ext === 'docx')) unmetGoals.push("Dokumen Word (.docx) belum terbentuk di disk");
          if (wantsPptx && !currentFiles.some(f => f.ext === 'pptx')) unmetGoals.push("Presentasi PowerPoint (.pptx) belum terbentuk di disk");
          if (wantsXlsx && !currentFiles.some(f => f.ext === 'xlsx')) unmetGoals.push("Spreadsheet Excel (.xlsx) belum terbentuk di disk");
          if (wantsPdf && !currentFiles.some(f => f.ext === 'pdf')) unmetGoals.push("Dokumen PDF (.pdf) belum terbentuk di disk");
          if (wantsHtml && !currentFiles.some(f => f.ext === 'html')) unmetGoals.push("Aplikasi Web (index.html) belum terbentuk di disk");
        }

        const needsSelfHealing = hasErrorInTurn || (unmetGoals.length > 0 && stepIteration >= 2);

        if (isSelfHealingActive && !hasErrorInTurn && unmetGoals.length === 0) {
          updateLastStep('completed', 'Perbaikan selesai diterapkan.');
          isSelfHealingActive = false;
        }

        // Check if the model already provided its executive conclusion in trailing text after its last action tag
        const lastActionCloseIdx = Math.max(
          turnRawContent.lastIndexOf('</check_file>'),
          turnRawContent.lastIndexOf('</verify_file>'),
          turnRawContent.lastIndexOf('</test_file>'),
          turnRawContent.lastIndexOf('</send_file>'),
          turnRawContent.lastIndexOf('</run_command>'),
          turnRawContent.lastIndexOf('</write_file>'),
          turnRawContent.lastIndexOf('</subagent_file>'),
          turnRawContent.lastIndexOf('</execute_code>'),
          turnRawContent.lastIndexOf('</screenshot>'),
          turnRawContent.lastIndexOf('</zip_project>'),
          turnRawContent.lastIndexOf('/>')
        );

        const trailingText = lastActionCloseIdx !== -1
          ? turnRawContent.slice(lastActionCloseIdx).replace(/<[^>]+>/g, '').trim()
          : (lastActionEndRawLen > 0 ? turnRawContent.slice(lastActionEndRawLen).replace(/<[^>]+>/g, '').trim() : '');

        const alreadyConcluded = trailingText.length > 35 &&
          /(?:ringkasan|intisari|fitur|dibuat|struktur|berkas|unduh|buka|penjelasan)/i.test(trailingText) &&
          !/^\s*(?:baik|siap|sekarang|sedang|tunggu)/i.test(trailingText);

        if (!needsSelfHealing && unmetGoals.length === 0 && alreadyConcluded) {
          if (deferDeltaUntilDone) {
            accumulatedAnswer = (turnAnswerText && turnAnswerText.trim().length > 20 ? turnAnswerText : trailingText).trim();
          }
          continueAutonomousLoop = false;
          break;
        }

        const obsFormatted = turnObservations.map((o, idx) => `[HASIL OBSERVASI ${idx + 1} (${o.type})]:\n${trimObservation(o.observation)}`).join('\n\n---\n\n');
        let followUpInstruction = '';

        const isNextTurnFinal = stepIteration + 1 >= MAX_AGENT_STEPS;
        if (isNextTurnFinal && !needsSelfHealing) {
          followUpInstruction = `${obsFormatted}\n\n` +
            `[PUTARAN SINTESIS FINAL — JANGAN PANGGIL TAG ALAT LAGI!]:\n` +
            `Seluruh riset & eksekusi alat telah selesai. Sekarang langsung tulis JAWABAN AKHIR yang sangat mendalam, terstruktur rapi (ringkasan inti, subjudul ###, tabel Markdown, angka/fakta terverifikasi, dan sitasi [Nama Sumber](URL)) dalam bahasa pengguna. DILARANG memanggil tag alat apa pun lagi (<deep_search>, <search_web>, <browse_web>, <write_file>, dll.)!`;
        } else if (needsSelfHealing) {
          isSelfHealingActive = true;
          addStep('healing', `Mendeteksi Kendala & Memulai Perbaikan Mandiri (Percobaan #${stepIteration})`, `Menganalisis penyebab kegagalan dan merancang kode perbaikan baru...`, 'running');

          const effortModeTag = effort === 'high'
            ? '🔥 MODE PANTANG MENYERAH (MAX EFFORT)'
            : (effort === 'low' ? '⚡ MODE CEPAT (LOW EFFORT)' : '⚖️ MODE STANDAR SEIMBANG');

          followUpInstruction = `${obsFormatted}\n\n` +
            `🚨 [AUTONOMOUS SELF-HEALING & PERBAIKAN MANDIRI AKTIF - ${effortModeTag} (Iterasi #${stepIteration}/${MAX_AGENT_STEPS})]:\n` +
            `Perhatian: Target pengerjaan belum tuntas atau terjadi kendala teknis pada langkah sebelumnya:\n` +
            (hasErrorInTurn ? `- Error atau kegagalan eksekusi terdeteksi dalam output observasi di atas.\n` : '') +
            (unmetGoals.length > 0 ? `- Berkas yang diminta pengguna belum terbentuk di sandbox: ${unmetGoals.join(', ')}.\n` : '') +
            `\n` +
            `INSTRUKSI KEPATUHAN KUALITAS & SKILL (WAJIB DIIKUTI):\n` +
            `1. 🚨 DILARANG KERAS MENGURANGI KUALITAS ATAU MEMBUAT BERKAS MINIMALIS POLOS (DILARANG slide_layouts[0] teks hitam putih tanpa background, dokumen Word polos tanpa callout/tabel zebra, atau spreadsheet tanpa format)! Anda WAJIB memegang teguh standar estetika dari buku skill!\n` +
            `2. JALUR PALING CEPAT & ANTI-ERROR: Manfaatkan mesin otomatis yang sudah tersedia di folder 'kits/':\n` +
            `   - Untuk PPT: Tulis <write_file path="spec.json">...</write_file> lalu <run_command>python kits/pptx_kit.py spec.json nama_file.pptx</run_command>.\n` +
            `   - Untuk DOCX: Tulis <write_file path="spec.json">...</write_file> lalu <run_command>python kits/word_kit.py spec.json nama_file.docx</run_command>.\n` +
            `   - Untuk XLSX: Tulis <write_file path="spec.json">...</write_file> lalu <run_command>python kits/excel_kit.py spec.json nama_file.xlsx</run_command>.\n` +
            `3. Analisis akar penyebab error (root cause traceback) secara kritis di dalam <thought>...</thought>.\n` +
            `4. Jika ragu dengan sintaks pustaka atau template berkas, baca skill yang tepat menggunakan <read_skill name="..." />.\n` +
            `5. Jika modul library belum terpasang (misal python-docx, openpyxl, python-pptx, matplotlib), jalankan <run_command>pip install nama_modul</run_command>.\n` +
            `6. Tulis ulang berkas skrip dengan <write_file path="..."> berisi kode perbaikan lengkap (DILARANG tanda triple backtick di dalam write_file!).\n` +
            `7. Jalankan kembali dengan <run_command>python ...</run_command>.\n` +
            `8. Verifikasi hasil berkas dengan <check_file path="..." />.\n` +
            `9. 🚨 DILARANG NGEDUMEL: Jangan mengeluh, curhat kendala teknis, atau meminta maaf berkepanjangan kepada pengguna. Langsung selesaikan perbaikan via tag aksi!`;
        } else if (taskMode === 'research_and_answer') {
          followUpInstruction = `${obsFormatted}\n\n` +
            `[OBSERVASI RISET SELESAI — MODE JAWABAN LANGSUNG TANPA FILE]:\n` +
            `1. Telaah seluruh fakta, angka, dan data dari observasi di atas.\n` +
            `2. Jika masih ada detail krusial yang kurang (misal isi lengkap artikel/spesifikasi/angka terbaru), panggil <browse_web url="..." /> atau <deep_search queries="..." /> atau <execute_code language="python">...</execute_code>.\n` +
            `3. Jika data sudah cukup kuat dan akurat:\n` +
            `   - 🚨 DILARANG memanggil <write_file> atau membuat file apa pun!\n` +
            `   - 🚨 DILARANG menulis kalimat konfirmasi klise ("Status: Konfirmasi tuntas 100%", "Tugas berhasil dieksekusi").\n` +
            `   - Langsung sajikan analisis/jawaban mendalam, terstruktur (ringkasan inti, subjudul ###, tabel Markdown, dan sitasi sumber [Nama Sumber](URL)) langsung di obrolan tanpa tag aksi lagi!`;
        } else {
          followUpInstruction = `${obsFormatted}\n\n` +
            `[OBSERVASI TINDAKAN SELESAI]:\n` +
            `1. Baca hasil observasi di atas.\n` +
            `2. Jika target berkas atau tugas SUDAH SELESAI dan diverifikasi di sandbox:\n` +
            `   - 🚨 DILARANG menulis kalimat konfirmasi klise/sampah ("Status: Konfirmasi tuntas 100%", "Konfirmasi pengerjaan tuntas", "Tugas berhasil dieksekusi", "Seluruh tahapan berhasil").\n` +
            `   - Langsung berikan jawaban/ringkasan hasil yang rapi, padat, dan jelas (inti materi/fitur & nama berkas yang siap dibuka).\n` +
            `   - Jangan menambahkan tag aksi lagi.\n` +
            `3. Jika masih ada berkas atau verifikasi yang belum dikerjakan, langsung jalankan tag aksinya tanpa teks narasi pengantar.\n` +
            `4. Jika membuat aplikasi web, jalankan <screenshot target="index.html" /> bila belum dilakukan.`;
        }

        apiMessages.push({
          role: 'user',
          content: followUpInstruction
        });

        // Unified Structured Context Compaction (Claude Code + Codex Compaction):
        // Preserves AGENTS.md/CLAUDE.md contract, active ExecPlan checklist, and +N/-M diff ledger while compressing old tool dumps!
        codexClaudeEngine.compactAgentMessages(apiMessages, {
          sessionId,
          diffLedger,
          projectInstructions
        });

        continueAutonomousLoop = true;
      } else {
        const looksLikeFalseCapabilityRefusal = !hasRefusalRetry && stepIteration <= 2 && turnAnswerText.trim().length > 0 &&
          /(?:tidak\s+(?:memiliki|punya|ada)\s+(?:alat|tools?|perangkat|fitur|akses|kemampuan|kapabilitas|tombol\s+["']?download)\s*(?:khusus|langsung|eksternal)?|tidak\s+(?:dapat|bisa)\s+(?:secara\s+langsung\s+|langsung\s+)?(?:membuat|mengirim(?:kan)?|menghasilkan|melakukan\s+)?(?:file\s*\.?(?:docx?|xlsx?|pptx?|pdf|zip)|fetch(?:ing)?|crawl(?:ing)?|scrap(?:e|ing)|browsing|membuka\s+(?:link|tautan|url|web|situs|halaman)|mengakses\s+(?:link|tautan|url|web|situs|internet)|menjalankan\s+(?:kode|skrip|perintah|terminal))|(?:i\s+)?(?:do\s+not|don't|cannot|can't)\s+(?:have\s+(?:the\s+)?(?:tools?|ability|capability|access)|create\s+(?:binary\s+)?(?:docx?|xlsx?|pptx?|pdf)|fetch|crawl|scrape|browse|open\s+(?:urls?|links?|websites?)|access\s+(?:external\s+)?(?:urls?|websites?|the\s+internet))|as\s+an\s+ai(?:\s+language)?\s+model,?\s+i\s+(?:cannot|can't|do\s+not|don't))/i.test(turnAnswerText);

        if (looksLikeFalseCapabilityRefusal) {
          hasRefusalRetry = true;
          isSelfHealingActive = true;
          addStep('healing', 'Mengaktifkan Eksekusi Laptop Sandbox Langsung', 'Mengarahkan agent menggunakan alat pembuatan berkas, fetching, browser headless, dan terminal sandbox nyata...', 'running');
          apiMessages.push({ role: 'assistant', content: turnRawContent || turnAnswerText });
          apiMessages.push({
            role: 'user',
            content: `[ALARM KESADARAN DIRI LAPTOP SANDBOX — JANGAN MENOLAK!]:
Kamu barusan menjawab seolah-olah tidak punya alat pembuat berkas/fetching/crawling/browsing/terminal — ITU KELIRU!
Kamu SEDANG BERJALAN di dalam Laptop Sandbox nyata yang punya koneksi internet penuh dan seluruh alat berikut:
1. \`<write_file path="spec.json">...</write_file>\` + \`<run_command>python kits/word_kit.py spec.json dokumen.docx</run_command>\` (atau \`pdf_kit.py\`, \`excel_kit.py\`, \`pptx_designer.py\`) untuk membuat berkas asli siap unduh (.docx, .pdf, .xlsx, .pptx, .zip, HTML, Python, Node)!
2. \`<browse_web url="https://..." />\` & \`<http_request method="GET" url="https://..." />\`
3. \`<execute_code language="python">...</execute_code>\` & \`<run_command>...</run_command>\`

JANGAN meminta maaf dan JANGAN berceramah! Langsung eksekusi permintaan pengguna sekarang juga menggunakan tag XML alat yang paling tepat!`
          });
          continueAutonomousLoop = true;
          continue;
        }

        // ZERO-TOOL-CALL DELIVERABLE ENFORCEMENT:
        // Prevent LLM from hallucinating "[EKSEKUTIF SUKSES]" / "File hello_world.docx sudah dibuat!" in plain text without calling <write_file> + <run_command>!
        const requiresCommandOrFileAction =
          isFileTask ||
          /\b(install\s+[a-z0-9@._/-]+|render|video|mp4|webm|ffmpeg|remotion|hit\s+api|eksekusi|jalankan)\b/i.test(cleanUserPrompt) ||
          /\[EKSEKUTIF\s+SUKSES\]|\btersimpan\s+di\s+(?:dalam\s+)?sandbox\b/i.test(turnAnswerText);
        if (requiresCommandOrFileAction && !isPlanMode && !clarificationState.pending && missingFileRetryCount < 2 && stepIteration < MAX_AGENT_STEPS) {
          const diskFilesNow = agentSandboxService.listFiles(sessionId);
          const missingDeliverables = [];
          if (wantsDocx && !diskFilesNow.some(f => f.ext === 'docx')) missingDeliverables.push({ ext: 'docx', cmd: 'python kits/word_kit.py spec.json dokumen.docx' });
          if (wantsPdf && !diskFilesNow.some(f => f.ext === 'pdf')) missingDeliverables.push({ ext: 'pdf', cmd: 'python kits/pdf_kit.py spec.json dokumen.pdf' });
          if (wantsXlsx && !diskFilesNow.some(f => f.ext === 'xlsx')) missingDeliverables.push({ ext: 'xlsx', cmd: 'python kits/excel_kit.py spec.json spreadsheet.xlsx' });
          if (wantsPptx && !diskFilesNow.some(f => f.ext === 'pptx')) missingDeliverables.push({ ext: 'pptx', cmd: 'python kits/pptx_designer.py spec.json presentasi.pptx' });
          if (wantsHtml && !diskFilesNow.some(f => f.ext === 'html')) missingDeliverables.push({ ext: 'html', cmd: '<write_file path="index.html">...</write_file>' });
          if (/\b(video|mp4|webm|animasi|remotion|ffmpeg)\b/i.test(cleanUserPrompt) && !diskFilesNow.some(f => ['mp4', 'webm', 'gif'].includes(f.ext))) {
            missingDeliverables.push({ ext: 'mp4', cmd: 'npx remotion render / ffmpeg ... output.mp4 (tuliskan kode + render ke file .mp4/.webm nyata!)' });
          }
          if (missingDeliverables.length === 0 && !fileActionExecuted && stepIteration === 1 && !lastTurnHadActions) {
            missingDeliverables.push({ ext: 'exec', cmd: '<write_file path="...">...</write_file> dan <run_command>...</run_command>' });
          }

          if (missingDeliverables.length > 0) {
            missingFileRetryCount += 1;
            isSelfHealingActive = true;
            if (turnAnswerText.trim().length > accumulatedAnswer.length) {
              accumulatedAnswer = turnAnswerText.trim();
            }
            const missingLabels = missingDeliverables.map(m => `.${m.ext}`).join(', ');
            const cmdHints = missingDeliverables.map(m => `- Untuk .${m.ext}: tulis <write_file path="spec.json">...</write_file> lalu jalankan <run_command>${m.cmd}</run_command> dan <check_file path="nama_file.${m.ext}" />`).join('\n');
            addStep('healing', `Memastikan Pembuatan Berkas Fisik (${missingLabels})`, `Berkas ${missingLabels} belum tertulis di disk sandbox — memerintahkan eksekusi alat langsung...`, 'running');
            apiMessages.push({ role: 'assistant', content: turnRawContent || turnAnswerText });
            apiMessages.push({
              role: 'user',
              content: `[ALARM VERIFIKASI DISK SANDBOX — BERKAS ${missingLabels.toUpperCase()} BELUM TERBENTUK DI DISK!]:
Kamu barusan menulis teks tanpa memanggil tag XML alat nyata (<write_file> dan <run_command>), sehingga berkas ${missingLabels} BELUM ADA di folder sandbox!
🚨 DILARANG KERAS menulis ringkasan palsu seolah-olah berkas sudah dibuat!
LANGSUNG keluarkan tag XML alat nyata SEKARANG JUGA (tanpa basa-basi pembuka):
${cmdHints}`
            });
            continueAutonomousLoop = true;
            continue;
          }
        }

        // EVALUATOR-OPTIMIZER QUALITY GATE (Anthropic pattern): one automatic review pass on built deliverables before delivery
        if (isFileTask && !isPlanMode && autoVerify !== false && taskMode !== 'research_and_answer' &&
          evaluatorRetryCount === 0 && diffLedger.length > 0 && stepIteration < MAX_AGENT_STEPS && !clarificationState.pending) {
          evaluatorRetryCount += 1;
          try {
            addStep('thought', 'Evaluator Otomatis: Review Kualitas Hasil', 'Mengaudit seluruh perubahan berkas (bug, keamanan, regresi) sebelum dikirim ke pengguna...', 'running');
            const evalReview = await codexClaudeEngine.runAutomatedCodeReview(sessionId, diffLedger);
            reviewReport = evalReview;
            if (typeof emitEvent === 'function') emitEvent('review_report', { review: evalReview });
            updateLastStep(evalReview.criticalCount > 0 ? 'failed' : 'completed', `Verdict: ${evalReview.verdict} (${evalReview.criticalCount} kritis, ${evalReview.warningCount} peringatan).`);
            if (evalReview.criticalCount > 0) {
              isSelfHealingActive = true;
              apiMessages.push({ role: 'assistant', content: turnRawContent || turnAnswerText });
              apiMessages.push({
                role: 'user',
                content: `[EVALUATOR-OPTIMIZER CRITIQUE]:\n${String(evalReview.reportText || '').slice(0, 2200)}\n\nPerbaiki SEMUA temuan KRITIS di atas sekarang dengan <write_file>/<patch_file>/<apply_patch> lalu verifikasi ulang (<check_file>/<test_file>). Jangan menulis ringkasan sebelum perbaikan selesai.`
              });
              continueAutonomousLoop = true;
              continue;
            }
          } catch (evalErr) {
            try { updateLastStep('failed', 'Evaluator dilewati: ' + evalErr.message); } catch { }
          }
        }

        if (turnAnswerText.trim()) {
          accumulatedAnswer = turnAnswerText.trim();
        }
        if (isSelfHealingActive) {
          updateLastStep('completed', 'Perbaikan selesai.');
          isSelfHealingActive = false;
        }
        continueAutonomousLoop = false;
      }
    }

    // Guaranteed Final Synthesis Pass: if the loop ended right after a tool call (hit MAX_AGENT_STEPS while still searching)
    // or accumulatedAnswer only has short intermediate chatter, run 1 clean synthesis call with ZERO tool tags!
    const needsGuaranteedSynthesis = !isAborted && !clarificationState.pending && (
      lastTurnHadActions ||
      !accumulatedAnswer ||
      accumulatedAnswer.replace(/<[^>]+>/g, '').trim().length < 60
    );
    if (needsGuaranteedSynthesis) {
      addStep('thought', 'Menyusun Sintesis Jawaban Akhir', 'Menggabungkan seluruh fakta, observasi, dan data terverifikasi menjadi jawaban komprehensif...', 'running');
      const synthMessages = [
        ...apiMessages,
        {
          role: 'user',
          content: `[SINTESIS FINAL WAJIB — TANPA TAG ALAT]:
Semua pengumpulan data dan langkah eksekusi sudah selesai. JANGAN panggil tag XML/alat apa pun lagi (<search_web>, <deep_search>, <browse_web>, <write_file>, <thought>, dll.).
Langsung tulis jawaban final yang LENGKAP, MENDALAM, TERSTRUKTUR RAPI (ringkasan eksekutif, subjudul ###, tabel perbandingan Markdown bila relevan, poin kunci dengan fakta & angka nyata dari hasil observasi, serta sitasi sumber) dalam bahasa permintaan pengguna (${reqLang === 'en' ? 'English' : reqLang === 'zh' ? 'Chinese' : 'Bahasa Indonesia'}).`
        }
      ];
      try {
        const synthDispatch = await dispatchFreeLlmRequest({
          requestedModel: model || 'nemotron-3.5-lightning',
          messages: synthMessages,
          temperature: 0.4,
          max_tokens: 4096,
          stream: false,
          hasImages: false,
          enableReasoning: false,
          signal: upstreamAbortController.signal,
          timeoutMs: 32000
        });
        if (synthDispatch.response && synthDispatch.response.ok) {
          const synthJson = await synthDispatch.response.json().catch(() => null);
          const synthText = sanitizeAgentFinalAnswer(synthJson?.choices?.[0]?.message?.content || '');
          if (synthText && synthText.trim().length > 30) {
            accumulatedAnswer = synthText.trim();
            if (!deferDeltaUntilDone) {
              emitEvent('delta', { content: accumulatedAnswer });
            }
          }
        }
        updateLastStep('completed', 'Sintesis jawaban akhir selesai disusun.');
      } catch (_synthErr) {
        updateLastStep('completed', 'Sintesis jawaban selesai.');
      }
    }

    if (isAborted) {
      endStream();
      return;
    }

    // Clean accumulated answer: strictly strip ALL internal agent XML tags, patches, prompt markers & clutter
    accumulatedAnswer = sanitizeAgentFinalAnswer(accumulatedAnswer);

    // Final verification of files
    let finalFiles = agentSandboxService.listFiles(sessionId);

    // Safety Net: ONLY execute when isFileTask is true (NEVER auto-generate fake Office files during research or clarification pause!)
    const isCreationIntent = isFileTask && !clarificationState.pending;
    const hasPptx = finalFiles.some(f => f.ext === 'pptx');
    const hasDocx = finalFiles.some(f => f.ext === 'docx');
    const hasXlsx = finalFiles.some(f => f.ext === 'xlsx');

    const pyFiles = finalFiles.filter(f => f.ext === 'py' && f.name !== 'SKILL.md' && f.name !== 'CLAUDE.md');
    const specJsonFile = finalFiles.find(f => f.name === 'spec.json' || f.ext === 'json');

    if (isCreationIntent && wantsPptx && !hasPptx) {
      const pptScript = pyFiles.find(f => /ppt|slide|pres/i.test(f.name)) || pyFiles[0];
      if (pptScript) {
        addStep('command', `Menyusun Presentasi (.pptx)`, `Menjalankan '${pptScript.name}'...`, 'running');
        try {
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python "${pptScript.name}"` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'pptx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'Presentasi (.pptx) dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      } else if (specJsonFile) {
        addStep('command', `Menyusun Presentasi (.pptx)`, `Memproses '${specJsonFile.path}' ke PowerPoint...`, 'running');
        try {
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python kits/pptx_designer.py "${specJsonFile.path}" presentasi.pptx` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'pptx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'presentasi.pptx dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      } else {
        // Auto-synthesized rich multi-layout PPTX safety net when upstream LLM omitted tool tags
        addStep('command', `Menyusun Presentasi (.pptx) Otomatis`, `Membangun slide 16:9 multi-desain via kits/pptx_designer.py...`, 'running');
        try {
          const themePick = /\b(merah|red|crimson|maroon)\b/i.test(promptLower) ? 'crimson'
            : /\b(hijau|green|emerald)\b/i.test(promptLower) ? 'emerald'
              : /\b(gelap|dark|cyber|hitam)\b/i.test(promptLower) ? 'cyber'
                : /\b(ungu|purple|violet)\b/i.test(promptLower) ? 'purple'
                  : /\b(emas|gold|luxury)\b/i.test(promptLower) ? 'luxury' : 'navy';
          const cleanTopic = String(prompt || 'Presentasi Eksekutif').replace(/\[AI_ORCHESTRATOR_INTENT\][\s\S]*/i, '').trim().slice(0, 75);
          const autoPptSpec = {
            theme: themePick,
            title: cleanTopic,
            slides: [
              { type: 'cover', kicker: 'DEEPERNOVA EXECUTIVE DECK', title: cleanTopic, subtitle: 'Analisis Strategis, Visualisasi Data & Rencana Eksekusi 2026', meta: 'DeeperNova AI • 2026' },
              {
                type: 'agenda', kicker: 'AGENDA', title: 'Struktur Pembahasan', items: [
                  { title: 'Ringkasan Eksekutif & KPI', desc: 'Metrik utama dan indikator keberhasilan' },
                  { title: 'Analisis Tren & Visualisasi Grafik', desc: 'Data kinerja kuartalan terukur' },
                  { title: 'Tabel Evaluasi & Perbandingan', desc: 'Rincian target, realisasi, dan status' },
                  { title: 'Roadmap Implementasi', desc: 'Tahapan eksekusi strategis ke depan' }
                ]
              },
              {
                type: 'kpi', kicker: 'METRIK UTAMA', title: 'Indikator Kinerja Kunci', kpis: [
                  { label: 'PERTUMBUHAN', value: '+24.5%', sub: 'Tren tahunan' },
                  { label: 'EFISIENSI', value: '92.4%', sub: 'Optimalisasi proses' },
                  { label: 'CAPAIAN TARGET', value: '108%', sub: 'Melampaui baseline' },
                  { label: 'KEPUASAN', value: '4.8/5', sub: 'Skor kualitas' }
                ], bullets: ['Peningkatan konsisten lintas kuartal berbasis data aktual.', 'Optimalisasi sumber daya mendorong margin lebih sehat.']
              },
              { type: 'chart', kicker: 'VISUALISASI DATA', title: 'Tren Pertumbuhan Kuartalan 2026', chart: { chart_type: 'bar', labels: ['Q1', 'Q2', 'Q3', 'Q4'], values: [22, 29, 36, 45], ylabel: 'Indeks Kinerja', chart_title: 'Progres Q1–Q4 2026' }, insights: ['Kuartal 4 mencapai puncak kinerja tertinggi.', 'Laju akselerasi stabil di atas +20% per kuartal.'] },
              {
                type: 'table', kicker: 'RINGKASAN DATA', title: 'Matriks Target vs Realisasi', headers: ['Dimensi', 'Target', 'Realisasi', 'Capaian', 'Status'], rows: [
                  ['Operasional', '100', '108', '108%', 'MELAMPAUI'],
                  ['Kualitas', '95', '97', '102%', 'TERCAPAI'],
                  ['Efisiensi', '90', '94', '104%', 'MELAMPAUI'],
                  ['Total Gabungan', '285', '299', '105%', 'EXCELLENT']
                ], highlight_last: true
              },
              {
                type: 'timeline', kicker: 'ROADMAP', title: 'Tahapan Implementasi Strategis', steps: [
                  { phase: 'TAHAP 1', title: 'Audit & Fondasi', desc: 'Pemetaan baseline dan standar operasional.' },
                  { phase: 'TAHAP 2', title: 'Eksekusi Inti', desc: 'Implementasi sistem dan otomasi utama.' },
                  { phase: 'TAHAP 3', title: 'Skalabilitas', desc: 'Perluasan kapasitas dan optimasi kinerja.' },
                  { phase: 'TAHAP 4', title: 'Evaluasi & Inovasi', desc: 'Audit KPI dan pengembangan berkelanjutan.' }
                ]
              },
              { type: 'outro', title: 'Terima Kasih', subtitle: 'Sesi Diskusi & Langkah Selanjutnya • 2026' }
            ]
          };
          agentSandboxService.writeFile(sessionId, 'spec.json', JSON.stringify(autoPptSpec, null, 2));
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python kits/pptx_designer.py spec.json presentasi_modern.pptx` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'pptx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'presentasi_modern.pptx dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      }
    }

    // Content-aware Markdown -> word_kit/pdf_kit JSON spec builder (used ONLY if upstream LLM didn't run the kit itself)
    const buildRichDocSpecFromContent = (rawTopic, rawContent, historyList = []) => {
      const stripMdInline = (s = '') => String(s || '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/__([^_]+)__/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .trim();

      const cleanTitle = String(rawTopic || 'Dokumen Profesional')
        .replace(/\[AI_ORCHESTRATOR_INTENT\][\s\S]*/i, '')
        .replace(/^(?:tolong|coba|mohon|bisa|langsung|eksekusi(?:kan)?)\s+/gi, '')
        .replace(/^(?:buat(?:kan|in)?|bikin(?:kan|in)?|dibikin|dibuat|jadikan|jadi\s*(?:docx?|word|pdf)|jadidocx|jadipdf)\s+(?:aku|saya)?\s*(?:file|dokumen)?\s*(?:docx?|word|pdf)?\s*/gi, '')
        .trim()
        .slice(0, 90) || 'Dokumen Profesional';

      // Prefer rich generated markdown; if short, check recent assistant history (e.g. user said "coba dibikin file word" right after AI wrote questions!)
      let sourceMd = String(rawContent || '').trim();
      const prevAssistantMsg = Array.isArray(historyList)
        ? [...historyList].reverse().find(h => h && h.role === 'assistant' && String(h.content || h.text || '').trim().length > 180)
        : null;
      if (sourceMd.length < 160 && prevAssistantMsg) {
        sourceMd = String(prevAssistantMsg.content || prevAssistantMsg.text || '').trim();
      }
      sourceMd = sourceMd
        .replace(/```[\s\S]*?```/g, '')
        .replace(/<[^>]+>/g, '')
        .trim();

      const blocks = [];
      const lines = sourceMd.split(/\r?\n/);
      let i = 0;
      while (i < lines.length) {
        const line = lines[i].trim();
        if (!line || /^[-*_]{3,}$/.test(line)) {
          i++;
          continue;
        }
        // Markdown Heading
        const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
        if (hMatch) {
          const level = hMatch[1].length;
          blocks.push({ t: level === 1 ? 'h1' : (level === 2 ? 'h2' : 'h3'), text: stripMdInline(hMatch[2]) });
          i++;
          continue;
        }
        // Markdown Table
        if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
          const parseRow = (rowStr) => rowStr.replace(/^\||\|$/g, '').split('|').map(c => stripMdInline(c));
          const header = parseRow(line);
          i += 2; // skip separator
          const rows = [];
          while (i < lines.length && lines[i].trim().includes('|')) {
            rows.push(parseRow(lines[i].trim()));
            i++;
          }
          if (header.length > 0 && rows.length > 0) {
            blocks.push({ t: 'table', header, rows });
          }
          continue;
        }
        // Bullet list
        if (/^[-*•]\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
            items.push(stripMdInline(lines[i].trim().replace(/^[-*•]\s+/, '')));
            i++;
          }
          if (items.length > 0) blocks.push({ t: 'bullets', items });
          continue;
        }
        // Numbered list
        if (/^\d+[.)]\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
            items.push(stripMdInline(lines[i].trim().replace(/^\d+[.)]\s+/, '')));
            i++;
          }
          if (items.length > 0) blocks.push({ t: 'numbers', items });
          continue;
        }
        // Normal paragraph (coalesce consecutive non-special lines)
        const paraLines = [stripMdInline(line)];
        i++;
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^(#{1,3}\s+|[-*•]\s+|\d+[.)]\s+|[-*_]{3,}$)/.test(lines[i].trim()) &&
          !lines[i].includes('|')
        ) {
          paraLines.push(stripMdInline(lines[i].trim()));
          i++;
        }
        blocks.push({ t: 'p', text: paraLines.join(' ') });
      }

      if (blocks.length === 0) {
        // Handle ultra-simple literal requests like "buatin docx tulisan hello world"
        const literalMatch = String(rawTopic || '').match(/(?:tulisan|berisi(?:\s+teks)?|teks|isi(?:nya)?)\s+["']?([^"'\n]+)["']?/i);
        const bodyText = literalMatch ? literalMatch[1].trim() : cleanTitle;
        blocks.push({ t: 'h1', text: cleanTitle });
        blocks.push({ t: 'p', text: bodyText });
      }

      const yearNow = new Date().getFullYear();
      const slug = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 38) || 'dokumen';
      return {
        slug,
        spec: {
          theme: 'navy',
          style: 'modern',
          cover: {
            label: 'DOKUMEN DEEPERNOVA AI',
            title: cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1),
            subtitle: 'Disusun Otomatis dengan Tata Letak Profesional',
            lines: [`Penyusun: DeeperNova AI`, `Tahun: ${yearNow}`]
          },
          blocks
        }
      };
    };

    if (isCreationIntent && wantsDocx && !finalFiles.some(f => f.ext === 'docx')) {
      const docxScript = pyFiles.find(f => /docx|word|doc|laporan/i.test(f.name)) || pyFiles[0];
      if (docxScript) {
        addStep('command', `Menyusun Dokumen (.docx)`, `Menjalankan '${docxScript.name}'...`, 'running');
        try {
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python "${docxScript.name}"` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'docx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'Dokumen (.docx) dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      }
      if (!finalFiles.some(f => f.ext === 'docx') && specJsonFile) {
        addStep('command', `Menyusun Dokumen (.docx)`, `Memproses '${specJsonFile.path}' ke Word...`, 'running');
        try {
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python kits/word_kit.py "${specJsonFile.path}" dokumen.docx` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'docx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'dokumen.docx dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      }
      if (!finalFiles.some(f => f.ext === 'docx')) {
        addStep('command', `Menyusun Dokumen Word (.docx)`, `Mengompilasi isi dokumen ke format .docx profesional via kits/word_kit.py...`, 'running');
        try {
          const { slug, spec } = buildRichDocSpecFromContent(cleanUserPrompt, accumulatedAnswer, history);
          const outName = `${slug}.docx`;
          agentSandboxService.writeFile(sessionId, 'spec_docx_auto.json', JSON.stringify(spec, null, 2));
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python kits/word_kit.py spec_docx_auto.json "${outName}"` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'docx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? `${outName} berhasil dibuat.` : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      }
    }

    if (isCreationIntent && wantsPdf && !finalFiles.some(f => f.ext === 'pdf')) {
      const pdfScript = pyFiles.find(f => /pdf|report|laporan|invoice/i.test(f.name));
      if (pdfScript) {
        addStep('command', `Menyusun Dokumen (.pdf)`, `Menjalankan '${pdfScript.name}'...`, 'running');
        try {
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python "${pdfScript.name}"` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'pdf');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'Dokumen (.pdf) dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      }
      if (!finalFiles.some(f => f.ext === 'pdf') && specJsonFile) {
        addStep('command', `Menyusun Dokumen (.pdf)`, `Memproses '${specJsonFile.path}' ke PDF...`, 'running');
        try {
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python kits/pdf_kit.py "${specJsonFile.path}" dokumen.pdf` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'pdf');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'dokumen.pdf dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      }
      if (!finalFiles.some(f => f.ext === 'pdf')) {
        addStep('command', `Menyusun Dokumen PDF (.pdf)`, `Mengompilasi isi dokumen ke format .pdf profesional via kits/pdf_kit.py...`, 'running');
        try {
          const { slug, spec } = buildRichDocSpecFromContent(cleanUserPrompt, accumulatedAnswer, history);
          const outName = `${slug}.pdf`;
          agentSandboxService.writeFile(sessionId, 'spec_pdf_auto.json', JSON.stringify(spec, null, 2));
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python kits/pdf_kit.py spec_pdf_auto.json "${outName}"` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'pdf');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? `${outName} berhasil dibuat.` : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      }
    }

    if (isCreationIntent && wantsXlsx && !finalFiles.some(f => f.ext === 'xlsx')) {
      const xlsxScript = pyFiles.find(f => /xlsx|excel|sheet/i.test(f.name)) || pyFiles[0];
      if (xlsxScript) {
        addStep('command', `Menyusun Spreadsheet (.xlsx)`, `Menjalankan '${xlsxScript.name}'...`, 'running');
        try {
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python "${xlsxScript.name}"` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'xlsx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'Spreadsheet (.xlsx) dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      } else if (specJsonFile) {
        addStep('command', `Menyusun Spreadsheet (.xlsx)`, `Memproses '${specJsonFile.path}' ke Excel...`, 'running');
        try {
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python kits/excel_kit.py "${specJsonFile.path}" spreadsheet.xlsx` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'xlsx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'spreadsheet.xlsx dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      } else {
        // Auto-synthesized executive Excel safety net (with KPI cards, dynamic SUM formulas, native chart, conditional formatting)
        addStep('command', `Menyusun Spreadsheet (.xlsx) Otomatis`, `Membangun workbook Excel profesional via kits/excel_kit.py...`, 'running');
        try {
          const cleanTopic = String(prompt || 'Laporan Keuangan 2026').replace(/\[AI_ORCHESTRATOR_INTENT\][\s\S]*/i, '').trim().slice(0, 75);
          const autoXlsxSpec = {
            theme: 'navy',
            sheets: [
              {
                name: 'Ringkasan_Eksekutif',
                title: cleanTopic.toUpperCase(),
                subtitle: 'Workbook Profesional dengan KPI Cards, Formula Dinamis, Grafik & Formatting Otomatis',
                master_cols: 6,
                freeze_panes: 'A7',
                kpis: [
                  { label: 'TOTAL PENDAPATAN', value: 485000000, format: '"Rp "#,##0', sub: 'Akumulasi Q1–Q4 2026' },
                  { label: 'TOTAL PENGELUARAN', value: 312000000, format: '"Rp "#,##0', sub: 'Beban Operasional' },
                  { label: 'LABA BERSIH', value: 173000000, format: '"Rp "#,##0', sub: 'Margin 35.7%' }
                ],
                tables: [{
                  id: 'tbl_keuangan',
                  headers: ['Periode', 'Pendapatan (Rp)', 'Pengeluaran (Rp)', 'Laba Bersih (Rp)', 'Margin (%)', 'Status'],
                  formats: ['@', '"Rp "#,##0', '"Rp "#,##0', '"Rp "#,##0', '0.0%', '@'],
                  align: ['left', 'right', 'right', 'right', 'right', 'center'],
                  rows: [
                    ['Q1 2026', 92000000, 61000000, '=B{row}-C{row}', '=D{row}/B{row}', 'TERCAPAI'],
                    ['Q2 2026', 114000000, 74000000, '=B{row}-C{row}', '=D{row}/B{row}', 'TERCAPAI'],
                    ['Q3 2026', 131000000, 83000000, '=B{row}-C{row}', '=D{row}/B{row}', 'MELAMPAUI'],
                    ['Q4 2026', 148000000, 94000000, '=B{row}-C{row}', '=D{row}/B{row}', 'MELAMPAUI']
                  ],
                  totals: ['Total 2026', 'SUM', 'SUM', 'SUM', '=D{row}/B{row}', 'EXCELLENT']
                }],
                charts: [{
                  type: 'col', table_id: 'tbl_keuangan', title: 'Perbandingan Pendapatan, Pengeluaran & Laba (Q1–Q4 2026)', category_col: 1, value_cols: [2, 3, 4], placement: 'stacked'
                }],
                notes: [
                  'Seluruh kolom Laba Bersih, Margin (%), dan baris Total menggunakan rumus Excel dinamis (=SUM, =B-C, =D/B).',
                  'Data dapat diedit langsung dan seluruh total serta grafik akan memperbarui otomatis.'
                ]
              }
            ]
          };
          agentSandboxService.writeFile(sessionId, 'spec.json', JSON.stringify(autoXlsxSpec, null, 2));
          const res = await agentSandboxService.executeInSandbox(sessionId, { command: `python kits/excel_kit.py spec.json laporan_keuangan_2026.xlsx` });
          finalFiles = agentSandboxService.listFiles(sessionId);
          const created = finalFiles.some(f => f.ext === 'xlsx');
          updateLastStep(res.success || created ? 'completed' : 'failed', created ? 'laporan_keuangan_2026.xlsx dibuat.' : (res.stderr || 'Gagal'));
          emitEvent('files_update', { files: finalFiles });
        } catch (_) { }
      }
    }

    if (isFileTask && !hasPreview && finalFiles.some(f => f.ext === 'html')) {
      hasPreview = true;
      previewFile = finalFiles.find(f => f.ext === 'html').path;
    }

    const previewUrl = (isFileTask && hasPreview) ? `/api/agent/preview/${encodeURIComponent(sessionId)}/${previewFile}` : null;

    // Capture or resolve visual preview (screenshot of HTML or chart image) ONLY in build/file mode
    const visualPreview = isFileTask ? await agentScreenshotService.getSessionVisualPreview(sessionId) : null;
    const screenshotUrl = visualPreview ? visualPreview.url : null;

    // Check which files were genuinely created or modified in THIS turn
    const newlyChangedFiles = isFileTask
      ? finalFiles.filter(f => {
        if (f.path === 'SKILL.md' || f.path === 'CLAUDE.md' || f.path.startsWith('_runner_temp') || (f.ext && f.ext.endsWith('pyc'))) return false;
        const prev = existingFileMap.get(f.path);
        if (!prev) return true; // Newly created in this turn!
        if (prev.size !== f.size) return true; // Size changed in this turn!
        const mtime = new Date(f.updatedAt).getTime();
        if (mtime >= turnStartTime - 1000) return true; // Modified in this turn!
        return false;
      })
      : [];

    const userExplicitlyRequestedFiles = isFileTask || /\b(unduh|download|kirim\s*lagi|mana\s*file|lihat\s*file|minta\s*file|file\s*tadi|hasil\s*file|unduh\s*berkas|link\s*file)\b/i.test(promptLower);

    // AI Cerdas: NEVER attach file deliverable cards in research_and_answer mode!
    let relevantFiles = [];
    if (taskMode === 'research_and_answer') {
      relevantFiles = [];
    } else if (sentFilePaths && sentFilePaths.size > 0) {
      // Prioritize files explicitly sent via <send_file path="..." />
      const explicitlySent = finalFiles.filter(f => sentFilePaths.has(f.path) || sentFilePaths.has(f.name));
      const autoDeliverables = agentSandboxService.getRelevantDeliverables(finalFiles, prompt);
      const combined = [...explicitlySent];
      for (const f of autoDeliverables) {
        if (!combined.some(c => c.path === f.path)) {
          combined.push(f);
        }
      }
      relevantFiles = combined;
    } else if (newlyChangedFiles.length > 0 || (fileActionExecuted && finalFiles.length > 0)) {
      relevantFiles = agentSandboxService.getRelevantDeliverables(finalFiles, prompt);
    } else if (userExplicitlyRequestedFiles && finalFiles.length > 0) {
      relevantFiles = agentSandboxService.getRelevantDeliverables(finalFiles, prompt);
    } else {
      // Conversational message, follow-up, or simple question -> DO NOT re-attach old file cards!
      relevantFiles = [];
    }

    // Final safety sanitization pass right before saving & emitting done
    accumulatedAnswer = sanitizeAgentFinalAnswer(accumulatedAnswer);

    if (!accumulatedAnswer) {
      if (relevantFiles.length >= 3) {
        accumulatedAnswer = reqLang === 'en'
          ? `Project built cleanly with **${relevantFiles.length} files** organized in the interactive folder tree above (ready to inspect, preview, or download as \`.ZIP\`).`
          : `Proyek selesai disusun dengan **${relevantFiles.length} berkas** rapi dalam struktur folder proyek di atas — silakan jelajahi berkasnya, buka preview, atau unduh sebagai \`.ZIP\`.`;
      } else if (relevantFiles.length > 0) {
        accumulatedAnswer = reqLang === 'en'
          ? `Deliverable ready to preview or download above: ${relevantFiles.map((f) => `\`${f.name}\``).join(', ')}.`
          : `Berkas sudah siap ditinjau dan diunduh di atas: ${relevantFiles.map((f) => `\`${f.name}\``).join(', ')}.`;
      } else {
        accumulatedAnswer = '';
      }
    }

    const finishMessage = relevantFiles.length > 0
      ? `${relevantFiles.length} berkas siap`
      : 'Selesai';

    addStep('finish', 'Selesai', finishMessage, 'running');
    updateLastStep('completed', finishMessage, {
      totalFiles: relevantFiles.length,
      previewUrl,
      screenshotUrl
    });

    // Save final assistant message to DB
    const botMsgId = `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    agentMessageDb.create(
      botMsgId,
      sessionId,
      userId,
      'assistant',
      accumulatedAnswer,
      chainOfWork,
      relevantFiles,
      screenshotUrl || previewUrl,
      accumulatedReasoning || null
    );

    // Emit final 'done' event (including unified Codex + Claude Code telemetry: diffs, plan, checkpoints, review, effort profile)
    const finalPlan = codexClaudeEngine.getSessionPlan(sessionId);
    const finalCheckpoints = codexClaudeEngine.listWorkspaceCheckpoints(sessionId);
    if (!reviewReport && diffLedger.length > 0) {
      try {
        reviewReport = await codexClaudeEngine.runAutomatedCodeReview(sessionId, diffLedger);
      } catch { }
    }
    emitEvent('done', {
      messageId: botMsgId,
      content: accumulatedAnswer,
      reasoning: accumulatedReasoning || null,
      chainOfWork,
      files: relevantFiles,
      allFiles: finalFiles,
      previewUrl,
      screenshotUrl,
      planItems: finalPlan.items || [],
      diffLedger,
      checkpoints: finalCheckpoints.slice(0, 8),
      reviewReport,
      clarification: clarificationState.pending || null,
      awaitingClarification: Boolean(clarificationState.pending),
      engineProfile: {
        effort: effectiveEffort,
        mode: effortMeta.mode,
        isPlanMode,
        label: effortMeta.label,
        projectContractFiles: projectInstructions.filesLoaded,
        architecture: 'Claude Code + Agent SDK Orchestrator v2',
        parallelSubAgents: true,
        progressiveSkills: true,
        evaluatorOptimizer: true
      },
      activeSkill: activeSkill ? {
        id: activeSkill.id,
        file: activeSkill.file,
        title: activeSkill.title,
        category: activeSkill.category
      } : null
    });

    // Automatically remember turn in long-term and cross-session memory (Autonomous Agent Standard)
    agentMemoryService.rememberTurn(
      userId,
      sessionId,
      prompt,
      accumulatedAnswer,
      relevantFiles,
      accumulatedReasoning
    ).catch(err => console.warn('[AGENT MEMORY] Error saving turn memory:', err.message));

    endStream();
  } catch (runErr) {
    if (isAborted) {
      endStream();
      return;
    }
    console.error('[AGENT_RUN_ERROR]', runErr);
    addStep('error', 'Terjadi Kendala', runErr.message, 'failed');
    emitEvent('error', { error: runErr.message, chainOfWork });
    endStream();
  }
}

const PREVIEWABLE_TEXT_EXTS = new Set([
  'html', 'htm', 'css', 'js', 'mjs', 'jsx', 'ts', 'tsx',
  'py', 'json', 'md', 'sql', 'csv', 'svg', 'sh', 'yml', 'yaml', 'txt'
]);

/**
 * Enrich sandbox file metadata with direct download/raw URLs and inline text content for live preview/code panels.
 */
export function buildEnrichedSandboxFiles(sessionId, files = []) {
  if (!Array.isArray(files) || !sessionId) return [];
  const encodedSid = encodeURIComponent(sessionId);
  return files
    .filter((f) => f && f.name !== 'CLAUDE.md' && f.name !== 'SKILL.md' && !String(f.name || '').startsWith('_runner_temp'))
    .map((f) => {
      const relPath = f.path || f.name;
      const ext = (f.ext || String(relPath).split('.').pop() || '').toLowerCase();
      const encodedPath = encodeURIComponent(relPath);
      const isText = PREVIEWABLE_TEXT_EXTS.has(ext);
      let textContent = null;
      if (isText && (f.size || 0) <= 250000) {
        try {
          textContent = agentSandboxService.readFile(sessionId, relPath);
        } catch (_) {
          textContent = null;
        }
      }
      return {
        ...f,
        name: f.name || path.basename(relPath),
        path: relPath,
        ext,
        isServerFile: true,
        url: `/api/agent/file/raw?sessionId=${encodedSid}&path=${encodedPath}&sig=${signSandboxAccessToken(sessionId)}`,
        downloadUrl: `/api/agent/file/download?sessionId=${encodedSid}&path=${encodedPath}&sig=${signSandboxAccessToken(sessionId)}`,
        ...(textContent != null ? { content: textContent } : {})
      };
    });
}

router.post('/run', async (req, res) => {
  const {
    sessionId,
    prompt,
    model = 'nemotron-3.5-lightning',
    history = [],
    effort = 'high',
    language = 'id',
    customInstructions = '',
    autoVerify = true,
    enableWebSearch = true
  } = req.body;
  const userId = getUserId(req);
  const authenticatedUserId = (req.isAuthenticated && req.isAuthenticated() && req.user?.id)
    ? String(req.user.id)
    : (req.session?.userId ? String(req.session.userId) : null);

  if (!sessionId || !prompt) {
    return res.status(400).json({ success: false, error: 'sessionId dan prompt diperlukan' });
  }
  if (!requireSandboxOwnership(req, res, sessionId, { allowCreate: true })) return;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  res.write(': connected\n\n');

  await executeAutonomousAgentRun({
    sessionId,
    prompt,
    model,
    history,
    effort,
    language,
    userId,
    authenticatedUserId,
    customInstructions,
    autoVerify,
    enableWebSearch,
    onEvent: (eventType, data) => {
      res.write(`event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`);
      if (typeof res.flush === 'function') res.flush();
    },
    onCloseRegister: (cb) => {
      res.on('close', () => {
        if (!res.writableEnded) cb();
      });
    },
    finishStream: () => {
      if (!res.writableEnded) res.end();
    }
  });
});

export default router;
