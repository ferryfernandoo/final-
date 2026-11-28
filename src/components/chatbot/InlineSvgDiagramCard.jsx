import React, { useState, useMemo } from 'react';

const SELF_CLOSING_SVG_TAGS = new Set([
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'stop', 'use', 'image', 'feGaussianBlur', 'feOffset', 'feMergeNode',
  'feDropShadow', 'feColorMatrix', 'feBlend', 'feFlood', 'feComposite',
  'animate', 'animateTransform', 'set', 'title', 'desc'
]);

/**
 * Sanitizes and auto-closes a streaming/incomplete SVG string so every completed
 * SVG element renders LIVE smoothly without parser errors or XSS risks.
 */
function buildLiveRenderableSvg(rawCode) {
  if (!rawCode || typeof rawCode !== 'string') return '';

  const svgStart = rawCode.search(/<svg[\s>]/i);
  if (svgStart === -1) return '';

  let s = rawCode.slice(svgStart);

  // Wait until the opening <svg ...> tag itself is closed
  const firstTagClose = s.indexOf('>');
  if (firstTagClose === -1) return '';

  // Remove any incomplete trailing tag fragment being streamed (e.g. "<rect x=\"10")
  const lastLt = s.lastIndexOf('<');
  const lastGt = s.lastIndexOf('>');
  if (lastLt > lastGt) {
    s = s.slice(0, lastLt);
  }

  // Strip dangerous script / event handlers / javascript: URLs
  s = s
    .replace(/<script[\s\S]*?(?:<\/script>|$)/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');

  // Ensure responsive viewBox if width & height exist without viewBox
  s = s.replace(/<svg([^>]*)>/i, (fullMatch, attrs) => {
    let nextAttrs = attrs || '';
    const hasViewBox = /\bviewBox\s*=/i.test(nextAttrs);
    if (!hasViewBox) {
      const wMatch = nextAttrs.match(/\bwidth\s*=\s*["']?(\d+(?:\.\d+)?)/i);
      const hMatch = nextAttrs.match(/\bheight\s*=\s*["']?(\d+(?:\.\d+)?)/i);
      const w = wMatch ? wMatch[1] : '720';
      const h = hMatch ? hMatch[1] : '400';
      nextAttrs += ` viewBox="0 0 ${w} ${h}"`;
    }
    if (!/\bxmlns\s*=/i.test(nextAttrs)) {
      nextAttrs += ' xmlns="http://www.w3.org/2000/svg"';
    }
    // Remove rigid pixel width/height attributes so CSS scales cleanly & responsively
    nextAttrs = nextAttrs
      .replace(/\s+\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<svg${nextAttrs} width="100%" preserveAspectRatio="xMidYMid meet">`;
  });

  // If already closed cleanly, return up to </svg>
  const closeSvgIdx = s.search(/<\/svg\s*>/i);
  if (closeSvgIdx !== -1) {
    return s.slice(0, closeSvgIdx + 6);
  }

  // Track unclosed container tags during streaming and auto-close them in reverse order
  const openStack = [];
  const tagRegex = /<\/?([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRegex.exec(s)) !== null) {
    const full = m[0];
    const tagName = m[1];
    const lowerTag = tagName.toLowerCase();
    const isClosing = full.startsWith('</');
    const isSelfClosing = m[3] === '/' || SELF_CLOSING_SVG_TAGS.has(lowerTag);

    if (isClosing) {
      for (let i = openStack.length - 1; i >= 0; i--) {
        if (openStack[i].toLowerCase() === lowerTag) {
          openStack.splice(i, 1);
          break;
        }
      }
    } else if (!isSelfClosing) {
      openStack.push(tagName);
    }
  }

  let closingTags = '';
  for (let i = openStack.length - 1; i >= 0; i--) {
    closingTags += `</${openStack[i]}>`;
  }
  if (!/<\/svg\s*>$/i.test(s + closingTags)) {
    closingTags += '</svg>';
  }

  return s + closingTags;
}

const InlineSvgDiagramCard = React.memo(({
  code = '',
  isStreaming = false,
  userLanguage = 'id'
}) => {
  const [showActions, setShowActions] = useState(false);
  const [viewMode, setViewMode] = useState('preview'); // 'preview' | 'code'
  const [copied, setCopied] = useState(false);

  const safeSvgHtml = useMemo(() => buildLiveRenderableSvg(code), [code]);

  const handleDownloadSvg = (e) => {
    e.stopPropagation();
    const finalSvg = safeSvgHtml || code;
    if (!finalSvg) return;
    try {
      const blob = new Blob([finalSvg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `deepernova-diagram-${Date.now()}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (_err) { }
  };

  const handleCopyCode = (e) => {
    e.stopPropagation();
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(code || safeSvgHtml).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  const labels = {
    download: userLanguage === 'en' ? 'Download' : (userLanguage === 'zh' ? '下载' : 'Unduh'),
    viewCode: userLanguage === 'en' ? 'Code' : (userLanguage === 'zh' ? '查看代码' : 'Lihat Kode'),
    viewVisual: userLanguage === 'en' ? 'Diagram' : (userLanguage === 'zh' ? '查看图形' : 'Lihat Visual'),
    copy: copied
      ? (userLanguage === 'en' ? 'Copied' : (userLanguage === 'zh' ? '已复制' : 'Disalin'))
      : (userLanguage === 'en' ? 'Copy' : (userLanguage === 'zh' ? '复制' : 'Salin')),
    drawing: userLanguage === 'en' ? 'Drawing diagram...' : (userLanguage === 'zh' ? '正在绘制图表...' : 'Menggambar diagram...')
  };

  return (
    <div
      className={`svg-diagram-card ${showActions ? 'actions-open' : ''} ${isStreaming ? 'is-streaming' : ''}`}
      onClick={() => {
        if (viewMode === 'preview') {
          setShowActions((prev) => !prev);
        }
      }}
      role="region"
      aria-label="Interactive SVG Diagram"
    >
      {/* Top-right floating action pill (shown when clicked in preview mode, or always in code mode) */}
      {(showActions || viewMode === 'code') && (
        <div
          className="svg-diagram-actions"
          onClick={(e) => e.stopPropagation()}
        >
          {viewMode === 'preview' ? (
            <>
              <button
                type="button"
                className="svg-action-btn"
                onClick={handleDownloadSvg}
                title={labels.download}
              >
                <i className="fa-solid fa-download" />
                <span>{labels.download}</span>
              </button>
              <button
                type="button"
                className="svg-action-btn"
                onClick={() => setViewMode('code')}
                title={labels.viewCode}
              >
                <i className="fa-solid fa-code" />
                <span>{labels.viewCode}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="svg-action-btn"
                onClick={handleCopyCode}
                title={labels.copy}
              >
                <i className={copied ? 'fa-solid fa-check' : 'fa-regular fa-copy'} />
                <span>{labels.copy}</span>
              </button>
              <button
                type="button"
                className="svg-action-btn"
                onClick={handleDownloadSvg}
                title={labels.download}
              >
                <i className="fa-solid fa-download" />
                <span>{labels.download}</span>
              </button>
              <button
                type="button"
                className="svg-action-btn is-primary"
                onClick={() => {
                  setViewMode('preview');
                  setShowActions(false);
                }}
                title={labels.viewVisual}
              >
                <i className="fa-solid fa-eye" />
                <span>{labels.viewVisual}</span>
              </button>
            </>
          )}
        </div>
      )}

      {viewMode === 'preview' ? (
        <div className="svg-diagram-stage">
          {safeSvgHtml ? (
            <div
              className="svg-diagram-render"
              dangerouslySetInnerHTML={{ __html: safeSvgHtml }}
            />
          ) : (
            <div className="svg-diagram-loading">
              <span className="svg-loading-dot" />
              <span>{labels.drawing}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="svg-diagram-code-view" onClick={(e) => e.stopPropagation()}>
          <pre><code>{code}</code></pre>
        </div>
      )}
    </div>
  );
});

export default InlineSvgDiagramCard;
