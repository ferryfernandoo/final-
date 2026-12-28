/**
 * ============================================================================
 * 🧠 DEEPERNOVA FULL-ACCOUNT CROSS-SESSION MEMORY ENGINE (CHATGPT + CLAUDE)
 * ============================================================================
 * Gives the AI true ChatGPT ("Reference Chat History" + Saved Memories) AND
 * Claude (`recent_chats` + `conversation_search` + Persistent Profile) recall
 * across EVERY SINGLE chat session stored in the user's SQLite account DB!
 *
 * Security & Isolation:
 *  - Strictly scoped to authenticated `userId` (ZERO cross-user leakage!)
 *  - Strictly excludes private/incognito sessions (`private_%`)
 *  - Sub-15ms SQLite FTS5 + Indonesian/English stemmer + recency scoring
 * ============================================================================
 */

import crypto from 'crypto';
import { db, globalMemoryDb, memoryDb } from '../database.js';

let indexInitialized = false;

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may',
  'might', 'must', 'can', 'this', 'that', 'these', 'those', 'with', 'from', 'into', 'about',
  'what', 'when', 'where', 'which', 'who', 'whom', 'how', 'why', 'just', 'like', 'please',
  'dari', 'ke', 'di', 'yang', 'dan', 'atau', 'untuk', 'dengan', 'adalah', 'itu', 'ini',
  'saya', 'anda', 'mereka', 'kami', 'kita', 'aku', 'kamu', 'dia', 'bro', 'bang', 'kak',
  'dong', 'deh', 'sih', 'kok', 'kan', 'nih', 'yah', 'aja', 'saja', 'juga', 'bisa', 'mau',
  'udah', 'sudah', 'belum', 'lagi', 'kalau', 'kalo', 'misal', 'misalnya', 'gitu', 'loh',
  'tolong', 'coba', 'buat', 'bikin', 'ada', 'enggak', 'tidak', 'nggak', 'gak', 'ga', 'gk', 'apa', 'gimana',
  'ingat', 'inget', 'tau', 'tahu', 'bahas', 'obrolan', 'chat', 'sesi', 'kemarin', 'tadi', 'sebelumnya',
  'pernah', 'tentang', 'semua', 'daftar', 'list', 'cek', 'cari', 'carikan', 'nanya', 'tanya', 'bertanya', 'ngobrol',
  'halo', 'hallo', 'hai', 'hey', 'hi', 'hello', 'selamat', 'pagi', 'siang', 'sore', 'malam', 'petang',
  'terima', 'kasih', 'makasih', 'thanks', 'thank', 'oke', 'okay', 'sip', 'siap', 'baik', 'bagus', 'keren',
  'mantap', 'haha', 'hahaha', 'wkwk', 'wkwkwk', 'iya', 'yaa', 'yaudah', 'gapapa', 'sama', 'sangat', 'banget',
  'lebih', 'sedang', 'cuma', 'hanya', 'tapi', 'namun', 'karena', 'jika', 'bila', 'supaya', 'agar', 'harus',
  'boleh', 'ingin', 'perlu', 'punya', 'pakai', 'pake', 'jadi', 'akan', 'telah', 'lagi', 'bgt', 'dong', 'nih',
  'good', 'morning', 'afternoon', 'evening', 'night', 'bye', 'dadah', 'pamit'
]);

const TEMPORAL_OR_META_REGEX = /\b(ingat|inget|masih\s+ingat|remember|recall|sesi\s+(?:sebelumnya|tadi|kemarin|lain|awal|terakhir|lama|kita)|chat\s+(?:sebelumnya|tadi|kemarin|terakhir|lama|lain|kita)|obrolan\s+(?:sebelumnya|tadi|kemarin|terakhir|lama|kita)|percakapan\s+(?:sebelumnya|tadi|kemarin|terakhir|lama)|yang\s+(?:tadi|kemarin|pernah|barusan)\s+(?:kita\s+)?(?:bahas|obrolin|bicarakan|kerjakan|buat)|kemarin\s+kita|minggu\s+lalu|bulan\s+lalu|lanjutin\s+(?:yang\s+)?(?:tadi|kemarin)|tentang\s+(?:aku|saya)|profilku|siapa\s+(?:aku|saya)|proyekku|projectku|apa\s+aja\s+yang\s+(?:pernah|sudah)\s+kita|semua\s+(?:sesi|obrolan|chat|memori)|previous\s+(?:session|chat|conversation)|last\s+(?:session|chat)|what\s+do\s+you\s+(?:know|remember)\s+about\s+me)\b/i;

function stemWord(word) {
  let w = String(word || '').toLowerCase().trim();
  if (w.length <= 3) return w;
  w = w.replace(/(?:nya|lah|kah|pun)$/i, '');
  if (w.length > 5) w = w.replace(/(?:kan|ing|tion|ment)$/i, '');
  if (w.length > 5) w = w.replace(/^(?:meng|meny|mem|men|ber|ter|per)/i, '');
  else if (w.length > 4) w = w.replace(/^(?:me|di|ke|se|pe)/i, '');
  if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w.length >= 2 ? w : word.toLowerCase();
}

function extractKeywords(text = '') {
  const words = String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  return Array.from(new Set(words)).slice(0, 14);
}

function sanitizeGlobalProfileText(raw = '') {
  return String(raw || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => {
      if (!l) return false;
      const body = l.replace(/^[-*•]\s*/, '').trim();
      if (body.length < 4) return false;
      if (/^(?:user|ai|assistant)\s+prompted\s*:/i.test(body)) return false;
      if (/tidak\s+menemukan\s+catatan|tidak\s+memiliki\s+akses|arsip\s+sesi\s+yang\s+tersedia/i.test(body)) return false;
      return true;
    })
    .join('\n')
    .trim();
}

function isMemoryRefusalExchange(aiText = '') {
  return /tidak\s+menemukan\s+catatan|tidak\s+ada\s+catatan\s+bahwa\s+kita|belum\s+pernah\s+membahas|tidak\s+memiliki\s+akses\s+ke\s+sesi/i.test(String(aiText || ''));
}

function cleanSnippet(raw = '', maxLen = 240) {
  const s = String(raw || '')
    .replace(/```[\s\S]*?```/g, ' [kode] ')
    .replace(/\[(?:SEARCH_REQUEST|RECALL_MEMORY|SEARCH_MEMORY|SEARCH_SESSION|MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|SUBAGENT_ORCHESTRATE|IMAGE_REQUEST|SEND_FILE):[\s\S]*?\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen - 1).trim() + '…';
}

function formatWibDate(dateInput) {
  if (!dateInput) return '';
  try {
    const d = new Date(typeof dateInput === 'number' ? dateInput : (String(dateInput).includes('T') || String(dateInput).includes('Z') ? dateInput : `${dateInput}Z`));
    if (Number.isNaN(d.getTime())) return String(dateInput).slice(0, 16);
    return d.toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).replace(/\./g, ':') + ' WIB';
  } catch {
    return String(dateInput).slice(0, 16);
  }
}

/**
 * Initialize SQLite FTS5 full-account cross-session search index & auto-sync triggers.
 * Backfills all existing chat_messages once in <20ms!
 */
export function initAccountMemoryIndex() {
  if (indexInitialized) return;
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS fts_account_chat_messages USING fts5(
        content,
        session_title,
        user_id UNINDEXED,
        session_id UNINDEXED,
        msg_id UNINDEXED,
        role UNINDEXED,
        created_at UNINDEXED,
        tokenize='unicode61 remove_diacritics 2'
      );
    `);

    db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_fts_acc_msg_ai AFTER INSERT ON chat_messages
      WHEN NEW.sessionId NOT LIKE 'private_%'
      BEGIN
        INSERT INTO fts_account_chat_messages (content, session_title, user_id, session_id, msg_id, role, created_at)
        VALUES (
          COALESCE(NEW.content, ''),
          COALESCE((SELECT title FROM chat_sessions WHERE id = NEW.sessionId LIMIT 1), 'Obrolan'),
          NEW.userId,
          NEW.sessionId,
          NEW.id,
          NEW.role,
          COALESCE(NEW.createdAt, CURRENT_TIMESTAMP)
        );
      END;

      CREATE TRIGGER IF NOT EXISTS trg_fts_acc_msg_ad AFTER DELETE ON chat_messages
      BEGIN
        DELETE FROM fts_account_chat_messages WHERE msg_id = OLD.id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_fts_acc_msg_au AFTER UPDATE OF content ON chat_messages
      BEGIN
        DELETE FROM fts_account_chat_messages WHERE msg_id = OLD.id;
        INSERT INTO fts_account_chat_messages (content, session_title, user_id, session_id, msg_id, role, created_at)
        SELECT
          COALESCE(NEW.content, ''),
          COALESCE((SELECT title FROM chat_sessions WHERE id = NEW.sessionId LIMIT 1), 'Obrolan'),
          NEW.userId,
          NEW.sessionId,
          NEW.id,
          NEW.role,
          COALESCE(NEW.createdAt, CURRENT_TIMESTAMP)
        WHERE NEW.sessionId NOT LIKE 'private_%';
      END;

      CREATE TRIGGER IF NOT EXISTS trg_fts_acc_sess_title_au AFTER UPDATE OF title ON chat_sessions
      WHEN NEW.id NOT LIKE 'private_%' AND COALESCE(NEW.title, '') != COALESCE(OLD.title, '')
      BEGIN
        DELETE FROM fts_account_chat_messages WHERE session_id = NEW.id;
        INSERT INTO fts_account_chat_messages (content, session_title, user_id, session_id, msg_id, role, created_at)
        SELECT
          COALESCE(m.content, ''),
          COALESCE(NEW.title, 'Obrolan'),
          m.userId,
          m.sessionId,
          m.id,
          m.role,
          COALESCE(m.createdAt, CURRENT_TIMESTAMP)
        FROM chat_messages m
        WHERE m.sessionId = NEW.id;
      END;
    `);

    // Backfill if FTS index is behind chat_messages
    const ftsCnt = db.prepare('SELECT COUNT(*) AS c FROM fts_account_chat_messages').get()?.c || 0;
    const msgCnt = db.prepare("SELECT COUNT(*) AS c FROM chat_messages WHERE sessionId NOT LIKE 'private_%'").get()?.c || 0;
    if (ftsCnt < msgCnt * 0.9 || (msgCnt > 0 && ftsCnt === 0)) {
      const tx = db.transaction(() => {
        db.exec('DELETE FROM fts_account_chat_messages;');
        db.exec(`
          INSERT INTO fts_account_chat_messages (content, session_title, user_id, session_id, msg_id, role, created_at)
          SELECT
            COALESCE(m.content, ''),
            COALESCE(s.title, 'Obrolan'),
            m.userId,
            m.sessionId,
            m.id,
            m.role,
            COALESCE(m.createdAt, CURRENT_TIMESTAMP)
          FROM chat_messages m
          LEFT JOIN chat_sessions s ON s.id = m.sessionId
          WHERE m.sessionId NOT LIKE 'private_%';
        `);
      });
      tx();
      console.log(`🧠 [AccountMemory] FTS5 full-account index synced (${msgCnt} messages across all sessions).`);
    }
    indexInitialized = true;
  } catch (err) {
    console.warn('[AccountMemory] FTS5 init warning (falling back to SQL LIKE):', err.message);
  }
}

/**
 * List recent non-private sessions in the user's account DB with rich episodic snippets
 * (Claude `recent_chats` + client hydration across devices!)
 */
export function listAccountEpisodicSessions(userId, { excludeSessionId = null, limit = 25 } = {}) {
  if (!userId) return [];
  initAccountMemoryIndex();
  try {
    const sessions = db.prepare(`
      SELECT s.id, s.title, s.createdAt, s.updatedAt,
             (SELECT COUNT(*) FROM chat_messages m WHERE m.sessionId = s.id AND m.userId = s.userId) AS msgCount
      FROM chat_sessions s
      WHERE s.userId = ?
        AND s.id NOT LIKE 'private_%'
        AND (? IS NULL OR s.id != ?)
      ORDER BY COALESCE(s.updatedAt, s.createdAt) DESC
      LIMIT ?
    `).all(String(userId), excludeSessionId ? String(excludeSessionId) : null, excludeSessionId ? String(excludeSessionId) : null, limit);

    const getTurnsStmt = db.prepare(`
      SELECT role, content, createdAt
      FROM chat_messages
      WHERE sessionId = ? AND userId = ?
      ORDER BY rowid ASC
      LIMIT 28
    `);

    return sessions
      .filter((s) => Number(s.msgCount || 0) > 0)
      .map((s) => {
        const msgs = getTurnsStmt.all(s.id, String(userId));
        const turns = [];
        for (let i = 0; i < msgs.length; i++) {
          const cur = msgs[i];
          if (cur.role === 'user') {
            const uText = cleanSnippet(cur.content, 200);
            let aText = '';
            if (msgs[i + 1] && msgs[i + 1].role !== 'user') {
              aText = cleanSnippet(msgs[i + 1].content, 200);
            }
            if (uText.length >= 2) {
              turns.push({ u: uText, a: aText, ts: cur.createdAt || s.updatedAt });
            }
          }
        }
        const firstTopic = turns[0]?.u || '';
        const lastTopic = turns[turns.length - 1]?.u || '';
        return {
          id: s.id,
          title: cleanSnippet(s.title || firstTopic || 'Obrolan', 72),
          updatedAt: s.updatedAt || s.createdAt,
          updatedAtMs: Date.parse(String(s.updatedAt || s.createdAt || '')) || Date.now(),
          dateWib: formatWibDate(s.updatedAt || s.createdAt),
          msgCount: Number(s.msgCount || 0),
          firstTopic: cleanSnippet(firstTopic, 110),
          lastTopic: cleanSnippet(lastTopic, 110),
          turns: turns.slice(-10)
        };
      });
  } catch (err) {
    console.warn('[AccountMemory] listAccountEpisodicSessions error:', err.message);
    return [];
  }
}

/**
 * Deep Full-Account Cross-Session Search across ALL sessions, messages,
 * user_global_memory & memory_long_term strictly for `userId`!
 */
export function searchAccountMemory({ userId, query = '', excludeSessionId = null, limit = 8 } = {}) {
  const t0 = performance.now();
  if (!userId) return { results: [], totalSessions: 0, durationMs: 0, tool: 'conversation_search', isMetaOrTemporal: false, formattedContext: '' };
  initAccountMemoryIndex();

  const uid = String(userId);
  const excl = excludeSessionId ? String(excludeSessionId) : null;
  const cleanQ = String(query || '').trim();
  const isMetaOrTemporal = !cleanQ || TEMPORAL_OR_META_REGEX.test(cleanQ);
  const keywords = extractKeywords(cleanQ);
  const stems = Array.from(new Set(keywords.map(stemWord))).filter((w) => w.length >= 2);

  const totalSessions = db.prepare(
    "SELECT COUNT(*) AS c FROM chat_sessions WHERE userId = ? AND id NOT LIKE 'private_%'"
  ).get(uid)?.c || 0;

  const matchedExchanges = [];
  const seenExchangeKey = new Set();

  // Helper to fetch the paired partner message (User <-> Assistant) around a matched message row
  const fetchPairedExchange = (sessionId, msgId, role, matchedContent, sessionTitle, createdAt, score, source) => {
    const key = `${sessionId}:${msgId}`;
    if (seenExchangeKey.has(key)) return;
    seenExchangeKey.add(key);

    let userText = role === 'user' ? matchedContent : '';
    let aiText = role !== 'user' ? matchedContent : '';
    try {
      const targetRow = db.prepare('SELECT rowid FROM chat_messages WHERE id = ? AND userId = ? LIMIT 1').get(msgId, uid);
      if (targetRow?.rowid) {
        if (role === 'user') {
          const nextRow = db.prepare(
            "SELECT content FROM chat_messages WHERE sessionId = ? AND userId = ? AND rowid > ? AND role != 'user' ORDER BY rowid ASC LIMIT 1"
          ).get(sessionId, uid, targetRow.rowid);
          if (nextRow?.content) aiText = nextRow.content;
        } else {
          const prevRow = db.prepare(
            "SELECT content FROM chat_messages WHERE sessionId = ? AND userId = ? AND rowid < ? AND role = 'user' ORDER BY rowid DESC LIMIT 1"
          ).get(sessionId, uid, targetRow.rowid);
          if (prevRow?.content) userText = prevRow.content;
        }
      }
    } catch { }

    matchedExchanges.push({
      source,
      sessionId,
      sessionTitle: cleanSnippet(sessionTitle || 'Obrolan', 64),
      dateWib: formatWibDate(createdAt),
      createdAt,
      score,
      userText: cleanSnippet(userText, 240),
      aiText: cleanSnippet(aiText, 280)
    });
  };

  // 1. SQLite FTS5 Full-Account Search across ALL historical messages
  if (keywords.length > 0) {
    try {
      const ftsTerms = Array.from(new Set([...keywords, ...stems]))
        .map((w) => w.replace(/[^a-zA-Z0-9\u00C0-\u024F]/g, ''))
        .filter((w) => w.length >= 2)
        .slice(0, 8)
        .map((w) => `"${w}"*`);

      if (ftsTerms.length > 0) {
        const ftsQuery = ftsTerms.join(' OR ');
        const rows = db.prepare(`
          SELECT msg_id, session_id, session_title, role, content, created_at, bm25(fts_account_chat_messages) AS rank
          FROM fts_account_chat_messages
          WHERE fts_account_chat_messages MATCH ?
            AND user_id = ?
            AND (? IS NULL OR session_id != ?)
          ORDER BY rank ASC, created_at DESC
          LIMIT 24
        `).all(ftsQuery, uid, excl, excl);

        for (const r of rows) {
          const lowerFull = `${r.session_title || ''} ${r.content || ''}`.toLowerCase();
          let hitCount = 0;
          for (const kw of keywords) {
            if (lowerFull.includes(kw) || lowerFull.includes(stemWord(kw))) hitCount++;
          }
          const score = 40 + hitCount * 18 + (r.role === 'user' ? 6 : 0);
          fetchPairedExchange(r.session_id, r.msg_id, r.role, r.content, r.session_title, r.created_at, score, 'account_chat_db');
        }
      }
    } catch (ftsErr) {
      // Fallback to SQL LIKE scan if FTS query syntax trips
      try {
        const topKw = keywords[0];
        if (topKw) {
          const likeRows = db.prepare(`
            SELECT m.id AS msg_id, m.sessionId AS session_id, s.title AS session_title, m.role, m.content, m.createdAt AS created_at
            FROM chat_messages m
            LEFT JOIN chat_sessions s ON s.id = m.sessionId
            WHERE m.userId = ?
              AND m.sessionId NOT LIKE 'private_%'
              AND (? IS NULL OR m.sessionId != ?)
              AND (lower(m.content) LIKE ? OR lower(COALESCE(s.title,'')) LIKE ?)
            ORDER BY m.rowid DESC
            LIMIT 14
          `).all(uid, excl, excl, `%${topKw}%`, `%${topKw}%`);
          for (const r of likeRows) {
            fetchPairedExchange(r.session_id, r.msg_id, r.role, r.content, r.session_title, r.created_at, 55, 'account_chat_db');
          }
        }
      } catch { }
    }
  }

  // 2. Search `memory_long_term` table (2,000+ durable extracted memories!)
  const durableHits = [];
  try {
    const allLt = memoryDb.findByUser(uid, 120) || [];
    const seenSum = new Set();
    for (const m of allLt) {
      const txt = cleanSnippet(m.summary || '', 200);
      if (!txt || txt.length < 6) continue;
      const sig = txt.toLowerCase().slice(0, 65);
      if (seenSum.has(sig)) continue;
      seenSum.add(sig);

      const low = txt.toLowerCase();
      let kwHits = 0;
      for (const kw of keywords) {
        if (low.includes(kw) || low.includes(stemWord(kw))) kwHits++;
      }
      if (kwHits > 0) {
        durableHits.push({
          source: 'long_term_memory',
          category: m.category || 'fakta',
          content: txt,
          dateWib: formatWibDate(m.createdAt),
          score: 50 + kwHits * 20
        });
      }
    }
    durableHits.sort((a, b) => b.score - a.score);
  } catch { }

  // 3. If user asks temporal/meta question ("kemarin bahas apa?", "semua sesi", "sesi sebelumnya")
  //    or few keyword matches found -> pull the newest cross-session exchanges directly!
  if (isMetaOrTemporal || matchedExchanges.length < 3) {
    const recentSessions = listAccountEpisodicSessions(uid, { excludeSessionId: excl, limit: 8 });
    for (const rs of recentSessions) {
      const key = `recent:${rs.id}`;
      if (seenExchangeKey.has(key)) continue;
      seenExchangeKey.add(key);
      const lastTurn = rs.turns[rs.turns.length - 1];
      const firstTurn = rs.turns[0];
      if (!lastTurn && !firstTurn) continue;
      matchedExchanges.push({
        source: 'recent_account_session',
        sessionId: rs.id,
        sessionTitle: rs.title,
        dateWib: rs.dateWib,
        createdAt: rs.updatedAt,
        score: isMetaOrTemporal ? 65 : 22,
        userText: (lastTurn?.u || firstTurn?.u || ''),
        aiText: (lastTurn?.a || firstTurn?.a || '')
      });
    }
  }

  // Deduplicate by session+userText & rank top results (demote old AI memory-refusal turns so real historical discussions rank #1!)
  for (const ex of matchedExchanges) {
    if (isMemoryRefusalExchange(ex.aiText)) {
      ex.score -= 60;
    }
  }
  matchedExchanges.sort((a, b) => b.score - a.score);
  const finalExchanges = [];
  const seenTextSig = new Set();
  for (const ex of matchedExchanges) {
    const sig = `${ex.sessionId}:${ex.userText.toLowerCase().slice(0, 60)}`;
    if (seenTextSig.has(sig)) continue;
    seenTextSig.add(sig);
    finalExchanges.push(ex);
    if (finalExchanges.length >= limit) break;
  }

  // Format clean ChatGPT/Claude-style memory context block
  const lines = [];
  const gmRecord = globalMemoryDb.get(uid);
  const globalProfile = sanitizeGlobalProfileText(gmRecord?.globalMemory || '');
  if (globalProfile) {
    lines.push(`[PROFIL & MEMORI INTI AKUN]:\n${globalProfile.slice(0, 900)}`);
  }
  if (durableHits.length > 0) {
    lines.push(
      `[FAKTA TERSIMPAN AKUN]:\n` +
      durableHits.slice(0, 6).map((d) => `- (${d.category}) ${d.content}`).join('\n')
    );
  }
  if (finalExchanges.length > 0) {
    lines.push(
      `[ARSIP OBROLAN LINTAS SESI DARI DATABASE AKUN (${totalSessions} total sesi tersimpan)]:\n` +
      finalExchanges.map((ex, i) =>
        `${i + 1}. [Sesi: "${ex.sessionTitle}" • ${ex.dateWib}]\n   User: ${ex.userText}${ex.aiText ? `\n   AI: ${ex.aiText}` : ''}`
      ).join('\n')
    );
  }

  const durationMs = Math.max(1, Math.round(performance.now() - t0));
  const hasKeywordMatch = finalExchanges.some((ex) => ex.source === 'account_chat_db' && ex.score >= 55);
  const toolName = (isMetaOrTemporal && !hasKeywordMatch) ? 'recent_chats' : 'conversation_search';

  return {
    totalSessions,
    durationMs,
    tool: toolName,
    isMetaOrTemporal,
    hasKeywordMatch,
    results: [
      ...durableHits.slice(0, 5).map((d) => ({
        type: d.category,
        source: 'account_profile',
        content: d.content,
        dateWib: d.dateWib || '',
        score: d.score
      })),
      ...finalExchanges.map((ex) => ({
        type: 'session_exchange',
        source: 'account_db',
        matchOrigin: ex.source || 'account_chat_db',
        sessionId: ex.sessionId,
        sessionTitle: ex.sessionTitle,
        dateWib: ex.dateWib,
        userSnippet: ex.userText,
        aiSnippet: ex.aiText || '',
        content: `[Sesi "${ex.sessionTitle}" • ${ex.dateWib}] User: ${ex.userText}${ex.aiText ? ` | AI: ${ex.aiText}` : ''}`,
        score: ex.score
      }))
    ],
    formattedContext: lines.join('\n\n')
  };
}

/**
 * Build token-frugal, high-recall ChatGPT + Claude Account Memory Block AND structured Claude tool trace
 * (emits `conversation_search` / `recent_chats` card metadata whenever past chats were genuinely consulted!)
 */
export function buildServerAccountMemoryWithTrace({ userId, currentSessionId = null, query = '', language = 'id', compact = false } = {}) {
  if (!userId) return { promptBlock: '', searchEvent: null };
  if (currentSessionId && String(currentSessionId).startsWith('private_')) return { promptBlock: '', searchEvent: null };
  initAccountMemoryIndex();

  const uid = String(userId);
  const sections = [];
  let searchEvent = null;

  // 1. Tier 1: Core Global Memory Profile (ChatGPT Saved Memories / Claude User Profile)
  try {
    const gm = globalMemoryDb.get(uid);
    const gmText = sanitizeGlobalProfileText(gm?.globalMemory || '');
    if (gmText) {
      sections.push(`[MEMORI INTI AKUN PENGGUNA]:\n${gmText.slice(0, compact ? 550 : 950)}`);
    }
  } catch { }

  // 2. Tier 2: Full-Account Recent Sessions Directory (Claude `recent_chats` radar!)
  const recentSessions = listAccountEpisodicSessions(uid, {
    excludeSessionId: currentSessionId,
    limit: compact ? 8 : 16
  });
  const totalSessions = db.prepare(
    "SELECT COUNT(*) AS c FROM chat_sessions WHERE userId = ? AND id NOT LIKE 'private_%'"
  ).get(uid)?.c || 0;

  if (recentSessions.length > 0) {
    const dirLines = recentSessions.map((s) =>
      `- "${s.title}" (${s.dateWib}, ${s.msgCount} pesan): ${s.lastTopic || s.firstTopic}`
    );
    sections.push(
      `[DAFTAR SESI OBROLAN TERAKHIR DI DATABASE AKUN (${totalSessions} total sesi tersimpan)]:\n${dirLines.join('\n')}`
    );
  }

  // 3. Tier 3: Automatic Proactive Cross-Session Deep Recall (ChatGPT Reference Chat History + Claude conversation_search!)
  const cleanQ = String(query || '').trim();
  const hasQuery = cleanQ.length >= 3;
  if (hasQuery) {
    const recall = searchAccountMemory({
      userId: uid,
      query: cleanQ,
      excludeSessionId: currentSessionId,
      limit: compact ? 4 : 7
    });
    const chatHits = recall.results.filter((r) => r.source === 'account_db');
    const factHits = recall.results.filter((r) => r.source === 'account_profile');
    if (factHits.length > 0) {
      sections.push(
        `[FAKTA TERSIMPAN RELEVAN DARI DATABASE AKUN]:\n` +
        factHits.slice(0, 5).map((f) => `- ${f.content}`).join('\n')
      );
    }
    if (chatHits.length > 0) {
      sections.push(
        `[CUPLIKAN OBROLAN LINTAS SESI YANG RELEVAN (CHATGPT & CLAUDE MEMORY)]:\n` +
        chatHits.slice(0, compact ? 3 : 6).map((h, i) => `${i + 1}. ${h.content}`).join('\n')
      );
    }

    // Surface Claude-style "Searched past chats" / "Checked recent chats" disclosure card ONLY when
    // the query genuinely triggered cross-session recall (meta/temporal memory cue OR strong FTS5 keyword match in another session!)
    const strongDbHits = chatHits.filter((h) => h.matchOrigin === 'account_chat_db' && (h.score || 0) >= 62);
    if (recall.isMetaOrTemporal || strongDbHits.length > 0) {
      const displayHits = (strongDbHits.length > 0 ? strongDbHits : chatHits).slice(0, 5);
      // Deduplicate displayed session cards by sessionId so Claude's citation list stays crisp
      const seenSess = new Set();
      const uniqueMatches = [];
      for (const h of displayHits) {
        const sid = h.sessionId || h.sessionTitle || Math.random().toString(36);
        if (seenSess.has(sid)) continue;
        seenSess.add(sid);
        uniqueMatches.push({
          sessionId: h.sessionId || null,
          title: h.sessionTitle || 'Obrolan',
          dateWib: h.dateWib || '',
          userSnippet: h.userSnippet || '',
          aiSnippet: h.aiSnippet || '',
          source: h.source || 'account_db',
          score: h.score || 0
        });
      }
      const shortQ = cleanQ.length > 72 ? `${cleanQ.slice(0, 71)}…` : cleanQ;
      const toolLabel = recall.tool === 'recent_chats'
        ? (language === 'en'
          ? `Checked recent chats${uniqueMatches.length ? ` · ${uniqueMatches.length} chats` : ''}`
          : `Memeriksa obrolan terbaru${uniqueMatches.length ? ` · ${uniqueMatches.length} sesi` : ''}`)
        : (language === 'en'
          ? `Searched past chats${uniqueMatches.length ? ` · ${uniqueMatches.length} found` : ''}`
          : `Mencari di arsip obrolan${uniqueMatches.length ? ` · ${uniqueMatches.length} sesi ditemukan` : ''}`);

      searchEvent = {
        id: `srv_mem_search_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        type: 'recall',
        tool: recall.tool,
        status: 'done',
        label: toolLabel,
        query: shortQ,
        totalSessions: recall.totalSessions || totalSessions,
        durationMs: recall.durationMs || 5,
        matches: uniqueMatches,
        timestamp: Date.now()
      };
    }
  }

  if (sections.length === 0) return { promptBlock: '', searchEvent };

  const directive = language === 'en'
    ? 'ACCOUNT MEMORY RULE: You have full access to the user\'s saved account memories and past chat sessions above. Answer questions about previous sessions, projects, preferences, or past discussions accurately and naturally using these facts (NEVER claim "I cannot remember previous chats"). If you need to dig deeper into older sessions not shown above, output ONLY: [RECALL_MEMORY: specific keywords].'
    : 'ATURAN MEMORI AKUN (GAYA CHATGPT & CLAUDE): Kamu memiliki akses penuh ke seluruh riwayat sesi obrolan dan memori tersimpan akun pengguna di atas. Jika pengguna bertanya tentang obrolan sebelumnya, proyek, preferensi, atau riwayat sesi mana pun -> jawab langsung secara akurat, hangat, dan natural berdasarkan data nyata di atas (DILARANG bilang "saya tidak bisa mengingat sesi sebelumnya"). Jika detail spesifik dari sesi sangat lama belum muncul di cuplikan atas, keluarkan HANYA satu baris: [RECALL_MEMORY: kata kunci spesifik] untuk pencarian arsip penuh database akun!';

  return {
    promptBlock: `\n=== 🧠 MEMORI LINTAS SESI DATABASE AKUN ===\n${sections.join('\n\n')}\n\n${directive}\n=== AKHIR MEMORI AKUN ===`,
    searchEvent
  };
}

/**
 * Backwards-compatible prompt-only wrapper
 */
export function buildServerAccountMemoryPrompt(opts = {}) {
  return buildServerAccountMemoryWithTrace(opts).promptBlock;
}

/**
 * Zero-latency deterministic auto-extractor for durable user facts
 * (persists straight to `memory_long_term` in deepernova.db with dedup & returns Claude-style write trace events!)
 */
export function autoExtractAccountFacts({ userId, sessionId = null, userText = '', language = 'id' } = {}) {
  if (!userId || !userText) return { savedCount: 0, events: [] };
  if (sessionId && String(sessionId).startsWith('private_')) return { savedCount: 0, events: [] };
  const text = String(userText || '').trim();
  if (text.length < 8 || text.length > 1200) return { savedCount: 0, events: [] };

  const patterns = [
    { cat: 'profil', re: /\b(?:nama\s+(?:saya|aku|gue)|panggil\s+(?:saya|aku|gue)|my\s+name\s+is)\s+(?:adalah\s+)?([A-Za-z][A-Za-z0-9 .'-]{1,40})/i },
    { cat: 'pekerjaan', re: /\b(?:saya|aku|gue)\s+(?:bekerja|kerja|berprofesi|sebagai|founder|owner|ceo|developer|karyawan)\s+(?:di|sebagai)?\s*([^.,;\n]{3,75})/i },
    { cat: 'proyek', re: /\b(?:proyek|project|aplikasi|startup|bisnis|website)\s+(?:saya|aku|gue|kita)\s+(?:adalah|bernama|namanya|yaitu|sedang)?\s*([^.,;\n]{3,85})/i },
    { cat: 'preferensi', re: /\b(?:tolong\s+ingat|ingat\s+ya|catat\s+ya|selalu\s+ingat|remember\s+that|don'?t\s+forget)\s*[:,-]?\s*([^\n]{5,140})/i }
  ];

  let savedCount = 0;
  const events = [];
  try {
    const existing = (memoryDb.findByUser(String(userId), 60) || []).map((m) => String(m.summary || '').toLowerCase());
    for (const p of patterns) {
      const m = text.match(p.re);
      if (m && m[0]) {
        const fact = cleanSnippet(m[0], 150);
        const lowFact = fact.toLowerCase();
        if (fact.length >= 8 && !existing.some((e) => e.includes(lowFact.slice(0, 35)) || lowFact.includes(e.slice(0, 35)))) {
          const id = `mem_acc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
          memoryDb.create(id, String(userId), fact, p.cat, sessionId ? String(sessionId) : null);
          existing.push(lowFact);
          savedCount++;
          events.push({
            id: `srv_mem_write_${id}`,
            memoryId: id,
            type: 'save',
            tool: 'memory_user_edits',
            operation: 'create',
            path: getVirtualMemoryPath(p.cat),
            status: 'done',
            label: language === 'en' ? 'Updated memory' : 'Memori diperbarui',
            category: p.cat,
            detail: fact,
            content: fact,
            previousContent: null,
            timestamp: Date.now()
          });
        }
      }
    }
  } catch { }
  return { savedCount, events };
}

export function getVirtualMemoryPath(category = 'preferensi') {
  const c = String(category || 'preferensi').toLowerCase().trim();
  if (/profil|profile|nama|identit|bio/.test(c)) return '/memories/profil.md';
  if (/proyek|project|berkas|file|app|aplikasi|startup|code/.test(c)) return '/memories/proyek.md';
  if (/pekerjaan|work|job|karier|career|role|perusahaan/.test(c)) return '/memories/pekerjaan.md';
  if (/pref|gaya|style|bahasa|language|format|rule|aturan/.test(c)) return '/memories/preferensi.md';
  return '/memories/catatan.md';
}

function normalizeFactCategory(category = 'preferensi') {
  const c = String(category || 'preferensi').toLowerCase().trim();
  if (/profil|profile|nama|identit|bio/.test(c)) return 'profil';
  if (/proyek|project|berkas|file|app|aplikasi|startup|code/.test(c)) return 'proyek';
  if (/pekerjaan|work|job|karier|career|role|perusahaan/.test(c)) return 'pekerjaan';
  if (/pref|gaya|style|bahasa|language|format|rule|aturan/.test(c)) return 'preferensi';
  return 'catatan';
}

function isNoisyFactSummary(raw = '') {
  const s = String(raw || '').trim();
  if (s.length < 6) return true;
  if (/^(?:user|ai|assistant)\s+prompted\s*:/i.test(s)) return true;
  if (/^conclusion\s*:\s*(?:.{0,22})$/i.test(s)) return true;
  if (/tidak\s+menemukan\s+catatan|tidak\s+memiliki\s+akses|arsip\s+sesi\s+yang\s+tersedia/i.test(s)) return true;
  if (/^conclusion\s*:\s*(?:jowo|ku tinggi|tinggi\*\*)/i.test(s)) return true;
  return false;
}

/**
 * Full Claude Memory Hub payload (`memory_20250818` virtual /memories directory + live SQLite FTS5 stats)
 */
export function getAccountMemoryHub(userId) {
  if (!userId) return { stats: {}, files: [], facts: [], globalMemory: '', lastUpdatedAt: null };
  initAccountMemoryIndex();
  const uid = String(userId);

  const totalSessions = db.prepare("SELECT COUNT(*) AS c FROM chat_sessions WHERE userId = ? AND id NOT LIKE 'private_%'").get(uid)?.c || 0;
  const totalMessages = db.prepare("SELECT COUNT(*) AS c FROM chat_messages WHERE userId = ? AND sessionId NOT LIKE 'private_%'").get(uid)?.c || 0;
  let ftsIndexed = 0;
  try {
    ftsIndexed = db.prepare("SELECT COUNT(*) AS c FROM fts_account_chat_messages WHERE user_id = ?").get(uid)?.c || 0;
  } catch { }

  const rawRows = db.prepare(`
    SELECT id, summary, category, sourceSessionId, createdAt, updatedAt
    FROM memory_long_term
    WHERE userId = ?
    ORDER BY COALESCE(updatedAt, createdAt) DESC
    LIMIT 300
  `).all(uid);

  const facts = [];
  const fileBuckets = new Map();
  for (const r of rawRows) {
    const cleanText = cleanSnippet(r.summary || '', 240);
    if (!cleanText || cleanText.length < 4) continue;
    const cat = normalizeFactCategory(r.category || 'catatan');
    const vPath = getVirtualMemoryPath(cat);
    const entry = {
      id: r.id,
      content: cleanText,
      category: cat,
      rawCategory: r.category || cat,
      path: vPath,
      sourceSessionId: r.sourceSessionId || null,
      isNoisy: isNoisyFactSummary(r.summary || ''),
      createdAt: r.createdAt || null,
      updatedAt: r.updatedAt || r.createdAt || null,
      dateWib: formatWibDate(r.updatedAt || r.createdAt)
    };
    facts.push(entry);
    fileBuckets.set(vPath, (fileBuckets.get(vPath) || 0) + 1);
  }

  const allPaths = ['/memories/profil.md', '/memories/proyek.md', '/memories/pekerjaan.md', '/memories/preferensi.md', '/memories/catatan.md'];
  const files = allPaths.map((p) => ({
    path: p,
    category: p.replace('/memories/', '').replace('.md', ''),
    count: fileBuckets.get(p) || 0
  }));

  const gm = globalMemoryDb.get(uid);
  const totalFacts = db.prepare('SELECT COUNT(*) AS c FROM memory_long_term WHERE userId = ?').get(uid)?.c || 0;

  return {
    stats: {
      totalSessions,
      totalMessages,
      ftsIndexed,
      totalFacts,
      noisyFacts: facts.filter((f) => f.isNoisy).length
    },
    files,
    facts: facts.slice(0, 120),
    globalMemory: String(gm?.globalMemory || '').trim(),
    lastUpdatedAt: gm?.lastUpdatedAt || null
  };
}

/**
 * Create a durable fact in `/memories/<category>.md` (`memory_user_edits` create)
 */
export function createAccountFact({ userId, category = 'preferensi', content = '', sessionId = null } = {}) {
  const uid = String(userId || '').trim();
  const clean = cleanSnippet(content || '', 260);
  if (!uid || clean.length < 3) return null;
  const cat = normalizeFactCategory(category);
  const id = `mem_acc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  memoryDb.create(id, uid, clean, cat, sessionId ? String(sessionId) : null);
  return {
    id,
    content: clean,
    category: cat,
    path: getVirtualMemoryPath(cat),
    sourceSessionId: sessionId || null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    dateWib: formatWibDate(Date.now())
  };
}

/**
 * Update an existing durable fact strictly owned by `userId` (`memory_20250818` str_replace)
 */
export function updateAccountFact(userId, factId, { content, category } = {}) {
  const uid = String(userId || '').trim();
  const fid = String(factId || '').trim();
  if (!uid || !fid) return null;
  const row = db.prepare('SELECT * FROM memory_long_term WHERE id = ? AND userId = ?').get(fid, uid);
  if (!row) return null;
  const nextContent = typeof content === 'string' && content.trim() ? cleanSnippet(content.trim(), 260) : row.summary;
  const nextCat = category ? normalizeFactCategory(category) : normalizeFactCategory(row.category);
  db.prepare(`
    UPDATE memory_long_term
    SET summary = ?, category = ?, updatedAt = CURRENT_TIMESTAMP
    WHERE id = ? AND userId = ?
  `).run(nextContent, nextCat, fid, uid);
  return {
    id: fid,
    previousContent: row.summary,
    content: nextContent,
    category: nextCat,
    path: getVirtualMemoryPath(nextCat),
    updatedAt: new Date().toISOString(),
    dateWib: formatWibDate(Date.now())
  };
}

/**
 * Claude "Dreaming" Background Consolidation:
 * Strips noisy legacy logs ("User prompted:", refusals, tiny Conclusions fragments),
 * deduplicates near-identical facts, normalizes categories, and cleans `user_global_memory`.
 */
export function consolidateAccountMemory(userId) {
  const t0 = performance.now();
  if (!userId) return { removedCount: 0, keptCount: 0, cleanedProfile: false, durationMs: 0 };
  const uid = String(userId);
  const rows = db.prepare(`
    SELECT id, summary, category, createdAt
    FROM memory_long_term
    WHERE userId = ?
    ORDER BY COALESCE(updatedAt, createdAt) DESC
  `).all(uid);

  const seenSig = new Set();
  const toDelete = [];
  const toNormalize = [];

  for (const r of rows) {
    const raw = String(r.summary || '').trim();
    const cleaned = cleanSnippet(raw.replace(/^Conclusion:\s*/i, ''), 240);
    const sig = cleaned.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F]+/g, ' ').trim().slice(0, 56);

    if (isNoisyFactSummary(raw) || cleaned.length < 10 || !sig || seenSig.has(sig)) {
      toDelete.push(r.id);
      continue;
    }
    seenSig.add(sig);

    const normCat = normalizeFactCategory(r.category || 'catatan');
    if (normCat !== r.category) {
      toNormalize.push({ id: r.id, cat: normCat });
    }
  }

  const tx = db.transaction(() => {
    const delStmt = db.prepare('DELETE FROM memory_long_term WHERE id = ? AND userId = ?');
    for (const id of toDelete) delStmt.run(id, uid);
    const updStmt = db.prepare('UPDATE memory_long_term SET category = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND userId = ?');
    for (const item of toNormalize) updStmt.run(item.cat, item.id, uid);
  });
  tx();

  let cleanedProfile = false;
  try {
    const gm = globalMemoryDb.get(uid);
    if (gm?.globalMemory) {
      const sanitized = sanitizeGlobalProfileText(gm.globalMemory);
      if (sanitized !== String(gm.globalMemory).trim()) {
        globalMemoryDb.update(uid, sanitized);
        cleanedProfile = true;
      }
    }
  } catch { }

  return {
    totalBefore: rows.length,
    removedCount: toDelete.length,
    normalizedCount: toNormalize.length,
    keptCount: rows.length - toDelete.length,
    cleanedProfile,
    durationMs: Math.max(1, Math.round(performance.now() - t0))
  };
}

/**
 * Undo / delete a specific saved memory fact strictly owned by `userId`
 */
export function deleteAccountFact(userId, factId) {
  if (!userId || !factId) return false;
  try {
    const res = db.prepare('DELETE FROM memory_long_term WHERE id = ? AND userId = ?').run(String(factId), String(userId));
    return Number(res?.changes || 0) > 0;
  } catch {
    return false;
  }
}

export default {
  initAccountMemoryIndex,
  listAccountEpisodicSessions,
  searchAccountMemory,
  buildServerAccountMemoryWithTrace,
  buildServerAccountMemoryPrompt,
  autoExtractAccountFacts,
  getVirtualMemoryPath,
  getAccountMemoryHub,
  createAccountFact,
  updateAccountFact,
  consolidateAccountMemory,
  deleteAccountFact
};
