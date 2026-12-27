import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { DEEPERNOVA_MODELS } from './chatConstants';
import Snowman3D from './Snowman3D';

const PRIMARY_MODEL_IDS = [
  'nemotron-3.5-super-vl',
  'llama-3.3-70b',
  'qwen2.5-vl-72b',
  'altern-flash-1.4'
];

const noop = () => { };

// Orang-orangan salju 3D: di layar greetings melambai terus & berganti sapaan tiap 5 detik
const CHAT_MESSAGES_FALLBACK = {
  id: [
    'Halo! Aku kedinginan, ajak aku ngobrol dong ⛄',
    'Semangat ya hari ini. Kamu pasti bisa! ✨',
    'Jangan lupa minum air. Aku sih takut yang hangat 😄',
    'Capek? Istirahat sebentar juga bagian dari kerja.',
    'Ada ide? Ketik saja di bawah, kita kerjakan bareng.',
    'Pelan-pelan juga tidak apa-apa, asal jalan terus ❄️'
  ],
  en: [
    'Hi! It is chilly out here, chat with me ⛄',
    'You have got this today ✨',
    'Drink some water. I avoid anything warm 😄',
    'Tired? A short break counts as work too.',
    'Got an idea? Type it below and we will build it.',
    'Slow is fine, as long as you keep going ❄️'
  ],
  zh: ['你好！外面好冷，陪我聊聊吧 ⛄', '今天也要加油 ✨', '记得喝水哦 😄', '累了就休息一下。', '有想法就在下面输入吧。', '慢一点没关系 ❄️']
};

const buildSnowmanGreetingPool = (lang = 'id', excludeText = '') => {
  const now = new Date();
  const hour = now.getHours();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const timeId = hh + '.' + mm;
  const timeColon = hh + ':' + mm;

  let rawName = '';
  try {
    rawName = (localStorage.getItem('deepernova_user_name') || '').trim();
  } catch (_e) { }
  const cleanName = rawName && !/^(guest|tamu|teman|user|pengguna)$/i.test(rawName) ? rawName : '';
  const callId = cleanName ? ', ' + cleanName : '';
  const callEn = cleanName ? ', ' + cleanName : '';
  const callZh = cleanName ? '，' + cleanName : '';

  let list = [];
  if (lang === 'en') {
    let timePool = [];
    if (hour >= 0 && hour < 4) {
      timePool = [
        'Still awake at ' + timeColon + callEn + '? I am right here with you!',
        'Late-night session at ' + timeColon + ' — what are we building?'
      ];
    } else if (hour >= 4 && hour < 6) {
      timePool = [
        'Up early at ' + timeColon + callEn + '! Ready for a fresh start?',
        'Quiet early morning — how are you feeling today?'
      ];
    } else if (hour >= 6 && hour < 12) {
      timePool = [
        'Good morning' + callEn + '! How are you doing today?',
        'It is ' + timeColon + ' — what should we tackle first?'
      ];
    } else if (hour >= 12 && hour < 18) {
      timePool = [
        'Good afternoon' + callEn + '! How is your day going so far?',
        'Already ' + timeColon + ' — want to brainstorm or finish a task?'
      ];
    } else {
      timePool = [
        'Good evening' + callEn + '! How was your day today?',
        'It is ' + timeColon + ' — winding down or working on an idea?'
      ];
    }
    list = [
      'Hello' + callEn + '! 👋',
      'How are you doing today' + callEn + '?',
      timePool[0],
      'Got something on your mind? Just type it below ✨',
      timePool[1],
      'Hi there! Ready to chat or build whenever you are ⛄'
    ];
  } else if (lang === 'zh') {
    const period = hour < 5 ? '深夜好' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
    list = [
      '你好' + callZh + '！👋',
      '今天过得怎么样' + callZh + '？',
      period + callZh + '！现在 ' + timeColon + '，想聊点什么？',
      '有新想法或任务吗？随时在下面输入吧 ✨',
      '嗨！我一直在这儿陪你聊天哦 ⛄'
    ];
  } else {
    let timePool = [];
    if (hour >= 4 && hour < 6) {
      timePool = [
        'Selamat subuh' + callId + '! Pagi-pagi udah semangat nih',
        'Udah jam ' + timeId + ' subuh, mau mulai dari mana hari ini?',
        'Suasana subuh masih adem nih, enaknya diskusi santai ✨'
      ];
    } else if (hour >= 6 && hour < 11) {
      timePool = [
        'Selamat pagi' + callId + '! Gimana kabarnya pagi ini?',
        'Udah pukul ' + timeId + ' pagi nih, mau garap apa kita?',
        'Pagi yang segar' + callId + '! Siap produktif bareng hari ini?'
      ];
    } else if (hour >= 11 && hour < 15) {
      timePool = [
        'Selamat siang' + callId + '! Gimana harimu sejauh ini?',
        'Jam ' + timeId + ' siang nih, masih aman semangat fokusnya?',
        'Siang' + callId + '! Ada kerjaan atau ide yang mau diberesin?'
      ];
    } else if (hour >= 15 && hour < 18) {
      timePool = [
        'Selamat sore' + callId + '! Apa kabar sore ini?',
        'Udah pukul ' + timeId + ' sore nih, lagi santai atau lanjut kerja?',
        'Sore-sore gini enaknya ngobrol atau beresin tugas nih?'
      ];
    } else if (hour >= 18 && hour < 20) {
      timePool = [
        'Selamat petang' + callId + '! Gimana kabarmu sore ini?',
        'Udah jam ' + timeId + ' petang nih, lagi santai atau masih garap sesuatu?',
        'Menjelang malam gini enaknya bahas ide seru apa ya?'
      ];
    } else if (hour >= 20 && hour < 24) {
      timePool = [
        'Selamat malam' + callId + '! Gimana harimu tadi?',
        'Udah pukul ' + timeId + ' malam nih, mau ngobrol santai dulu?',
        'Malam' + callId + '! Lagi rehat atau masih gas tipis-tipis nih?'
      ];
    } else {
      timePool = [
        'Halo' + callId + '! Jam ' + timeId + ' masih melek aja nih 😄',
        'Belum ngantuk pukul ' + timeId + '? Sini aku temenin ngobrol!',
        'Mode ngalong aktif nih, lagi seru garap apa malam ini?'
      ];
    }

    list = [
      'Halo' + callId + '! 👋',
      'Apa kabar hari ini' + callId + '?',
      timePool[0],
      'Ada yang mau diobrolin atau dikerjain bareng? ✨',
      timePool[1],
      'Hai' + callId + '! Ketik aja di bawah kalau butuh bantuan ya ⛄',
      timePool[2]
    ];
  }

  const cleanExclude = (excludeText || '').trim().toLowerCase();
  const filtered = list.filter((msg) => msg && msg.trim().toLowerCase() !== cleanExclude);
  return filtered.length > 0 ? filtered : list;
};

const WinterSnowman = ({ userLanguage = 'id', isGreetingHero = false, heroHeadingText = '' }) => {
  const [popup, setPopup] = useState(null); // { text, key, closing }
  const [jumpKey, setJumpKey] = useState(0);
  const [pulseKey, setPulseKey] = useState(0);
  const idxRef = useRef(-1);
  const timers = useRef([]);
  const intervalRef = useRef(null);
  const rootRef = useRef(null);
  const headingRef = useRef(heroHeadingText);

  useEffect(() => {
    headingRef.current = heroHeadingText;
  }, [heroHeadingText]);

  const clearTimers = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  const pickNextGreeting = useCallback(() => {
    const pool = isGreetingHero
      ? buildSnowmanGreetingPool(userLanguage, headingRef.current)
      : (CHAT_MESSAGES_FALLBACK[userLanguage] || CHAT_MESSAGES_FALLBACK.id);
    const nextIdx = (idxRef.current + 1) % pool.length;
    idxRef.current = nextIdx;
    return pool[nextIdx];
  }, [isGreetingHero, userLanguage]);

  const close = useCallback(() => {
    clearTimers();
    setPopup((p) => (p ? { ...p, closing: true } : p));
    timers.current.push(setTimeout(() => setPopup(null), 220));
  }, [clearTimers]);

  // Di layar greetings: otomatis menyapa & ganti kata-kata setiap 5 detik sekali
  useEffect(() => {
    if (!isGreetingHero) {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      return undefined;
    }

    const showNextAuto = (isInitial = false) => {
      clearTimers();
      if (isInitial) {
        const text = pickNextGreeting();
        const nowKey = Date.now();
        setPopup({ text, key: nowKey, closing: false });
        setPulseKey(nowKey);
        return;
      }
      setPopup((prev) => (prev ? { ...prev, closing: true } : prev));
      timers.current.push(setTimeout(() => {
        const text = pickNextGreeting();
        const nowKey = Date.now();
        setPopup({ text, key: nowKey, closing: false });
        setPulseKey(nowKey);
      }, 210));
    };

    const initTimer = setTimeout(() => showNextAuto(true), 420);
    intervalRef.current = setInterval(() => showNextAuto(false), 5000);

    return () => {
      clearTimeout(initTimer);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      clearTimers();
    };
  }, [isGreetingHero, userLanguage, pickNextGreeting, clearTimers]);

  const talk = (e) => {
    e.stopPropagation();
    clearTimers();
    const text = pickNextGreeting();
    const nowKey = Date.now();
    setPopup({ text, key: nowKey, closing: false });
    setJumpKey(nowKey);

    if (isGreetingHero) {
      // Reset 5-second timer so clicked message stays a full 5s before next rotation
      if (intervalRef.current) clearInterval(intervalRef.current);
      intervalRef.current = setInterval(() => {
        clearTimers();
        setPopup((prev) => (prev ? { ...prev, closing: true } : prev));
        timers.current.push(setTimeout(() => {
          const nextText = pickNextGreeting();
          const k = Date.now();
          setPopup({ text: nextText, key: k, closing: false });
          setPulseKey(k);
        }, 210));
      }, 5000);
    } else {
      timers.current.push(setTimeout(close, 4500));
    }
  };

  useEffect(() => {
    if (isGreetingHero) return undefined;
    const onOutside = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) close(); };
    document.addEventListener('pointerdown', onOutside);
    return () => { document.removeEventListener('pointerdown', onOutside); clearTimers(); };
  }, [isGreetingHero, close, clearTimers]);

  return (
    <div className="dpn-snowman" ref={rootRef}>
      {popup && (
        <div
          key={popup.key}
          className={'dpn-snowman-pop' + (popup.closing ? ' closing' : '')}
          role="status"
          onClick={isGreetingHero ? talk : close}
        >
          {popup.text}
        </div>
      )}
      <button
        type="button"
        className="dpn-snowman-btn"
        onClick={talk}
        aria-label={userLanguage === 'id' ? 'Sapa orang-orangan salju' : 'Say hi to the snowman'}
      >
        <Snowman3D
          triggerKey={jumpKey}
          pulseKey={pulseKey}
          continuousWave={isGreetingHero}
        />
      </button>
    </div>
  );
};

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
  isGreetingHero = false,
  heroHeadingText = '',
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
    showSlashMenu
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
    if (!isExpanded) return;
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

  // Kirim begitu tombol disentuh, tanpa menunggu jari diangkat.
  const sendOnPress = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.click();
    // Telan klik susulan dari sentuhan yang sama agar tidak mengenai tombol Stop.
    const swallow = (ev) => {
      if (!ev.isTrusted) return;
      ev.preventDefault();
      ev.stopPropagation();
      window.removeEventListener('click', swallow, true);
    };
    window.addEventListener('click', swallow, true);
    const release = () => setTimeout(() => window.removeEventListener('click', swallow, true), 80);
    window.addEventListener('pointerup', release, { once: true });
    window.addEventListener('pointercancel', release, { once: true });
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
      <WinterSnowman userLanguage={userLanguage} isGreetingHero={Boolean(isGreetingHero || syncHeroRef)} heroHeadingText={heroHeadingText} />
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

      <div className="textarea-wrapper">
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
              onPointerDown={canSend ? sendOnPress : undefined}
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
