import React, { useState, useEffect, useMemo } from 'react';
import { API_BASE_URL } from '../apiConfig';
import { downloadText } from '../services/universalDownloadService';
import { memoryService } from '../services/memoryService';
import './GlobalMemorySettings.css';

const CATEGORY_OPTIONS = [
  { id: 'all', label: 'Semua', file: '/memories/*' },
  { id: 'profil', label: 'Profil', file: '/memories/profil.md' },
  { id: 'proyek', label: 'Proyek', file: '/memories/proyek.md' },
  { id: 'pekerjaan', label: 'Pekerjaan', file: '/memories/pekerjaan.md' },
  { id: 'preferensi', label: 'Preferensi', file: '/memories/preferensi.md' },
  { id: 'catatan', label: 'Catatan', file: '/memories/catatan.md' }
];

/**
 * GlobalMemorySettings — Authentic Claude Memory Hub (`memory_20250818` + `memory_user_edits` + "Dreaming")
 *  - Tab 1: Structured virtual `/memories/*.md` topic entries with inline Add / Edit / Delete & Dreaming consolidation
 *  - Tab 2: Free-text Global Profile summary & `.txt` export backup
 */
export default function GlobalMemorySettings({ isOpen, onClose, isAuthenticated, isGuest, userLanguage: propLanguage }) {
  const userLanguage = propLanguage || (typeof window !== 'undefined' ? (window.__DEEPERNOVA_CURRENT_LANG__ || localStorage.getItem('deepernova_language')) : 'id') || 'id';
  const isEn = userLanguage === 'en';

  const [activeTab, setActiveTab] = useState('structured'); // 'structured' | 'profile'
  const [memory, setMemory] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isConsolidating, setIsConsolidating] = useState(false);
  const [consolidateBanner, setConsolidateBanner] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [messageCount, setMessageCount] = useState(0);
  const [error, setError] = useState(null);

  // Structured Claude /memories Hub state
  const [hubStats, setHubStats] = useState({ totalSessions: 0, totalMessages: 0, ftsIndexed: 0, totalFacts: 0, noisyFacts: 0 });
  const [hubFacts, setHubFacts] = useState([]);
  const [hubFilter, setHubFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [newFactText, setNewFactText] = useState('');
  const [newFactCat, setNewFactCat] = useState('preferensi');
  const [editingFactId, setEditingFactId] = useState(null);
  const [editingFactText, setEditingFactText] = useState('');
  const [editingFactCat, setEditingFactCat] = useState('preferensi');
  const [factBusyId, setFactBusyId] = useState(null);

  const loadLocalFactsFallback = () => {
    const localItems = (memoryService.memories || [])
      .filter((m) => m && m.content && m.type !== 'file_content' && m.type !== 'summary')
      .map((m) => ({
        id: m.id,
        content: m.content,
        category: m.type || 'preferensi',
        path: `/memories/${String(m.type || 'preferensi').toLowerCase()}.md`,
        dateWib: m.timestamp ? new Date(m.timestamp).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '',
        isLocal: true
      }));
    setHubFacts(localItems);
    const sum = memoryService.getSummary();
    setHubStats({
      totalSessions: sum.totalIndexedSessions || 0,
      totalMessages: 0,
      ftsIndexed: 0,
      totalFacts: localItems.length,
      noisyFacts: 0
    });
  };

  const loadMemory = async () => {
    try {
      setError(null);
      const summary = memoryService.getSummary();
      const localReadable = memoryService.exportReadableMemoryText();

      if (isGuest || !isAuthenticated) {
        setMemory(localReadable || '');
        setLastUpdated(memoryService.getLastUpdatedTimestamp());
        setMessageCount(summary.totalIndexedSessions || 0);
        loadLocalFactsFallback();
        return;
      }

      const [globalRes, hubRes] = await Promise.allSettled([
        fetch(`${API_BASE_URL}/api/memory/global`, { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_BASE_URL}/api/memory/hub`, { credentials: 'include' }).then((r) => (r.ok ? r.json() : null))
      ]);

      if (hubRes.status === 'fulfilled' && hubRes.value?.success) {
        setHubStats(hubRes.value.stats || {});
        setHubFacts(Array.isArray(hubRes.value.facts) ? hubRes.value.facts : []);
        if (hubRes.value.lastUpdatedAt) setLastUpdated(hubRes.value.lastUpdatedAt);
        setMessageCount(hubRes.value.stats?.totalSessions || summary.totalIndexedSessions || 0);
      } else {
        loadLocalFactsFallback();
      }

      if (globalRes.status === 'fulfilled' && globalRes.value) {
        const data = globalRes.value;
        if (data.globalMemory && String(data.globalMemory).trim()) {
          memoryService.mergeReadableMemoryLines(data.globalMemory);
        }
        setMemory(memoryService.exportReadableMemoryText() || data.globalMemory || '');
        setLastUpdated(data.lastUpdatedAt || memoryService.getLastUpdatedTimestamp());
        if (!hubRes.value?.stats?.totalSessions) {
          setMessageCount(Math.max(data.messageCount || 0, summary.totalIndexedSessions || 0));
        }
        return;
      }

      setMemory(localReadable || '');
      setLastUpdated(memoryService.getLastUpdatedTimestamp());
    } catch (_err) {
      const summary = memoryService.getSummary();
      setMemory(memoryService.exportReadableMemoryText() || '');
      setLastUpdated(memoryService.getLastUpdatedTimestamp());
      setMessageCount(summary.totalIndexedSessions || 0);
      loadLocalFactsFallback();
    }
  };

  const filteredFacts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return hubFacts.filter((f) => {
      if (hubFilter !== 'all' && f.category !== hubFilter) return false;
      if (q && !`${f.content} ${f.category} ${f.path}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [hubFacts, hubFilter, searchTerm]);

  const categoryCounts = useMemo(() => {
    const map = { all: hubFacts.length };
    for (const f of hubFacts) {
      map[f.category] = (map[f.category] || 0) + 1;
    }
    return map;
  }, [hubFacts]);

  const handleAddFact = async (e) => {
    e?.preventDefault();
    const text = newFactText.trim();
    if (text.length < 3) return;
    setError(null);
    setFactBusyId('__new__');
    try {
      if (!isGuest && isAuthenticated) {
        const res = await fetch(`${API_BASE_URL}/api/memory/facts`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ category: newFactCat, content: text })
        });
        const data = await res.json();
        if (!res.ok || !data?.fact) throw new Error(data?.error || 'Gagal menyimpan memori.');
        setHubFacts((prev) => [data.fact, ...prev]);
        setHubStats((s) => ({ ...s, totalFacts: (s.totalFacts || 0) + 1 }));
      } else {
        const added = memoryService.addMemory({ type: newFactCat, content: text, weight: 0.96 });
        if (added) loadLocalFactsFallback();
      }
      memoryService.addMemory({ type: newFactCat, content: text, weight: 0.95 });
      setNewFactText('');
    } catch (err) {
      setError(err.message);
    } finally {
      setFactBusyId(null);
    }
  };

  const handleSaveFactEdit = async (fact) => {
    const text = editingFactText.trim();
    if (!fact || text.length < 3) return;
    setFactBusyId(fact.id);
    setError(null);
    try {
      if (!isGuest && isAuthenticated && !fact.isLocal) {
        const res = await fetch(`${API_BASE_URL}/api/memory/fact/${encodeURIComponent(fact.id)}`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: text, category: editingFactCat })
        });
        const data = await res.json();
        if (!res.ok || !data?.fact) throw new Error(data?.error || 'Gagal memperbarui memori.');
        setHubFacts((prev) => prev.map((f) => (f.id === fact.id ? { ...f, ...data.fact } : f)));
      } else {
        memoryService.updateMemory(fact.content, text, editingFactCat);
        loadLocalFactsFallback();
      }
      setEditingFactId(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setFactBusyId(null);
    }
  };

  const handleDeleteFact = async (fact) => {
    if (!fact) return;
    setFactBusyId(fact.id);
    setError(null);
    try {
      if (!isGuest && isAuthenticated && !fact.isLocal) {
        const res = await fetch(`${API_BASE_URL}/api/memory/fact/${encodeURIComponent(fact.id)}`, {
          method: 'DELETE',
          credentials: 'include'
        });
        if (!res.ok) throw new Error('Gagal menghapus memori.');
      } else {
        memoryService.deleteMemory(fact.content);
      }
      setHubFacts((prev) => prev.filter((f) => f.id !== fact.id));
      setHubStats((s) => ({ ...s, totalFacts: Math.max(0, (s.totalFacts || 1) - 1) }));
    } catch (err) {
      setError(err.message);
    } finally {
      setFactBusyId(null);
    }
  };

  const handleConsolidate = async () => {
    if (isGuest || !isAuthenticated) return;
    setIsConsolidating(true);
    setConsolidateBanner(null);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/memory/consolidate`, {
        method: 'POST',
        credentials: 'include'
      });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Gagal mengonsolidasi memori.');
      if (data.hub) {
        setHubStats(data.hub.stats || {});
        setHubFacts(Array.isArray(data.hub.facts) ? data.hub.facts : []);
      }
      setConsolidateBanner(data.report);
    } catch (err) {
      setError(err.message);
    } finally {
      setIsConsolidating(false);
    }
  };

  const handleSave = async () => {
    try {
      setIsSaving(true);
      setError(null);
      memoryService.importReadableMemoryText(memory);
      const normalizedText = memoryService.exportReadableMemoryText() || memory;
      const nowIso = new Date().toISOString();

      if (!isGuest && isAuthenticated) {
        try {
          const res = await fetch(`${API_BASE_URL}/api/memory/global`, {
            method: 'PUT',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ globalMemory: normalizedText })
          });
          if (res.ok) {
            const data = await res.json();
            setLastUpdated(data.lastUpdatedAt || nowIso);
          } else {
            setLastUpdated(nowIso);
          }
        } catch (_apiErr) {
          setLastUpdated(nowIso);
        }
      } else {
        setLastUpdated(nowIso);
      }

      setMemory(normalizedText);
      setIsEditing(false);
    } catch (err) {
      setError(err.message);
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = () => {
    loadMemory();
    setIsEditing(false);
    setError(null);
  };

  const handleDelete = async () => {
    if (!window.confirm(userLanguage === 'zh' ? '确定清除所有 AI 微调与长期记忆吗？' : isEn ? 'Delete all AI fine-tune memory? This resets your global profile.' : 'Hapus semua Fine-Tune & Memori profil AI ini?')) {
      return;
    }

    try {
      setIsDeleting(true);
      setError(null);
      if (isGuest || !isAuthenticated) {
        memoryService.clearMemories();
        setMemory('');
        setHubFacts([]);
        setLastUpdated(null);
        setMessageCount(0);
        setIsEditing(false);
        return;
      }

      const res = await fetch(`${API_BASE_URL}/api/memory/global`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' }
      });
      if (!res.ok) throw new Error(`Gagal menghapus memori: ${res.status}`);

      const data = await res.json();
      memoryService.clearMemories();
      setMemory(data.globalMemory || '');
      setLastUpdated(data.lastUpdatedAt);
      setMessageCount(data.messageCount || 0);
      setIsEditing(false);
    } catch (err) {
      setError(err.message);
      setMemory('');
      setIsEditing(false);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportTxt = () => {
    const structuredBlock = hubFacts.length > 0
      ? hubFacts.map((f) => `- [${f.path || `/memories/${f.category}.md`}] ${f.content}`).join('\n')
      : '';
    const combined = [memory?.trim(), structuredBlock].filter(Boolean).join('\n\n');
    if (!combined) {
      alert(isEn ? 'No AI memory to download yet.' : 'Belum ada pengetahuan / memori untuk diunduh.');
      return;
    }
    const header = `=================================================\nDEEPERNOVA AI - CLAUDE MEMORY HUB EXPORT\n=================================================\nTanggal Export : ${new Date().toLocaleString('id-ID')}\nSesi Terindeks : ${hubStats.totalSessions || messageCount}\nPesan FTS5     : ${hubStats.ftsIndexed || 0}\nFakta Aktif    : ${hubStats.totalFacts || hubFacts.length}\nDiperbarui     : ${formatDate(lastUpdated)}\n=================================================\n\n`;
    downloadText(header + combined, `Deepernova_AI_Memory_${new Date().toISOString().slice(0, 10)}.txt`, 'text/plain;charset=utf-8');
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return 'Belum ada';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return String(dateStr).slice(0, 16);
    return date.toLocaleDateString('id-ID', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  useEffect(() => {
    if (isOpen) {
      setConsolidateBanner(null);
      loadMemory();
    }
  }, [isOpen, isAuthenticated, isGuest]);

  if (!isOpen) return null;

  return (
    <div className="global-memory-modal-overlay" onClick={onClose}>
      <div className="global-memory-modal-box claude-hub-modal" onClick={(e) => e.stopPropagation()}>

        <div className="memory-modal-header">
          <div className="header-title-group">
            <span className="claude-hub-badge-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 21l-7-4.5L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                <path d="M12 7.5v5" />
                <path d="M9.5 10h5" />
              </svg>
            </span>
            <div>
              <h2>{isEn ? 'Memory & Past Chats' : 'Memori & Arsip AI'}</h2>
              <p className="subtitle">
                {isEn
                  ? 'Virtual /memories store • FTS5 cross-session recall'
                  : 'Sistem /memories ala Claude • Pencarian FTS5 lintas sesi'}
              </p>
            </div>
          </div>
          <button className="memory-modal-close-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {/* Claude Memory Hub Tabs */}
        <div className="claude-hub-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'structured'}
            className={`claude-hub-tab${activeTab === 'structured' ? ' active' : ''}`}
            onClick={() => setActiveTab('structured')}
          >
            <span>/memories</span>
            <span className="claude-hub-tab-count">{hubStats.totalFacts || hubFacts.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'profile'}
            className={`claude-hub-tab${activeTab === 'profile' ? ' active' : ''}`}
            onClick={() => setActiveTab('profile')}
          >
            <span>{isEn ? 'Profile Summary' : 'Ringkasan Profil'}</span>
          </button>
        </div>

        {error && <div className="memory-error-banner">⚠️ {error}</div>}

        {consolidateBanner && (
          <div className="claude-hub-dream-banner">
            ✨ {isEn
              ? `Consolidated in ${consolidateBanner.durationMs}ms: removed ${consolidateBanner.removedCount} duplicates/noise, kept ${consolidateBanner.keptCount} clean facts.`
              : `Konsolidasi ("Dreaming") selesai dalam ${consolidateBanner.durationMs}ms: ${consolidateBanner.removedCount} duplikat/noise dibersihkan, ${consolidateBanner.keptCount} fakta bersih disimpan.`}
          </div>
        )}

        <div className="memory-modal-scroll-body">
          {/* Live SQLite FTS5 Index Stats */}
          <div className="memory-stats-chips">
            <div className="stat-chip">
              <span className="chip-label">{isEn ? 'Chats indexed:' : 'Sesi FTS5:'}</span>
              <span className="chip-val">{hubStats.totalSessions || messageCount}</span>
            </div>
            <div className="stat-chip">
              <span className="chip-label">{isEn ? 'Messages:' : 'Pesan terindeks:'}</span>
              <span className="chip-val">{hubStats.ftsIndexed || hubStats.totalMessages || 0}</span>
            </div>
            <div className="stat-chip">
              <span className="chip-label">{isEn ? 'Active facts:' : 'Fakta aktif:'}</span>
              <span className="chip-val">{hubStats.totalFacts || hubFacts.length}</span>
            </div>
            <div className="stat-chip">
              <span className="chip-label">{isEn ? 'Updated:' : 'Diperbarui:'}</span>
              <span className="chip-val">{formatDate(lastUpdated)}</span>
            </div>
          </div>

          {activeTab === 'structured' ? (
            <div className="claude-hub-structured">
              {/* Quick Add Memory Form (`memory_user_edits` create) */}
              <form className="claude-hub-add-form" onSubmit={handleAddFact}>
                <select
                  value={newFactCat}
                  onChange={(e) => setNewFactCat(e.target.value)}
                  className="claude-hub-select"
                  aria-label="Category"
                >
                  {CATEGORY_OPTIONS.filter((c) => c.id !== 'all').map((c) => (
                    <option key={c.id} value={c.id}>{c.file}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newFactText}
                  onChange={(e) => setNewFactText(e.target.value)}
                  placeholder={isEn ? 'Add a durable fact, preference, or project note…' : 'Tambah fakta baru, preferensi, atau catatan proyek…'}
                  className="claude-hub-input"
                />
                <button
                  type="submit"
                  className="claude-hub-add-btn"
                  disabled={factBusyId === '__new__' || newFactText.trim().length < 3}
                >
                  {factBusyId === '__new__' ? '…' : (isEn ? '+ Add' : '+ Tambah')}
                </button>
              </form>

              {/* Virtual /memories Filter Bar + Search + Dreaming Cleanup */}
              <div className="claude-hub-toolbar">
                <div className="claude-hub-pills">
                  {CATEGORY_OPTIONS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`claude-hub-pill${hubFilter === c.id ? ' active' : ''}`}
                      onClick={() => setHubFilter(c.id)}
                    >
                      {c.id === 'all' ? c.label : `${c.id}.md`}
                      <span className="pill-cnt">{categoryCounts[c.id] || 0}</span>
                    </button>
                  ))}
                </div>
                <div className="claude-hub-toolbar-right">
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={isEn ? 'Filter memories…' : 'Cari memori…'}
                    className="claude-hub-search"
                  />
                  {!isGuest && isAuthenticated && (
                    <button
                      type="button"
                      className="claude-hub-dream-btn"
                      onClick={handleConsolidate}
                      disabled={isConsolidating}
                      title={isEn ? 'Deduplicate & remove noisy memory logs' : 'Rapikan, hapus duplikat & log lama'}
                    >
                      {isConsolidating ? (isEn ? 'Cleaning…' : 'Merapikan…') : (isEn ? '✨ Consolidate' : '✨ Rapikan')}
                    </button>
                  )}
                </div>
              </div>

              {/* Memory Fact Cards */}
              <div className="claude-hub-list">
                {filteredFacts.length === 0 ? (
                  <div className="empty-memory-box">
                    <p>{isEn ? 'No saved memories match this filter yet.' : 'Belum ada catatan memori yang cocok dengan filter ini.'}</p>
                  </div>
                ) : (
                  filteredFacts.map((fact) => {
                    const isEditingRow = editingFactId === fact.id;
                    const busy = factBusyId === fact.id;
                    return (
                      <div key={fact.id} className={`claude-hub-fact-card${fact.isNoisy ? ' is-noisy' : ''}`}>
                        <div className="claude-hub-fact-meta">
                          <code className="claude-mem-path-tag">{fact.path || `/memories/${fact.category}.md`}</code>
                          {fact.dateWib && <span className="claude-hub-fact-date">{fact.dateWib}</span>}
                          {fact.isNoisy && <span className="claude-hub-noise-badge">duplikat/log</span>}
                        </div>

                        {isEditingRow ? (
                          <div className="claude-hub-fact-edit">
                            <select
                              value={editingFactCat}
                              onChange={(e) => setEditingFactCat(e.target.value)}
                              className="claude-hub-select"
                            >
                              {CATEGORY_OPTIONS.filter((c) => c.id !== 'all').map((c) => (
                                <option key={c.id} value={c.id}>{c.id}</option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={editingFactText}
                              onChange={(e) => setEditingFactText(e.target.value)}
                              className="claude-hub-input"
                              autoFocus
                            />
                            <button type="button" className="claude-hub-row-btn is-save" disabled={busy} onClick={() => handleSaveFactEdit(fact)}>
                              {isEn ? 'Save' : 'Simpan'}
                            </button>
                            <button type="button" className="claude-hub-row-btn" onClick={() => setEditingFactId(null)}>
                              {isEn ? 'Cancel' : 'Batal'}
                            </button>
                          </div>
                        ) : (
                          <div className="claude-hub-fact-body">
                            <p className="claude-hub-fact-text">{fact.content}</p>
                            <div className="claude-hub-fact-actions">
                              <button
                                type="button"
                                className="claude-hub-row-btn"
                                disabled={busy}
                                onClick={() => {
                                  setEditingFactId(fact.id);
                                  setEditingFactText(fact.content);
                                  setEditingFactCat(fact.category || 'preferensi');
                                }}
                              >
                                {isEn ? 'Edit' : 'Edit'}
                              </button>
                              <button
                                type="button"
                                className="claude-hub-row-btn is-del"
                                disabled={busy}
                                onClick={() => handleDeleteFact(fact)}
                              >
                                {isEn ? 'Delete' : 'Hapus'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div className="memory-editor-section">
              <div className="editor-label-bar">
                <span>{isEditing ? (isEn ? '✏️ Profile Editing Mode' : '✏️ Mode Edit Ringkasan Profil') : (isEn ? '📖 Active Global Profile' : '📖 Ringkasan Profil Global Aktif')}</span>
              </div>

              {isEditing ? (
                <textarea
                  value={memory}
                  onChange={(e) => setMemory(e.target.value)}
                  placeholder={isEn ? 'Write custom behavioral instructions, preferences, or facts...' : 'Tuliskan instruksi perilaku, aturan khusus, fakta penting, atau gaya bahasa...'}
                  className="memory-custom-textarea"
                  rows={8}
                />
              ) : (
                <div className="memory-custom-display">
                  {memory ? (
                    <pre className="memory-pre-text">{memory}</pre>
                  ) : (
                    <div className="empty-memory-box">
                      <p>{isEn ? <>No global profile summary yet. Click <strong>Edit</strong> or add entries in the <code>/memories</code> tab.</> : <>Belum ada ringkasan profil global. Klik <strong>Edit</strong> atau tambahkan catatan di tab <code>/memories</code>.</>}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Fixed Footer */}
        <div className="memory-modal-footer">
          <div className="footer-left-actions">
            <button
              type="button"
              className="memory-action-btn btn-export"
              onClick={handleExportTxt}
              title={isEn ? 'Export memories as TXT' : 'Unduh memori ke berkas .txt'}
            >
              ⬇️ TXT
            </button>
            {activeTab === 'profile' && !isEditing && (
              <button
                type="button"
                className="memory-action-btn btn-danger"
                onClick={handleDelete}
                disabled={isDeleting}
              >
                {isDeleting ? '…' : (isEn ? 'Clear Profile' : 'Kosongkan')}
              </button>
            )}
          </div>
          <div className="footer-right-actions">
            {activeTab === 'profile' ? (
              isEditing ? (
                <>
                  <button type="button" className="memory-action-btn btn-secondary" onClick={handleReset} disabled={isSaving}>
                    {isEn ? 'Cancel' : 'Batal'}
                  </button>
                  <button type="button" className="memory-action-btn btn-primary" onClick={handleSave} disabled={isSaving}>
                    {isSaving ? '…' : (isEn ? 'Save Profile' : 'Simpan Profil')}
                  </button>
                </>
              ) : (
                <button type="button" className="memory-action-btn btn-primary" onClick={() => setIsEditing(true)}>
                  {isEn ? 'Edit Profile' : 'Edit Profil'}
                </button>
              )
            ) : (
              <button type="button" className="memory-action-btn btn-primary" onClick={onClose}>
                {isEn ? 'Done' : 'Selesai'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
