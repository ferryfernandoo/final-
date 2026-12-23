import React, { useState, useEffect, useRef, useMemo } from 'react';

const WAITING_STAGES = {
  id: [
    { text: 'Mengirim...', durationMs: 1050 },
    { text: 'Memahami pertanyaan Anda...', durationMs: 2150 },
    { text: 'Menganalisis konteks...', durationMs: 2550 },
    { text: 'Menyusun jawaban terbaik...', durationMs: 2950 },
    { text: 'Berpikir sedikit lebih lama...', durationMs: 3600 },
    { text: 'Memperhalus detail jawaban...', durationMs: 4100 }
  ],
  en: [
    { text: 'Sending...', durationMs: 1050 },
    { text: 'Understanding your question...', durationMs: 2150 },
    { text: 'Analyzing context...', durationMs: 2550 },
    { text: 'Composing the best answer...', durationMs: 2950 },
    { text: 'Thinking a little longer...', durationMs: 3600 },
    { text: 'Refining answer details...', durationMs: 4100 }
  ],
  zh: [
    { text: '正在发送...', durationMs: 1050 },
    { text: '正在理解您的问题...', durationMs: 2150 },
    { text: '正在分析上下文...', durationMs: 2550 },
    { text: '正在组织最佳回答...', durationMs: 2950 },
    { text: '正在深入思考，请稍候...', durationMs: 3600 },
    { text: '正在完善回答细节...', durationMs: 4100 }
  ]
};

const buildBrowserReadingStages = (langKey, pageCount = 0, initialLabel = '') => {
  const countStr = pageCount > 0 ? `${pageCount} ` : '';
  if (langKey === 'en') {
    return [
      { text: initialLabel || `Browser Agent reading ${countStr}web pages...`, durationMs: 2200 },
      { text: 'Hold on, reading through the pages first...', durationMs: 2600 },
      { text: `Extracting key facts from ${pageCount > 0 ? `${pageCount} sources` : 'the web'}...`, durationMs: 2800 },
      { text: 'Cross-checking details for accuracy...', durationMs: 3000 },
      { text: 'Almost ready, summarizing everything neatly...', durationMs: 3400 },
      { text: 'Wrapping up the best answer for you...', durationMs: 3600 }
    ];
  }
  if (langKey === 'zh') {
    return [
      { text: initialLabel || `浏览器代理正在阅读 ${countStr}个网页...`, durationMs: 2200 },
      { text: '稍等一下，我先仔细读一读内容...', durationMs: 2600 },
      { text: '正在提取关键信息并核对细节...', durationMs: 2800 },
      { text: '正在比对多方来源以确保准确...', durationMs: 3000 },
      { text: '快好了，正在为您整理清晰总结...', durationMs: 3400 },
      { text: '正在完善最终回答...', durationMs: 3600 }
    ];
  }
  return [
    { text: initialLabel || `Peramban Agent sedang membaca ${countStr}halaman web...`, durationMs: 2200 },
    { text: 'Tunggu sebentar ya, kubaca dulu isinya...', durationMs: 2600 },
    { text: `Lagi menyaring info penting dari ${pageCount > 0 ? `${pageCount} halaman` : 'halaman web'}...`, durationMs: 2800 },
    { text: 'Mencocokkan fakta & detail biar akurat...', durationMs: 3000 },
    { text: 'Sebentar lagi ya, lagi kurangkum biar rapi...', durationMs: 3400 },
    { text: 'Hampir siap, sedang menyusun jawaban terbaik...', durationMs: 3600 }
  ];
};

const buildSearchingStages = (langKey, initialLabel = '') => {
  if (langKey === 'en') {
    return [
      { text: initialLabel || 'Searching the web...', durationMs: 2100 },
      { text: 'Hold on, browsing top results first...', durationMs: 2500 },
      { text: 'Reading & filtering relevant sources...', durationMs: 2800 },
      { text: 'Verifying facts and latest updates...', durationMs: 3100 },
      { text: 'Almost there, putting the summary together...', durationMs: 3400 }
    ];
  }
  if (langKey === 'zh') {
    return [
      { text: initialLabel || '正在实时搜索网页...', durationMs: 2100 },
      { text: '稍等，先浏览最相关的网页结果...', durationMs: 2500 },
      { text: '正在筛选可靠来源与关键信息...', durationMs: 2800 },
      { text: '正在核对最新数据与细节...', durationMs: 3100 },
      { text: '快好了，正在整理答案...', durationMs: 3400 }
    ];
  }
  return [
    { text: initialLabel || 'Sedang mencari di web...', durationMs: 2100 },
    { text: 'Tunggu sebentar, kubaca dulu sumbernya...', durationMs: 2500 },
    { text: 'Lagi menelusuri halaman yang paling relevan...', durationMs: 2800 },
    { text: 'Menyaring info & mengecek fakta terbaru...', durationMs: 3100 },
    { text: 'Sebentar lagi ya, lagi merangkum hasilnya...', durationMs: 3400 }
  ];
};

/**
 * Ultra-smooth cross-fading status text rendered directly to the right of the spinning AI loader
 * or inside the live Browser Agent / Web Search indicator.
 * Uses a natural progressive cadence with simultaneous upward blur-dissolve exit and upward glide entrance.
 */
const SmoothWaitingStatus = ({
  userLanguage = 'id',
  overrideText = '',
  startStep = 0,
  subtle = false,
  mode = 'default', // 'default' | 'browserReading' | 'searching'
  pageCount = 0,
  initialLabel = ''
}) => {
  const langKey = userLanguage === 'zh' ? 'zh' : userLanguage === 'en' ? 'en' : 'id';

  const stages = useMemo(() => {
    if (mode === 'browserReading') {
      return buildBrowserReadingStages(langKey, pageCount, initialLabel);
    }
    if (mode === 'searching') {
      return buildSearchingStages(langKey, initialLabel);
    }
    return WAITING_STAGES[langKey];
  }, [mode, langKey, pageCount, initialLabel]);

  const [stepIndex, setStepIndex] = useState(startStep);
  const cleanOverride = typeof overrideText === 'string' ? overrideText.trim() : '';
  const targetText = cleanOverride || stages[Math.min(stepIndex, stages.length - 1)].text;

  const [currentText, setCurrentText] = useState(targetText);
  const [exitingText, setExitingText] = useState(null);
  const [transitionTick, setTransitionTick] = useState(0);
  const prevTextRef = useRef(targetText);
  const exitTimerRef = useRef(null);

  // Progressive natural interval cadence when no explicit override text is active
  useEffect(() => {
    if (cleanOverride) return undefined;
    const currentStage = stages[Math.min(stepIndex, stages.length - 1)];
    const delay = currentStage?.durationMs || 3400;
    const timer = setTimeout(() => {
      setStepIndex((prev) => {
        if (prev < stages.length - 1) return prev + 1;
        // Gently cycle through the last 3 engaging phrases so it stays alive during long waits
        return Math.max(1, stages.length - 3);
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [stepIndex, cleanOverride, stages]);

  // Smooth simultaneous exit + enter crossfade whenever displayed text changes
  useEffect(() => {
    if (targetText === prevTextRef.current) return;
    const outgoing = prevTextRef.current;
    prevTextRef.current = targetText;
    setExitingText(outgoing);
    setCurrentText(targetText);
    setTransitionTick((n) => n + 1);

    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitTimerRef.current = setTimeout(() => {
      setExitingText(null);
    }, 480);

    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, [targetText]);

  return (
    <span
      className={`dpn-waiting-status-viewport${subtle ? ' is-subtle' : ''}`}
      aria-live="polite"
    >
      {exitingText && (
        <span
          key={`exit_${transitionTick}`}
          className="dpn-waiting-status-text is-exiting"
          aria-hidden="true"
        >
          {exitingText}
        </span>
      )}
      <span
        key={`enter_${transitionTick}`}
        className={`dpn-waiting-status-text${transitionTick > 0 ? ' is-entering' : ' is-initial'}`}
      >
        {currentText}
      </span>
    </span>
  );
};

export default React.memo(SmoothWaitingStatus);
