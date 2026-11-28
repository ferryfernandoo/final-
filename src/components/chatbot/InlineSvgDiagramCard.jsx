import React, { useState, useMemo, useRef, useLayoutEffect } from 'react';

const SELF_CLOSING_SVG_TAGS = new Set([
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'stop', 'use', 'image', 'feGaussianBlur', 'feOffset', 'feMergeNode',
  'feDropShadow', 'feColorMatrix', 'feBlend', 'feFlood', 'feComposite',
  'animate', 'animateTransform', 'set', 'title', 'desc'
]);

const NON_VISUAL_SVG_TAGS = new Set([
  'defs', 'style', 'title', 'desc', 'metadata', 'lineargradient',
  'radialgradient', 'pattern', 'filter', 'clippath', 'mask', 'marker', 'symbol'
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
      const w = wMatch ? wMatch[1] : '800';
      const h = hMatch ? hMatch[1] : '500';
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

/**
 * Compute bounding box of an SVG child in root SVG user coordinates
 * (accounting for any transform="translate/scale/rotate/matrix" via getCTM).
 */
function getElementBoxInSvgSpace(el, svgEl) {
  if (!el || typeof el.getBBox !== 'function') return null;
  let b;
  try {
    b = el.getBBox();
  } catch {
    return null;
  }
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || (b.width <= 0 && b.height <= 0)) {
    return null;
  }

  try {
    const elCtm = el.getCTM?.();
    const svgCtm = svgEl.getCTM?.();
    if (elCtm && svgCtm) {
      const m = svgCtm.inverse().multiply(elCtm);
      const pts = [
        [b.x, b.y],
        [b.x + b.width, b.y],
        [b.x, b.y + b.height],
        [b.x + b.width, b.y + b.height]
      ].map(([px, py]) => ({
        x: m.a * px + m.c * py + m.e,
        y: m.b * px + m.d * py + m.f
      }));
      const minX = Math.min(...pts.map((p) => p.x));
      const minY = Math.min(...pts.map((p) => p.y));
      const maxX = Math.max(...pts.map((p) => p.x));
      const maxY = Math.max(...pts.map((p) => p.y));
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }
  } catch {
    // Fallback to raw bbox
  }
  return { x: b.x, y: b.y, width: b.width, height: b.height };
}

/**
 * Zero-Token Smart Auto-Center & Auto-Frame Engine:
 * Measures the true rendered bounding box of artwork inside an <svg>.
 * If an LLM crammed the artwork into the top-left corner or clipped it outside viewBox,
 * automatically re-centers and pads the viewBox cleanly while expanding any backdrop <rect>.
 */
function autoCenterAndFrameSvg(svgEl) {
  if (!svgEl || svgEl.tagName?.toLowerCase() !== 'svg') return;
  const vbRaw = svgEl.getAttribute('viewBox');
  if (!vbRaw) return;
  const vbParts = vbRaw.trim().split(/[\s,]+/).map(Number);
  if (vbParts.length !== 4 || vbParts.some((n) => !Number.isFinite(n))) return;
  const [vbX, vbY, vbW, vbH] = vbParts;
  if (vbW <= 0 || vbH <= 0) return;

  const children = Array.from(svgEl.children || []);
  if (children.length === 0) return;

  const backdropRects = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let visualCount = 0;

  for (const child of children) {
    const tag = (child.tagName || '').toLowerCase();
    if (NON_VISUAL_SVG_TAGS.has(tag)) continue;

    const box = getElementBoxInSvgSpace(child, svgEl);
    if (!box) continue;

    // Identify full-canvas backdrop <rect> so it doesn't hide top-left cramming
    const isFullCanvasBackdrop =
      tag === 'rect' &&
      box.width >= vbW * 0.85 &&
      box.height >= vbH * 0.85 &&
      Math.abs(box.x - vbX) <= vbW * 0.12 &&
      Math.abs(box.y - vbY) <= vbH * 0.12;

    if (isFullCanvasBackdrop) {
      backdropRects.push(child);
      continue;
    }

    visualCount++;
    if (box.x < minX) minX = box.x;
    if (box.y < minY) minY = box.y;
    if (box.x + box.width > maxX) maxX = box.x + box.width;
    if (box.y + box.height > maxY) maxY = box.y + box.height;
  }

  if (visualCount === 0 || !Number.isFinite(minX) || !Number.isFinite(minY)) return;

  const artW = Math.max(1, maxX - minX);
  const artH = Math.max(1, maxY - minY);
  const artCx = minX + artW / 2;
  const artCy = minY + artH / 2;
  const vbCx = vbX + vbW / 2;
  const vbCy = vbY + vbH / 2;

  const isClipped =
    minX < vbX - 4 ||
    minY < vbY - 4 ||
    maxX > vbX + vbW + 4 ||
    maxY > vbY + vbH + 4;

  const isOffCenter =
    Math.abs(artCx - vbCx) > vbW * 0.11 ||
    Math.abs(artCy - vbCy) > vbH * 0.11;

  const isCrammedSmall = artW < vbW * 0.56 && artH < vbH * 0.56;

  if (!isClipped && !isOffCenter && !isCrammedSmall) return;

  const pad = Math.max(24, Math.min(64, Math.max(artW, artH) * 0.1));
  let newW = artW + pad * 2;
  let newH = artH + pad * 2;

  // Keep a comfortable, non-extreme aspect ratio
  const minHForAspect = newW * 0.42;
  const maxHForAspect = newW * 1.15;
  if (newH < minHForAspect) newH = minHForAspect;
  if (newH > maxHForAspect) newW = newH / 1.15;

  const newX = Number((artCx - newW / 2).toFixed(1));
  const newY = Number((artCy - newH / 2).toFixed(1));
  const finalW = Number(newW.toFixed(1));
  const finalH = Number(newH.toFixed(1));

  svgEl.setAttribute('viewBox', `${newX} ${newY} ${finalW} ${finalH}`);

  // Expand backdrop rects seamlessly so the canvas background stays full-bleed
  for (const bg of backdropRects) {
    bg.setAttribute('x', String(newX - 2));
    bg.setAttribute('y', String(newY - 2));
    bg.setAttribute('width', String(finalW + 4));
    bg.setAttribute('height', String(finalH + 4));
  }
}

const InlineSvgDiagramCard = React.memo(({
  code = '',
  isStreaming = false,
  userLanguage = 'id'
}) => {
  const [showActions, setShowActions] = useState(false);
  const [viewMode, setViewMode] = useState('preview'); // 'preview' | 'code'
  const [copied, setCopied] = useState(false);
  const renderWrapRef = useRef(null);

  const safeSvgHtml = useMemo(() => buildLiveRenderableSvg(code), [code]);

  // Auto-center & auto-frame artwork once the SVG finishes streaming (0 token cost!)
  useLayoutEffect(() => {
    if (viewMode !== 'preview' || isStreaming || !renderWrapRef.current) return;
    const svgEl = renderWrapRef.current.querySelector('svg');
    if (svgEl) {
      autoCenterAndFrameSvg(svgEl);
    }
  }, [safeSvgHtml, isStreaming, viewMode]);

  const handleDownloadSvg = (e) => {
    e.stopPropagation();
    const liveSvgEl = renderWrapRef.current?.querySelector('svg');
    const finalSvg = (liveSvgEl && liveSvgEl.outerHTML) || safeSvgHtml || code;
    if (!finalSvg) return;
    try {
      const blob = new Blob([finalSvg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `deepernova-svg-${Date.now()}.svg`;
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
    viewVisual: userLanguage === 'en' ? 'Visual' : (userLanguage === 'zh' ? '查看图形' : 'Lihat Visual'),
    copy: copied
      ? (userLanguage === 'en' ? 'Copied' : (userLanguage === 'zh' ? '已复制' : 'Disalin'))
      : (userLanguage === 'en' ? 'Copy' : (userLanguage === 'zh' ? '复制' : 'Salin')),
    drawing: userLanguage === 'en' ? 'Drawing SVG...' : (userLanguage === 'zh' ? '正在绘制 SVG...' : 'Menggambar SVG...')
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
      aria-label="Interactive SVG Visual"
    >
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
              ref={renderWrapRef}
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
