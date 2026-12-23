import React, { useState } from 'react';
import { getFileBadgeInfo } from './chatConstants';
import { downloadText, formatDownloadSize, sanitizeFileName } from '../../services/universalDownloadService';
import { exportToDocx, exportToExcel, exportToPptx } from '../../services/documentExportService';

/**
 * Extracts explicit downloadable files emitted by the AI in regular ChatBot:
 *  - [SEND_FILE: filename.ext]...[/SEND_FILE]
 *  - [FILE: filename.ext]...[/FILE]
 *  - <file name="filename.ext">...</file>
 *  - ```lang:filename.ext ... ``` (when filename has a dot extension)
 * Returns { cleanedText, files: [{ name, content, ext, sizeBytes }] }
 */
export function extractDeliverableFilesFromText(rawText = '') {
  const text = String(rawText || '');
  if (!text) return { cleanedText: '', files: [] };

  const files = [];
  const seen = new Set();

  const pushFile = (rawName, rawContent) => {
    const cleanName = sanitizeFileName(String(rawName || '').trim(), 'deepernova-file.txt');
    const content = String(rawContent || '').replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    if (!cleanName || !cleanName.includes('.') || !content.trim()) return;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const ext = (cleanName.split('.').pop() || 'txt').toLowerCase();
    const sizeBytes = new Blob([content]).size;
    files.push({ name: cleanName, content, ext, sizeBytes });
  };

  let cleaned = text;

  // 1. [SEND_FILE: name]...[/SEND_FILE] and [FILE: name]...[/FILE]
  cleaned = cleaned.replace(
    /\[(?:SEND_FILE|FILE|CREATE_FILE)\s*:\s*([^\]]+?)\]([\s\S]*?)\[\/(?:SEND_FILE|FILE|CREATE_FILE)\]/gi,
    (_, fname, body) => {
      pushFile(fname, body);
      return '';
    }
  );

  // 2. <file name="...">...</file>
  cleaned = cleaned.replace(
    /<file\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/file>/gi,
    (_, fname, body) => {
      pushFile(fname, body);
      return '';
    }
  );

  // 3. Fenced blocks with explicit filename: ```csv:laporan.csv or ```file:proposal.docx
  // Only strip if the info tag explicitly starts with `file:` — otherwise keep code visible AND attach card!
  cleaned = cleaned.replace(
    /```([a-zA-Z0-9_+-]+):([^\s`]+\.[a-zA-Z0-9]{1,8})\r?\n([\s\S]*?)```/g,
    (full, lang, fname, body) => {
      pushFile(fname, body);
      return lang.toLowerCase() === 'file' ? '' : full;
    }
  );

  // 4. Natural prose filename right before a fenced code block (e.g. "isi file `catatan.txt`:\n```...```")
  cleaned.replace(
    /(?:file|berkas|dokumen|download|unduh|simpan)\s+`([a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,8})`[^\n`]{0,80}\r?\n+\s*```[a-zA-Z0-9_+-]*\r?\n([\s\S]*?)```/gi,
    (full, fname, body) => {
      pushFile(fname, body);
      return full;
    }
  );

  return { cleanedText: cleaned.replace(/\n{3,}/g, '\n\n').trim(), files };
}

function parseRowsForExcel(content = '') {
  const trimmed = content.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      if (parsed && Array.isArray(parsed.rows)) return parsed.rows;
    } catch { /* fall through to CSV */ }
  }
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [{ Data: trimmed }];
  const delim = lines[0].includes('\t') ? '\t' : (lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',');
  const splitLine = (line) => line.split(delim).map((c) => c.trim().replace(/^"|"$/g, ''));
  const headers = splitLine(lines[0]);
  if (lines.length === 1) return [Object.fromEntries(headers.map((h, i) => [`Col${i + 1}`, h]))];
  return lines.slice(1).map((line) => {
    const vals = splitLine(line);
    const row = {};
    headers.forEach((h, i) => { row[h || `Col${i + 1}`] = vals[i] ?? ''; });
    return row;
  });
}

function parseSlidesForPptx(content = '', fallbackTitle = 'Presentasi') {
  const trimmed = content.trim();
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr) && arr.length > 0) return arr;
    } catch { /* fall through */ }
  }
  const chunks = trimmed.split(/\r?\n---+\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (chunks.length === 0) return [{ title: fallbackTitle, content: trimmed }];
  return chunks.map((chunk, idx) => {
    const lines = chunk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const first = (lines[0] || `Slide ${idx + 1}`).replace(/^#+\s*/, '');
    const body = lines.slice(1).join('\n');
    return { title: first, content: body || first };
  });
}

export function InlineDeliverableFileList({ files = [], isStreaming = false }) {
  const [busyName, setBusyName] = useState(null);
  const [doneName, setDoneName] = useState(null);

  if (!Array.isArray(files) || files.length === 0) return null;

  const handleDownload = async (file) => {
    if (busyName) return;
    setBusyName(file.name);
    try {
      const ext = file.ext;
      if (ext === 'docx') {
        await exportToDocx(file.content, file.name);
      } else if (ext === 'xlsx') {
        await exportToExcel(parseRowsForExcel(file.content), file.name);
      } else if (ext === 'pptx') {
        await exportToPptx(parseSlidesForPptx(file.content, file.name), file.name);
      } else if (ext === 'pdf') {
        const htmlDoc = `<!doctype html><html><head><meta charset="utf-8"/><title>${file.name}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:36px auto;padding:0 24px;color:#111827;line-height:1.65;white-space:pre-wrap;font-size:14px;}h1,h2,h3{color:#0f172a;}</style></head><body>${file.content.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</body></html>`;
        const w = window.open('', '_blank', 'width=860,height=720');
        if (w) {
          w.document.open();
          w.document.write(htmlDoc);
          w.document.close();
          setTimeout(() => { w.focus(); w.print(); }, 280);
        } else {
          downloadText(file.content, file.name.replace(/\.pdf$/i, '.txt'));
        }
      } else {
        downloadText(file.content, file.name);
      }
      setDoneName(file.name);
      setTimeout(() => setDoneName((prev) => (prev === file.name ? null : prev)), 2200);
    } catch (err) {
      console.error('[InlineDeliverableFileList] download error:', err);
      downloadText(file.content, file.name);
    } finally {
      setBusyName(null);
    }
  };

  return (
    <div className="dpn-deliverable-files-wrap" aria-label="File siap unduh">
      {files.map((file) => {
        const badge = getFileBadgeInfo(file.name, file.ext);
        const isBusy = busyName === file.name;
        const isDone = doneName === file.name;
        return (
          <div key={file.name} className="dpn-deliverable-file-card">
            <div className="dpn-deliverable-icon" style={{ background: badge.bg, color: badge.color }}>
              <i className={`fa-solid ${badge.icon}`} />
            </div>
            <div className="dpn-deliverable-info">
              <div className="dpn-deliverable-name" title={file.name}>{file.name}</div>
              <div className="dpn-deliverable-meta">
                <span>{badge.label || file.ext.toUpperCase()}</span>
                <span>•</span>
                <span>{formatDownloadSize(file.sizeBytes)}</span>
              </div>
            </div>
            <button
              type="button"
              className={`dpn-deliverable-btn${isDone ? ' is-done' : ''}`}
              disabled={isStreaming || isBusy}
              onClick={() => handleDownload(file)}
            >
              {isBusy ? (
                <><i className="fa-solid fa-spinner fa-spin" /> Menyiapkan...</>
              ) : isDone ? (
                <><i className="fa-solid fa-check" /> Terunduh</>
              ) : (
                <><i className="fa-solid fa-download" /> Unduh</>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}
