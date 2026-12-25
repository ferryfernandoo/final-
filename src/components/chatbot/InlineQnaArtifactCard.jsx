// ============================================================================
// DeeperNova AI — Minimalist Custom HTML QnA / Quiz Card + Interactive Viewer
// Displays a clean clickable QnA Card inline in chat; clicking opens an
// interactive sandboxed HTML Viewer (Desktop/Tablet/Mobile, Reload, New Tab).
// ============================================================================
import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';

function escapeHtmlText(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isRenderableHtmlBlock(language = '', code = '') {
  const lang = String(language || '').trim().toLowerCase();
  if (['qna-html', 'quiz-html', 'qna', 'quiz'].includes(lang)) return true;
  if (lang === 'html' || lang === 'htm') {
    const sample = String(code || '').trim();
    if (sample.length < 15) return false;
    return /<(?:!doctype\s+html|html|head|body|div|main|section|article|header|footer|nav|form|table|canvas|style|script|button|h[1-6]|p|ul|ol|svg)\b/i.test(sample);
  }
  return false;
}

export function isHtmlQnaBlock(language = '', code = '') {
  const lang = String(language || '').trim().toLowerCase();
  if (['qna-html', 'quiz-html', 'qna', 'quiz'].includes(lang)) {
    return true;
  }
  if (lang === 'html' || lang === 'htm') {
    const sample = String(code || '');
    const hasHtmlStructure = /<(?:!doctype\s+html|html|head|body|div|main|section|style|script)\b/i.test(sample);
    if (!hasHtmlStructure) return false;
    const titleOrHead = (sample.match(/<(?:title|h1|h2)[^>]*>([\s\S]{1,180}?)<\/(?:title|h1|h2)>/i)?.[1] || '').toLowerCase();
    const hasQnaTitle = /\b(qna|q&amp;a|q&a|kuis|quiz|latihan\s+soal|flashcard|ujian|tes\s+interaktif|trivia|tanya\s+jawab)\b/i.test(titleOrHead);
    const hasQuizInteractiveJs =
      /<script\b/i.test(sample) &&
      /\b(questions|pertanyaan|soal|quizData|qnaData|options|jawaban|pilihan)\b/i.test(sample) &&
      /\b(score|skor|correct|benar|answer|jawab|nextQuestion|checkAnswer)\b/i.test(sample);
    return hasQnaTitle || hasQuizInteractiveJs;
  }
  return false;
}

export function extractQnaMetadata(htmlCode = '', fallbackTitle = '') {
  const raw = String(htmlCode || '');
  const titleTag = raw.match(/<title[^>]*>([\s\S]{1,140}?)<\/title>/i)?.[1];
  const h1Tag = raw.match(/<h1[^>]*>([\s\S]{1,140}?)<\/h1>/i)?.[1];
  const cleanTitle = (titleTag || h1Tag || fallbackTitle || 'QnA Interaktif')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);

  // Estimate question count heuristically from JS objects or DOM markers
  let questionCount = 0;
  const qPropMatches = raw.match(/(?:["']?(?:question|pertanyaan|q|soal|front)["']?\s*:)/gi);
  if (qPropMatches && qPropMatches.length >= 2) {
    questionCount = qPropMatches.length;
  } else {
    const cardMatches = raw.match(/class=["'][^"']*(?:question-card|quiz-item|qna-item|flashcard)[^"']*["']/gi);
    if (cardMatches && cardMatches.length >= 2) {
      questionCount = cardMatches.length;
    }
  }

  return {
    title: cleanTitle || 'QnA Interaktif',
    questionCount: questionCount > 0 ? Math.min(questionCount, 100) : null
  };
}

function ensureStandaloneHtml(code = '', title = 'QnA Interaktif') {
  const trimmed = String(code || '').trim();
  if (!trimmed) return '';
  if (/<!doctype\s+html/i.test(trimmed) || /<html[\s>]/i.test(trimmed)) {
    return trimmed;
  }
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtmlText(title)}</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: #f8fafc; color: #0f172a; padding: 20px; }
</style>
</head>
<body>
${trimmed}
</body>
</html>`;
}

/**
 * Fallback upgrade: wraps a parsed plain-text quiz into a bespoke interactive
 * standalone HTML5+CSS+JS QnA page so clicking the card opens the HTML Viewer.
 */
export function buildCustomHtmlFromPlainQuiz({ title = 'Kuis Interaktif', questions = [], answerKey = [], userLanguage = 'id' }) {
  const isEn = userLanguage === 'en';
  const normalizedQuestions = (questions || []).map((q, idx) => {
    const keyItem = (answerKey || []).find((a) => a.number === q.number) || null;
    const opts = (q.options || []).map((o) => ({ label: o.label, text: o.text }));
    return {
      number: q.number || idx + 1,
      question: q.question || '',
      options: opts,
      answer: keyItem?.answer || null,
      explanation: keyItem?.explanation || ''
    };
  });

  const safeDataJson = JSON.stringify(normalizedQuestions).replace(/</g, '\\u003c');
  const safeTitle = escapeHtmlText(title || (isEn ? 'Interactive QnA' : 'QnA Interaktif'));

  return `<!DOCTYPE html>
<html lang="${isEn ? 'en' : 'id'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle}</title>
<style>
  :root {
    --bg: #f8fafc;
    --card: #ffffff;
    --text: #0f172a;
    --muted: #64748b;
    --border: #e2e8f0;
    --accent: #ea580c;
    --accent-soft: #fff7ed;
    --ok: #16a34a;
    --ok-soft: #f0fdf4;
    --bad: #dc2626;
    --bad-soft: #fef2f2;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;
    background: radial-gradient(circle at top right, #fff7ed 0%, #f8fafc 45%, #f1f5f9 100%);
    color: var(--text);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .shell {
    width: 100%;
    max-width: 680px;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 20px;
    box-shadow: 0 20px 50px -24px rgba(15, 23, 42, 0.16);
    padding: 28px;
  }
  .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; }
  .badge {
    font-size: 12px; font-weight: 600; color: var(--accent); background: var(--accent-soft);
    padding: 5px 11px; border-radius: 999px; letter-spacing: 0.02em;
  }
  .counter { font-size: 13px; color: var(--muted); font-weight: 600; }
  h1 { font-size: 20px; line-height: 1.35; margin: 0 0 14px; }
  .progress { height: 7px; border-radius: 999px; background: #e2e8f0; overflow: hidden; margin-bottom: 22px; }
  .progress-bar { height: 100%; background: linear-gradient(90deg, #f97316, #ea580c); transition: width 0.35s ease; }
  .question-text { font-size: 17px; font-weight: 600; line-height: 1.55; margin: 0 0 18px; }
  .options { display: flex; flex-direction: column; gap: 10px; }
  .opt-btn {
    width: 100%; text-align: left; padding: 13px 16px; border-radius: 13px;
    border: 1.5px solid var(--border); background: #fff; color: var(--text);
    font-size: 14.5px; line-height: 1.45; cursor: pointer; display: flex; gap: 12px; align-items: flex-start;
    transition: all 0.16s ease;
  }
  .opt-btn:hover:not(:disabled) { border-color: var(--accent); background: var(--accent-soft); transform: translateY(-1px); }
  .opt-key {
    min-width: 26px; height: 26px; border-radius: 8px; background: #f1f5f9; color: #334155;
    display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 12.5px;
  }
  .opt-btn.selected { border-color: var(--accent); background: var(--accent-soft); }
  .opt-btn.correct { border-color: var(--ok); background: var(--ok-soft); }
  .opt-btn.correct .opt-key { background: var(--ok); color: #fff; }
  .opt-btn.wrong { border-color: var(--bad); background: var(--bad-soft); }
  .opt-btn.wrong .opt-key { background: var(--bad); color: #fff; }
  .feedback {
    margin-top: 16px; padding: 12px 15px; border-radius: 12px; font-size: 13.5px; line-height: 1.5;
    border: 1px solid var(--border); background: #f8fafc;
  }
  .feedback.ok { border-color: #bbf7d0; background: var(--ok-soft); color: #166534; }
  .feedback.bad { border-color: #fecaca; background: var(--bad-soft); color: #991b1b; }
  .footer { margin-top: 22px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .btn {
    padding: 10px 18px; border-radius: 11px; border: 1px solid var(--border);
    background: #fff; color: var(--text); font-weight: 600; font-size: 13.5px; cursor: pointer;
  }
  .btn.primary { background: #0f172a; color: #fff; border-color: #0f172a; }
  .btn.primary:hover { background: #1e293b; }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .result { text-align: center; padding: 12px 0; }
  .score-ring {
    width: 112px; height: 112px; margin: 0 auto 16px; border-radius: 50%;
    background: conic-gradient(var(--accent) var(--pct), #e2e8f0 0);
    display: grid; place-items: center;
  }
  .score-inner {
    width: 86px; height: 86px; border-radius: 50%; background: #fff;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    font-weight: 800; font-size: 24px;
  }
</style>
</head>
<body>
  <main class="shell" id="app"></main>
  <script>
    const QUESTIONS = ${safeDataJson};
    const isEn = ${isEn ? 'true' : 'false'};
    let idx = 0;
    const picks = {};
    let finished = false;

    function render() {
      const app = document.getElementById('app');
      if (!QUESTIONS.length) {
        app.innerHTML = '<p>' + (isEn ? 'No questions available.' : 'Belum ada soal.') + '</p>';
        return;
      }
      if (finished) {
        let correct = 0;
        let graded = 0;
        QUESTIONS.forEach((q, i) => {
          if (q.answer) {
            graded++;
            if (picks[i] === q.answer) correct++;
          }
        });
        const pct = graded ? Math.round((correct / graded) * 100) : 100;
        app.innerHTML =
          '<div class="result">' +
            '<div class="score-ring" style="--pct:' + pct + '%"><div class="score-inner">' + pct + '%</div></div>' +
            '<h1>' + (isEn ? 'QnA Completed!' : 'QnA Selesai!') + '</h1>' +
            '<p style="color:#64748b;margin:0 0 22px">' +
              (graded ? (isEn ? 'Correct ' + correct + ' of ' + graded + ' questions' : 'Benar ' + correct + ' dari ' + graded + ' soal') : (isEn ? 'All questions answered' : 'Semua pertanyaan terjawab')) +
            '</p>' +
            '<button class="btn primary" id="retryBtn">' + (isEn ? 'Try Again' : 'Ulangi QnA') + '</button>' +
          '</div>';
        document.getElementById('retryBtn').onclick = () => {
          idx = 0; finished = false;
          Object.keys(picks).forEach((k) => delete picks[k]);
          render();
        };
        return;
      }

      const q = QUESTIONS[idx];
      const chosen = picks[idx];
      const pct = Math.round(((idx + 1) / QUESTIONS.length) * 100);
      let optsHtml = '';
      (q.options || []).forEach((o) => {
        let cls = 'opt-btn';
        if (chosen) {
          if (q.answer && o.label === q.answer) cls += ' correct';
          else if (o.label === chosen && q.answer && chosen !== q.answer) cls += ' wrong';
          else if (o.label === chosen) cls += ' selected';
        }
        optsHtml += '<button class="' + cls + '" data-opt="' + o.label + '"' + (chosen ? ' disabled' : '') + '>' +
          '<span class="opt-key">' + o.label + '</span><span>' + o.text + '</span></button>';
      });

      let fbHtml = '';
      if (chosen && q.answer) {
        const isOk = chosen === q.answer;
        fbHtml = '<div class="feedback ' + (isOk ? 'ok' : 'bad') + '">' +
          '<strong>' + (isOk ? (isEn ? 'Correct!' : 'Benar!') : (isEn ? 'Answer: ' + q.answer : 'Jawaban tepat: ' + q.answer)) + '</strong>' +
          (q.explanation ? ' — ' + q.explanation : '') +
        '</div>';
      }

      app.innerHTML =
        '<div class="top"><span class="badge">${safeTitle}</span><span class="counter">' + (idx + 1) + ' / ' + QUESTIONS.length + '</span></div>' +
        '<div class="progress"><div class="progress-bar" style="width:' + pct + '%"></div></div>' +
        '<div class="question-text">' + q.question + '</div>' +
        '<div class="options">' + optsHtml + '</div>' +
        fbHtml +
        '<div class="footer">' +
          '<button class="btn" id="prevBtn"' + (idx === 0 ? ' disabled' : '') + '>' + (isEn ? 'Back' : 'Sebelumnya') + '</button>' +
          '<button class="btn primary" id="nextBtn"' + (!chosen ? ' disabled' : '') + '>' +
            (idx === QUESTIONS.length - 1 ? (isEn ? 'Finish' : 'Lihat Hasil') : (isEn ? 'Next' : 'Lanjut')) +
          '</button>' +
        '</div>';

      app.querySelectorAll('.opt-btn').forEach((btn) => {
        btn.onclick = () => {
          picks[idx] = btn.getAttribute('data-opt');
          render();
        };
      });
      document.getElementById('prevBtn').onclick = () => { if (idx > 0) { idx--; render(); } };
      document.getElementById('nextBtn').onclick = () => {
        if (idx < QUESTIONS.length - 1) { idx++; render(); }
        else { finished = true; render(); }
      };
    }
    render();
  </script>
</body>
</html>`;
}

export const InlineQnaArtifactCard = React.memo(({
  htmlCode = '',
  title: explicitTitle = '',
  questionCount: explicitCount = null,
  isStreaming = false,
  userLanguage = 'id',
  variant = 'qna'
}) => {
  const [isViewerOpen, setIsViewerOpen] = useState(false);
  const [viewport, setViewport] = useState('desktop');
  const [iframeKey, setIframeKey] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);

  const isEn = userLanguage === 'en';
  const isHtmlMode = variant === 'html';
  const fallbackLabel = isHtmlMode
    ? (isEn ? 'HTML Preview' : 'Pratinjau HTML')
    : (isEn ? 'Interactive QnA' : 'QnA Interaktif');
  const meta = useMemo(
    () => extractQnaMetadata(htmlCode, explicitTitle || fallbackLabel),
    [htmlCode, explicitTitle, fallbackLabel]
  );
  const displayTitle = explicitTitle || meta.title || fallbackLabel;
  const displayCount = isHtmlMode ? null : (explicitCount || meta.questionCount);
  const standaloneHtml = useMemo(
    () => ensureStandaloneHtml(htmlCode, displayTitle),
    [htmlCode, displayTitle]
  );

  const handleCopyHtml = () => {
    if (!htmlCode) return;
    navigator.clipboard?.writeText(htmlCode).then(() => {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }).catch(() => {});
  };

  useEffect(() => {
    if (!isViewerOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setIsViewerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isViewerOpen]);

  const handleOpenNewTab = () => {
    if (!standaloneHtml) return;
    const blob = new Blob([standaloneHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  };

  const canOpen = Boolean(standaloneHtml && !isStreaming);

  return (
    <>
      <div
        className={`dpn-qna-card${isStreaming ? ' is-streaming' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => canOpen && setIsViewerOpen(true)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && canOpen) {
            e.preventDefault();
            setIsViewerOpen(true);
          }
        }}
        aria-label={displayTitle}
      >
        <div className="dpn-qna-card-left">
          <span className="dpn-qna-card-icon" aria-hidden="true">
            {isStreaming ? (
              <i className="fa-solid fa-circle-notch fa-spin" />
            ) : isHtmlMode ? (
              <i className="fa-solid fa-code" />
            ) : (
              <i className="fa-solid fa-clipboard-question" />
            )}
          </span>
          <div className="dpn-qna-card-meta">
            <div className="dpn-qna-card-title">{displayTitle}</div>
            <div className="dpn-qna-card-sub">
              {isStreaming ? (
                <span>{isHtmlMode ? (isEn ? 'Building HTML page...' : 'Menyusun halaman HTML...') : (isEn ? 'Designing interactive HTML QnA...' : 'Merancang QnA HTML interaktif...')}</span>
              ) : isHtmlMode ? (
                <span>{isEn ? 'Interactive HTML Preview' : 'Pratinjau HTML Interaktif'}</span>
              ) : (
                <>
                  <span>{isEn ? 'Interactive HTML QnA' : 'QnA HTML Interaktif'}</span>
                  {displayCount ? (
                    <span> • {displayCount} {isEn ? 'questions' : 'soal'}</span>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          className="dpn-qna-open-btn"
          disabled={!canOpen}
          onClick={(e) => {
            e.stopPropagation();
            if (canOpen) setIsViewerOpen(true);
          }}
        >
          <span>{isStreaming ? (isEn ? 'Building...' : 'Menyusun...') : (isHtmlMode ? (isEn ? 'View HTML' : 'Lihat HTML') : (isEn ? 'Open QnA' : 'Buka QnA'))}</span>
          {!isStreaming && <i className="fa-solid fa-arrow-up-right-from-square" style={{ fontSize: '10px' }} />}
        </button>
      </div>

      {isViewerOpen && standaloneHtml && (() => {
        const viewerOverlay = (
          <div
            className="subagent-preview-overlay"
            onClick={() => setIsViewerOpen(false)}
          >
            <div
              className="subagent-preview-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="subagent-preview-toolbar">
                <div className="subagent-preview-title">
                  <i className="fa-solid fa-clipboard-question" style={{ color: '#ea580c' }} />
                  <span>{displayTitle}</span>
                </div>

                <div className="subagent-preview-controls">
                  {['desktop', 'tablet', 'mobile'].map((vp) => (
                    <button
                      key={vp}
                      type="button"
                      className={`subagent-vp-btn${viewport === vp ? ' active' : ''}`}
                      onClick={() => setViewport(vp)}
                    >
                      {vp === 'desktop' ? 'Desktop' : vp === 'tablet' ? 'Tablet' : 'Mobile'}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="subagent-vp-btn"
                    onClick={() => setIframeKey((k) => k + 1)}
                    title={isEn ? 'Restart QnA' : 'Muat Ulang QnA'}
                  >
                    <i className="fa-solid fa-rotate-right" />
                  </button>
                  <button
                    type="button"
                    className="subagent-vp-btn"
                    onClick={handleCopyHtml}
                    title={isEn ? 'Copy HTML Code' : 'Salin Kode HTML'}
                  >
                    <i className={`fa-solid ${copiedCode ? 'fa-check' : 'fa-copy'}`} /> {copiedCode ? (isEn ? 'Copied' : 'Tersalin') : (isEn ? 'Code' : 'Kode')}
                  </button>
                  <button
                    type="button"
                    className="subagent-vp-btn primary"
                    onClick={handleOpenNewTab}
                  >
                    ↗ {isEn ? 'New Tab' : 'Tab Baru'}
                  </button>
                  <button
                    type="button"
                    className="subagent-vp-btn close"
                    onClick={() => setIsViewerOpen(false)}
                    aria-label={isEn ? 'Close' : 'Tutup'}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className={`subagent-preview-stage${viewport === 'desktop' ? ' full' : ''}`}>
                <iframe
                  key={iframeKey}
                  title={`QnA Viewer — ${displayTitle}`}
                  srcDoc={standaloneHtml}
                  sandbox="allow-scripts allow-modals allow-forms allow-popups"
                  className="subagent-preview-iframe"
                  style={{
                    width: viewport === 'mobile' ? '390px' : viewport === 'tablet' ? '768px' : '100%',
                    borderRadius: viewport === 'desktop' ? '0' : '12px'
                  }}
                />
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(viewerOverlay, document.body) : viewerOverlay;
      })()}
    </>
  );
});

export default InlineQnaArtifactCard;

