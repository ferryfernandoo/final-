import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { API_BASE_URL } from '../apiConfig';
import { getDeviceId } from '../services/realtimeSyncService';
import { registerBackHandler } from '../services/mobileNavigationService';
import './OfficeAgent.css';

const OFFICE_MODELS = [
  { id: 'nemotron-3.5-lightning', label: 'Nemotron 3.5 Lightning', badge: 'Fast Agent' },
  { id: 'llama-3.3-70b', label: 'Llama 3.3 70B Turbo', badge: 'Turbo' },
  { id: 'gpt-oss-120b', label: 'GPT-OSS 120B', badge: '120B' },
  { id: 'mistral-small-3.2-24b', label: 'Mistral Small 3.2 24B', badge: '24B' },
  { id: 'llm7-turbo', label: 'Turbo Peak Flash', badge: 'Multi-Pool' },
  { id: 'qwen3.8-27b', label: 'Qwen 3.8 27B', badge: 'Gen 3.8' },
  { id: 'free-router', label: 'FreeRouter Auto', badge: 'Auto' }
];

const QUICK_WORKFLOWS = [
  {
    id: 'canva_ig',
    badge: 'Multi-Bot + Approval',
    title: 'Canva Poster 1080×1350 -> IG Approval',
    prompt: 'Koordinasikan tim: minta Canva Creative Lead merancang poster Instagram 1080x1350 bertema AI Productivity untuk UMKM Indonesia dengan render_visual_poster, lalu delegasikan ke Social & Growth Ops untuk menulis caption & mengajukan Approval Gate instagram.publish_post.'
  },
  {
    id: 'trend_brief',
    badge: 'Live Search + File',
    title: 'Riset Tren + Campaign Brief (.md)',
    prompt: 'Lakukan web_search mengenai tren marketing digital & AI tools terbaru minggu ini, simpan ringkasan riset lengkap ke shared workspace file `reports/weekly-trend-brief.md`, dan rangkum 3 ide konten paling potensial.'
  },
  {
    id: 'ig_check',
    badge: 'Instagram Graph API',
    title: 'Audit Akun IG & Kuota 50/Hari',
    prompt: 'Periksa status koneksi akun Instagram Graph API (instagram.get_account) dan daftar desain Canva Connect (canva.list_designs) jika terhubung, lalu tampilkan status kesiapan workspace saat ini.'
  }
];

function formatTimeShort(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('id-ID', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '—';
  }
}

function getBotInitials(name = 'B') {
  return String(name || 'B')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'OA';
}

export default function OfficeAgent({
  user,
  userLanguage = 'id',
  onNavigate
}) {
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [activeTab, setActiveTab] = useState('command'); // command | routines | vault | memory | audit
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Core state from backend SQLite
  const [ownerKey, setOwnerKey] = useState('');
  const [workspaceScope, setWorkspaceScope] = useState('');
  const [bots, setBots] = useState([]);
  const [activeBotId, setActiveBotId] = useState('');
  const [memoriesByBot, setMemoriesByBot] = useState({});
  const [messagesByBot, setMessagesByBot] = useState({});
  const [bridgeMessages, setBridgeMessages] = useState([]);
  const [routines, setRoutines] = useState([]);
  const [connections, setConnections] = useState([]);
  const [mcpServers, setMcpServers] = useState([]);
  const [skills, setSkills] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [workspaceFiles, setWorkspaceFiles] = useState([]);

  // Composer & execution state
  const [promptInput, setPromptInput] = useState('');
  const [selectedModel, setSelectedModel] = useState('nemotron-3.5-lightning');
  const [runningBotId, setRunningBotId] = useState('');
  const [runningRoutineId, setRunningRoutineId] = useState('');

  // Inline modal / creator states
  const [showHireModal, setShowHireModal] = useState(false);
  const [newBotForm, setNewBotForm] = useState({
    name: '',
    role: '',
    accentColor: '#10b981',
    model: 'nemotron-3.5-lightning',
    systemRules: ''
  });

  const [newRoutineForm, setNewRoutineForm] = useState({
    botId: '',
    name: '',
    prompt: '',
    scheduleType: 'daily',
    scheduleExpr: 'daily:09:00',
    timezone: 'Asia/Jakarta',
    approvalRequired: true
  });

  const [newConnForm, setNewConnForm] = useState({
    provider: 'instagram',
    label: '',
    igUserId: '',
    accessToken: '',
    refreshToken: '',
    scopes: 'instagram_basic,instagram_content_publish,pages_show_list'
  });

  const [newMcpForm, setNewMcpForm] = useState({
    name: '',
    transport: 'streamable_http',
    endpoint: '',
    authHeader: ''
  });

  const [newMemForm, setNewMemForm] = useState({
    kind: 'rule',
    content: '',
    pinned: true
  });

  const [skillBuilder, setSkillBuilder] = useState({
    name: '',
    triggerPhrase: '',
    steps: [
      { actor: 'Chief of Staff', action: 'web_search', detail: 'Riset topik dan sudut pandang terbaik' },
      { actor: 'Canva Creative Lead', action: 'render_visual_poster', detail: 'Buat poster visual 1080x1350' },
      { actor: 'Social & Growth Ops', action: 'instagram.publish_post', detail: 'Ajukan Approval Gate untuk publish Instagram' }
    ]
  });

  const [editingApproval, setEditingApproval] = useState(null);
  const [editedCaption, setEditedCaption] = useState('');
  const [testResults, setTestResults] = useState({});
  const [previewMediaPath, setPreviewMediaPath] = useState('');

  const messagesEndRef = useRef(null);

  const apiHeaders = useMemo(() => ({
    'Content-Type': 'application/json',
    'x-device-id': getDeviceId(),
    ...(user?.id ? { 'x-office-owner': String(user.id) } : {})
  }), [user?.id]);

  const showToast = useCallback((msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? '' : prev)), 3600);
  }, []);

  const loadBootstrap = useCallback(async (preferredBotId = '') => {
    try {
      const q = preferredBotId ? `?botId=${encodeURIComponent(preferredBotId)}` : '';
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/bootstrap${q}`, {
        credentials: 'include',
        headers: {
          'x-device-id': getDeviceId(),
          ...(user?.id ? { 'x-office-owner': String(user.id) } : {})
        }
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) {
        throw new Error(data.error || 'Failed to load Office Agent');
      }
      setOwnerKey(data.ownerKey || '');
      setWorkspaceScope(data.workspaceScope || '');
      setBots(data.bots || []);
      setMemoriesByBot(data.memoriesByBot || {});
      setMessagesByBot(data.messagesByBot || {});
      setBridgeMessages(data.bridgeMessages || []);
      setRoutines(data.routines || []);
      setConnections(data.connections || []);
      setMcpServers(data.mcpServers || []);
      setSkills(data.skills || []);
      setApprovals(data.approvals || []);
      setAuditLogs(data.auditLogs || []);
      setWorkspaceFiles(data.workspaceFiles || []);

      setActiveBotId((prev) => {
        const candidate = preferredBotId || prev || data.activeBotId || data.bots?.[0]?.id || '';
        return (data.bots || []).some((b) => b.id === candidate) ? candidate : (data.bots?.[0]?.id || '');
      });
      setNewRoutineForm((prev) => ({
        ...prev,
        botId: prev.botId || data.bots?.[0]?.id || ''
      }));
      setErrorBanner('');
    } catch (err) {
      setErrorBanner(err.message);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    return registerBackHandler(() => {
      if (previewMediaPath) {
        setPreviewMediaPath('');
        return true;
      }
      if (showHireModal) {
        setShowHireModal(false);
        return true;
      }
      if (sidebarOpen) {
        setSidebarOpen(false);
        return true;
      }
      onNavigate?.('chat');
      return true;
    });
  }, [onNavigate, previewMediaPath, showHireModal, sidebarOpen]);

  const activeBot = useMemo(
    () => bots.find((b) => b.id === activeBotId) || bots[0] || null,
    [bots, activeBotId]
  );

  const activeMessages = useMemo(
    () => (activeBot ? (messagesByBot[activeBot.id] || []) : []),
    [messagesByBot, activeBot]
  );

  const activeMemories = useMemo(
    () => (activeBot ? (memoriesByBot[activeBot.id] || []) : []),
    [memoriesByBot, activeBot]
  );

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'pending'),
    [approvals]
  );

  useEffect(() => {
    if (activeTab === 'command') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeMessages.length, activeTab]);

  // --------------------------------------------------------------------------
  // HANDLERS
  // --------------------------------------------------------------------------
  const handleSendCommand = async (overridePrompt = '') => {
    const text = String(overridePrompt || promptInput).trim();
    if (!text || !activeBot || runningBotId) return;

    if (!overridePrompt) setPromptInput('');
    setRunningBotId(activeBot.id);
    setErrorBanner('');

    // Optimistic append
    const tempUserMsg = {
      id: `tmp_${Date.now()}`,
      senderType: 'user',
      senderName: 'You',
      content: text,
      createdAt: Date.now()
    };
    setMessagesByBot((prev) => ({
      ...prev,
      [activeBot.id]: [...(prev[activeBot.id] || []), tempUserMsg]
    }));

    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/bots/${encodeURIComponent(activeBot.id)}/run`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ message: text, model: selectedModel })
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Execution failed');
      await loadBootstrap(activeBot.id);
    } catch (err) {
      setErrorBanner(err.message);
      await loadBootstrap(activeBot.id);
    } finally {
      setRunningBotId('');
    }
  };

  const handleHireBot = async (e) => {
    e.preventDefault();
    if (!newBotForm.name.trim()) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/bots`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify(newBotForm)
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed adding bot');
      setShowHireModal(false);
      setNewBotForm({ name: '', role: '', accentColor: '#10b981', model: 'nemotron-3.5-lightning', systemRules: '' });
      showToast(`Bot "${data.bot.name}" ditambahkan ke tim!`);
      await loadBootstrap(data.bot.id);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleDeleteBot = async (botId) => {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/bots/${encodeURIComponent(botId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: apiHeaders
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Cannot delete bot');
      showToast('Bot dihapus dari organisasi.');
      await loadBootstrap();
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleClearThread = async () => {
    if (!activeBot) return;
    await fetch(`${API_BASE_URL}/api/office-agent/bots/${encodeURIComponent(activeBot.id)}/messages`, {
      method: 'DELETE',
      credentials: 'include',
      headers: apiHeaders
    });
    await loadBootstrap(activeBot.id);
    showToast('Thread dibersihkan.');
  };

  const handleCreateRoutine = async (e) => {
    e.preventDefault();
    if (!newRoutineForm.name.trim() || !newRoutineForm.prompt.trim()) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/routines`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          ...newRoutineForm,
          botId: newRoutineForm.botId || activeBot?.id || bots[0]?.id
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed to create routine');
      setNewRoutineForm((p) => ({ ...p, name: '', prompt: '' }));
      showToast(`Routine "${data.routine.name}" aktif!`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleToggleRoutine = async (routine) => {
    try {
      await fetch(`${API_BASE_URL}/api/office-agent/routines/${encodeURIComponent(routine.id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ enabled: !routine.enabled })
      });
      await loadBootstrap(activeBotId);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleRunRoutineNow = async (routine) => {
    setRunningRoutineId(routine.id);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/routines/${encodeURIComponent(routine.id)}/run`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Routine execution error');
      showToast(`Routine "${routine.name}" selesai dijalankan.`);
      await loadBootstrap(routine.botId);
    } catch (err) {
      setErrorBanner(err.message);
    } finally {
      setRunningRoutineId('');
    }
  };

  const handleDeleteRoutine = async (id) => {
    await fetch(`${API_BASE_URL}/api/office-agent/routines/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: apiHeaders
    });
    await loadBootstrap(activeBotId);
  };

  const handleSaveConnection = async (e) => {
    e.preventDefault();
    if (!newConnForm.label.trim()) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/connections`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify(newConnForm)
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed saving connection');
      setNewConnForm((p) => ({ ...p, label: '', igUserId: '', accessToken: '', refreshToken: '' }));
      showToast(`Koneksi "${data.connection.label}" dienkripsi AES-256-GCM di Vault!`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleTestConnection = async (connId) => {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/connections/${encodeURIComponent(connId)}/test`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders
      });
      const data = await resp.json();
      setTestResults((p) => ({ ...p, [connId]: data }));
    } catch (err) {
      setTestResults((p) => ({ ...p, [connId]: { success: false, error: err.message } }));
    }
  };

  const handleDeleteConnection = async (id) => {
    await fetch(`${API_BASE_URL}/api/office-agent/connections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: apiHeaders
    });
    await loadBootstrap(activeBotId);
  };

  const handleAddMcpServer = async (e) => {
    e.preventDefault();
    if (!newMcpForm.name.trim() || !newMcpForm.endpoint.trim()) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/mcp`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify(newMcpForm)
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed adding MCP server');
      setNewMcpForm({ name: '', transport: 'streamable_http', endpoint: '', authHeader: '' });
      showToast(
        data.syncError
          ? `MCP tersimpan (sync warning: ${data.syncError})`
          : `MCP terhubung! ${data.toolsDiscovered || 0} tools ditemukan.`
      );
      await loadBootstrap(activeBotId);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleSyncMcp = async (id) => {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/mcp/${encodeURIComponent(id)}/sync`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Sync failed');
      showToast(`Sync MCP sukses: ${(data.tools || []).length} tools.`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleDeleteMcp = async (id) => {
    await fetch(`${API_BASE_URL}/api/office-agent/mcp/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: apiHeaders
    });
    await loadBootstrap(activeBotId);
  };

  const handleAddMemory = async (e) => {
    e.preventDefault();
    if (!activeBot || !newMemForm.content.trim()) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/bots/${encodeURIComponent(activeBot.id)}/memories`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify(newMemForm)
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Memory add failed');
      setNewMemForm((p) => ({ ...p, content: '' }));
      showToast('Memory tersimpan ke memori terisolasi bot.');
      await loadBootstrap(activeBot.id);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleDeleteMemory = async (memId) => {
    await fetch(`${API_BASE_URL}/api/office-agent/memories/${encodeURIComponent(memId)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: apiHeaders
    });
    await loadBootstrap(activeBotId);
  };

  const handleCompileSkill = async (e) => {
    e.preventDefault();
    if (!skillBuilder.name.trim()) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/skills`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          botId: activeBot?.id || '',
          name: skillBuilder.name,
          triggerPhrase: skillBuilder.triggerPhrase,
          steps: skillBuilder.steps.filter((s) => s.detail.trim())
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'Compile failed');
      setSkillBuilder((p) => ({ ...p, name: '', triggerPhrase: '' }));
      showToast(`Skill "${data.skill.name}" berhasil dikompilasi!`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  const handleRunSkillNow = (skill) => {
    setActiveTab('command');
    handleSendCommand(`Jalankan Show-a-Bot Skill "${skill.name}" sesuai langkah terstruktur berikut:\n${skill.compiledMarkdown}`);
  };

  const handleDecideApproval = async (approval, decision) => {
    try {
      const editedPayload = (editingApproval?.id === approval.id && editedCaption !== '')
        ? { caption: editedCaption }
        : null;
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/approvals/${encodeURIComponent(approval.id)}/decide`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ decision, editedPayload })
      });
      const data = await resp.json();
      setEditingApproval(null);
      setEditedCaption('');
      if (data.error) {
        setErrorBanner(data.error);
      } else {
        showToast(decision === 'approve' ? 'Aksi disetujui & dieksekusi!' : 'Aksi ditolak.');
      }
      await loadBootstrap(activeBotId);
    } catch (err) {
      setErrorBanner(err.message);
    }
  };

  // --------------------------------------------------------------------------
  // RENDER HELPERS
  // --------------------------------------------------------------------------
  const renderMessageCard = (msg) => {
    let meta = {};
    try { meta = msg.metadataJson ? JSON.parse(msg.metadataJson) : (msg.metadata || {}); } catch {}
    const isUser = msg.senderType === 'user';
    const isSystem = msg.senderType === 'system';

    return (
      <div key={msg.id} className={`oa-msg-row ${isUser ? 'is-user' : isSystem ? 'is-system' : 'is-bot'}`}>
        <div className="oa-msg-bubble">
          <div className="oa-msg-head">
            <span className="oa-msg-sender">{msg.senderName || (isUser ? 'You' : activeBot?.name)}</span>
            <div className="oa-msg-meta-pills">
              {msg.senderType === 'routine' && <span className="oa-pill oa-pill-amber">Routine Run</span>}
              {msg.senderType === 'bridge' && <span className="oa-pill oa-pill-cyan">Agent Bridge</span>}
              {meta.modelUsed && <span className="oa-pill oa-pill-muted">{meta.modelUsed}</span>}
              {meta.durationMs && <span className="oa-pill oa-pill-muted">{(meta.durationMs / 1000).toFixed(1)}s</span>}
            </div>
          </div>

          {Array.isArray(meta.bridgeEvents) && meta.bridgeEvents.length > 0 && (
            <div className="oa-trace-box">
              <div className="oa-trace-title">Inter-Bot Delegation (`agent-bridge`)</div>
              {meta.bridgeEvents.map((ev) => (
                <div key={ev.id} className="oa-bridge-item">
                  <span className="oa-bridge-route">{ev.from} -&gt; {ev.to}</span>
                  <span className="oa-bridge-task">{ev.task}</span>
                </div>
              ))}
            </div>
          )}

          {Array.isArray(meta.toolSteps) && meta.toolSteps.length > 0 && (
            <div className="oa-tool-strip">
              {meta.toolSteps.map((st) => (
                <span key={st.id} className={`oa-tool-chip is-${st.status}`}>
                  {st.name} · {st.status}
                </span>
              ))}
            </div>
          )}

          <div className="oa-msg-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content || ''}</ReactMarkdown>
          </div>

          {Array.isArray(meta.artifacts) && meta.artifacts.length > 0 && (
            <div className="oa-artifact-grid">
              {meta.artifacts.map((art, i) => {
                const fileUrl = `${API_BASE_URL}/api/office-agent/workspace/file?path=${encodeURIComponent(art.path)}&ownerKey=${encodeURIComponent(ownerKey)}`;
                const mediaUrl = art.mediaId ? `${API_BASE_URL}/api/office-agent/media/${encodeURIComponent(art.mediaId)}` : fileUrl;
                return (
                  <div key={`${art.path}_${i}`} className="oa-artifact-card">
                    {art.kind === 'image' ? (
                      <img
                        src={mediaUrl}
                        alt={art.path}
                        className="oa-artifact-thumb"
                        onClick={() => setPreviewMediaPath(mediaUrl)}
                      />
                    ) : (
                      <div className="oa-artifact-file-icon">FILE</div>
                    )}
                    <div className="oa-artifact-info">
                      <strong>{art.path}</strong>
                      <a href={`${fileUrl}&download=1`} target="_blank" rel="noreferrer">Download</a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="oa-loading-screen">
        <div className="oa-spinner" />
        <p>Initializing DeeperNova Office Agent Workspace...</p>
      </div>
    );
  }

  return (
    <div className="oa-shell">
      {/* ===== TOP EXECUTIVE BAR ===== */}
      <header className="oa-topbar">
        <div className="oa-topbar-left">
          <button
            type="button"
            className="oa-mobile-menu-btn"
            onClick={() => setSidebarOpen((s) => !s)}
            aria-label="Toggle Organization Roster"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>

          <div className="oa-brand">
            <div className="oa-brand-badge">OA</div>
            <div>
              <div className="oa-brand-title">DeeperNova Office Agent</div>
              <div className="oa-brand-sub">GrokBot-Architecture · Multi-Bot · Routines · Canva &amp; IG · MCP</div>
            </div>
          </div>
        </div>

        <div className="oa-topbar-metrics">
          <button type="button" className="oa-stat-pill" onClick={() => setActiveTab('command')}>
            <strong>{bots.length}</strong> Bots
          </button>
          <button type="button" className="oa-stat-pill" onClick={() => setActiveTab('routines')}>
            <strong>{routines.filter((r) => r.enabled).length}</strong> Active Routines
          </button>
          <button type="button" className="oa-stat-pill" onClick={() => setActiveTab('vault')}>
            <strong>{connections.length + mcpServers.length}</strong> Connectors/MCP
          </button>
          {pendingApprovals.length > 0 && (
            <button
              type="button"
              className="oa-stat-pill oa-stat-alert"
              onClick={() => setActiveTab('audit')}
            >
              <strong>{pendingApprovals.length}</strong> Approval Needed
            </button>
          )}
        </div>

        <div className="oa-topbar-nav">
          <button type="button" className="oa-nav-chip" onClick={() => onNavigate?.('chat')}>
            Chat
          </button>
          <button type="button" className="oa-nav-chip" onClick={() => onNavigate?.('agent')}>
            Codex
          </button>
          <button type="button" className="oa-nav-chip oa-nav-refresh" onClick={() => loadBootstrap(activeBotId)}>
            Sync
          </button>
        </div>
      </header>

      {(errorBanner || toastMsg) && (
        <div className={`oa-banner ${errorBanner ? 'is-error' : 'is-toast'}`}>
          <span>{errorBanner || toastMsg}</span>
          <button type="button" onClick={() => { setErrorBanner(''); setToastMsg(''); }}>Dismiss</button>
        </div>
      )}

      {/* ===== BODY SPLIT LAYOUT ===== */}
      <div className="oa-workspace">
        {/* LEFT SIDEBAR: ORGANIZATION ROSTER */}
        <aside className={`oa-sidebar ${sidebarOpen ? 'is-open' : ''}`}>
          <div className="oa-sidebar-header">
            <div>
              <h3>Organization Bots</h3>
              <span className="oa-scope-tag">Shared VM: {workspaceScope || 'office'}</span>
            </div>
            <button type="button" className="oa-hire-btn" onClick={() => setShowHireModal(true)}>
              + Hire Bot
            </button>
          </div>

          <div className="oa-bot-list">
            {bots.map((b) => {
              const isSelected = activeBot?.id === b.id;
              return (
                <div
                  key={b.id}
                  className={`oa-bot-card ${isSelected ? 'is-active' : ''}`}
                  onClick={() => {
                    setActiveBotId(b.id);
                    setActiveTab('command');
                    setSidebarOpen(false);
                  }}
                >
                  <div className="oa-bot-avatar" style={{ background: b.accentColor || '#4f46e5' }}>
                    {getBotInitials(b.name)}
                  </div>
                  <div className="oa-bot-info">
                    <div className="oa-bot-name-row">
                      <strong>{b.name}</strong>
                      {Boolean(b.isCoordinator) && <span className="oa-lead-tag">Lead</span>}
                    </div>
                    <p>{b.role}</p>
                    <div className="oa-bot-foot">
                      <span className={`oa-dot ${b.status === 'working' ? 'is-working' : ''}`} />
                      <span>{b.status === 'working' ? 'Working' : b.model}</span>
                      {!b.isCoordinator && (
                        <button
                          type="button"
                          className="oa-mini-del"
                          onClick={(e) => { e.stopPropagation(); handleDeleteBot(b.id); }}
                          title="Remove Bot"
                        >
                          x
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="oa-sidebar-footer">
            <div className="oa-bridge-mini">
              <h4>Recent Agent-Bridge Handoffs</h4>
              {bridgeMessages.length === 0 ? (
                <p className="oa-muted">No inter-bot delegation recorded yet.</p>
              ) : (
                bridgeMessages.slice(0, 4).map((bm) => (
                  <div key={bm.id} className="oa-bridge-mini-item">
                    <strong>{bm.taskSummary.slice(0, 68)}</strong>
                    <span>{formatTimeShort(bm.createdAt)} · {bm.status}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>

        {sidebarOpen && <div className="oa-backdrop" onClick={() => setSidebarOpen(false)} />}

        {/* RIGHT MAIN PANEL */}
        <main className="oa-main">
          <nav className="oa-tabs">
            <button type="button" className={activeTab === 'command' ? 'is-active' : ''} onClick={() => setActiveTab('command')}>
              Command &amp; Bridge
            </button>
            <button type="button" className={activeTab === 'routines' ? 'is-active' : ''} onClick={() => setActiveTab('routines')}>
              Routines ({routines.length})
            </button>
            <button type="button" className={activeTab === 'vault' ? 'is-active' : ''} onClick={() => setActiveTab('vault')}>
              Apps &amp; MCP Vault ({connections.length + mcpServers.length})
            </button>
            <button type="button" className={activeTab === 'memory' ? 'is-active' : ''} onClick={() => setActiveTab('memory')}>
              Memory &amp; Show-a-Bot ({skills.length})
            </button>
            <button type="button" className={activeTab === 'audit' ? 'is-active' : ''} onClick={() => setActiveTab('audit')}>
              Approvals &amp; Audit {pendingApprovals.length > 0 ? `(${pendingApprovals.length})` : ''}
            </button>
          </nav>

          {/* ==================== TAB 1: COMMAND & BRIDGE ==================== */}
          {activeTab === 'command' && activeBot && (
            <section className="oa-command-view">
              <div className="oa-bot-header">
                <div>
                  <h2>{activeBot.name}</h2>
                  <p>{activeBot.role}</p>
                </div>
                <div className="oa-bot-header-actions">
                  <button type="button" className="oa-btn-ghost" onClick={() => setActiveTab('memory')}>
                    Memory ({activeMemories.length})
                  </button>
                  <button type="button" className="oa-btn-ghost" onClick={handleClearThread}>
                    Clear Thread
                  </button>
                </div>
              </div>

              {/* Inline Pending Human Approval Cards */}
              {pendingApprovals.length > 0 && (
                <div className="oa-inline-approvals">
                  <div className="oa-inline-app-head">
                    <strong>Human Approval Required ({pendingApprovals.length})</strong>
                    <span>Zero silent outbound actions — review caption &amp; asset before live execution.</span>
                  </div>
                  {pendingApprovals.map((apr) => {
                    let payload = {};
                    let prevMeta = {};
                    try { payload = JSON.parse(apr.payloadJson || '{}'); } catch {}
                    try { prevMeta = JSON.parse(apr.previewMetaJson || '{}'); } catch {}
                    const isEditing = editingApproval?.id === apr.id;
                    return (
                      <div key={apr.id} className="oa-approval-card">
                        <div className="oa-approval-top">
                          <div>
                            <span className="oa-pill oa-pill-amber">{apr.provider.toUpperCase()}</span>
                            <strong>{apr.title}</strong>
                            <span className="oa-muted">{apr.actionName}</span>
                          </div>
                          <span>{formatTimeShort(apr.createdAt)}</span>
                        </div>

                        <div className="oa-approval-body">
                          {prevMeta.publicMediaPath && (
                            <img
                              src={`${API_BASE_URL}${prevMeta.publicMediaPath}`}
                              alt="Staged Post"
                              className="oa-approval-img"
                              onClick={() => setPreviewMediaPath(`${API_BASE_URL}${prevMeta.publicMediaPath}`)}
                            />
                          )}
                          <div className="oa-approval-payload">
                            {isEditing ? (
                              <textarea
                                rows={4}
                                value={editedCaption}
                                onChange={(e) => setEditedCaption(e.target.value)}
                              />
                            ) : (
                              <p>{payload.caption || JSON.stringify(payload)}</p>
                            )}
                          </div>
                        </div>

                        <div className="oa-approval-actions">
                          <button type="button" className="oa-btn-approve" onClick={() => handleDecideApproval(apr, 'approve')}>
                            Approve &amp; Execute
                          </button>
                          <button
                            type="button"
                            className="oa-btn-ghost"
                            onClick={() => {
                              if (isEditing) {
                                setEditingApproval(null);
                              } else {
                                setEditingApproval(apr);
                                setEditedCaption(payload.caption || '');
                              }
                            }}
                          >
                            {isEditing ? 'Done Edit' : 'Edit Caption'}
                          </button>
                          <button type="button" className="oa-btn-reject" onClick={() => handleDecideApproval(apr, 'reject')}>
                            Reject
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Quick Starter Workflows */}
              <div className="oa-quick-grid">
                {QUICK_WORKFLOWS.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className="oa-quick-card"
                    disabled={Boolean(runningBotId)}
                    onClick={() => handleSendCommand(w.prompt)}
                  >
                    <span className="oa-quick-badge">{w.badge}</span>
                    <strong>{w.title}</strong>
                  </button>
                ))}
              </div>

              {/* Conversation Thread */}
              <div className="oa-thread">
                {activeMessages.map(renderMessageCard)}
                {runningBotId === activeBot.id && (
                  <div className="oa-working-indicator">
                    <div className="oa-spinner-sm" />
                    <span>{activeBot.name} is orchestrating tools, delegation &amp; shared workspace...</span>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Command Composer */}
              <form
                className="oa-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendCommand();
                }}
              >
                <div className="oa-composer-top">
                  <select value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)}>
                    {OFFICE_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>{m.label} ({m.badge})</option>
                    ))}
                  </select>
                  <span className="oa-muted">Token-efficient lazy MCP discovery active</span>
                </div>
                <div className="oa-composer-row">
                  <textarea
                    rows={2}
                    placeholder={`Give ${activeBot.name} an office task, multi-bot delegation, Canva poster, or Instagram workflow...`}
                    value={promptInput}
                    onChange={(e) => setPromptInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendCommand();
                      }
                    }}
                  />
                  <button type="submit" disabled={Boolean(runningBotId) || !promptInput.trim()}>
                    {runningBotId ? 'Running...' : 'Execute'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* ==================== TAB 2: ROUTINES ==================== */}
          {activeTab === 'routines' && (
            <section className="oa-panel-grid">
              <div className="oa-card">
                <h3>Create Proactive Routine</h3>
                <p className="oa-muted">Bots wake up automatically on schedule, execute in your shared workspace, and queue Approvals before external publishing.</p>
                <form className="oa-form" onSubmit={handleCreateRoutine}>
                  <label>Assigned Bot</label>
                  <select value={newRoutineForm.botId} onChange={(e) => setNewRoutineForm((p) => ({ ...p, botId: e.target.value }))}>
                    {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>

                  <label>Routine Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Morning IG Campaign Brief"
                    value={newRoutineForm.name}
                    onChange={(e) => setNewRoutineForm((p) => ({ ...p, name: e.target.value }))}
                  />

                  <div className="oa-row-2">
                    <div>
                      <label>Schedule Mode</label>
                      <select
                        value={newRoutineForm.scheduleType}
                        onChange={(e) => setNewRoutineForm((p) => ({
                          ...p,
                          scheduleType: e.target.value,
                          scheduleExpr: e.target.value === 'interval' ? 'every:60m' : e.target.value === 'daily' ? 'daily:09:00' : 'cron:0 9 * * *'
                        }))}
                      >
                        <option value="daily">Daily Time</option>
                        <option value="interval">Interval</option>
                        <option value="weekly">Weekly</option>
                        <option value="cron">Cron Expression</option>
                      </select>
                    </div>
                    <div>
                      <label>Schedule Expression</label>
                      <input
                        type="text"
                        placeholder="daily:09:00 | every:30m"
                        value={newRoutineForm.scheduleExpr}
                        onChange={(e) => setNewRoutineForm((p) => ({ ...p, scheduleExpr: e.target.value }))}
                      />
                    </div>
                  </div>

                  <label>Routine Prompt Instruction</label>
                  <textarea
                    rows={3}
                    placeholder="What should the bot do every run?"
                    value={newRoutineForm.prompt}
                    onChange={(e) => setNewRoutineForm((p) => ({ ...p, prompt: e.target.value }))}
                  />

                  <label className="oa-check">
                    <input
                      type="checkbox"
                      checked={newRoutineForm.approvalRequired}
                      onChange={(e) => setNewRoutineForm((p) => ({ ...p, approvalRequired: e.target.checked }))}
                    />
                    Require Human Approval Gate before external publishing
                  </label>

                  <button type="submit" className="oa-btn-primary">Save &amp; Schedule Routine</button>
                </form>
              </div>

              <div className="oa-card">
                <h3>Scheduled Routines ({routines.length})</h3>
                <div className="oa-stack">
                  {routines.map((r) => {
                    const botName = bots.find((b) => b.id === r.botId)?.name || 'Bot';
                    return (
                      <div key={r.id} className="oa-item-box">
                        <div className="oa-item-head">
                          <div>
                            <strong>{r.name}</strong>
                            <div className="oa-muted">{botName} · {r.scheduleExpr} ({r.timezone})</div>
                          </div>
                          <span className={`oa-pill ${r.enabled ? 'oa-pill-green' : 'oa-pill-muted'}`}>
                            {r.enabled ? 'Active' : 'Paused'}
                          </span>
                        </div>
                        <p className="oa-item-body">{r.prompt}</p>
                        {r.lastSummary && <div className="oa-last-run">Last ({r.lastStatus}): {r.lastSummary}</div>}
                        <div className="oa-item-foot">
                          <span>Next: {r.enabled ? formatTimeShort(r.nextRunAt) : 'Paused'}</span>
                          <div className="oa-btn-group">
                            <button type="button" className="oa-btn-ghost" onClick={() => handleToggleRoutine(r)}>
                              {r.enabled ? 'Pause' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              className="oa-btn-primary-sm"
                              disabled={runningRoutineId === r.id}
                              onClick={() => handleRunRoutineNow(r)}
                            >
                              {runningRoutineId === r.id ? 'Running...' : 'Run Now'}
                            </button>
                            <button type="button" className="oa-btn-reject-sm" onClick={() => handleDeleteRoutine(r.id)}>
                              Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* ==================== TAB 3: APPS & MCP VAULT ==================== */}
          {activeTab === 'vault' && (
            <section className="oa-panel-grid">
              <div className="oa-card">
                <h3>Connect App (AES-256-GCM Encrypted Vault)</h3>
                <p className="oa-muted">Credentials are encrypted server-side and NEVER exposed in plain text to the browser or AI prompts.</p>
                <form className="oa-form" onSubmit={handleSaveConnection}>
                  <label>Provider</label>
                  <select
                    value={newConnForm.provider}
                    onChange={(e) => setNewConnForm((p) => ({ ...p, provider: e.target.value }))}
                  >
                    <option value="instagram">Instagram Graph API (Business/Creator)</option>
                    <option value="canva">Canva Connect API</option>
                    <option value="google_workspace">Google Workspace / Gmail / Sheets</option>
                    <option value="github">GitHub Token</option>
                    <option value="notion">Notion Integration</option>
                    <option value="custom_api">Custom Webhook / REST API</option>
                  </select>

                  <label>Account Label</label>
                  <input
                    type="text"
                    placeholder="e.g. @brand.official Instagram"
                    value={newConnForm.label}
                    onChange={(e) => setNewConnForm((p) => ({ ...p, label: e.target.value }))}
                  />

                  {newConnForm.provider === 'instagram' && (
                    <>
                      <label>Instagram Business User ID (IG User ID)</label>
                      <input
                        type="text"
                        placeholder="e.g. 17841400000000000"
                        value={newConnForm.igUserId}
                        onChange={(e) => setNewConnForm((p) => ({ ...p, igUserId: e.target.value }))}
                      />
                    </>
                  )}

                  <label>Access Token / API Secret</label>
                  <input
                    type="password"
                    placeholder="Paste OAuth Access Token / System User Token"
                    value={newConnForm.accessToken}
                    onChange={(e) => setNewConnForm((p) => ({ ...p, accessToken: e.target.value }))}
                  />

                  <label>OAuth Scopes</label>
                  <input
                    type="text"
                    value={newConnForm.scopes}
                    onChange={(e) => setNewConnForm((p) => ({ ...p, scopes: e.target.value }))}
                  />

                  <button type="submit" className="oa-btn-primary">Encrypt &amp; Save to Vault</button>
                </form>

                <div className="oa-webhook-box">
                  <strong>Instagram / Canva Webhook Endpoint</strong>
                  <code>{`${typeof window !== 'undefined' ? window.location.origin : 'https://www.deepernova.com'}/api/office-agent/webhooks/instagram`}</code>
                  <span className="oa-muted">Supports Meta `hub.challenge` &amp; `X-Hub-Signature-256` HMAC verification.</span>
                </div>

                <h4 className="oa-subhead">Saved Connections ({connections.length})</h4>
                <div className="oa-stack">
                  {connections.length === 0 ? (
                    <p className="oa-muted">No app tokens saved yet. Built-in Sandbox Studio &amp; Web Search already work out-of-the-box.</p>
                  ) : connections.map((c) => (
                    <div key={c.id} className="oa-item-box">
                      <div className="oa-item-head">
                        <div>
                          <span className="oa-pill oa-pill-cyan">{c.provider}</span>
                          <strong>{c.label}</strong>
                        </div>
                        <span className="oa-muted">{c.meta?.tokenPreview || c.status}</span>
                      </div>
                      {testResults[c.id] && (
                        <pre className="oa-code-mini">{JSON.stringify(testResults[c.id], null, 2)}</pre>
                      )}
                      <div className="oa-item-foot">
                        <span>{c.externalAccountId ? `ID: ${c.externalAccountId}` : c.scopes}</span>
                        <div className="oa-btn-group">
                          <button type="button" className="oa-btn-ghost" onClick={() => handleTestConnection(c.id)}>Test Live</button>
                          <button type="button" className="oa-btn-reject-sm" onClick={() => handleDeleteConnection(c.id)}>Revoke</button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="oa-card">
                <h3>Custom MCP Servers (`Streamable HTTP` &amp; `stdio`)</h3>
                <p className="oa-muted">Plug any Model Context Protocol server (Canva Official MCP, CRM, Stripe, Notion, ERP) with lazy schema discovery.</p>
                <form className="oa-form" onSubmit={handleAddMcpServer}>
                  <label>MCP Server Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Canva Official MCP"
                    value={newMcpForm.name}
                    onChange={(e) => setNewMcpForm((p) => ({ ...p, name: e.target.value }))}
                  />
                  <label>Transport</label>
                  <select value={newMcpForm.transport} onChange={(e) => setNewMcpForm((p) => ({ ...p, transport: e.target.value }))}>
                    <option value="streamable_http">Streamable HTTP (HTTPS JSON-RPC)</option>
                    <option value="stdio">Local stdio (npx / uvx / node allowlist)</option>
                  </select>
                  <label>{newMcpForm.transport === 'stdio' ? 'CLI Command' : 'Endpoint URL'}</label>
                  <input
                    type="text"
                    placeholder={newMcpForm.transport === 'stdio' ? 'npx -y @canva/cli@latest mcp' : 'https://mcp.canva.com/mcp'}
                    value={newMcpForm.endpoint}
                    onChange={(e) => setNewMcpForm((p) => ({ ...p, endpoint: e.target.value }))}
                  />
                  <label>Bearer Auth Header (Optional)</label>
                  <input
                    type="password"
                    placeholder="Bearer token or API key"
                    value={newMcpForm.authHeader}
                    onChange={(e) => setNewMcpForm((p) => ({ ...p, authHeader: e.target.value }))}
                  />
                  <button type="submit" className="oa-btn-primary">Connect &amp; Discover Tools</button>
                </form>

                <h4 className="oa-subhead">Connected MCP Servers ({mcpServers.length})</h4>
                <div className="oa-stack">
                  {mcpServers.length === 0 ? (
                    <p className="oa-muted">No custom MCP server connected yet.</p>
                  ) : mcpServers.map((m) => (
                    <div key={m.id} className="oa-item-box">
                      <div className="oa-item-head">
                        <div>
                          <span className="oa-pill oa-pill-indigo">{m.transport}</span>
                          <strong>{m.name}</strong>
                        </div>
                        <span className="oa-muted">{(m.tools || []).length} tools</span>
                      </div>
                      <div className="oa-muted oa-truncate">{m.endpoint}</div>
                      {m.lastError && <div className="oa-err-inline">{m.lastError}</div>}
                      {Array.isArray(m.tools) && m.tools.length > 0 && (
                        <div className="oa-tool-strip">
                          {m.tools.slice(0, 12).map((t) => (
                            <span key={t.name} className="oa-tool-chip">{t.name}</span>
                          ))}
                        </div>
                      )}
                      <div className="oa-item-foot">
                        <span>Last sync: {formatTimeShort(m.lastSyncAt)}</span>
                        <div className="oa-btn-group">
                          <button type="button" className="oa-btn-ghost" onClick={() => handleSyncMcp(m.id)}>Sync tools/list</button>
                          <button type="button" className="oa-btn-reject-sm" onClick={() => handleDeleteMcp(m.id)}>Remove</button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* ==================== TAB 4: MEMORY & SHOW-A-BOT ==================== */}
          {activeTab === 'memory' && (
            <section className="oa-panel-grid">
              <div className="oa-card">
                <h3>Per-Bot Isolated Memory ({activeBot?.name})</h3>
                <p className="oa-muted">Private persistent rules, brand voice preferences &amp; facts stored separately per bot.</p>
                <form className="oa-form" onSubmit={handleAddMemory}>
                  <div className="oa-row-2">
                    <div>
                      <label>Kind</label>
                      <select value={newMemForm.kind} onChange={(e) => setNewMemForm((p) => ({ ...p, kind: e.target.value }))}>
                        <option value="rule">Standing Rule</option>
                        <option value="preference">Brand Preference</option>
                        <option value="fact">Business Fact</option>
                        <option value="log">Operational Log</option>
                      </select>
                    </div>
                    <div className="oa-align-end">
                      <label className="oa-check">
                        <input type="checkbox" checked={newMemForm.pinned} onChange={(e) => setNewMemForm((p) => ({ ...p, pinned: e.target.checked }))} />
                        Pin to Top
                      </label>
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="e.g. Brand colors are Deep Navy #0F172A & Electric Orange #F97316; always speak warm Indonesian."
                    value={newMemForm.content}
                    onChange={(e) => setNewMemForm((p) => ({ ...p, content: e.target.value }))}
                  />
                  <button type="submit" className="oa-btn-primary">Save Bot Memory</button>
                </form>

                <div className="oa-stack">
                  {activeMemories.map((mem) => (
                    <div key={mem.id} className="oa-item-box">
                      <div className="oa-item-head">
                        <span className="oa-pill oa-pill-indigo">{mem.kind}</span>
                        <button type="button" className="oa-mini-del" onClick={() => handleDeleteMemory(mem.id)}>Delete</button>
                      </div>
                      <p className="oa-item-body">{mem.content}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="oa-card">
                <h3>&ldquo;Show-a-Bot&rdquo; Workflow Recorder &amp; Skill Compiler</h3>
                <p className="oa-muted">Demonstrate step-by-step team actions once and compile into a reusable Skill that any bot or Routine can trigger.</p>
                <form className="oa-form" onSubmit={handleCompileSkill}>
                  <div className="oa-row-2">
                    <div>
                      <label>Skill Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Product Launch IG Carousel"
                        value={skillBuilder.name}
                        onChange={(e) => setSkillBuilder((p) => ({ ...p, name: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label>Trigger Phrase</label>
                      <input
                        type="text"
                        placeholder="e.g. launch promo ig"
                        value={skillBuilder.triggerPhrase}
                        onChange={(e) => setSkillBuilder((p) => ({ ...p, triggerPhrase: e.target.value }))}
                      />
                    </div>
                  </div>

                  {skillBuilder.steps.map((st, idx) => (
                    <div key={idx} className="oa-step-builder-row">
                      <span className="oa-step-num">#{idx + 1}</span>
                      <select
                        value={st.actor}
                        onChange={(e) => {
                          const next = [...skillBuilder.steps];
                          next[idx] = { ...next[idx], actor: e.target.value };
                          setSkillBuilder((p) => ({ ...p, steps: next }));
                        }}
                      >
                        {bots.map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
                      </select>
                      <input
                        type="text"
                        placeholder="action (e.g. render_visual_poster)"
                        value={st.action}
                        onChange={(e) => {
                          const next = [...skillBuilder.steps];
                          next[idx] = { ...next[idx], action: e.target.value };
                          setSkillBuilder((p) => ({ ...p, steps: next }));
                        }}
                      />
                      <input
                        type="text"
                        placeholder="Instruction detail"
                        value={st.detail}
                        onChange={(e) => {
                          const next = [...skillBuilder.steps];
                          next[idx] = { ...next[idx], detail: e.target.value };
                          setSkillBuilder((p) => ({ ...p, steps: next }));
                        }}
                      />
                    </div>
                  ))}

                  <div className="oa-btn-group">
                    <button
                      type="button"
                      className="oa-btn-ghost"
                      onClick={() => setSkillBuilder((p) => ({
                        ...p,
                        steps: [...p.steps, { actor: bots[0]?.name || 'Chief of Staff', action: 'write_workspace_file', detail: '' }]
                      }))}
                    >
                      + Add Recorded Step
                    </button>
                    <button type="submit" className="oa-btn-primary">Compile to Skill</button>
                  </div>
                </form>

                <h4 className="oa-subhead">Compiled Skills ({skills.length})</h4>
                <div className="oa-stack">
                  {skills.map((sk) => (
                    <div key={sk.id} className="oa-item-box">
                      <div className="oa-item-head">
                        <strong>{sk.name}</strong>
                        <button type="button" className="oa-btn-primary-sm" onClick={() => handleRunSkillNow(sk)}>
                          Run Skill
                        </button>
                      </div>
                      <pre className="oa-code-mini">{sk.compiledMarkdown}</pre>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* ==================== TAB 5: APPROVALS, WORKSPACE & AUDIT ==================== */}
          {activeTab === 'audit' && (
            <section className="oa-panel-grid">
              <div className="oa-card">
                <h3>Approval History &amp; Queue ({approvals.length})</h3>
                <div className="oa-stack">
                  {approvals.length === 0 ? (
                    <p className="oa-muted">No external publish approvals queued yet.</p>
                  ) : approvals.map((apr) => {
                    let payload = {};
                    let resObj = {};
                    try { payload = JSON.parse(apr.payloadJson || '{}'); } catch {}
                    try { resObj = JSON.parse(apr.executionResultJson || '{}'); } catch {}
                    return (
                      <div key={apr.id} className="oa-item-box">
                        <div className="oa-item-head">
                          <div>
                            <span className={`oa-pill ${apr.status === 'pending' ? 'oa-pill-amber' : apr.status === 'executed' ? 'oa-pill-green' : 'oa-pill-muted'}`}>
                              {apr.status}
                            </span>
                            <strong>{apr.title}</strong>
                          </div>
                          <span className="oa-muted">{formatTimeShort(apr.createdAt)}</span>
                        </div>
                        <p className="oa-item-body">{payload.caption || apr.actionName}</p>
                        {apr.decisionNote && <div className="oa-last-run">Note: {apr.decisionNote}</div>}
                        {resObj?.error && <div className="oa-err-inline">{resObj.error}</div>}
                        {apr.status === 'pending' && (
                          <div className="oa-btn-group">
                            <button type="button" className="oa-btn-approve" onClick={() => handleDecideApproval(apr, 'approve')}>Approve &amp; Execute</button>
                            <button type="button" className="oa-btn-reject" onClick={() => handleDecideApproval(apr, 'reject')}>Reject</button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <h3 className="oa-subhead">Shared Office Workspace Files ({workspaceFiles.length})</h3>
                <div className="oa-stack">
                  {workspaceFiles.length === 0 ? (
                    <p className="oa-muted">No shared files generated yet.</p>
                  ) : workspaceFiles.map((f) => {
                    const url = `${API_BASE_URL}/api/office-agent/workspace/file?path=${encodeURIComponent(f.path)}&ownerKey=${encodeURIComponent(ownerKey)}`;
                    return (
                      <div key={f.path} className="oa-file-row">
                        <div>
                          <strong>{f.path}</strong>
                          <span className="oa-muted"> · {f.size} bytes</span>
                        </div>
                        <div className="oa-btn-group">
                          <a href={url} target="_blank" rel="noreferrer" className="oa-btn-ghost">Open</a>
                          <a href={`${url}&download=1`} target="_blank" rel="noreferrer" className="oa-btn-primary-sm">Download</a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="oa-card">
                <h3>Transparent Security &amp; Execution Audit Ledger</h3>
                <p className="oa-muted">Anti-silent-action guarantee: every tool invocation, routine tick, webhook verify, and vault update is recorded visibly.</p>
                <div className="oa-audit-list">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="oa-audit-row">
                      <div className="oa-audit-top">
                        <span className={`oa-pill ${log.status === 'error' ? 'oa-pill-red' : log.status === 'pending_approval' ? 'oa-pill-amber' : 'oa-pill-green'}`}>
                          {log.provider} · {log.actionName}
                        </span>
                        <span className="oa-muted">{formatTimeShort(log.createdAt)}</span>
                      </div>
                      <p>{log.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </main>
      </div>

      {/* HIRE SPECIALIST BOT MODAL */}
      {showHireModal && (
        <div className="oa-modal-overlay" onClick={() => setShowHireModal(false)}>
          <div className="oa-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Hire New Specialist Office Bot</h3>
            <form className="oa-form" onSubmit={handleHireBot}>
              <label>Bot Name</label>
              <input
                type="text"
                placeholder="e.g. Finance & Tax Analyst"
                value={newBotForm.name}
                onChange={(e) => setNewBotForm((p) => ({ ...p, name: e.target.value }))}
                required
              />
              <label>Role / Responsibility</label>
              <input
                type="text"
                placeholder="e.g. Invoice parser, budget controller & CSV analyst"
                value={newBotForm.role}
                onChange={(e) => setNewBotForm((p) => ({ ...p, role: e.target.value }))}
              />
              <div className="oa-row-2">
                <div>
                  <label>Default LLM Engine</label>
                  <select value={newBotForm.model} onChange={(e) => setNewBotForm((p) => ({ ...p, model: e.target.value }))}>
                    {OFFICE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                </div>
                <div>
                  <label>Badge Color</label>
                  <input
                    type="color"
                    value={newBotForm.accentColor}
                    onChange={(e) => setNewBotForm((p) => ({ ...p, accentColor: e.target.value }))}
                  />
                </div>
              </div>
              <label>Standing System Rules</label>
              <textarea
                rows={3}
                placeholder="Permanent behavioral rules isolated to this bot..."
                value={newBotForm.systemRules}
                onChange={(e) => setNewBotForm((p) => ({ ...p, systemRules: e.target.value }))}
              />
              <div className="oa-btn-group">
                <button type="button" className="oa-btn-ghost" onClick={() => setShowHireModal(false)}>Cancel</button>
                <button type="submit" className="oa-btn-primary">Create Bot</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MEDIA PREVIEW LIGHTBOX */}
      {previewMediaPath && (
        <div className="oa-modal-overlay" onClick={() => setPreviewMediaPath('')}>
          <div className="oa-lightbox" onClick={(e) => e.stopPropagation()}>
            <img src={previewMediaPath} alt="Visual Artifact" />
            <button type="button" className="oa-btn-primary" onClick={() => setPreviewMediaPath('')}>Close Preview</button>
          </div>
        </div>
      )}
    </div>
  );
}
