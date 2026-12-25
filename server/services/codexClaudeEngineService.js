/**
 * ============================================================================
 * 🚀 DEEPERNOVA UNIFIED CODEX + CLAUDE CODE ENGINE SERVICE
 * ============================================================================
 * Combines the best architectural primitives from BOTH:
 *   • OpenAI Codex: AGENTS.md contract, atomic multi-file apply_patch (V4A diff),
 *     unified +N/-M diff ledger, update_plan living ExecPlan, automated /review
 *     diff auditor, adaptive reasoning_effort (Codex 4x token economy), parallel workers
 *   • Anthropic Claude Code: CLAUDE.md memory, Glob + Grep surgical discovery,
 *     MultiEdit, deterministic PostToolUse syntax/lint hooks, workspace-wide
 *     Time-Travel Checkpoints & Rewind, Read-Only Plan Mode, isolated Sub-Agents
 *     (preventing main context pollution), and structured Context Compaction.
 * ============================================================================
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import agentSandboxService from './agentSandboxService.js';

const INTERNAL_DIRS = new Set(['_env', '_checkpoints', 'node_modules', '__pycache__', '.git', 'kits', 'templates']);
const INTERNAL_FILES = new Set(['_plan.json', '_diff_ledger.json', '_owner.json', 'SKILL.md', 'package-lock.json']);
const MAX_CHECKPOINTS_PER_ROOM = 12;

function isInternalRelPath(relPath = '') {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm) return true;
  const parts = norm.split('/');
  if (INTERNAL_DIRS.has(parts[0])) return true;
  const base = parts[parts.length - 1];
  if (INTERNAL_FILES.has(base) || base.startsWith('_runner_temp') || base.endsWith('.pyc')) return true;
  return false;
}

function collectWorkspaceFiles(rootDir, currentDir = rootDir, acc = []) {
  if (!fs.existsSync(currentDir)) return acc;
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
    const full = path.join(currentDir, entry.name);
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (INTERNAL_DIRS.has(entry.name)) continue;
      collectWorkspaceFiles(rootDir, full, acc);
    } else if (entry.isFile()) {
      if (isInternalRelPath(rel)) continue;
      acc.push({ full, rel });
    }
  }
  return acc;
}

// ============================================================================
// 1. PERSISTENT PROJECT INSTRUCTIONS (Codex AGENTS.md + Claude Code CLAUDE.md)
// ============================================================================
export function loadProjectInstructions(sessionId) {
  if (!sessionId) return { hasInstructions: false, filesLoaded: [], promptBlock: '' };
  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  const candidates = [
    'AGENTS.md',
    'AGENTS.override.md',
    'CLAUDE.md',
    '.deepernova/AGENTS.md'
  ];

  const blocks = [];
  const filesLoaded = [];
  let totalChars = 0;
  const MAX_CHARS = 4200;

  for (const rel of candidates) {
    const full = path.join(sandboxDir, rel);
    if (!fs.existsSync(full)) continue;
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile() || stat.size === 0 || stat.size > 60000) continue;
      const content = fs.readFileSync(full, 'utf8').trim();
      if (!content) continue;
      const remaining = MAX_CHARS - totalChars;
      if (remaining <= 100) break;
      const clipped = content.length > remaining ? content.slice(0, remaining) + '\n... [dipotong]' : content;
      filesLoaded.push(rel);
      blocks.push(`### ${rel}\n${clipped}`);
      totalChars += clipped.length;
    } catch { }
  }

  if (blocks.length === 0) {
    return { hasInstructions: false, filesLoaded: [], promptBlock: '' };
  }

  return {
    hasInstructions: true,
    filesLoaded,
    promptBlock:
      `[ATURAN PROYEK PERSISTEN ROOM (${filesLoaded.join(' + ')}) — WAJIB DIPATUHI]:\n` +
      `${blocks.join('\n\n')}`
  };
}

// ============================================================================
// 2. SURGICAL GLOB FILE DISCOVERY (Claude Code Glob)
// ============================================================================
function globPatternToRegex(pattern = '**/*') {
  const clean = String(pattern || '**/*').replace(/\\/g, '/').replace(/^\.\//, '').trim() || '**/*';
  let regexStr = '^';
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (ch === '*') {
      if (clean[i + 1] === '*') {
        if (clean[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
        } else {
          regexStr += '.*';
          i += 2;
        }
      } else {
        regexStr += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
    } else if (ch === '{') {
      const close = clean.indexOf('}', i);
      if (close !== -1) {
        const alts = clean.slice(i + 1, close).split(',').map((s) => s.replace(/[.+^$|()[\]\\]/g, '\\$&'));
        regexStr += `(?:${alts.join('|')})`;
        i = close + 1;
      } else {
        regexStr += '\\{';
        i += 1;
      }
    } else if (/[.+^$|()[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
      i += 1;
    } else {
      regexStr += ch;
      i += 1;
    }
  }
  regexStr += '$';
  return new RegExp(regexStr, 'i');
}

export function globFiles(sessionId, pattern = '**/*', maxResults = 80) {
  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  const allFiles = collectWorkspaceFiles(sandboxDir);
  const effectivePattern = String(pattern || '**/*').trim() || '**/*';
  const re = globPatternToRegex(effectivePattern);
  const baseRe = !effectivePattern.includes('/') ? globPatternToRegex(`**/${effectivePattern}`) : null;

  const matches = [];
  for (const item of allFiles) {
    if (re.test(item.rel) || (baseRe && baseRe.test(item.rel))) {
      try {
        const stat = fs.statSync(item.full);
        const ext = path.extname(item.rel).slice(1).toLowerCase();
        let lines = null;
        if (stat.size <= 150000 && /^(?:js|jsx|mjs|cjs|ts|tsx|py|html|htm|css|scss|json|md|txt|sql|csv|xml|yaml|yml|sh|svg)$/.test(ext)) {
          const text = fs.readFileSync(item.full, 'utf8');
          lines = text ? text.split(/\r?\n/).length : 0;
        }
        matches.push({
          path: item.rel,
          size: stat.size,
          ext,
          lines
        });
      } catch { }
      if (matches.length >= maxResults) break;
    }
  }

  return {
    pattern: effectivePattern,
    count: matches.length,
    matches
  };
}

// ============================================================================
// 3. UNIFIED DIFF ENGINE (+N / -M Stats & Hunks)
// ============================================================================
export function computeUnifiedDiff(oldText = '', newText = '', filePath = 'file') {
  const aLines = oldText === '' ? [] : String(oldText).replace(/\r\n/g, '\n').split('\n');
  const bLines = newText === '' ? [] : String(newText).replace(/\r\n/g, '\n').split('\n');

  if (oldText === newText) {
    return { additions: 0, deletions: 0, changed: false, diffText: '' };
  }

  // Trim common prefix and suffix for O(1) speedup on surgical edits
  let start = 0;
  while (start < aLines.length && start < bLines.length && aLines[start] === bLines[start]) {
    start++;
  }
  let endA = aLines.length - 1;
  let endB = bLines.length - 1;
  while (endA >= start && endB >= start && aLines[endA] === bLines[endB]) {
    endA--;
    endB--;
  }

  const midA = aLines.slice(start, endA + 1);
  const midB = bLines.slice(start, endB + 1);

  let ops = [];
  if (midA.length * midB.length <= 160000) {
    // Exact LCS diff on changed window
    const m = midA.length;
    const n = midB.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
        else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        ops.push({ type: 'ctx', line: midA[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: 'del', line: midA[i] });
        i++;
      } else {
        ops.push({ type: 'add', line: midB[j] });
        j++;
      }
    }
    while (i < m) ops.push({ type: 'del', line: midA[i++] });
    while (j < n) ops.push({ type: 'add', line: midB[j++] });
  } else {
    // Fast bounded fallback for huge rewrites
    ops = [
      ...midA.map((line) => ({ type: 'del', line })),
      ...midB.map((line) => ({ type: 'add', line }))
    ];
  }

  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.type === 'add') additions++;
    else if (op.type === 'del') deletions++;
  }

  const ctxBefore = aLines.slice(Math.max(0, start - 2), start).map((l) => ` ${l}`);
  const ctxAfter = aLines.slice(endA + 1, Math.min(aLines.length, endA + 3)).map((l) => ` ${l}`);
  const bodyLines = ops.slice(0, 90).map((op) => {
    if (op.type === 'add') return `+${op.line}`;
    if (op.type === 'del') return `-${op.line}`;
    return ` ${op.line}`;
  });
  if (ops.length > 90) {
    bodyLines.push(`... (${ops.length - 90} more diff lines omitted)`);
  }

  const hunkHeader = `@@ -${Math.max(1, start - 1)},${midA.length + ctxBefore.length + ctxAfter.length} +${Math.max(1, start - 1)},${midB.length + ctxBefore.length + ctxAfter.length} @@`;
  const diffText = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    hunkHeader,
    ...ctxBefore,
    ...bodyLines,
    ...ctxAfter
  ].join('\n');

  return { additions, deletions, changed: true, diffText };
}

// ============================================================================
// 4. WORKSPACE-WIDE CHECKPOINTS & TIME-TRAVEL REWIND (Claude Code Checkpoints)
// ============================================================================
function getCheckpointsDir(sessionId) {
  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  const cpDir = path.join(sandboxDir, '_checkpoints');
  if (!fs.existsSync(cpDir)) fs.mkdirSync(cpDir, { recursive: true });
  return cpDir;
}

function loadCheckpointManifest(sessionId) {
  const cpDir = getCheckpointsDir(sessionId);
  const manifestPath = path.join(cpDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCheckpointManifest(sessionId, list) {
  const cpDir = getCheckpointsDir(sessionId);
  fs.writeFileSync(path.join(cpDir, 'manifest.json'), JSON.stringify(list, null, 2), 'utf8');
}

export function createWorkspaceCheckpoint(sessionId, label = 'Auto Checkpoint') {
  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  const cpDir = getCheckpointsDir(sessionId);
  const cpId = `cp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const snapDir = path.join(cpDir, cpId);
  fs.mkdirSync(snapDir, { recursive: true });

  const files = collectWorkspaceFiles(sandboxDir);
  const savedRelPaths = [];
  for (const item of files) {
    // Skip uploads binary blobs > 5MB in checkpoint copies to keep snapshots blazing fast
    try {
      const st = fs.statSync(item.full);
      if (st.size > 5 * 1024 * 1024) continue;
      const dest = path.join(snapDir, item.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(item.full, dest);
      savedRelPaths.push(item.rel);
    } catch { }
  }

  const entry = {
    id: cpId,
    label: String(label || 'Checkpoint').slice(0, 90),
    createdAt: Date.now(),
    fileCount: savedRelPaths.length,
    files: savedRelPaths
  };

  let manifest = loadCheckpointManifest(sessionId);
  manifest.push(entry);
  while (manifest.length > MAX_CHECKPOINTS_PER_ROOM) {
    const removed = manifest.shift();
    if (removed?.id) {
      try { fs.rmSync(path.join(cpDir, removed.id), { recursive: true, force: true }); } catch { }
    }
  }
  saveCheckpointManifest(sessionId, manifest);
  return entry;
}

export function listWorkspaceCheckpoints(sessionId) {
  return loadCheckpointManifest(sessionId).slice().reverse();
}

export function rewindWorkspaceCheckpoint(sessionId, checkpointId = 'latest') {
  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  const cpDir = getCheckpointsDir(sessionId);
  const manifest = loadCheckpointManifest(sessionId);
  if (manifest.length === 0) {
    throw new Error('Belum ada checkpoint workspace yang tersimpan untuk sesi ini.');
  }

  const target = (!checkpointId || checkpointId === 'latest')
    ? manifest[manifest.length - 1]
    : manifest.find((c) => c.id === checkpointId);
  if (!target) {
    throw new Error(`Checkpoint '${checkpointId}' tidak ditemukan.`);
  }

  const snapDir = path.join(cpDir, target.id);
  if (!fs.existsSync(snapDir)) {
    throw new Error(`Folder snapshot checkpoint '${target.id}' sudah tidak tersedia di disk.`);
  }

  const snapSet = new Set(target.files || []);
  const currentFiles = collectWorkspaceFiles(sandboxDir);

  let removedCount = 0;
  for (const item of currentFiles) {
    if (item.rel.startsWith('uploads/')) continue; // Never wipe user uploaded photos on rewind!
    if (!snapSet.has(item.rel)) {
      try {
        fs.unlinkSync(item.full);
        removedCount++;
      } catch { }
    }
  }

  let restoredCount = 0;
  for (const rel of target.files || []) {
    const src = path.join(snapDir, rel);
    if (!fs.existsSync(src)) continue;
    const dest = agentSandboxService.safeResolvePath(sessionId, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    restoredCount++;
  }

  return {
    checkpoint: target,
    restoredCount,
    removedCount,
    files: agentSandboxService.listFiles(sessionId)
  };
}

// ============================================================================
// 5. ATOMIC MULTI-FILE APPLY_PATCH (Codex V4A Diff + Claude MultiEdit)
// ============================================================================
function applyCodexHunksToText(originalText, hunks) {
  const lines = originalText.replace(/\r\n/g, '\n').split('\n');
  let working = [...lines];

  for (const hunk of hunks) {
    const expectedOld = [];
    const newSegment = [];
    for (const hl of hunk) {
      if (hl.startsWith('-')) {
        expectedOld.push(hl.slice(1));
      } else if (hl.startsWith('+')) {
        newSegment.push(hl.slice(1));
      } else if (hl.startsWith(' ')) {
        expectedOld.push(hl.slice(1));
        newSegment.push(hl.slice(1));
      } else if (hl.length > 0) {
        expectedOld.push(hl);
        newSegment.push(hl);
      }
    }

    if (expectedOld.length === 0) {
      working.push(...newSegment);
      continue;
    }

    // Exact contiguous line search first, then trimmed-whitespace fuzzy fallback
    let matchIdx = -1;
    for (let i = 0; i <= working.length - expectedOld.length; i++) {
      let ok = true;
      for (let k = 0; k < expectedOld.length; k++) {
        if (working[i + k] !== expectedOld[k]) { ok = false; break; }
      }
      if (ok) { matchIdx = i; break; }
    }

    if (matchIdx === -1) {
      for (let i = 0; i <= working.length - expectedOld.length; i++) {
        let ok = true;
        for (let k = 0; k < expectedOld.length; k++) {
          if (working[i + k].trim() !== expectedOld[k].trim()) { ok = false; break; }
        }
        if (ok) { matchIdx = i; break; }
      }
    }

    if (matchIdx === -1) {
      throw new Error(`Hunk patch tidak cocok dengan isi berkas saat ini (baris awal dicari: "${expectedOld[0]?.slice(0, 60)}").`);
    }

    working.splice(matchIdx, expectedOld.length, ...newSegment);
  }

  return working.join('\n');
}

function parseCodexPatchBlocks(rawBody = '') {
  const text = String(rawBody || '').replace(/\r\n/g, '\n').trim();
  const lines = text.split('\n');
  const ops = [];
  let current = null;
  let currentHunk = null;

  for (const line of lines) {
    if (/^\*\*\*\s*Begin Patch\s*$/i.test(line)) continue;
    if (/^\*\*\*\s*End Patch\s*$/i.test(line)) break;

    const addMatch = line.match(/^\*\*\*\s*Add File:\s*(.+)$/i);
    if (addMatch) {
      current = { action: 'add', path: addMatch[1].trim(), lines: [] };
      ops.push(current);
      currentHunk = null;
      continue;
    }
    const updMatch = line.match(/^\*\*\*\s*Update File:\s*(.+)$/i);
    if (updMatch) {
      current = { action: 'update', path: updMatch[1].trim(), hunks: [] };
      ops.push(current);
      currentHunk = null;
      continue;
    }
    const delMatch = line.match(/^\*\*\*\s*Delete File:\s*(.+)$/i);
    if (delMatch) {
      current = { action: 'delete', path: delMatch[1].trim() };
      ops.push(current);
      currentHunk = null;
      continue;
    }

    if (!current) continue;
    if (current.action === 'add') {
      current.lines.push(line.startsWith('+') ? line.slice(1) : line);
    } else if (current.action === 'update') {
      if (line.startsWith('@@')) {
        currentHunk = [];
        current.hunks.push(currentHunk);
      } else {
        if (!currentHunk) {
          currentHunk = [];
          current.hunks.push(currentHunk);
        }
        currentHunk.push(line);
      }
    }
  }
  return ops;
}

export function applyMultiPatch(sessionId, rawBody = '') {
  const text = String(rawBody || '').trim();
  if (!text) {
    throw new Error('Isi apply_patch / multi_edit kosong.');
  }

  // Stage 1: Parse either Codex V4A patch OR Claude Code <edit> blocks OR JSON array
  const staged = new Map(); // path -> { action, oldContent, newContent }

  const getInitialContent = (relPath) => {
    if (staged.has(relPath)) return staged.get(relPath).newContent;
    const full = agentSandboxService.safeResolvePath(sessionId, relPath);
    if (!fs.existsSync(full)) return null;
    return fs.readFileSync(full, 'utf8');
  };

  if (/\*\*\*\s*(?:Begin Patch|Update File:|Add File:|Delete File:)/i.test(text)) {
    const ops = parseCodexPatchBlocks(text);
    if (ops.length === 0) throw new Error('Tidak ditemukan operasi berkas yang valid di blok patch.');

    for (const op of ops) {
      const rel = op.path;
      const oldContent = getInitialContent(rel);
      if (op.action === 'add') {
        const next = op.lines.join('\n');
        staged.set(rel, { action: oldContent === null ? 'add' : 'update', oldContent: oldContent || '', newContent: next });
      } else if (op.action === 'delete') {
        if (oldContent === null) throw new Error(`Tidak bisa menghapus '${rel}': berkas tidak ditemukan.`);
        staged.set(rel, { action: 'delete', oldContent, newContent: null });
      } else if (op.action === 'update') {
        if (oldContent === null) throw new Error(`Tidak bisa mengupdate '${rel}': berkas belum ada.`);
        const next = applyCodexHunksToText(oldContent, op.hunks);
        staged.set(rel, { action: 'update', oldContent: staged.has(rel) ? staged.get(rel).oldContent : oldContent, newContent: next });
      }
    }
  } else if (/<edit\b/i.test(text)) {
    const editRe = /<edit\b([^>]*)>([\s\S]*?)<\/edit>/gi;
    let m;
    while ((m = editRe.exec(text)) !== null) {
      const attrs = m[1] || '';
      const inner = m[2] || '';
      const pathM = attrs.match(/(?:path|file)=["']([^"']+)["']|(?:path|file)=([^\s>]+)/i);
      const rel = (pathM ? (pathM[1] || pathM[2]) : '').trim();
      if (!rel) throw new Error('Setiap blok <edit> wajib memiliki atribut path="...".');
      const tM = inner.match(/<target>([\s\S]*?)<\/target>/i);
      const rM = inner.match(/<replacement>([\s\S]*?)<\/replacement>/i);
      if (!tM || !rM) throw new Error(`Blok <edit path="${rel}"> wajib berisi <target>...</target> dan <replacement>...</replacement>.`);

      const currentText = getInitialContent(rel);
      if (currentText === null) throw new Error(`Berkas '${rel}' tidak ditemukan untuk multi_edit.`);
      const origOld = staged.has(rel) ? staged.get(rel).oldContent : currentText;
      const targetStr = tM[1];
      const replStr = rM[1];
      let nextText;
      if (currentText.includes(targetStr)) {
        nextText = currentText.replace(targetStr, replStr);
      } else if (currentText.includes(targetStr.trim())) {
        nextText = currentText.replace(targetStr.trim(), replStr.trim());
      } else {
        throw new Error(`Target teks tidak ditemukan di '${rel}': "${targetStr.trim().slice(0, 60)}"`);
      }
      staged.set(rel, { action: 'update', oldContent: origOld, newContent: nextText });
    }
    if (staged.size === 0) throw new Error('Tidak ada blok <edit> yang valid di dalam multi_edit.');
  } else {
    // JSON array of { path, target, replacement, content, action }
    let parsed;
    try {
      parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ''));
    } catch {
      throw new Error('Format apply_patch / multi_edit tidak valid. Gunakan format *** Begin Patch / *** Update File atau <edit path="..."><target>...</target><replacement>...</replacement></edit>.');
    }
    const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.edits) ? parsed.edits : []);
    if (items.length === 0) throw new Error('Daftar edit JSON kosong.');
    for (const item of items) {
      const rel = String(item.path || item.file || '').trim();
      if (!rel) continue;
      const currentText = getInitialContent(rel);
      const origOld = staged.has(rel) ? staged.get(rel).oldContent : (currentText || '');
      if (item.action === 'delete') {
        staged.set(rel, { action: 'delete', oldContent: origOld, newContent: null });
      } else if (typeof item.content === 'string') {
        staged.set(rel, { action: currentText === null ? 'add' : 'update', oldContent: origOld, newContent: item.content });
      } else if (typeof item.target === 'string' && typeof item.replacement === 'string') {
        if (currentText === null || !currentText.includes(item.target)) {
          throw new Error(`Target tidak ditemukan pada '${rel}'.`);
        }
        staged.set(rel, { action: 'update', oldContent: origOld, newContent: currentText.replace(item.target, item.replacement) });
      }
    }
  }

  // Stage 2: Atomic pre-commit workspace checkpoint!
  const checkpoint = createWorkspaceCheckpoint(sessionId, `Pre-patch (${staged.size} file)`);

  // Stage 3: Commit all validated changes & compute unified diffs
  const changes = [];
  for (const [rel, entry] of staged.entries()) {
    if (entry.action === 'delete') {
      agentSandboxService.deleteFile(sessionId, rel);
      const diff = computeUnifiedDiff(entry.oldContent || '', '', rel);
      changes.push({ path: rel, action: 'delete', additions: 0, deletions: diff.deletions, diff: diff.diffText });
    } else {
      agentSandboxService.writeFile(sessionId, rel, entry.newContent);
      const diff = computeUnifiedDiff(entry.oldContent || '', entry.newContent || '', rel);
      changes.push({ path: rel, action: entry.action, additions: diff.additions, deletions: diff.deletions, diff: diff.diffText });
    }
  }

  const totalAdd = changes.reduce((s, c) => s + c.additions, 0);
  const totalDel = changes.reduce((s, c) => s + c.deletions, 0);

  return {
    ok: true,
    checkpointId: checkpoint.id,
    changes,
    totalAdd,
    totalDel,
    summary: `Patch atomik berhasil diterapkan pada ${changes.length} berkas (+${totalAdd} / -${totalDel} baris) • Checkpoint: ${checkpoint.id}`
  };
}

// ============================================================================
// 6. DETERMINISTIC POST-TOOL-USE VERIFICATION HOOK (Claude Code PostToolUse)
// ============================================================================
function execFileSafe(cmd, args, cwd, timeoutMs = 4500) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 256 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
        error: err ? (stderr || err.message || 'Check failed').trim() : null
      });
    });
  });
}

export async function runPostToolUseHook(sessionId, relativePath) {
  if (!sessionId || !relativePath) return { ran: false, ok: true, hookName: 'none', warnings: [] };
  let fullPath;
  try {
    fullPath = agentSandboxService.safeResolvePath(sessionId, relativePath);
  } catch {
    return { ran: false, ok: true, hookName: 'none', warnings: [] };
  }
  if (!fs.existsSync(fullPath)) return { ran: false, ok: true, hookName: 'none', warnings: [] };

  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  const ext = path.extname(relativePath).toLowerCase();
  const warnings = [];

  if (ext === '.json') {
    try {
      JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      return { ran: true, ok: true, hookName: 'PostToolUse:JSON-Parse', warnings };
    } catch (e) {
      return { ran: true, ok: false, hookName: 'PostToolUse:JSON-Parse', error: `JSON syntax error di ${relativePath}: ${e.message}`, warnings };
    }
  }

  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    const res = await execFileSafe('node', ['--check', fullPath], sandboxDir, 4500);
    return {
      ran: true,
      ok: res.ok,
      hookName: 'PostToolUse:Node-Syntax',
      error: res.ok ? null : `Syntax error JS di ${relativePath}:\n${(res.stderr || res.error || '').slice(0, 600)}`,
      warnings
    };
  }

  if (ext === '.py') {
    const res = await execFileSafe('python', ['-m', 'py_compile', fullPath], sandboxDir, 5500);
    return {
      ran: true,
      ok: res.ok,
      hookName: 'PostToolUse:Python-Compile',
      error: res.ok ? null : `Syntax error Python di ${relativePath}:\n${(res.stderr || res.error || '').slice(0, 600)}`,
      warnings
    };
  }

  if (ext === '.html' || ext === '.htm') {
    const html = fs.readFileSync(fullPath, 'utf8');
    const openScripts = (html.match(/<script\b[^>]*>/gi) || []).length;
    const closeScripts = (html.match(/<\/script>/gi) || []).length;
    const openStyles = (html.match(/<style\b[^>]*>/gi) || []).length;
    const closeStyles = (html.match(/<\/style>/gi) || []).length;
    if (openScripts !== closeScripts) {
      return { ran: true, ok: false, hookName: 'PostToolUse:HTML-Lint', error: `Tag <script> tidak seimbang di ${relativePath} (${openScripts} buka vs ${closeScripts} tutup).`, warnings };
    }
    if (openStyles !== closeStyles) {
      return { ran: true, ok: false, hookName: 'PostToolUse:HTML-Lint', error: `Tag <style> tidak seimbang di ${relativePath} (${openStyles} buka vs ${closeStyles} tutup).`, warnings };
    }
    if (html.trim().length < 40) warnings.push('Konten HTML sangat pendek (< 40 karakter).');
    return { ran: true, ok: true, hookName: 'PostToolUse:HTML-Lint', warnings };
  }

  if (ext === '.svg') {
    const svg = fs.readFileSync(fullPath, 'utf8');
    if (!/<svg\b/i.test(svg) || !/<\/svg>/i.test(svg)) {
      return { ran: true, ok: false, hookName: 'PostToolUse:SVG-Check', error: `Berkas SVG '${relativePath}' kehilangan tag <svg>...</svg> yang valid.`, warnings };
    }
    if (!/viewBox\s*=/i.test(svg)) warnings.push('SVG belum memiliki atribut viewBox.');
    return { ran: true, ok: true, hookName: 'PostToolUse:SVG-Check', warnings };
  }

  return { ran: false, ok: true, hookName: 'none', warnings };
}

// ============================================================================
// 7. LIVING PLAN / TODO TRACKER (Codex update_plan + Claude Code TodoWrite)
// ============================================================================
export function getSessionPlan(sessionId) {
  if (!sessionId) return { items: [], updatedAt: null };
  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  const planPath = path.join(sandboxDir, '_plan.json');
  if (!fs.existsSync(planPath)) return { items: [], updatedAt: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    return {
      items: Array.isArray(parsed?.items) ? parsed.items : [],
      updatedAt: parsed?.updatedAt || null
    };
  } catch {
    return { items: [], updatedAt: null };
  }
}

export function updateSessionPlan(sessionId, rawPayload = '') {
  const text = String(rawPayload || '').trim();
  let items = [];

  // 1. Try JSON array or { items: [...] }
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ''));
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed?.plan) ? parsed.plan : []));
      items = arr.map((it, idx) => ({
        id: String(it.id || `step_${idx + 1}`),
        title: String(it.title || it.step || it.task || it.content || '').trim().slice(0, 140),
        status: ['pending', 'in_progress', 'completed', 'done', 'blocked'].includes(String(it.status || '').toLowerCase())
          ? (String(it.status).toLowerCase() === 'done' ? 'completed' : String(it.status).toLowerCase())
          : 'pending',
        note: it.note ? String(it.note).slice(0, 160) : ''
      })).filter((it) => it.title);
    } catch { }
  }

  // 2. Fallback: Markdown / checklist parser (- [x], - [~], - [ ], 1. [in_progress] ...)
  if (items.length === 0) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    lines.forEach((ln, idx) => {
      let status = 'pending';
      let title = ln;
      if (/^(?:[-*•]|\d+[.)])\s*\[(?:x|X|✓|done|completed)\]\s*/i.test(ln)) {
        status = 'completed';
        title = ln.replace(/^(?:[-*•]|\d+[.)])\s*\[(?:x|X|✓|done|completed)\]\s*/i, '');
      } else if (/^(?:[-*•]|\d+[.)])\s*\[(?:~|\/|\*|in_progress|running|active)\]\s*/i.test(ln)) {
        status = 'in_progress';
        title = ln.replace(/^(?:[-*•]|\d+[.)])\s*\[(?:~|\/|\*|in_progress|running|active)\]\s*/i, '');
      } else if (/^(?:[-*•]|\d+[.)])\s*\[(?:!|blocked|failed)\]\s*/i.test(ln)) {
        status = 'blocked';
        title = ln.replace(/^(?:[-*•]|\d+[.)])\s*\[(?:!|blocked|failed)\]\s*/i, '');
      } else {
        title = ln.replace(/^(?:[-*•]|\d+[.)])\s*(?:\[\s*\]\s*)?/, '');
      }
      title = title.trim().slice(0, 140);
      if (title.length >= 2) {
        items.push({ id: `step_${idx + 1}`, title, status, note: '' });
      }
    });
  }

  const planObj = {
    items: items.slice(0, 15),
    updatedAt: Date.now()
  };

  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  fs.writeFileSync(path.join(sandboxDir, '_plan.json'), JSON.stringify(planObj, null, 2), 'utf8');
  return planObj;
}

// ============================================================================
// 8. AUTOMATED CODEX /REVIEW DIFF AUDITOR
// ============================================================================
export async function runAutomatedCodeReview(sessionId, diffLedger = []) {
  const sandboxDir = agentSandboxService.getSandboxDir(sessionId);
  const targets = Array.isArray(diffLedger) && diffLedger.length > 0
    ? diffLedger.map((d) => d.path)
    : collectWorkspaceFiles(sandboxDir)
      .filter((f) => /\.(?:js|jsx|mjs|cjs|ts|tsx|py|html|css|json|sql|svg)$/i.test(f.rel))
      .slice(0, 15)
      .map((f) => f.rel);

  const uniqueTargets = Array.from(new Set(targets));
  const findings = [];
  let totalAdd = 0;
  let totalDel = 0;

  for (const d of diffLedger || []) {
    totalAdd += Number(d.additions || 0);
    totalDel += Number(d.deletions || 0);
  }

  for (const rel of uniqueTargets) {
    let full;
    try { full = agentSandboxService.safeResolvePath(sessionId, rel); } catch { continue; }
    if (!fs.existsSync(full)) continue;

    // 1. Run deterministic syntax/lint hook
    const hook = await runPostToolUseHook(sessionId, rel);
    if (hook.ran && !hook.ok) {
      findings.push({ severity: 'critical', file: rel, message: hook.error });
    }
    for (const w of hook.warnings || []) {
      findings.push({ severity: 'warning', file: rel, message: w });
    }

    // 2. Static security & completeness checks
    try {
      const content = fs.readFileSync(full, 'utf8');
      if (/(?:sk-[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)/.test(content)) {
        findings.push({ severity: 'critical', file: rel, message: 'Terdeteksi kemungkinan API key / secret / private key hardcoded!' });
      }
      const todoMatches = content.match(/\b(?:TODO|FIXME|PLACEHOLDER|NOT_IMPLEMENTED)\b/g);
      if (todoMatches && todoMatches.length > 0) {
        findings.push({ severity: 'warning', file: rel, message: `Ditemukan ${todoMatches.length} penanda belum tuntas (${todoMatches.slice(0, 3).join(', ')}).` });
      }
      if (/\.(?:js|jsx|mjs|ts|tsx)$/i.test(rel) && /\beval\s*\(/.test(content)) {
        findings.push({ severity: 'warning', file: rel, message: 'Penggunaan eval() terdeteksi — pertimbangkan alternatif aman.' });
      }
    } catch { }
  }

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const verdict = criticalCount > 0 ? 'CHANGES_REQUESTED' : 'APPROVED';

  const reportLines = [
    `=== AUTOMATED CODE REVIEW (CODEX /REVIEW) ===`,
    `Verdict: ${verdict} | Berkas diaudit: ${uniqueTargets.length} | Diff: +${totalAdd} / -${totalDel} baris`,
    `Temuan: ${criticalCount} kritis, ${warningCount} peringatan.`
  ];
  if (findings.length > 0) {
    reportLines.push('\nDaftar Temuan:');
    for (const f of findings) {
      reportLines.push(`- [${f.severity.toUpperCase()}] ${f.file}: ${f.message}`);
    }
  } else {
    reportLines.push('Semua berkas lolos verifikasi sintaks, keamanan dasar, dan kelengkapan kode.');
  }

  return {
    verdict,
    filesReviewed: uniqueTargets.length,
    totalAdd,
    totalDel,
    criticalCount,
    warningCount,
    findings,
    reportText: reportLines.join('\n')
  };
}

// ============================================================================
// 9. ADAPTIVE REASONING EFFORT & READ-ONLY PLAN MODE ROUTER
// ============================================================================
export function classifyEffortAndMode(rawPrompt = '', requestedEffort = 'auto', { isFileTask = false, hasExistingFiles = false } = {}) {
  const clean = String(rawPrompt || '')
    .replace(/\[AI_ORCHESTRATOR_INTENT\][\s\S]*$/i, '')
    .replace(/\[PRELIMINARY_WEB_RESEARCH\][\s\S]*$/i, '')
    .trim();
  const p = clean.toLowerCase();

  // Detect explicit Read-Only Plan Mode (Claude Code Plan Mode)
  const isPlanMode =
    /\b(plan\s*mode|mode\s+rencana|buat(?:kan)?\s+(?:rencana|blueprint|arsitektur)\s+(?:dulu|terlebih\s+dahulu|saja)\s*(?:tanpa|jangan)\s+(?:edit|ubah|tulis|coding)|audit\s+saja\s+tanpa\s+ubah|readonly\s+plan|rencanakan\s+dulu\s+jangan\s+edit)\b/i.test(p);

  if (requestedEffort && requestedEffort !== 'auto') {
    const eff = ['low', 'medium', 'high'].includes(String(requestedEffort).toLowerCase())
      ? String(requestedEffort).toLowerCase()
      : 'high';
    return {
      effort: eff,
      mode: isPlanMode ? 'plan' : (isFileTask ? 'build' : 'research'),
      isPlanMode,
      maxSteps: isPlanMode ? 5 : (eff === 'low' ? 5 : eff === 'medium' ? 8 : 12),
      label: isPlanMode ? 'Plan Mode (Read-Only)' : (eff === 'low' ? 'Codex Fast' : eff === 'medium' ? 'Balanced' : 'Deep Architect')
    };
  }

  // Auto adaptive effort: Codex 4x efficiency on bounded tasks, Claude Code deep power on complex architecture!
  const isHeavyArchitecture =
    clean.length > 260 ||
    /\b(fullstack|multi[\s-]*file|arsitektur|refactor|migrasi|dashboard|game|aplikasi\s+lengkap|website\s+lengkap|presentasi|pptx|docx|xlsx|excel|pdf|perbandingan\s+mendalam|riset\s+mendalam|deep\s+research|audit\s+keamanan|debug(?:ging)?\s+kompleks|scrape\s+banyak|crawl\s+semua)\b/i.test(p);
  const isLightBounded =
    !isHeavyArchitecture &&
    clean.length < 150 &&
    (/\b(fetch|cek\s+url|buka\s+web|hitung|kalkulasi|konversi|rename|ganti\s+warna|ubah\s+judul|fix\s+typo|perbaiki\s+typo)\b/i.test(p) || !isFileTask);

  const effort = isHeavyArchitecture ? 'high' : (isLightBounded && !hasExistingFiles ? 'low' : 'medium');
  return {
    effort,
    mode: isPlanMode ? 'plan' : (isFileTask ? 'build' : 'research'),
    isPlanMode,
    maxSteps: isPlanMode ? 5 : (effort === 'low' ? 5 : effort === 'medium' ? 8 : 12),
    label: isPlanMode ? 'Plan Mode (Read-Only)' : (effort === 'low' ? 'Codex Fast' : effort === 'medium' ? 'Balanced' : 'Deep Architect')
  };
}

// ============================================================================
// 10. STRUCTURED CONTEXT COMPACTION (Claude Code + Codex Compaction)
// ============================================================================
export function compactAgentMessages(apiMessages = [], { sessionId = null, diffLedger = [], projectInstructions = null } = {}) {
  if (!Array.isArray(apiMessages) || apiMessages.length <= 7) return false;

  const totalChars = apiMessages.reduce((s, m) => s + (typeof m?.content === 'string' ? m.content.length : 0), 0);
  if (apiMessages.length <= 8 && totalChars < 24000) return false;

  // Compact middle turns (index 2 .. length - 3) while keeping System (0), Original User Prompt (1), and Latest 2 turns verbatim
  for (let i = 2; i < apiMessages.length - 2; i++) {
    const msg = apiMessages[i];
    if (!msg || typeof msg.content !== 'string') continue;
    if (msg.role === 'assistant') {
      msg.content = msg.content
        .replace(/<write_file([^>]*)>[\s\S]{280,}?<\/write_file>/gi, '<write_file$1>[isi berkas sudah ditulis ke disk — diringkas oleh Compaction]</write_file>')
        .replace(/<apply_patch>[\s\S]{350,}?<\/apply_patch>/gi, '<apply_patch>[patch atomik sudah diterapkan ke disk — diringkas]</apply_patch>')
        .replace(/<thought>[\s\S]{450,}?<\/thought>/gi, (m) => `<thought>${m.slice(9, 240)}... [diringkas]</thought>`);
    } else if (msg.role === 'user') {
      msg.content = msg.content.replace(
        /\[HASIL OBSERVASI \d+ \([^)]+\)\]:[\s\S]{480,}?(?=(\[HASIL OBSERVASI|\n\n\[STATUS|\n\n🚨|\n\nINSTRUKSI|$))/g,
        (match) => {
          const lines = match.split('\n');
          if (lines.length > 9) {
            return lines.slice(0, 4).join('\n') + '\n... [observasi historis dipadatkan oleh Compaction Engine] ...\n' + lines.slice(-2).join('\n');
          }
          return match.slice(0, 480) + '... [dipadatkan]';
        }
      );
    }
  }

  // Re-anchor critical persistent state (Living Plan + Diff Ledger + AGENTS.md reminder) into latest follow-up if needed
  const plan = sessionId ? getSessionPlan(sessionId) : { items: [] };
  const anchorParts = [];
  if (projectInstructions?.hasInstructions) {
    anchorParts.push(`Kontrak Aktif: ${projectInstructions.filesLoaded.join(', ')}`);
  }
  if (plan.items.length > 0) {
    anchorParts.push(
      'Rencana Aktif: ' +
      plan.items.map((it) => `[${it.status === 'completed' ? 'x' : it.status === 'in_progress' ? '~' : ' '}] ${it.title}`).join(' | ')
    );
  }
  if (Array.isArray(diffLedger) && diffLedger.length > 0) {
    anchorParts.push(
      'Berkas Dimodifikasi: ' +
      diffLedger.slice(-8).map((d) => `${d.path} (+${d.additions}/-${d.deletions})`).join(', ')
    );
  }

  if (anchorParts.length > 0) {
    const lastIdx = apiMessages.length - 1;
    if (apiMessages[lastIdx]?.role === 'user' && typeof apiMessages[lastIdx].content === 'string' && !apiMessages[lastIdx].content.includes('[STATE ANCHOR')) {
      apiMessages[lastIdx].content += `\n\n[STATE ANCHOR PASCA-COMPACTION]: ${anchorParts.join(' • ')}`;
    }
  }
  return true;
}

// ============================================================================
// 11. ISOLATED PARALLEL SUB-AGENTS (Claude Code Task + Codex Parallel Workers)
// ============================================================================
export async function runIsolatedSubAgents({
  tasks = [],
  sessionId,
  dispatchFreeLlmRequest,
  webSearchService,
  browserAgentService,
  model = 'nemotron-3.5-lightning',
  language = 'id',
  signal = null
}) {
  const cleanTasks = (Array.isArray(tasks) ? tasks : []).slice(0, 3).filter((t) => t && (t.task || t.prompt));
  if (cleanTasks.length === 0) return [];

  return Promise.all(
    cleanTasks.map(async (item, idx) => {
      const role = String(item.role || 'researcher').toLowerCase();
      const taskText = String(item.task || item.prompt || '').trim();
      const startedAt = Date.now();
      let gatheredEvidence = '';

      try {
        // Isolated evidence gathering inside worker's own clean scope (ZERO pollution to master context!)
        if (/code|explor|audit|review|architect|plan|test|qa|debug|security/.test(role)) {
          const allMatches = globFiles(sessionId, item.pattern || '**/*', 60);
          const keywords = taskText.split(/\s+/).filter((w) => w.length >= 4).slice(0, 4);
          const grepHits = [];
          for (const kw of keywords) {
            try {
              const g = agentSandboxService.grepSearch(sessionId, { query: kw, maxResults: 12 });
              if (g?.matches?.length) {
                grepHits.push(`Grep "${kw}":\n` + g.matches.slice(0, 8).map((m) => `  ${m.file}:${m.line}: ${m.text}`).join('\n'));
              }
            } catch { }
          }
          // Read top 2 matching small files for deep context
          const fileSnippets = [];
          for (const f of allMatches.matches.slice(0, 3)) {
            if (f.size <= 16000) {
              try {
                fileSnippets.push(`--- ${f.path} ---\n${agentSandboxService.readFile(sessionId, f.path).slice(0, 2200)}`);
              } catch { }
            }
          }
          gatheredEvidence = [
            `Workspace Files (${allMatches.count}): ${allMatches.matches.map((m) => m.path).join(', ') || '(kosong)'}`,
            grepHits.join('\n\n'),
            fileSnippets.join('\n\n')
          ].filter(Boolean).join('\n\n');
        } else {
          // Research / Web / Fact-check isolated worker
          const urls = browserAgentService?.extractUrlsFromText ? browserAgentService.extractUrlsFromText(taskText) : [];
          if (urls.length > 0 && browserAgentService?.runBrowserAgent) {
            const br = await browserAgentService.runBrowserAgent({
              query: taskText,
              targetUrls: urls,
              maxPages: 2,
              language
            });
            gatheredEvidence = (br?.llmContextBlock || '').slice(0, 3600);
          } else if (webSearchService?.searchGoogle) {
            const sr = await webSearchService.searchGoogle(taskText.slice(0, 140), 5, language);
            if (sr?.success && Array.isArray(sr.results) && sr.results.length > 0) {
              gatheredEvidence = sr.results
                .map((r, rIdx) => `${rIdx + 1}. ${r.title} (${r.domain || ''})\n   ${r.snippet || ''}\n   URL: ${r.url || ''}`)
                .join('\n\n');
            }
          }
        }

        // Synthesize crisp compact report in isolated worker context window!
        let report = gatheredEvidence.slice(0, 1200) || 'Tidak ada temuan tambahan.';
        if (typeof dispatchFreeLlmRequest === 'function') {
          const workerPrompt =
            `Kamu adalah Isolated Specialist Sub-Agent (Peran: ${role}).\n` +
            `Tugasmu: "${taskText}"\n` +
            `Data mentah terverifikasi yang berhasil kamu kumpulkan:\n${gatheredEvidence.slice(0, 4200) || '(tidak ada data eksternal, gunakan analisis tajam)'}\n\n` +
            `${/architect|plan/.test(role) ? 'FOKUS PERAN ARSITEK: berikan blueprint berkas-per-berkas (nama berkas, tanggung jawab, fungsi/komponen kunci) + daftar edge-case & risiko. ' : ''}${/review|audit|qa|test|debug|security/.test(role) ? 'FOKUS PERAN REVIEWER: temukan bug nyata, celah keamanan, dan regresi; sebut berkas:baris bila ada + saran perbaikan konkret. ' : ''}${/research/.test(role) ? 'FOKUS PERAN PERISET: hanya fakta terverifikasi dengan URL sumber; tandai yang belum pasti. ' : ''}INSTRUKSI MUTLAK: Kembalikan HANYA laporan temuan padat, faktual, dan terstruktur (maks 10 poin / 1700 karakter) untuk Master Orchestrator. Jangan basa-basi dan jangan panggil tag XML alat.`;

          const dispatch = await dispatchFreeLlmRequest({
            requestedModel: model,
            messages: [
              { role: 'system', content: 'Kamu adalah Isolated Sub-Agent Worker yang mengembalikan laporan teknis super padat, akurat, dan tanpa basa-basi.' },
              { role: 'user', content: workerPrompt }
            ],
            temperature: 0.25,
            max_tokens: 1000,
            stream: false,
            hasImages: false,
            enableReasoning: false,
            signal
          });
          if (dispatch?.ok && dispatch.response) {
            const json = await dispatch.response.json();
            const txt = json?.choices?.[0]?.message?.content || '';
            if (txt.trim()) report = txt.trim().slice(0, 1800);
          }
        }

        return {
          index: idx + 1,
          role,
          task: taskText,
          ok: true,
          durationMs: Date.now() - startedAt,
          report
        };
      } catch (err) {
        return {
          index: idx + 1,
          role,
          task: taskText,
          ok: false,
          durationMs: Date.now() - startedAt,
          report: `Sub-Agent (${role}) gagal: ${err.message}`
        };
      }
    })
  );
}

export default {
  loadProjectInstructions,
  globFiles,
  computeUnifiedDiff,
  createWorkspaceCheckpoint,
  listWorkspaceCheckpoints,
  rewindWorkspaceCheckpoint,
  applyMultiPatch,
  runPostToolUseHook,
  getSessionPlan,
  updateSessionPlan,
  runAutomatedCodeReview,
  classifyEffortAndMode,
  compactAgentMessages,
  runIsolatedSubAgents
};
