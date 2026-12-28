// ============================================================
// DeeperNova AI — Authentic Claude-Style Memory Process UI
// Replicates Anthropic Claude's collapsible tool disclosure for:
//   • Search Memory (`conversation_search` / `recent_chats`)
//   • Write / Update / Delete Memory (`memory_user_edits` / `memory_20250818`)
// Features: live shimmer states, smooth accordion reveal, clickable
// past-chat citations, before/after diff blocks, Undo & Manage Memory.
// ============================================================
import React, { useState } from 'react';

const IconSearchHistory = ({ spinning = false }) => (
  <svg
    className={`claude-mem-svg${spinning ? ' is-active-pulse' : ''}`}
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="11" cy="11" r="7.2" />
    <path d="M11 7.6v3.6l2.3 1.5" />
    <path d="m20.5 20.5-4.1-4.1" />
  </svg>
);

const IconMemorySpark = ({ pulsing = false }) => (
  <svg
    className={`claude-mem-svg${pulsing ? ' is-active-pulse' : ''}`}
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M19 21l-7-4.5L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    <path d="M12 7.5v5" />
    <path d="M9.5 10h5" />
  </svg>
);

const IconMemoryEdit = ({ pulsing = false }) => (
  <svg
    className={`claude-mem-svg${pulsing ? ' is-active-pulse' : ''}`}
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
);

const IconMemoryTrash = ({ pulsing = false }) => (
  <svg
    className={`claude-mem-svg${pulsing ? ' is-active-pulse' : ''}`}
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 6h18" />
    <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
  </svg>
);

const IconChevron = ({ open }) => (
  <svg
    className={`claude-mem-chevron${open ? ' open' : ''}`}
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m6 9 6 6 6-6" />
  </svg>
);

const IconChatBubble = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
);

const IconArrowUpRight = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M7 17 17 7" />
    <path d="M7 7h10v10" />
  </svg>
);

const IconUndo = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 7v6h6" />
    <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
  </svg>
);

const IconSliders = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <line x1="4" x2="20" y1="6" y2="6" />
    <line x1="4" x2="20" y1="12" y2="12" />
    <line x1="4" x2="20" y1="18" y2="18" />
    <circle cx="9" cy="6" r="2" fill="currentColor" />
    <circle cx="15" cy="12" r="2" fill="currentColor" />
    <circle cx="11" cy="18" r="2" fill="currentColor" />
  </svg>
);

const clipInline = (txt = '', max = 56) => {
  const s = String(txt || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length <= max ? s : `${s.slice(0, max - 1).trim()}…`;
};

const getVirtualMemoryPathClient = (category = 'preferensi') => {
  const c = String(category || 'preferensi').toLowerCase().trim();
  if (/profil|profile|nama|identit|bio/.test(c)) return '/memories/profil.md';
  if (/proyek|project|berkas|file|app|aplikasi|startup|code/.test(c)) return '/memories/proyek.md';
  if (/pekerjaan|work|job|karier|career|role|perusahaan/.test(c)) return '/memories/pekerjaan.md';
  if (/pref|gaya|style|bahasa|language|format|rule|aturan/.test(c)) return '/memories/preferensi.md';
  return '/memories/catatan.md';
};

const HIGHLIGHT_STOP_WORDS = new Set([
  'yang', 'dan', 'atau', 'untuk', 'dengan', 'adalah', 'itu', 'ini', 'saya', 'aku', 'kamu', 'kita',
  'apa', 'pernah', 'nanya', 'tanya', 'tentang', 'dari', 'ke', 'di', 'ga', 'gak', 'nggak', 'tidak',
  'the', 'and', 'for', 'with', 'about', 'what', 'did', 'you', 'that', 'this', 'from'
]);

const renderHighlightedText = (text = '', query = '') => {
  const safeText = String(text || '');
  const terms = Array.from(new Set(
    String(query || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !HIGHLIGHT_STOP_WORDS.has(w))
  )).slice(0, 6);
  if (terms.length === 0) return safeText;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = safeText.split(re);
  if (parts.length <= 1) return safeText;
  return parts.map((part, idx) =>
    idx % 2 === 1
      ? <mark key={`hl_${idx}`} className="claude-mem-hl">{part}</mark>
      : <React.Fragment key={`tx_${idx}`}>{part}</React.Fragment>
  );
};

const IconCopy = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </svg>
);

const IconCheck = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

const getActionPresentation = (action, lang = 'id') => {
  const isEn = lang === 'en';
  const type = String(action?.type || 'save').toLowerCase();
  const status = action?.status || 'done';
  const isRunning = status === 'running';
  const isUndone = Boolean(action?.undone);
  const tool = action?.tool || (type === 'recall' ? 'conversation_search' : 'memory_user_edits');
  const matches = Array.isArray(action?.matches) ? action.matches : [];
  const count = matches.length;

  if (type === 'recall' || type === 'search') {
    const isRecent = tool === 'recent_chats';
    if (isRunning) {
      return {
        kind: 'recall',
        tool,
        isRunning: true,
        title: isRecent
          ? (isEn ? 'Checking recent chats…' : 'Memeriksa obrolan terbaru…')
          : (isEn ? 'Searching past chats…' : 'Mencari di arsip obrolan…'),
        subtitle: action?.query ? `"${clipInline(action.query, 44)}"` : '',
        Icon: () => <IconSearchHistory spinning />
      };
    }
    const defaultTitle = isRecent
      ? (isEn
        ? `Checked recent chats${count ? ` · ${count} chats` : ''}`
        : `Memeriksa obrolan terbaru${count ? ` · ${count} sesi` : ''}`)
      : (isEn
        ? `Searched past chats${count ? ` · ${count} found` : ''}`
        : `Mencari di arsip obrolan${count ? ` · ${count} sesi ditemukan` : ''}`);
    return {
      kind: 'recall',
      tool,
      isRunning: false,
      title: action?.label || defaultTitle,
      subtitle: !count && action?.query ? `"${clipInline(action.query, 44)}"` : '',
      Icon: () => <IconSearchHistory />
    };
  }

  if (isUndone) {
    return {
      kind: 'undone',
      tool: 'memory_user_edits',
      isRunning: false,
      title: isEn ? 'Memory change undone' : 'Perubahan memori diurungkan',
      subtitle: clipInline(action?.content || action?.detail || '', 48),
      Icon: () => <IconUndo />
    };
  }

  if (type === 'delete') {
    return {
      kind: 'delete',
      tool: 'memory_user_edits',
      operation: 'delete',
      isRunning,
      title: isRunning
        ? (isEn ? 'Removing from memory…' : 'Menghapus dari memori…')
        : (isEn ? 'Removed from memory' : 'Dihapus dari memori'),
      subtitle: clipInline(action?.content || action?.detail || '', 48),
      Icon: () => <IconMemoryTrash pulsing={isRunning} />
    };
  }

  if (type === 'update') {
    return {
      kind: 'update',
      tool: 'memory_user_edits',
      operation: 'str_replace',
      isRunning,
      title: isRunning
        ? (isEn ? 'Updating memory…' : 'Memperbarui memori…')
        : (isEn ? 'Updated memory' : 'Memori diperbarui'),
      subtitle: clipInline(action?.content || action?.detail || '', 48),
      Icon: () => <IconMemoryEdit pulsing={isRunning} />
    };
  }

  return {
    kind: 'save',
    tool: 'memory_user_edits',
    operation: action?.operation || 'create',
    isRunning,
    title: isRunning
      ? (isEn ? 'Saving to memory…' : 'Menyimpan ke memori…')
      : (isEn ? 'Updated memory' : 'Memori diperbarui'),
    subtitle: clipInline(action?.content || action?.detail || '', 48),
    Icon: () => <IconMemorySpark pulsing={isRunning} />
  };
};

const ClaudeMemoryCardItem = ({
  action,
  userLanguage = 'id',
  isStacked = false,
  isLastInStack = true,
  onOpenPastSession,
  onOpenGlobalMemory,
  onUndoMemoryAction
}) => {
  const [expanded, setExpanded] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const isEn = userLanguage === 'en';
  const pres = getActionPresentation(action, userLanguage);
  const matches = Array.isArray(action?.matches) ? action.matches : [];
  const isSearch = pres.kind === 'recall';
  const virtualPath = action?.path || (!isSearch ? getVirtualMemoryPathClient(action?.category) : '');
  const canUndo = !isSearch && !pres.isRunning && !action?.undone && (pres.kind === 'save' || pres.kind === 'update') && typeof onUndoMemoryAction === 'function';

  const handleCopy = async (e) => {
    e.stopPropagation();
    const copyVal = isSearch
      ? matches.map((m) => `${m.title || 'Sesi'} (${m.dateWib || ''}): ${m.userSnippet || ''}`).join('\n')
      : String(action?.content || action?.detail || '');
    if (!copyVal) return;
    try {
      await navigator.clipboard?.writeText(copyVal);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch { }
  };

  const handleUndo = async (e) => {
    e.stopPropagation();
    if (undoBusy || !canUndo) return;
    setUndoBusy(true);
    try {
      await onUndoMemoryAction(action);
    } finally {
      setUndoBusy(false);
    }
  };

  const handleOpenMemoryHub = (e) => {
    e.stopPropagation();
    onOpenGlobalMemory?.();
  };

  return (
    <div
      className={`claude-mem-card kind-${pres.kind}${pres.isRunning ? ' is-running' : ''}${expanded ? ' is-expanded' : ''}${isStacked ? ' is-stacked' : ''}`}
    >
      {isStacked && (
        <span className={`claude-mem-timeline-rail${isLastInStack ? ' is-last' : ''}`} aria-hidden="true" />
      )}

      <button
        type="button"
        className="claude-mem-header"
        onClick={() => !pres.isRunning && setExpanded((prev) => !prev)}
        disabled={pres.isRunning}
        aria-expanded={expanded}
      >
        <span className={`claude-mem-icon-wrap kind-${pres.kind}`}>
          <pres.Icon />
        </span>

        <span className="claude-mem-header-copy">
          <span className={`claude-mem-title${pres.isRunning ? ' claude-mem-shimmer' : ''}`}>
            {pres.title}
          </span>
          {pres.subtitle && !expanded && (
            <span className="claude-mem-inline-preview">{pres.subtitle}</span>
          )}
        </span>

        {!pres.isRunning && (
          <span className="claude-mem-header-right">
            {isSearch && action?.durationMs ? (
              <span className="claude-mem-latency">{action.durationMs}ms</span>
            ) : null}
            {!isSearch && action?.category && !action?.undone ? (
              <span className="claude-mem-cat-chip">{action.category}</span>
            ) : null}
            <IconChevron open={expanded} />
          </span>
        )}
      </button>

      {!pres.isRunning && (
        <div className={`claude-mem-drawer${expanded ? ' open' : ''}`}>
          <div className="claude-mem-drawer-inner">
            <div className="claude-mem-body">
              {/* Tool provenance meta bar (Anthropic XAI pattern) */}
              <div className="claude-mem-meta-row">
                <code className="claude-mem-tool-tag">{pres.tool}</code>
                {isSearch ? (
                  <>
                    {action?.query ? (
                      <span className="claude-mem-meta-query">“{clipInline(action.query, 64)}”</span>
                    ) : null}
                    {action?.totalSessions ? (
                      <span className="claude-mem-meta-stat">
                        {isEn
                          ? `${action.totalSessions} chats scanned`
                          : `${action.totalSessions} sesi dipindai`}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <>
                    {pres.operation ? (
                      <code className="claude-mem-op-tag">{pres.operation}</code>
                    ) : null}
                    {virtualPath ? (
                      <code className="claude-mem-path-tag">{virtualPath}</code>
                    ) : null}
                    {action?.category ? (
                      <span className="claude-mem-meta-stat">{action.category}</span>
                    ) : null}
                  </>
                )}
              </div>

              {/* SEARCH MEMORY BODY: Clickable Past-Chat Citation List */}
              {isSearch ? (
                matches.length > 0 ? (
                  <div className="claude-mem-matches-list">
                    {matches.map((m, idx) => {
                      const clickable = Boolean(m?.sessionId && typeof onOpenPastSession === 'function');
                      const Tag = clickable ? 'button' : 'div';
                      return (
                        <Tag
                          key={`${m.sessionId || 'mem'}_${idx}`}
                          {...(clickable
                            ? {
                                type: 'button',
                                onClick: (e) => {
                                  e.stopPropagation();
                                  onOpenPastSession(m.sessionId);
                                }
                              }
                            : {})}
                          className={`claude-mem-match-row${clickable ? ' is-clickable' : ''}`}
                        >
                          <div className="claude-mem-match-top">
                            <span className="claude-mem-match-title-wrap">
                              <IconChatBubble />
                              <span className="claude-mem-match-title">
                                {m.title || (isEn ? 'Past chat' : 'Obrolan lama')}
                              </span>
                            </span>
                            <span className="claude-mem-match-right">
                              {m.dateWib ? <span className="claude-mem-match-date">{m.dateWib}</span> : null}
                              {clickable ? (
                                <span className="claude-mem-jump" title={isEn ? 'Open past chat' : 'Buka obrolan ini'}>
                                  <IconArrowUpRight />
                                </span>
                              ) : null}
                            </span>
                          </div>
                          {m.userSnippet ? (
                            <p className="claude-mem-match-excerpt">
                              {renderHighlightedText(clipInline(m.userSnippet, 145), action?.query)}
                            </p>
                          ) : null}
                          {m.aiSnippet ? (
                            <p className="claude-mem-match-excerpt is-ai">
                              ↳ {renderHighlightedText(clipInline(m.aiSnippet, 130), action?.query)}
                            </p>
                          ) : null}
                        </Tag>
                      );
                    })}
                  </div>
                ) : (
                  <div className="claude-mem-empty">
                    {action?.snippet
                      ? clipInline(action.snippet, 180)
                      : (isEn
                        ? 'No closely matching past sessions found in archive.'
                        : 'Tidak ditemukan obrolan lama yang cocok di arsip akun.')}
                  </div>
                )
              ) : (
                /* WRITE / UPDATE / DELETE MEMORY BODY: Claude Diff Block */
                <div className="claude-mem-diff-box">
                  {(pres.kind === 'update' || pres.kind === 'delete') && (action?.previousContent || (pres.kind === 'delete' && (action?.content || action?.detail))) && (
                    <div className="claude-mem-diff-line is-del">
                      <span className="claude-mem-diff-sign" aria-hidden="true">−</span>
                      <span className="claude-mem-diff-text">
                        {action.previousContent || action.content || action.detail}
                      </span>
                    </div>
                  )}
                  {(pres.kind === 'save' || pres.kind === 'update' || pres.kind === 'undone') && (action?.content || action?.detail) && (
                    <div className={`claude-mem-diff-line${pres.kind === 'undone' ? ' is-del' : ' is-add'}`}>
                      <span className="claude-mem-diff-sign" aria-hidden="true">
                        {pres.kind === 'undone' ? '−' : '+'}
                      </span>
                      <span className="claude-mem-diff-text">
                        {action.content || action.detail}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Footer Actions (Copy + Claude "Manage memory" + "Undo") */}
              <div className="claude-mem-footer">
                {(matches.length > 0 || action?.content || action?.detail) && (
                  <button
                    type="button"
                    className={`claude-mem-footer-btn${copied ? ' is-copied' : ''}`}
                    onClick={handleCopy}
                  >
                    {copied ? <IconCheck /> : <IconCopy />}
                    <span>{copied ? (isEn ? 'Copied' : 'Disalin') : (isEn ? 'Copy' : 'Salin')}</span>
                  </button>
                )}
                {typeof onOpenGlobalMemory === 'function' && (
                  <button type="button" className="claude-mem-footer-btn" onClick={handleOpenMemoryHub}>
                    <IconSliders />
                    <span>{isEn ? 'Manage memory' : 'Kelola memori'}</span>
                  </button>
                )}
                {canUndo && (
                  <button
                    type="button"
                    className="claude-mem-footer-btn is-undo"
                    onClick={handleUndo}
                    disabled={undoBusy}
                  >
                    <IconUndo />
                    <span>{undoBusy ? (isEn ? 'Undoing…' : 'Mengurungkan…') : (isEn ? 'Undo' : 'Urungkan')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const ClaudeMemoryActivityGroup = ({
  memoryActions = [],
  isRecallingMemory = false,
  memoryRecallQuery = '',
  userLanguage = 'id',
  onOpenPastSession,
  onOpenGlobalMemory,
  onUndoMemoryAction
}) => {
  const safeActions = Array.isArray(memoryActions) ? memoryActions : [];
  const hasRunningRecallInList = safeActions.some(
    (a) => a && (a.type === 'recall' || a.type === 'search') && a.status === 'running'
  );

  const items = [...safeActions];
  if (isRecallingMemory && !hasRunningRecallInList) {
    items.push({
      id: `live_recall_${memoryRecallQuery || 'pending'}`,
      type: 'recall',
      tool: 'conversation_search',
      status: 'running',
      query: memoryRecallQuery || ''
    });
  }

  if (items.length === 0) return null;

  const isStacked = items.length > 1;

  return (
    <div
      className={`claude-mem-group${isStacked ? ' is-multi' : ''}`}
      role="region"
      aria-label={userLanguage === 'en' ? 'Memory activity' : 'Aktivitas memori AI'}
    >
      {items.map((action, idx) => (
        <ClaudeMemoryCardItem
          key={action.id || `mem_step_${idx}`}
          action={action}
          userLanguage={userLanguage}
          isStacked={isStacked}
          isLastInStack={idx === items.length - 1}
          onOpenPastSession={onOpenPastSession}
          onOpenGlobalMemory={onOpenGlobalMemory}
          onUndoMemoryAction={onUndoMemoryAction}
        />
      ))}
    </div>
  );
};

export default ClaudeMemoryActivityGroup;

