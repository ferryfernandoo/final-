import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { DEEPERNOVA_MODELS } from './chatConstants';
import {
  mergeSpeechSegments,
  deduplicateSpeechTranscript,
  transcribeRecordedVoice
} from '../../services/deepernovaSttService';

const VOICE_BAR_COUNT = 24;
const PRIMARY_MODEL_IDS = [
  'deepernova-altern',
  'altern-flash-1.4',
  'gpt-oss-120b',
  'nemotron-3.5-lightning'
];

const noop = () => { };

const ChatComposerCard = ({
  extraClassName = '',
  isConvLoading = false,
  isTokenLimited = false,
  userLanguage = 'id',
  inputValue = '',
  setInputValue = noop,
  textareaElementRef,
  scheduleTextareaResize = noop,
  handleSendMessage = noop,
  handlePaste = noop,
  handleImageUpload = noop,
  handleFileUpload = noop,
  handleOpenCamera = noop,
  handleStopStreaming = noop,
  showInputMenu = false,
  setShowInputMenu = noop,
  showModelMenu = false,
  setShowModelMenu = noop,
  showSlashMenu = false,
  setShowSlashMenu = noop,
  SLASH_COMMANDS = [],
  slashSelectedIndex = 0,
  setSlashSelectedIndex = noop,
  loading = false,
  currentModelObj = DEEPERNOVA_MODELS[0],
  selectedModel,
  setSelectedModel = noop,
  isReasoningCapable = false,
  isReasoningEnabled = false,
  reasoningByModel = {},
  toggleReasoning = noop,
  isSttListening = false,
  toggleSpeechToText = noop,
  isAutoVoiceEnabled = false,
  handleToggleAutoVoice = noop,
  setShowGlobalMemorySettings = noop,
  textQueue = [],
  uploadedFiles = [],
  uploadedImages = [],
  attachmentQueueMinimized = false,
  setAttachmentQueueMinimized = noop,
  enableDragDrop = false,
  syncHeroRef = false,
  showStopWhenLoading = false,
  onAfterFocus = null,
}) => {
  const cardRef = useRef(null);
  const attachBtnRef = useRef(null);
  const cameraInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const [attachMenuPos, setAttachMenuPos] = useState(null);
  const [isFocused, setIsFocused] = useState(false);
  const [isKeyboardReadyForExpand, setIsKeyboardReadyForExpand] = useState(false);
  const [specModalModel, setSpecModalModel] = useState(null);
  const [showAllModels, setShowAllModels] = useState(false);
  const expandDelayTimerRef = useRef(null);

  // Record-First Audio-Reactive Voice Silhouette Recorder State
  const [voiceRecordState, setVoiceRecordState] = useState('idle'); // 'idle' | 'recording' | 'transcribing'
  const [isVoiceSpeaking, setIsVoiceSpeaking] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceErrorMsg, setVoiceErrorMsg] = useState('');

  const voicePanelRef = useRef(null);
  const waveBarsRef = useRef([]);
  const isRecordingActiveRef = useRef(false);
  const mediaStreamRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const audioMimeTypeRef = useRef('audio/webm');
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const animFrameRef = useRef(null);
  const timerIntervalRef = useRef(null);
  const recognitionRef = useRef(null);
  const committedUtterancesRef = useRef([]);
  const currentSessionTranscriptRef = useRef('');
  const syntheticSpeechPulseUntilRef = useRef(0);
  const speakingStateRef = useRef(false);

  const formatRecordingTimer = (secs) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const cleanupVoiceResources = useCallback(() => {
    isRecordingActiveRef.current = false;
    if (animFrameRef.current) {
      clearInterval(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.onend = null;
        rec.onerror = null;
        rec.onresult = null;
        rec.stop();
      } catch (_e) {}
    }
    if (mediaRecorderRef.current) {
      const mr = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      try {
        if (mr.state && mr.state !== 'inactive') {
          mr.stop();
        }
      } catch (_e) {}
    }
    if (mediaStreamRef.current) {
      try {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      } catch (_e) {}
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current) {
      try {
        audioContextRef.current.close().catch(() => {});
      } catch (_e) {}
      audioContextRef.current = null;
      analyserRef.current = null;
    }
    speakingStateRef.current = false;
    setIsVoiceSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      cleanupVoiceResources();
    };
  }, [cleanupVoiceResources]);

  const startAudioReactiveLoop = useCallback(() => {
    let freqData = null;
    let timeData = null;
    let smoothedEnergy = 0;

    const tick = () => {
      if (!isRecordingActiveRef.current) return;
      const now = performance.now();

      if (analyserRef.current && (!freqData || freqData.length !== analyserRef.current.frequencyBinCount)) {
        freqData = new Uint8Array(analyserRef.current.frequencyBinCount);
        timeData = new Uint8Array(analyserRef.current.fftSize);
      }

      let rawEnergy = 0;
      if (analyserRef.current && freqData && timeData) {
        analyserRef.current.getByteFrequencyData(freqData);
        analyserRef.current.getByteTimeDomainData(timeData);

        // Compute RMS from time domain for true vocal loudness
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const norm = (timeData[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / timeData.length);

        // Compute vocal band energy (bins 2..28)
        let vocalSum = 0;
        const binLimit = Math.min(28, freqData.length);
        for (let i = 2; i < binLimit; i++) {
          vocalSum += freqData[i] / 255;
        }
        const vocalAvg = binLimit > 2 ? vocalSum / (binLimit - 2) : 0;
        rawEnergy = Math.min(1, Math.max(rms * 3.8, vocalAvg * 1.65));
      }

      // Blend synthetic speech impulse if SpeechRecognition detected active voice frames
      if (now < syntheticSpeechPulseUntilRef.current) {
        const pulseWave = 0.42 + 0.34 * Math.abs(Math.sin(now * 0.011)) + 0.18 * Math.abs(Math.cos(now * 0.019));
        rawEnergy = Math.max(rawEnergy, pulseWave);
      }

      const noiseFloor = 0.038;
      const activeEnergy = rawEnergy > noiseFloor
        ? Math.min(1, (rawEnergy - noiseFloor) / (1 - noiseFloor))
        : 0;

      smoothedEnergy = smoothedEnergy * 0.62 + activeEnergy * 0.38;
      const isNowSpeaking = smoothedEnergy > 0.045;

      if (speakingStateRef.current !== isNowSpeaking) {
        speakingStateRef.current = isNowSpeaking;
        setIsVoiceSpeaking(isNowSpeaking);
      }

      if (voicePanelRef.current) {
        voicePanelRef.current.style.setProperty('--dpn-voice-energy', smoothedEnergy.toFixed(3));
      }

      // Drive 24 symmetric audio-reactive silhouette waveform bars
      const half = VOICE_BAR_COUNT / 2;
      for (let i = 0; i < VOICE_BAR_COUNT; i++) {
        const barEl = waveBarsRef.current[i];
        if (!barEl) continue;
        const distFromCenter = Math.abs(i - (half - 0.5)) / half;
        let bandVal = 0.14;
        if (isNowSpeaking) {
          if (freqData && freqData.length > 0 && freqData[2] > 0) {
            const binIdx = Math.min(freqData.length - 1, Math.max(1, Math.floor((1 - distFromCenter * 0.85) * 18) + (i % 3)));
            const freqNorm = freqData[binIdx] / 255;
            const envelope = 1 - distFromCenter * 0.52;
            bandVal = Math.min(1, Math.max(0.18, (freqNorm * 0.85 + smoothedEnergy * 0.55) * envelope));
          } else {
            const wave = Math.abs(Math.sin(now * 0.012 + i * 0.55));
            const envelope = 1 - distFromCenter * 0.5;
            bandVal = Math.min(1, Math.max(0.18, (0.25 + smoothedEnergy * 0.75 * wave) * envelope));
          }
        }
        barEl.style.setProperty('--bar-scale', bandVal.toFixed(3));
      }
    };

    if (animFrameRef.current) clearInterval(animFrameRef.current);
    tick();
    animFrameRef.current = setInterval(tick, 42);
  }, []);

  const handleCancelVoiceRecording = useCallback((e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    cleanupVoiceResources();
    audioChunksRef.current = [];
    committedUtterancesRef.current = [];
    currentSessionTranscriptRef.current = '';
    setVoiceRecordState('idle');
    setRecordingSeconds(0);
    setVoiceErrorMsg('');
    toggleSpeechToText(false);
  }, [cleanupVoiceResources, toggleSpeechToText]);

  const handleStartVoiceRecording = useCallback((e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (isTokenLimited) return;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const hasGetUserMedia = Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

    if (!SpeechRecognition && !hasGetUserMedia) {
      setVoiceErrorMsg(
        userLanguage === 'id'
          ? 'Browser ini belum mendukung perekaman suara.'
          : 'Voice recording is not supported in this browser.'
      );
      return;
    }

    setVoiceErrorMsg('');
    committedUtterancesRef.current = [];
    currentSessionTranscriptRef.current = '';
    audioChunksRef.current = [];
    setRecordingSeconds(0);

    // 1. Enter Recording Mode IMMEDIATELY on click (0ms latency + preserves user gesture activation!)
    isRecordingActiveRef.current = true;
    setVoiceRecordState('recording');
    setIsFocused(true);
    toggleSpeechToText(true);

    // 2. Start Segment-Locked Silent Background SpeechRecognition synchronously inside user gesture
    if (SpeechRecognition) {
      const launchRecognitionSession = () => {
        if (!isRecordingActiveRef.current) return;
        try {
          const recognition = new SpeechRecognition();
          recognition.lang = userLanguage === 'zh' ? 'zh-CN' : userLanguage === 'id' ? 'id-ID' : 'en-US';
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.maxAlternatives = 1;

          recognition.onspeechstart = () => {
            syntheticSpeechPulseUntilRef.current = performance.now() + 900;
          };

          recognition.onresult = (event) => {
            if (!isRecordingActiveRef.current) return;
            syntheticSpeechPulseUntilRef.current = performance.now() + 700;

            // Rebuild full session segment list from index 0..length-1 (never += appending across events!)
            const sessionParts = [];
            for (let i = 0; i < event.results.length; i++) {
              const res = event.results[i];
              const chunk = String(res?.[0]?.transcript || '').replace(/\s+/g, ' ').trim();
              if (chunk) {
                sessionParts.push(chunk);
              }
            }
            // Collapse Android/Chrome cumulative prefix ladders in-place
            currentSessionTranscriptRef.current = mergeSpeechSegments(sessionParts);
          };

          recognition.onerror = (event) => {
            if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
              console.warn('[VoiceRecorder] SpeechRecognition permission error:', event.error);
            }
          };

          recognition.onend = () => {
            if (currentSessionTranscriptRef.current) {
              committedUtterancesRef.current = [
                mergeSpeechSegments([
                  ...committedUtterancesRef.current,
                  currentSessionTranscriptRef.current
                ])
              ].filter(Boolean);
              currentSessionTranscriptRef.current = '';
            }
            if (isRecordingActiveRef.current) {
              setTimeout(() => {
                if (isRecordingActiveRef.current) {
                  launchRecognitionSession();
                }
              }, 120);
            }
          };

          recognitionRef.current = recognition;
          recognition.start();
        } catch (err) {
          console.warn('[VoiceRecorder] Recognition start warning:', err);
        }
      };

      launchRecognitionSession();
    }

    // 3. Start recording duration timer & 60fps silhouette loop immediately
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    timerIntervalRef.current = setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);

    startAudioReactiveLoop();

    // 4. Attach real microphone stream (Web Audio AnalyserNode + MediaRecorder) asynchronously in parallel
    if (hasGetUserMedia) {
      navigator.mediaDevices
        .getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        })
        .then((stream) => {
          if (!isRecordingActiveRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          mediaStreamRef.current = stream;

          // Attach Web Audio API AnalyserNode for real-time frequency silhouette reactivity
          try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
              const ctx = new AudioCtx();
              if (ctx.state === 'suspended') {
                ctx.resume().catch(() => {});
              }
              const source = ctx.createMediaStreamSource(stream);
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 128;
              analyser.smoothingTimeConstant = 0.72;
              source.connect(analyser);
              audioContextRef.current = ctx;
              analyserRef.current = analyser;
            }
          } catch (audioCtxErr) {
            console.warn('[VoiceRecorder] AudioContext init warning:', audioCtxErr);
          }

          // Attach MediaRecorder to capture raw audio blob for ML Speech-to-Text
          try {
            if (typeof window.MediaRecorder !== 'undefined') {
              const preferredMimes = [
                'audio/webm;codecs=opus',
                'audio/webm',
                'audio/mp4',
                'audio/ogg;codecs=opus'
              ];
              const supportedMime =
                preferredMimes.find((m) => {
                  try {
                    return window.MediaRecorder.isTypeSupported(m);
                  } catch (_e) {
                    return false;
                  }
                }) || '';

              const recorder = supportedMime
                ? new window.MediaRecorder(stream, { mimeType: supportedMime })
                : new window.MediaRecorder(stream);

              audioMimeTypeRef.current = recorder.mimeType || supportedMime || 'audio/webm';
              recorder.ondataavailable = (ev) => {
                if (ev.data && ev.data.size > 0) {
                  audioChunksRef.current.push(ev.data);
                }
              };
              recorder.start(250);
              mediaRecorderRef.current = recorder;
            }
          } catch (recErr) {
            console.warn('[VoiceRecorder] MediaRecorder warning:', recErr);
          }
        })
        .catch((permErr) => {
          console.warn('[VoiceRecorder] getUserMedia error:', permErr);
          if (!SpeechRecognition) {
            cleanupVoiceResources();
            setVoiceRecordState('idle');
            toggleSpeechToText(false);
            setVoiceErrorMsg(
              userLanguage === 'id'
                ? 'Izin mikrofon ditolak atau tidak tersedia.'
                : 'Microphone permission denied or unavailable.'
            );
          }
        });
    }
  }, [isTokenLimited, userLanguage, toggleSpeechToText, startAudioReactiveLoop, cleanupVoiceResources]);

  const handleConfirmVoiceRecording = useCallback(async (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (voiceRecordState !== 'recording') return;

    isRecordingActiveRef.current = false;
    setVoiceRecordState('transcribing');

    // Stop recognition first and snapshot segments
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.onend = null;
        rec.stop();
      } catch (_e) {}
    }

    // Wait briefly for final MediaRecorder dataavailable chunk
    let recordedBlob = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      const mr = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 320);
        mr.onstop = () => {
          clearTimeout(timer);
          resolve();
        };
        try {
          mr.stop();
        } catch (_e) {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    if (audioChunksRef.current.length > 0) {
      try {
        recordedBlob = new Blob(audioChunksRef.current, {
          type: audioMimeTypeRef.current || 'audio/webm'
        });
      } catch (_e) {}
    }

    cleanupVoiceResources();

    const allSegments = [
      ...committedUtterancesRef.current,
      currentSessionTranscriptRef.current
    ]
      .map((s) => String(s || '').trim())
      .filter(Boolean);

    const draftMerged = deduplicateSpeechTranscript('', allSegments);

    const sttResponse = await transcribeRecordedVoice({
      audioBlob: recordedBlob,
      mimeType: audioMimeTypeRef.current || 'audio/webm',
      language: userLanguage || 'id',
      draftTranscript: draftMerged,
      segments: allSegments
    });

    const cleanFinalText = deduplicateSpeechTranscript(sttResponse?.text || draftMerged, []);

    audioChunksRef.current = [];
    committedUtterancesRef.current = [];
    currentSessionTranscriptRef.current = '';
    setVoiceRecordState('idle');
    setRecordingSeconds(0);
    toggleSpeechToText(false);

    if (cleanFinalText) {
      const currentVal = String(inputValue || '').trim();
      const nextVal = currentVal ? `${currentVal} ${cleanFinalText}` : cleanFinalText;
      setInputValue(nextVal);
      requestAnimationFrame(() => {
        const el = textareaElementRef?.current || cardRef.current?.querySelector('textarea');
        if (el) {
          scheduleTextareaResize(el);
          el.focus();
        }
      });
    } else {
      setVoiceErrorMsg(
        userLanguage === 'id'
          ? 'Suara belum terdengar jelas. Silakan coba rekam kembali.'
          : 'No clear speech detected. Please try recording again.'
      );
      setTimeout(() => setVoiceErrorMsg(''), 3200);
    }
  }, [
    voiceRecordState,
    cleanupVoiceResources,
    userLanguage,
    toggleSpeechToText,
    inputValue,
    setInputValue,
    textareaElementRef,
    scheduleTextareaResize
  ]);

  const computeAttachMenuPos = useCallback(() => {
    const anchor = attachBtnRef.current || cardRef.current;
    if (!anchor || typeof window === 'undefined') {
      return { left: 16, top: 'auto', bottom: 88, width: 276, maxHeight: 300, openBelow: false };
    }
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const menuW = Math.min(284, Math.max(236, vw - 24));
    const estimatedH = 268;
    const spaceAbove = rect.top - 14;
    const spaceBelow = vh - rect.bottom - 14;
    const openBelow = syncHeroRef
      ? (spaceBelow >= 210 || spaceBelow >= spaceAbove)
      : (spaceAbove < estimatedH && spaceBelow > spaceAbove);
    const left = Math.max(12, Math.min(Math.round(rect.left), vw - menuW - 12));
    if (openBelow) {
      const top = Math.max(12, Math.min(vh - 180, Math.round(rect.bottom + 8)));
      return { left, top, bottom: 'auto', width: menuW, maxHeight: Math.max(180, vh - top - 14), openBelow: true };
    }
    const bottom = Math.max(14, Math.min(vh - 160, Math.round(vh - rect.top + 8)));
    return { left, top: 'auto', bottom, width: menuW, maxHeight: Math.max(180, rect.top - 20), openBelow: false };
  }, [syncHeroRef]);

  // Viewport-clamped fixed coordinates for the "+" attachment menu (prevents mobile greeting offside!)
  useEffect(() => {
    if (!showInputMenu) {
      setAttachMenuPos(null);
      return;
    }
    const updatePos = () => {
      setAttachMenuPos(computeAttachMenuPos());
    };
    updatePos();
    const rafId = requestAnimationFrame(updatePos);
    const settleTimer = setTimeout(updatePos, 140);
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(settleTimer);
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [showInputMenu, computeAttachMenuPos]);

  useEffect(() => {
    if (!specModalModel) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setSpecModalModel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [specModalModel]);

  const isMobileTouchViewport = () => {
    if (typeof window === 'undefined') return false;
    const ua = navigator?.userAgent || '';
    return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || window.innerWidth <= 768;
  };

  const clearPendingExpandWait = useCallback(() => {
    if (expandDelayTimerRef.current) {
      clearTimeout(expandDelayTimerRef.current);
      expandDelayTimerRef.current = null;
    }
  }, []);

  // Wait for Android/mobile keyboard to fully settle before expanding the input bar
  useEffect(() => {
    if (!isFocused || isKeyboardReadyForExpand) return;
    if (!isMobileTouchViewport()) {
      setIsKeyboardReadyForExpand(true);
      return;
    }
    if (document.body.classList.contains('mobile-keyboard-settled')) {
      setIsKeyboardReadyForExpand(true);
      return;
    }

    const onKeyboardSettled = () => {
      clearPendingExpandWait();
      setIsKeyboardReadyForExpand(true);
    };

    window.addEventListener('deepernova_keyboard_settled', onKeyboardSettled, { once: true });
    // Safe fallback if device uses native adjustResize without visualViewport shrink (standard Android kb animation ~320ms)
    expandDelayTimerRef.current = setTimeout(() => {
      setIsKeyboardReadyForExpand(true);
    }, 360);

    return () => {
      window.removeEventListener('deepernova_keyboard_settled', onKeyboardSettled);
      clearPendingExpandWait();
    };
  }, [isFocused, isKeyboardReadyForExpand, clearPendingExpandWait]);

  const isVoiceModeActive = voiceRecordState !== 'idle';
  const hasText = Boolean((inputValue || '').trim().length > 0 || textQueue.length > 0);
  const hasAttachments = uploadedFiles.length > 0 || uploadedImages.length > 0;
  const canSend = hasText || hasAttachments;
  const isMobile = isMobileTouchViewport();
  const isExpanded = Boolean(
    (isMobile && isFocused && isKeyboardReadyForExpand) ||
    hasText ||
    hasAttachments ||
    showInputMenu ||
    showModelMenu ||
    showSlashMenu ||
    isSttListening ||
    isVoiceModeActive
  );

  // Desktop always-standby: auto-focus input on mount and route any printable keystroke
  // straight into the composer while keeping the box compact until text is typed.
  useEffect(() => {
    if (typeof window === 'undefined' || isMobileTouchViewport()) return;
    const focusTimer = setTimeout(() => {
      const el = textareaElementRef?.current || cardRef.current?.querySelector('textarea');
      const active = document.activeElement;
      const isOtherInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
      if (el && !isOtherInput) {
        try { el.focus({ preventScroll: true }); } catch { }
      }
    }, 80);

    const onGlobalKeyDown = (e) => {
      if (isMobileTouchViewport()) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1) return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)) {
        return;
      }
      const el = textareaElementRef?.current || cardRef.current?.querySelector('textarea');
      if (el) {
        try { el.focus({ preventScroll: true }); } catch { }
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', onGlobalKeyDown);
    };
  }, [textareaElementRef]);

  const blurComposerInputs = () => {
    const activeEl = document.activeElement;
    if (activeEl && typeof activeEl.blur === 'function' && (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
      activeEl.blur();
    }
    if (textareaElementRef?.current && typeof textareaElementRef.current.blur === 'function') {
      textareaElementRef.current.blur();
    }
    if (globalThis.heroTextareaRef && typeof globalThis.heroTextareaRef.blur === 'function') {
      globalThis.heroTextareaRef.blur();
    }
    requestAnimationFrame(() => {
      const stillFocused = document.activeElement;
      if (stillFocused && typeof stillFocused.blur === 'function' && (stillFocused.tagName === 'TEXTAREA' || stillFocused.tagName === 'INPUT')) {
        stillFocused.blur();
      }
    });
  };

  const dismissKeyboardAfterSend = () => {
    // Snapshot hero composer position so bottom ChatComposerBar glides down seamlessly (FLIP transition!)
    if (syncHeroRef && cardRef.current && typeof window !== 'undefined') {
      try {
        const rect = cardRef.current.getBoundingClientRect();
        window.__dpnHeroComposerFromRect = { top: rect.top, width: rect.width, ts: Date.now() };
      } catch (_e) { }
    }
    clearPendingExpandWait();
    setIsFocused(false);
    setIsKeyboardReadyForExpand(false);
    setShowInputMenu(false);
    setShowModelMenu(false);
    setShowSlashMenu(false);
    if (textareaElementRef?.current) {
      textareaElementRef.current.style.height = '';
    }
    if (globalThis.heroTextareaRef) {
      globalThis.heroTextareaRef.style.height = '';
    }
    if (!isMobileTouchViewport()) {
      // Keep desktop composer standby-ready after sending while collapsing back cleanly
      requestAnimationFrame(() => {
        const el = textareaElementRef?.current || cardRef.current?.querySelector('textarea');
        if (el) {
          try { el.focus({ preventScroll: true }); } catch { }
        }
      });
    } else {
      blurComposerInputs();
    }
  };

  // Keep textarea height collapsed cleanly when idle and auto-sized when expanded
  useEffect(() => {
    const el = cardRef.current?.querySelector('textarea');
    if (!el) return;
    if (!isExpanded) {
      el.style.height = '';
    } else if (inputValue) {
      scheduleTextareaResize(el);
    }
  }, [isExpanded, inputValue, scheduleTextareaResize]);

  // Collapse cleanly and dismiss popups when tapping anywhere outside the composer card
  useEffect(() => {
    if (!isExpanded || isVoiceModeActive) return;
    const handleOutsidePointer = (e) => {
      if (e.target && e.target.closest && e.target.closest('[data-composer-portal="true"]')) {
        return;
      }
      if (cardRef.current && !cardRef.current.contains(e.target)) {
        clearPendingExpandWait();
        setIsFocused(false);
        setIsKeyboardReadyForExpand(false);
        setShowInputMenu(false);
        setShowModelMenu(false);
        setShowSlashMenu(false);
        if (textareaElementRef?.current && document.activeElement === textareaElementRef.current) {
          textareaElementRef.current.blur();
        }
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    return () => document.removeEventListener('pointerdown', handleOutsidePointer, true);
  }, [isExpanded, setShowInputMenu, setShowModelMenu, setShowSlashMenu, textareaElementRef]);

  const handleFocusCapture = () => {
    setIsFocused(true);
    if (!isMobileTouchViewport() || document.body.classList.contains('mobile-keyboard-settled')) {
      setIsKeyboardReadyForExpand(true);
    } else {
      setIsKeyboardReadyForExpand(false);
    }
  };

  const handleBlurCapture = (e) => {
    const nextFocused = e.relatedTarget;
    if (nextFocused && cardRef.current?.contains(nextFocused)) {
      return;
    }
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (cardRef.current && active && cardRef.current.contains(active)) {
        return;
      }
      clearPendingExpandWait();
      setIsFocused(false);
      setIsKeyboardReadyForExpand(false);
    });
  };

  const handleKeepFocusMouseDown = (e) => {
    e.preventDefault();
  };

  const handleDropFiles = (e) => {
    if (!enableDragDrop) return;
    e.preventDefault();
    e.stopPropagation();
    const droppedFiles = e.dataTransfer?.files;
    if (droppedFiles && droppedFiles.length > 0) {
      const imageFiles = [];
      const otherFiles = [];
      for (let i = 0; i < droppedFiles.length; i++) {
        const f = droppedFiles[i];
        if (f.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)) {
          imageFiles.push(f);
        } else {
          otherFiles.push(f);
        }
      }
      if (imageFiles.length > 0) handleImageUpload({ files: imageFiles });
      if (otherFiles.length > 0) handleFileUpload({ files: otherFiles });
    }
  };

  const placeholderText = isTokenLimited
    ? (userLanguage === 'zh'
      ? '🔒 额度已用完（等待重置）...'
      : userLanguage === 'id'
        ? '🔒 Token habis (tunggu reset)...'
        : '🔒 Token limit reached...')
    : (userLanguage === 'zh'
      ? '询问 DeeperNova AI...'
      : userLanguage === 'id'
        ? 'Tanyakan apa saja...'
        : 'Ask anything...');

  const setTextareaRefs = useCallback((el) => {
    if (textareaElementRef) textareaElementRef.current = el;
    if (syncHeroRef) globalThis.heroTextareaRef = el;
    globalThis.textareaRef = el;
  }, [textareaElementRef, syncHeroRef]);

  return (
    <div
      ref={cardRef}
      className={`input-container claude-style minimal-morph ${extraClassName} ${isExpanded ? 'expanded' : 'collapsed'} ${isConvLoading ? 'generating' : ''}`.trim()}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      onDragOver={enableDragDrop ? (e) => { e.preventDefault(); e.stopPropagation(); } : undefined}
      onDrop={enableDragDrop ? handleDropFiles : undefined}
      onClick={(e) => {
        if (
          !e.target.closest('button') &&
          !e.target.closest('.file-menu-dropdown') &&
          !e.target.closest('.claude-model-dropdown') &&
          textareaElementRef?.current
        ) {
          textareaElementRef.current.focus();
        }
      }}
    >
      <img
        src="/assets/winter/melting-snow-cap.svg"
        className="dpn-input-melting-snow"
        alt=""
        aria-hidden="true"
        draggable="false"
      />
      <img
        src="/assets/winter/mini-snowman.svg"
        className="dpn-input-snowman"
        alt=""
        aria-hidden="true"
        draggable="false"
      />
      {hasAttachments && attachmentQueueMinimized && (
        <button
          type="button"
          className="file-attached-badge"
          onClick={() => setAttachmentQueueMinimized(false)}
          title={userLanguage === 'id' ? 'Tampilkan kembali lampiran' : 'Show attachments'}
        >
          📦 {uploadedFiles.length + uploadedImages.length}
        </button>
      )}

      {/* Hidden file inputs so uploads work cleanly from both hero and active chat */}
      <input
        ref={(input) => {
          cameraInputRef.current = input;
          if (input) window.cameraCaptureInput = input;
        }}
        type="file"
        id="camera-capture-input"
        className="file-upload-input"
        accept="image/*"
        capture="environment"
        onChange={(e) => handleImageUpload(e)}
        style={{ display: 'none' }}
      />
      <input
        ref={(input) => {
          imageInputRef.current = input;
          if (input) window.imageUploadInput = input;
        }}
        type="file"
        id="image-upload-input"
        className="file-upload-input"
        accept="image/*"
        multiple
        onChange={(e) => handleImageUpload(e)}
        style={{ display: 'none' }}
      />
      <input
        ref={(input) => {
          fileInputRef.current = input;
          if (input) window.fileUploadInput = input;
        }}
        type="file"
        id="unified-upload-input"
        className="file-upload-input"
        accept=".txt,.csv,.json,.html,.md,.pdf,.docx,.doc,.xlsx,.xls,.pptx,.ppt,.zip"
        multiple
        onChange={(e) => handleFileUpload(e)}
        style={{ display: 'none' }}
      />

      {voiceErrorMsg && (
        <div className="dpn-voice-error-banner" role="status">
          <span>⚠️ {voiceErrorMsg}</span>
        </div>
      )}

      {isVoiceModeActive && (
        <div
          ref={voicePanelRef}
          className={`dpn-voice-recorder-panel ${voiceRecordState} ${isVoiceSpeaking ? 'is-speaking' : 'is-silent'}`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Left: Audio-Reactive Moving Voice Silhouette */}
          <div className="dpn-voice-silhouette-stage" aria-hidden="true">
            <span className="dpn-silhouette-aura ring-outer" />
            <span className="dpn-silhouette-aura ring-mid" />
            <span className="dpn-silhouette-aura ring-inner" />
            <div className="dpn-silhouette-core">
              <svg
                className="dpn-silhouette-svg"
                viewBox="0 0 64 64"
                width="36"
                height="36"
                fill="none"
              >
                {/* Left & Right Audio-Reactive Acoustic Silhouette Wings */}
                <path
                  className="dpn-silhouette-wing wing-left"
                  d="M11 22C7.5 26.5 7.5 37.5 11 42"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <path
                  className="dpn-silhouette-wing wing-left-inner"
                  d="M16.5 25.5C14.2 28.8 14.2 35.2 16.5 38.5"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <path
                  className="dpn-silhouette-wing wing-right-inner"
                  d="M47.5 25.5C49.8 28.8 49.8 35.2 47.5 38.5"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <path
                  className="dpn-silhouette-wing wing-right"
                  d="M53 22C56.5 26.5 56.5 37.5 53 42"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                {/* Moving Human/AI Speaker Silhouette Head & Shoulders */}
                <g className="dpn-silhouette-figure">
                  <circle cx="32" cy="23" r="8.2" fill="currentColor" />
                  <path
                    d="M18.5 47.5C18.5 39.8 24.3 34.5 32 34.5C39.7 34.5 45.5 39.8 45.5 47.5C45.5 49.2 44.2 50.5 42.5 50.5H21.5C19.8 50.5 18.5 49.2 18.5 47.5Z"
                    fill="currentColor"
                  />
                </g>
              </svg>
            </div>
          </div>

          {/* Center: Live Timer, Voice Detection Status & 24-Bar Audio-Reactive Silhouette Waveform */}
          <div className="dpn-voice-center-stage">
            <div className="dpn-voice-status-row">
              <span className="dpn-voice-rec-badge">
                <span className="dpn-voice-rec-dot" />
                <span className="dpn-voice-rec-timer">{formatRecordingTimer(recordingSeconds)}</span>
              </span>
              <span className="dpn-voice-status-label">
                {voiceRecordState === 'transcribing'
                  ? (userLanguage === 'zh'
                    ? 'ML 语音转文字处理中...'
                    : userLanguage === 'id'
                      ? 'ML Speech-to-Text memproses suara...'
                      : 'Processing with ML Speech-to-Text...')
                  : isVoiceSpeaking
                    ? (userLanguage === 'zh'
                      ? '检测到声音 • 动态剪影已激活'
                      : userLanguage === 'id'
                        ? 'Suara terdeteksi • Siluet aktif merekam'
                        : 'Voice detected • Silhouette active')
                    : (userLanguage === 'zh'
                      ? '请说话 • 点击发送后填入输入框'
                      : userLanguage === 'id'
                        ? 'Silakan bicara • Klik kirim untuk masukkan teks'
                        : 'Speak now • Send to insert into text box')}
              </span>
            </div>

            <div className="dpn-voice-bars-row" aria-hidden="true">
              {Array.from({ length: VOICE_BAR_COUNT }).map((_, idx) => (
                <span
                  key={idx}
                  ref={(el) => {
                    waveBarsRef.current[idx] = el;
                  }}
                  className="dpn-voice-bar"
                />
              ))}
            </div>
          </div>

          {/* Right: Cancel & Confirm (Send to Text Input) Actions */}
          <div className="dpn-voice-actions">
            <button
              type="button"
              className="dpn-voice-cancel-btn"
              onMouseDown={handleKeepFocusMouseDown}
              onClick={handleCancelVoiceRecording}
              disabled={voiceRecordState === 'transcribing'}
              title={userLanguage === 'id' ? 'Batal rekam' : 'Cancel recording'}
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>

            <button
              type="button"
              className="dpn-voice-confirm-btn"
              onMouseDown={handleKeepFocusMouseDown}
              onClick={handleConfirmVoiceRecording}
              disabled={voiceRecordState === 'transcribing'}
              title={
                userLanguage === 'id'
                  ? 'Selesai rekam & masukkan ke input teks'
                  : 'Finish recording & insert into text input'
              }
            >
              {voiceRecordState === 'transcribing' ? (
                <span className="dpn-voice-spinner" />
              ) : (
                <>
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span className="dpn-voice-confirm-label">
                    {userLanguage === 'zh' ? '填入' : userLanguage === 'id' ? 'Masukkan' : 'Insert'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      <div className="textarea-wrapper" style={isVoiceModeActive ? { display: 'none' } : undefined}>
        <textarea
          ref={setTextareaRefs}
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value);
            scheduleTextareaResize(e.target);
          }}
          onKeyDown={(e) => {
            if (showSlashMenu && SLASH_COMMANDS.length > 0) {
              const filtered = SLASH_COMMANDS.filter((cmd) =>
                cmd.command.toLowerCase().startsWith(inputValue.toLowerCase())
              );
              if (filtered.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSlashSelectedIndex((prev) => (prev + 1) % filtered.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSlashSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  const selected = filtered[slashSelectedIndex]?.command;
                  if (selected) setInputValue(`${selected} `);
                  setShowSlashMenu(false);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setShowSlashMenu(false);
                  return;
                }
              }
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              if (e.nativeEvent && e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (canSend) {
                dismissKeyboardAfterSend();
                handleSendMessage(e);
              }
            }
          }}
          onPaste={handlePaste}
          placeholder={placeholderText}
          disabled={false}
          className="message-input"
          rows={1}
          onFocus={() => {
            setIsFocused(true);
            onAfterFocus?.();
          }}
        />
      </div>

      <div className="input-card-toolbar">
        <div className="toolbar-left-cluster">
          <div className="file-menu-container">
            <button
              ref={attachBtnRef}
              type="button"
              className={`claude-attach-btn ${showInputMenu ? 'active' : ''}`}
              onMouseDown={handleKeepFocusMouseDown}
              onClick={(e) => {
                e.stopPropagation();
                const nextOpen = !showInputMenu;
                if (nextOpen) {
                  setAttachMenuPos(computeAttachMenuPos());
                }
                setIsFocused(true);
                setShowInputMenu(nextOpen);
                setShowModelMenu(false);
              }}
              title={userLanguage === 'id' ? 'Opsi & Lampiran' : 'Options & Attachments'}
              disabled={loading}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </button>
          </div>

          <div className={`toolbar-expandable-pills ${isExpanded ? 'visible' : 'hidden'}`}>
            <div className="claude-model-selector-wrapper">
              <button
                type="button"
                className={`claude-model-selector-btn ${showModelMenu ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  const nextOpen = !showModelMenu;
                  setShowInputMenu(false);
                  setShowSlashMenu(false);
                  if (nextOpen) {
                    // Drop mobile soft keyboard cleanly so user sees the model list unobstructed
                    setIsFocused(false);
                    if (!isMobileTouchViewport()) {
      // Keep desktop composer standby-ready after sending while collapsing back cleanly
      requestAnimationFrame(() => {
        const el = textareaElementRef?.current || cardRef.current?.querySelector('textarea');
        if (el) {
          try { el.focus({ preventScroll: true }); } catch { }
        }
      });
    } else {
      blurComposerInputs();
    }
                    setShowModelMenu(true);
                  } else {
                    setShowModelMenu(false);
                  }
                }}
                title={userLanguage === 'id' ? 'Pilih Model Deepernova AI' : 'Select Deepernova AI Model'}
                tabIndex={isExpanded ? 0 : -1}
              >
                <span className="model-btn-name">{currentModelObj.shortName || currentModelObj.name}</span>
                <svg className={`model-chevron ${showModelMenu ? 'open' : ''}`} viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="6 9 12 15 18 9"></polyline>
                </svg>
              </button>
            </div>
          </div>
        </div>

        <div className="input-toolbar-right">
          <div className={`toolbar-expandable-action ${isExpanded ? 'visible' : 'hidden'}`}>
            <button
              type="button"
              className={`claude-tool-btn auto-voice-btn ${isAutoVoiceEnabled ? 'active voice-on' : 'voice-off'}`}
              onMouseDown={handleKeepFocusMouseDown}
              onClick={handleToggleAutoVoice}
              title={
                isAutoVoiceEnabled
                  ? (userLanguage === 'id' ? '🔊 Suara Otomatis: AKTIF - Klik untuk matikan' : '🔊 Auto-Voice: ON - Click to mute')
                  : (userLanguage === 'id' ? '🔇 Suara Otomatis: NONAKTIF - Klik untuk aktifkan' : '🔇 Auto-Voice: OFF - Click to enable')
              }
              tabIndex={isExpanded ? 0 : -1}
            >
              {isAutoVoiceEnabled ? (
                <span className="claude-wave-bars active">
                  <span className="bar"></span>
                  <span className="bar"></span>
                  <span className="bar"></span>
                  <span className="bar"></span>
                  <span className="bar"></span>
                </span>
              ) : (
                <svg className="tool-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 5L6 9H2v6h4l5 4V5z"></path>
                  <line x1="23" y1="9" x2="17" y2="15"></line>
                  <line x1="17" y1="9" x2="23" y2="15"></line>
                </svg>
              )}
            </button>
          </div>

          <button
            type="button"
            className={`claude-tool-btn mic-btn ${isVoiceModeActive || isSttListening ? 'listening' : ''}`}
            onMouseDown={handleKeepFocusMouseDown}
            onClick={isVoiceModeActive ? handleConfirmVoiceRecording : handleStartVoiceRecording}
            disabled={isTokenLimited || voiceRecordState === 'transcribing'}
            title={
              isVoiceModeActive
                ? (userLanguage === 'id' ? 'Selesai & masukkan suara ke teks' : 'Finish & insert speech into text')
                : (userLanguage === 'id' ? 'Rekam suara (ML Speech-to-Text)' : 'Record voice (ML Speech-to-Text)')
            }
          >
            <svg className="tool-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"></path>
              <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
              <line x1="12" y1="19" x2="12" y2="22"></line>
            </svg>
          </button>

          {showStopWhenLoading && isConvLoading ? (
            <button
              key="stop-btn"
              type="button"
              className="claude-action-btn stop-mode"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleStopStreaming();
              }}
              title={userLanguage === 'id' ? 'Hentikan generasi' : 'Stop generation'}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                <rect x="5" y="5" width="14" height="14" rx="2.5"></rect>
              </svg>
            </button>
          ) : (
            <button
              key="send-btn"
              type={canSend ? 'submit' : 'button'}
              className={`claude-action-btn send-mode ${canSend ? 'has-text' : 'empty'}`}
              disabled={isTokenLimited}
              onMouseDown={canSend ? undefined : handleKeepFocusMouseDown}
              onClick={(e) => {
                if (canSend) {
                  dismissKeyboardAfterSend();
                  if (syncHeroRef) {
                    handleSendMessage(e);
                  }
                  // Form onSubmit handles type='submit' cleanly inside ChatComposerBar
                } else {
                  e.preventDefault();
                  textareaElementRef?.current?.focus();
                }
              }}
              title={userLanguage === 'id' ? 'Kirim pesan' : 'Send message'}
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="19" x2="12" y2="5"></line>
                <polyline points="5 12 12 5 19 12"></polyline>
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Render "+" attach popover via viewport-clamped portal so it NEVER overflows offscreen on mobile greeting! */}
      {showInputMenu && typeof document !== 'undefined' && (() => {
        const resolvedPos = attachMenuPos || computeAttachMenuPos();
        const topCss = resolvedPos.top === 'auto' ? 'auto' : `${resolvedPos.top}px`;
        const bottomCss = resolvedPos.bottom === 'auto' ? 'auto' : `${resolvedPos.bottom}px`;
        return createPortal(
          <div
            data-composer-portal="true"
            className={`file-menu-dropdown claude-dropdown dpn-attach-portal ${resolvedPos.openBelow ? 'opens-below' : 'opens-above'}`}
            style={{
              position: 'fixed',
              left: `${resolvedPos.left}px`,
              top: topCss,
              bottom: bottomCss,
              width: `${resolvedPos.width}px`,
              maxWidth: 'calc(100vw - 24px)',
              maxHeight: `${resolvedPos.maxHeight}px`,
              right: 'auto',
              zIndex: 2147483000,
              '--dpn-attach-left': `${resolvedPos.left}px`,
              '--dpn-attach-top': topCss,
              '--dpn-attach-bottom': bottomCss,
              '--dpn-attach-width': `${resolvedPos.width}px`,
              '--dpn-attach-max-h': `${resolvedPos.maxHeight}px`
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {currentModelObj?.supportsVision !== false ? (
              <>
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    handleOpenCamera();
                    setShowInputMenu(false);
                  }}
                  disabled={loading}
                >
                  <span className="menu-icon"><i className="fas fa-camera" style={{ color: '#ef4444' }}></i></span>
                  <div className="menu-item-text">
                    <span className="menu-item-title">{userLanguage === 'id' ? 'Ambil Foto (Kamera Live)' : 'Take Photo (Live Camera)'}</span>
                    <span className="menu-item-desc">{userLanguage === 'id' ? 'Foto langsung objek / dokumen' : 'Live camera capture'}</span>
                  </div>
                </button>

                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    (imageInputRef.current || window.imageUploadInput)?.click();
                    setShowInputMenu(false);
                  }}
                  disabled={loading}
                >
                  <span className="menu-icon"><i className="fas fa-image" style={{ color: '#3b82f6' }}></i></span>
                  <div className="menu-item-text">
                    <span className="menu-item-title">{userLanguage === 'id' ? 'Upload Gambar / Galeri' : 'Upload Image / Gallery'}</span>
                    <span className="menu-item-desc">{userLanguage === 'id' ? 'Analisis visual & reasoning' : 'Visual analysis'}</span>
                  </div>
                </button>
              </>
            ) : (
              <div className="menu-item-disabled-notice" style={{ padding: '8px 14px', fontSize: '11.5px', color: '#94a3b8', background: 'rgba(255,255,255,0.03)', borderRadius: '6px', margin: '4px 8px' }}>
                <i className="fas fa-info-circle" style={{ marginRight: '6px', color: '#38bdf8' }}></i>
                {userLanguage === 'id' ? `Model ${currentModelObj.name} hanya teks (fitur gambar nonaktif)` : `${currentModelObj.name} is text-only (image upload disabled)`}
              </div>
            )}

            <button
              type="button"
              className="menu-item"
              onClick={() => {
                (fileInputRef.current || window.fileUploadInput)?.click();
                setShowInputMenu(false);
              }}
              disabled={loading}
            >
              <span className="menu-icon"><i className="fas fa-file-alt" style={{ color: '#ff6b00' }}></i></span>
              <div className="menu-item-text">
                <span className="menu-item-title">{userLanguage === 'id' ? 'Upload Dokumen / Berkas' : 'Upload Document / File'}</span>
                <span className="menu-item-desc">PDF, Word, Excel, PPTX, .ZIP</span>
              </div>
            </button>

            <div className="menu-divider"></div>

            <button
              type="button"
              className="menu-item"
              onClick={() => {
                setShowGlobalMemorySettings(true);
                setShowInputMenu(false);
              }}
            >
              <span className="menu-icon"><i className="fas fa-dna" style={{ color: '#8b5cf6' }}></i></span>
              <div className="menu-item-text">
                <span className="menu-item-title">{userLanguage === 'id' ? 'Fine-Tune AI & Memori' : 'Fine-Tune AI & Memory'}</span>
                <span className="menu-item-desc">{userLanguage === 'id' ? 'Atur instruksi kustom Deepernova' : 'Custom AI instructions'}</span>
              </div>
            </button>
          </div>,
          document.body
        );
      })()}

      {showModelMenu && (
        <div className="claude-model-dropdown" onClick={(e) => e.stopPropagation()}>
          <div className="model-dropdown-header">
            <div className="model-dropdown-header-title">
              <span>{userLanguage === 'id' ? 'Pilih Model AI' : 'Select Model'}</span>
            </div>
          </div>
          <div className="model-dropdown-list">
            {(() => {
              const primaryModels = PRIMARY_MODEL_IDS
                .map((id) => DEEPERNOVA_MODELS.find((m) => m.id === id))
                .filter(Boolean);
              const extraModels = DEEPERNOVA_MODELS.filter((m) => !PRIMARY_MODEL_IDS.includes(m.id));
              const visibleModels = showAllModels
                ? [...primaryModels, ...extraModels]
                : primaryModels;
              return visibleModels.map((m) => {
              const isModelReasoningOn = (reasoningByModel && m.id in reasoningByModel)
                ? reasoningByModel[m.id] === true
                : false;
              return (
                <div
                  key={m.id}
                  className={`model-option-item ${selectedModel === m.id ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="model-option-select-btn"
                    onMouseDown={handleKeepFocusMouseDown}
                    onClick={() => {
                      setSelectedModel(m.id);
                      try {
                        localStorage.setItem('deepernova_selected_model', m.id);
                      } catch (_e) { }
                      setShowModelMenu(false);
                      setSpecModalModel(m);
                    }}
                  >
                    <div className="model-option-info">
                      <div className="model-option-name-row">
                        <span className="model-option-name">{m.name}</span>
                        <span className={`model-option-pill ${m.isUnlimited ? 'is-unlimited' : ''}`}>
                          {userLanguage === 'zh' ? (m.tagZh || m.tagEn) : (userLanguage === 'en' ? m.tagEn : m.tag)}
                        </span>
                        {selectedModel === m.id && (
                          <span className="model-check-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                          </span>
                        )}
                      </div>
                      <span className="model-option-sub">
                        {userLanguage === 'zh' ? (m.subZh || m.subEn || m.descEn) : (userLanguage === 'en' ? (m.subEn || m.descEn) : (m.sub || m.desc))}
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className={`model-reasoning-inline-btn ${isModelReasoningOn ? 'on' : 'off'}`}
                    aria-pressed={isModelReasoningOn}
                    onMouseDown={handleKeepFocusMouseDown}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleReasoning(m.id);
                    }}
                    title={
                      isModelReasoningOn
                        ? (userLanguage === 'id' ? `Penalaran ${m.name}: AKTIF (Klik untuk matikan)` : `${m.name} Reasoning: ON (Click to turn off)`)
                        : (userLanguage === 'id' ? `Penalaran ${m.name}: NONAKTIF (Klik untuk aktifkan)` : `${m.name} Reasoning: OFF (Click to turn on)`)
                    }
                  >
                    <span className="model-reasoning-label">
                      {userLanguage === 'id' ? 'Penalaran' : 'Reason'}
                    </span>
                    <span className="model-reasoning-switch" aria-hidden="true">
                      <span className="model-reasoning-thumb" />
                    </span>
                  </button>
                </div>
              );
            });
            })()}
            {DEEPERNOVA_MODELS.length > PRIMARY_MODEL_IDS.length && (
              <button
                type="button"
                className="model-option-more-btn"
                onMouseDown={handleKeepFocusMouseDown}
                onClick={(e) => {
                  e.stopPropagation();
                  setShowAllModels((prev) => !prev);
                }}
                style={{
                  width: '100%',
                  marginTop: '6px',
                  padding: '8px 12px',
                  borderRadius: '10px',
                  border: '1px dashed rgba(148, 163, 184, 0.45)',
                  background: 'rgba(148, 163, 184, 0.08)',
                  color: 'inherit',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <span>
                  {showAllModels
                    ? (userLanguage === 'id' ? 'Sembunyikan model lainnya' : 'Show fewer models')
                    : (userLanguage === 'id'
                      ? `Lebih banyak model (${DEEPERNOVA_MODELS.length - PRIMARY_MODEL_IDS.length})`
                      : `More models (${DEEPERNOVA_MODELS.length - PRIMARY_MODEL_IDS.length})`)}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {specModalModel && typeof document !== 'undefined' && createPortal(
        (() => {
          const lang = userLanguage === 'zh' ? 'zh' : (userLanguage === 'en' ? 'en' : 'id');
          const pick = (obj, fallback) => (obj && (obj[lang] || obj.en || obj.id)) || fallback;
          const sp = specModalModel.specs || {};
          const ui = {
            id: {
              title: 'Spesifikasi Model',
              params: 'Parameter',
              arch: 'Arsitektur',
              gpu: 'GPU Minimum',
              vision: 'Analisis Gambar',
              context: 'Konteks',
              efficiency: 'Efisiensi & Keunggulan',
              visionYes: 'Aktif (Multimodal)',
              visionNo: 'Teks Saja',
              activeLabel: 'Model Aktif Dipilih',
              close: 'Tutup'
            },
            en: {
              title: 'Model Specifications',
              params: 'Parameters',
              arch: 'Architecture',
              gpu: 'Minimum GPU',
              vision: 'Image Analysis',
              context: 'Context Window',
              efficiency: 'Efficiency & Capabilities',
              visionYes: 'Enabled (Multimodal)',
              visionNo: 'Text Only',
              activeLabel: 'Active Model Selected',
              close: 'Close'
            },
            zh: {
              title: '模型规格参数',
              params: '参数规模',
              arch: '模型架构',
              gpu: '最低显卡要求',
              vision: '图像分析能力',
              context: '上下文窗口',
              efficiency: '高效特性与优势',
              visionYes: '支持（多模态视觉）',
              visionNo: '仅文本',
              activeLabel: '已切换为当前模型',
              close: '关闭'
            }
          }[lang];

          const fallbackParams = specModalModel.badge || 'Cloud AI';
          const fallbackArch = specModalModel.id.includes('nemotron') ? 'Hybrid Mamba-Transformer' : 'Transformer';
          const fallbackGpu = 'Cloud GPU Cluster';
          const fallbackCtx = specModalModel.tag?.includes('800K') ? '800K' : (specModalModel.tag?.includes('838K') ? '838K' : '128K');
          const fallbackDesc = lang === 'zh'
            ? (specModalModel.subZh || specModalModel.subEn || specModalModel.descEn)
            : (lang === 'en' ? (specModalModel.subEn || specModalModel.descEn) : (specModalModel.sub || specModalModel.desc));

          return (
            <div
              className="model-spec-modal-overlay"
              onClick={() => setSpecModalModel(null)}
              role="dialog"
              aria-modal="true"
              aria-label={specModalModel.name}
            >
              <div className="model-spec-modal-card" onClick={(e) => e.stopPropagation()}>
                <div className="model-spec-modal-head">
                  <div>
                    <div className="model-spec-modal-eyebrow">{ui.title}</div>
                    <h3 className="model-spec-modal-title">{specModalModel.name}</h3>
                    <code className="model-spec-modal-id">{specModalModel.id}</code>
                  </div>
                  <button
                    type="button"
                    className="model-spec-close-btn"
                    onClick={() => setSpecModalModel(null)}
                    aria-label={ui.close}
                    title={ui.close}
                  >
                    ✕
                  </button>
                </div>

                <div className="model-spec-grid">
                  <div className="model-spec-cell">
                    <span className="model-spec-label">{ui.params}</span>
                    <strong className="model-spec-val">{pick(sp.parameters, fallbackParams)}</strong>
                  </div>
                  <div className="model-spec-cell">
                    <span className="model-spec-label">{ui.arch}</span>
                    <strong className="model-spec-val">{pick(sp.architecture, fallbackArch)}</strong>
                  </div>
                  <div className="model-spec-cell">
                    <span className="model-spec-label">{ui.gpu}</span>
                    <strong className="model-spec-val">{pick(sp.minGpu, fallbackGpu)}</strong>
                  </div>
                  <div className="model-spec-cell">
                    <span className="model-spec-label">{ui.vision}</span>
                    <strong className="model-spec-val">
                      {pick(sp.vision, specModalModel.supportsVision ? ui.visionYes : ui.visionNo)}
                    </strong>
                  </div>
                </div>

                <div className={`model-spec-highlight ${specModalModel.isAlternFlagship ? 'is-flagship' : ''}`}>
                  <div className="model-spec-highlight-head">
                    <span>{ui.efficiency}</span>
                    <span className="model-spec-ctx">{ui.context}: {pick(sp.context, fallbackCtx)}</span>
                  </div>
                  <p>{pick(sp.efficiency, fallbackDesc)}</p>
                </div>

                <div className="model-spec-footer">
                  <span className="model-spec-status">✓ {ui.activeLabel}</span>
                  <button
                    type="button"
                    className="model-spec-done-btn"
                    onClick={() => setSpecModalModel(null)}
                  >
                    {ui.close}
                  </button>
                </div>
              </div>
            </div>
          );
        })(),
        document.body
      )}
    </div>
  );
};

export default React.memo(ChatComposerCard);
