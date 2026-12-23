import React, { useState, useMemo, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const EXT_MAP = {
  html: 'html',
  svg: 'svg',
  diagram: 'svg',
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  python: 'py',
  py: 'py',
  css: 'css',
  json: 'json',
  sql: 'sql',
  markdown: 'md',
  md: 'md',
  bash: 'sh',
  sh: 'sh'
};

const MIME_MAP = {
  html: 'text/html;charset=utf-8',
  svg: 'image/svg+xml;charset=utf-8',
  md: 'text/markdown;charset=utf-8',
  json: 'application/json;charset=utf-8'
};

function sanitizeSvgForArtifact(raw) {
  if (!raw) return '';
  const start = raw.search(/<svg[\s>]/i);
  if (start === -1) return '';
  let s = raw.slice(start)
    .replace(/<script[\s\S]*?(?:<\/script>|$)/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
  s = s.replace(/<svg([^>]*)>/i, (_m, attrs) => {
    let a = attrs || '';
    if (!/\bxmlns\s*=/i.test(a)) a += ' xmlns="http://www.w3.org/2000/svg"';
    if (!/\bviewBox\s*=/i.test(a)) {
      const w = a.match(/\bwidth\s*=\s*["']?(\d+)/i)?.[1] || '720';
      const h = a.match(/\bheight\s*=\s*["']?(\d+)/i)?.[1] || '420';
      a += ` viewBox="0 0 ${w} ${h}"`;
    }
    a = a.replace(/\s+\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<svg${a} width="100%" preserveAspectRatio="xMidYMid meet">`;
  });
  return s;
}

function deriveArtifactTitle(kind, lang, code, convTitle, idx) {
  if (kind === 'html') {
    const titleMatch = code.match(/<title[^>]*>([^<]{2,60})<\/title>/i) || code.match(/<h1[^>]*>([^<]{2,60})<\/h1>/i);
    if (titleMatch) return titleMatch[1].trim();
    return convTitle ? `${convTitle} (HTML App)` : `Interactive App #${idx}`;
  }
  if (kind === 'svg') {
    const titleMatch = code.match(/<title[^>]*>([^<]{2,60})<\/title>/i) || code.match(/<text[^>]*>([^<]{2,48})<\/text>/i);
    if (titleMatch) return titleMatch[1].trim();
    return convTitle ? `${convTitle} (Diagram)` : `SVG Diagram #${idx}`;
  }
  if (kind === 'document') {
    const h1 = code.match(/^#\s+(.{2,60})/m);
    if (h1) return h1[1].trim();
    return convTitle ? `${convTitle} (Dokumen)` : `Document #${idx}`;
  }
  const fnMatch = code.match(/(?:function|class|def|const)\s+([A-Za-z_]\w{1,36})/);
  if (fnMatch) return `${fnMatch[1]} (${lang.toUpperCase()})`;
  return `${(lang || 'CODE').toUpperCase()} Snippet #${idx}`;
}

function extractArtifactsFromMessages(msgList, convTitle = '', convId = 'current', isCurrentRoom = true) {
  if (!Array.isArray(msgList)) return [];
  const items = [];
  const codeBlockRegex = /```([a-zA-Z0-9_-]*)\s*\n([\s\S]*?)```/g;

  msgList.forEach((m, mIdx) => {
    if (!m || m.sender === 'user' || m.role === 'user') return;
    const text = String(m.text || m.content || '');
    if (!text) return;

    let match;
    let bIdx = 0;
    codeBlockRegex.lastIndex = 0;
    while ((match = codeBlockRegex.exec(text)) !== null) {
      bIdx += 1;
      const rawLang = (match[1] || '').toLowerCase().trim();
      const code = (match[2] || '').trim();
      if (!code) continue;

      const lineCount = code.split('\n').length;
      const isSvg = rawLang === 'svg' || rawLang === 'diagram' || /^<svg[\s>]/i.test(code);
      const isHtml = !isSvg && (rawLang === 'html' || /^<!doctype\s+html|^<html[\s>]/i.test(code) || (rawLang === '' && /<(?:div|section|main|style|canvas|form)\b/i.test(code) && lineCount >= 8));
      const isDoc = rawLang === 'markdown' || rawLang === 'md';

      // Skip tiny 1-3 line throwaway code snippets unless SVG/HTML/MD
      if (!isSvg && !isHtml && !isDoc && lineCount < 5) continue;

      const kind = isSvg ? 'svg' : (isHtml ? 'html' : (isDoc ? 'document' : 'code'));
      const lang = isSvg ? 'svg' : (isHtml ? 'html' : (isDoc ? 'md' : (rawLang || 'text')));
      const title = deriveArtifactTitle(kind, lang, code, convTitle, items.length + 1);

      items.push({
        id: `${convId}_${m.id || mIdx}_${bIdx}`,
        convId,
        convTitle: convTitle || 'Obrolan Aktif',
        isCurrentRoom,
        kind,
        lang,
        title,
        code,
        lineCount,
        timestamp: m.timestamp || Date.now(),
        canPreview: kind === 'html' || kind === 'svg' || kind === 'document'
      });
    }
  });

  return items;
}

const ClaudeArtifactsPanel = React.memo(function ClaudeArtifactsPanel({
  isOpen,
  onClose,
  messages = [],
  conversations = [],
  currentConversationId,
  activeConvTitle = '',
  userLanguage = 'id',
  onQuickPrompt
}) {
  const [filterKind, setFilterKind] = useState('all'); // 'all' | 'html' | 'svg' | 'code' | 'document'
  const [selectedGroupKey, setSelectedGroupKey] = useState(null);
  const [versionIdx, setVersionIdx] = useState(0);
  const [viewTab, setViewTab] = useState('preview'); // 'preview' | 'code'
  const [copied, setCopied] = useState(false);

  // Extract all artifacts from active chat + saved conversations library
  const allArtifacts = useMemo(() => {
    const list = [];
    const currentItems = extractArtifactsFromMessages(messages, activeConvTitle || 'Obrolan Aktif', currentConversationId || 'current', true);
    list.push(...currentItems);

    if (Array.isArray(conversations)) {
      for (const conv of conversations.slice(0, 20)) {
        if (!conv || conv.id === currentConversationId) continue;
        const cItems = extractArtifactsFromMessages(conv.messages || [], conv.title || 'Obrolan Tersimpan', conv.id, false);
        list.push(...cItems);
      }
    }
    return list;
  }, [messages, conversations, currentConversationId, activeConvTitle]);

  // Group artifacts by (convId + kind) for Claude-style version history (v1, v2, v3...)
  const artifactGroups = useMemo(() => {
    const map = new Map();
    for (const item of allArtifacts) {
      const groupKey = `${item.convId}::${item.kind}`;
      if (!map.has(groupKey)) {
        map.set(groupKey, {
          key: groupKey,
          kind: item.kind,
          convId: item.convId,
          convTitle: item.convTitle,
          isCurrentRoom: item.isCurrentRoom,
          versions: []
        });
      }
      map.get(groupKey).versions.push(item);
    }
    const groups = Array.from(map.values()).map((g) => {
      const latest = g.versions[g.versions.length - 1];
      return { ...g, latest };
    });
    // Sort: current room first, then newest
    groups.sort((a, b) => {
      if (a.isCurrentRoom !== b.isCurrentRoom) return a.isCurrentRoom ? -1 : 1;
      return (new Date(b.latest.timestamp).getTime() || 0) - (new Date(a.latest.timestamp).getTime() || 0);
    });
    return groups;
  }, [allArtifacts]);

  const filteredGroups = useMemo(() => {
    if (filterKind === 'all') return artifactGroups;
    return artifactGroups.filter((g) => g.kind === filterKind);
  }, [artifactGroups, filterKind]);

  const selectedGroup = useMemo(() => {
    if (!selectedGroupKey) return null;
    return artifactGroups.find((g) => g.key === selectedGroupKey) || null;
  }, [artifactGroups, selectedGroupKey]);

  // Keep versionIdx pointing to latest when opening or when new version streams in
  useEffect(() => {
    if (selectedGroup) {
      setVersionIdx(selectedGroup.versions.length - 1);
      const latest = selectedGroup.versions[selectedGroup.versions.length - 1];
      setViewTab(latest?.canPreview ? 'preview' : 'code');
    }
  }, [selectedGroupKey, selectedGroup?.versions?.length]);

  if (!isOpen) return null;

  const activeArtifact = selectedGroup
    ? (selectedGroup.versions[Math.min(versionIdx, selectedGroup.versions.length - 1)] || selectedGroup.latest)
    : null;

  const t = {
    id: {
      title: 'Artifacts',
      subtitle: 'Aplikasi HTML interaktif, diagram SVG, kode, & dokumen hasil AI',
      all: 'Semua',
      html: 'HTML App',
      svg: 'SVG / Diagram',
      code: 'Kode',
      document: 'Dokumen',
      preview: 'Pratinjau',
      codeTab: 'Kode',
      copy: copied ? 'Disalin' : 'Salin',
      download: 'Unduh',
      openTab: 'Tab Baru',
      back: 'Semua Artifacts',
      emptyTitle: 'Belum Ada Artifacts',
      emptyDesc: 'Seperti Claude Artifacts — saat AI membuat aplikasi HTML interaktif, diagram SVG, dokumen, atau kode lengkap, hasilnya otomatis tersimpan & bisa dijalankan langsung di sini.',
      tryHint: 'Coba buat Artifact pertama:',
      currentBadge: 'Room Ini'
    },
    en: {
      title: 'Artifacts',
      subtitle: 'Interactive HTML apps, SVG diagrams, code & documents by AI',
      all: 'All',
      html: 'HTML App',
      svg: 'SVG / Diagram',
      code: 'Code',
      document: 'Document',
      preview: 'Preview',
      codeTab: 'Code',
      copy: copied ? 'Copied' : 'Copy',
      download: 'Download',
      openTab: 'New Tab',
      back: 'All Artifacts',
      emptyTitle: 'No Artifacts Yet',
      emptyDesc: 'Just like Claude Artifacts — whenever AI creates interactive HTML apps, SVG diagrams, documents, or full code, they appear live here for preview, versioning, and download.',
      tryHint: 'Create your first Artifact:',
      currentBadge: 'This Chat'
    },
    zh: {
      title: 'Artifacts 作品库',
      subtitle: 'AI 生成的交互式 HTML 应用、SVG 图表、代码与文档',
      all: '全部',
      html: 'HTML 应用',
      svg: 'SVG 图表',
      code: '代码',
      document: '文档',
      preview: '实时预览',
      codeTab: '源码',
      copy: copied ? '已复制' : '复制',
      download: '下载',
      openTab: '新标签打开',
      back: '返回列表',
      emptyTitle: '暂无 Artifacts',
      emptyDesc: '当 AI 生成交互式 HTML 应用、SVG 图表、文档或完整代码时，会自动收录在此处并支持实时预览与版本切换。',
      tryHint: '试试创建第一个 Artifact：',
      currentBadge: '当前对话'
    }
  }[userLanguage === 'zh' ? 'zh' : (userLanguage === 'en' ? 'en' : 'id')];

  const handleCopy = () => {
    if (!activeArtifact?.code || !navigator.clipboard) return;
    navigator.clipboard.writeText(activeArtifact.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  const handleDownload = () => {
    if (!activeArtifact?.code) return;
    const ext = EXT_MAP[activeArtifact.lang] || 'txt';
    const mime = MIME_MAP[ext] || 'text/plain;charset=utf-8';
    const safeName = activeArtifact.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 42) || 'artifact';
    const blob = new Blob([activeArtifact.code], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.${ext}`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { document.body.removeChild(a); } catch { }
      try { URL.revokeObjectURL(url); } catch { }
    }, 1000);
  };

  const handleOpenNewTab = () => {
    if (!activeArtifact?.code) return;
    const htmlDoc = activeArtifact.kind === 'svg'
      ? `<!doctype html><html><head><meta charset="utf-8"><title>${activeArtifact.title}</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fafafa;padding:24px;box-sizing:border-box}svg{max-width:100%;height:auto}</style></head><body>${sanitizeSvgForArtifact(activeArtifact.code)}</body></html>`
      : activeArtifact.code;
    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const kindMeta = {
    html: { label: 'HTML App', icon: 'fa-solid fa-window-maximize' },
    svg: { label: 'SVG Diagram', icon: 'fa-solid fa-bezier-curve' },
    code: { label: 'Code', icon: 'fa-solid fa-code' },
    document: { label: 'Document', icon: 'fa-regular fa-file-lines' }
  };

  return (
    <aside className="claude-artifacts-panel" role="complementary" aria-label="Artifacts Studio">
      {/* Header */}
      <div className="ca-header">
        {selectedGroup ? (
          <button
            type="button"
            className="ca-back-btn"
            onClick={() => setSelectedGroupKey(null)}
          >
            <i className="fa-solid fa-arrow-left" />
            <span>{t.back}</span>
          </button>
        ) : (
          <div className="ca-title-wrap">
            <div className="ca-title-row">
              <i className="fa-solid fa-shapes" />
              <h3>{t.title}</h3>
              {artifactGroups.length > 0 && <span className="ca-count">{artifactGroups.length}</span>}
            </div>
          </div>
        )}

        <button
          type="button"
          className="ca-close-btn"
          onClick={onClose}
          title="Tutup Artifacts"
          aria-label="Tutup"
        >
          <i className="fa-solid fa-xmark" />
        </button>
      </div>

      {/* VIEW 1: ARTIFACT DETAIL / LIVE PREVIEW & CODE VIEWER */}
      {selectedGroup && activeArtifact ? (
        <div className="ca-viewer">
          <div className="ca-viewer-meta">
            <div className="ca-viewer-title-block">
              <strong className="ca-viewer-title">{activeArtifact.title}</strong>
              <span className="ca-viewer-sub">
                {kindMeta[activeArtifact.kind]?.label} · {activeArtifact.lineCount} baris
              </span>
            </div>

            {selectedGroup.versions.length > 1 && (
              <div className="ca-version-bar">
                <button
                  type="button"
                  disabled={versionIdx <= 0}
                  onClick={() => setVersionIdx((v) => Math.max(0, v - 1))}
                  title="Versi sebelumnya"
                >
                  ‹
                </button>
                <span>v{versionIdx + 1} / {selectedGroup.versions.length}</span>
                <button
                  type="button"
                  disabled={versionIdx >= selectedGroup.versions.length - 1}
                  onClick={() => setVersionIdx((v) => Math.min(selectedGroup.versions.length - 1, v + 1))}
                  title="Versi berikutnya"
                >
                  ›
                </button>
              </div>
            )}
          </div>

          <div className="ca-viewer-toolbar">
            <div className="ca-mode-tabs">
              {activeArtifact.canPreview && (
                <button
                  type="button"
                  className={`ca-mode-btn ${viewTab === 'preview' ? 'active' : ''}`}
                  onClick={() => setViewTab('preview')}
                >
                  <i className="fa-solid fa-eye" />
                  <span>{t.preview}</span>
                </button>
              )}
              <button
                type="button"
                className={`ca-mode-btn ${viewTab === 'code' ? 'active' : ''}`}
                onClick={() => setViewTab('code')}
              >
                <i className="fa-solid fa-code" />
                <span>{t.codeTab}</span>
              </button>
            </div>

            <div className="ca-viewer-actions">
              <button type="button" className="ca-icon-act" onClick={handleCopy} title={t.copy}>
                <i className={copied ? 'fa-solid fa-check' : 'fa-regular fa-copy'} />
                <span>{t.copy}</span>
              </button>
              <button type="button" className="ca-icon-act" onClick={handleDownload} title={t.download}>
                <i className="fa-solid fa-download" />
                <span>{t.download}</span>
              </button>
              {(activeArtifact.kind === 'html' || activeArtifact.kind === 'svg') && (
                <button type="button" className="ca-icon-act" onClick={handleOpenNewTab} title={t.openTab}>
                  <i className="fa-solid fa-arrow-up-right-from-square" />
                </button>
              )}
            </div>
          </div>

          <div className="ca-viewer-stage">
            {viewTab === 'preview' && activeArtifact.canPreview ? (
              activeArtifact.kind === 'html' ? (
                <iframe
                  title={activeArtifact.title}
                  className="ca-html-iframe"
                  sandbox="allow-scripts allow-forms allow-modals"
                  srcDoc={activeArtifact.code}
                />
              ) : activeArtifact.kind === 'svg' ? (
                <div
                  className="ca-svg-stage"
                  dangerouslySetInnerHTML={{ __html: sanitizeSvgForArtifact(activeArtifact.code) }}
                />
              ) : (
                <div className="ca-doc-stage">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeArtifact.code}</ReactMarkdown>
                </div>
              )
            ) : (
              <div className="ca-code-stage">
                <pre><code>{activeArtifact.code}</code></pre>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* VIEW 2: ARTIFACTS GALLERY / LIBRARY */
        <div className="ca-library">
          <div className="ca-filter-row">
            {[
              { id: 'all', label: t.all },
              { id: 'html', label: t.html },
              { id: 'svg', label: t.svg },
              { id: 'code', label: t.code },
              { id: 'document', label: t.document }
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                className={`ca-filter-chip ${filterKind === f.id ? 'active' : ''}`}
                onClick={() => setFilterKind(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredGroups.length === 0 ? (
            <div className="ca-empty">
              <div className="ca-empty-icon">
                <i className="fa-solid fa-shapes" />
              </div>
              <h4>{t.emptyTitle}</h4>
              <p>{t.emptyDesc}</p>

              {onQuickPrompt && (
                <div className="ca-starters">
                  <span className="ca-starters-label">{t.tryHint}</span>
                  {[
                    userLanguage === 'en' ? 'Build a clean interactive HTML calculator app' : 'Buatkan aplikasi kalkulator interaktif HTML lengkap dalam satu file',
                    userLanguage === 'en' ? 'Explain how REST API works with an SVG diagram' : 'Jelaskan cara kerja REST API lengkap dengan diagram SVG',
                    userLanguage === 'en' ? 'Build an interactive Pomodoro timer in HTML' : 'Buatkan timer Pomodoro interaktif minimalis dalam HTML'
                  ].map((promptText, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="ca-starter-btn"
                      onClick={() => {
                        onQuickPrompt(promptText);
                        onClose?.();
                      }}
                    >
                      <span>{promptText}</span>
                      <i className="fa-solid fa-arrow-right" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="ca-grid">
              {filteredGroups.map((group) => {
                const item = group.latest;
                const meta = kindMeta[item.kind] || kindMeta.code;
                return (
                  <button
                    key={group.key}
                    type="button"
                    className="ca-card"
                    onClick={() => setSelectedGroupKey(group.key)}
                  >
                    <div className="ca-card-top">
                      <span className="ca-card-kind">
                        <i className={meta.icon} />
                        <span>{meta.label}</span>
                      </span>
                      <div className="ca-card-badges">
                        {group.versions.length > 1 && (
                          <span className="ca-ver-pill">v{group.versions.length}</span>
                        )}
                        {group.isCurrentRoom && (
                          <span className="ca-room-pill">{t.currentBadge}</span>
                        )}
                      </div>
                    </div>
                    <div className="ca-card-title">{item.title}</div>
                    <div className="ca-card-meta">
                      <span>{group.convTitle}</span>
                      <span>{item.lineCount} baris</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </aside>
  );
});

export default ClaudeArtifactsPanel;
