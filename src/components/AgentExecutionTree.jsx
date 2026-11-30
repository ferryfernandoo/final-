import React, { useState, useEffect, useRef } from 'react';

/**
 * Helper to unescape XML entities in detail strings
 */
function unescapeXml(safe) {
  if (!safe) return '';
  return String(safe)
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Format step title to match Claude / Cursor / Antigravity Agent design
 * e.g. "Thought for 1s", "Ran git status", "Explored 1 file", etc.
 */
export function formatExecutionStepTitle(step, lang) {
  const currentLang = lang || (typeof window !== 'undefined' && localStorage.getItem('deepernova_language')) || 'id';
  const type = step.type || '';
  const title = (step.title || '').trim();
  const meta = (step.meta || '').trim();
  const dur = step.duration || '2s';

  if (currentLang === 'en') {
    switch (type) {
      case 'thought':
        return `Thinking for ${step.duration || '1s'}`;
      case 'command':
      case 'terminal':
        return `Terminal command executed · ${dur}`;
      case 'write':
      case 'file_write':
      case 'file':
        return `Created file ${meta || title || 'file'} · ${step.duration || '1s'}`;
      case 'patch':
      case 'patch_file':
        return `Patched ${meta || title || 'file'} · ${step.duration || '1s'}`;
      case 'grep':
      case 'grep_search':
        return `Grep code search ${meta ? `"${meta}"` : ''} · ${step.duration || '1s'}`;
      case 'revert':
      case 'revert_file':
        return `Rollback ${meta || title || 'file'} · ${step.duration || '1s'}`;
      case 'delete':
      case 'file_delete':
        return `Deleted ${meta || title || 'file'} · ${step.duration || '1s'}`;
      case 'execute':
      case 'execute_code':
      case 'run_code':
        return `Executed sandbox code · ${dur}`;
      case 'read':
      case 'read_file':
        return `Read ${meta || 'file'} · ${step.duration || '1s'}`;
      case 'check':
      case 'verify_file':
        return `Verified ${meta || 'file'} · ${step.duration || '1s'}`;
      case 'search':
      case 'search_web':
        return `Deepernova Web Search · ${step.duration || '1s'}`;
      case 'screenshot':
        return `Web preview screenshot · ${step.duration || '1s'}`;
      case 'preview':
        return `Interactive web preview · ${step.duration || '1s'}`;
      case 'skill':
      case 'read_skill':
        return `📖 Read Skill: ${meta || title} · ${step.duration || '1s'}`;
      case 'search_skill':
        return `🔍 Search Skill Library: ${meta || title} · ${step.duration || '1s'}`;
      case 'healing':
        return `Self-Healing & Auto-repair · ${dur}`;
      default:
        if (/terminal/i.test(title)) return `Terminal command executed · ${dur}`;
        if (/berkas|file/i.test(title)) return `Created file ${meta || title} · ${step.duration || '1s'}`;
        return `${title || 'Action executed'} · ${dur}`;
    }
  }

  if (currentLang === 'zh') {
    switch (type) {
      case 'thought':
        return `思考用时 ${step.duration || '1s'}`;
      case 'command':
      case 'terminal':
        return `终端指令已执行 · ${dur}`;
      case 'write':
      case 'file_write':
      case 'file':
        return `创建文件 ${meta || title || '文件'} · ${step.duration || '1s'}`;
      case 'patch':
      case 'patch_file':
        return `补丁更新 ${meta || title || '文件'} · ${step.duration || '1s'}`;
      case 'grep':
      case 'grep_search':
        return `代码检索 ${meta ? `"${meta}"` : ''} · ${step.duration || '1s'}`;
      case 'revert':
      case 'revert_file':
        return `回滚文件 ${meta || title || '文件'} · ${step.duration || '1s'}`;
      case 'delete':
      case 'file_delete':
        return `删除文件 ${meta || title || '文件'} · ${step.duration || '1s'}`;
      case 'execute':
      case 'execute_code':
      case 'run_code':
        return `运行沙盒代码 · ${dur}`;
      case 'read':
      case 'read_file':
        return `读取文件 ${meta || '文件'} · ${step.duration || '1s'}`;
      case 'check':
      case 'verify_file':
        return `校验文件 ${meta || '文件'} · ${step.duration || '1s'}`;
      case 'search':
      case 'search_web':
        return `Deepernova 联网搜索 · ${step.duration || '1s'}`;
      case 'screenshot':
        return `网页快照截图 · ${step.duration || '1s'}`;
      case 'preview':
        return `交互式网页预览 · ${step.duration || '1s'}`;
      case 'skill':
      case 'read_skill':
        return `📖 查阅技能：${meta || title} · ${step.duration || '1s'}`;
      case 'search_skill':
        return `🔍 检索技能库：${meta || title} · ${step.duration || '1s'}`;
      case 'healing':
        return `自主故障自愈 · ${dur}`;
      default:
        if (/terminal/i.test(title)) return `终端指令已执行 · ${dur}`;
        if (/berkas|file/i.test(title)) return `创建文件 ${meta || title} · ${step.duration || '1s'}`;
        return `${title || '操作已执行'} · ${dur}`;
    }
  }

  switch (type) {
    case 'thought':
      return `Berpikir selama ${step.duration || '1s'}`;
    case 'command':
    case 'terminal':
      return `Perintah terminal dieksekusi · ${dur}`;
    case 'write':
    case 'file_write':
    case 'file':
      return `Membuat berkas ${meta || title || 'berkas'} · ${step.duration || '1s'}`;
    case 'patch':
    case 'patch_file':
      return `Patch diff ${meta || title || 'berkas'} · ${step.duration || '1s'}`;
    case 'grep':
    case 'grep_search':
      return `Grep pencarian kode ${meta ? `"${meta}"` : ''} · ${step.duration || '1s'}`;
    case 'revert':
    case 'revert_file':
      return `Rollback berkas ${meta || title || 'berkas'} · ${step.duration || '1s'}`;
    case 'delete':
    case 'file_delete':
      return `Menghapus berkas ${meta || title || 'berkas'} · ${step.duration || '1s'}`;
    case 'execute':
    case 'execute_code':
    case 'run_code':
      return `Eksekusi kode sandbox · ${dur}`;
    case 'read':
    case 'read_file':
      return `Membaca berkas ${meta || 'berkas'} · ${step.duration || '1s'}`;
    case 'check':
    case 'verify_file':
      return `Memverifikasi berkas ${meta || 'berkas'} · ${step.duration || '1s'}`;
    case 'search':
    case 'search_web':
      return `Pencarian Deepernova Search · ${step.duration || '1s'}`;
    case 'screenshot':
      return `Tangkapan layar web preview · ${step.duration || '1s'}`;
    case 'preview':
      return `Pratinjau web interaktif · ${step.duration || '1s'}`;
    case 'skill':
    case 'read_skill':
      return `📖 Membaca Skill: ${meta || title} · ${step.duration || '1s'}`;
    case 'search_skill':
      return `🔍 Menelusuri Pustaka Skill: ${meta || title} · ${step.duration || '1s'}`;
    case 'healing':
      return `Perbaikan Mandiri (Self-Healing) · ${dur}`;
    default:
      if (/terminal/i.test(title)) return `Perintah terminal dieksekusi · ${dur}`;
      if (/berkas|file/i.test(title)) return `Membuat berkas ${meta || title} · ${step.duration || '1s'}`;
      return `${title || 'Aksi dieksekusi'} · ${dur}`;
  }
}

/**
 * Extract structured search result items from step
 */
export function extractSearchResults(step) {
  if (!step) return [];
  if (Array.isArray(step.results) && step.results.length > 0) return step.results;
  if (Array.isArray(step.sources) && step.sources.length > 0) return step.sources;

  const text = step.detail || step.command || '';
  if (!text) return [];

  const items = [];
  const blocks = text.split(/\n\s*\n/);
  for (const b of blocks) {
    const urlMatch = b.match(/URL:\s*(https?:\/\/[^\s]+)/i) || b.match(/(https?:\/\/[^\s]+)/i);
    if (urlMatch) {
      const url = urlMatch[1];
      let domain = '';
      try { domain = new URL(url).hostname.replace(/^www\./i, ''); } catch (e) { }
      const firstLine = b.split('\n')[0].replace(/^[\d+.-]\s*/, '').trim();
      const title = firstLine && !firstLine.startsWith('URL:') ? firstLine : (domain || 'Sumber Terverifikasi');
      items.push({
        title,
        url,
        link: url,
        domain,
        snippet: b.replace(urlMatch[0], '').trim()
      });
    }
  }
  return items;
}

export function stripActionPillTags(rawText = '') {
  if (!rawText) return '';
  return String(rawText)
    .replace(/<action_pill\b[^>]*>[\s\S]*?<\/action_pill>/gi, '')
    .replace(/<\/?action_pill\b[^>]*>/gi, '')
    .replace(/<action_pill[\s\S]*$/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function readPillAttr(attrs = '', name = '') {
  const m = String(attrs || '').match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return (m && (m[1] ?? m[2])) || '';
}

/**
 * Clean & Extract action pills and thoughts into discrete steps,
 * including stripping any <think>/<thought> or partial streaming <action_pill> tags
 * so raw XML never leaks into the chat bubble.
 */
export function extractExecutionStepsAndCleanContent(rawContent, reasoning = '', chainOfWork = []) {
  let content = String(rawContent || '');
  let combinedReasoning = String(reasoning || '').trim();
  const steps = [];

  // 0. Extract closed <think>, <thought>, <thinking>, <reasoning> tags from content
  const closedThoughtRegex = /<(?:think|thought|thinking|reasoning)>([\s\S]*?)<\/(?:think|thought|thinking|reasoning)>/gi;
  let tMatch;
  while ((tMatch = closedThoughtRegex.exec(content)) !== null) {
    const extracted = tMatch[1].trim();
    if (extracted && !combinedReasoning.includes(extracted)) {
      combinedReasoning += (combinedReasoning ? '\n\n' : '') + extracted;
    }
  }
  content = content.replace(closedThoughtRegex, '');

  // Strip unclosed <think> / <thought> tag at the end while streaming
  const unclosedThoughtRegex = /<(?:think|thought|thinking|reasoning)>([\s\S]*)$/i;
  const unclosedThoughtMatch = content.match(unclosedThoughtRegex);
  if (unclosedThoughtMatch) {
    const extracted = unclosedThoughtMatch[1].trim();
    if (extracted && !combinedReasoning.includes(extracted)) {
      combinedReasoning += (combinedReasoning ? '\n\n' : '') + extracted;
    }
    content = content.replace(unclosedThoughtRegex, '');
  }

  // 1. Thought / Reasoning step
  if (combinedReasoning) {
    steps.push({
      id: 'step_thought',
      type: 'thought',
      title: 'Penalaran & strategi',
      duration: '1s',
      detail: combinedReasoning,
      status: 'completed'
    });
  }

  // 2. Chain of Work items from backend
  if (Array.isArray(chainOfWork)) {
    chainOfWork.forEach((cow, idx) => {
      steps.push({
        id: cow.id || `cow_${idx}`,
        type: cow.type || 'command',
        title: cow.title || 'Langkah eksekusi',
        command: cow.command || cow.meta || '',
        meta: cow.meta || '',
        detail: cow.detail || cow.output || '',
        status: cow.status || 'completed',
        results: cow.results || cow.sources || [],
        sources: cow.sources || cow.results || []
      });
    });
  }

  // 3. Extract any legacy <action_pill ...>...</action_pill> tags regardless of attribute order
  const pillRegex = /<action_pill\b([^>]*)>([\s\S]*?)<\/action_pill>/gi;
  let match;
  while ((match = pillRegex.exec(content)) !== null) {
    const attrs = match[1] || '';
    const pillId = readPillAttr(attrs, 'id');
    if (pillId && !steps.some(s => s.id === pillId)) {
      steps.push({
        id: pillId,
        type: readPillAttr(attrs, 'type') || 'command',
        title: readPillAttr(attrs, 'title') || 'Langkah eksekusi',
        meta: readPillAttr(attrs, 'meta') || '',
        status: readPillAttr(attrs, 'status') || 'completed',
        detail: unescapeXml(match[2] || '')
      });
    }
  }

  const cleanContent = stripActionPillTags(content);

  return { cleanContent, steps };
}

/**
 * ============================================================================
 * ⚡ ULTRA-CLEAN MINIMALIST EXECUTION TREE
 * Collapsed by default (even while streaming) so the UI stays calm & simple.
 * Shows a single quiet status line; click to expand steps if needed.
 * ============================================================================
 */
export default function AgentExecutionTree({
  steps = [],
  isStreaming = false,
  startTime = null,
  duration = null,
  onSelectFile,
  onOpenDrawer,
  language
}) {
  const currentLang = language || (typeof window !== 'undefined' && localStorage.getItem('deepernova_language')) || 'id';
  // Brief 2-second auto-peek while streaming, then auto-collapses so screen stays crisp; click to inspect from bottom!
  const [isTreeOpen, setIsTreeOpen] = useState(false);
  const [activeStepId, setActiveStepId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [elapsedSec, setElapsedSec] = useState(1);
  const listRef = useRef(null);
  const hasAutoPeekedRef = useRef(false);
  const userToggledRef = useRef(false);
  const prevOpenRef = useRef(false);
  const autoPeekTimerRef = useRef(null);
  const hasSteps = steps.length > 0;

  useEffect(() => {
    if (isStreaming && hasSteps && !hasAutoPeekedRef.current && !userToggledRef.current) {
      hasAutoPeekedRef.current = true;
      setIsTreeOpen(true);
      if (autoPeekTimerRef.current) clearTimeout(autoPeekTimerRef.current);
      autoPeekTimerRef.current = setTimeout(() => {
        autoPeekTimerRef.current = null;
        if (!userToggledRef.current) {
          setIsTreeOpen(false);
        }
      }, 2000);
    } else if (!isStreaming && !userToggledRef.current) {
      if (autoPeekTimerRef.current) {
        clearTimeout(autoPeekTimerRef.current);
        autoPeekTimerRef.current = null;
      }
      setIsTreeOpen(false);
    }
  }, [isStreaming, hasSteps]);

  useEffect(() => () => {
    if (autoPeekTimerRef.current) clearTimeout(autoPeekTimerRef.current);
  }, []);

  useEffect(() => {
    const justOpened = isTreeOpen && !prevOpenRef.current;
    prevOpenRef.current = isTreeOpen;
    if (!isTreeOpen || !listRef.current) return;
    const el = listRef.current;
    const isNearBottom = (el.scrollHeight - el.scrollTop - el.clientHeight) < 56;
    if (justOpened || (isStreaming && isNearBottom)) {
      requestAnimationFrame(() => {
        if (listRef.current) {
          listRef.current.scrollTop = listRef.current.scrollHeight;
        }
      });
    }
  }, [isTreeOpen, steps.length, isStreaming]);

  useEffect(() => {
    if (!isStreaming || !startTime) return;
    const timer = setInterval(() => {
      const sec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
      setElapsedSec(sec);
    }, 1000);
    return () => clearInterval(timer);
  }, [isStreaming, startTime]);

  if (!steps || (steps.length === 0 && !isStreaming)) {
    return null;
  }

  const formatDurationText = (sec) => {
    if (!sec || sec < 60) return `${sec || 1}d`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s > 0 ? `${m}m ${s}d` : `${m}m`;
  };

  const durText = duration || (elapsedSec ? formatDurationText(elapsedSec) : null);
  const lastStep = steps.length > 0 ? steps[steps.length - 1] : null;
  const activeStepTitle = lastStep
    ? formatExecutionStepTitle(lastStep, currentLang).replace(/\s*·\s*\d+[smhd].*$/i, '')
    : (currentLang === 'zh' ? '正在处理任务...' : currentLang === 'en' ? 'Processing task...' : 'Memproses permintaan...');

  const mainLabel = isStreaming
    ? activeStepTitle
    : (currentLang === 'zh' ? `${steps.length} 个步骤已完成` : currentLang === 'en' ? `${steps.length} steps completed` : `${steps.length} langkah selesai`);

  const handleCopyText = (e, text, idKey) => {
    e.stopPropagation();
    if (text) {
      navigator.clipboard?.writeText(text);
      setCopiedId(idKey);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  return (
    <div className={`agent-execution-tree ${isTreeOpen ? 'is-open' : 'is-collapsed'}`}>
      <button
        type="button"
        className="agent-tree-summary-row"
        onClick={() => {
          userToggledRef.current = true;
          setIsTreeOpen((prev) => !prev);
        }}
        title={isTreeOpen
          ? (currentLang === 'zh' ? "收起执行详情" : currentLang === 'en' ? "Hide execution steps" : "Sembunyikan rincian langkah")
          : (currentLang === 'zh' ? "查看 AI 执行链路详情" : currentLang === 'en' ? "View AI execution steps" : "Lihat rincian langkah kerja AI")}
      >
        <div className="agent-tree-summary-left">
          {isStreaming ? (
            <span className="agent-tree-live-spinner">
              <i className="fa-solid fa-circle-notch fa-spin" />
            </span>
          ) : (
            <span className="agent-tree-done-icon">
              <i className="fa-solid fa-check" />
            </span>
          )}
          <span className="agent-tree-summary-text">{mainLabel}</span>
          {durText && <span className="agent-tree-summary-time">· {durText}</span>}
        </div>
        <span className="agent-tree-summary-chevron">
          <i className={`fa-solid fa-chevron-${isTreeOpen ? 'up' : 'down'}`} />
        </span>
      </button>

      {isTreeOpen && steps.length > 0 && (
        <div
          ref={listRef}
          className="agent-tree-items-list"
          style={{ maxHeight: '220px', overflowY: 'auto', overscrollBehavior: 'contain' }}
        >
          {steps.map((step, idx) => {
            const stepId = step.id || `step_${idx}`;
            const isExpanded = activeStepId === stepId;
            const formattedTitle = formatExecutionStepTitle(step).replace(/\s*·\s*\d+[smhd].*$/i, '');
            const rawDetail = step.detail ? String(step.detail).trim() : '';
            const isWriteOrFile = ['write', 'file_write', 'file', 'patch', 'patch_file'].includes(step.type);
            const isSearch = ['search', 'search_web'].includes(step.type);
            const searchResults = isSearch ? extractSearchResults(step) : [];
            const isFailed = step.status === 'failed';
            const detailText = rawDetail || step.command || step.meta || '';

            return (
              <div key={stepId} className="agent-tree-node">
                <div
                  className={`agent-tree-node-row ${isExpanded ? 'is-open' : ''} ${isFailed ? 'is-failed' : ''}`}
                  onClick={() => detailText && setActiveStepId(isExpanded ? null : stepId)}
                >
                  <span className="agent-tree-node-title">{formattedTitle}</span>
                  {detailText && (
                    <span className="agent-tree-node-chevron">{isExpanded ? '▾' : '›'}</span>
                  )}
                </div>

                {isExpanded && detailText && (
                  <div className="agent-tree-node-drawer">
                    {isSearch && searchResults.length > 0 && (
                      <div className="agent-tree-search-bubbles-wrap">
                        {searchResults.slice(0, 6).map((res, rIdx) => {
                          let domain = res.domain || '';
                          if (!domain && (res.url || res.link)) {
                            try { domain = new URL(res.url || res.link).hostname.replace(/^www\./i, ''); } catch (e) { }
                          }
                          return (
                            <a
                              key={`search_r_${rIdx}`}
                              href={res.url || res.link || '#'}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="agent-search-bubble-item"
                            >
                              <div className="agent-search-bubble-info">
                                <span className="agent-search-bubble-domain">{domain || 'Web'}</span>
                                <span className="agent-search-bubble-title">{res.title || domain}</span>
                              </div>
                            </a>
                          );
                        })}
                      </div>
                    )}

                    <pre className="agent-tree-drawer-code">
                      {detailText.length > 2000 ? detailText.slice(0, 2000) + '\n...' : detailText}
                    </pre>

                    <div className="agent-tree-drawer-actions">
                      <button
                        type="button"
                        className="agent-tree-copy-btn"
                        onClick={(e) => handleCopyText(e, detailText, stepId)}
                      >
                        <i className={copiedId === stepId ? "fa-solid fa-check" : "fa-regular fa-copy"} />
                        <span>{copiedId === stepId ? 'Tersalin' : 'Salin'}</span>
                      </button>
                      {isWriteOrFile && step.meta && (
                        <button
                          type="button"
                          className="agent-tree-editor-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectFile?.(step.meta);
                            onOpenDrawer?.('files');
                          }}
                        >
                          <i className="fa-solid fa-code" />
                          <span>Buka di Workspace</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

