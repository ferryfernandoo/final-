/**
 * ============================================================================
 * 🗂️ DEEPERNOVA CURRENT-SESSION TURN METADATA INDEX & SEARCH ENGINE
 * ============================================================================
 * Solves context rot in long conversations WITHOUT burning tokens:
 *  - Numbers every user-assistant exchange in the current room: Chat #1 .. #N
 *  - Auto-tags each turn with semantic metadata labels:
 *    [Foto], [Kode], [File], [Riset], [SVG], [Agent], [Tanya]
 *  - Keeps the most recent turns verbatim (labeled `[Chat #K | Label]`)
 *  - Compresses older turns (#1 .. #N-5) into a tiny ~10-token/turn Metadata Map
 *  - Exposes `searchCurrentSessionHistory()` for `[SEARCH_SESSION: #1 / keyword]`
 *    and `<search_session query="..." />` so the AI can recall verbatim details
 *    from Chat #1 even at Chat #80!
 * ============================================================================
 */

import { db } from '../database.js';

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item?.type === 'text' && item.text) return item.text;
        if (item?.type === 'image_url' || item?.image_url) return '[Foto Lampiran]';
        return item?.text || '';
      })
      .filter(Boolean)
      .join(' ');
  }
  return String(content || '');
}

function contentHasImage(content) {
  if (Array.isArray(content)) {
    return content.some((item) => item && (item.type === 'image_url' || item.image_url));
  }
  return false;
}

export function classifyTurnLabel(userText = '', assistantText = '', hasImage = false) {
  const u = String(userText || '').toLowerCase();
  const a = String(assistantText || '').toLowerCase();
  const tags = [];

  if (hasImage || /\[foto lampiran\]|\b(foto|gambar|screenshot|ss|pict)\b/i.test(u)) {
    tags.push('Foto');
  }
  if (/\b(svg|diagram|flowchart|ilustrasi|vektor)\b/i.test(u) || /```svg\b/i.test(a)) {
    tags.push('SVG');
  }
  if (/\b(file|berkas|docx|xlsx|pptx|pdf|zip|upload|lampiran|sandbox)\b/i.test(u)) {
    tags.push('File');
  }
  if (/\b(kode|code|coding|script|skrip|python|javascript|react|html|css|sql|bug|error|debug|api|install|pip|npm|website|aplikasi|game)\b/i.test(u) || /```(?:js|jsx|ts|py|html|css|bash|sql)/i.test(a)) {
    tags.push('Kode');
  }
  if (/\b(cari|search|riset|berita|terbaru|banding|vs\b|harga|kurs|fakta|cek)\b/i.test(u)) {
    tags.push('Riset');
  }
  if (tags.length === 0) {
    tags.push(u.length < 36 ? 'Chat' : 'Diskusi');
  }
  return tags.slice(0, 2).join('+');
}

function compactSnippet(text = '', maxLen = 78) {
  const clean = String(text || '')
    .replace(/\[Chat\s*#\d+[^\]]*\]\s*/gi, '')
    .replace(/```[\s\S]*?```/g, '[blok kode]')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).trim() + '…';
}

/**
 * Load persisted messages for a room from SQLite `chat_messages` if present.
 */
function loadSqliteSessionMessages(sessionId) {
  if (!sessionId) return [];
  try {
    const rows = db
      .prepare(
        `SELECT role, content, createdAt FROM chat_messages
         WHERE sessionId = ?
         ORDER BY rowid ASC
         LIMIT 240`
      )
      .all(String(sessionId));
    return (rows || []).map((r) => ({
      role: r.role === 'user' ? 'user' : 'assistant',
      content: r.content || '',
      createdAt: r.createdAt || null
    }));
  } catch {
    return [];
  }
}

/**
 * Group chronological messages into numbered Turn records:
 * [{ turnNumber: 1, label, hasImage, userText, assistantText, userSummary, assistantSummary }]
 */
export function buildTurnTimeline({ sessionId = null, messages = [] } = {}) {
  const nonSystemClient = Array.isArray(messages)
    ? messages.filter((m) => m && m.role !== 'system')
    : [];
  const dbRows = sessionId ? loadSqliteSessionMessages(sessionId) : [];

  // Prefer whichever source has deeper chronological coverage, merging recent client turns (which may include fresh images/unsaved latest prompt)
  let merged = nonSystemClient;
  if (dbRows.length > nonSystemClient.length) {
    const clientTail = nonSystemClient.slice(-4);
    const seenTail = new Set(
      dbRows.slice(-8).map((m) => `${m.role}:${extractTextFromContent(m.content).trim().slice(0, 80)}`)
    );
    const extras = clientTail.filter((m) => {
      const sig = `${m.role}:${extractTextFromContent(m.content).trim().slice(0, 80)}`;
      return !seenTail.has(sig);
    });
    merged = [...dbRows, ...extras];
  }

  const turns = [];
  let current = null;

  for (const m of merged) {
    const isUser = m.role === 'user';
    const text = extractTextFromContent(m.content).trim();
    const hasImg = contentHasImage(m.content);
    if (!text && !hasImg) continue;

    if (isUser) {
      if (current) turns.push(current);
      current = {
        turnNumber: turns.length + 1,
        hasImage: hasImg,
        userText: text,
        assistantText: '',
        rawUserContent: m.content
      };
    } else if (current) {
      current.assistantText = current.assistantText
        ? `${current.assistantText}\n${text}`
        : text;
    }
  }
  if (current) turns.push(current);

  return turns.map((t) => {
    const label = classifyTurnLabel(t.userText, t.assistantText, t.hasImage);
    return {
      ...t,
      label,
      userSummary: compactSnippet(t.userText, 72),
      assistantSummary: compactSnippet(t.assistantText, 64)
    };
  });
}

/**
 * Build compact turn-indexed context for the system prompt & recent history window.
 * - Keeps the latest `recentTurnWindow` turns verbatim (with `#N | Label` tags)
 * - Summarizes older turns (#1 .. #N-window) into a tiny metadata index so AI NEVER loses track of Chat #1!
 */
export function buildSessionContextMetadata({ sessionId = null, messages = [], recentTurnWindow = 6 } = {}) {
  const turns = buildTurnTimeline({ sessionId, messages });
  const totalTurns = turns.length;
  const currentTurnNumber = Math.max(1, totalTurns);

  if (totalTurns <= recentTurnWindow) {
    return {
      totalTurns,
      currentTurnNumber,
      olderIndexPrompt: '',
      turns
    };
  }

  const olderTurns = turns.slice(0, totalTurns - recentTurnWindow);
  // Show earliest turns + most relevant spread if > 40 older turns
  const displayedOlder = olderTurns.length > 40
    ? [...olderTurns.slice(0, 15), ...olderTurns.slice(-25)]
    : olderTurns;

  const indexLines = displayedOlder.map(
    (t) => `- Chat #${t.turnNumber} [${t.label}]: ${t.userSummary}${t.assistantSummary ? ` → ${t.assistantSummary}` : ''}`
  );

  const olderIndexPrompt =
    `[PETA RIWAYAT SESI INI — Chat #1 s/d #${totalTurns} (Metadata Terindeks Hemat Token)]:\n` +
    `Saat ini berada di Chat #${currentTurnNumber}. Ringkasan chat sebelumnya di room ini:\n` +
    `${indexLines.join('\n')}\n` +
    `ATURAN PENCARIAN SESI INI: Jika pengguna merujuk ke obrolan lama di room ini (misal "chat pertama tadi", "chat #2", "kode awal tadi", "topik sebelum ini") yang detail penuhnya tidak ada di 6 chat terakhir, keluarkan HANYA:\n` +
    `[SEARCH_SESSION: #nomor_chat atau kata kunci]\n` +
    `di baris pertama lalu BERHENTI agar server mengambil isi lengkap chat tersebut!`;

  return {
    totalTurns,
    currentTurnNumber,
    olderIndexPrompt,
    turns
  };
}

/**
 * Search strictly inside the CURRENT room session by turn number (`#1`, `awal`, `pertama`),
 * label (`foto`, `kode`, `file`), or keywords — returning full verbatim turns!
 */
export function searchCurrentSessionHistory({ sessionId = null, messages = [], query = '' } = {}) {
  const turns = buildTurnTimeline({ sessionId, messages });
  const q = String(query || '').trim();
  if (turns.length === 0) {
    return { found: false, matches: [], contextBlock: 'Belum ada riwayat percakapan sebelumnya di sesi ini.' };
  }

  const qLower = q.toLowerCase();
  const pickedMap = new Map();

  // 1. Range match e.g. "#1-#3" or "chat 1 sampai 3"
  const rangeMatch = qLower.match(/#?(\d+)\s*(?:-|s\/d|sampai|to)\s*#?(\d+)/);
  if (rangeMatch) {
    const start = Math.max(1, parseInt(rangeMatch[1], 10));
    const end = Math.min(turns.length, parseInt(rangeMatch[2], 10));
    for (let n = start; n <= end && pickedMap.size < 6; n++) {
      const found = turns[n - 1];
      if (found) pickedMap.set(found.turnNumber, { turn: found, score: 100 });
    }
  }

  // 2. Explicit turn number(s): "#1", "chat 2", "pesan ke-3"
  const numMatches = [...qLower.matchAll(/(?:#|chat\s*(?:ke-?)?|pesan\s*(?:ke-?)?|nomor\s*|turn\s*)(\d+)/gi)];
  for (const m of numMatches) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= turns.length) {
      pickedMap.set(n, { turn: turns[n - 1], score: 95 });
    }
  }

  // 3. Natural ordinal hints ("awal", "pertama", "paling atas", "terakhir", "barusan")
  if (/\b(awal|pertama|paling\s+atas|first|mulai|start)\b/i.test(qLower)) {
    if (turns[0]) pickedMap.set(1, { turn: turns[0], score: 90 });
    if (turns[1]) pickedMap.set(2, { turn: turns[1], score: 85 });
  }
  if (/\b(terakhir|barusan|sebelumnya|last|recent)\b/i.test(qLower) && turns.length >= 2) {
    const prev = turns[turns.length - 2];
    if (prev) pickedMap.set(prev.turnNumber, { turn: prev, score: 80 });
  }

  // 4. Keyword + Label search across ALL turns in this room (excluding the current query turn itself if it's the very last)
  const STOPWORDS = new Set([
    'yang', 'di', 'ke', 'dari', 'dan', 'atau', 'tadi', 'chat', 'pesan', 'kita', 'kamu', 'aku', 'saya',
    'bahas', 'kirim', 'tolong', 'cari', 'lihat', 'ingat', 'tentang', 'soal', 'the', 'and', 'for', 'that', 'this'
  ]);
  const tokens = qLower
    .replace(/[^a-z0-9\s#+]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !/^#?\d+$/.test(w));

  const searchableTurns = turns.length > 1 ? turns.slice(0, -1) : turns;
  if (tokens.length > 0) {
    for (const t of searchableTurns) {
      let score = 0;
      const hayUser = t.userText.toLowerCase();
      const hayAsst = t.assistantText.toLowerCase();
      const hayLabel = t.label.toLowerCase();
      for (const tok of tokens) {
        if (hayLabel.includes(tok)) score += 18;
        if (hayUser.includes(tok)) score += 14;
        if (hayAsst.includes(tok)) score += 8;
      }
      if (score > 0) {
        const prev = pickedMap.get(t.turnNumber);
        if (!prev || score > prev.score) {
          pickedMap.set(t.turnNumber, { turn: t, score });
        }
      }
    }
  }

  // Fallback if query was very vague: return earliest + latest 2 prior turns
  if (pickedMap.size === 0) {
    if (turns[0]) pickedMap.set(1, { turn: turns[0], score: 10 });
    if (turns.length >= 2) {
      const p = turns[turns.length - 2];
      pickedMap.set(p.turnNumber, { turn: p, score: 10 });
    }
  }

  const ranked = Array.from(pickedMap.values())
    .sort((a, b) => b.score - a.score || a.turn.turnNumber - b.turn.turnNumber)
    .slice(0, 4)
    .sort((a, b) => a.turn.turnNumber - b.turn.turnNumber)
    .map((x) => x.turn);

  const blocks = ranked.map((t) => {
    const uClip = t.userText.length > 1400 ? t.userText.slice(0, 1400) + '…' : t.userText;
    const aClip = t.assistantText.length > 1800 ? t.assistantText.slice(0, 1800) + '…' : t.assistantText;
    return `### Chat #${t.turnNumber} [Label: ${t.label}]${t.hasImage ? ' (Berisi Foto)' : ''}\n- **Pengguna**: ${uClip}\n- **AI**: ${aClip || '(belum ada balasan)'}`;
  });

  return {
    found: ranked.length > 0,
    totalTurns: turns.length,
    matches: ranked,
    contextBlock:
      `=== HASIL PENCARIAN RIWAYAT SESI SAAT INI (Query: "${q}" | Total ${turns.length} Chat di Room Ini) ===\n\n` +
      blocks.join('\n\n---\n\n')
  };
}

export default {
  classifyTurnLabel,
  buildTurnTimeline,
  buildSessionContextMetadata,
  searchCurrentSessionHistory
};
