// ============================================================================
// DeeperNova AI — Clean Minimal Sub-Agent Orchestrator Card (AI-Agent Style)
// ============================================================================
import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  downloadSingleSubAgentFile,
  downloadAllSubAgentFilesAsZip,
  buildBundledHtmlPreview
} from '../../services/subAgentOrchestratorService';
import { highlightCode } from '../../utils/codeHighlight';
import { renderHighlightedCode } from './chatTextUtils';
import { FormattedMessageBody } from './ChatMessageFormatter';
import SmoothWaitingStatus from './SmoothWaitingStatus';
import { createPortal } from 'react-dom';
import FileViewer from '../FileViewer';
import { buildDeliverableBlob } from '../../utils/subAgentOfficeBuilder';
import { API_BASE_URL } from '../../apiConfig';

// Defensive client-side sanitizer so internal agent XML tags/tool dumps NEVER leak into the chat bubble
function sanitizeSubAgentFinalText(raw = '') {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<(?:think|thought|thinking|reasoning|plan|update_plan|todo_write)[^>]*>[\s\S]*?<\/(?:think|thought|thinking|reasoning|plan|update_plan|todo_write)>/gi, '')
    .replace(/<(?:think|thought|thinking|reasoning|plan|update_plan|todo_write)[^>]*>[\s\S]*/gi, '')
    .replace(/<\/(?:think|thought|thinking|reasoning|plan|update_plan|todo_write)>/gi, '')
    .replace(/<(?:write_file|subagent_file|edit_file|patch_file|apply_patch|multi_edit|run_command|command|terminal|execute_code|run_code|spawn_subagent|parallel_subagents|action_pill)[^>]*>[\s\S]*?<\/(?:write_file|subagent_file|edit_file|patch_file|apply_patch|multi_edit|run_command|command|terminal|execute_code|run_code|spawn_subagent|parallel_subagents|action_pill)>/gi, '')
    .replace(/<(?:write_file|subagent_file|edit_file|patch_file|apply_patch|multi_edit|run_command|command|terminal|execute_code|run_code|action_pill)\b[^>]*>[\s\S]*$/gi, '')
    .replace(/<\/?(?:check_file|verify_file|test_file|send_file|deliver_file|read_file|list_files|glob_files|grep_search|read_skill|search_skill|read_help|help_guide|search_web|deep_search|browse_web|fetch_url|http_request|install_package|checkpoint|rewind_checkpoint|review_changes|screenshot|preview|zip_project|unzip_file|ask_user|clarify_user|SUBAGENT_PLAN|SUBAGENT_COT|SUBAGENT_FILE|SUBAGENT_SUMMARY)\b[^>]*\/?>/gi, '')
    .replace(/<\/?(?:analysis|final_answer|answer|response|output|summary|result)\b[^>]*>/gi, '')
    .replace(/\*\*\*\s*Begin Patch[\s\S]*?\*\*\*\s*End Patch/gi, '')
    .replace(/\[(?:AI_ORCHESTRATOR_INTENT|PRELIMINARY_WEB_RESEARCH|DEEP_SEARCH_ESCALATION|HASIL OBSERVASI[^\]]*|SINTESIS FINAL WAJIB[^\]]*|OBSERVASI TINDAKAN SELESAI[^\]]*|ALARM[^\]]*|BUKU PANDUAN SKILL[^\]]*)\][^\n]*\n?/gi, '')
    .replace(/\[(?:SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SEARCH_REQUEST|EXECUTE_SEARCH|BROWSER_AGENT|READ_SKILL|READ_HELP|SEARCH_MEMORY|SEARCH_SESSION|PLAN_MODE|CODE_REVIEW):[^\]]*\]\s*/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function detectProjectFrameworkMeta(files = [], isEn = false) {
  const paths = files.map((f) => String(f.path || f.name || '').toLowerCase());
  const names = files.map((f) => String(f.name || '').toLowerCase());
  const hasPkg = names.includes('package.json');
  const hasNext = names.some((n) => n.startsWith('next.config'));
  const hasVite = names.some((n) => n.startsWith('vite.config'));
  const hasReact = paths.some((p) => /\.(jsx|tsx)$/.test(p));
  const hasVue = paths.some((p) => /\.vue$/.test(p));
  const hasPy = paths.some((p) => /\.py$/.test(p));
  const hasHtml = paths.some((p) => /\.html?$/.test(p));
  const hasServer = paths.some((p) => /(?:^|\/)(?:server|app|index|main)\.(?:js|ts|py)$/.test(p));

  if (hasNext) return { label: 'Next.js Framework', icon: 'fa-solid fa-layer-group', color: '#0f172a', bg: '#f1f5f9' };
  if (hasVite && hasReact) return { label: 'React + Vite Project', icon: 'fa-brands fa-react', color: '#0284c7', bg: '#e0f2fe' };
  if (hasReact) return { label: 'React Framework', icon: 'fa-brands fa-react', color: '#0284c7', bg: '#e0f2fe' };
  if (hasVue) return { label: 'Vue.js Framework', icon: 'fa-brands fa-vuejs', color: '#059669', bg: '#d1fae5' };
  if (hasPy && hasHtml) return { label: 'Fullstack Python Web', icon: 'fa-brands fa-python', color: '#2563eb', bg: '#dbeafe' };
  if (hasPy) return { label: 'Python Project', icon: 'fa-brands fa-python', color: '#2563eb', bg: '#dbeafe' };
  if (hasPkg && hasServer) return { label: 'Node.js Framework', icon: 'fa-brands fa-node-js', color: '#16a34a', bg: '#dcfce7' };
  if (hasHtml) return { label: 'Web Project', icon: 'fa-solid fa-globe', color: '#ea580c', bg: '#ffedd5' };
  return {
    label: isEn ? 'Project Workspace' : 'Struktur Proyek',
    icon: 'fa-solid fa-folder-tree',
    color: '#ea580c',
    bg: '#fff7ed'
  };
}

function buildProjectFileTree(files = []) {
  const root = { name: '', path: '', folders: new Map(), files: [] };
  const allFolderPaths = [];

  for (const file of files) {
    const rawPath = String(file.path || file.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = rawPath.split('/').filter(Boolean);
    if (parts.length <= 1) {
      root.files.push({ ...file, displayName: parts[0] || file.name || 'file' });
      continue;
    }
    let node = root;
    let accum = '';
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      accum = accum ? `${accum}/${seg}` : seg;
      if (!node.folders.has(seg)) {
        node.folders.set(seg, { name: seg, path: accum, folders: new Map(), files: [] });
        allFolderPaths.push(accum);
      }
      node = node.folders.get(seg);
    }
    node.files.push({ ...file, displayName: parts[parts.length - 1] });
  }

  const finalize = (node) => {
    const sortedFolders = Array.from(node.folders.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(finalize);
    const sortedFiles = [...node.files].sort((a, b) => a.displayName.localeCompare(b.displayName));
    const totalFiles = sortedFiles.length + sortedFolders.reduce((sum, f) => sum + f.totalFiles, 0);
    return {
      name: node.name,
      path: node.path,
      folders: sortedFolders,
      files: sortedFiles,
      totalFiles
    };
  };

  return {
    tree: finalize(root),
    folderCount: allFolderPaths.length,
    allFolderPaths
  };
}

export const SubAgentOrchestratorCard = React.memo(({
  subAgentData,
  userLanguage = 'id',
  message,
  onNavigate,
  onImageClick,
  onUpscaleHD,
  hdUpscalingMap,
  onSubAgentAction
}) => {
  const [isTreeExpanded, setIsTreeExpanded] = useState(false);
  const [expandedStepId, setExpandedStepId] = useState(null);
  const [showRawLog, setShowRawLog] = useState(false);
  const [inspectedFileId, setInspectedFileId] = useState(null);
  const [inspectViewMode, setInspectViewMode] = useState('code');
  const [isFrameworkTreeOpen, setIsFrameworkTreeOpen] = useState(true);
  const [collapsedFolders, setCollapsedFolders] = useState({});
  const [rewindingCpId, setRewindingCpId] = useState(null);
  const [rewindNotice, setRewindNotice] = useState('');
  const [copiedFileId, setCopiedFileId] = useState(null);
  const [copiedCot, setCopiedCot] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [downloadingFileId, setDownloadingFileId] = useState(null);
  const [viewerModalFile, setViewerModalFile] = useState(null);
  const [previewModalFile, setPreviewModalFile] = useState(null);
  const [previewViewport, setPreviewViewport] = useState('desktop');
  const [previewKey, setPreviewKey] = useState(0);
  const [clarifyDraft, setClarifyDraft] = useState('');
  const [localClarifyAnswered, setLocalClarifyAnswered] = useState('');
  const logRef = useRef(null);
  const stepsListRef = useRef(null);
  const hasAutoPeekedRef = useRef(false);
  const userToggledTreeRef = useRef(false);
  const prevTreeOpenRef = useRef(false);
  const autoPeekTimerRef = useRef(null);

  const status = subAgentData?.status || 'idle';
  const isAwaiting = status === 'awaiting_confirmation';
  const isDismissed = status === 'dismissed';
  const isRunning = status === 'running';
  const isCompleted = status === 'completed';
  const isError = status === 'error';
  const isAborted = status === 'aborted';
  const clarification = subAgentData?.clarification || null;
  const clarifyAnsweredText = localClarifyAnswered || clarification?.answered || '';
  const isAwaitingClarification = status === 'awaiting_clarification' || (Boolean(clarification?.question) && !clarifyAnsweredText);

  const currentStage = subAgentData?.currentStage || 1;
  const files = useMemo(() => subAgentData?.files || [], [subAgentData?.files]);
  const thoughtSteps = useMemo(() => subAgentData?.thoughtSteps || [], [subAgentData?.thoughtSteps]);
  const planItems = useMemo(() => (Array.isArray(subAgentData?.planItems) ? subAgentData.planItems : []), [subAgentData?.planItems]);
  const diffLedger = useMemo(() => (Array.isArray(subAgentData?.diffLedger) ? subAgentData.diffLedger : []), [subAgentData?.diffLedger]);
  const checkpoints = useMemo(() => (Array.isArray(subAgentData?.checkpoints) ? subAgentData.checkpoints : []), [subAgentData?.checkpoints]);
  const reviewReport = subAgentData?.reviewReport || null;
  const engineProfile = subAgentData?.engineProfile || null;
  const sandboxSessionId = subAgentData?.sandboxSessionId || null;
  const cotText = subAgentData?.cotText || '';
  const activeWritingFile = subAgentData?.activeWritingFile || null;
  const finalAnswer = useMemo(
    () => sanitizeSubAgentFinalText(subAgentData?.finalAnswer || ''),
    [subAgentData?.finalAnswer]
  );
  const elapsedSec = subAgentData?.elapsedSec || '0.2';
  const isEn = userLanguage === 'en';

  const visibleFiles = useMemo(
    () => files.filter((f) => {
      if (!f || !f.name) return false;
      const lower = String(f.name).toLowerCase();
      if (/^spec(?:_(?:docx|pdf|xlsx|pptx)_auto)?\.json$/i.test(lower) && files.some((x) => /\.(docx?|pdf|xlsx?|pptx?)$/i.test(x.name || ''))) {
        return false;
      }
      return true;
    }),
    [files]
  );

  const isProjectFramework = useMemo(
    () => visibleFiles.length >= 3 || visibleFiles.some((f) => String(f.path || '').includes('/')),
    [visibleFiles]
  );

  const projectMeta = useMemo(
    () => detectProjectFrameworkMeta(visibleFiles, isEn),
    [visibleFiles, isEn]
  );

  const projectTreeData = useMemo(
    () => buildProjectFileTree(visibleFiles),
    [visibleFiles]
  );

  const inspectedFileObj = useMemo(
    () => visibleFiles.find((f) => f.id === inspectedFileId) || null,
    [visibleFiles, inspectedFileId]
  );

  const toggleProjectFolder = (folderPath) => {
    setCollapsedFolders((prev) => ({ ...prev, [folderPath]: !prev[folderPath] }));
  };

  const primaryHtmlFile = useMemo(
    () => visibleFiles.find((f) => /\.(html?|svg)$/i.test(f.name)) || null,
    [visibleFiles]
  );

  const bundledPreviewHtml = useMemo(() => {
    if (!previewModalFile) return '';
    return buildBundledHtmlPreview(files, previewModalFile);
  }, [files, previewModalFile]);

  const hasProgress = thoughtSteps.length > 0 || Boolean(cotText);

  // Brief 2-second auto-peek when agentic reasoning starts, then auto-collapse cleanly unless user interacted
  useEffect(() => {
    if (isRunning && hasProgress && !hasAutoPeekedRef.current && !userToggledTreeRef.current) {
      hasAutoPeekedRef.current = true;
      setIsTreeExpanded(true);
      if (autoPeekTimerRef.current) clearTimeout(autoPeekTimerRef.current);
      autoPeekTimerRef.current = setTimeout(() => {
        autoPeekTimerRef.current = null;
        if (!userToggledTreeRef.current) {
          setIsTreeExpanded(false);
        }
      }, 2000);
    } else if (!isRunning && !userToggledTreeRef.current) {
      if (autoPeekTimerRef.current) {
        clearTimeout(autoPeekTimerRef.current);
        autoPeekTimerRef.current = null;
      }
      setIsTreeExpanded(false);
    }
  }, [isRunning, hasProgress]);

  useEffect(() => () => {
    if (autoPeekTimerRef.current) clearTimeout(autoPeekTimerRef.current);
  }, []);

  // Bounded Chain-of-Thought list: ALWAYS jump to bottom on open so user sees latest steps first and scrolls UP for older ones
  useEffect(() => {
    const justOpened = isTreeExpanded && !prevTreeOpenRef.current;
    prevTreeOpenRef.current = isTreeExpanded;
    if (!isTreeExpanded || !stepsListRef.current) return;
    const el = stepsListRef.current;
    const isNearBottom = (el.scrollHeight - el.scrollTop - el.clientHeight) < 56;
    if (justOpened || (isRunning && isNearBottom)) {
      requestAnimationFrame(() => {
        if (stepsListRef.current) {
          stepsListRef.current.scrollTop = stepsListRef.current.scrollHeight;
        }
      });
    }
  }, [isTreeExpanded, thoughtSteps.length, isRunning]);

  useEffect(() => {
    if (showRawLog && logRef.current) {
      requestAnimationFrame(() => {
        if (logRef.current) {
          logRef.current.scrollTop = logRef.current.scrollHeight;
        }
      });
    }
  }, [cotText, showRawLog, isRunning]);

  if (!subAgentData) return null;

  const handleCopyFileCode = async (file) => {
    try {
      await navigator.clipboard.writeText(file.content || '');
      setCopiedFileId(file.id);
      setTimeout(() => setCopiedFileId(null), 1800);
    } catch (_e) {
      // ignore clipboard errors
    }
  };

  const handleCopyCot = async () => {
    try {
      await navigator.clipboard.writeText(cotText || '');
      setCopiedCot(true);
      setTimeout(() => setCopiedCot(false), 1800);
    } catch (_e) {
      // ignore clipboard errors
    }
  };

  const handleDownloadSingleFile = async (file) => {
    if (!file || downloadingFileId) return;
    const key = file.id || file.name;
    setDownloadingFileId(key);
    try {
      await downloadSingleSubAgentFile(file);
    } finally {
      setDownloadingFileId(null);
    }
  };

  const handleOpenInFileViewer = async (file) => {
    if (!file) return;
    const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';
    if (file.isServerFile && (file.url || file.downloadUrl)) {
      setViewerModalFile({
        ...file,
        ext,
        url: file.url || file.downloadUrl,
        downloadUrl: file.downloadUrl || file.url,
        size: file.sizeFormatted
      });
      return;
    }
    const isBinaryOffice = ['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt'].includes(ext);
    if (isBinaryOffice) {
      try {
        const built = await buildDeliverableBlob(file);
        const resolvedBlob = built?.blob instanceof Blob ? built.blob : (built instanceof Blob ? built : null);
        if (resolvedBlob) {
          setViewerModalFile({
            ...file,
            ext,
            blob: resolvedBlob,
            mimeType: built?.mimeType,
            size: resolvedBlob.size || file.sizeFormatted
          });
          return;
        }
      } catch (_err) {
        // Fallback to content object if blob builder fails
      }
    }
    setViewerModalFile({
      ...file,
      ext,
      size: file.sizeFormatted
    });
  };

  const handleDownloadZip = async () => {
    if (isZipping || (files.length === 0 && !subAgentData?.zipDownloadUrl)) return;
    setIsZipping(true);
    try {
      await downloadAllSubAgentFilesAsZip(files, subAgentData.taskDescription, subAgentData?.zipDownloadUrl || null);
    } finally {
      setIsZipping(false);
    }
  };

  const handleOpenPreviewNewTab = () => {
    if (!bundledPreviewHtml) return;
    const blob = new Blob([bundledPreviewHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  };

  const handleRewindCheckpoint = async (checkpointId = 'latest') => {
    if (!sandboxSessionId || rewindingCpId) return;
    setRewindingCpId(checkpointId);
    setRewindNotice('');
    try {
      const resp = await fetch(`${API_BASE_URL || ''}/api/agent/checkpoint/rewind`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ sessionId: sandboxSessionId, checkpointId })
      });
      const data = await resp.json();
      if (data?.success) {
        setRewindNotice(isEn
          ? `Rewound to "${data.checkpoint?.label || checkpointId}" (${data.restoredCount} files restored)`
          : `Dipulihkan ke "${data.checkpoint?.label || checkpointId}" (${data.restoredCount} berkas)`);
      } else {
        setRewindNotice(data?.error || (isEn ? 'Rewind failed' : 'Gagal memulihkan checkpoint'));
      }
    } catch (err) {
      setRewindNotice(err?.message || (isEn ? 'Rewind error' : 'Kendala jaringan saat rewind'));
    } finally {
      setRewindingCpId(null);
    }
  };

  // 1. AWAITING USER CONFIRMATION (Legacy fallback only)
  if (isAwaiting) {
    const taskPreview = (subAgentData.taskDescription || '').trim();
    return (
      <div className="subagent-confirm-card">
        <div className="subagent-confirm-top">
          <div className="subagent-confirm-icon" aria-hidden="true">
            <i className="fa-solid fa-layer-group" />
          </div>
          <div className="subagent-confirm-text">
            <div className="subagent-confirm-title">
              <span>{isEn ? 'Run Sub-Agent?' : 'Jalankan Sub-Agent?'}</span>
            </div>
            {taskPreview && (
              <p className="subagent-confirm-desc">{taskPreview}</p>
            )}
          </div>
        </div>

        <div className="subagent-confirm-actions">
          <button
            type="button"
            className="subagent-btn-secondary"
            onClick={() => onSubAgentAction?.(message?.id, 'dismiss', subAgentData)}
          >
            {isEn ? 'Skip' : 'Lewati'}
          </button>
          <button
            type="button"
            className="subagent-btn-primary"
            onClick={() => onSubAgentAction?.(message?.id, 'confirm', subAgentData)}
          >
            <i className="fa-solid fa-bolt" style={{ fontSize: '11px' }} />
            <span>{isEn ? 'Run' : 'Jalankan'}</span>
          </button>
        </div>
      </div>
    );
  }

  // 2. DISMISSED STATE (Quiet reversible whisper pill)
  if (isDismissed) {
    return (
      <div className="subagent-dismissed-pill">
        <span>
          <i className="fa-regular fa-circle-pause" style={{ marginRight: '6px' }} />
          {isEn ? 'Sub-Agent was skipped' : 'Sub-Agent tidak diaktifkan'}
        </span>
        <button
          type="button"
          className="subagent-re-enable-btn"
          onClick={() => onSubAgentAction?.(message?.id, 'confirm', subAgentData)}
        >
          {isEn ? 'Activate' : 'Aktifkan'}
        </button>
      </div>
    );
  }

  // 3. RUNNING / COMPLETED / ERROR / ABORTED (Calm Minimal AI-Agent Pill + Expandable Tree)
  const cleanSteps = useMemo(
    () => thoughtSteps.filter((s) => s && !/^Mode Percakapan Langsung$/i.test(s.title || '')),
    [thoughtSteps]
  );
  const displaySteps = cleanSteps.length > 0 ? cleanSteps : thoughtSteps;
  const latestStep = displaySteps[displaySteps.length - 1];
  const pillLabel = isRunning
    ? (finalAnswer
      ? (isEn ? 'Composing response...' : 'Menyusun jawaban...')
      : activeWritingFile
        ? (isEn ? `Writing ${activeWritingFile}...` : `Menulis ${activeWritingFile}...`)
        : (latestStep?.title || (isEn ? 'Working...' : 'Mengerjakan tugas...')))
    : isAwaitingClarification
      ? (isEn ? 'Needs quick clarification' : 'Butuh klarifikasi singkat')
      : isCompleted
        ? (isEn
          ? `${displaySteps.length} steps${files.length ? ` • ${files.length} files` : ''}`
          : `${displaySteps.length} langkah${files.length ? ` • ${files.length} berkas` : ''}`)
        : isAborted
          ? (isEn ? 'Stopped' : 'Dihentikan')
          : (isEn ? 'Interrupted' : 'Terganggu');

  const handleSubmitClarification = (replyValue) => {
    const cleanReply = String(replyValue || '').trim();
    if (!cleanReply) return;
    setLocalClarifyAnswered(cleanReply);
    setClarifyDraft('');
    onSubAgentAction?.(message?.id, 'clarify_reply', { reply: cleanReply, subAgentData });
  };

  const stageNames = isEn
    ? ['Planner', 'Engineer', 'Verifier']
    : ['Perencana', 'Konstruktor', 'Verifikator'];

  return (
    <div className="subagent-tree-root">
      {/* Compact AI-Agent Summary Pill — ultra-clean single-line smooth status morph while running */}
      <div className="subagent-pill-row">
        <button
          type="button"
          className={`subagent-summary-pill${isRunning ? ' is-running' : ''}${isCompleted ? ' is-completed' : ''}${isError ? ' is-error' : ''}`}
          onClick={() => {
            userToggledTreeRef.current = true;
            setIsTreeExpanded((prev) => !prev);
          }}
          aria-expanded={isTreeExpanded}
        >
          <span className="subagent-pill-indicator" aria-hidden="true">
            {isRunning ? (
              <span className="subagent-live-spinner" />
            ) : isAwaitingClarification ? (
              <i className="fa-solid fa-circle-question" style={{ color: '#ea580c' }} />
            ) : isCompleted ? (
              <i className="fa-solid fa-check" />
            ) : (
              <i className="fa-solid fa-circle-exclamation" />
            )}
          </span>
          {isRunning ? (
            <span className="subagent-pill-text subagent-pill-smooth-wrap">
              <SmoothWaitingStatus
                userLanguage={userLanguage}
                overrideText={pillLabel}
              />
            </span>
          ) : (
            <span className="subagent-pill-text">{pillLabel}</span>
          )}
          <span className="subagent-pill-meta">{elapsedSec}s</span>
          <i
            className={`fa-solid fa-chevron-down subagent-pill-chevron${isTreeExpanded ? ' open' : ''}`}
            aria-hidden="true"
          />
        </button>

        {isRunning && (
          <button
            type="button"
            className="subagent-stop-chip"
            onClick={() => onSubAgentAction?.(message?.id, 'cancel', subAgentData)}
            title={isEn ? 'Stop Sub-Agent' : 'Hentikan Sub-Agent'}
          >
            <i className="fa-solid fa-stop" style={{ fontSize: '9px' }} />
            <span>{isEn ? 'Stop' : 'Stop'}</span>
          </button>
        )}
      </div>

      {/* Expanded Minimal Execution Tree Drawer (on-demand click only — keeps screen clean & uncluttered!) */}
      {isTreeExpanded && (
        <div className="subagent-tree-drawer">
          <div className="subagent-stage-bar">
            {stageNames.map((name, idx) => {
              const stageNum = idx + 1;
              const isStageDone = isCompleted || currentStage > stageNum;
              const isStageActive = isRunning && currentStage === stageNum;
              return (
                <div
                  key={name}
                  className={`subagent-stage-chip${isStageActive ? ' active' : ''}${isStageDone ? ' done' : ''}`}
                >
                  <span className="subagent-stage-dot" />
                  <span>{name}</span>
                </div>
              );
            })}
            {engineProfile?.label && (
              <span className="dpn-engine-profile-badge">{engineProfile.label}</span>
            )}
            {reviewReport?.verdict && (
              <span className={`dpn-review-badge ${reviewReport.verdict === 'APPROVED' ? 'ok' : 'warn'}`}>
                {reviewReport.verdict === 'APPROVED' ? '✓ Review OK' : `! ${reviewReport.criticalCount} Issue`}
              </span>
            )}
            {!isRunning && checkpoints.length > 0 && sandboxSessionId && (
              <button
                type="button"
                className="dpn-rewind-btn"
                disabled={Boolean(rewindingCpId)}
                onClick={() => handleRewindCheckpoint(checkpoints[0]?.id || 'latest')}
                title={isEn ? 'Rewind sandbox files to previous checkpoint' : 'Kembalikan berkas sandbox ke checkpoint sebelumnya'}
              >
                <i className="fa-solid fa-rotate-left" style={{ fontSize: '10px' }} />
                <span>{rewindingCpId ? '...' : (isEn ? 'Rewind' : 'Rewind')}</span>
              </button>
            )}
          </div>

          {rewindNotice && (
            <div className="dpn-rewind-notice">{rewindNotice}</div>
          )}

          {planItems.length > 0 && (
            <div className="dpn-living-plan-box">
              <div className="dpn-living-plan-title">
                {isEn ? 'Execution Plan' : 'Rencana Kerja'} ({planItems.filter((p) => p.status === 'completed').length}/{planItems.length})
              </div>
              <div className="dpn-living-plan-list">
                {planItems.map((it, pIdx) => (
                  <div key={it.id || pIdx} className={`dpn-plan-item is-${it.status || 'pending'}`}>
                    <span className="dpn-plan-dot" aria-hidden="true">
                      {it.status === 'completed' ? '✓' : it.status === 'in_progress' ? '●' : '○'}
                    </span>
                    <span className="dpn-plan-text">{it.title}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div ref={stepsListRef} className="subagent-step-list">
            {displaySteps.map((step, idx) => {
              const stepId = step.id || `step_${idx}`;
              const stepDone = isCompleted || step.status === 'done';
              const stepRunning = isRunning && !stepDone && idx === displaySteps.length - 1;
              const isStepOpen = expandedStepId === stepId;
              return (
                <div key={stepId} className="subagent-step-item">
                  <button
                    type="button"
                    className="subagent-step-btn"
                    onClick={() => step.detail && setExpandedStepId(isStepOpen ? null : stepId)}
                  >
                    <span className={`subagent-step-icon${stepDone ? ' done' : stepRunning ? ' running' : ''}`}>
                      {stepDone ? (
                        <i className="fa-solid fa-check" />
                      ) : stepRunning ? (
                        <span className="subagent-mini-dot" />
                      ) : (
                        <span className="subagent-idle-dot" />
                      )}
                    </span>
                    <span className="subagent-step-title">{step.title}</span>
                    {step.badge && (
                      <span className="subagent-step-badge">{step.badge}</span>
                    )}
                    {step.detail && (
                      <i
                        className={`fa-solid fa-chevron-right subagent-step-arrow${isStepOpen ? ' open' : ''}`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  {isStepOpen && step.detail && (
                    <div className="subagent-step-detail">{step.detail}</div>
                  )}
                </div>
              );
            })}
          </div>

          {cotText && (
            <div className="subagent-rawlog-section">
              <div className="subagent-rawlog-bar">
                <button
                  type="button"
                  className="subagent-rawlog-toggle"
                  onClick={() => setShowRawLog((prev) => !prev)}
                >
                  <i className="fa-solid fa-terminal" style={{ fontSize: '10px' }} />
                  <span>
                    {showRawLog
                      ? (isEn ? 'Hide execution log' : 'Tutup log proses')
                      : (isEn ? 'View execution log' : 'Lihat log proses')}
                  </span>
                </button>
                {showRawLog && (
                  <button
                    type="button"
                    className="subagent-rawlog-copy"
                    onClick={handleCopyCot}
                  >
                    {copiedCot ? (isEn ? 'Copied' : 'Tersalin') : (isEn ? 'Copy' : 'Salin')}
                  </button>
                )}
              </div>
              {showRawLog && (
                <pre ref={logRef} className="subagent-rawlog-pre">
                  {cotText}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {/* Rate-Limited Minimalist Agent Clarification Card (only when agent genuinely needs critical direction) */}
      {clarification?.question && (
        <div className="dpn-clarify-card">
          <div className="dpn-clarify-header">
            <i className="fa-solid fa-circle-question" />
            <span>{isEn ? 'Agent needs quick clarification' : 'Agent butuh klarifikasi singkat'}</span>
          </div>
          <div className="dpn-clarify-question">{clarification.question}</div>
          {clarification.context && (
            <div className="dpn-clarify-context">{clarification.context}</div>
          )}
          {clarifyAnsweredText ? (
            <div className="dpn-clarify-answered">
              <i className="fa-solid fa-check" />
              <span>{isEn ? `Replied: ${clarifyAnsweredText}` : `Dijawab: ${clarifyAnsweredText}`}</span>
            </div>
          ) : (
            <>
              {Array.isArray(clarification.options) && clarification.options.length > 0 && (
                <div className="dpn-clarify-options">
                  {clarification.options.map((opt, oIdx) => (
                    <button
                      key={`clarify-opt-${oIdx}`}
                      type="button"
                      className="dpn-clarify-option-btn"
                      onClick={() => handleSubmitClarification(opt)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}
              <form
                className="dpn-clarify-input-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSubmitClarification(clarifyDraft);
                }}
              >
                <input
                  type="text"
                  className="dpn-clarify-input"
                  value={clarifyDraft}
                  onChange={(e) => setClarifyDraft(e.target.value)}
                  placeholder={isEn ? 'Or type your preference to continue...' : 'Atau ketik jawaban singkat untuk melanjutkan...'}
                />
                <button
                  type="submit"
                  className="dpn-clarify-send-btn"
                  disabled={!clarifyDraft.trim()}
                >
                  {isEn ? 'Continue' : 'Lanjut'}
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {/* Clean Compact Deliverables Hub OR Interactive Project Framework Folder Tree */}
      {visibleFiles.length > 0 && isProjectFramework && (
        <div className="dpn-project-framework-card">
          <div className="dpn-proj-header">
            <div className="dpn-proj-title-group">
              <span
                className="dpn-proj-framework-badge"
                style={{ background: projectMeta.bg, color: projectMeta.color }}
              >
                <i className={projectMeta.icon} />
              </span>
              <div className="dpn-proj-title-meta">
                <span className="dpn-proj-title">{projectMeta.label}</span>
                <span className="dpn-proj-subtitle">
                  {projectTreeData.folderCount > 0
                    ? `${projectTreeData.folderCount} ${isEn ? (projectTreeData.folderCount === 1 ? 'folder' : 'folders') : 'folder'} • `
                    : ''}
                  {visibleFiles.length} {isEn ? (visibleFiles.length === 1 ? 'file' : 'files') : 'berkas'}
                </span>
              </div>
            </div>
            <div className="subagent-files-bulk-actions">
              <button
                type="button"
                className="subagent-action-pill"
                onClick={() => setIsFrameworkTreeOpen((prev) => !prev)}
                title={isFrameworkTreeOpen ? (isEn ? 'Collapse tree' : 'Lipat struktur') : (isEn ? 'Expand tree' : 'Buka struktur')}
              >
                <i className={`fa-solid ${isFrameworkTreeOpen ? 'fa-chevron-up' : 'fa-chevron-down'}`} style={{ fontSize: '10px' }} />
                <span>{isFrameworkTreeOpen ? (isEn ? 'Hide' : 'Tutup') : (isEn ? 'Files' : 'Struktur')}</span>
              </button>
              {primaryHtmlFile && (
                <button
                  type="button"
                  className="subagent-action-pill primary"
                  onClick={() => setPreviewModalFile(primaryHtmlFile)}
                >
                  <i className="fa-solid fa-play" style={{ fontSize: '10px' }} />
                  <span>Preview Web</span>
                </button>
              )}
              <button
                type="button"
                className="subagent-action-pill"
                onClick={handleDownloadZip}
                disabled={isZipping}
              >
                <i className={`fa-solid ${isZipping ? 'fa-spinner fa-spin' : 'fa-file-zipper'}`} />
                <span>{isZipping ? '...' : '.ZIP'}</span>
              </button>
            </div>
          </div>

          {isFrameworkTreeOpen && (
            <div className="dpn-proj-tree-scroll" role="tree" aria-label={projectMeta.label}>
              {(() => {
                const renderTreeNode = (node, depth = 0) => (
                  <React.Fragment key={node.path || 'root'}>
                    {node.folders.map((folder) => {
                      const isCollapsed = Boolean(collapsedFolders[folder.path]);
                      return (
                        <div key={`dir_${folder.path}`} className="dpn-proj-tree-branch">
                          <button
                            type="button"
                            className="dpn-proj-folder-row"
                            style={{ paddingLeft: `${10 + depth * 16}px` }}
                            onClick={() => toggleProjectFolder(folder.path)}
                            aria-expanded={!isCollapsed}
                          >
                            <i className={`fa-solid ${isCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'} dpn-proj-chevron`} />
                            <i className={`fa-solid ${isCollapsed ? 'fa-folder' : 'fa-folder-open'} dpn-proj-folder-icon`} />
                            <span className="dpn-proj-folder-name">{folder.name}</span>
                            <span className="dpn-proj-folder-count">{folder.totalFiles}</span>
                          </button>
                          {!isCollapsed && renderTreeNode(folder, depth + 1)}
                        </div>
                      );
                    })}
                    {node.files.map((file) => {
                      const isInspecting = inspectedFileId === file.id;
                      const isHtmlOrSvg = /\.(html?|svg)$/i.test(file.name);
                      const isBinaryFile = /\.(zip|rar|7z|pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|gif|mp4|mp3)$/i.test(file.name);
                      const canInspectCode = Boolean(file.content && !isBinaryFile);
                      const diffEntry = diffLedger.find((d) => d.path === file.path || d.path === file.name || (d.path && file.name && d.path.endsWith(`/${file.name}`)));
                      return (
                        <div
                          key={file.id}
                          className={`dpn-proj-file-row${isInspecting ? ' is-selected' : ''}`}
                          style={{ paddingLeft: `${12 + depth * 16}px` }}
                          onClick={() => {
                            if (canInspectCode) {
                              if (isInspecting) {
                                setInspectedFileId(null);
                              } else {
                                setInspectedFileId(file.id);
                                setInspectViewMode('code');
                              }
                            } else {
                              handleOpenInFileViewer(file);
                            }
                          }}
                        >
                          <div className="dpn-proj-file-left">
                            <span
                              className="dpn-proj-file-icon"
                              style={{ background: file.bg || '#fff7ed', color: file.color || '#ea580c' }}
                            >
                              <i className={file.icon || 'fa-solid fa-file-code'} />
                            </span>
                            <span className="dpn-proj-file-name" title={file.path || file.name}>{file.displayName || file.name}</span>
                            {diffEntry && (diffEntry.additions > 0 || diffEntry.deletions > 0) && (
                              <span className="dpn-diff-stat-inline">
                                <span className="dpn-diff-add">+{diffEntry.additions}</span>
                                <span className="dpn-diff-del">-{diffEntry.deletions}</span>
                              </span>
                            )}
                          </div>
                          <div className="dpn-proj-file-right" onClick={(e) => e.stopPropagation()}>
                            <span className="dpn-proj-file-size">{file.sizeFormatted}</span>
                            {canInspectCode && (
                              <button
                                type="button"
                                className={`dpn-proj-mini-btn${isInspecting ? ' active' : ''}`}
                                onClick={() => {
                                  if (isInspecting) {
                                    setInspectedFileId(null);
                                  } else {
                                    setInspectedFileId(file.id);
                                    setInspectViewMode('code');
                                  }
                                }}
                                title={isEn ? 'Inspect code' : 'Lihat kode'}
                              >
                                {isInspecting ? (isEn ? 'Hide' : 'Tutup') : (isEn ? 'Code' : 'Kode')}
                              </button>
                            )}
                            {isHtmlOrSvg && (
                              <button
                                type="button"
                                className="dpn-proj-mini-btn accent"
                                onClick={() => (file.content ? setPreviewModalFile(file) : handleOpenInFileViewer(file))}
                                title="Preview"
                              >
                                Preview
                              </button>
                            )}
                            <button
                              type="button"
                              className="dpn-proj-mini-btn"
                              onClick={() => handleDownloadSingleFile(file)}
                              disabled={downloadingFileId === (file.id || file.name)}
                              title={isEn ? 'Download file' : 'Unduh berkas'}
                            >
                              <i className={`fa-solid ${downloadingFileId === (file.id || file.name) ? 'fa-spinner fa-spin' : 'fa-download'}`} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </React.Fragment>
                );
                return renderTreeNode(projectTreeData.tree, 0);
              })()}
            </div>
          )}

          {/* Single Shared Inline Code / Diff Drawer below the folder tree */}
          {inspectedFileObj && inspectedFileObj.content && (() => {
            const diffEntry = diffLedger.find((d) => d.path === inspectedFileObj.path || d.path === inspectedFileObj.name || (d.path && inspectedFileObj.name && d.path.endsWith(`/${inspectedFileObj.name}`)));
            const hasDiffText = Boolean(diffEntry?.diff);
            return (
              <div className="subagent-code-inspector dpn-proj-inline-inspector">
                <div className="subagent-code-toolbar">
                  <span>{inspectedFileObj.path || inspectedFileObj.name}{inspectedFileObj.lineCount > 0 ? ` (${inspectedFileObj.lineCount} ${isEn ? 'lines' : 'baris'})` : ''}</span>
                  <div className="dpn-code-toolbar-right">
                    {hasDiffText && (
                      <div className="dpn-code-view-switch">
                        <button
                          type="button"
                          className={inspectViewMode === 'code' ? 'active' : ''}
                          onClick={() => setInspectViewMode('code')}
                        >
                          {isEn ? 'Code' : 'Kode'}
                        </button>
                        <button
                          type="button"
                          className={inspectViewMode === 'diff' ? 'active' : ''}
                          onClick={() => setInspectViewMode('diff')}
                        >
                          Diff
                        </button>
                      </div>
                    )}
                    <button type="button" onClick={() => handleCopyFileCode(inspectedFileObj)}>
                      {copiedFileId === inspectedFileObj.id ? '✓ Tersalin' : (isEn ? 'Copy' : 'Salin')}
                    </button>
                    <button type="button" onClick={() => setInspectedFileId(null)}>
                      {isEn ? 'Close' : 'Tutup'}
                    </button>
                  </div>
                </div>
                {inspectViewMode === 'diff' && hasDiffText ? (
                  <pre className="subagent-code-pre dpn-diff-pre">
                    {diffEntry.diff.split('\n').map((ln, lIdx) => (
                      <div
                        key={lIdx}
                        className={`dpn-diff-line${ln.startsWith('+') && !ln.startsWith('+++') ? ' is-add' : ln.startsWith('-') && !ln.startsWith('---') ? ' is-del' : ln.startsWith('@@') ? ' is-hunk' : ''}`}
                      >
                        {ln || ' '}
                      </div>
                    ))}
                  </pre>
                ) : (
                  <pre className="subagent-code-pre">
                    <code>
                      {renderHighlightedCode(highlightCode(inspectedFileObj.content || '', inspectedFileObj.language || 'javascript'))}
                    </code>
                  </pre>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {visibleFiles.length > 0 && !isProjectFramework && (
        <div className="subagent-files-card">
          <div className="subagent-files-header">
            <span className="subagent-files-title">
              <i className="fa-regular fa-folder-open" style={{ marginRight: '6px', color: '#ea580c' }} />
              {isEn ? `Generated Files (${visibleFiles.length})` : `Berkas Hasil (${visibleFiles.length})`}
            </span>
            <div className="subagent-files-bulk-actions">
              {primaryHtmlFile && (
                <button
                  type="button"
                  className="subagent-action-pill primary"
                  onClick={() => setPreviewModalFile(primaryHtmlFile)}
                >
                  <i className="fa-solid fa-play" style={{ fontSize: '10px' }} />
                  <span>Preview Web</span>
                </button>
              )}
              {visibleFiles.length > 1 && (
                <button
                  type="button"
                  className="subagent-action-pill"
                  onClick={handleDownloadZip}
                  disabled={isZipping}
                >
                  <i className={`fa-solid ${isZipping ? 'fa-spinner fa-spin' : 'fa-file-zipper'}`} />
                  <span>{isZipping ? '...' : '.ZIP'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="subagent-files-list">
            {visibleFiles.map((file) => {
              const isInspecting = inspectedFileId === file.id;
              const isHtmlOrSvg = /\.(html?|svg)$/i.test(file.name);
              const isBinaryFile = /\.(zip|rar|7z|pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|gif|mp4|mp3)$/i.test(file.name);
              const canInspectCode = Boolean(file.content && !isBinaryFile);
              const diffEntry = diffLedger.find((d) => d.path === file.path || d.path === file.name || (d.path && file.name && d.path.endsWith(`/${file.name}`)));
              const hasDiffText = Boolean(diffEntry?.diff);
              return (
                <div key={file.id} className="subagent-file-item">
                  <div className="subagent-file-row">
                    <div className="subagent-file-info">
                      <span
                        className="subagent-file-icon"
                        style={{
                          background: file.bg || '#fff7ed',
                          color: file.color || '#ea580c'
                        }}
                      >
                        <i className={file.icon || 'fa-solid fa-file-code'} />
                      </span>
                      <div className="subagent-file-meta-col">
                        <span className="subagent-file-name">{file.name}</span>
                        <span className="subagent-file-submeta">
                          {file.badge}{file.lineCount > 0 ? ` • ${file.lineCount} ${isEn ? 'lines' : 'baris'}` : ''} • {file.sizeFormatted}
                          {diffEntry && (diffEntry.additions > 0 || diffEntry.deletions > 0) && (
                            <span className="dpn-diff-stat-inline">
                              <span className="dpn-diff-add">+{diffEntry.additions}</span>
                              <span className="dpn-diff-del">-{diffEntry.deletions}</span>
                            </span>
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="subagent-file-actions">
                      {canInspectCode && (
                        <button
                          type="button"
                          className={`subagent-file-btn${isInspecting ? ' active' : ''}`}
                          onClick={() => {
                            if (isInspecting) {
                              setInspectedFileId(null);
                            } else {
                              setInspectedFileId(file.id);
                              setInspectViewMode('code');
                            }
                          }}
                        >
                          {isInspecting ? (isEn ? 'Hide' : 'Tutup') : (isEn ? 'Code' : 'Kode')}
                        </button>
                      )}
                      <button
                        type="button"
                        className="subagent-file-btn accent"
                        onClick={() => (isHtmlOrSvg && file.content ? setPreviewModalFile(file) : handleOpenInFileViewer(file))}
                      >
                        {isHtmlOrSvg ? 'Preview' : (isEn ? 'View' : 'Lihat')}
                      </button>
                      <button
                        type="button"
                        className="subagent-file-btn dark"
                        onClick={() => handleDownloadSingleFile(file)}
                        disabled={downloadingFileId === (file.id || file.name)}
                      >
                        {downloadingFileId === (file.id || file.name)
                          ? '...'
                          : (isEn ? 'Save' : 'Unduh')}
                      </button>
                    </div>
                  </div>

                  {isInspecting && canInspectCode && (
                    <div className="subagent-code-inspector">
                      <div className="subagent-code-toolbar">
                        <span>{file.name} ({file.lineCount} baris)</span>
                        <div className="dpn-code-toolbar-right">
                          {hasDiffText && (
                            <div className="dpn-code-view-switch">
                              <button
                                type="button"
                                className={inspectViewMode === 'code' ? 'active' : ''}
                                onClick={() => setInspectViewMode('code')}
                              >
                                {isEn ? 'Code' : 'Kode'}
                              </button>
                              <button
                                type="button"
                                className={inspectViewMode === 'diff' ? 'active' : ''}
                                onClick={() => setInspectViewMode('diff')}
                              >
                                Diff
                              </button>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopyFileCode(file)}
                          >
                            {copiedFileId === file.id ? '✓ Tersalin' : 'Salin Kode'}
                          </button>
                        </div>
                      </div>
                      {inspectViewMode === 'diff' && hasDiffText ? (
                        <pre className="subagent-code-pre dpn-diff-pre">
                          {diffEntry.diff.split('\n').map((ln, lIdx) => (
                            <div
                              key={lIdx}
                              className={`dpn-diff-line${ln.startsWith('+') && !ln.startsWith('+++') ? ' is-add' : ln.startsWith('-') && !ln.startsWith('---') ? ' is-del' : ln.startsWith('@@') ? ' is-hunk' : ''}`}
                            >
                              {ln || ' '}
                            </div>
                          ))}
                        </pre>
                      ) : (
                        <pre className="subagent-code-pre">
                          <code>
                            {renderHighlightedCode(highlightCode(file.content || '', file.language || 'javascript'))}
                          </code>
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Live Headless Screenshot Preview captured by Agentic Sandbox */}
      {subAgentData?.screenshotUrl && (
        <div className="subagent-screenshot-preview" style={{ marginTop: '10px', border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden', background: '#0f172a' }}>
          <img
            src={subAgentData.screenshotUrl}
            alt="Preview visual sandbox"
            style={{ width: '100%', maxHeight: '260px', objectFit: 'cover', display: 'block', cursor: 'pointer' }}
            onClick={() => onImageClick?.(subAgentData.screenshotUrl)}
          />
        </div>
      )}

      {/* Final Sub-Agent Markdown Summary */}
      {finalAnswer && (
        <div className="subagent-final-explanation" style={{ marginTop: '12px' }}>
          <FormattedMessageBody
            text={finalAnswer}
            isStreaming={isRunning}
            message={message}
            userLanguage={userLanguage}
            onNavigate={onNavigate}
            handleImageClick={onImageClick}
            handleUpscaleHD={onUpscaleHD}
            hdUpscalingMap={hdUpscalingMap}
          />
        </div>
      )}

      {/* Clean Responsive Web Live Preview Modal */}
      {previewModalFile && (() => {
        const previewOverlay = (
          <div
            className="subagent-preview-overlay"
            onClick={() => setPreviewModalFile(null)}
          >
            <div
              className="subagent-preview-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="subagent-preview-toolbar">
                <div className="subagent-preview-title">
                  <i className="fa-solid fa-bolt" style={{ color: '#ea580c' }} />
                  <span>Preview — {previewModalFile.name}</span>
                </div>

                <div className="subagent-preview-controls">
                  {['desktop', 'tablet', 'mobile'].map((vp) => (
                    <button
                      key={vp}
                      type="button"
                      className={`subagent-vp-btn${previewViewport === vp ? ' active' : ''}`}
                      onClick={() => setPreviewViewport(vp)}
                    >
                      {vp === 'desktop' ? 'Desktop' : vp === 'tablet' ? 'Tablet' : 'Mobile'}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="subagent-vp-btn"
                    onClick={() => setPreviewKey((k) => k + 1)}
                    title="Reload"
                  >
                    <i className="fa-solid fa-rotate-right" />
                  </button>
                  <button
                    type="button"
                    className="subagent-vp-btn primary"
                    onClick={handleOpenPreviewNewTab}
                  >
                    ↗ Tab Baru
                  </button>
                  <button
                    type="button"
                    className="subagent-vp-btn close"
                    onClick={() => setPreviewModalFile(null)}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className={`subagent-preview-stage${previewViewport === 'desktop' ? ' full' : ''}`}>
                <iframe
                  key={previewKey}
                  title={`SubAgent Preview ${previewModalFile.name}`}
                  srcDoc={bundledPreviewHtml}
                  sandbox="allow-scripts allow-modals allow-forms allow-popups allow-same-origin"
                  className="subagent-preview-iframe"
                  style={{
                    width: previewViewport === 'mobile' ? '390px' : previewViewport === 'tablet' ? '768px' : '100%',
                    borderRadius: previewViewport === 'desktop' ? '0' : '12px'
                  }}
                />
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(previewOverlay, document.body) : previewOverlay;
      })()}

      {viewerModalFile && (
        <FileViewer
          mode="modal"
          file={viewerModalFile}
          onDownload={() => handleDownloadSingleFile(viewerModalFile)}
          onClose={() => setViewerModalFile(null)}
          userLanguage={userLanguage}
        />
      )}
    </div>
  );
});

export default SubAgentOrchestratorCard;
