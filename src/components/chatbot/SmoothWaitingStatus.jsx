import React, { useState, useEffect, useRef } from 'react';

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

/**
 * Ultra-smooth cross-fading status text rendered directly to the right of the spinning AI loader.
 * Uses a natural progressive cadence ("Mengirim..." -> "Memahami pertanyaan Anda..." -> ... -> "Berpikir sedikit lebih lama...")
 * with simultaneous upward blur-dissolve exit and upward glide entrance.
 */
const SmoothWaitingStatus = ({
  userLanguage = 'id',
  overrideText = '',
  startStep = 0,
  subtle = false
}) => {
  const langKey = userLanguage === 'zh' ? 'zh' : userLanguage === 'en' ? 'en' : 'id';
  const stages = WAITING_STAGES[langKey];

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
    const delay = currentStage?.durationMs || 3600;
    const timer = setTimeout(() => {
      setStepIndex((prev) => {
        if (prev < stages.length - 1) return prev + 1;
        // Gently alternate between "Berpikir sedikit lebih lama..." and "Memperhalus detail jawaban..."
        return stages.length - 2;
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
