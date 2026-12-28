/**
 * DeeperNova Agentic Cross-Session Memory Engine v2
 * Inspired by ChatGPT Cross-Chat Memory, Claude Past-Chats Search & Qwen Agentic Memory:
 *  - Tier 1: Durable Core User Memory Vault (profile, preferences, projects, facts) — ~150 tokens max
 *  - Tier 2: Episodic Cross-Session Index (Session A, B, C...) searched on-demand via BM25 + stemmer + temporal radar
 *  - Dual persistence: Dedicated localStorage vault (immune to legacy chat purgers) + Cloud Backend sync (/api/memory)
 */

import { API_BASE_URL } from '../apiConfig.js';

const VAULT_KEY = 'dpn_agentic_memory_vault_v2';
const EPISODIC_KEY = 'dpn_episodic_sessions_v2';
const MIRROR_KEY = 'dpn_global_memory_mirror_v2';
const MIRROR_TS_KEY = 'dpn_global_memory_updated_v2';

const MAX_MEMORIES = 100;
const MAX_EPISODIC_SESSIONS = 60;
const MAX_TURNS_PER_SESSION = 14;
const MEMORY_TTL = 180 * 24 * 60 * 60 * 1000; // 180 days

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may',
  'might', 'must', 'can', 'this', 'that', 'these', 'those', 'with', 'from', 'into', 'about',
  'what', 'when', 'where', 'which', 'who', 'whom', 'how', 'why', 'just', 'like', 'please',
  'dari', 'ke', 'di', 'yang', 'dan', 'atau', 'untuk', 'dengan', 'adalah', 'itu', 'ini',
  'saya', 'anda', 'mereka', 'kami', 'kita', 'aku', 'kamu', 'dia', 'bro', 'bang', 'kak',
  'dong', 'deh', 'sih', 'kok', 'kan', 'nih', 'yah', 'aja', 'saja', 'juga', 'bisa', 'mau',
  'udah', 'sudah', 'belum', 'lagi', 'kalau', 'kalo', 'misal', 'misalnya', 'gitu', 'loh',
  'tolong', 'coba', 'buat', 'bikin', 'ada', 'enggak', 'tidak', 'nggak', 'gak', 'apa', 'gimana'
]);

const TEMPORAL_META_REGEX = /\b(sesi\s+(?:sebelumnya|tadi|kemarin|awal|pertama|kedua|lain|sebelah|[a-z0-9]+)|chat\s+(?:sebelumnya|tadi|kemarin|terakhir|lama|sebelah)|obrolan\s+(?:sebelumnya|tadi|kemarin|terakhir|kita)|percakapan\s+(?:sebelumnya|tadi|terakhir)|yang\s+(?:tadi|kemarin|barusan|pernah)\s+(?:kita\s+)?(?:bahas|obrolin|bicarakan|kerjakan|buat)|barusan\s+kita|lanjutin\s+(?:yang\s+)?tadi|previous\s+(?:session|chat|conversation)|last\s+(?:session|chat|conversation)|earlier\s+chat|all_memory|^all$|^semua$|semua\s+memori|apa\s+(?:saja\s+)?yang\s+kamu\s+(?:ingat|tahu)\s+tentang\s+(?:aku|saya))\b/i;

const CROSS_SESSION_CUE_REGEX = /\b(ingat|inget|masih\s+ingat|remember|recall|sesi|chat\s+tadi|chat\s+sebelumnya|chat\s+kemarin|chat\s+sebelah|obrolan\s+tadi|obrolan\s+sebelumnya|pernah\s+bahas|lanjutin|melanjutkan|kemarin\s+kita|tadi\s+kita|tentang\s+aku|tentang\s+saya|profilku|projectku|proyekku)\b/i;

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

function compactText(raw, maxLen = 240) {
  if (!raw || typeof raw !== 'string') return '';
  const noCode = raw
    .replace(/```[\s\S]*?```/g, ' [kode] ')
    .replace(/\[(?:SEARCH_REQUEST|RECALL_MEMORY|MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|SUBAGENT_ORCHESTRATE|IMAGE_REQUEST):[\s\S]*?\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (noCode.length <= maxLen) return noCode;
  return noCode.slice(0, maxLen - 1).trim() + '…';
}

function formatRelativeTime(ts, lang = 'id') {
  if (!ts) return '';
  const timeNum = typeof ts === 'number' ? ts : new Date(ts).getTime();
  if (!timeNum || Number.isNaN(timeNum)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - timeNum) / 60000));
  if (lang === 'en') {
    if (diffMin < 2) return 'just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay === 1) return 'yesterday';
    if (diffDay < 7) return `${diffDay}d ago`;
    return new Date(timeNum).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  if (diffMin < 2) return 'baru saja';
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'kemarin';
  if (diffDay < 7) return `${diffDay} hari lalu`;
  return new Date(timeNum).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

class MemoryService {
  constructor() {
    this.memories = this.loadMemories();
    this.episodicSessions = this.loadEpisodicSessions();
    this.liveConversations = [];
    this._cloudHydrated = false;
    this._lastSyncSig = '';
  }

  isPrivateId(convId, convObj = null) {
    return Boolean(convObj?.isPrivate || String(convId || '').startsWith('private_'));
  }

  loadMemories() {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(VAULT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const cutoff = Date.now() - MEMORY_TTL;
          return parsed.filter((m) => m && typeof m.content === 'string' && m.content.trim() && (m.timestamp || Date.now()) >= cutoff);
        }
      }
      // Migrate any existing mirror or legacy guest_global_memory if vault was empty
      const mirror = localStorage.getItem(MIRROR_KEY) || localStorage.getItem('guest_global_memory') || '';
      if (mirror.trim()) {
        const migrated = [];
        mirror.split('\n').map((l) => l.trim().replace(/^[-*•]\s*/, '')).filter((l) => l.length > 3).forEach((line, i) => {
          const kw = this.extractKeywords(line);
          migrated.push({
            id: `mem_mig_${Date.now()}_${i}`,
            type: 'preference',
            content: line,
            conversationId: null,
            timestamp: Date.now() - i * 1000,
            weight: 0.9,
            tags: kw,
            stems: kw.map(stemWord),
            accessCount: 1,
            embedding: this.createEmbedding(line, kw)
          });
        });
        if (migrated.length > 0) {
          localStorage.setItem(VAULT_KEY, JSON.stringify(migrated));
          return migrated;
        }
      }
    } catch (_e) { }
    return [];
  }

  saveMemories() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(VAULT_KEY, JSON.stringify(this.memories.slice(0, MAX_MEMORIES)));
      const readable = this.exportReadableMemoryText();
      localStorage.setItem(MIRROR_KEY, readable);
      localStorage.setItem(MIRROR_TS_KEY, new Date().toISOString());
    } catch (_e) { }
  }

  loadEpisodicSessions() {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(EPISODIC_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      return [];
    }
  }

  saveEpisodicSessions() {
    if (typeof localStorage === 'undefined') return;
    try {
      const capped = this.episodicSessions.slice(0, MAX_EPISODIC_SESSIONS);
      localStorage.setItem(EPISODIC_KEY, JSON.stringify(capped));
    } catch (_e) { }
  }

  /**
   * Hydrate global memories AND full-account episodic sessions from Cloud Account SQLite DB
   * once per session for authenticated users — works seamlessly across phones, laptops & browsers!
   */
  async hydrateFromCloudIfNeeded(isAuthenticated = false, isGuest = true) {
    if (this._cloudHydrated || this._cloudHydrating || !isAuthenticated || isGuest || typeof API_BASE_URL !== 'string') return;
    this._cloudHydrating = true;
    try {
      const [globalRes, sessionsRes] = await Promise.allSettled([
        fetch(`${API_BASE_URL}/api/memory/global`, {
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' }
        }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_BASE_URL}/api/memory/account-sessions?limit=60`, {
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' }
        }).then((r) => (r.ok ? r.json() : null))
      ]);

      let hydratedAny = false;
      if (globalRes.status === 'fulfilled' && globalRes.value) {
        hydratedAny = true;
        const cloudText = String(globalRes.value?.globalMemory || '').trim();
        if (cloudText) {
          this.mergeReadableMemoryLines(cloudText);
        }
      }

      if (sessionsRes.status === 'fulfilled' && Array.isArray(sessionsRes.value?.sessions)) {
        hydratedAny = true;
        const mapById = new Map();
        for (const s of this.episodicSessions) {
          if (s?.id) mapById.set(String(s.id), s);
        }
        for (const srv of sessionsRes.value.sessions) {
          if (!srv?.id || this.isPrivateId(srv.id)) continue;
          const sid = String(srv.id);
          const turns = Array.isArray(srv.turns) ? srv.turns : [];
          const existing = mapById.get(sid);
          if (!existing || turns.length >= (existing.turns?.length || 0)) {
            const title = srv.title || 'Obrolan';
            const cappedTurns = turns.slice(-MAX_TURNS_PER_SESSION);
            const combinedSample = `${title} ${cappedTurns.map((t) => `${t.u || ''} ${t.a || ''}`).join(' ')}`;
            const tags = this.extractKeywords(combinedSample).slice(0, 14);
            mapById.set(sid, {
              id: sid,
              title,
              updatedAt: srv.updatedAtMs || Date.now(),
              tags,
              stems: [...new Set(tags.map(stemWord))],
              turns: cappedTurns
            });
          }
        }
        this.episodicSessions = Array.from(mapById.values())
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
          .slice(0, MAX_EPISODIC_SESSIONS);
        this.saveEpisodicSessions();
      }
      if (hydratedAny) {
        this._cloudHydrated = true;
      }
    } catch (_e) { }
    finally {
      this._cloudHydrating = false;
    }
  }

  /**
   * Full-Account Cross-Session Recall (Local Vault + Full SQLite Account Database!)
   * Searches ALL 70+/hundreds of account sessions in `server/deepernova.db` via FTS5.
   */
  async recallMemoryWithServer(query = '', options = {}) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const localRes = this.recallMemory(query, options);
    const {
      currentConversationId = null,
      isAuthenticated = false,
      isGuest = true,
      language = 'id',
      limit = 8
    } = options;

    const toMatchesList = (items = []) => {
      const seenSess = new Set();
      const out = [];
      for (const r of items) {
        if (!r) continue;
        if (r.sessionId || r.sessionTitle || r.source === 'account_db' || r.source === 'episodic') {
          const sid = String(r.sessionId || r.sessionTitle || r.content || '').slice(0, 64);
          if (seenSess.has(sid)) continue;
          seenSess.add(sid);
          out.push({
            sessionId: r.sessionId || null,
            title: r.sessionTitle || r.title || (language === 'en' ? 'Past conversation' : 'Obrolan lama'),
            dateWib: r.dateWib || r.relativeTime || '',
            userSnippet: r.userSnippet || r.userText || r.content || '',
            aiSnippet: r.aiSnippet || r.aiText || '',
            source: r.source || 'account_db',
            score: r.score || 0
          });
        } else if (r.content) {
          out.push({
            sessionId: null,
            title: language === 'en' ? 'Saved memory' : 'Memori tersimpan',
            dateWib: r.dateWib || '',
            userSnippet: r.content,
            aiSnippet: '',
            source: 'account_profile',
            score: r.score || 0
          });
        }
        if (out.length >= 6) break;
      }
      return out;
    };

    if (!isAuthenticated || isGuest || typeof API_BASE_URL !== 'string') {
      const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
      return {
        ...localRes,
        tool: TEMPORAL_META_REGEX.test(String(query || '')) ? 'recent_chats' : 'conversation_search',
        durationMs: elapsed,
        totalAccountSessions: this.episodicSessions.length,
        matches: toMatchesList(localRes.results || [])
      };
    }

    try {
      const resp = await fetch(`${API_BASE_URL}/api/memory/recall-account`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: String(query || '').trim(),
          excludeSessionId: currentConversationId || null,
          limit
        })
      });
      if (!resp.ok) {
        const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
        return {
          ...localRes,
          tool: TEMPORAL_META_REGEX.test(String(query || '')) ? 'recent_chats' : 'conversation_search',
          durationMs: elapsed,
          totalAccountSessions: this.episodicSessions.length,
          matches: toMatchesList(localRes.results || [])
        };
      }
      const srv = await resp.json();
      const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
      if (!srv?.success || !Array.isArray(srv.results) || srv.results.length === 0) {
        return {
          ...localRes,
          tool: srv?.tool || (TEMPORAL_META_REGEX.test(String(query || '')) ? 'recent_chats' : 'conversation_search'),
          durationMs: srv?.durationMs || elapsed,
          totalAccountSessions: srv?.totalSessions || this.episodicSessions.length,
          matches: toMatchesList(localRes.results || [])
        };
      }

      const merged = [];
      const seen = new Set();
      const pushUnique = (item) => {
        if (!item?.content) return;
        const sig = item.content.toLowerCase().replace(/\s+/g, ' ').slice(0, 72);
        if (seen.has(sig)) return;
        seen.add(sig);
        merged.push(item);
      };
      // Prioritize full-account SQLite DB matches first, then local episodic/core vault
      for (const r of srv.results) pushUnique(r);
      for (const r of (localRes.results || [])) pushUnique(r);

      const finalResults = merged.slice(0, Math.max(limit, 8));
      const formattedParts = [];
      if (srv.formattedContext) formattedParts.push(srv.formattedContext);
      if (localRes.formattedContext && (!srv.formattedContext || localRes.results.length > 0)) {
        formattedParts.push(localRes.formattedContext);
      }

      return {
        ...localRes,
        results: finalResults,
        matches: toMatchesList(finalResults),
        tool: srv.tool || 'conversation_search',
        durationMs: srv.durationMs || elapsed,
        totalAccountSessions: srv.totalSessions || this.episodicSessions.length,
        formattedContext: formattedParts.join('\n\n') || (language === 'id' ? 'Tidak ada memori terkait.' : 'No related memories found.')
      };
    } catch (_e) {
      const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
      return {
        ...localRes,
        tool: TEMPORAL_META_REGEX.test(String(query || '')) ? 'recent_chats' : 'conversation_search',
        durationMs: elapsed,
        totalAccountSessions: this.episodicSessions.length,
        matches: toMatchesList(localRes.results || [])
      };
    }
  }

  exportReadableMemoryText() {
    const core = this.memories
      .filter((m) => m && m.content && m.type !== 'summary' && m.type !== 'file_content')
      .sort((a, b) => (b.weight || 0.7) - (a.weight || 0.7) || (b.timestamp || 0) - (a.timestamp || 0));
    return core.map((m) => `- [${m.type || 'fakta'}] ${m.content.trim()}`).join('\n');
  }

  getLastUpdatedTimestamp() {
    if (typeof localStorage !== 'undefined') {
      const ts = localStorage.getItem(MIRROR_TS_KEY);
      if (ts) return ts;
    }
    if (this.memories.length > 0) {
      const maxTs = Math.max(...this.memories.map((m) => m.timestamp || 0));
      if (maxTs > 0) return new Date(maxTs).toISOString();
    }
    return null;
  }

  mergeReadableMemoryLines(rawText = '') {
    if (!rawText || typeof rawText !== 'string') return;
    const lines = rawText.split('\n').map((l) => l.trim().replace(/^[-*•]\s*/, '')).filter((l) => l.length > 2);
    let changed = false;
    lines.forEach((line) => {
      const tagMatch = line.match(/^\[([a-zA-Z_]+)\]\s*(.+)$/);
      const category = tagMatch ? tagMatch[1].toLowerCase() : 'preference';
      const cleanLine = (tagMatch ? tagMatch[2] : line).trim();
      if (!cleanLine) return;
      const exists = this.memories.some((m) => m.content && m.content.trim().toLowerCase() === cleanLine.toLowerCase());
      if (!exists) {
        const kw = this.extractKeywords(cleanLine);
        this.memories.push({
          id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          type: category,
          content: cleanLine,
          conversationId: null,
          timestamp: Date.now(),
          weight: 0.92,
          tags: kw,
          stems: kw.map(stemWord),
          accessCount: 1,
          embedding: this.createEmbedding(cleanLine, kw)
        });
        changed = true;
      }
    });
    if (changed) {
      this.memories = this.deduplicateMemories();
      this.saveMemories();
    }
  }

  /**
   * Replace structured vault from user's manual edit in GlobalMemorySettings Hub
   */
  importReadableMemoryText(rawText = '') {
    const clean = String(rawText || '').trim();
    const keepSystem = this.memories.filter((m) => m && (m.type === 'file_content' || m.type === 'summary'));
    if (!clean) {
      this.memories = keepSystem;
      this.saveMemories();
      return;
    }
    const rebuilt = [];
    clean.split('\n').map((l) => l.trim().replace(/^[-*•]\s*/, '')).filter((l) => l.length > 2).forEach((line, idx) => {
      const tagMatch = line.match(/^\[([a-zA-Z_]+)\]\s*(.+)$/);
      const category = tagMatch ? tagMatch[1].toLowerCase() : 'preference';
      const content = (tagMatch ? tagMatch[2] : line).trim();
      if (!content) return;
      const kw = this.extractKeywords(content);
      rebuilt.push({
        id: `mem_usr_${Date.now()}_${idx}`,
        type: category,
        content,
        conversationId: null,
        timestamp: Date.now() - idx * 10,
        weight: 0.96,
        tags: kw,
        stems: kw.map(stemWord),
        accessCount: 1,
        embedding: this.createEmbedding(content, kw)
      });
    });
    this.memories = [...rebuilt, ...keepSystem];
    this.saveMemories();
  }

  /**
   * Index all non-private sessions from React conversations state into Tier-2 Episodic Archive
   */
  syncConversationsIndex(conversations = []) {
    if (!Array.isArray(conversations)) return;
    this.liveConversations = conversations;

    const publicConvs = conversations.filter((c) => c && c.id && !this.isPrivateId(c.id, c) && Array.isArray(c.messages) && c.messages.length > 0);
    if (publicConvs.length === 0) return;

    const sig = publicConvs.map((c) => `${c.id}:${(c.messages || []).length}:${c.title || ''}`).join('|');
    if (sig === this._lastSyncSig) return;
    this._lastSyncSig = sig;

    const byId = new Map();
    for (const old of this.episodicSessions) {
      if (old && old.id) byId.set(old.id, old);
    }

    for (const conv of publicConvs) {
      const msgs = (conv.messages || []).filter((m) => m && (m.text || m.content) && !m.isStreaming && !m.isSearching);
      if (msgs.length === 0) continue;

      const turns = [];
      let pendingUser = null;
      for (const m of msgs) {
        const rawTxt = typeof m.text === 'string' ? m.text : (typeof m.content === 'string' ? m.content : '');
        if (!rawTxt.trim()) continue;
        const isUser = m.sender === 'user' || m.role === 'user';
        if (isUser) {
          if (pendingUser) {
            turns.push({ u: compactText(pendingUser.txt, 220), a: '', ts: pendingUser.ts });
          }
          pendingUser = { txt: rawTxt, ts: m.timestamp ? new Date(m.timestamp).getTime() : Date.now() };
        } else if (pendingUser) {
          turns.push({
            u: compactText(pendingUser.txt, 220),
            a: compactText(rawTxt, 280),
            ts: pendingUser.ts
          });
          pendingUser = null;
        }
      }
      if (pendingUser) {
        turns.push({ u: compactText(pendingUser.txt, 220), a: '', ts: pendingUser.ts });
      }
      if (turns.length === 0) continue;

      const recentTurns = turns.slice(-MAX_TURNS_PER_SESSION);
      const firstUserTxt = turns[0]?.u || 'Obrolan AI';
      const title = (conv.title && !/^(new chat|obrolan baru|percakapan baru)$/i.test(String(conv.title).trim()))
        ? String(conv.title).trim().slice(0, 60)
        : firstUserTxt.slice(0, 48);

      const combinedSample = `${title} ${recentTurns.map((t) => `${t.u} ${t.a}`).join(' ')}`;
      const tags = this.extractKeywords(combinedSample).slice(0, 14);
      const lastTs = conv.updatedAt
        ? new Date(conv.updatedAt).getTime()
        : (recentTurns[recentTurns.length - 1]?.ts || Date.now());

      byId.set(conv.id, {
        id: conv.id,
        title,
        updatedAt: Number.isNaN(lastTs) ? Date.now() : lastTs,
        tags,
        stems: [...new Set(tags.map(stemWord))],
        turns: recentTurns
      });
    }

    this.episodicSessions = [...byId.values()]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, MAX_EPISODIC_SESSIONS);

    this.saveEpisodicSessions();
  }

  /**
   * Called immediately when a chat turn finishes:
   * 1) Updates episodic session index immediately so switching to a new session 1s later already knows this turn
   * 2) Zero-token fallback capture if user explicitly said "tolong ingat..." and model forgot [MEMORY_SAVE]
   */
  ingestCompletedTurn(userText = '', botText = '', conversationId = null, sessionTitle = '', language = 'id', modelEmittedMemoryTag = false) {
    if (!userText || this.isPrivateId(conversationId)) return null;

    // 1. Update episodic turn immediately
    const uClean = compactText(userText, 220);
    const aClean = compactText(botText, 280);
    if (conversationId && uClean) {
      let sess = this.episodicSessions.find((s) => s.id === conversationId);
      const now = Date.now();
      if (!sess) {
        const title = (sessionTitle && !/^(new chat|obrolan baru|percakapan baru)$/i.test(sessionTitle.trim()))
          ? sessionTitle.trim().slice(0, 60)
          : uClean.slice(0, 48);
        const tags = this.extractKeywords(`${title} ${uClean} ${aClean}`).slice(0, 14);
        sess = {
          id: conversationId,
          title,
          updatedAt: now,
          tags,
          stems: [...new Set(tags.map(stemWord))],
          turns: [{ u: uClean, a: aClean, ts: now }]
        };
        this.episodicSessions.unshift(sess);
      } else {
        const lastT = sess.turns[sess.turns.length - 1];
        if (lastT && lastT.u === uClean) {
          lastT.a = aClean || lastT.a;
        } else {
          sess.turns.push({ u: uClean, a: aClean, ts: now });
          if (sess.turns.length > MAX_TURNS_PER_SESSION) {
            sess.turns = sess.turns.slice(-MAX_TURNS_PER_SESSION);
          }
        }
        sess.updatedAt = now;
        const mergedTags = this.extractKeywords(`${sess.title} ${sess.turns.map((t) => `${t.u} ${t.a}`).join(' ')}`).slice(0, 14);
        sess.tags = mergedTags;
        sess.stems = [...new Set(mergedTags.map(stemWord))];
      }
      this.episodicSessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      this.saveEpisodicSessions();
    }

    // 2. Zero-token explicit user memory fallback if model didn't emit [MEMORY_SAVE]
    if (!modelEmittedMemoryTag) {
      return this.autoCaptureExplicitMemory(userText, conversationId, language);
    }
    return null;
  }

  autoCaptureExplicitMemory(userText = '', conversationId = null, language = 'id') {
    if (!userText || typeof userText !== 'string' || userText.length > 500) return null;
    const t = userText.trim();

    // Explicit "ingat ya / tolong ingat / jangan lupa / remember that"
    const explicitRemember = t.match(/(?:tolong\s+)?(?:ingat(?:-ingat)?|catat|simpan\s+di\s+memori|jangan\s+lupa|remember(?:\s+that)?)\s*(?:ya|bahwa|kalau|kalo|:)?\s+(.{6,220})/i);
    if (explicitRemember && explicitRemember[1]) {
      // Skip questions like "ingat nggak kemarin..."
      if (!/\b(nggak|enggak|tidak|gak|apa|gimana|kan\?|ya\?)\b/i.test(t) && !t.endsWith('?')) {
        const fact = explicitRemember[1].replace(/[.!]+$/, '').trim();
        if (fact.length >= 5) {
          return this.addMemory({ type: 'fact', content: fact, weight: 0.96 }, conversationId, language);
        }
      }
    }

    // Explicit identity / name
    const nameMatch = t.match(/\b(?:namaku|nama\s+saya|panggil\s+aku|panggil\s+saya|my\s+name\s+is|call\s+me)\s+([A-Za-z][A-Za-z0-9_ -]{1,32})(?:[.,!]|$)/i);
    if (nameMatch && nameMatch[1]) {
      const nameVal = nameMatch[1].trim();
      return this.updateMemory('nama pengguna', `Nama pengguna: ${nameVal}`, 'fact', conversationId);
    }

    // Explicit preference ("aku lebih suka...", "jangan pakai...", "selalu gunakan...")
    const prefMatch = t.match(/\b(?:aku\s+lebih\s+suka|saya\s+lebih\s+suka|aku\s+suka\s+kalau|tolong\s+selalu\s+pakai|jangan\s+pernah\s+pakai|i\s+prefer|always\s+use)\s+(.{5,160})/i);
    if (prefMatch && prefMatch[1] && !t.endsWith('?')) {
      const pref = prefMatch[0].replace(/[.!]+$/, '').trim();
      return this.addMemory({ type: 'preference', content: pref, weight: 0.92 }, conversationId, language);
    }

    return null;
  }

  extractKeywords(text) {
    if (!text || typeof text !== 'string') return [];
    const words = text.toLowerCase().match(/[a-z0-9_\u00C0-\u024F]{3,}/g) || [];
    return [...new Set(words.filter((w) => !STOP_WORDS.has(w)))];
  }

  createEmbedding(text, keywords) {
    if (!text || typeof text !== 'string') return [];
    const freq = {};
    const words = text.toLowerCase().match(/[a-z0-9_]+/g) || [];
    words.forEach((w) => { freq[w] = (freq[w] || 0) + 1; });
    return (keywords || []).slice(0, 20).map((k) => (freq[k] || 0) / (words.length || 1));
  }

  cosineSimilarity(emb1 = [], emb2 = []) {
    const maxLen = Math.max(emb1.length, emb2.length);
    if (maxLen === 0) return 0;
    let dot = 0, nA = 0, nB = 0;
    for (let i = 0; i < maxLen; i++) {
      const a = emb1[i] || 0, b = emb2[i] || 0;
      dot += a * b; nA += a * a; nB += b * b;
    }
    const den = Math.sqrt(nA) * Math.sqrt(nB);
    return den === 0 ? 0 : dot / den;
  }

  scoreTextRelevance(query, candidateText, candidateStems = []) {
    if (!query || !candidateText) return 0;
    const qLow = query.toLowerCase().trim();
    const cLow = candidateText.toLowerCase();

    let score = 0;
    if (qLow.length >= 4 && cLow.includes(qLow)) {
      score += 0.85;
    }

    const qKeywords = this.extractKeywords(qLow);
    if (qKeywords.length === 0) return score;
    const qStems = qKeywords.map(stemWord);
    const targetStems = candidateStems.length > 0
      ? new Set(candidateStems)
      : new Set(this.extractKeywords(cLow).map(stemWord));

    let hits = 0;
    for (let i = 0; i < qKeywords.length; i++) {
      const kw = qKeywords[i];
      const st = qStems[i];
      if (cLow.includes(kw)) hits += 1.0;
      else if (targetStems.has(st)) hits += 0.82;
    }

    // Bi-gram phrase bonus
    if (qKeywords.length >= 2) {
      for (let i = 0; i < qKeywords.length - 1; i++) {
        const bigram = `${qKeywords[i]} ${qKeywords[i + 1]}`;
        if (cLow.includes(bigram)) score += 0.35;
      }
    }

    score += (hits / qKeywords.length) * 0.78;
    return score;
  }

  extractMemories(messages, conversationId, language = 'id') {
    const extracted = [];
    if (!Array.isArray(messages)) return extracted;
    messages.forEach((m) => {
      const isUser = m && (m.sender === 'user' || m.role === 'user');
      const text = typeof m?.text === 'string' ? m.text : '';
      if (isUser && text.length >= 4) {
        const hit = this.autoCaptureExplicitMemory(text, conversationId, language);
        if (hit) extracted.push(hit);
      }
    });
    return extracted;
  }

  addMemory(memory, conversationId, currentLanguage = 'id') {
    let content = memory?.content;
    if (!content || typeof content !== 'string') return null;
    if (memory.type === 'file_content') {
      content = content.slice(0, 120000);
    } else {
      content = content.trim();
    }
    const keywords = memory.keywords || this.extractKeywords(content);
    const stems = [...new Set(keywords.map(stemWord))];
    const embedding = this.createEmbedding(content, keywords);

    const newMemory = {
      id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      type: memory.type || 'preference',
      content,
      conversationId,
      timestamp: Date.now(),
      weight: memory.weight || 0.85,
      tags: keywords,
      stems,
      accessCount: 1,
      embedding,
      language: currentLanguage,
      metadata: memory.metadata || null,
      sources: memory.sources || null
    };

    this.memories.unshift(newMemory);
    this.memories = this.deduplicateMemories();
    if (this.memories.length > MAX_MEMORIES) {
      this.memories.sort((a, b) => ((b.weight || 0.7) - (a.weight || 0.7)) || ((b.timestamp || 0) - (a.timestamp || 0)));
      this.memories = this.memories.slice(0, MAX_MEMORIES);
    }
    this.saveMemories();
    return newMemory;
  }

  deduplicateMemories() {
    const unique = [];
    for (const mem of this.memories) {
      if (!mem || typeof mem.content !== 'string' || !mem.content.trim()) continue;
      if (mem.type === 'file_content') {
        unique.push(mem);
        continue;
      }
      const norm = mem.content.trim().toLowerCase();
      let dupIdx = -1;
      for (let i = 0; i < unique.length; i++) {
        if (unique[i].type === 'file_content') continue;
        const uNorm = unique[i].content.trim().toLowerCase();
        if (norm === uNorm) { dupIdx = i; break; }
        const sA = new Set(mem.stems || this.extractKeywords(norm).map(stemWord));
        const sB = new Set(unique[i].stems || this.extractKeywords(uNorm).map(stemWord));
        if (sA.size >= 3 && sB.size >= 3) {
          let inter = 0;
          sA.forEach((x) => { if (sB.has(x)) inter++; });
          const jaccard = inter / (sA.size + sB.size - inter);
          if (jaccard > 0.82) { dupIdx = i; break; }
        }
      }
      if (dupIdx === -1) {
        unique.push(mem);
      } else if ((mem.timestamp || 0) > (unique[dupIdx].timestamp || 0)) {
        unique[dupIdx] = { ...mem, weight: Math.max(mem.weight || 0.8, unique[dupIdx].weight || 0.8) };
      }
    }
    return unique;
  }

  searchMemories(query, limit = 5, currentConversationId = null, includeCurrentConversation = true) {
    if (!query || this.memories.length === 0) return [];
    const scored = this.memories
      .filter((m) => m && m.type !== 'file_content' && (includeCurrentConversation ? true : m.conversationId !== currentConversationId))
      .map((mem) => {
        const rel = this.scoreTextRelevance(query, mem.content, mem.stems || []);
        const recency = Math.max(0, 1 - (Date.now() - (mem.timestamp || Date.now())) / MEMORY_TTL);
        const finalScore = rel * 0.78 + (mem.weight || 0.7) * 0.14 + recency * 0.08;
        return { memory: mem, rel, score: finalScore };
      })
      .filter((x) => x.rel >= 0.24)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    scored.forEach((item) => { item.memory.accessCount = (item.memory.accessCount || 0) + 1; });
    if (scored.length > 0) this.saveMemories();
    return scored.map((x) => ({ ...x.memory, score: x.score }));
  }

  /**
   * Search across ALL other conversation sessions (Session A, Session B, Session C...)
   * Combines live React conversations + persisted episodic session digests!
   */
  searchPastSessions(query = '', options = {}) {
    const {
      currentConversationId = null,
      conversations = null,
      language = 'id',
      limit = 5,
      forceRecentOnMeta = true
    } = options;

    if (Array.isArray(conversations) && conversations.length > 0) {
      this.syncConversationsIndex(conversations);
    }

    const otherSessions = this.episodicSessions.filter(
      (s) => s && s.id && s.id !== currentConversationId && !this.isPrivateId(s.id)
    );
    if (otherSessions.length === 0) return [];

    const trimmed = String(query || '').trim();
    const isMetaTemporal = !trimmed || TEMPORAL_META_REGEX.test(trimmed);

    const results = [];

    for (const sess of otherSessions) {
      const relTime = formatRelativeTime(sess.updatedAt, language);
      const titleScore = trimmed ? this.scoreTextRelevance(trimmed, sess.title || '', sess.stems || []) : 0;

      // Score individual Q&A turns within this session
      const turns = Array.isArray(sess.turns) ? sess.turns : [];
      for (let ti = turns.length - 1; ti >= 0; ti--) {
        const turn = turns[ti];
        const turnText = `${turn.u || ''} ${turn.a || ''}`.trim();
        if (!turnText) continue;

        const turnRel = trimmed ? this.scoreTextRelevance(trimmed, turnText) : 0;
        const combinedRel = Math.max(turnRel, titleScore * 0.75);
        const recencyBonus = Math.max(0, 1 - (Date.now() - (turn.ts || sess.updatedAt || Date.now())) / (14 * 86400000)) * 0.18;

        if (combinedRel >= 0.25) {
          results.push({
            id: `ep_${sess.id}_${ti}`,
            type: 'episodic_session',
            sessionId: sess.id,
            sessionTitle: sess.title,
            relativeTime: relTime,
            timestamp: turn.ts || sess.updatedAt,
            score: combinedRel + recencyBonus,
            content: `[Sesi "${sess.title}" • ${relTime}] User: "${turn.u}"${turn.a ? ` → AI: "${turn.a}"` : ''}`
          });
        }
      }
    }

    // If user asked a temporal/meta question ("tadi di sesi sebelumnya kita bahas apa?", "semua", etc.)
    // OR keyword search had sparse hits on a meta query, include chronological recent session digests!
    if ((isMetaTemporal && forceRecentOnMeta) || (results.length === 0 && isMetaTemporal)) {
      otherSessions.slice(0, Math.min(4, limit)).forEach((sess, idx) => {
        const relTime = formatRelativeTime(sess.updatedAt, language);
        const turns = Array.isArray(sess.turns) ? sess.turns : [];
        const latestTurns = turns.slice(-2).map((t) => `User: "${t.u}"${t.a ? ` → AI: "${compactText(t.a, 180)}"` : ''}`).join(' | ');
        const summaryLine = `[Sesi "${sess.title}" • ${relTime}] ${latestTurns}`;
        if (!results.some((r) => r.sessionId === sess.id)) {
          results.push({
            id: `ep_recent_${sess.id}`,
            type: 'episodic_session',
            sessionId: sess.id,
            sessionTitle: sess.title,
            relativeTime: relTime,
            timestamp: sess.updatedAt,
            score: 0.95 - idx * 0.08,
            content: summaryLine
          });
        }
      });
    }

    results.sort((a, b) => b.score - a.score || (b.timestamp || 0) - (a.timestamp || 0));

    // Cap max 2 turns from the exact same session so multiple sessions get represented
    const perSessionCount = {};
    const balanced = [];
    for (const r of results) {
      const c = perSessionCount[r.sessionId] || 0;
      if (c >= 2) continue;
      perSessionCount[r.sessionId] = c + 1;
      balanced.push(r);
      if (balanced.length >= limit) break;
    }
    return balanced;
  }

  /**
   * Agentic On-Demand Cross-Session & Core Memory Recall
   * Searches: 1) Core Memory Vault, 2) Global Memory Mirror, 3) All Past Conversation Sessions (Session A, B, C...)
   */
  recallMemory(query = '', options = {}) {
    const {
      currentConversationId = null,
      conversations = null,
      globalMemoryText = '',
      language = 'id',
      limit = 6
    } = options;

    const trimmedQuery = String(query || '').trim() || 'semua';
    const isRecallAll = TEMPORAL_META_REGEX.test(trimmedQuery);

    // 1. Core structured memory matches
    const structuredMatches = isRecallAll
      ? this.memories.filter((m) => m && m.type !== 'file_content').slice(0, 8).map((m) => ({ ...m, score: 0.9, source: 'vault' }))
      : this.searchMemories(trimmedQuery, limit, currentConversationId, true).map((m) => ({ ...m, source: 'vault' }));

    // 2. Global memory text lines
    const globalMatches = [];
    const mirrorText = globalMemoryText || (typeof localStorage !== 'undefined' ? (localStorage.getItem(MIRROR_KEY) || '') : '');
    if (mirrorText && mirrorText.trim()) {
      mirrorText.split('\n').map((l) => l.trim().replace(/^[-*•]\s*/, '')).filter((l) => l.length > 2).forEach((line, idx) => {
        const cleanLine = line.replace(/^\[[a-zA-Z_]+\]\s*/, '');
        const sc = isRecallAll ? 0.85 : this.scoreTextRelevance(trimmedQuery, cleanLine);
        if (sc >= 0.25) {
          globalMatches.push({
            id: `glob_${idx}`,
            type: 'profil_global',
            content: cleanLine,
            timestamp: Date.now(),
            score: sc,
            source: 'global_memory'
          });
        }
      });
    }

    // 3. Cross-Session Episodic Search (Session A, Session B, Session C...)
    const episodicMatches = this.searchPastSessions(trimmedQuery, {
      currentConversationId,
      conversations,
      language,
      limit: Math.max(4, limit),
      forceRecentOnMeta: true
    });

    // Combine, deduplicate, and rank
    const combined = [...episodicMatches, ...structuredMatches, ...globalMatches];
    combined.sort((a, b) => (b.score || 0) - (a.score || 0));

    const seen = new Set();
    const topResults = [];
    for (const item of combined) {
      if (!item || !item.content) continue;
      const key = item.content.trim().toLowerCase().slice(0, 140);
      if (seen.has(key)) continue;
      seen.add(key);
      topResults.push(item);
      if (topResults.length >= limit) break;
    }

    if (topResults.length === 0) {
      return {
        query: trimmedQuery,
        results: [],
        formattedContext: language === 'id'
          ? `\n🧠 [HASIL PENCARIAN MEMORI LINTAS SESI - "${trimmedQuery}"]: Belum ditemukan catatan atau obrolan sesi sebelumnya yang cocok.\n`
          : `\n🧠 [CROSS-SESSION MEMORY RESULTS - "${trimmedQuery}"]: No matching past session or saved memory found yet.\n`
      };
    }

    let formatted = language === 'id'
      ? `\n🧠 [HASIL RECALL MEMORI & OBROLAN LINTAS SESI — Kata Kunci: "${trimmedQuery}"]:\n`
      : `\n🧠 [CROSS-SESSION MEMORY & PAST CHATS RECALL — Query: "${trimmedQuery}"]:\n`;

    topResults.forEach((item, idx) => {
      const tag = item.type === 'episodic_session'
        ? (language === 'id' ? 'Arsip Sesi' : 'Past Session')
        : (language === 'id' ? 'Memori Inti' : 'Core Memory');
      formatted += `${idx + 1}. [${tag}] ${compactText(item.content, 340)}\n`;
    });

    return {
      query: trimmedQuery,
      results: topResults,
      formattedContext: formatted
    };
  }

  /**
   * Ultra-Token-Efficient Prompt Builder (~180-260 tokens normal, +220 tokens only when cross-session query detected):
   * 1) Core User Profile (top 8 concise facts/preferences)
   * 2) Recent Past Sessions Radar (compact 4-line index of Session A, B, C titles & topics — ~65 tokens!)
   * 3) Zero-latency proactive cross-session recall ONLY when user references past sessions/topics
   * 4) Crisp 4-line Agentic Memory Protocol ([RECALL_MEMORY], [MEMORY_SAVE], [MEMORY_UPDATE], [MEMORY_DELETE])
   */
  buildSmartPromptMemoryBlock(currentQuery = '', currentConversationId = null, language = 'id', options = {}) {
    const { globalMemory = '', conversations = null } = options;
    if (this.isPrivateId(currentConversationId)) return '';

    if (Array.isArray(conversations) && conversations.length > 0) {
      this.syncConversationsIndex(conversations);
    }
    if (globalMemory && globalMemory.trim()) {
      this.mergeReadableMemoryLines(globalMemory);
    }

    const parts = [];

    // A) Core User Profile (~120 tokens max)
    const profileBlock = this.getActiveMemoryProfile(language, 8);
    if (profileBlock) parts.push(profileBlock.trim());

    // B) Compact Cross-Session Radar (Table of Contents of recent OTHER sessions — ~65 tokens!)
    const otherSessions = this.episodicSessions
      .filter((s) => s && s.id && s.id !== currentConversationId && !this.isPrivateId(s.id))
      .slice(0, 5);

    if (otherSessions.length > 0) {
      const radarHeader = language === 'id'
        ? '[RADAR ARSIP SESI SEBELUMNYA (LINTAS SESI)]:'
        : '[PREVIOUS CHAT SESSIONS RADAR (CROSS-SESSION INDEX)]:';
      const radarLines = otherSessions.map((s) => {
        const rel = formatRelativeTime(s.updatedAt, language);
        const topTags = (s.tags || []).slice(0, 4).join(', ');
        return `• Sesi "${s.title}" (${rel})${topTags ? ` — topik: ${topTags}` : ''}`;
      });
      parts.push(`${radarHeader}\n${radarLines.join('\n')}`);
    }

    // C) Proactive Zero-Latency Cross-Session Pre-Recall (ONLY when query asks about past chats or matches strongly!)
    const q = String(currentQuery || '').trim();
    const isSynthesisTurn = /\[KONTEKS MEMORI|\[HASIL RECALL MEMORI|DATA HASIL PENCARIAN WEB/i.test(q);
    if (q && !isSynthesisTurn && otherSessions.length > 0) {
      const hasExplicitCue = CROSS_SESSION_CUE_REGEX.test(q) || TEMPORAL_META_REGEX.test(q);
      const preHits = this.searchPastSessions(q, {
        currentConversationId,
        language,
        limit: 3,
        forceRecentOnMeta: hasExplicitCue
      });
      const strongMatch = preHits.length > 0 && (hasExplicitCue || preHits[0].score >= 0.56);
      if (strongMatch) {
        const preHeader = language === 'id'
          ? '[CUPLIKAN OTOMATIS DARI SESI SEBELUMNYA YANG RELEVAN]:'
          : '[AUTO-RETRIEVED RELEVANT SNIPPETS FROM PAST SESSIONS]:';
        parts.push(`${preHeader}\n${preHits.map((h) => `• ${compactText(h.content, 280)}`).join('\n')}`);
      }
    }

    // D) Crisp Agentic Memory Tool Protocol (~90 tokens)
    if (!isSynthesisTurn) {
      const protocol = language === 'id'
        ? `[PROTOKOL MEMORI AGENTIC LINTAS SESI (HEMAT TOKEN)]:
- SIMPAN OTOMATIS: Jika pengguna menyebut fakta penting tentang dirinya (nama, pekerjaan, proyek, stack, tujuan), kebiasaan, preferensi gaya, atau meminta "ingat ini", jawab secara alami lalu sertakan di akhir jawaban: [MEMORY_SAVE: {"category":"profil|preferensi|proyek","content":"fakta padat 1 kalimat"}].
- UPDATE / HAPUS: Jika informasi/preferensi pengguna berubah -> [MEMORY_UPDATE: {"target":"kata lama","content":"fakta baru"}]. Jika diminta melupakan sesuatu -> [MEMORY_DELETE: kata kunci].
- CARI MEMORI & SESI LAMA: Jika pengguna menanyakan obrolan dari sesi lain/sebelumnya ("ingat nggak", "di chat tadi/kemarin", "lanjutin proyek tadi") dan detail lengkapnya belum tercantum di atas, keluarkan HANYA satu baris: [RECALL_MEMORY: kata kunci spesifik] lalu berhenti agar sistem menarik arsip sesi terkait.`
        : `[CROSS-SESSION AGENTIC MEMORY PROTOCOL]:
- AUTO-SAVE: When the user shares durable personal facts, projects, preferences, or asks to remember something, reply naturally and append: [MEMORY_SAVE: {"category":"profile|preference|project","content":"concise 1-line fact"}].
- UPDATE / FORGET: When facts change -> [MEMORY_UPDATE: {"target":"old keyword","content":"updated fact"}]. When asked to forget -> [MEMORY_DELETE: keyword].
- SEARCH PAST SESSIONS: When the user references an earlier chat/session and full details are not yet shown above, output ONLY one line: [RECALL_MEMORY: specific keywords] and stop to retrieve past session context.`;
      parts.push(protocol);
    }

    return parts.join('\n\n');
  }

  getActiveMemoryProfile(language = 'id', limit = 8) {
    const activeItems = [];
    const seenContent = new Set();

    const prioritized = [...this.memories]
      .filter((mem) => mem && mem.type !== 'summary' && mem.type !== 'context' && mem.type !== 'file_content')
      .sort((a, b) => {
        const typeRank = { profil: 5, fact: 5, fakta: 5, proyek: 4, project: 4, preference: 4, preferensi: 4, pattern: 2 };
        const rankA = typeRank[String(a.type || '').toLowerCase()] || 1;
        const rankB = typeRank[String(b.type || '').toLowerCase()] || 1;
        if (rankA !== rankB) return rankB - rankA;
        return (b.weight || 0.5) - (a.weight || 0.5) || (b.timestamp || 0) - (a.timestamp || 0);
      });

    prioritized.forEach((mem) => {
      if (!mem?.content || typeof mem.content !== 'string') return;
      const clean = compactText(mem.content, 130);
      const normalized = clean.toLowerCase();
      if (clean && !seenContent.has(normalized)) {
        seenContent.add(normalized);
        activeItems.push({ type: mem.type || 'preference', content: clean });
      }
    });

    const topItems = activeItems.slice(0, limit);
    if (topItems.length === 0) return '';

    const labelMap = {
      preference: language === 'id' ? 'Preferensi' : 'Preference',
      preferensi: language === 'id' ? 'Preferensi' : 'Preference',
      fact: language === 'id' ? 'Profil' : 'Fact',
      fakta: language === 'id' ? 'Profil' : 'Fact',
      profil: language === 'id' ? 'Profil' : 'Profile',
      profile: language === 'id' ? 'Profil' : 'Profile',
      proyek: language === 'id' ? 'Proyek' : 'Project',
      project: language === 'id' ? 'Proyek' : 'Project',
      pattern: language === 'id' ? 'Kebiasaan' : 'Habit',
      global: language === 'id' ? 'Catatan' : 'Note'
    };

    let profile = language === 'id'
      ? '[PROFIL MEMORI JANGKA PANJANG PENGGUNA]:\n'
      : '[USER LONG-TERM MEMORY PROFILE]:\n';

    topItems.forEach((item) => {
      const tag = labelMap[String(item.type || '').toLowerCase()] || (language === 'id' ? 'Memori' : 'Memory');
      profile += `• [${tag}] ${item.content}\n`;
    });

    return profile.trim();
  }

  // Legacy helper methods preserved for 100% compatibility across codebase
  processConversationSummaries() { return 0; }
  getConversationSummaries() { return []; }
  getConversationSummaryContext() { return ''; }

  getMemoryContext(currentQuery, currentConversationId, language = 'id') {
    return this.buildSmartPromptMemoryBlock(currentQuery, currentConversationId, language);
  }

  processConversation(messages, conversationId, language = 'id') {
    const extracted = this.extractMemories(messages, conversationId, language);
    return extracted.length;
  }

  getCrossRoomContext(currentConversationId, language = 'id', limit = 5) {
    const hits = this.searchPastSessions('', { currentConversationId, language, limit, forceRecentOnMeta: true });
    if (hits.length === 0) return '';
    const hdr = language === 'id' ? '\n🌐 RINGKASAN LINTAS SESI SEBELUMNYA:\n' : '\n🌐 PREVIOUS SESSIONS OVERVIEW:\n';
    return hdr + hits.map((h) => `• ${compactText(h.content, 160)}`).join('\n') + '\n';
  }

  getSummary() {
    const byType = {};
    this.memories.forEach((mem) => { byType[mem.type] = (byType[mem.type] || 0) + 1; });
    return {
      totalMemories: this.memories.length,
      totalIndexedSessions: this.episodicSessions.length,
      byType,
      oldestMemory: this.memories.length > 0 ? Math.min(...this.memories.map((m) => m.timestamp || Date.now())) : null,
      newestMemory: this.memories.length > 0 ? Math.max(...this.memories.map((m) => m.timestamp || Date.now())) : null
    };
  }

  deleteMemory(targetKeywordOrId) {
    if (!targetKeywordOrId || typeof targetKeywordOrId !== 'string') {
      return { success: false, count: 0, deleted: [] };
    }
    const trimmed = targetKeywordOrId.trim();
    if (/^(all|semua)$/i.test(trimmed)) {
      const allCount = this.memories.length;
      this.clearMemories();
      return { success: true, count: allCount, deleted: ['all'] };
    }
    const lowerTarget = trimmed.toLowerCase();
    const toDelete = [];
    const remaining = [];
    this.memories.forEach((mem) => {
      const isIdMatch = mem.id === trimmed;
      const isContentMatch = typeof mem.content === 'string' && mem.content.toLowerCase().includes(lowerTarget);
      const isTagMatch = Array.isArray(mem.tags) && mem.tags.some((t) => t.toLowerCase() === lowerTarget);
      if (isIdMatch || isContentMatch || isTagMatch) toDelete.push(mem);
      else remaining.push(mem);
    });
    this.memories = remaining;
    this.saveMemories();
    return { success: toDelete.length > 0, count: toDelete.length, deleted: toDelete };
  }

  updateMemory(targetKeyword, newContent, category = 'preference', conversationId = null) {
    if (!newContent || typeof newContent !== 'string') return { success: false, memory: null };
    const lowerTarget = (targetKeyword || '').trim().toLowerCase();
    let foundIndex = -1;
    if (lowerTarget) {
      foundIndex = this.memories.findIndex((mem) => {
        if (mem.type === 'file_content') return false;
        const contentMatch = typeof mem.content === 'string' && mem.content.toLowerCase().includes(lowerTarget);
        const tagMatch = Array.isArray(mem.tags) && mem.tags.some((t) => t.toLowerCase() === lowerTarget);
        return contentMatch || tagMatch;
      });
    }
    if (foundIndex !== -1) {
      const oldMem = this.memories[foundIndex];
      const kw = this.extractKeywords(newContent);
      const updatedMem = {
        ...oldMem,
        content: newContent.trim(),
        type: category || oldMem.type || 'preference',
        timestamp: Date.now(),
        weight: Math.max(oldMem.weight || 0.85, 0.94),
        tags: kw,
        stems: kw.map(stemWord)
      };
      this.memories[foundIndex] = updatedMem;
      this.saveMemories();
      return { success: true, updated: true, previousContent: oldMem.content || '', memory: updatedMem };
    }
    const newMem = this.addMemory({ content: newContent.trim(), type: category || 'preference', weight: 0.95 }, conversationId);
    return { success: true, created: true, previousContent: '', memory: newMem };
  }

  async syncCloudGlobalMirror(isAuthenticated = false, isGuest = true) {
    if (!isAuthenticated || isGuest || typeof API_BASE_URL !== 'string') return;
    try {
      await fetch(`${API_BASE_URL}/api/memory/global`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ globalMemory: this.exportReadableMemoryText() })
      });
    } catch (_e) { }
  }

  /**
   * Claude-style 1-click Undo for a saved memory entry (reverts both local vault & SQLite account DB!)
   */
  async undoMemoryAction(action = {}, { isAuthenticated = false, isGuest = true } = {}) {
    try {
      const targetText = String(action?.content || action?.detail || '').trim();
      const memoryId = action?.memoryId || null;

      if (memoryId) {
        const beforeLen = this.memories.length;
        this.memories = this.memories.filter((m) => m && m.id !== memoryId);
        if (this.memories.length !== beforeLen) {
          this.saveMemories();
        }
      }
      if (targetText) {
        const low = targetText.toLowerCase();
        const beforeLen = this.memories.length;
        this.memories = this.memories.filter(
          (m) => !(m?.content && (m.content.toLowerCase() === low || m.content.toLowerCase().includes(low.slice(0, 40))))
        );
        if (this.memories.length !== beforeLen) {
          this.saveMemories();
        }
      }

      if (isAuthenticated && !isGuest && typeof API_BASE_URL === 'string') {
        await this.syncCloudGlobalMirror(isAuthenticated, isGuest);
        if (memoryId && String(memoryId).startsWith('mem_acc_')) {
          await fetch(`${API_BASE_URL}/api/memory/fact/${encodeURIComponent(memoryId)}`, {
            method: 'DELETE',
            credentials: 'include'
          }).catch(() => {});
        }
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async executeAction(actionPayload = {}, options = {}) {
    const { action, content, target, category = 'preference', query } = actionPayload;
    const { isAuthenticated = false, isGuest = true, conversationId = null, conversations = null, language = 'id' } = options;

    if (!action) return { success: false, error: 'No action specified' };
    const cleanAction = String(action).toLowerCase().trim();

    try {
      if (cleanAction === 'save' || cleanAction === 'write') {
        const textContent = (content || target || query || '').trim();
        if (!textContent) return { success: false, error: 'Empty content' };
        const mem = this.addMemory({ type: category || 'preference', content: textContent, weight: 0.95 }, conversationId, language);
        this.syncCloudGlobalMirror(isAuthenticated, isGuest);
        return {
          success: true,
          action: 'save',
          tool: 'memory_user_edits',
          operation: 'create',
          memoryId: mem?.id || null,
          content: textContent,
          previousContent: null,
          category,
          displayMessage: language === 'id' ? 'Memori diperbarui' : 'Updated memory',
          memory: mem
        };
      }

      if (cleanAction === 'update') {
        const targetWord = (target || '').trim();
        const textContent = (content || '').trim();
        if (!textContent) return { success: false, error: 'Empty new content' };
        const updateRes = this.updateMemory(targetWord, textContent, category, conversationId);
        this.syncCloudGlobalMirror(isAuthenticated, isGuest);
        return {
          success: true,
          action: 'update',
          tool: 'memory_user_edits',
          operation: 'str_replace',
          memoryId: updateRes.memory?.id || null,
          target: targetWord,
          content: textContent,
          previousContent: updateRes.previousContent || targetWord || '',
          category,
          displayMessage: language === 'id' ? 'Memori diperbarui' : 'Updated memory',
          memory: updateRes.memory
        };
      }

      if (cleanAction === 'delete' || cleanAction === 'forget') {
        const targetWord = (target || content || query || '').trim();
        if (!targetWord) return { success: false, error: 'Empty delete target' };
        const deleteRes = this.deleteMemory(targetWord);
        this.syncCloudGlobalMirror(isAuthenticated, isGuest);
        return {
          success: true,
          action: 'delete',
          tool: 'memory_user_edits',
          operation: 'delete',
          target: targetWord,
          content: targetWord,
          previousContent: targetWord,
          count: deleteRes.count,
          displayMessage: language === 'id' ? 'Dihapus dari memori' : 'Removed from memory'
        };
      }

      if (cleanAction === 'recall' || cleanAction === 'search') {
        const searchQuery = (query || target || content || 'semua').trim();
        const recallRes = this.recallMemory(searchQuery, {
          currentConversationId: conversationId,
          conversations,
          language,
          limit: 6
        });
        return {
          success: true,
          action: 'recall',
          query: searchQuery,
          results: recallRes.results,
          context: recallRes.formattedContext,
          displayMessage: language === 'id'
            ? `Mengingat lintas sesi: "${searchQuery}" (${recallRes.results.length} ingatan)`
            : `Cross-session recall: "${searchQuery}" (${recallRes.results.length} items)`
        };
      }

      return { success: false, error: `Unknown memory action: ${cleanAction}` };
    } catch (err) {
      console.error('[MemoryService] Error executing memory action:', err);
      return { success: false, error: err.message };
    }
  }

  clearMemories() {
    this.memories = [];
    this.episodicSessions = [];
    this._lastSyncSig = '';
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(VAULT_KEY);
        localStorage.removeItem(EPISODIC_KEY);
        localStorage.removeItem(MIRROR_KEY);
        localStorage.removeItem(MIRROR_TS_KEY);
        localStorage.removeItem('deepernova_memory_system');
        localStorage.removeItem('guest_global_memory');
      } catch (_e) { }
    }
  }
}

export const memoryService = new MemoryService();
export default MemoryService;
