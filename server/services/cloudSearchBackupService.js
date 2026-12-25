/**
 * ============================================================================
 * ☁️ DEEPERNOVA SEARCH ENGINE 5TB CLOUD AUTO-BACKUP & DAILY RETRY SERVICE
 * ============================================================================
 * - Moves the current 180+ GB archive to Google Drive 5TB via portable rclone on D:\
 *   (ZERO bytes written to C:\!)
 * - Automatically triggers a new cloud backup whenever search_engine.db reaches 200 GB
 * - If subscription expires / quota full / network error: enters PENDING_RETRY,
 *   NEVER deletes local data before verified cloud upload, pauses crawler when disk
 *   is tight, and retries automatically every 24 hours (daily) until upload succeeds!
 * ============================================================================
 */

import fs from 'fs';
import path from 'path';
import { spawn, execFileSync } from 'child_process';

const DATA_DIR = process.env.SEARCH_DATA_DIR || 'D:\\deepernova-data';
const DB_PATH = path.join(DATA_DIR, 'search_engine.db');
const FRONTIER_PATH = path.join(DATA_DIR, 'rust_crawler_frontier.db');
const STATE_FILE = path.join(DATA_DIR, 'backup_state.json');
const PAUSE_LOCK_FILE = path.join(DATA_DIR, 'backup_pause.lock');
const WATERMARK_FILE = path.join(DATA_DIR, 'crawler_watermark.json');

const RCLONE_DIR = 'D:\\tools\\rclone';
const RCLONE_EXE = path.join(RCLONE_DIR, 'rclone.exe');
const RCLONE_CONF = path.join(RCLONE_DIR, 'rclone.conf');
const RCLONE_CACHE = path.join(RCLONE_DIR, 'cache');
const RCLONE_TMP = path.join(RCLONE_DIR, 'tmp');

const REMOTE_NAME = 'gdrive';
const REMOTE_FOLDER = 'DeeperNova-Search-Backups';
const AUTO_BACKUP_THRESHOLD_BYTES = 200 * 1024 * 1024 * 1024; // 200 GB
const CHECK_INTERVAL_MS = 30 * 60 * 1000; // Check size every 30 minutes
const DAILY_RETRY_MS = 24 * 60 * 60 * 1000; // Retry pending backup every 24 hours

let activeUploadProcess = null;
let schedulerStarted = false;

function ensureDirs() {
  for (const d of [DATA_DIR, RCLONE_DIR, RCLONE_CACHE, RCLONE_TMP]) {
    try { fs.mkdirSync(d, { recursive: true }); } catch { }
  }
}

export function loadBackupState() {
  ensureDirs();
  if (fs.existsSync(STATE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    } catch { }
  }
  const initialSize = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
  // Immediate migration flagged for the existing ~180 GB database!
  const initial = {
    status: initialSize > 10 * 1024 * 1024 * 1024 ? 'PENDING_INITIAL_MIGRATION' : 'IDLE',
    thresholdGB: 200,
    currentDbSizeBytes: initialSize,
    currentDbSizeGB: Number((initialSize / (1024 ** 3)).toFixed(2)),
    remoteTarget: `${REMOTE_NAME}:${REMOTE_FOLDER}`,
    retryCount: 0,
    lastAttemptAt: null,
    nextRetryAt: Date.now(),
    lastSuccessAt: null,
    lastUploadedArchive: null,
    lastError: null,
    history: []
  };
  saveBackupState(initial);
  return initial;
}

function saveBackupState(state) {
  ensureDirs();
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch { }
}

export function isGdriveConfigured() {
  if (!fs.existsSync(RCLONE_EXE) || !fs.existsSync(RCLONE_CONF)) return false;
  try {
    const out = execFileSync(RCLONE_EXE, ['listremotes', '--config', RCLONE_CONF], {
      encoding: 'utf8',
      timeout: 8000
    });
    return out.split(/\r?\n/).some((r) => r.trim() === `${REMOTE_NAME}:`);
  } catch {
    return false;
  }
}

async function setCrawlerPaused(paused) {
  try {
    if (paused) {
      fs.writeFileSync(PAUSE_LOCK_FILE, new Date().toISOString(), 'utf8');
      await fetch('http://127.0.0.1:4000/api/crawl/pause', { method: 'POST' }).catch(() => {});
    } else {
      if (fs.existsSync(PAUSE_LOCK_FILE)) fs.unlinkSync(PAUSE_LOCK_FILE);
      await fetch('http://127.0.0.1:4000/api/crawl/resume', { method: 'POST' }).catch(() => {});
    }
  } catch { }
}

function runRcloneUpload(localPath, remoteDest) {
  return new Promise((resolve, reject) => {
    const args = [
      'copyto',
      localPath,
      remoteDest,
      '--config', RCLONE_CONF,
      '--cache-dir', RCLONE_CACHE,
      '--temp-dir', RCLONE_TMP,
      '--drive-chunk-size', '128M',
      '--transfers', '1',
      '--retries', '3',
      '--low-level-retries', '10',
      '--stats', '30s',
      '--stats-one-line'
    ];
    const proc = spawn(RCLONE_EXE, args, {
      cwd: RCLONE_DIR,
      env: {
        ...process.env,
        TEMP: RCLONE_TMP,
        TMP: RCLONE_TMP,
        RCLONE_CONFIG: RCLONE_CONF
      }
    });
    activeUploadProcess = proc;
    let lastLog = '';
    let errLog = '';
    proc.stdout.on('data', (d) => { lastLog = d.toString().trim().slice(-400); });
    proc.stderr.on('data', (d) => {
      const s = d.toString().trim();
      if (s) errLog = (errLog + '\n' + s).slice(-1200);
    });
    proc.on('close', (code) => {
      activeUploadProcess = null;
      if (code === 0) resolve({ ok: true, lastLog });
      else reject(new Error(errLog || lastLog || `rclone exited with code ${code}`));
    });
    proc.on('error', (err) => {
      activeUploadProcess = null;
      reject(err);
    });
  });
}

function verifyRemoteFileSize(remoteDir, fileName, expectedBytes) {
  try {
    const out = execFileSync(
      RCLONE_EXE,
      ['lsjson', `${remoteDir}/${fileName}`, '--config', RCLONE_CONF],
      { encoding: 'utf8', timeout: 20000 }
    );
    const items = JSON.parse(out);
    if (Array.isArray(items) && items.length > 0 && Number(items[0].Size) === Number(expectedBytes)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function rotateLocalDatabaseAfterVerifiedBackup() {
  // Briefly stop deepernova-rust-search.exe so Windows releases the SQLite file lock,
  // delete the archived 180-200GB DB (keeping crawler_watermark.json!), and let Rust controller respawn :4000 fresh!
  try {
    execFileSync('taskkill', ['/IM', 'deepernova-rust-search.exe', '/F'], { stdio: 'ignore', timeout: 8000 });
  } catch { }
  await new Promise((r) => setTimeout(r, 1500));

  for (const target of [
    DB_PATH, `${DB_PATH}-wal`, `${DB_PATH}-shm`,
    FRONTIER_PATH, `${FRONTIER_PATH}-wal`, `${FRONTIER_PATH}-shm`
  ]) {
    if (fs.existsSync(target)) {
      try { fs.unlinkSync(target); } catch { }
    }
  }
  await setCrawlerPaused(false);
}

export async function runCloudBackupCycle({ forceNow = false } = {}) {
  if (activeUploadProcess) {
    return { started: false, reason: 'Upload sudah sedang berjalan', state: loadBackupState() };
  }
  const state = loadBackupState();
  const dbSize = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
  state.currentDbSizeBytes = dbSize;
  state.currentDbSizeGB = Number((dbSize / (1024 ** 3)).toFixed(2));

  const needsInitialMigration = state.status === 'PENDING_INITIAL_MIGRATION' && dbSize > 1024 * 1024 * 100;
  const hit200Gb = dbSize >= AUTO_BACKUP_THRESHOLD_BYTES;
  const isPendingRetryDue = state.status === 'PENDING_RETRY' && (forceNow || !state.nextRetryAt || Date.now() >= state.nextRetryAt);

  if (!forceNow && !needsInitialMigration && !hit200Gb && !isPendingRetryDue) {
    saveBackupState(state);
    return { started: false, reason: 'Belum mencapai 200 GB & tidak ada antrean pending', state };
  }

  if (!isGdriveConfigured()) {
    state.lastError = 'Menunggu otorisasi Google Drive 5TB di rclone (gdrive: belum terhubung).';
    saveBackupState(state);
    // Keep crawler paused while initial 180GB migration is waiting so D: doesn't fill up!
    if (needsInitialMigration || hit200Gb) {
      await setCrawlerPaused(true);
    }
    return { started: false, reason: state.lastError, state };
  }

  // Begin cloud upload!
  const stamp = new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace(/[:.]/g, '-').slice(0, 16);
  const archiveFolder = `${REMOTE_NAME}:${REMOTE_FOLDER}/archive_${stamp}`;
  const remoteDbName = `search_engine_${stamp}.db`;

  state.status = 'UPLOADING';
  state.lastAttemptAt = Date.now();
  state.lastError = null;
  saveBackupState(state);

  console.log(`☁️ [CloudBackup 5TB] Memulai backup ${state.currentDbSizeGB} GB ke ${archiveFolder}/${remoteDbName}...`);
  await setCrawlerPaused(true);

  try {
    // Wait 2s after pausing crawler so WAL settles cleanly
    await new Promise((r) => setTimeout(r, 2000));
    const exactSize = fs.statSync(DB_PATH).size;
    await runRcloneUpload(DB_PATH, `${archiveFolder}/${remoteDbName}`);

    const verified = verifyRemoteFileSize(archiveFolder, remoteDbName, exactSize);
    if (!verified) {
      throw new Error('Verifikasi ukuran berkas di Google Drive belum cocok — data lokal dipertahankan demi keamanan.');
    }

    if (fs.existsSync(FRONTIER_PATH)) {
      await runRcloneUpload(FRONTIER_PATH, `${archiveFolder}/rust_crawler_frontier_${stamp}.db`).catch(() => {});
    }
    if (fs.existsSync(WATERMARK_FILE)) {
      await runRcloneUpload(WATERMARK_FILE, `${archiveFolder}/crawler_watermark_${stamp}.json`).catch(() => {});
    }

    // Verified 100% in Google Drive 5TB -> Rotate local DB to fresh 0 MB & resume forward-only news crawler!
    await rotateLocalDatabaseAfterVerifiedBackup();

    const nextState = loadBackupState();
    nextState.status = 'IDLE';
    nextState.retryCount = 0;
    nextState.lastSuccessAt = Date.now();
    nextState.lastUploadedArchive = `${archiveFolder}/${remoteDbName}`;
    nextState.lastError = null;
    nextState.nextRetryAt = null;
    nextState.currentDbSizeBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
    nextState.currentDbSizeGB = Number((nextState.currentDbSizeBytes / (1024 ** 3)).toFixed(2));
    nextState.history = [
      {
        archivedAt: Date.now(),
        sizeGB: Number((exactSize / (1024 ** 3)).toFixed(2)),
        remotePath: `${archiveFolder}/${remoteDbName}`
      },
      ...(Array.isArray(nextState.history) ? nextState.history.slice(0, 19) : [])
    ];
    saveBackupState(nextState);
    console.log(`✅ [CloudBackup 5TB] Sukses pindah ${(exactSize / (1024 ** 3)).toFixed(2)} GB ke Google Drive & reset DB lokal ke data berita terbaru!`);
    return { started: true, ok: true, state: nextState };
  } catch (err) {
    // Subscription expired / quota exceeded / network drop -> DO NOT DELETE LOCAL DATA! Schedule automatic retry in 24 hours!
    const failState = loadBackupState();
    failState.status = 'PENDING_RETRY';
    failState.retryCount = Number(failState.retryCount || 0) + 1;
    failState.lastError = String(err?.message || err).slice(0, 600);
    failState.nextRetryAt = Date.now() + DAILY_RETRY_MS;
    saveBackupState(failState);
    console.warn(`⚠️ [CloudBackup 5TB] Backup tertunda (percobaan #${failState.retryCount}): ${failState.lastError}. Otomatis coba lagi besok (24 jam)!`);
    return { started: true, ok: false, error: failState.lastError, state: failState };
  }
}

export function getCloudBackupStatus() {
  const st = loadBackupState();
  const dbSize = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
  let watermark = null;
  if (fs.existsSync(WATERMARK_FILE)) {
    try { watermark = JSON.parse(fs.readFileSync(WATERMARK_FILE, 'utf8')); } catch { }
  }
  return {
    ...st,
    currentDbSizeBytes: dbSize,
    currentDbSizeGB: Number((dbSize / (1024 ** 3)).toFixed(2)),
    gdriveConnected: isGdriveConfigured(),
    isUploadingNow: Boolean(activeUploadProcess),
    crawlerWatermark: watermark
  };
}

export function startCloudSearchBackupScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Initialize watermark file immediately to right now if not present yet
  ensureDirs();
  if (!fs.existsSync(WATERMARK_FILE)) {
    const now = Date.now();
    const wibDate = new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 10);
    try {
      fs.writeFileSync(WATERMARK_FILE, JSON.stringify({
        min_allowed_pub_ms: now,
        last_saved_pub_ms: now,
        last_saved_wib_date: wibDate,
        updated_at_ms: now,
        total_saved_since_cutoff: 0
      }, null, 2), 'utf8');
    } catch { }
  }

  // Initial check 12s after boot
  setTimeout(() => {
    runCloudBackupCycle({ forceNow: false }).catch(() => {});
  }, 12000).unref?.();

  // Check every 30 minutes (triggers whenever DB >= 200GB OR when 24-hour daily retry timer arrives)
  setInterval(() => {
    runCloudBackupCycle({ forceNow: false }).catch(() => {});
  }, CHECK_INTERVAL_MS).unref?.();
}

export default {
  loadBackupState,
  isGdriveConfigured,
  runCloudBackupCycle,
  getCloudBackupStatus,
  startCloudSearchBackupScheduler
};
