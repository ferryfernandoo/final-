/**
 * ============================================================================
 * 💻 DEEPERNOVA PERSISTENT PER-ROOM LAPTOP SANDBOX SERVICE (CLAUDE CODE STYLE)
 * ============================================================================
 * Gives EVERY chat room its own persistent workspace ("personal laptop"):
 *  - Deterministic sandbox ID: `room_<sanitizedSessionId>` (NEVER changes per turn!)
 *  - Auto-persists uploaded user images into `uploads/photo_t<turn>_<idx>.<ext>`
 *    so Turn 2+ can inspect, re-read, crop, OCR, or edit photos WITHOUT re-uploading!
 *  - Persists per-room installed dependencies (`_env/py_libs` for pip, `node_modules` for npm)
 *  - Builds a zero-waste compact `[SANDBOX LAPTOP SESI INI]` manifest (0 tokens when empty!)
 * ============================================================================
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import agentSandboxService from './agentSandboxService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_UPLOADS_DIR = path.resolve(__dirname, '..', 'uploads');

const META_FILENAME = '.room_meta.json';
const MAX_PERSISTED_IMG_BYTES = 12 * 1024 * 1024; // 12 MB per image

export function getRoomSandboxId(sessionId) {
  const clean = String(sessionId || 'default')
    .replace(/^room_/i, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  return `room_${clean || 'default'}`;
}

export function getRoomSandboxDir(sessionId) {
  return agentSandboxService.getSandboxDir(getRoomSandboxId(sessionId));
}

function readRoomMeta(sessionId) {
  try {
    const dir = getRoomSandboxDir(sessionId);
    const metaPath = path.join(dir, META_FILENAME);
    if (!fs.existsSync(metaPath)) {
      return { images: [], packages: { pip: [], npm: [] }, updatedAt: null };
    }
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    return {
      images: Array.isArray(parsed.images) ? parsed.images : [],
      packages: {
        pip: Array.isArray(parsed.packages?.pip) ? parsed.packages.pip : [],
        npm: Array.isArray(parsed.packages?.npm) ? parsed.packages.npm : []
      },
      updatedAt: parsed.updatedAt || null
    };
  } catch {
    return { images: [], packages: { pip: [], npm: [] }, updatedAt: null };
  }
}

function writeRoomMeta(sessionId, meta) {
  try {
    const dir = getRoomSandboxDir(sessionId);
    const metaPath = path.join(dir, META_FILENAME);
    fs.writeFileSync(
      metaPath,
      JSON.stringify({ ...meta, updatedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
  } catch (err) {
    console.warn('[RoomWorkspace] Failed writing room meta:', err.message);
  }
}

function extFromMime(mime = 'image/jpeg') {
  const m = String(mime).toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('svg')) return 'svg';
  return 'jpg';
}

function mimeFromExt(ext = 'jpg') {
  const e = String(ext).toLowerCase().replace(/^\./, '');
  if (e === 'png') return 'image/png';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  if (e === 'svg') return 'image/svg+xml';
  return 'image/jpeg';
}

/**
 * Decode a data URI or resolve a local `/uploads/...` path to { buffer, mime, ext }
 */
function resolveImageSourceToBuffer(rawUrl = '') {
  const str = String(rawUrl || '').trim();
  if (!str) return null;

  // 1. Base64 Data URI
  const dataMatch = str.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/i);
  if (dataMatch) {
    const mime = dataMatch[1].toLowerCase();
    const buffer = Buffer.from(dataMatch[2], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_PERSISTED_IMG_BYTES) return null;
    return { buffer, mime, ext: extFromMime(mime) };
  }

  // 2. Local server `/uploads/...` file path
  const uploadsMatch = str.match(/(?:https?:\/\/[^/]+)?\/uploads\/([^?#]+)/i);
  if (uploadsMatch) {
    const safeName = path.basename(decodeURIComponent(uploadsMatch[1]));
    const full = path.join(SERVER_UPLOADS_DIR, safeName);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const buffer = fs.readFileSync(full);
      if (buffer.length > 0 && buffer.length <= MAX_PERSISTED_IMG_BYTES) {
        const ext = path.extname(safeName).replace('.', '').toLowerCase() || 'jpg';
        return { buffer, mime: mimeFromExt(ext), ext };
      }
    }
  }

  return null;
}

/**
 * Convert any relative/localhost image URL into an inline base64 data URI
 * so external cloud vision models can ALWAYS read it reliably (never broken localhost URLs!).
 */
export function ensureInlineVisionDataUrl(rawUrl = '') {
  const str = String(rawUrl || '').trim();
  if (!str) return '';
  if (/^data:image\//i.test(str)) return str;
  const resolved = resolveImageSourceToBuffer(str);
  if (resolved) {
    return `data:${resolved.mime};base64,${resolved.buffer.toString('base64')}`;
  }
  return str;
}

/**
 * Persist all images from the current user turn into the permanent room sandbox (`uploads/photo_tN_idx.ext`).
 */
export function persistTurnImagesToRoomSandbox(sessionId, { uploadedImages = [], messages = [], turnNumber = 1, promptHint = '' } = {}) {
  if (!sessionId) return [];
  const rawUrls = [];
  const seen = new Set();

  const collect = (u, nameHint = '') => {
    const s = String(u || '').trim();
    if (!s || seen.has(s.slice(0, 120))) return;
    seen.add(s.slice(0, 120));
    rawUrls.push({ url: s, nameHint });
  };

  if (Array.isArray(uploadedImages)) {
    for (const img of uploadedImages) {
      if (typeof img === 'string') collect(img);
      else if (img) collect(img.dataUrl || img.publicUrl || img.imageUrl || img.url, img.fileName || img.name || '');
    }
  }

  // Also extract images attached directly inside the latest user message's multimodal content array
  if (Array.isArray(messages)) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!m || m.role !== 'user') continue;
      if (Array.isArray(m.content)) {
        for (const part of m.content) {
          if (part && (part.type === 'image_url' || part.image_url)) {
            const u = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
            collect(u);
          }
        }
      }
      break;
    }
  }

  if (rawUrls.length === 0) return [];

  const sandboxDir = getRoomSandboxDir(sessionId);
  const uploadsDir = path.join(sandboxDir, 'uploads');
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

  const meta = readRoomMeta(sessionId);
  const saved = [];

  rawUrls.forEach((item, idx) => {
    const resolved = resolveImageSourceToBuffer(item.url);
    if (!resolved) return;

    // Deduplicate identical byte payload already stored in this room
    const byteFingerprint = `${resolved.buffer.length}_${resolved.buffer.subarray(0, 32).toString('hex')}`;
    const existing = meta.images.find((im) => im.fingerprint === byteFingerprint && fs.existsSync(path.join(sandboxDir, im.path)));
    if (existing) {
      saved.push(existing);
      return;
    }

    const filename = `photo_t${turnNumber}_${idx + 1}.${resolved.ext}`;
    const relPath = `uploads/${filename}`;
    const fullPath = path.join(sandboxDir, relPath);
    fs.writeFileSync(fullPath, resolved.buffer);

    const record = {
      path: relPath,
      name: filename,
      originalName: item.nameHint || filename,
      mime: resolved.mime,
      sizeBytes: resolved.buffer.length,
      turnNumber,
      caption: String(promptHint || '').replace(/\s+/g, ' ').trim().slice(0, 90),
      fingerprint: byteFingerprint,
      savedAt: new Date().toISOString()
    };
    meta.images.push(record);
    if (meta.images.length > 20) meta.images = meta.images.slice(-20);
    saved.push(record);
  });

  if (saved.length > 0) {
    writeRoomMeta(sessionId, meta);
  }
  return saved;
}

/**
 * Retrieve the latest persisted photo(s) from the room sandbox as inline base64 data URIs
 * so follow-up turns ("baca lagi foto tadi", "jelaskan bagian kiri gambar tadi") work seamlessly!
 */
export function getLatestRoomImagesAsDataUrls(sessionId, maxCount = 2) {
  if (!sessionId) return [];
  const sandboxDir = getRoomSandboxDir(sessionId);
  const meta = readRoomMeta(sessionId);
  const candidates = meta.images.slice(-maxCount);
  const out = [];
  for (const rec of candidates) {
    const full = path.join(sandboxDir, rec.path);
    if (!fs.existsSync(full)) continue;
    try {
      const buf = fs.readFileSync(full);
      if (buf.length > 0 && buf.length <= MAX_PERSISTED_IMG_BYTES) {
        out.push({
          ...rec,
          dataUrl: `data:${rec.mime || 'image/jpeg'};base64,${buf.toString('base64')}`
        });
      }
    } catch { }
  }
  return out;
}

/**
 * Record pip or npm packages installed in this room's persistent sandbox.
 */
export function recordRoomInstalledPackages(sessionId, manager = 'pip', packages = []) {
  if (!sessionId || !Array.isArray(packages) || packages.length === 0) return;
  const meta = readRoomMeta(sessionId);
  const key = manager === 'npm' ? 'npm' : 'pip';
  const cleaned = packages
    .map((p) => String(p || '').trim())
    .filter((p) => p && !p.startsWith('-'));
  meta.packages[key] = Array.from(new Set([...(meta.packages[key] || []), ...cleaned])).slice(-40);
  writeRoomMeta(sessionId, meta);
}

export function getRoomUserFiles(sessionId) {
  if (!sessionId) return [];
  const sandboxId = getRoomSandboxId(sessionId);
  const sandboxRoot = path.resolve(__dirname, '..', 'temp-files', 'sandbox', sandboxId);
  if (!fs.existsSync(sandboxRoot)) return [];

  let files = [];
  try {
    files = agentSandboxService.listFiles(sandboxId) || [];
  } catch {
    files = [];
  }

  return files.filter((f) => {
    if (!f || !f.path) return false;
    const p = f.path.replace(/\\/g, '/');
    if (p === 'SKILL.md' || p === 'CLAUDE.md' || p === META_FILENAME) return false;
    if (p.startsWith('_env/') || p.startsWith('node_modules/') || p.startsWith('_runner_temp')) return false;
    if (p.startsWith('uploads/photo_')) return false;
    return true;
  });
}

/**
 * Inspect whether a room sandbox actually has any user content (files, photos, or installed deps)
 * WITHOUT creating an empty folder if it doesn't exist yet!
 */
export function buildCompactSandboxManifest(sessionId) {
  if (!sessionId) return '';
  const sandboxId = getRoomSandboxId(sessionId);
  const sandboxRoot = path.resolve(__dirname, '..', 'temp-files', 'sandbox', sandboxId);
  if (!fs.existsSync(sandboxRoot)) return '';

  const meta = readRoomMeta(sessionId);
  const userFiles = getRoomUserFiles(sessionId);

  const savedImages = (meta.images || []).filter((im) => fs.existsSync(path.join(sandboxRoot, im.path)));
  const pipPkgs = meta.packages?.pip || [];
  const npmPkgs = meta.packages?.npm || [];

  if (userFiles.length === 0 && savedImages.length === 0 && pipPkgs.length === 0 && npmPkgs.length === 0) {
    return ''; // ZERO extra tokens when room sandbox is clean!
  }

  const lines = [`[WORKSPACE SANDBOX AKTIF (${sandboxId})]:`];
  if (savedImages.length > 0) {
    const imgSummary = savedImages
      .slice(-6)
      .map((im) => `${im.path} (Chat #${im.turnNumber || '?'}${im.caption ? `: "${im.caption.slice(0, 40)}"` : ''})`)
      .join(', ');
    lines.push(`- Foto: ${imgSummary}`);
  }
  if (userFiles.length > 0) {
    const fileSummary = userFiles
      .slice(0, 12)
      .map((f) => `${f.path} (${(f.size / 1024).toFixed(1)}KB)`)
      .join(', ');
    lines.push(`- Berkas (${userFiles.length}): ${fileSummary}${userFiles.length > 12 ? ', ...' : ''}`);
  }
  if (pipPkgs.length > 0 || npmPkgs.length > 0) {
    const pkgParts = [];
    if (pipPkgs.length > 0) pkgParts.push(`pip: ${pipPkgs.slice(-10).join(', ')}`);
    if (npmPkgs.length > 0) pkgParts.push(`npm: ${npmPkgs.slice(-10).join(', ')}`);
    lines.push(`- Paket: ${pkgParts.join(' | ')}`);
  }
  lines.push(
    `ATURAN REVISI WORKSPACE: Jika user kurang cocok atau meminta perbaiki/revisi/benerin/ubah/tambah/debug hasil atau berkas di atas, WAJIB keluarkan [SUBAGENT_ORCHESTRATE: ...] agar Sub-Agent mengedit & memverifikasi langsung berkas di sandbox ini (DILARANG hanya membalas teks/potongan kode di chat!).`
  );

  return lines.join('\n');
}

export default {
  getRoomSandboxId,
  getRoomSandboxDir,
  getRoomUserFiles,
  ensureInlineVisionDataUrl,
  persistTurnImagesToRoomSandbox,
  getLatestRoomImagesAsDataUrls,
  recordRoomInstalledPackages,
  buildCompactSandboxManifest
};
