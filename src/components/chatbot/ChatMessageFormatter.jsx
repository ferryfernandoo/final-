// ============================================================
// Deepernova AI ChatBot — Memoized Message Text & Markdown Formatter
// ============================================================
import React, { useMemo, useState, useRef, useEffect, lazy, Suspense } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cleanCodeBlock } from '../../utils/codeHighlight';
import {
  AutoRedirectCountdownCard,
  CodeBlockHolder,
  FormulaRenderer,
  VisualGenerationSkeleton,
  SmoothGeneratedImage
} from './ChatSubComponents';
import InlineSvgDiagramCard from './InlineSvgDiagramCard';
import InlineQnaArtifactCard, {
  isHtmlQnaBlock,
  buildCustomHtmlFromPlainQuiz
} from './InlineQnaArtifactCard';

const ChartGenerator = lazy(() => import('../ChartGenerator'));
import {
  detectChartType,
  parseChartDataFromText,
  removeExecutionLogLines,
  removeDownloadStatusLines,
  normalizeInlineMarkdownImages,
  isLikelyImageUrl,
  isImageLabelText,
  isValidRenderableImageSrc,
  stripAllImageMarkdownAndRawLinks
} from './chatTextUtils';
import { formatBubbleDomainLabel } from './chatConstants';
import { downloadFromUrl } from '../../services/universalDownloadService';

const isDirectDownloadHref = (href = '') =>
  /^(?:https?:\/\/[^/]+)?(?:\/api\/agent\/file\/download|\/api\/agent\/download\/|\/api\/agent\/download-zip|\/api\/documents\/download\/|\/api\/files\/temp-download\/|\/download\/)/i.test(
    String(href || '').trim()
  ) || /\.(?:docx|xlsx|pptx|zip)(?:[?#]|$)/i.test(String(href || '').trim());

const inferDownloadNameFromHref = (href = '', label = '') => {
  try {
    const u = new URL(String(href), 'https://deepernova.com');
    const qPath = u.searchParams.get('path');
    if (qPath) return qPath.split('/').pop();
    const lastSeg = u.pathname.split('/').filter(Boolean).pop();
    if (lastSeg && lastSeg.includes('.')) return decodeURIComponent(lastSeg);
  } catch (_) { }
  const txt = String(label || '').trim();
  return txt && txt.includes('.') ? txt : 'deepernova-file';
};

export const parseQuizText = (
  text,
  messageId,
  selectedAnswers = {},
  isSubmitted = false,
  setQuizSelections,
  setQuizSubmitted,
  userLanguage = 'id'
) => {
  if (!text) return null;
  // Never hijack messages that already contain a custom HTML QnA fenced block!
  if (/```(?:qna-html|quiz-html|qna|quiz|html)\b/i.test(text)) return null;

  const cleanLine = (line) =>
    line
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim();

  const normalized = text.replace(/\r/g, '').trim();
  const lines = normalized
    .split(/\n/)
    .map((line) => cleanLine(line))
    .filter(Boolean);

  const titleLineIndex = lines.findIndex((line) => /^(?:kuis|quiz|latihan\s+soal|qna\s+interaktif)\s*[:,-]/i.test(line));
  const questionRegex = /^(?:soal\s*)?(\d+)[).]\s+(.+)$/i;
  // Strict A-E multiple-choice option format ONLY (requires "." or ")" — never matches normal sentences like "I think..." or "A quick..."!)
  const optionRegex = /^([A-E])[).]\s+(.+)$/;

  let title = '';
  let quizLines = lines;
  let answerLines = [];

  if (titleLineIndex !== -1) {
    const titleLine = lines[titleLineIndex];
    title = titleLine.replace(/^(?:kuis|quiz|latihan\s+soal|qna\s+interaktif)\s*[:,-]\s*/i, '').trim();
    const answerStartIndex = lines.findIndex(
      (line, index) =>
        index > titleLineIndex && /^(?:kunci jawaban|answer key)\s*[:.-]?/i.test(line)
    );
    quizLines =
      answerStartIndex === -1
        ? lines.slice(titleLineIndex + 1)
        : lines.slice(titleLineIndex + 1, answerStartIndex);
    answerLines = answerStartIndex === -1 ? [] : lines.slice(answerStartIndex);
  } else {
    const questionCount = lines.filter((line) => questionRegex.test(line)).length;
    const optionCount = lines.filter((line) => optionRegex.test(line)).length;
    const answerStartIndex = lines.findIndex((line) => /^(?:kunci jawaban|answer key)\s*[:.-]?/i.test(line));
    const hasExplicitAnswerSection = answerStartIndex !== -1;

    // Require explicit "Kunci Jawaban" / "Answer Key" AND real multiple-choice questions (>=2 questions, >=4 options)
    if (!hasExplicitAnswerSection) return null;
    if (questionCount < 2 || optionCount < 4) return null;

    quizLines = lines.slice(0, answerStartIndex);
    answerLines = lines.slice(answerStartIndex);
  }

  const questions = [];
  let currentQuestion = null;

  for (const line of quizLines) {
    if (!line) continue;
    const optionMatch = line.match(optionRegex);
    const questionMatch = line.match(questionRegex);

    if (questionMatch && (!optionMatch || questionMatch[1] !== optionMatch[1])) {
      currentQuestion = {
        number: parseInt(questionMatch[1], 10),
        question: questionMatch[2].trim(),
        options: []
      };
      questions.push(currentQuestion);
    } else if (optionMatch && currentQuestion) {
      currentQuestion.options.push({
        label: optionMatch[1].toUpperCase(),
        text: optionMatch[2].trim()
      });
    } else if (currentQuestion) {
      currentQuestion.question += ' ' + line;
    }
  }

  // Require at least 2 real multiple-choice questions with >=2 options each so normal numbered lists are NEVER hijacked into QnA!
  const validMcqCount = questions.filter((q) => Array.isArray(q.options) && q.options.length >= 2).length;
  if (validMcqCount < 2) return null;

  const answerKey = [];
  let currentAnswer = null;

  for (const line of answerLines) {
    if (!line) continue;
    const answerMatch = line.match(/^(?:soal\s*)?(\d+)[).:-]?\s*([A-Za-z])/i);
    const explanationMatch = line.match(/^([A-Za-z])[).:;-]?\s*(.+)$/);

    if (answerMatch) {
      currentAnswer = {
        number: parseInt(answerMatch[1], 10),
        answer: answerMatch[2].toUpperCase(),
        explanation: ''
      };
      answerKey.push(currentAnswer);
    } else if (explanationMatch && currentAnswer) {
      currentAnswer.explanation = explanationMatch[2].trim();
    }
  }

  // Upgrade plain-text quiz to a minimalist clickable QnA Card opening an interactive HTML Viewer
  const generatedQuizHtml = buildCustomHtmlFromPlainQuiz({
    title: title || (userLanguage === 'en' ? 'Interactive QnA' : 'QnA Interaktif'),
    questions,
    answerKey,
    userLanguage
  });

  return (
    <InlineQnaArtifactCard
      key={`plain-qna-${messageId || 'quiz'}`}
      htmlCode={generatedQuizHtml}
      title={title || (userLanguage === 'en' ? 'Interactive QnA' : 'QnA Interaktif')}
      questionCount={questions.length}
      isStreaming={false}
      userLanguage={userLanguage}
    />
  );
};

const SafeMarkdownFigure = React.memo(({
  resolvedSrc,
  cleanAlt,
  hasCaption,
  handleImageClick,
  userLanguage
}) => {
  const [imgState, setImgState] = useState({ src: resolvedSrc, status: 'loading' });
  const figRef = useRef(null);
  const imgRef = useRef(null);

  const activeStatus = imgState.src === resolvedSrc ? imgState.status : 'loading';
  const loaded = activeStatus === 'loaded';
  const failed = activeStatus === 'failed';

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      const img = imgRef.current;
      if (!img || !img.complete) return;
      if (img.naturalWidth > 0) {
        setImgState((prev) => (prev.src === resolvedSrc && prev.status === 'loaded' ? prev : { src: resolvedSrc, status: 'loaded' }));
      } else {
        setImgState({ src: resolvedSrc, status: 'failed' });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [resolvedSrc]);

  if (!resolvedSrc || failed) {
    return null;
  }

  const handleError = () => {
    try {
      const fig = figRef.current;
      const wrapper = fig?.closest('p.ai-paragraph, li.message-list-item');
      if (fig && wrapper) {
        let remainingText = '';
        for (const node of wrapper.childNodes) {
          if (node === fig) continue;
          remainingText += node.textContent || '';
        }
        const stripped = remainingText
          .replace(/[\s\-*•()[\]:.,;!?]+/g, '')
          .replace(/(?:foto|gambar|image|photo|ilustrasi|visual|berikut(?:\s*(?:foto|gambar)(?:nya)?)?|lihat(?:\s*(?:foto|gambar))?)/gi, '');
        if (!stripped) {
          wrapper.style.display = 'none';
        }
      }
    } catch (_) { }
    setImgState({ src: resolvedSrc, status: 'failed' });
  };

  const handleLoad = (e) => {
    if (e.currentTarget && e.currentTarget.naturalWidth === 0) {
      handleError();
      return;
    }
    setImgState({ src: resolvedSrc, status: 'loaded' });
  };

  return (
    <figure
      ref={figRef}
      className="inline-markdown-figure"
      style={loaded ? undefined : {
        position: 'fixed',
        width: '1px',
        height: '1px',
        opacity: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        left: '-9999px'
      }}
    >
      <img
        ref={imgRef}
        src={resolvedSrc}
        alt={loaded ? (cleanAlt || 'Foto') : ''}
        className="inline-markdown-image"
        loading="eager"
        decoding="async"
        referrerPolicy="no-referrer"
        onClick={() => loaded && handleImageClick?.(resolvedSrc, cleanAlt || 'Image')}
        onLoad={handleLoad}
        onError={handleError}
        style={{ cursor: 'pointer' }}
        title={userLanguage === 'id' ? 'Klik untuk memperbesar foto' : 'Click to enlarge photo'}
      />
      {loaded && hasCaption && (
        <figcaption className="inline-markdown-caption">{cleanAlt}</figcaption>
      )}
    </figure>
  );
});

export const formatMessageContent = ({
  text,
  isStreaming = false,
  message = null,
  messageId = null,
  userLanguage = 'id',
  onNavigate,
  handleImageClick,
  handleUpscaleHD,
  hdUpscalingMap = {},
  quizSelectedAnswers = {},
  quizIsSubmitted = false,
  setQuizSelections,
  setQuizSubmitted
}) => {
  if (!text) return text;

  const resolvedMessageId = messageId || message?.id || null;
  const sources = message?.searchSources || null;
  const searchImages = Array.isArray(message?.searchImages) ? message.searchImages : [];
  const redirectCards = [];
  let tempText = text;

  // Strip Browser Agent protocol tags if any leaked into text
  tempText = tempText.replace(/\[(?:BROWSER_AGENT|OPEN_BROWSER|BROWSE_URL):[\s\S]*?\]/gi, '');

  // Auto-resolve short image ID tokens ![caption](foto:N) into verified searchImage URLs (Zero-URL Speed Optimization)
  tempText = tempText.replace(/!\[([^\]]*)\]\((?:foto|photo|img):(\d+)\)/gi, (_m, alt, numStr) => {
    const idx = parseInt(numStr, 10) - 1;
    const matched = idx >= 0 && idx < searchImages.length ? searchImages[idx] : null;
    const resolvedUrl = matched?.imageUrl || matched?.url || matched?.thumbnail;
    if (resolvedUrl && isValidRenderableImageSrc(resolvedUrl)) {
      return `![${alt || matched?.title || 'Foto'}](${resolvedUrl})`;
    }
    return '';
  });

  // Auto-format unlinked citation tags like [Sumber 1], [Sumber #1], or standalone [1] into cite links
  if (sources && Array.isArray(sources) && sources.length > 0) {
    tempText = tempText.replace(/\[(?:Sumber\s*#?\s*|Source\s*#?\s*)?(\d+)(?:[^\]]*)\](?!\()/gi, (match, numStr) => {
      const idx = parseInt(numStr, 10);
      if (idx > 0 && idx <= sources.length) {
        return `[cite:${idx}](cite:${idx})`;
      }
      return match;
    });
  }

  tempText = tempText.replace(/!\[Generated Image\]\([^)]+\)/g, '');
  tempText = tempText.replace(/\[IMAGE_URL:\s*[^\]]*(?:\]|$)/gi, '');
  if (message?.imageError || message?.isError) {
    tempText = stripAllImageMarkdownAndRawLinks(tempText);
  }
  tempText = tempText.replace(/\[SEARCH_REQUEST:\s*(.+?)\]/g, '');
  tempText = tempText.replace(/\[RECALL_MEMORY:\s*(.+?)\]/g, '');
  tempText = tempText.replace(/\[(MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|MEMORY_RECALL):[\s\S]*?\]/gi, '');

  tempText = tempText.replace(/\[(?:REQUEST_AGENT|REQUEST_CODE|EXECUTE_CODE|OPEN_AGENT):\s*(.+?)\]/gi, (match, task) => {
    redirectCards.push({ target: 'agent', fileType: null, topic: task.trim() });
    return '';
  });

  if (tempText.includes('[NAVIGATE_UNIVERSE]')) {
    redirectCards.push({ target: 'universe', fileType: null, topic: '' });
    tempText = tempText.replace(/\[NAVIGATE_UNIVERSE\]/g, '');
  }

  const imageRequests = [];
  let processedText = tempText.replace(/\[IMAGE_REQUEST:\s*(.+?)\]/g, (match, prompt) => {
    const index = imageRequests.length;
    imageRequests.push(prompt.trim());
    return `__IMAGE_REQUEST_BLOCK_${index}__`;
  });

  const isMarkdownTableBlock = (txt) => {
    if (!txt || typeof txt !== 'string') return false;
    const lines = txt.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length < 2) return false;
    const header = lines[0];
    const sep = lines[1];
    if (!header.includes('|')) return false;
    if (!sep.includes('-')) return false;
    if (!/^[\s|:\-]+$/.test(sep)) return false;
    return true;
  };

  const renderMarkdownFigure = (src, alt) => {
    if (!src) return null;
    const cleanSrc = String(src || '').replace(/&amp;/g, '&').trim();
    if (
      !isValidRenderableImageSrc(cleanSrc) ||
      cleanSrc.includes('favicons?sz=') ||
      cleanSrc.endsWith('.ico') ||
      cleanSrc.startsWith('data:image/svg')
    ) {
      return null;
    }
    let rawAlt = String(alt || '').trim();
    rawAlt = rawAlt.replace(/^(?:foto|gambar|image)\s*#?\d*\s*[:\-]\s*/i, '');
    const isGarbageAlt =
      !rawAlt ||
      rawAlt === 'Image' ||
      rawAlt === 'Foto' ||
      rawAlt.startsWith('http://') ||
      rawAlt.startsWith('https://') ||
      /^(?:encrypted|image|foto|link|url|foto\s*#?\d*|gambar\s*#?\d*)$/i.test(rawAlt);
    const cleanAlt = isGarbageAlt ? '' : rawAlt;
    const hasCaption = Boolean(cleanAlt && !cleanAlt.toLowerCase().includes('encrypted'));

    // Always route external images through the server download proxy directly!
    // Server downloads the image binary, saves it to disk cache, and serves it with 100% reliability.
    const resolvedSrc = (cleanSrc.startsWith('http://') || cleanSrc.startsWith('https://')) && !cleanSrc.includes('/api/images/proxy')
      ? `/api/images/proxy?url=${encodeURIComponent(cleanSrc)}${cleanAlt ? `&title=${encodeURIComponent(cleanAlt)}` : ''}`
      : cleanSrc;

    return (
      <SafeMarkdownFigure
        key={resolvedSrc}
        resolvedSrc={resolvedSrc}
        cleanAlt={cleanAlt}
        hasCaption={hasCaption}
        handleImageClick={handleImageClick}
        userLanguage={userLanguage}
      />
    );
  };

  const renderInlineCitationPill = (href, children) => {
    if (!href || /^(javascript|vbscript|data|file|blob):/i.test(String(href).trim())) {
      return <span className="message-link-fallback">{children}</span>;
    }

    let targetUrl = href;
    let matchedSource = null;
    let domain = '';

    if (href.startsWith('cite:')) {
      const citeNum = parseInt(href.substring(5), 10);
      if (sources && citeNum > 0 && citeNum <= sources.length) {
        matchedSource = sources[citeNum - 1];
        targetUrl = matchedSource.link || '#';
        domain = matchedSource.domain || '';
      }
    }

    const rawChildren = typeof children === 'string' ? children : (Array.isArray(children) ? children.join('') : '');

    // Intercept image target URLs (Google thumbnails, image extensions, image CDNs, photo-label links)
    // to prevent rendering HTML news articles as broken images
    const isLikelyWebPageUrl = /\.(?:html?|php|asp|jsp)(?:[?#]|$)|\/(?:berita|news|article|artikel|read|rss\/articles)\//i.test(targetUrl);
    const isImageTarget =
      isLikelyImageUrl(targetUrl) ||
      (!isLikelyWebPageUrl && isImageLabelText(rawChildren) && isValidRenderableImageSrc(targetUrl));

    if (isImageTarget) {
      return renderMarkdownFigure(targetUrl, rawChildren);
    }

    if (!domain && targetUrl && (targetUrl.startsWith('http://') || targetUrl.startsWith('https://'))) {
      try {
        const parsed = new URL(targetUrl);
        domain = parsed.hostname.replace(/^www\./i, '');
      } catch (_e) {
        domain = '';
      }
    }

    if (!matchedSource && domain && sources && Array.isArray(sources)) {
      matchedSource = sources.find(s => {
        if (!s) return false;
        if (s.link && (s.link === targetUrl || targetUrl.startsWith(s.link) || s.link.startsWith(targetUrl))) return true;
        if (s.domain && s.domain.replace(/^www\./i, '').toLowerCase() === domain.toLowerCase()) return true;
        return false;
      });
    }

    if (!domain && !href.startsWith('cite:')) {
      if (isImageLabelText(rawChildren)) {
        return null;
      }
      if (isDirectDownloadHref(href)) {
        return (
          <a
            href={href}
            className="message-link"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              downloadFromUrl(href, inferDownloadNameFromHref(href, rawChildren));
            }}
          >
            {children}
          </a>
        );
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" className="message-link">
          {children}
        </a>
      );
    }

    const cleanChildren = String(rawChildren || '').trim();

    // Check if this link should render as an inline citation pill or regular sentence link
    const isExplicitCite = href.startsWith('cite:');
    const isShortCiteTag =
      /^\[?(?:sumber|ref|source)?\s*#?\s*\d*\]?$/i.test(cleanChildren) ||
      cleanChildren.startsWith('http://') ||
      cleanChildren.startsWith('https://');

    const cleanDomainRoot = domain ? domain.split('.')[0].toLowerCase() : '';
    const isDomainBrandLabel = Boolean(
      domain &&
      cleanChildren.length <= 25 &&
      (cleanChildren.toLowerCase().includes(cleanDomainRoot) ||
        cleanDomainRoot.includes(cleanChildren.toLowerCase()) ||
        formatBubbleDomainLabel(domain).toLowerCase() === cleanChildren.toLowerCase())
    );

    const shouldRenderAsCitationPill = isExplicitCite || isShortCiteTag || isDomainBrandLabel;

    // IF IT'S NOT A SHORT CITATION (e.g. an informative sentence, article title, or descriptive text):
    // RENDER AS REGULAR NICE LINK so the entire article sentence/text is 100% PRESERVED!
    if (!shouldRenderAsCitationPill) {
      if (isDirectDownloadHref(targetUrl)) {
        return (
          <a
            href={targetUrl}
            className="message-link"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              downloadFromUrl(targetUrl, inferDownloadNameFromHref(targetUrl, rawChildren));
            }}
          >
            {children}
          </a>
        );
      }
      return (
        <a href={targetUrl} target="_blank" rel="noopener noreferrer" className="message-link">
          {children}
        </a>
      );
    }

    let displayName = domain || 'Web';
    if (!isShortCiteTag && cleanChildren && cleanChildren.length <= 20) {
      displayName = cleanChildren;
    } else if (matchedSource && matchedSource.domain) {
      displayName = matchedSource.domain.replace(/^www\./i, '');
    }
    displayName = formatBubbleDomainLabel(displayName);

    const tooltipTitle = (matchedSource && matchedSource.title)
      ? `${matchedSource.title} • ${targetUrl}`
      : (cleanChildren && cleanChildren !== displayName ? `${cleanChildren} • ${targetUrl}` : targetUrl);

    const faviconDomain = domain || (matchedSource && matchedSource.domain ? matchedSource.domain.replace(/^www\./i, '') : '');
    const faviconUrl = faviconDomain ? `https://www.google.com/s2/favicons?sz=32&domain=${faviconDomain}` : '';

    return (
      <a
        href={targetUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-citation-pill"
        title={tooltipTitle}
        onClick={(e) => e.stopPropagation()}
      >
        {faviconUrl && (
          <img
            src={faviconUrl}
            alt=""
            className="inline-citation-favicon"
            loading="lazy"
            onLoad={(e) => {
              if (e.currentTarget.naturalWidth === 0) {
                e.currentTarget.style.display = 'none';
                const fallback = e.currentTarget.parentElement?.querySelector('.inline-citation-fallback-icon');
                if (fallback) fallback.style.display = 'inline-block';
              }
            }}
            onError={(e) => {
              e.currentTarget.style.display = 'none';
              const fallback = e.currentTarget.parentElement?.querySelector('.inline-citation-fallback-icon');
              if (fallback) fallback.style.display = 'inline-block';
            }}
          />
        )}
        <svg
          className="inline-citation-fallback-icon"
          style={{ display: faviconUrl ? 'none' : 'inline-block' }}
          viewBox="0 0 24 24"
          width="12"
          height="12"
          stroke="currentColor"
          strokeWidth="2"
          fill="none"
        >
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="2" y1="12" x2="22" y2="12"></line>
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
        </svg>
        <span className="inline-citation-text">{displayName}</span>
        <svg
          className="inline-citation-arrow"
          viewBox="0 0 24 24"
          width="9"
          height="9"
          stroke="currentColor"
          strokeWidth="2.5"
          fill="none"
        >
          <path d="M7 17L17 7M17 7H7M17 7V17"></path>
        </svg>
      </a>
    );
  };

  const renderCellContent = (cellText) => {
    if (!cellText) return '';

    const formulaRegex = /\\\(\s*([\s\S]*?)\s*\\\)|(?<!\$)(?<![`])\$(?!\$)([^$\n]+?)\$(?!\$)/g;

    if (formulaRegex.test(cellText)) {
      formulaRegex.lastIndex = 0;
      const parts = [];
      let lastIndex = 0;
      let match;
      while ((match = formulaRegex.exec(cellText)) !== null) {
        if (match.index > lastIndex) {
          const textPart = cellText.substring(lastIndex, match.index);
          parts.push(<span key={lastIndex}>{renderCellContent(textPart)}</span>);
        }
        const formula = match[1] || match[2];
        parts.push(<FormulaRenderer key={match.index} formula={formula.trim()} isBlock={false} />);
        lastIndex = formulaRegex.lastIndex;
      }
      if (lastIndex < cellText.length) {
        const textPart = cellText.substring(lastIndex);
        parts.push(<span key={lastIndex}>{renderCellContent(textPart)}</span>);
      }
      return <>{parts}</>;
    }

    // Fast path for plain text cells (avoids mounting 50+ ReactMarkdown trees on every streaming frame!)
    if (!/[*`\[\]$!<~_]/.test(cellText) && !/https?:\/\//i.test(cellText)) {
      return cellText;
    }

    // Balance dangling unclosed bold/code markers while streaming so cells never break mid-word
    let safeCellText = cellText;
    if (isStreaming) {
      const boldCount = (safeCellText.match(/\*\*/g) || []).length;
      if (boldCount % 2 === 1) safeCellText += '**';
      const tickCount = (safeCellText.match(/`/g) || []).length;
      if (tickCount % 2 === 1) safeCellText += '`';
    }

    return (
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => renderInlineCitationPill(href, children),
          code: ({ children }) => (
            <code className="inline-code">{children}</code>
          ),
          img: ({ src, alt }) => renderMarkdownFigure(src, alt),
          p: ({ children }) => <>{children}</>,
        }}
      >
        {normalizeInlineMarkdownImages(safeCellText)}
      </ReactMarkdown>
    );
  };

  const isPartialOrFullSeparator = (line) => {
    const t = String(line || '').trim();
    if (!t || !t.includes('-')) return false;
    return /^[\s|:\-]+$/.test(t);
  };

  const splitTableRow = (line) => {
    const trimmed = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '');
    return trimmed.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());
  };

  const renderTableFromMarkdown = (tableText, key) => {
    const lines = String(tableText || '').split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length < 1) return null;
    const headers = splitTableRow(lines[0]).filter((h, idx, arr) => !(idx === arr.length - 1 && h === '' && arr.length > 1));
    if (headers.length === 0) return null;

    const hasSeparator = lines.length >= 2 && isPartialOrFullSeparator(lines[1]);
    const rawDataLines = hasSeparator ? lines.slice(2) : (lines.length >= 2 ? lines.slice(1) : []);

    // Filter out empty lone-pipe partial streaming lines (e.g. "|" or "| ") so ghost rows don't flicker
    const dataLines = rawDataLines.filter(line => {
      if (isPartialOrFullSeparator(line)) return false;
      const stripped = line.replace(/\|/g, '').trim();
      return stripped.length > 0;
    });

    const rows = dataLines.map(line => splitTableRow(line));

    return (
      <div key={key} className="table-container">
        <table className="markdown-table">
          <thead>
            <tr>
              {headers.map((h, i) => <th key={i}>{renderCellContent(h)}</th>)}
            </tr>
          </thead>
          {rows.length > 0 && (
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => <td key={ci}>{renderCellContent(r[ci] ?? '')}</td>)}
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </div>
    );
  };

  processedText = processedText.replace(/<\/?reasoning>/gi, '');
  processedText = processedText
    .replace(/\\r\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, ' ');
  processedText = removeExecutionLogLines(processedText);

  // Always strip stray/unclosed [IMAGE_REQUEST: or [IMAGE_URL: tags (whether streaming or finished)
  processedText = processedText
    .replace(/\[IMAGE_REQUEST:\s*[^\]]*(?:\]|$)/gi, '')
    .replace(/\[IMAGE_URL:\s*[^\]]*(?:\]|$)/gi, '');

  let downloadUrl = null;
  let fileName = null;
  const downloadMatch = processedText.match(/\[(?:FILE_DOWNLOAD_START|FILEDOWNLOADSTART):(.+):([^:]+):?([^\]]*)\]/);
  if (downloadMatch) {
    downloadUrl = downloadMatch[1];
    fileName = downloadMatch[2];
    processedText = processedText.replace(/\[(?:FILE_DOWNLOAD_START|FILEDOWNLOADSTART):[^\]]*\]\n*/g, '');
    processedText = processedText.replace(/\[(?:FILE_DOWNLOAD_END|FILEDOWNLOADEND)\]\n*/g, '');
    processedText = removeDownloadStatusLines(processedText);
  }

  const quizNode = !isStreaming
    ? parseQuizText(
      processedText,
      resolvedMessageId,
      quizSelectedAnswers,
      quizIsSubmitted,
      setQuizSelections,
      setQuizSubmitted,
      userLanguage
    )
    : null;
  if (quizNode) return quizNode;

  const chartBlocks = [];

  // Only render charts on EXPLICIT structured chart blocks (never auto-inject random pie charts on normal prose!)
  processedText = processedText.replace(/```chart\s*\n([\s\S]*?)```/gi, (match, content) => {
    const raw = String(content || '').trim();
    const detected = detectChartType(raw) || 'bar';
    const data = parseChartDataFromText(raw);
    if (data && data.length >= 2) {
      if (detected === 'pie' && (data.length > 8 || data.some((d) => d.value <= 0))) {
        return match;
      }
      const chartIndex = chartBlocks.length;
      const titleLine = raw.split('\n').find((l) => /^title\s*:/i.test(l.trim()));
      const parsedTitle = titleLine ? titleLine.replace(/^title\s*:/i, '').trim() : detected;
      chartBlocks.push({
        type: detected,
        data,
        title: parsedTitle
      });
      return `__CHART_BLOCK_${chartIndex}__\n\n`;
    }
    return match;
  });

  processedText = processedText.replace(/\*\*(PIE CHART|BAR CHART|LINE CHART|RADAR CHART|INFOGRAFIS)\s*:?\*\*([^\n]*\n[\s\S]*?)(\n\n|$)/gi, (match, chartType, content) => {
    const chartIndex = chartBlocks.length;
    const dataStr = content.trim();
    const data = parseChartDataFromText(dataStr);

    if (data && data.length >= 2) {
      const upperType = String(chartType || '').toUpperCase();
      const typeMap = {
        'PIE CHART': 'pie',
        'BAR CHART': 'bar',
        'LINE CHART': 'line',
        'RADAR CHART': 'radar',
        'INFOGRAFIS': 'infographic'
      };
      const resolvedType = typeMap[upperType] || 'bar';
      // Pie chart strict sanity guard: only 2-8 positive slices!
      if (resolvedType === 'pie' && (data.length > 8 || data.some((d) => d.value <= 0))) {
        return match;
      }

      chartBlocks.push({
        type: resolvedType,
        data,
        title: upperType.toLowerCase().replace(' chart', '')
      });

      return `__CHART_BLOCK_${chartIndex}__\n\n`;
    }
    return match;
  });

  const tableBlocks = [];
  const isSeparatorLine = (str) => {
    const trimmed = String(str || '').trim();
    if (trimmed.length === 0) return false;
    if (!/^[\s|:\-]+$/.test(trimmed)) return false;
    if (!trimmed.includes('-')) return false;
    return true;
  };

  const tableLines = processedText.split('\n');
  let inTable = false;
  let inCodeBlock = false;
  let currentTableLines = [];
  const newLines = [];

  const isTableHeaderCandidate = (line) => {
    const t = String(line || '').trim();
    if (!t || !t.includes('|')) return false;
    if (/^[\s|:\-]+$/.test(t)) return false;
    const pipeCount = (t.match(/\|/g) || []).length;
    if (pipeCount >= 2) return true;
    if (pipeCount === 1 && /^[^|]+\|[^|]+$/.test(t)) return true;
    return false;
  };

  const isPartialSeparatorOrEmpty = (line) => {
    const t = String(line || '').trim();
    if (!t) return true;
    return /^[\s|:\-]+$/.test(t);
  };

  for (let i = 0; i < tableLines.length; i++) {
    const line = tableLines[i];

    if (line.trim().startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      if (inTable) {
        const tableIndex = tableBlocks.length;
        tableBlocks.push(currentTableLines.join('\n'));
        newLines.push(`__TABLE_BLOCK_${tableIndex}__`);
        inTable = false;
        currentTableLines = [];
      }
      newLines.push(line);
      continue;
    }

    if (inCodeBlock) {
      newLines.push(line);
      continue;
    }

    const isTableLine = line.includes('|');
    if (isTableLine) {
      if (!inTable) {
        const nextLine = tableLines[i + 1];
        const hasRealSeparator = Boolean(nextLine && (isSeparatorLine(nextLine) || isPartialOrFullSeparator(nextLine)));
        const isStreamingHeader = Boolean(
          isStreaming &&
          isTableHeaderCandidate(line) &&
          (
            i === tableLines.length - 1 ||
            (i === tableLines.length - 2 && isPartialSeparatorOrEmpty(nextLine))
          )
        );
        if (hasRealSeparator || isStreamingHeader) {
          inTable = true;
          currentTableLines = [line];
        } else {
          newLines.push(line);
        }
      } else {
        currentTableLines.push(line);
      }
    } else {
      if (inTable) {
        // While streaming, ignore a trailing empty newline at the very end of the text
        if (isStreaming && i === tableLines.length - 1 && line.trim() === '') {
          continue;
        }
        const tableIndex = tableBlocks.length;
        tableBlocks.push(currentTableLines.join('\n'));
        newLines.push(`__TABLE_BLOCK_${tableIndex}__`);
        inTable = false;
        currentTableLines = [];
      }
      newLines.push(line);
    }
  }
  if (inTable) {
    const tableIndex = tableBlocks.length;
    tableBlocks.push(currentTableLines.join('\n'));
    newLines.push(`__TABLE_BLOCK_${tableIndex}__`);
  }
  processedText = newLines.join('\n');

  const formulaBlocks = [];

  processedText = processedText.replace(/\\\[\s*([\s\S]*?)\s*\\\]|\$\$\s*([\s\S]*?)\s*\$\$/g, (match, latexBlock, dollarBlock) => {
    const formula = latexBlock || dollarBlock;
    const index = formulaBlocks.length;
    formulaBlocks.push({ type: 'block', formula: formula.trim() });
    return `__FORMULA_BLOCK_${index}__`;
  });

  processedText = processedText.replace(/\\\(\s*([\s\S]*?)\s*\\\)/g, (match, latexInline) => {
    const formula = latexInline;
    const index = formulaBlocks.length;
    formulaBlocks.push({ type: 'inline', formula: formula.trim() });
    return `__FORMULA_BLOCK_${index}__`;
  });

  processedText = processedText.replace(/(?<!\$)(?<![`])\$(?!\$)([^$\n]+?)\$(?!\$)/g, (match, dollarInline) => {
    const formula = dollarInline.trim();
    if (!formula || formula.length < 2 || /^\d+$/.test(formula)) {
      return match;
    }
    const index = formulaBlocks.length;
    formulaBlocks.push({ type: 'inline', formula: formula });
    return `__FORMULA_BLOCK_${index}__`;
  });

  const codeBlocks = [];

  const normalizeMalformedFencedCode = (input) => {
    const pattern = /```([^\s`]+)(?:[ \t]+)?([\s\S]*?)```/gi;
    return input.replace(pattern, (match, lang, rest) => {
      const normalizedContent = rest.replace(/^[\s\r\n]+/, '');
      return `\`\`\`${lang}\n${normalizedContent}\`\`\``;
    });
  };

  processedText = normalizeMalformedFencedCode(processedText);

  processedText = processedText.replace(/```([^\s`]*)\s*\n?([\s\S]*?)```/g, (match, lang, code) => {
    const index = codeBlocks.length;
    codeBlocks.push({ type: 'fenced', lang: lang || 'text', code: code.trim() });
    return `__CODE_BLOCK_${index}__`;
  });

  processedText = processedText.replace(/```([^\s`]*)\s*\n?([\s\S]*)$/gm, (match, lang, content) => {
    if (match.includes('__CODE_BLOCK_')) return match;
    const index = codeBlocks.length;

    let codeContent = content.startsWith('\n') ? content.substring(1) : content;
    if (codeContent.endsWith('\n```')) {
      codeContent = codeContent.slice(0, -4);
    } else if (codeContent.endsWith('\n``')) {
      codeContent = codeContent.slice(0, -3);
    } else if (codeContent.endsWith('\n`')) {
      codeContent = codeContent.slice(0, -2);
    } else if (codeContent.endsWith('```')) {
      codeContent = codeContent.slice(0, -3);
    } else if (codeContent.endsWith('``')) {
      codeContent = codeContent.slice(0, -2);
    } else if (codeContent.endsWith('`')) {
      codeContent = codeContent.slice(0, -1);
    }

    codeBlocks.push({
      type: 'fenced',
      lang: lang || 'text',
      code: codeContent.trim(),
      incomplete: true
    });
    return `__CODE_BLOCK_${index}__`;
  });

  processedText = processedText.replace(/`([^`\n]+?)`/g, (match, code) => {
    if (code.trim() === '' || /^```/.test(code)) return match;

    const index = codeBlocks.length;
    codeBlocks.push({ type: 'inline', code: code });
    return `__CODE_BLOCK_${index}__`;
  });

  let processedTextWithProtection = processedText;
  const placeholderMap = new Map();
  let placeholderCounter = 0;

  processedTextWithProtection = processedTextWithProtection.replace(/(__CODE_BLOCK_\d+__|__CHART_BLOCK_\d+__|__FORMULA_BLOCK_\d+__|__TABLE_BLOCK_\d+__|__IMAGE_REQUEST_BLOCK_\d+__)/g, (match) => {
    const safeMarker = `<<PLACEHOLDER_${placeholderCounter}>>`;
    placeholderMap.set(safeMarker, match);
    placeholderCounter++;
    return safeMarker;
  });

  let cleanedText = processedTextWithProtection
    .replace(/\n-{3,}\n/g, '\n\n---\n\n')
    .replace(/\n_{3,}\n/g, '\n\n---\n\n')
    .replace(/\n\*{3,}\n/g, '\n\n---\n\n')
    .trim();

  for (const [marker, original] of placeholderMap.entries()) {
    cleanedText = cleanedText.replace(marker, original);
  }

  cleanedText = cleanedText
    .replace(/\[STEP:\s*[^\]]+\]/gi, '')
    .replace(/\n-{3,}\n/g, '\n\n---\n\n')
    .replace(/\n_{3,}\n/g, '\n\n---\n\n')
    .replace(/\n\*{3,}\n/g, '\n\n---\n\n');

  const result = [];
  const parts = cleanedText.split(/(__CODE_BLOCK_\d+__|__CHART_BLOCK_\d+__|__FORMULA_BLOCK_\d+__|__TABLE_BLOCK_\d+__|__IMAGE_REQUEST_BLOCK_\d+__)/g);

  const renderMarkdownSegment = (markdownText, key) => {
    const cleanedNormalized = String(markdownText || '')
      .replace(/\[STEP:\s*[^\]]+\]/gi, '')
      .replace(/(\d+)\.(\S)/g, '$1. $2')
      .replace(/--\*\*/g, '')
      .replace(/\*\*--/g, '')
      .split('\n')
      .map(line => {
        const trimmed = line.trim();
        if (/^[-*_]{3,}$/.test(trimmed)) {
          return '---';
        }
        return line
          .replace(/--+/g, '-')
          .replace(/(?<=\S\s*)[-–—]+(?=\s*$)/g, '');
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/([^\n#])\n(#{1,6}\s+)/g, '$1\n\n$2')
      .replace(/([^\n])\n(\*\*(?:\d+[\.\)]|[A-Z][\.\)]|•|-|\*|[A-Za-z0-9\s]+:)[^*]+\*\*)/g, '$1\n\n$2');

    let preprocessedText = normalizeInlineMarkdownImages(cleanedNormalized, {
      isStreaming,
      stripImages: Boolean(message?.imageError || message?.isError)
    });
    if (sources && sources.length > 0) {
      preprocessedText = preprocessedText.replace(/\[(?:Sumber|Source|Ref)\s*#?\s*(\d+)\](?!\s*\()/gi, (match, num) => {
        const idx = parseInt(num, 10);
        if (idx > 0 && idx <= sources.length) {
          return `[${num}](cite:${num})`;
        }
        return match;
      });
    }

    return (
      <div key={key} className="message-paragraph">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            h1: ({ children }) => <h1 className="ai-heading-1">{children}</h1>,
            h2: ({ children }) => <h2 className="ai-heading-2">{children}</h2>,
            h3: ({ children }) => <h3 className="ai-heading-3">{children}</h3>,
            h4: ({ children }) => <h4 className="ai-heading-4">{children}</h4>,
            p: ({ children }) => <p className="ai-paragraph">{children}</p>,
            strong: ({ children }) => {
              const txt = typeof children === 'string'
                ? children
                : (Array.isArray(children) && typeof children[0] === 'string' ? children[0] : '');
              const isPointTitle = /^(\d+[\.\)]|[A-Z][\.\)]|•|-|\*)\s+|.+:$/.test(String(txt).trim());
              return <strong className={`ai-strong ${isPointTitle ? 'ai-point-title' : ''}`}>{children}</strong>;
            },
            blockquote: ({ children }) => <blockquote className="ai-blockquote">{children}</blockquote>,
            hr: () => <hr className="ai-divider" />,
            a: ({ href, children }) => renderInlineCitationPill(href, children),
            code: ({ inline, className, children }) => {
              const match = /language-(\w+)/.exec(className || '');
              const rawCode = String(children || '').replace(/\n$/, '');
              if (!inline && (match || rawCode.includes('\n'))) {
                const lang = match ? match[1] : 'plaintext';
                const trimmedRaw = rawCode.trim();
                if (lang === 'svg' || lang === 'diagram' || /^<svg[\s>]/i.test(trimmedRaw)) {
                  return (
                    <InlineSvgDiagramCard
                      code={rawCode}
                      isStreaming={isStreaming}
                      userLanguage={userLanguage}
                    />
                  );
                }
                return (
                  <CodeBlockHolder
                    code={cleanCodeBlock(rawCode, lang)}
                    language={lang}
                  />
                );
              }
              return <code className="inline-code">{children}</code>;
            },
            li: ({ children }) => <li className="message-list-item">{children}</li>,
            ul: ({ children }) => <ul className="message-list">{children}</ul>,
            ol: ({ children }) => <ol className="message-list">{children}</ol>,
            table: ({ children }) => <div className="table-container"><table className="markdown-table">{children}</table></div>,
            th: ({ children }) => <th>{children}</th>,
            td: ({ children }) => <td>{children}</td>,
            img: ({ src, alt }) => renderMarkdownFigure(src, alt),
          }}
        >
          {preprocessedText}
        </ReactMarkdown>
      </div>
    );
  };

  for (const part of parts) {
    const codeMatch = part.match(/__CODE_BLOCK_(\d+)__/);
    const chartMatch = part.match(/__CHART_BLOCK_(\d+)__/);
    const formulaMatch = part.match(/__FORMULA_BLOCK_(\d+)__/);
    const tableMatch = part.match(/__TABLE_BLOCK_(\d+)__/);
    const imageRequestMatch = part.match(/__IMAGE_REQUEST_BLOCK_(\d+)__/);

    if (formulaMatch) {
      const block = formulaBlocks[parseInt(formulaMatch[1], 10)];
      const formulaId = `formula-${formulaMatch[1]}`;

      result.push(
        <FormulaRenderer
          key={formulaId}
          formula={block.formula}
          isBlock={block.type === 'block'}
        />
      );
    } else if (tableMatch) {
      const tableIndex = parseInt(tableMatch[1], 10);
      const tableText = tableBlocks[tableIndex];
      const tableNode = renderTableFromMarkdown(tableText, `table-block-${tableIndex}`);
      if (tableNode) {
        result.push(tableNode);
      }
    } else if (codeMatch) {
      const block = codeBlocks[parseInt(codeMatch[1], 10)];
      if (block.type === 'fenced') {
        if (isMarkdownTableBlock(block.code)) {
          const tableNode = renderTableFromMarkdown(block.code, `table-code-${codeMatch[1]}`);
          if (tableNode) {
            result.push(tableNode);
            continue;
          }
        }

        const normalizeCodeLang = (lang) => {
          const l = String(lang || '').trim().toLowerCase();
          if (['javascript', 'js', 'jsx'].includes(l)) return 'javascript';
          if (['typescript', 'ts', 'tsx'].includes(l)) return 'typescript';
          if (['python', 'py'].includes(l)) return 'python';
          if (!l) return 'plaintext';
          return l.replace(/[^a-z0-9_-]/gi, '-');
        };
        const language = normalizeCodeLang(block.lang);
        const cleanedCode = cleanCodeBlock(block.code, language === 'plaintext' ? 'plaintext' : language);
        const codeBlockId = `code-${codeMatch[1]}`;
        const isIncomplete = block.incomplete === true;

        // Live SVG & Diagram execution: render ```svg / ```diagram or <svg...> directly as smooth live SVG!
        const trimmedSvgCheck = cleanedCode.trim();
        const isSvgDiagramBlock =
          language === 'svg' ||
          language === 'diagram' ||
          /^<svg[\s>]/i.test(trimmedSvgCheck) ||
          (language === 'xml' && /<svg[\s>]/i.test(trimmedSvgCheck));

        if (isSvgDiagramBlock) {
          result.push(
            <InlineSvgDiagramCard
              key={`svg-${codeBlockId}`}
              code={cleanedCode}
              isStreaming={isStreaming || isIncomplete}
              userLanguage={userLanguage}
            />
          );
          continue;
        }

        // Custom HTML-Designed QnA / Quiz Card -> clicks open interactive HTML Viewer Modal!
        if (isHtmlQnaBlock(language, cleanedCode)) {
          result.push(
            <InlineQnaArtifactCard
              key={`qna-${codeBlockId}`}
              htmlCode={cleanedCode}
              isStreaming={isStreaming || isIncomplete}
              userLanguage={userLanguage}
            />
          );
          continue;
        }

        result.push(
          <CodeBlockHolder
            key={codeBlockId}
            code={cleanedCode}
            language={language}
            isIncomplete={isIncomplete}
            isStreaming={isStreaming}
            codeBlockId={codeBlockId}
          />
        );
      } else if (block.type === 'inline') {
        result.push(
          <code key={`inline-${codeMatch[1]}`} className="inline-code">
            {block.code}
          </code>
        );
      }
    } else if (chartMatch) {
      const chartData = chartBlocks[parseInt(chartMatch[1], 10)];
      if (chartData) {
        result.push(
          <Suspense key={`chart-${chartMatch[1]}`} fallback={<div style={{ height: '180px', borderRadius: '10px', background: '#f8fafc', margin: '10px 0' }} />}>
            <ChartGenerator
              data={chartData.data}
              type={chartData.type}
              title={chartData.title}
            />
          </Suspense>
        );
      }
    } else if (imageRequestMatch) {
      const imageIndex = parseInt(imageRequestMatch[1], 10);
      const imageIdKey = `inline-image-${resolvedMessageId || 'x'}-${imageIndex}`;

      if (message) {
        const textImgMatch = message.text && (message.text.match(/!\[.*?\]\((https?:\/\/[^\s\)]+|data:image\/[^\s\)]+)\)/i) || message.text.match(/\[IMAGE_URL:\s*(https?:\/\/[^\s\]]+|data:image\/[^\s\]]+)\]/i));
        const extractedUrlFromText = textImgMatch ? textImgMatch[1] : null;

        const specificUrl = message.imageUrls && message.imageUrls[imageIndex];
        const specificError = message.imageErrors && message.imageErrors[imageIndex];
        const imageError = specificError || (imageIndex === 0 ? message.imageError : null);

        const imageUrl = specificUrl || (!imageError && imageIndex === 0 ? (message.imageUrl || extractedUrlFromText) : null);

        if (imageUrl) {
          result.push(
            <SmoothGeneratedImage
              key={imageIdKey}
              src={imageUrl}
              alt="Generated Image"
              containerClassName="inline-image-block"
              containerStyle={{ margin: '14px 0' }}
              onClick={() => handleImageClick?.(imageUrl, 'Generated Image', message.imageId)}
              onUpscaleHD={(e) => { e.stopPropagation(); handleUpscaleHD?.(imageUrl, message.id); }}
              isUpscaling={!!hdUpscalingMap[imageUrl]}
              title={userLanguage === 'id' ? 'Klik untuk membesar' : 'Click to enlarge'}
              upscaleTitle={userLanguage === 'id' ? 'Tingkatkan kualitas ke HD' : 'Upscale to HD'}
              imgStyle={{
                maxWidth: '100%',
                maxHeight: '400px',
                borderRadius: '10px',
                cursor: 'pointer'
              }}
            />
          );
        } else if (imageError) {
          result.push(
            <div key={imageIdKey} className="inline-image-error" style={{ color: '#ef4444', padding: '10px', border: '1px solid #fca5a5', borderRadius: '8px', margin: '10px 0', backgroundColor: '#fef2f2' }}>
              ⚠️ {imageError}
            </div>
          );
        } else {
          result.push(
            <div key={imageIdKey} style={{ margin: '14px 0' }}>
              <VisualGenerationSkeleton
                compact
                label={userLanguage === 'id' ? 'Menyusun visual & merender piksel...' : 'Generating visual & rendering pixels...'}
              />
            </div>
          );
        }
      } else {
        result.push(
          <div key={imageIdKey} style={{ margin: '14px 0' }}>
            <VisualGenerationSkeleton
              compact
              label={userLanguage === 'id' ? 'Menyusun visual & merender piksel...' : 'Generating visual & rendering pixels...'}
            />
          </div>
        );
      }
    } else if (part.trim()) {
      const cleanPart = part
        .replace(/<<PLACEHOLDER_\d+>>/g, '')
        .replace(/__FORMULA_BLOCK_\d+__/g, '')
        .replace(/__CODE_BLOCK_\d+__/g, '')
        .replace(/__CHART_BLOCK_\d+__/g, '')
        .replace(/__IMAGE_REQUEST_BLOCK_\d+__/g, '')
        .trim();

      if (cleanPart) {
        const paragraphs = cleanPart.split(/\n\n+/);
        paragraphs.forEach((para, idx) => {
          if (!para.trim()) return;
          if (isMarkdownTableBlock(para)) {
            const tableNode = renderTableFromMarkdown(para.trim(), `table-${result.length}-${idx}`);
            if (tableNode) {
              result.push(tableNode);
              return;
            }
          }
          result.push(renderMarkdownSegment(para.trim(), `markdown-${result.length}-${idx}`));
        });
      }
    }
  }

  if (downloadUrl && fileName) {
    result.push(
      <div key="download-button" className="file-download-container" style={{
        marginTop: '12px',
        padding: '12px',
        backgroundColor: 'rgba(59, 130, 246, 0.1)',
        borderRadius: '8px',
        border: '1px solid rgba(59, 130, 246, 0.3)',
        display: 'flex',
        alignItems: 'center',
        gap: '10px'
      }}>
        <span style={{ fontSize: '18px' }}>📥</span>
        <button
          type="button"
          onClick={() => downloadFromUrl(downloadUrl, fileName)}
          className="download-file-button"
          style={{
            flex: 1,
            padding: '8px 12px',
            backgroundColor: '#3b82f6',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            textDecoration: 'none',
            fontWeight: '500',
            display: 'inline-block',
            textAlign: 'center',
            cursor: 'pointer',
            transition: 'background-color 0.2s'
          }}
          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#2563eb'; }}
          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#3b82f6'; }}
        >
          📩 Download: {fileName}
        </button>
      </div>
    );
  }

  if (redirectCards.length > 0) {
    redirectCards.forEach((card, idx) => {
      result.push(
        <AutoRedirectCountdownCard
          key={`auto-redirect-${idx}-${resolvedMessageId || 'm'}`}
          target={card.target}
          fileType={card.fileType}
          topic={card.topic}
          onNavigate={onNavigate}
          userLanguage={userLanguage}
        />
      );
    });
  }

  if (isStreaming) {
    result.push(
      <span key="streaming-blur-cursor" className="streaming-blur-cursor" aria-hidden="true">
        <span className="streaming-blur-glow" />
      </span>
    );
  }

  return <>{result}</>;
};

const StableMarkdownBlock = React.memo(({
  blockText,
  message,
  userLanguage,
  onNavigate,
  handleImageClick,
  handleUpscaleHD,
  hdUpscalingMap,
  quizSelectedAnswers,
  quizIsSubmitted,
  setQuizSelections,
  setQuizSubmitted
}) => formatMessageContent({
  text: blockText,
  isStreaming: false,
  message,
  messageId: message?.id,
  userLanguage,
  onNavigate,
  handleImageClick,
  handleUpscaleHD,
  hdUpscalingMap,
  quizSelectedAnswers,
  quizIsSubmitted,
  setQuizSelections,
  setQuizSubmitted
}));

/**
 * Industry-standard 2-zone streaming renderer (Claude / ChatGPT / Perplexity style):
 *  - Completed paragraphs before the last `\n\n` are memoized with ZERO animation (rock-solid, zero flicker/fog).
 *  - Adaptive 60fps rAF pacer glides the leading edge smoothly without network jitter.
 *  - Only the newly appended trailing characters (frontier) fade in softly (opacity 0 -> 1 in 120ms).
 */
export const FormattedMessageBody = React.memo(({
  text,
  isStreaming = false,
  message = null,
  userLanguage = 'id',
  onNavigate,
  handleImageClick,
  handleUpscaleHD,
  hdUpscalingMap,
  quizSelectedAnswers,
  quizIsSubmitted,
  setQuizSelections,
  setQuizSubmitted
}) => {
  const fullText = String(text || '');
  const isFreshBotMsg = Boolean(
    message &&
    (message.sender === 'bot' || message.role === 'assistant') &&
    message.timestamp &&
    Math.abs(Date.now() - new Date(message.timestamp).getTime()) < 9000
  );
  const startLen = (isStreaming || (isFreshBotMsg && fullText.length > 0 && fullText.length < 4000))
    ? Math.min(fullText.length, isStreaming ? 0 : 2)
    : fullText.length;

  const [renderedLen, setRenderedLen] = useState(startLen);
  const displayedLenRef = useRef(startLen);
  const prevLenRef = useRef(startLen);
  const chunkSeqRef = useRef(0);
  const wasStreamingRef = useRef(Boolean(isStreaming || isFreshBotMsg));
  const targetTextRef = useRef(fullText);
  const rafRef = useRef(null);
  const lastFrameRef = useRef(0);
  targetTextRef.current = fullText;

  if (isStreaming) wasStreamingRef.current = true;

  useEffect(() => {
    const shouldAnimate = isStreaming || (wasStreamingRef.current && displayedLenRef.current < fullText.length);
    if (!shouldAnimate) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (displayedLenRef.current !== fullText.length) {
        displayedLenRef.current = fullText.length;
        prevLenRef.current = fullText.length;
        setRenderedLen(fullText.length);
      }
      return;
    }

    if (fullText.length < displayedLenRef.current) {
      displayedLenRef.current = fullText.length;
      prevLenRef.current = fullText.length;
      setRenderedLen(fullText.length);
    }

    if (rafRef.current) return;

    const tick = (now) => {
      const target = targetTextRef.current;
      const cur = displayedLenRef.current;
      if (cur >= target.length) {
        rafRef.current = null;
        if (!isStreaming) wasStreamingRef.current = false;
        return;
      }

      // Silky Claude-App cadence (~20ms/tick, ~150-220 chars/sec) — unmistakable smooth glide even on burst chunks!
      if (lastFrameRef.current && now - lastFrameRef.current < 20) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      const dt = lastFrameRef.current ? Math.min(50, now - lastFrameRef.current) : 20;
      lastFrameRef.current = now;
      const backlog = target.length - cur;

      let step;
      if (backlog <= 30) {
        step = Math.max(2, Math.round((dt / 20) * 3));
      } else if (backlog <= 120) {
        step = Math.max(4, Math.round((dt / 20) * 6));
      } else if (backlog <= 360) {
        step = Math.max(9, Math.round((dt / 20) * 12));
      } else {
        step = Math.max(20, Math.ceil(backlog * 0.22));
      }

      let nextLen = Math.min(target.length, cur + step);
      // Snap cleanly to whitespace so words appear whole like Claude/ChatGPT
      if (nextLen < target.length) {
        const nextSpace = target.indexOf(' ', nextLen);
        if (nextSpace !== -1 && nextSpace - nextLen <= 7) {
          nextLen = nextSpace + 1;
        }
      }

      if (nextLen > cur) {
        prevLenRef.current = cur;
        chunkSeqRef.current += 1;
        displayedLenRef.current = nextLen;
        setRenderedLen(nextLen);
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [fullText, isStreaming]);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  const isActivelyTyping = isStreaming || renderedLen < fullText.length;

  if (!isActivelyTyping) {
    return (
      <div className="claude-prose-flow">
        {formatMessageContent({
          text: fullText,
          isStreaming: false,
          message,
          messageId: message?.id,
          userLanguage,
          onNavigate,
          handleImageClick,
          handleUpscaleHD,
          hdUpscalingMap,
          quizSelectedAnswers,
          quizIsSubmitted,
          setQuizSelections,
          setQuizSubmitted
        })}
      </div>
    );
  }

  const visibleText = fullText.slice(0, renderedLen);
  // Check if we're currently inside an unclosed fenced code block
  const fenceCount = (visibleText.match(/```/g) || []).length;
  const insideCodeFence = fenceCount % 2 === 1;
  const lastBreak = insideCodeFence ? -1 : visibleText.lastIndexOf('\n\n');

  const stableHistory = lastBreak > 0 ? visibleText.slice(0, lastBreak) : '';
  const activeTail = lastBreak > 0 ? visibleText.slice(lastBreak + 2) : visibleText;
  const stableOffset = lastBreak > 0 ? lastBreak + 2 : 0;

  // Inside plain active text (outside code fences), isolate ONLY the newest trailing word for a crisp fade-in
  const canSplitFrontier = !insideCodeFence && !/[`[\]|*_#<>]/.test(activeTail.slice(-24));
  const frontierStart = Math.max(0, prevLenRef.current - stableOffset);
  const committedTail = canSplitFrontier && frontierStart > 0 && frontierStart < activeTail.length
    ? activeTail.slice(0, frontierStart)
    : activeTail;
  const freshToken = canSplitFrontier && frontierStart > 0 && frontierStart < activeTail.length
    ? activeTail.slice(frontierStart)
    : '';

  return (
    <div className="claude-prose-flow">
      {stableHistory && (
        <StableMarkdownBlock
          blockText={stableHistory}
          message={message}
          userLanguage={userLanguage}
          onNavigate={onNavigate}
          handleImageClick={handleImageClick}
          handleUpscaleHD={handleUpscaleHD}
          hdUpscalingMap={hdUpscalingMap}
          quizSelectedAnswers={quizSelectedAnswers}
          quizIsSubmitted={quizIsSubmitted}
          setQuizSelections={setQuizSelections}
          setQuizSubmitted={setQuizSubmitted}
        />
      )}
      <div className="dn-active-tail">
        {committedTail && formatMessageContent({
          text: committedTail,
          isStreaming: true,
          message,
          messageId: message?.id,
          userLanguage,
          onNavigate,
          handleImageClick,
          handleUpscaleHD,
          hdUpscalingMap,
          quizSelectedAnswers,
          quizIsSubmitted,
          setQuizSelections,
          setQuizSubmitted
        })}
        {freshToken && (
          <span key={chunkSeqRef.current} className="dn-leading-token">{freshToken}</span>
        )}
        <span className="dn-stream-caret" aria-hidden="true" />
      </div>
    </div>
  );
});

