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
  const finalAnswer = subAgentData?.finalAnswer || '';
  const elapsedSec = subAgentData?.elapsedSec || '0.2';
  const isEn = userLanguage === 'en';

  const primaryHtmlFile = useMemo(
    () => files.find((f) => /\.(html?|svg)$/i.test(f.name)) || null,
    [files]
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

      {/* Clean Compact Deliverables Hub (Only rendered when files are produced) */}
      {files.length > 0 && (
        <div className="subagent-files-card">
          <div className="subagent-files-header">
            <span className="subagent-files-title">
              <i className="fa-regular fa-folder-open" style={{ marginRight: '6px', color: '#ea580c' }} />
              {isEn ? `Generated Files (${files.length})` : `Berkas Hasil (${files.length})`}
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
              {files.length > 1 && (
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
            {files.map((file) => {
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
