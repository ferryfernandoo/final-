import React, { useState, useRef, useEffect, useMemo, useCallback, lazy, Suspense } from 'react';
import {
  sendMessageToGrok,
  processStreamingResponse,
  startServerChatJob,
  subscribeToServerChatJob,
  fetchActiveServerChatJobs,
  fetchServerChatJobSnapshot
} from '../services/grokApi';
import localAiService, { extractResponseFromReasoning, generateInstantBoronResponse } from '../services/localAiService';
import { memoryService } from '../services/memoryService';
import { ragService } from '../services/ragService';
import { ConversationPersistenceService } from '../services/conversationPersistenceService';
import ImageGenerationService from '../services/imageGenerationService';
const FileViewer = lazy(() => import('./FileViewer'));
import BillingModal from './BillingModal';
import PremiumWelcomeModal from './PremiumWelcomeModal';
import { deepernovaTtsService } from '../services/deepernovaTtsService';
import { saveImageToGallery, downloadImageDirectly } from '../services/imageStorageService';
import { downloadText } from '../services/universalDownloadService';
import { reminderService } from '../services/reminderService';
import { API_BASE_URL } from '../apiConfig';
import { executeWebSearch, buildGuaranteedReferenceSources, fetchImagesForQuery, sanitizeSearchQuery, detectUpfrontSearchIntent } from '../services/clientSearchService';
import { initRealtimeSync, createTypewriter, getDeviceId } from '../services/realtimeSyncService';
import { registerBackHandler } from '../services/mobileNavigationService';
import { detectLanguageSync, detectLanguageAsync, saveLanguage } from '../utils/languageDetector';
import {
  formatBubbleDomainLabel,
  PERSONALITIES,
  DEFAULT_PERSONALITY,
  DEEPERNOVA_MODELS,
  isSubAgentForbiddenModel,
  sanitizeSelectedModelId,
  SUGGESTION_PROMPTS_POOL,
  RANDOM_GREETINGS,
  RANDOM_HINTS,
  getTimeBasedGreeting,
  FALLBACK_GREETINGS,
  getFileBadgeInfo,
  getCleanUserDisplayText,
  getMessageAttachedFiles,
  getSmoothTypingStep,
} from './chatbot/chatConstants';
import {
  extractAgenticSteps,
  parseStreamingText,
  sanitizeWelcomeText,
  ensurePerfectTable,
  cleanResponseText,
  sanitizeStreamingText,
  detectChartType,
  parseChartDataFromText,
  _extractChartBlock,
  isExecutionLogLine,
  removeExecutionLogLines,
  removeDownloadStatusLines,
  humanizeClientError,
  isLikelyImageUrl,
  buildContextualWaitingMessage,
} from './chatbot/chatTextUtils';
import { formatMessageContent } from './chatbot/ChatMessageFormatter';
import ChatMessageItem from './chatbot/ChatMessageItem';
import ChatSidebar from './chatbot/ChatSidebar';
import ChatEmptyHero from './chatbot/ChatEmptyHero';
import ChatComposerBar from './chatbot/ChatComposerBar';
import { ChatPrimaryModals, ChatSecondaryModals, ChatAgenticRightPanel } from './chatbot/ChatModals';
const ClaudeArtifactsPanel = lazy(() => import('./chatbot/ClaudeArtifactsPanel'));
import SmoothWaitingStatus from './chatbot/SmoothWaitingStatus';
import {
  parseSubAgentFlag,
  detectExplicitSubAgentUserIntent,
  isComparisonSearchRequest,
  buildDefaultIntroText,
  hasPartialSubAgentTag,
  stripSubAgentFlags,
  executeSynchronousSubAgent,
} from '../services/subAgentOrchestratorService';
import './ChatBot.css';

export { DEEPERNOVA_MODELS, SUGGESTION_PROMPTS_POOL };

const PENDING_JOBS_STORAGE_KEY = 'deepernova_pending_jobs';

const readPendingJobsStorage = () => {
  try {
    const raw = localStorage.getItem(PENDING_JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - 30 * 60 * 1000;
    return parsed.filter(j => j && j.jobId && j.sessionId && (Number(j.startedAt) || 0) >= cutoff);
  } catch {
    return [];
  }
};

const rememberPendingJob = (entry) => {
  if (!entry?.jobId || !entry?.sessionId) return;
  try {
    const list = readPendingJobsStorage().filter(j => j.jobId !== entry.jobId);
    list.unshift({ ...entry, startedAt: entry.startedAt || Date.now() });
    localStorage.setItem(PENDING_JOBS_STORAGE_KEY, JSON.stringify(list.slice(0, 10)));
  } catch { }
};

const forgetPendingJob = (jobId) => {
  if (!jobId) return;
  try {
    const list = readPendingJobsStorage().filter(j => j.jobId !== jobId);
    localStorage.setItem(PENDING_JOBS_STORAGE_KEY, JSON.stringify(list));
  } catch { }
};

const ChatBot = ({ onLogout, onLoginRequest, user, isAuthenticated, isGuest, onNavigate, onUpdateUser, userLanguage: propLanguage, onLanguageChange }) => {
  // Conversations management
  const [conversations, setConversations] = useState([]);
  const conversationsRef = useRef(conversations);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);
  const initialFreshConvIdRef = useRef(`conv_${Date.now()}`);
  const [currentConversationId, setCurrentConversationId] = useState(() => initialFreshConvIdRef.current);
  const currentConversationIdRef = useRef(currentConversationId);
  useEffect(() => {
    currentConversationIdRef.current = currentConversationId;
  }, [currentConversationId]);
  const [messages, setMessages] = useState([]);
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const activeJobSubscriptionsRef = useRef(new Map());
  const attachServerJobRef = useRef(null);
  const activeAgentPhaseRef = useRef('thinking');
  useEffect(() => {
    try { localStorage.removeItem('deepernova_browser_agent_mode'); } catch (_) { }
  }, []);
  const [inputValue, setInputValue] = useState('');
  const [aiMode, setAiMode] = useState('brainstorm'); // 'brainstorm' | 'agent'
  const [activeFile, setActiveFile] = useState(null); // null or { id, name, type, content }
  const [viewerFile, setViewerFile] = useState(null);
  const openActiveFileViewer = useCallback(async (file) => {
    if (!file) return;
    const rawExt = (file.name || '').includes('.')
      ? file.name.split('.').pop().toLowerCase()
      : (file.type === 'excel' ? 'xlsx' : (file.type || 'docx'));
    let fileUrl = file.url || null;
    if (!fileUrl && !file.dataUrl && !file.content && file.id) {
      fileUrl = `${API_BASE_URL}/api/cloud/files/${file.id}/raw`;
    }
    setViewerFile({
      ...file,
      ext: rawExt,
      url: fileUrl
    });
  }, []);
  const [workspaceFiles, setWorkspaceFiles] = useState([]);
  const [showSlashMenu, setShowSlashMenu] = useState(false);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const [agentLogs, setAgentLogs] = useState([]);
  const [isAgentExecuting, setIsAgentExecuting] = useState(false);
  const [workspaceSearch, setWorkspaceSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [isSendGenerating, setIsSendGenerating] = useState(false);
  const isSendGeneratingRef = useRef(false);
  const [error, setError] = useState(null);
  const [, setAnimatingMessages] = useState({});
  const [, setExpandedMessages] = useState({});
  const [lastMessage, setLastMessage] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 769);
  const [userLanguage, setUserLanguage] = useState(() => detectLanguageSync());
  const [, setUserCountry] = useState('ID');
  const [showPrivateModal, setShowPrivateModal] = useState(false);
  const [isPrivateChat, setIsPrivateChat] = useState(false);
  const isPrivateChatRef = useRef(false);
  useEffect(() => {
    isPrivateChatRef.current = isPrivateChat;
  }, [isPrivateChat]);
  const isPrivateSession = useCallback((convId) => {
    return Boolean(isPrivateChatRef.current || String(convId || '').startsWith('private_'));
  }, []);
  const [, setIsPaused] = useState(false);
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [compactView, setCompactView] = useState(false); // show only last exchange when true and at bottom
  const [loadingStatusMsg, setLoadingStatusMsg] = useState('');
  const [selectedPersonality, setSelectedPersonality] = useState(() => {
    try {
      const saved = localStorage.getItem('deepernova_selected_personality');
      if (saved && PERSONALITIES[saved]) return saved;
    } catch (_) { }
    return DEFAULT_PERSONALITY;
  });

  // Persist selected personality preference
  useEffect(() => {
    if (selectedPersonality) {
      try {
        localStorage.setItem('deepernova_selected_personality', selectedPersonality);
      } catch (_) { }
    }
  }, [selectedPersonality]);
  const [showPersonalityModal, setShowPersonalityModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showFormatDbModal, setShowFormatDbModal] = useState(false);
  const [formatDbPassword, setFormatDbPassword] = useState('');
  const [formatDbConfirmText, setFormatDbConfirmText] = useState('');
  const [formatDbLoading, setFormatDbLoading] = useState(false);
  const [formatDbError, setFormatDbError] = useState(null);
  const [showFormatDbPassword, setShowFormatDbPassword] = useState(false);
  const [formatDbCopied, setFormatDbCopied] = useState(false);
  const [userName, setUserName] = useState('');
  const [pendingUserName, setPendingUserName] = useState('');
  const [showNameSetupModal, setShowNameSetupModal] = useState(false);
  const [showApiDashboard, setShowApiDashboard] = useState(false); // API Marketplace dashboard
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [logoutLoading, setLogoutLoading] = useState(false);
  const [showFloatingMenu, setShowFloatingMenu] = useState(false);
  const [quizSelections, setQuizSelections] = useState({});
  const [quizSubmitted, setQuizSubmitted] = useState({});
  const [uploadedFiles, setUploadedFiles] = useState([]); // Track uploaded files
  const [showHtmlEditor, setShowHtmlEditor] = useState(false); // HTML editor modal
  const [htmlContent, setHtmlContent] = useState(''); // Current HTML being edited
  const [htmlFilename, setHtmlFilename] = useState('index.html'); // Filename for download
  const [showHtmlPreview, setShowHtmlPreview] = useState(false); // HTML preview modal
  const [showCodePanelPulse, setShowCodePanelPulse] = useState(false); // Highlight code panel after generation
  const [showVoiceChat, setShowVoiceChat] = useState(false); // Voice chat modal
  const [showVoiceDevModal, setShowVoiceDevModal] = useState(false); // Voice in development modal
  const [showSavedImagesGallery, setShowSavedImagesGallery] = useState(false); // Saved images gallery modal
  const [isSttListening, setIsSttListening] = useState(false); // Speech-To-Text mic listening state
  const sttRecognitionRef = useRef(null);
  const remoteTypewriterRef = useRef(null);

  // Agentic Right Side Panel & Header States
  const [showAgenticPanel, setShowAgenticPanel] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 1024;
    }
    return true;
  });
  const [agenticActiveTab, setAgenticActiveTab] = useState('langkah'); // 'langkah' | 'sumber'
  const [showStepsModal, setShowStepsModal] = useState(false);
  const [showConvMenu, setShowConvMenu] = useState(false);

  // Keyboard Shortcuts: Ctrl+Shift+O (New Chat), Ctrl+K (Search)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'O' || e.key === 'o')) {
        e.preventDefault();
        createNewConversation();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setSidebarOpen(true);
        setTimeout(() => {
          const input = document.querySelector('.sidebar-search-input');
          if (input) input.focus();
        }, 100);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Mobile virtual keyboard tracker: keeps the entire AI view fixed while lifting ONLY the input bar
  // Also tracks when the Android/mobile soft keyboard has FULLY settled before allowing input morph/expansion
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let settleTimer = null;
    let lastKbHeight = 0;

    const handleViewportChange = () => {
      if (!window.visualViewport) return;
      const vv = window.visualViewport;

      // Calculate how much the virtual keyboard overlaps the bottom of the window
      const keyboardHeight = Math.max(0, window.innerHeight - vv.height - (vv.offsetTop || 0));
      const isAndroidKb = window.screen && window.screen.height && (window.screen.height - vv.height > 180);

      if (keyboardHeight > 50 || isAndroidKb) {
        document.documentElement.style.setProperty('--keyboard-offset', `${Math.round(keyboardHeight)}px`);
        document.body.classList.add('mobile-keyboard-open');

        // Wait until keyboard height stops animating/changing for 140ms before marking it fully emerged
        if (Math.abs(keyboardHeight - lastKbHeight) > 4 || !document.body.classList.contains('mobile-keyboard-settled')) {
          lastKbHeight = keyboardHeight;
          if (settleTimer) clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            if (document.body.classList.contains('mobile-keyboard-open')) {
              document.body.classList.add('mobile-keyboard-settled');
              window.dispatchEvent(new CustomEvent('deepernova_keyboard_settled', {
                detail: { keyboardHeight: lastKbHeight }
              }));
            }
          }, 140);
        }
      } else {
        lastKbHeight = 0;
        if (settleTimer) {
          clearTimeout(settleTimer);
          settleTimer = null;
        }
        document.documentElement.style.setProperty('--keyboard-offset', '0px');
        document.body.classList.remove('mobile-keyboard-open');
        document.body.classList.remove('mobile-keyboard-settled');
      }

      // Ensure the window/body viewport itself never scrolls or gets pushed up
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
    };

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', handleViewportChange);
      window.visualViewport.addEventListener('scroll', handleViewportChange);
    }
    window.addEventListener('resize', handleViewportChange);

    return () => {
      if (settleTimer) clearTimeout(settleTimer);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleViewportChange);
        window.visualViewport.removeEventListener('scroll', handleViewportChange);
      }
      window.removeEventListener('resize', handleViewportChange);
      document.documentElement.style.removeProperty('--keyboard-offset');
      document.body.classList.remove('mobile-keyboard-open');
      document.body.classList.remove('mobile-keyboard-settled');
    };
  }, []);

  // Timeout & connection ping states for slow response (>10s) and no-internet rollback (>30s)
  const [showNoInternetBanner, setShowNoInternetBanner] = useState(false);
  const [isSlowProcessing, setIsSlowProcessing] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState(null); // 'sending' (0-2s) | 'thinking' (2-8s) | 'slow' (>8s) | null
  const loadingPhaseTimer1Ref = useRef(null);
  const loadingPhaseTimer2Ref = useRef(null);
  const slowProcessingTimerRef = useRef(null);
  const timeoutInternetCheckRef = useRef(null);
  const lastSentUserInputTextRef = useRef('');

  const startLoadingPhaseTimers = () => {
    setLoadingPhase('sending');
    if (loadingPhaseTimer1Ref.current) clearTimeout(loadingPhaseTimer1Ref.current);
    if (loadingPhaseTimer2Ref.current) clearTimeout(loadingPhaseTimer2Ref.current);

    // 2 detik pertama: 'sending' ("Mengirim...")
    // Setelah 2 detik: 'thinking' ("Merenungi...")
    loadingPhaseTimer1Ref.current = setTimeout(() => {
      setLoadingPhase('thinking');
    }, 2000);

    // Setelah 8 detik: 'slow' ("Merespon sedikit lebih lama dari biasanya...")
    loadingPhaseTimer2Ref.current = setTimeout(() => {
      setLoadingPhase('slow');
      setIsSlowProcessing(true);
    }, 8000);
  };

  const clearLoadingPhaseTimers = () => {
    if (loadingPhaseTimer1Ref.current) {
      clearTimeout(loadingPhaseTimer1Ref.current);
      loadingPhaseTimer1Ref.current = null;
    }
    if (loadingPhaseTimer2Ref.current) {
      clearTimeout(loadingPhaseTimer2Ref.current);
      loadingPhaseTimer2Ref.current = null;
    }
    if (slowProcessingTimerRef.current) {
      clearTimeout(slowProcessingTimerRef.current);
      slowProcessingTimerRef.current = null;
    }
    setIsSlowProcessing(false);
    setLoadingPhase(null);
  };

  // Online / offline auto-reconnect listeners
  useEffect(() => {
    const handleOnline = () => {
      setShowNoInternetBanner(false);
      setShowConnectionErrorModal(false);
      setConnectionErrorMessage(null);
      console.log('[ChatBot] 🟢 Jaringan terhubung kembali! Auto-reconnecting...');
    };
    const handleOffline = () => {
      setShowNoInternetBanner(true);
      console.warn('[ChatBot] ⚠️ Jaringan terputus (offline).');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);



  const stopSpeechToText = () => {
    if (sttRecognitionRef.current) {
      try {
        sttRecognitionRef.current.stop();
      } catch (e) { }
      sttRecognitionRef.current = null;
    }
    setIsSttListening(false);
  };

  const toggleSpeechToText = (nextState) => {
    if (typeof nextState === 'boolean') {
      setIsSttListening(nextState);
      return;
    }
    setIsSttListening((prev) => !prev);
  };

  // Visual Reasoning Payload Overlay state
  const [isReasoningImage, setIsReasoningImage] = useState(false);
  const [reasoningImages, setReasoningImages] = useState([]);
  const [reasoningPrompt, setReasoningPrompt] = useState('');
  const [reasoningStep, setReasoningStep] = useState(1);
  const [reasoningDecision, setReasoningDecision] = useState(null);
  const capturedRefImagesRef = useRef([]);
  const currentConversationHistoryRef = useRef([]);

  const [collapsedCodeBlocks, setCollapsedCodeBlocks] = useState({}); // Track collapsed code blocks
  const [customAlert, setCustomAlert] = useState(null); // Modern alert system
  const [showInputMenu, setShowInputMenu] = useState(false); // Show/hide input menu
  const [showModelMenu, setShowModelMenu] = useState(false); // Show/hide model selection dropdown
  const [selectedModel, setSelectedModel] = useState(() => {
    try {
      const saved = localStorage.getItem('deepernova_selected_model') || 'altern-flash-1.4';
      const clean = sanitizeSelectedModelId(saved);
      if (clean !== saved) {
        localStorage.setItem('deepernova_selected_model', clean);
      }
      return clean;
    } catch (e) {
      return 'altern-flash-1.4';
    }
  });
  const [reasoningByModel, setReasoningByModel] = useState(() => {
    try {
      const savedMapRaw = localStorage.getItem('deepernova_reasoning_by_model');
      if (savedMapRaw) {
        const parsed = JSON.parse(savedMapRaw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
      // Default OFF (false) for all models unless explicitly enabled by user
      return {};
    } catch (e) {
      return {};
    }
  });
  const isReasoningEnabled = reasoningByModel[selectedModel] === true;
  const toggleReasoning = useCallback((targetModelId) => {
    const modelId = targetModelId || selectedModel;
    setReasoningByModel(prev => {
      const currentVal = prev[modelId] === true;
      const nextMap = { ...prev, [modelId]: !currentVal };
      try {
        localStorage.setItem('deepernova_reasoning_by_model', JSON.stringify(nextMap));
        if (modelId === selectedModel) {
          localStorage.setItem('deepernova_reasoning_enabled', String(!currentVal));
        }
      } catch (e) { }
      return nextMap;
    });
  }, [selectedModel]);

  const [isAgenticMode, setIsAgenticMode] = useState(() => {
    try {
      const stored = localStorage.getItem('deepernova_agentic_mode');
      return stored === null ? true : stored !== 'false';
    } catch (e) {
      return true;
    }
  });
  const toggleAgenticMode = useCallback(() => {
    setIsAgenticMode(prev => {
      const next = !prev;
      try {
        localStorage.setItem('deepernova_agentic_mode', String(next));
      } catch (e) { }
      return next;
    });
  }, []);
  const handleSubAgentActionRef = useRef(null);
  const handleSendMessageRef = useRef(null);

  const [localModelProgress, setLocalModelProgress] = useState({ pct: 0, statusText: '', isLoading: false });
  const currentModelObj = useMemo(() => {
    return DEEPERNOVA_MODELS.find(m => m.id === selectedModel) || DEEPERNOVA_MODELS[0];
  }, [selectedModel]);
  const isReasoningCapable = currentModelObj?.supportsReasoning === true;

  const [showSourcesModal, setShowSourcesModal] = useState(false); // Show sources modal
  const [showSidebarMoreMenu, setShowSidebarMoreMenu] = useState(false); // Meta AI sidebar More menu
  const [showSidebarProfileMenu, setShowSidebarProfileMenu] = useState(false); // Meta AI sidebar Profile menu
  const [showSidebarSearchInput, setShowSidebarSearchInput] = useState(false); // Meta AI sidebar inline search toggle
  const [currentSources, setCurrentSources] = useState([]); // Current conversation sources
  const [selectedSource, setSelectedSource] = useState(null); // Selected source for detail view
  const [foundSources, setFoundSources] = useState([]); // Sources found during search
  const [showFoundSourcesPanel, setShowFoundSourcesPanel] = useState(false); // Show found sources panel
  const [, _setPendingAnswerMessage] = useState(false); // Waiting for user to generate answer
  const [pendingAnswerMessage, _setPendingAnswerMessageContent] = useState(null); // Message pending answer generation
  const [messageFeedback, setMessageFeedback] = useState({}); // Track like/dislike feedback for messages: { messageId: 'like'|'dislike'|null }
  const [playingMessageId, setPlayingMessageId] = useState(null); // Currently playing TTS message ID
  const playingMessageIdRef = useRef(null);
  const [ttsLoading, setTtsLoading] = useState(null); // Message ID currently generating TTS
  const [isAutoVoiceEnabled, setIsAutoVoiceEnabled] = useState(() => {
    try {
      return localStorage.getItem('deepernova_auto_voice') === 'true';
    } catch (_) {
      return false;
    }
  });
  const isAutoVoiceEnabledRef = useRef(isAutoVoiceEnabled);

  useEffect(() => {
    isAutoVoiceEnabledRef.current = isAutoVoiceEnabled;
    try {
      localStorage.setItem('deepernova_auto_voice', String(isAutoVoiceEnabled));
    } catch (_) { }
  }, [isAutoVoiceEnabled]);
  const [aiGreeting, setAiGreeting] = useState(null); // AI-generated greeting
  const [showBillingModal, setShowBillingModal] = useState(false);

  useEffect(() => {
    const openBill = () => setShowBillingModal(true);
    window.addEventListener('dpn-open-billing', openBill);
    return () => window.removeEventListener('dpn-open-billing', openBill);
  }, []);
  const [aiHint, setAiHint] = useState(null); // AI-generated hint for empty chat
  const [generatingGreeting, setGeneratingGreeting] = useState(false); // Loading state for AI greeting
  const [sessionMessageCount, setSessionMessageCount] = useState(0); // Track total messages in current session for memory extraction trigger (every 3)
  const [extractedMemory, setExtractedMemory] = useState(null); // Store extracted memory from conversation
  const [expandedMemoryId, setExpandedMemoryId] = useState(null); // Track which message has expanded memory modal
  const [showGlobalMemorySettings, setShowGlobalMemorySettings] = useState(false); // Show global memory settings modal
  const [showConnectionErrorModal, setShowConnectionErrorModal] = useState(false); // Show connection error modal
  const [connectionErrorMessage, setConnectionErrorMessage] = useState(''); // Connection error message
  const [searchQuery, setSearchQuery] = useState('');

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const query = searchQuery.toLowerCase();
    const results = [];

    conversations.forEach((conv) => {
      if (conv.isPrivate) return;
      if (!conv.messages) return;

      conv.messages.forEach((msg) => {
        if (msg.text && msg.text.toLowerCase().includes(query)) {
          results.push({
            conversationId: conv.id,
            conversationTitle: conv.title,
            messageId: msg.id,
            sender: msg.sender,
            text: msg.text,
            timestamp: conv.updatedAt || conv.createdAt
          });
        }
      });
    });

    return results;
  }, [searchQuery, conversations]);
  const textareaElementRef = useRef(null);
  const typingTimerRef = useRef(null);
  const resizeFrameRef = useRef(null);
  const greetingGenerationRef = useRef(false);
  const lastGreetingRef = useRef('');
  const finishedStreamingIdsRef = useRef(new Set());
  const lazyScrollAnimRef = useRef(null);
  const targetScrollTopRef = useRef(null);

  // True when any message is currently streaming or when sending/generating
  const isGenerating = useMemo(() => {
    if (isSendGenerating) return true;
    try {
      const streaming = messages.some((m) => m.isStreaming || m.subAgentData?.status === 'running');
      return !!generatingGreeting || streaming;
    } catch (e) {
      return !!generatingGreeting;
    }
  }, [messages, generatingGreeting, isSendGenerating]);

  // ===== AGGRESSIVE SAFETY: Auto-reconcile generating state =====
  useEffect(() => {
    const hasActiveFlags = messages.some(
      (m) => m.sender === 'bot' && (m.isStreaming || m.isThinking || m.isSearching || m.isRecallingMemory || m.isImageGenerating || m.isReasoning || m.subAgentData?.status === 'running')
    );

    // If NO bot message is actively running in any state:
    if (!hasActiveFlags) {
      if (isSendGenerating || isSendGeneratingRef.current) {
        setIsSendGenerating(false);
        isSendGeneratingRef.current = false;
      }
      if (loading) {
        setLoading(false);
        setLoadingPhase(null);
      }
      if (isProcessingRef.current) {
        isProcessingRef.current = false;
      }
      return;
    }

    // Safety fallback: if active flags remain stuck beyond 90s (when not running sub-agent), force-clear them
    const safetyTimer = setTimeout(() => {
      setMessages((prev) => {
        const stillStuck = prev.some(
          (m) => m.sender === 'bot' && m.subAgentData?.status !== 'running' && (m.isStreaming || m.isThinking || m.isSearching || m.isRecallingMemory || m.isImageGenerating || m.isReasoning)
        );
        if (stillStuck) {
          console.warn('[ChatBot] Safety: force-clearing stuck message flags after timeout');
          return prev.map((msg) =>
            msg.sender === 'bot' && msg.subAgentData?.status !== 'running' && (msg.isStreaming || msg.isThinking || msg.isSearching || msg.isRecallingMemory || msg.isImageGenerating || msg.isReasoning)
              ? { ...msg, isStreaming: false, isThinking: false, isSearching: false, isRecallingMemory: false, isImageGenerating: false, isReasoning: false }
              : msg
          );
        }
        return prev;
      });
    }, 90000);

    return () => clearTimeout(safetyTimer);
  }, [messages, loading, isSendGenerating]);

  // ===== CONVERSATION PERSISTENCE (AUTO-SAVE ON CHANGE) =====
  useEffect(() => {
    if (!messages || messages.length === 0) return;
    if (isPrivateChat || String(currentConversationId || '').startsWith('private_')) return;

    const isStreamingActive = messages.some(m => m.isStreaming || m.isThinking || m.isSearching || m.isImageGenerating || (m.sender === 'bot' && (!m.text || m.text.trim() === '')));
    if (isStreamingActive) return;

    const timer = setTimeout(() => {
      try {
        const convId = currentConversationId || `conv_${Date.now()}`;
        if (!currentConversationId) {
          lastLoadedConversationIdRef.current = convId;
          setCurrentConversationId(convId);
        }

        const firstUserMsg = messages.find(m => m.sender === 'user' || m.role === 'user');
        const autoTitle = firstUserMsg ? (firstUserMsg.text || firstUserMsg.content || '').slice(0, 32) : 'Obrolan AI';

        const updatedActiveConv = {
          id: convId,
          title: autoTitle,
          messages: messages,
          updatedAt: new Date().toISOString()
        };

        setConversations(prevConvs => {
          const existingOthers = Array.isArray(prevConvs) ? prevConvs.filter(c => c.id !== convId) : [];
          const updatedList = [updatedActiveConv, ...existingOthers];

          ConversationPersistenceService.saveConversations(updatedList, isAuthenticated, isGuest)
            .catch(saveErr => console.warn('[ChatBot] Auto-save error:', saveErr));

          return updatedList;
        });
      } catch (saveErr) {
        console.warn('[ChatBot] Auto-save outer error:', saveErr);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [messages, currentConversationId, isAuthenticated, isGuest]);

  const scheduleTextareaResize = (textarea) => {
    if (!textarea) return;
    if (resizeFrameRef.current) {
      cancelAnimationFrame(resizeFrameRef.current);
    }
    resizeFrameRef.current = requestAnimationFrame(() => {
      resizeFrameRef.current = null;
      if (!textarea) return;
      const val = textarea.value || '';
      if (!val.trim()) {
        if (textarea.dataset.prevH !== '44px') {
          textarea.style.height = '44px';
          textarea.dataset.prevH = '44px';
        }
        return;
      }
      textarea.style.height = '44px';
      const nextHeight = `${Math.min(Math.max(textarea.scrollHeight, 44), 160)}px`;
      if (textarea.dataset.prevH !== nextHeight) {
        textarea.style.height = nextHeight;
        textarea.dataset.prevH = nextHeight;
      }
    });
  };



  const generateAIWelcomeText = async () => {
    if (messages.length > 0 || greetingGenerationRef.current) return;

    greetingGenerationRef.current = true;
    setGeneratingGreeting(true);

    try {
      const greeting = getTimeBasedGreeting(userName || user?.name || '', {
        language: userLanguage,
        lastGreeting: lastGreetingRef.current,
        isPrivate: isPrivateSession(currentConversationId)
      });
      lastGreetingRef.current = greeting;
      const randomHint = RANDOM_HINTS[Math.floor(Math.random() * RANDOM_HINTS.length)];
      setAiGreeting(greeting);
      setAiHint(randomHint);
    } catch (error) {
      console.error('[ChatBot] Welcome text error:', error);
      const fallback = getTimeBasedGreeting(userName || user?.name || '', {
        language: userLanguage,
        lastGreeting: lastGreetingRef.current,
        isPrivate: isPrivateSession(currentConversationId)
      });
      lastGreetingRef.current = fallback;
      setAiGreeting(fallback);
      setAiHint(FALLBACK_GREETINGS.hint);
    } finally {
      setGeneratingGreeting(false);
      greetingGenerationRef.current = false;
    }
  };

  useEffect(() => {
    return () => {
      if (resizeFrameRef.current) {
        cancelAnimationFrame(resizeFrameRef.current);
      }
      if (lazyScrollAnimRef.current) {
        cancelAnimationFrame(lazyScrollAnimRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const storedName = localStorage.getItem('deepernova_user_name');
    const accountName = user?.name && user.name.trim() && !user.guest && user.name.toLowerCase() !== 'guest' ? user.name.trim() : null;

    if (accountName) {
      setUserName(accountName);
      setPendingUserName(accountName);
      localStorage.setItem('deepernova_user_name', accountName);
      setShowNameSetupModal(false);
      return;
    }

    if (storedName && storedName.trim()) {
      setUserName(storedName.trim());
      setPendingUserName(storedName.trim());
      setShowNameSetupModal(false);
      return;
    }

    if (!isAuthenticated || isGuest || user?.guest) {
      setUserName('Teman');
      setPendingUserName('Teman');
      setShowNameSetupModal(false);
      return;
    }

    setShowNameSetupModal(true);
  }, [user, isAuthenticated, isGuest]);

  const saveUserName = async (name) => {
    const safeName = (name || '').trim() || 'Teman';
    setUserName(safeName);
    setPendingUserName(safeName);
    localStorage.setItem('deepernova_user_name', safeName);

    if (isAuthenticated && user?.id) {
      const apiUrl = API_BASE_URL;
      try {
        const response = await fetch(`${apiUrl}/auth/me`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ name: safeName }),
        });

        if (response.ok) {
          const data = await response.json();
          if (data.user) {
            onUpdateUser?.({ name: data.user.name });
          }
        } else {
          const errorData = await response.json().catch(() => null);
          console.warn('[ChatBot] Failed saving name to server:', errorData);
        }
      } catch (error) {
        console.warn('[ChatBot] Error saving name to server:', error);
      }
    } else {
      onUpdateUser?.({ name: safeName });
    }

    setShowNameSetupModal(false);
  };

  const skipNameSetup = () => {
    saveUserName('Teman');
  };

  // Generate greeting when chat is empty or room/private mode/user changes
  useEffect(() => {
    if (messages.length === 0) {
      greetingGenerationRef.current = false;
      generateAIWelcomeText();
    }
  }, [currentConversationId, isPrivateChat, userName, user?.name, userLanguage, messages.length]);

  const getSourceLogo = (source) => {
    const iconValue = source?.sourceIcon || source?.icon || '';
    if (iconValue && /^(https?:\/\/|\/).+\.(png|jpe?g|svg|webp)$/i.test(iconValue)) {
      return {
        type: 'image',
        value: iconValue,
        label: source.source || source.title || 'source'
      };
    }

    if (iconValue) {
      return {
        type: 'text',
        value: iconValue
      };
    }

    const sourceName = source?.source || source?.title || 'Sumber';
    const initials = sourceName
      .split(/\s+/)
      .map((word) => word[0]?.toUpperCase())
      .filter(Boolean)
      .slice(0, 2)
      .join('');

    return {
      type: 'text',
      value: initials || '🔎'
    };
  };

  const [expandedUserMessageId, setExpandedUserMessageId] = useState(null); // Track which user message is expanded

  // Text queue management for pasted text
  const [textQueue, setTextQueue] = useState([]); // Queue of pasted text items: [{id, content, label: "salinan teks"}]
  const [selectedTextItem, setSelectedTextItem] = useState(null); // Currently selected text item for popup preview
  const [showTextPopup, setShowTextPopup] = useState(false); // Show/hide text popup for editing
  const [editingTextContent, setEditingTextContent] = useState(''); // Editable content in popup
  const [showDonationModal, setShowDonationModal] = useState(false); // Donation modal visibility
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false); // Delete confirmation modal
  const [deleteConfirmConvId, setDeleteConfirmConvId] = useState(null); // Which conversation to delete
  const [uploadedImages, setUploadedImages] = useState([]); // Queue of uploaded images for vision analysis
  const [activeImageFollowUps, setActiveImageFollowUps] = useState([]); // Active image context kept for follow-up prompts, hidden from queue UI
  const [imageUploadInput, setImageUploadInput] = useState(null); // Ref for hidden image input
  const [attachmentQueueMinimized, setAttachmentQueueMinimized] = useState(false); // Minimize/maximize attachment queue container

  // Camera state & refs
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [cameraStream, setCameraStream] = useState(null);
  const [cameraFacingMode, setCameraFacingMode] = useState('environment');
  const [capturedPhoto, setCapturedPhoto] = useState(null);
  const [cameraError, setCameraError] = useState(null);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraTorch, setCameraTorch] = useState(false);
  const [isCameraFlashing, setIsCameraFlashing] = useState(false);
  const [isCameraEnhancingHD, setIsCameraEnhancingHD] = useState(false);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  const stopCameraStream = () => {
    if (cameraStream) {
      try {
        cameraStream.getTracks().forEach((track) => track.stop());
      } catch (e) { }
      setCameraStream(null);
    }
    setCameraTorch(false);
  };

  const startCameraStream = async (facing = 'environment') => {
    setCameraLoading(true);
    setCameraError(null);
    stopCameraStream();

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(userLanguage === 'zh' ? '当前浏览器/设备不支持直接访问相机。' : userLanguage === 'id' ? 'Browser/perangkat tidak mendukung akses kamera langsung.' : 'Camera API not supported on this device.');
      }

      const constraints = {
        video: {
          facingMode: facing === 'user' ? 'user' : { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      setCameraFacingMode(facing);
      setCameraStream(stream);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => { });
      }
      setCameraLoading(false);
    } catch (err) {
      console.warn('[Camera] Failed to start stream with ideal constraints, trying fallback:', err);
      try {
        const simpleStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        setCameraStream(simpleStream);
        if (videoRef.current) {
          videoRef.current.srcObject = simpleStream;
          videoRef.current.play().catch(() => { });
        }
        setCameraLoading(false);
      } catch (fallbackErr) {
        setCameraLoading(false);
        setCameraError(userLanguage === 'zh' ? '无法访问相机，请在浏览器设置中允许相机权限。' : userLanguage === 'id' ? 'Gagal mengakses kamera. Mohon izinkan akses kamera di pengaturan.' : 'Failed to access camera. Please allow camera permissions.');
      }
    }
  };

  const handleOpenCamera = () => {
    setShowCameraModal(true);
    setCapturedPhoto(null);
    setCameraError(null);
    setIsCameraEnhancingHD(false);
    setTimeout(() => {
      startCameraStream(cameraFacingMode || 'environment');
    }, 150);
  };

  const handleCloseCamera = () => {
    stopCameraStream();
    setShowCameraModal(false);
    setCapturedPhoto(null);
    setCameraError(null);
    setIsCameraEnhancingHD(false);
  };

  const handleFlipCamera = () => {
    const nextMode = cameraFacingMode === 'environment' ? 'user' : 'environment';
    startCameraStream(nextMode);
  };

  const handleToggleTorch = async () => {
    if (cameraStream) {
      const track = cameraStream.getVideoTracks()[0];
      if (track) {
        try {
          const next = !cameraTorch;
          await track.applyConstraints({ advanced: [{ torch: next }] });
          setCameraTorch(next);
        } catch (e) {
          setCameraTorch(!cameraTorch);
        }
      }
    }
  };

  const playShutterSound = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(800, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(150, ctx.currentTime + 0.08);
        gain.gain.setValueAtTime(0.35, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.08);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.09);
      }
    } catch (e) { }
  };

  const handleCapturePhoto = () => {
    if (!videoRef.current) return;
    playShutterSound();
    setIsCameraFlashing(true);
    setTimeout(() => setIsCameraFlashing(false), 160);

    const video = videoRef.current;
    const canvas = canvasRef.current || document.createElement('canvas');
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    if (cameraFacingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
    setCapturedPhoto(dataUrl);
    stopCameraStream();
  };

  const handleRetakePhoto = () => {
    setCapturedPhoto(null);
    setIsCameraEnhancingHD(false);
    startCameraStream(cameraFacingMode);
  };

  const handleEnhanceCapturedPhotoHD = async () => {
    if (!capturedPhoto || isCameraEnhancingHD) return;
    setIsCameraEnhancingHD(true);
    showAlert(userLanguage === 'zh' ? '✨ 正在通过 Deepernova AI 增强至超清 HD...' : userLanguage === 'id' ? '✨ Sedang meningkatkan foto ke Ultra HD via Deepernova AI...' : '✨ Enhancing photo to Ultra HD via Deepernova AI...', 'info', 5000);

    try {
      const hdResult = await ImageGenerationService.generateImage(
        'Enhance this captured photo into ultra HD quality with authentic Apple iPhone Pro natural color science (Smart HDR / Deep Fusion aesthetic). Enhance crystal clear sharpness, natural warm skin tones, lifelike textures, and rich dynamic range with balanced cinematic micro-contrast. Do NOT change, modify, add, or remove any objects, people, faces, scene elements, or composition. Only upgrade sharpness and apply pristine iPhone camera color grading and clarity.',
        '1024x1024',
        null,
        'qwen-image-edit-max',
        capturedPhoto,
        null
      );

      if (hdResult?.image?.url) {
        setCapturedPhoto(hdResult.image.url);
        showAlert(userLanguage === 'zh' ? '✅ 照片已成功增强为超清 HD！' : userLanguage === 'id' ? '✅ Foto berhasil diubah menjadi Ultra HD!' : '✅ Photo successfully enhanced to Ultra HD!', 'success', 3000);
      } else {
        throw new Error('No HD image returned');
      }
    } catch (err) {
      console.warn('[Camera] HD enhancement error:', err);
      showAlert(userLanguage === 'zh' ? '⚠️ 增强 HD 画质失败，请重试。' : userLanguage === 'id' ? '⚠️ Gagal meningkatkan kualitas HD. Silakan coba lagi.' : '⚠️ Failed to enhance HD. Try again.', 'error', 3000);
    } finally {
      setIsCameraEnhancingHD(false);
    }
  };

  const handleUsePhoto = () => {
    if (!capturedPhoto) return;
    const newImageObj = {
      id: 'img_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      dataUrl: capturedPhoto,
      fileName: `Foto_${new Date().toLocaleTimeString('id-ID').replace(/:/g, '-')}.jpg`,
      size: Math.round(capturedPhoto.length * 0.75),
      status: 'analyzed'
    };
    setUploadedImages((prev) => [...prev, newImageObj]);
    handleCloseCamera();
  };

  const apiBaseUrl = API_BASE_URL;
  const retryIntervalRef = useRef(null);
  const messagesEndRef = useRef(null);
  const streamingIntervalRef = useRef(null);
  const streamingStartTimeRef = useRef(null);
  const smoothStreamTimerRef = useRef(null);
  const statusUpdateIntervalRef = useRef(null);
  const isPausedRef = useRef(false);
  const currentMessageIdRef = useRef(null);
  const currentStreamingTextRef = useRef('');
  const currentTextRef = useRef('');
  const charIndexRef = useRef(0);
  const holdScrollRef = useRef(false);
  const programmaticScrollRef = useRef(false);
  const lastScrollTickRef = useRef(0);
  const isLockedToUserAskRef = useRef(false);
  const lockedUserMessageIdRef = useRef(null);
  const lastProcessedUserMsgIdRef = useRef(null);
  const switchingConvRef = useRef(false);
  const prevMessagesLengthRef = useRef(0);
  const prevLastMessageTextRef = useRef('');

  const stopGlide = () => {
    if (lazyScrollAnimRef.current) {
      cancelAnimationFrame(lazyScrollAnimRef.current);
      lazyScrollAnimRef.current = null;
    }
    targetScrollTopRef.current = null;
    programmaticScrollRef.current = false;
  };
  const abortControllerRef = useRef(null);
  const abortControllersMapRef = useRef(new Map()); // Per-conversation abort controllers
  const isUserStoppedRef = useRef(false); // Tracks explicit user stop action to prevent retry loops
  const partialMessageIdRef = useRef(null);
  const autoRetryTimeoutRef = useRef(null);
  const autoRetryCountRef = useRef(0);
  const backgroundAgentCountRef = useRef(0); // number of running background agent tasks
  const triggeredAgentTasksRef = useRef(new Set()); // Prevent duplicate background agent execution
  const triggeredImageRequestsRef = useRef(new Set()); // Prevent duplicate background image generation
  const triggeredSearchRequestsRef = useRef(new Set()); // Prevent duplicate web search requests
  const searchContextHistoryRef = useRef({}); // Tracks accumulated search contexts for multi-step search per messageId
  const isSearchAbortedRef = useRef(false); // Track if current stream was aborted for search
  const isRecallAbortedRef = useRef(false); // Track if current stream was aborted for recall memory
  const triggeredRecallRequestsRef = useRef(new Set()); // Prevent duplicate recall memory requests
  const recallContextHistoryRef = useRef({}); // Tracks accumulated recall contexts for multi-step recall per messageId
  const processedMemoryActionsRef = useRef(new Set()); // Tracks executed autonomous memory actions (save, update, delete)
  const [expandedCotMap, setExpandedCotMap] = useState({}); // Toggles expand/collapse for CoT blocks
  const [activeSearchSources, setActiveSearchSources] = useState(null); // Full search results for popup modal
  const prevHasCodeRef = useRef(false);
  const manuallyNamedConversationsRef = useRef(new Set()); // Track which conversations have manual titles
  const aiTitledConversationsRef = useRef(new Set()); // Track which conversations already had AI title generated (ONCE max)
  const lastPasteTimeRef = useRef(0); // Timestamp of last paste event to prevent auto-sending on paste
  const MAX_AUTO_RETRY = 1;  // REDUCED: Max 1 retry to prevent token waste (1 initial + 1 retry = 2 max calls)

  // ===== Token Limit System Configuration =====
  // Token limit: 2.000.000 tokens (2 juta). Image generation/edit: 30.000 tokens. Reset time: 4 hours.
  const MAX_TOKEN_LIMIT = 2000000;
  const IMAGE_TOKEN_COST = 30000;
  const TOKEN_RESET_HOURS = 4;

  const clearTokenUsageMultiStorage = () => {
    try { localStorage.removeItem('deepernova_token_usage_system'); } catch (e) { }
    try { sessionStorage.removeItem('deepernova_token_usage_system'); } catch (e) { }
    try { document.cookie = 'deepernova_token_usage=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'; } catch (e) { }
  };

  // Helper for multi-storage redundancy (localStorage + sessionStorage + Cookie) in Local AI Mode
  const saveTokenUsageMultiStorage = (usage) => {
    if (!usage || (usage.usedTokens === 0 && !usage.resetTime)) {
      clearTokenUsageMultiStorage();
      return;
    }
    const jsonStr = JSON.stringify(usage);
    try {
      localStorage.setItem('deepernova_token_usage_system', jsonStr);
    } catch (e) { }
    try {
      sessionStorage.setItem('deepernova_token_usage_system', jsonStr);
    } catch (e) { }
    try {
      const expiresDays = usage.resetTime ? Math.max(0.1, (usage.resetTime - Date.now()) / (24 * 60 * 60 * 1000)) : 1;
      const expiresDate = new Date(Date.now() + expiresDays * 24 * 60 * 60 * 1000).toUTCString();
      document.cookie = `deepernova_token_usage=${encodeURIComponent(jsonStr)}; expires=${expiresDate}; path=/; SameSite=Lax`;
    } catch (e) { }
  };

  const loadTokenUsageMultiStorage = () => {
    const sources = [];

    // 1. LocalStorage
    try {
      const ls = localStorage.getItem('deepernova_token_usage_system');
      if (ls) sources.push(JSON.parse(ls));
    } catch (e) { }

    // 2. SessionStorage
    try {
      const ss = sessionStorage.getItem('deepernova_token_usage_system');
      if (ss) sources.push(JSON.parse(ss));
    } catch (e) { }

    // 3. Document Cookie
    try {
      const cookieMatch = document.cookie.match(/deepernova_token_usage=([^;]+)/);
      if (cookieMatch) {
        sources.push(JSON.parse(decodeURIComponent(cookieMatch[1])));
      }
    } catch (e) { }

    let highestUsed = 0;
    let activeReset = null;
    let hasValidActiveLock = false;

    for (const src of sources) {
      if (src && typeof src === 'object') {
        if (src.resetTime) {
          if (Date.now() < src.resetTime) {
            // Still within the 4-hour window
            if (!activeReset || src.resetTime > activeReset) {
              activeReset = src.resetTime;
            }
            hasValidActiveLock = true;
          } else {
            // 4 hours have passed! Stale lock expired, reset immediately
            clearTokenUsageMultiStorage();
            return { usedTokens: 0, resetTime: null };
          }
        }
        if (typeof src.usedTokens === 'number' && src.usedTokens > highestUsed) {
          highestUsed = src.usedTokens;
        }
      }
    }

    // If 4 hours expired or if token was maxed out without an active resetTime, auto-reset to 0
    if (highestUsed >= MAX_TOKEN_LIMIT && !hasValidActiveLock) {
      clearTokenUsageMultiStorage();
      return { usedTokens: 0, resetTime: null };
    }

    if (activeReset && Date.now() >= activeReset) {
      clearTokenUsageMultiStorage();
      return { usedTokens: 0, resetTime: null };
    }

    return {
      usedTokens: hasValidActiveLock ? highestUsed : (highestUsed >= MAX_TOKEN_LIMIT ? 0 : highestUsed),
      resetTime: hasValidActiveLock ? activeReset : null
    };
  };

  const [tokenUsage, setTokenUsage] = useState(() => {
    return loadTokenUsageMultiStorage();
  });

  const [countdownText, setCountdownText] = useState('');
  const [countdownFullText, setCountdownFullText] = useState('');

  // State to control visibility of top-right token display (hidden by default)
  const [showTokenUsage, setShowTokenUsage] = useState(() => {
    try {
      const saved = localStorage.getItem('deepernova_show_token_usage');
      return saved === 'true'; // Default: false (hidden)
    } catch (e) {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('deepernova_show_token_usage', String(showTokenUsage));
    } catch (e) { }
  }, [showTokenUsage]);

  // Persist token usage to multi-storage and broadcast across browser tabs in real-time
  useEffect(() => {
    saveTokenUsageMultiStorage(tokenUsage);

    let channel = null;
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel('deepernova_token_channel');
        channel.postMessage({ type: 'TOKEN_UPDATE', payload: tokenUsage });
        channel.onmessage = (event) => {
          if (event.data?.type === 'TOKEN_UPDATE' && event.data.payload) {
            const remote = event.data.payload;
            setTokenUsage((prev) => {
              if (!remote.resetTime && remote.usedTokens === 0) {
                return { usedTokens: 0, resetTime: null };
              }
              const maxUsed = Math.max(prev.usedTokens, remote.usedTokens || 0);
              const maxReset = (remote.resetTime && Date.now() < remote.resetTime) ? remote.resetTime : prev.resetTime;
              if (maxUsed !== prev.usedTokens || maxReset !== prev.resetTime) {
                return { usedTokens: maxUsed, resetTime: maxReset };
              }
              return prev;
            });
          }
        };
      }
    } catch (e) { }

    const handleStorageEvent = (e) => {
      if (e.key === 'deepernova_token_usage_system') {
        const loaded = loadTokenUsageMultiStorage();
        setTokenUsage(loaded);
      }
    };
    window.addEventListener('storage', handleStorageEvent);

    return () => {
      window.removeEventListener('storage', handleStorageEvent);
      if (channel) channel.close();
    };
  }, [tokenUsage]);

  // Timer for 4-hour reset countdown and auto-reset check
  useEffect(() => {
    const updateCountdown = () => {
      if (tokenUsage.resetTime) {
        const diffMs = tokenUsage.resetTime - Date.now();
        if (diffMs <= 0) {
          clearTokenUsageMultiStorage();
          setTokenUsage({ usedTokens: 0, resetTime: null });
          setCountdownText('');
          setCountdownFullText('');
          showAlert(
            userLanguage === 'id'
              ? '🔄 Limit token telah di-reset! Anda dapat kembali mengobrol.'
              : '🔄 Token limit has reset! You can resume chat.',
            'success',
            4000
          );
        } else {
          const totalSec = Math.floor(diffMs / 1000);
          const hours = Math.floor(totalSec / 3600);
          const mins = Math.floor((totalSec % 3600) / 60);
          const secs = totalSec % 60;
          const pad = (n) => String(n).padStart(2, '0');

          setCountdownFullText(`${pad(hours)}:${pad(mins)}:${pad(secs)}`);

          if (hours > 0) {
            setCountdownText(`${hours}j ${mins}m`);
          } else {
            setCountdownText(`${mins}m ${secs}s`);
          }
        }
      } else {
        setCountdownText('');
        setCountdownFullText('');
      }
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [tokenUsage.resetTime, userLanguage]);

  // Sync token usage with backend IP tracking endpoint (if available)
  useEffect(() => {
    const syncIpTokenUsage = async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/token-usage/check`, { credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data.usedTokens === 'number') {
            setTokenUsage((prev) => {
              if (data.resetTime && Date.now() >= data.resetTime) {
                clearTokenUsageMultiStorage();
                return { usedTokens: 0, resetTime: null };
              }
              const serverUsed = data.usedTokens;
              const serverReset = data.resetTime || null;
              const maxUsed = Math.max(prev.usedTokens, serverUsed);
              const activeReset = prev.resetTime || serverReset;
              return {
                usedTokens: maxUsed,
                resetTime: activeReset
              };
            });
          }
        }
      } catch (e) {
        // Silently skip if endpoint doesn't exist
      }
    };

    syncIpTokenUsage();
    const syncInterval = setInterval(syncIpTokenUsage, 60000);
    return () => clearInterval(syncInterval);
  }, []);

  // Function to consume tokens
  const consumeTokens = (amount) => {
    setTokenUsage((prev) => {
      let currentUsed = prev.usedTokens;
      let currentReset = prev.resetTime;

      // Auto-reset if expired
      if (currentReset && Date.now() >= currentReset) {
        clearTokenUsageMultiStorage();
        currentUsed = 0;
        currentReset = null;
      }

      const newUsed = currentUsed + amount;
      let newReset = currentReset;

      if (newUsed >= MAX_TOKEN_LIMIT && !currentReset) {
        newReset = Date.now() + TOKEN_RESET_HOURS * 60 * 60 * 1000;
        showAlert(
          userLanguage === 'id'
            ? `⚠️ Batas token ${MAX_TOKEN_LIMIT.toLocaleString('id-ID')} tercapai! Penggunaan token akan di-reset otomatis dalam 4 jam.`
            : `⚠️ Token limit ${MAX_TOKEN_LIMIT.toLocaleString('en-US')} reached! Usage will reset automatically in 4 hours.`,
          'warning',
          6000
        );
      }

      return {
        usedTokens: newUsed,
        resetTime: newReset
      };
    });

    // Notify server to consume tokens for this IP (if backend supports it)
    try {
      fetch(`${API_BASE_URL}/api/token-usage/consume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ amount })
      }).catch(() => { });
    } catch (e) { }
  };

  // Function to check if token usage limit is active (airtight multi-storage & anti-tamper fallback for local mode)
  const isTokenUsageLimited = () => {
    if (tokenUsage.resetTime) {
      if (Date.now() >= tokenUsage.resetTime) {
        clearTokenUsageMultiStorage();
        if (tokenUsage.usedTokens !== 0 || tokenUsage.resetTime !== null) {
          setTokenUsage({ usedTokens: 0, resetTime: null });
        }
        return false;
      }
      return true;
    }
    if (tokenUsage.usedTokens >= MAX_TOKEN_LIMIT) {
      const newReset = Date.now() + TOKEN_RESET_HOURS * 60 * 60 * 1000;
      setTokenUsage({ usedTokens: tokenUsage.usedTokens, resetTime: newReset });
      return true;
    }
    return false;
  };
  // Refs for message editing
  const lastSentPromptRef = useRef('');
  const lastSentUserMessageIdRef = useRef(null);
  const isProcessingRef = useRef(false); // MUTEX: Prevent concurrent image OR text responses - 1 prompt = 1 response only

  // Image modal for enlarged view and download
  const [enlargedImage, setEnlargedImage] = useState(null); // { url, alt } for lightbox
  const [showImageModal, setShowImageModal] = useState(false); // Show/hide image modal
  const [hdUpscalingMap, setHdUpscalingMap] = useState({}); // Track which images are being HD upscaled { imageUrl: true/false }

  const handleUpscaleHD = async (originalImageUrl, messageId) => {
    if (!originalImageUrl || hdUpscalingMap[originalImageUrl]) return;

    setHdUpscalingMap(prev => ({ ...prev, [originalImageUrl]: true }));
    showAlert(userLanguage === 'zh' ? '🔄 正在提升图像质量至超清 HD...' : userLanguage === 'id' ? '🔄 Sedang meningkatkan kualitas gambar ke HD...' : '🔄 Upscaling image to HD...', 'info', 5000);

    try {
      const hdResult = await ImageGenerationService.generateImage(
        'Enhance this image into ultra HD resolution with authentic Apple iPhone Pro natural color science (Smart HDR look). Elevate sharpness, micro-contrast, realistic textures, and vibrant true-to-life color depth. Keep all subjects, people, composition, and objects 100% identical, only elevate the image quality to crisp, high-definition iPhone Pro photo aesthetics.',
        '1024x1024',
        null,
        'qwen-image-edit-max',
        originalImageUrl,
        null
      );

      if (hdResult?.image?.url) {
        const hdUrl = hdResult.image.url;
        console.log('[HD Upscale] ✅ HD image generated:', hdUrl?.substring(0, 80));

        // Update the message in state with the new HD image URL
        setMessages(prev => prev.map(msg => {
          if (msg.id === messageId) {
            // Update main imageUrl
            const updated = { ...msg };
            if (updated.imageUrl === originalImageUrl) {
              updated.imageUrl = hdUrl;
            }
            // Update imageUrls array
            if (updated.imageUrls) {
              updated.imageUrls = updated.imageUrls.map(u => u === originalImageUrl ? hdUrl : u);
            }
            // Update text markdown
            if (updated.text && updated.text.includes(originalImageUrl)) {
              updated.text = updated.text.replace(originalImageUrl, hdUrl);
            }
            return updated;
          }
          return msg;
        }));

        showAlert(userLanguage === 'zh' ? '✅ 图像已成功升级至超清 HD！' : userLanguage === 'id' ? '✅ Gambar berhasil ditingkatkan ke HD!' : '✅ Image upscaled to HD!', 'success', 3000);
      } else {
        throw new Error('No HD image URL returned');
      }
    } catch (err) {
      console.error('[HD Upscale] ❌ Error:', err);
      showAlert(
        userLanguage === 'zh' ? '⚠️ 图像增强失败，请稍后重试。' : userLanguage === 'id' ? '⚠️ Gagal meningkatkan kualitas gambar. Coba lagi nanti.' : '⚠️ Failed to upscale image. Try again later.',
        'error',
        4000
      );
    } finally {
      setHdUpscalingMap(prev => ({ ...prev, [originalImageUrl]: false }));
    }
  };
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editingMessageText, setEditingMessageText] = useState('');
  const editLongPressTimeoutRef = useRef(null);

  const openLogoutConfirm = () => setShowLogoutConfirm(true);
  const closeLogoutConfirm = () => setShowLogoutConfirm(false);

  // Modern alert system
  const showAlert = (message, type = 'info', duration = 4000) => {
    setCustomAlert({ message, type });
    if (duration > 0) {
      setTimeout(() => setCustomAlert(null), duration);
    }
  };

  const finishStreaming = (messageId, finalText = null, realUsage = null) => {
    setLoadingPhase(null);
    clearLoadingPhaseTimers();
    setIsSendGenerating(false);
    isSendGeneratingRef.current = false;
    isProcessingRef.current = false;
    setLoading(false);
    setConvLoading(false);

    // Keep viewport completely still when AI finishes answering — never jump to bottom or yank reading position!
    isLockedToUserAskRef.current = false;
    lockedUserMessageIdRef.current = null;
    stopGlide();
    setMessages((prev) => {
      const updated = prev.map((msg) => {
        if (msg.id === messageId) {
          let textToUse = finalText !== null ? finalText : msg.text;

          // GUARANTEE: NEVER FORGET TO RESPOND AFTER REASONING
          if ((!textToUse || !textToUse.trim()) && (msg.reasoningText || msg.thought)) {
            const rSource = (msg.reasoningText || msg.thought).trim();
            if (rSource) {
              console.warn('[ChatBot] finishStreaming: empty response with reasoning detected. Synthesizing verified answer...');
              textToUse = extractResponseFromReasoning(rSource);
            }
          }

          // Extract download metadata if present
          let downloadUrl = null;
          let fileName = null;
          let downloadSummary = null;
          let cleanText = textToUse;

          const downloadMatch = textToUse?.match(/\[(?:FILE_DOWNLOAD_START|FILEDOWNLOADSTART):(.+):([^:]+):?([^\]]*)\]/);
          if (downloadMatch) {
            downloadUrl = downloadMatch[1];
            fileName = downloadMatch[2];
            if (downloadMatch[3]) {
              try {
                downloadSummary = decodeURIComponent(downloadMatch[3]);
              } catch (e) {
                downloadSummary = downloadMatch[3];
              }
            }
            cleanText = textToUse
              .replace(/\[(?:FILE_DOWNLOAD_START|FILEDOWNLOADSTART):[^\]]*\]\n*/g, '')
              .replace(/\[(?:FILE_DOWNLOAD_END|FILEDOWNLOADEND)\]\n*/g, '');
            cleanText = removeDownloadStatusLines(cleanText);
          }

          // Extract REMINDER_REQUEST flag if present
          let reminderData = msg.reminder || null;
          const reminderMatch = textToUse?.match(/\[REMINDER_REQUEST:\s*(\{[\s\S]*?\})\]/);
          if (reminderMatch) {
            try {
              const payload = JSON.parse(reminderMatch[1]);
              reminderData = reminderService.addReminder({
                title: payload.title || 'Pengingat',
                datetime: payload.datetime || new Date().toISOString(),
                type: payload.type || 'reminder',
                description: payload.description || 'Dibuat via AI Chatbot'
              });
              textToUse = textToUse.replace(/\[REMINDER_REQUEST:\s*\{[\s\S]*?\}\]\n*/g, '').trim();
            } catch (e) {
              console.error('[ChatBot] Error in finishStreaming parsing REMINDER_REQUEST:', e);
            }
          } else if (!reminderData) {
            const userPromptText = lastSentUserInputTextRef.current || '';
            const fallbackIntent = reminderService.parseReminderIntent(userPromptText);
            if (fallbackIntent) {
              reminderData = reminderService.addReminder({
                title: fallbackIntent.title,
                datetime: fallbackIntent.datetime,
                type: fallbackIntent.type,
                description: fallbackIntent.description || 'Dibuat via AI Chatbot'
              });
            }
          }

          cleanText = cleanResponseText(cleanText);

          // Use REAL token count from API when available, otherwise estimate
          let processTokens;
          if (realUsage && typeof realUsage.total_tokens === 'number') {
            processTokens = realUsage.total_tokens;
            console.log(`[TokenUsage] Real API tokens: prompt=${realUsage.prompt_tokens}, completion=${realUsage.completion_tokens}, total=${realUsage.total_tokens}`);
          } else {
            // Fallback estimation when API doesn't return usage
            const estimatedInput = Math.ceil((lastSentPromptRef.current || '').length / 3.5);
            const estimatedOutput = Math.ceil((cleanText || '').length / 3.5);
            processTokens = Math.max(50, estimatedInput + estimatedOutput);
            console.log(`[TokenUsage] Estimated tokens (no API usage): ${processTokens}`);
          }
          consumeTokens(processTokens);

          return {
            ...msg,
            text: cleanText,
            isStreaming: false,
            isThinking: false,
            isReasoning: false,
            isSearching: false,
            isRecallingMemory: false,
            isImageGenerating: false,
            reminder: reminderData,
            downloadUrl,
            fileName,
            downloadSummary
          };
        }
        return msg;
      });

      // Defer side-effects and INSTANT CONVERSATION PERSISTENCE outside the state updater using setTimeout
      setTimeout(() => {
        try {
          if (isPrivateSession(currentConversationId)) {
            return;
          }
          const convId = currentConversationId || `conv_${Date.now()}`;
          if (!currentConversationId) {
            lastLoadedConversationIdRef.current = convId;
            setCurrentConversationId(convId);
          }

          const firstUserMsg = updated.find(m => m.sender === 'user' || m.role === 'user');
          const autoTitle = firstUserMsg ? (firstUserMsg.text || firstUserMsg.content || '').slice(0, 32) : 'Obrolan AI';

          const sanitizedMessages = updated.map(m => ({
            ...m,
            isStreaming: false,
            isThinking: false,
            isReasoning: false,
            isSearching: false,
            isRecallingMemory: false,
            isImageGenerating: false
          }));

          const updatedActiveConv = {
            id: convId,
            title: autoTitle,
            messages: sanitizedMessages,
            isLoading: false,
            updatedAt: new Date().toISOString()
          };

          setConversations(prevConvs => {
            const existingOthers = Array.isArray(prevConvs) ? prevConvs.filter(c => c.id !== convId) : [];
            const updatedList = [updatedActiveConv, ...existingOthers.map(c => ({ ...c, isLoading: false }))];

            ConversationPersistenceService.saveConversations(updatedList, isAuthenticated, isGuest)
              .catch(saveErr => console.warn('[ChatBot] Instant save error:', saveErr));

            return updatedList;
          });
        } catch (e) {
          console.warn('[ChatBot] finishStreaming instant save error:', e);
        }

        // 🎙️ AUTO-VOICE is handled by a dedicated useEffect watching `messages` (always reads the freshest final text)

        const recentMessages = updated
          .filter(m => m.text && m.sender)
          .slice(-3)
          .map(m => ({
            role: m.sender === 'user' ? 'user' : 'assistant',
            content: m.text.substring(0, 300)
          }));

        if (recentMessages.length > 0) {
          if (isAuthenticated && !isGuest) {
            // For authenticated users, send to API
            console.log('[GLOBAL_MEMORY] Auto-trigger update for latest chat exchange', recentMessages.length);
            fetch(`${API_BASE_URL}/api/memory/global/update`, {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ recentMessages })
            })
              .then(async res => {
                const data = await res.json();
                if (!res.ok) {
                  throw new Error(data?.error || `Status ${res.status}`);
                }
                console.log('[GLOBAL_MEMORY] Auto-update completed', data);
              })
              .catch(err => console.warn('[GLOBAL_MEMORY] Auto-update failed:', err.message));
          }
        }
      }, 0);

      return updated;
    });

    setSessionMessageCount(prev => prev + 1);
  };




  // Handle paste events - intercept text or image paste
  const handlePaste = (e) => {
    lastPasteTimeRef.current = Date.now();

    // 1. Check if user pasted an image (e.g. screenshot or copied image from clipboard)
    const clipboardItems = e.clipboardData?.items;
    if (clipboardItems && clipboardItems.length > 0) {
      const imageFiles = [];
      for (let i = 0; i < clipboardItems.length; i++) {
        const item = clipboardItems[i];
        if (item.type && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        handleImageUpload({ files: imageFiles });
        return;
      }
    }

    const pastedText = e.clipboardData?.getData('text');

    // If there's actual pasted text, add to text queue and prevent default paste
    if (pastedText && pastedText.trim()) {
      e.preventDefault();

      // Add to text queue
      const newTextItem = {
        id: Date.now(),
        content: pastedText,
        label: userLanguage === 'id' ? 'salinan teks' : 'text copy',
      };

      setTextQueue((prev) => [...prev, newTextItem]);

      // Show brief feedback
      showAlert(
        userLanguage === 'id'
          ? '📋 Teks ditambahkan ke antrian'
          : '📋 Text added to queue',
        'info',
        2000
      );
    }
  };

  // Open text popup for preview/edit
  const handleTextQueueItemClick = (item) => {
    setSelectedTextItem(item);
    setEditingTextContent(item.content);
    setShowTextPopup(true);
  };

  // Save edited text content
  const handleSaveTextEdit = () => {
    if (!selectedTextItem) return;

    // Update text in queue
    setTextQueue((prev) =>
      prev.map((item) =>
        item.id === selectedTextItem.id
          ? { ...item, content: editingTextContent }
          : item
      )
    );

    // Close popup
    setShowTextPopup(false);
    setSelectedTextItem(null);
    setEditingTextContent('');

    showAlert(
      userLanguage === 'id'
        ? '✅ Teks diperbarui'
        : '✅ Text updated',
      'success',
      2000
    );
  };

  // Remove text item from queue
  const handleRemoveTextItem = (itemId) => {
    setTextQueue((prev) => prev.filter((item) => item.id !== itemId));

    // Close popup if this item is being edited
    if (selectedTextItem?.id === itemId) {
      setShowTextPopup(false);
      setSelectedTextItem(null);
      setEditingTextContent('');
    }

    showAlert(
      userLanguage === 'id'
        ? '🗑️ Teks dihapus dari antrian'
        : '🗑️ Text removed from queue',
      'info',
      2000
    );
  };
  // Image modal handlers
  const handleImageClick = (imageUrl, alt = 'Generated Image', imageId = null) => {
    setEnlargedImage({ url: imageUrl, alt, imageId });
    setShowImageModal(true);
    console.log('[IMAGE] Opened image modal for:', imageUrl, 'ID:', imageId);
  };

  const closeImageModal = () => {
    setShowImageModal(false);
    setEnlargedImage(null);
  };

  const handleDownloadImage = async () => {
    if (!enlargedImage?.url) {
      console.error('[IMAGE] No image URL available');
      return;
    }

    try {
      const url = enlargedImage.url;
      const timestamp = new Date().toISOString().slice(0, 10);
      const filename = `deepernova-image-${timestamp}-${Date.now()}.png`;

      await downloadImageDirectly(url, filename);
      showAlert(
        userLanguage === 'zh' ? '✅ 图像下载成功' : userLanguage === 'id' ? '✅ Gambar berhasil diunduh' : '✅ Image downloaded',
        'success',
        2000
      );
    } catch (error) {
      console.error('[IMAGE] Download error:', error);
      window.open(enlargedImage.url, '_blank');
    }
  };


  // Check if last message has code (not just any message)
  const hasCodeMessage = messages.length > 0 &&
    messages[messages.length - 1].sender === 'bot' &&
    messages[messages.length - 1].text &&
    messages[messages.length - 1].text.includes('```');

  useEffect(() => {
    if (hasCodeMessage && !prevHasCodeRef.current) {
      setShowCodePanelPulse(true);
    }
    prevHasCodeRef.current = hasCodeMessage;
    if (!hasCodeMessage) {
      setShowCodePanelPulse(false);
    }
  }, [hasCodeMessage]);

  // Initialize RAG knowledge base on mount
  useEffect(() => {
    const initializeRag = async () => {
      try {
        const success = await ragService.ingestKnowledgeBase('/data/datasets/deepernova_dataset.json');
        if (success) {
          console.log('✅ RAG Knowledge Base Ready');
        }
      } catch (e) {
        console.debug('RAG initialization optional:', e?.message);
      }
    };
    initializeRag();
  }, []);

  // Central Mobile Back Button & Gesture Integration for ChatBot Modals, Drawers & Lightboxes
  useEffect(() => {
    const unregister = registerBackHandler(() => {
      // 1. Highest priority: Lightbox & Full-screen Previews
      if (enlargedImage) {
        setEnlargedImage(null);
        return true;
      }
      if (showImageModal) {
        setShowImageModal(false);
        return true;
      }
      if (showSavedImagesGallery) {
        setShowSavedImagesGallery(false);
        return true;
      }
      if (showHtmlPreview) {
        setShowHtmlPreview(false);
        return true;
      }
      if (showHtmlEditor) {
        setShowHtmlEditor(false);
        return true;
      }

      // 2. Sources & Research Panels
      if (showFoundSourcesPanel) {
        setShowFoundSourcesPanel(false);
        return true;
      }
      if (showSourcesModal) {
        setShowSourcesModal(false);
        return true;
      }

      // 3. Modals & Dialogs
      if (showVoiceChat) {
        setShowVoiceChat(false);
        return true;
      }
      if (showVoiceDevModal) {
        setShowVoiceDevModal(false);
        return true;
      }
      if (showDonationModal) {
        setShowDonationModal(false);
        return true;
      }
      if (showSettingsModal) {
        setShowSettingsModal(false);
        return true;
      }
      if (showPersonalityModal) {
        setShowPersonalityModal(false);
        return true;
      }
      if (showPrivateModal) {
        setShowPrivateModal(false);
        return true;
      }
      if (showFormatDbModal) {
        setShowFormatDbModal(false);
        return true;
      }
      if (showNameSetupModal) {
        setShowNameSetupModal(false);
        return true;
      }
      if (showApiDashboard) {
        setShowApiDashboard(false);
        return true;
      }
      if (showLogoutConfirm) {
        setShowLogoutConfirm(false);
        return true;
      }
      if (showGlobalMemorySettings) {
        setShowGlobalMemorySettings(false);
        return true;
      }
      if (showConnectionErrorModal) {
        setShowConnectionErrorModal(false);
        return true;
      }
      if (showTextPopup) {
        setShowTextPopup(false);
        return true;
      }

      // 4. Dropdowns, Menus & Action Sheets
      if (showConvMenu) {
        setShowConvMenu(false);
        return true;
      }
      if (showSidebarMoreMenu) {
        setShowSidebarMoreMenu(false);
        return true;
      }
      if (showSidebarProfileMenu) {
        setShowSidebarProfileMenu(false);
        return true;
      }
      if (showModelMenu) {
        setShowModelMenu(false);
        return true;
      }
      if (showInputMenu) {
        setShowInputMenu(false);
        return true;
      }
      if (showSlashMenu) {
        setShowSlashMenu(false);
        return true;
      }
      if (showFloatingMenu) {
        setShowFloatingMenu(false);
        return true;
      }

      // 5. Agentic Panel on mobile/tablet (< 1024px)
      if (typeof window !== 'undefined' && window.innerWidth < 1024 && showAgenticPanel) {
        setShowAgenticPanel(false);
        return true;
      }

      // 6. Sidebar Drawer on mobile (< 769px)
      if (typeof window !== 'undefined' && window.innerWidth < 769 && sidebarOpen) {
        setSidebarOpen(false);
        return true;
      }

      return false; // Nothing in ChatBot was open, delegate to view navigation
    }, 20);

    return unregister;
  }, [
    enlargedImage,
    showImageModal,
    showSavedImagesGallery,
    showHtmlPreview,
    showHtmlEditor,
    showFoundSourcesPanel,
    showSourcesModal,
    showVoiceChat,
    showVoiceDevModal,
    showDonationModal,
    showSettingsModal,
    showPersonalityModal,
    showPrivateModal,
    showFormatDbModal,
    showNameSetupModal,
    showApiDashboard,
    showLogoutConfirm,
    showGlobalMemorySettings,
    showConnectionErrorModal,
    showTextPopup,
    showConvMenu,
    showSidebarMoreMenu,
    showSidebarProfileMenu,
    showModelMenu,
    showInputMenu,
    showSlashMenu,
    showFloatingMenu,
    showAgenticPanel,
    sidebarOpen
  ]);

  const confirmLogout = async () => {
    setLogoutLoading(true);
    try {
      if (isAuthenticated && !isGuest) {
        // Persist current conversations before destroying the session,
        // so token usage and chat history remain accurate after re-login.
        await ConversationPersistenceService.saveConversations(conversations, true, false);
      }
      await fetch(`${apiBaseUrl}/auth/logout`, {
        method: 'POST',
        credentials: 'include',
      });
    } catch (error) {
      console.error('Logout failed:', error);
    } finally {
      setLogoutLoading(false);
      setShowLogoutConfirm(false);
      resetLocalStorageData();
      onLogout?.();
    }
  };

  const resetLocalStorageData = () => {
    const keysToClear = [
      'chatbot_conversations',
      'chatbot_last_conversation',
      'deepernova_memory_system',
      'deepernova_message_feedback',
      'deepernova_chat_branches',
      'deepernova_rag_index_v1',
      'deepernova_reminders_v1',
      'deepernova_saved_images',
      'research_anonymous_id',
      'guest_global_memory',
      'guest_global_memory_updated',
      'authUser',
      'guestSession',
    ];
    keysToClear.forEach((key) => {
      try {
        localStorage.removeItem(key);
      } catch (e) {
        console.error(`Failed to remove ${key}:`, e);
      }
    });
    try { sessionStorage.clear(); } catch (_e) { }
    console.log('[ChatBot] ALL localStorage cleared for logout — AI context reset');
  };


  const normalizeToTimestamp = (val) => {
    if (!val) return 0;
    if (typeof val === 'number') {
      return val < 10000000000 ? val * 1000 : val;
    }
    if (typeof val === 'string') {
      if (/^\d{10,13}$/.test(val)) {
        const num = parseInt(val, 10);
        return val.length === 10 ? num * 1000 : num;
      }
      let s = val.trim();
      if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
        s = s.replace(' ', 'T') + 'Z';
      }
      const parsed = new Date(s).getTime();
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    return 0;
  };

  const parseConvTimestamp = (c) => {
    if (!c) return 0;
    // 1. Most accurate: timestamp of the last message inside the conversation
    if (Array.isArray(c.messages) && c.messages.length > 0) {
      for (let i = c.messages.length - 1; i >= 0; i--) {
        const msg = c.messages[i];
        if (msg) {
          const rawMsgTime = msg.timestamp || msg.createdAt || msg.time;
          if (rawMsgTime) {
            const t = normalizeToTimestamp(rawMsgTime);
            if (t > 0) return t;
          }
        }
      }
    }
    // 2. Next: conversation-level timestamps
    const rawConvTime = c.updatedAt || c.createdAt || c.timestamp;
    if (rawConvTime) {
      const t = normalizeToTimestamp(rawConvTime);
      if (t > 0) return t;
    }
    // 3. Fallback: numeric ID if timestamp-based
    if (typeof c.id === 'number' && c.id > 1000000000) return c.id;
    if (typeof c.id === 'string' && /^\d{10,14}$/.test(c.id)) {
      return parseInt(c.id, 10) || 0;
    }
    return 0;
  };

  const getLatestConversation = (loaded) => {
    if (!Array.isArray(loaded) || loaded.length === 0) return null;
    return loaded.reduce((latest, conv) => {
      if (!conv || !conv.id) return latest;
      if (!latest) return conv;
      const latestTime = parseConvTimestamp(latest);
      const convTime = parseConvTimestamp(conv);
      return convTime >= latestTime ? conv : latest;
    }, null);
  };

  const rememberConversationId = (convId) => {
    try {
      if (convId && !String(convId).startsWith('private_') && !isPrivateChatRef.current) {
        localStorage.setItem('chatbot_last_conversation', String(convId));
      }
    } catch (e) {
      console.warn('Unable to save last conversation id:', e);
    }
  };

  // Create new conversation
  const createNewConversation = () => {
    const newId = Date.now().toString();
    const newConv = {
      id: newId,
      title: userLanguage === 'id' ? 'Obrolan AI' : 'AI Chat',
      messages: [],
      isLoading: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      isPrivate: false,
    };
    isPrivateChatRef.current = false;
    setIsPrivateChat(false);
    // Clean out empty non-active sessions when user starts a fresh chat
    remoteTypewriterRef.current?.finishNow();
    deepernovaTtsService.stop();
    deepernovaTtsService.clearCache();
    playingMessageIdRef.current = null;
    setPlayingMessageId(null);
    streamingSeenIdsRef.current.clear();
    autoSpokenIdsRef.current.clear();
    if (autoVoiceTimerRef.current) {
      clearTimeout(autoVoiceTimerRef.current);
      autoVoiceTimerRef.current = null;
    }
    setConversations((prev) => [newConv, ...prev.filter(c => c && !c.isPrivate && !String(c.id || '').startsWith('private_') && c.messages && c.messages.length > 0)]);
    switchingConvRef.current = true;
    setCurrentConversationId(newId);
    rememberConversationId(newId);
    setMessages([]);
    currentConversationHistoryRef.current = [];
    lastSentPromptRef.current = '';
    lastSentUserMessageIdRef.current = null;
    lastSentUserInputTextRef.current = '';
    prevMessagesLengthRef.current = 0;
    prevLastMessageTextRef.current = '';
    setCompactView(true);
    isLockedToUserAskRef.current = false;
    lockedUserMessageIdRef.current = null;
    setActiveImageFollowUps([]);
    setUploadedImages([]);
    setUploadedFiles([]);
    setTextQueue([]);
    capturedRefImagesRef.current = [];
    setTimeout(() => {
      switchingConvRef.current = false;
    }, 300);
  };

  // Format Database Akun Handlers
  const handleCopyFormatConfirmText = () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText('HAPUS DATA SAYA');
      }
      setFormatDbConfirmText('HAPUS DATA SAYA');
      setFormatDbCopied(true);
      setTimeout(() => setFormatDbCopied(false), 2000);
    } catch (_e) {
      setFormatDbConfirmText('HAPUS DATA SAYA');
      setFormatDbCopied(true);
      setTimeout(() => setFormatDbCopied(false), 2000);
    }
  };

  const handleFormatDatabaseAccount = async () => {
    if (formatDbConfirmText.trim().toUpperCase() !== 'HAPUS DATA SAYA') {
      setFormatDbError(userLanguage === 'id' ? 'Teks konfirmasi harus tepat "HAPUS DATA SAYA"' : 'Confirmation text must be exactly "HAPUS DATA SAYA"');
      return;
    }
    if (!formatDbPassword) {
      setFormatDbError(userLanguage === 'id' ? 'Masukkan kata sandi akun Anda' : 'Please enter your account password');
      return;
    }

    setFormatDbLoading(true);
    setFormatDbError(null);

    try {
      const res = await fetch('/api/account/format-database', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          password: formatDbPassword,
          confirmText: formatDbConfirmText.trim()
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || (userLanguage === 'id' ? 'Gagal memformat database akun' : 'Failed to format account database'));
      }

      // Format successful!
      const freshId = Date.now().toString();
      const freshConv = {
        id: freshId,
        title: userLanguage === 'id' ? 'Obrolan AI' : 'AI Chat',
        messages: [],
        isLoading: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isPrivate: false,
      };

      setConversations([freshConv]);
      switchingConvRef.current = true;
      setCurrentConversationId(freshId);
      rememberConversationId(freshId);
      setMessages([]);
      prevMessagesLengthRef.current = 0;
      prevLastMessageTextRef.current = '';
      setWorkspaceFiles([]);
      setActiveFile(null);
      setActiveImageFollowUps([]);
      setUploadedImages([]);
      setUploadedFiles([]);
      capturedRefImagesRef.current = [];

      try {
        localStorage.removeItem('chatbot_conversations');
        localStorage.removeItem('cached_conversations');
        localStorage.removeItem('chatbot_artifacts');
        localStorage.removeItem('chatbot_last_conversation');
      } catch (_e) { }

      setShowFormatDbModal(false);
      setFormatDbPassword('');
      setFormatDbConfirmText('');
      setFormatDbError(null);

      showAlert(
        userLanguage === 'id'
          ? '✅ Database akun Anda berhasil diformat fresh! Kuota token dipulihkan ke 1.000.000.'
          : '✅ Account database successfully formatted fresh! Token quota restored to 1,000,000.',
        'success'
      );
    } catch (err) {
      console.error('[Format DB] Error:', err);
      setFormatDbError(err.message || (userLanguage === 'id' ? 'Terjadi kesalahan saat memformat database.' : 'An error occurred while formatting database.'));
    } finally {
      setFormatDbLoading(false);
    }
  };

  const applyServerJobsToConversationList = (baseConvs = [], jobs = []) => {
    if (!Array.isArray(jobs) || jobs.length === 0) return { convs: baseConvs, activeJobsToResume: [] };
    const nextConvs = Array.isArray(baseConvs) ? baseConvs.map(c => ({ ...c, messages: Array.isArray(c.messages) ? [...c.messages] : [] })) : [];
    const activeJobsToResume = [];

    for (const job of jobs) {
      if (!job || !job.id || !job.sessionId) continue;
      if (job.isPrivate) continue;

      const isRunningJob = ['queued', 'searching', 'thinking', 'streaming'].includes(job.status);
      if (isRunningJob) {
        activeJobsToResume.push(job);
      } else {
        forgetPendingJob(job.id);
      }

      const convIdx = nextConvs.findIndex(c => String(c.id) === String(job.sessionId));
      const convCreatedAt = job.createdAt ? new Date(job.createdAt).toISOString() : new Date().toISOString();
      const convUpdatedAt = job.updatedAt ? new Date(job.updatedAt).toISOString() : convCreatedAt;
      let targetConv = convIdx >= 0 ? nextConvs[convIdx] : {
        id: job.sessionId,
        title: (job.userPrompt || 'Obrolan AI').slice(0, 45).trim() || 'Obrolan AI',
        messages: [],
        isLoading: isRunningJob,
        createdAt: convCreatedAt,
        updatedAt: convUpdatedAt,
        isPrivate: false
      };

      const msgs = [...(targetConv.messages || [])];
      if (job.userPrompt) {
        const hasUser = msgs.some(m => (job.userMessageId && m.id === job.userMessageId) || (m.sender === 'user' && (m.text || m.content) === job.userPrompt));
        if (!hasUser) {
          msgs.push({
            id: job.userMessageId || `user_${job.createdAt || Date.now()}`,
            sender: 'user',
            text: job.userPrompt,
            timestamp: new Date(job.createdAt || Date.now())
          });
        }
      }

      const botId = job.assistantMessageId || `bot_${job.id}`;
      const existingBotIdx = msgs.findIndex(m => m && m.sender !== 'user' && (m.id === botId || String(m.id) === String(botId)));
      const jobDisplayText = job.status === 'error'
        ? (job.text || `❌ ${job.error || 'Terjadi kesalahan saat memproses jawaban.'}`)
        : (job.text || '');

      const builtBotMsg = {
        ...(existingBotIdx >= 0 ? msgs[existingBotIdx] : {}),
        id: botId,
        sender: 'bot',
        text: (existingBotIdx >= 0 && job.status === 'done' && (msgs[existingBotIdx].text || '').length >= jobDisplayText.length)
          ? msgs[existingBotIdx].text
          : jobDisplayText,
        reasoningText: job.reasoningText || (existingBotIdx >= 0 ? msgs[existingBotIdx].reasoningText : ''),
        reasoningDuration: job.reasoningDuration || (existingBotIdx >= 0 ? msgs[existingBotIdx].reasoningDuration : null),
        searchQuery: job.searchQuery || (existingBotIdx >= 0 ? msgs[existingBotIdx].searchQuery : null),
        searchSources: Array.isArray(job.searchSources) && job.searchSources.length > 0
          ? job.searchSources
          : (existingBotIdx >= 0 ? msgs[existingBotIdx].searchSources : []),
        searchImages: Array.isArray(job.searchImages) && job.searchImages.length > 0
          ? job.searchImages
          : (existingBotIdx >= 0 ? msgs[existingBotIdx].searchImages : []),
        searchSteps: Array.isArray(job.searchSteps) && job.searchSteps.length > 0
          ? job.searchSteps
          : (existingBotIdx >= 0 ? msgs[existingBotIdx].searchSteps : []),
        memoryActions: Array.isArray(job.memoryActions) && job.memoryActions.length > 0
          ? job.memoryActions
          : (existingBotIdx >= 0 ? (msgs[existingBotIdx].memoryActions || []) : []),
        subAgentData: job.subAgentData || (existingBotIdx >= 0 ? msgs[existingBotIdx].subAgentData : null),
        isStreaming: isRunningJob && job.status !== 'searching',
        isSearching: job.status === 'searching',
        isThinking: job.status === 'thinking' && !jobDisplayText,
        timestamp: new Date(job.updatedAt || Date.now())
      };

      if (existingBotIdx >= 0) {
        msgs[existingBotIdx] = builtBotMsg;
      } else {
        msgs.push(builtBotMsg);
      }

      targetConv = {
        ...targetConv,
        messages: msgs,
        isLoading: isRunningJob,
        updatedAt: convUpdatedAt
      };
      if (convIdx >= 0) nextConvs[convIdx] = targetConv;
      else nextConvs.unshift(targetConv);
    }

    nextConvs.sort((a, b) => parseConvTimestamp(b) - parseConvTimestamp(a));
    return { convs: nextConvs, activeJobsToResume };
  };

  // Load conversations on mount: ALWAYS stay immediately on clean New Chat (0ms) so UI is instant and uncluttered,
  // while history & running background server jobs sync asynchronously into the sidebar.
  useEffect(() => {
    const syncRunningServerJobsInBackground = async () => {
      try {
        const [serverJobs] = await Promise.all([
          fetchActiveServerChatJobs().catch(() => [])
        ]);
        const jobMap = new Map();
        for (const j of (Array.isArray(serverJobs) ? serverJobs : [])) {
          if (j?.id) jobMap.set(j.id, j);
        }
        const localPending = readPendingJobsStorage();
        if (localPending.length > 0) {
          await Promise.allSettled(
            localPending.filter(p => !jobMap.has(p.jobId)).slice(0, 5).map(async (p) => {
              try {
                const snap = await fetchServerChatJobSnapshot(p.jobId);
                if (snap?.id) jobMap.set(snap.id, snap);
              } catch {
                forgetPendingJob(p.jobId);
              }
            })
          );
        }
        const jobsList = Array.from(jobMap.values());
        if (jobsList.length === 0) return;

        setConversations((prev) => applyServerJobsToConversationList(prev, jobsList).convs);

        const activeJobsToResume = jobsList.filter(j => ['queued', 'searching', 'thinking', 'streaming'].includes(j.status));
        for (const job of activeJobsToResume) {
          if (typeof attachServerJobRef.current === 'function' && !activeJobSubscriptionsRef.current.has(job.id)) {
            attachServerJobRef.current(job.id, {
              sessionId: job.sessionId,
              userMessageId: job.userMessageId,
              assistantMessageId: job.assistantMessageId,
              userPrompt: job.userPrompt,
              isPrivateTurn: Boolean(job.isPrivate),
              enableReasoning: isReasoningCapable ? isReasoningEnabled : false
            });
          }
        }
      } catch (syncErr) {
        console.warn('[ChatBot] Background job sync warning:', syncErr?.message || syncErr);
      }
    };

    const loadConversations = async () => {
      try {
        console.log(`[ChatBot] Staying on clean New Chat while syncing history. Auth: isAuth=${isAuthenticated}, isGuest=${isGuest}`);
        const freshId = currentConversationIdRef.current || initialFreshConvIdRef.current || `conv_${Date.now()}`;
        const freshConv = {
          id: freshId,
          title: userLanguage === 'id' ? 'Obrolan AI' : 'AI Chat',
          messages: [],
          isLoading: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          isPrivate: false,
        };

        // Initialize empty clean New Chat immediately ONLY if user hasn't already started typing/sending
        if ((messagesRef.current || []).length === 0) {
          currentConversationIdRef.current = freshId;
          setCurrentConversationId(freshId);
          rememberConversationId(freshId);
          setCompactView(true);
          setIsPrivateChat(false);
        }

        const [loaded, serverJobs] = await Promise.all([
          ConversationPersistenceService.loadConversations(isAuthenticated, isGuest, { limit: 15, lite: true }),
          fetchActiveServerChatJobs().catch(() => [])
        ]);

        // Stage 2: Silently fetch remaining older sessions (offset 15..50) in the background after Stage 1 renders instantly!
        if (isAuthenticated && !isGuest && Array.isArray(loaded) && loaded.length >= 10) {
          setTimeout(async () => {
            try {
              const older = await ConversationPersistenceService.loadConversations(isAuthenticated, isGuest, { limit: 35, offset: 15, lite: true });
              if (Array.isArray(older) && older.length > 0) {
                const validOlder = older.filter(c => c && c.id && Array.isArray(c.messages) && c.messages.length > 0);
                if (validOlder.length > 0) {
                  setConversations((prev) => {
                    const seen = new Set(prev.map(c => String(c.id)));
                    const additions = validOlder.filter(c => !seen.has(String(c.id)));
                    if (additions.length === 0) return prev;
                    const combined = [...prev, ...additions];
                    combined.sort((a, b) => parseConvTimestamp(b) - parseConvTimestamp(a));
                    return combined;
                  });
                }
              }
            } catch { }
          }, 400);
        }

        const jobMap = new Map();
        for (const j of (Array.isArray(serverJobs) ? serverJobs : [])) {
          if (j?.id) jobMap.set(j.id, j);
        }
        const localPending = readPendingJobsStorage();
        if (localPending.length > 0) {
          await Promise.allSettled(
            localPending.filter(p => !jobMap.has(p.jobId)).slice(0, 5).map(async (p) => {
              try {
                const snap = await fetchServerChatJobSnapshot(p.jobId);
                if (snap?.id) jobMap.set(snap.id, snap);
              } catch {
                forgetPendingJob(p.jobId);
              }
            })
          );
        }

        let cleanedLoaded = [];
        if (loaded && Array.isArray(loaded)) {
          cleanedLoaded = loaded.filter(c => c && c.id && Array.isArray(c.messages) && c.messages.length > 0);
          cleanedLoaded.sort((a, b) => parseConvTimestamp(b) - parseConvTimestamp(a));
        }

        const recovered = applyServerJobsToConversationList(cleanedLoaded, Array.from(jobMap.values()));
        cleanedLoaded = recovered.convs;
        const activeJobsToResume = recovered.activeJobsToResume;

        setConversations((prev) => {
          const activeUserConv = prev.find(c => String(c.id) === String(currentConversationIdRef.current) && Array.isArray(c.messages) && c.messages.length > 0);
          const merged = activeUserConv ? [activeUserConv, ...cleanedLoaded.filter(c => String(c.id) !== String(activeUserConv.id))] : cleanedLoaded;
          return merged.some(c => String(c.id) === String(freshId)) ? merged : [freshConv, ...merged];
        });

        // Reattach to any still-running server background jobs silently without overwriting the clean New Chat screen
        if (activeJobsToResume.length > 0) {
          setTimeout(() => {
            for (const job of activeJobsToResume) {
              if (typeof attachServerJobRef.current === 'function' && !activeJobSubscriptionsRef.current.has(job.id)) {
                attachServerJobRef.current(job.id, {
                  sessionId: job.sessionId,
                  userMessageId: job.userMessageId,
                  assistantMessageId: job.assistantMessageId,
                  userPrompt: job.userPrompt,
                  isPrivateTurn: Boolean(job.isPrivate),
                  enableReasoning: isReasoningCapable ? isReasoningEnabled : false
                });
              }
            }
          }, 0);
        }

        // Re-try loading cloud history quietly if the tunnel blinked on initial entry (NEVER leave logged-in user with empty sidebar!)
        if (isAuthenticated && !isGuest && cleanedLoaded.length === 0) {
          let retryAttempt = 0;
          const scheduleRetryLoad = () => {
            if (retryAttempt >= 3) return;
            retryAttempt++;
            setTimeout(async () => {
              try {
                const retryData = await ConversationPersistenceService.loadConversations(isAuthenticated, isGuest);
                if (Array.isArray(retryData) && retryData.length > 0) {
                  const valid = retryData.filter(c => c && c.id && Array.isArray(c.messages) && c.messages.length > 0);
                  if (valid.length > 0) {
                    valid.sort((a, b) => parseConvTimestamp(b) - parseConvTimestamp(a));
                    setConversations((prev) => {
                      const keepActive = prev.filter(c => String(c.id) === String(currentConversationIdRef.current));
                      const merged = [...keepActive, ...valid.filter(c => !keepActive.some(k => String(k.id) === String(c.id)))];
                      return merged;
                    });
                    return;
                  }
                }
                scheduleRetryLoad();
              } catch {
                scheduleRetryLoad();
              }
            }, 1800 * retryAttempt);
          };
          scheduleRetryLoad();
        }

        setActiveImageFollowUps([]);
        setUploadedImages([]);
        setUploadedFiles([]);
        capturedRefImagesRef.current = [];
      } catch (err) {
        console.error('Error loading conversations:', err);
        createNewConversation();
      }
    };

    loadConversations();

    const handleResumeOnReturn = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        syncRunningServerJobsInBackground();
      }
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', handleResumeOnReturn);
    if (typeof window !== 'undefined') window.addEventListener('focus', handleResumeOnReturn);
    return () => {
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', handleResumeOnReturn);
      if (typeof window !== 'undefined') window.removeEventListener('focus', handleResumeOnReturn);
    };
  }, [isAuthenticated, isGuest, user?.id]);

  // Save conversations whenever they change (strictly excluding private chats)
  useEffect(() => {
    const saveConversations = async () => {
      const publicConvs = (conversations || []).filter(
        (c) => c && !c.isPrivate && !String(c.id || '').startsWith('private_')
      );
      if (publicConvs.length > 0) {
        try {
          console.log(`[ChatBot] Auto-saving ${publicConvs.length} conversations. Auth: isAuth=${isAuthenticated}, isGuest=${isGuest}`);
          const result = await ConversationPersistenceService.saveConversations(publicConvs, isAuthenticated, isGuest);
          console.log(`[ChatBot] Save result:`, result);
        } catch (err) {
          console.error('Error auto-saving conversations:', err);
        }
      }
    };

    const saveTimer = setTimeout(() => {
      saveConversations();
    }, 500);

    return () => clearTimeout(saveTimer);
  }, [conversations, isAuthenticated, isGuest]);


  // Keep the active conversation object in sync with the current messages state (skip during 22ms streaming ticks)
  useEffect(() => {
    if (!currentConversationId) return;
    const isAnyStreaming = messages.some((m) => m && (m.isStreaming || m.isThinking || m.isSearching));
    if (isAnyStreaming) return;

    const isSwitching = switchingConvRef.current;
    const currentLen = messages.length;
    const lastMsg = currentLen > 0 ? messages[currentLen - 1] : null;
    const lastText = lastMsg ? (lastMsg.text || lastMsg.content || '') : '';

    const hasNewContent =
      !isSwitching &&
      (currentLen > prevMessagesLengthRef.current || (lastMsg && lastText !== prevLastMessageTextRef.current));

    prevMessagesLengthRef.current = currentLen;
    prevLastMessageTextRef.current = lastText;

    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== currentConversationId) return conv;
        return {
          ...conv,
          messages,
          ...(hasNewContent ? { updatedAt: new Date().toISOString() } : {})
        };
      })
    );
  }, [messages, currentConversationId]);


  // ============================================================================
  // 🔄 REAL-TIME MULTI-DEVICE / 2 HP LIVE SYNC ENGINE
  // ============================================================================
  // Beban server 0%: hanya sync saat 1 jawaban selesai (stream_done) & user_ask
  // Dilengkapi animasi mengetik (typewriter) halus di layar HP kedua!
  // ============================================================================
  useEffect(() => {
    if (!isAuthenticated || isGuest) return;

    const unsubscribe = initRealtimeSync({
      isAuthenticated,
      isGuest,
      // 1. User bertanya di HP lain
      onUserAsk: (payload) => {
        if (!payload || !payload.sessionId) return;
        const remoteUserMsg = {
          id: payload.userMessageId || `user_${Date.now()}`,
          sender: 'user',
          text: payload.userQuery,
          timestamp: payload.timestamp ? new Date(payload.timestamp) : new Date(),
          personality: payload.personality || 'mentor'
        };

        const remotePendingBotMsg = {
          id: `bot_live_${payload.sessionId}`,
          sender: 'bot',
          text: '',
          isStreaming: true,
          timestamp: new Date()
        };

        if (currentConversationId === payload.sessionId) {
          setMessages((prev) => {
            const alreadyExists = prev.some(
              (m) =>
                m.id === remoteUserMsg.id ||
                (m.sender === 'user' && m.text === remoteUserMsg.text && Math.abs(new Date(m.timestamp) - new Date(remoteUserMsg.timestamp)) < 5000)
            );
            if (alreadyExists) return prev;
            return [...prev, remoteUserMsg, remotePendingBotMsg];
          });
          setLoading(true);
          setIsSendGenerating(true);
          setTimeout(() => scrollToBottom(true), 80);
        }

        // Update sidebar
        setConversations((prev) => {
          const found = prev.find((c) => c.id === payload.sessionId);
          if (found) {
            const msgs = [...(found.messages || [])];
            if (!msgs.some((m) => m.id === remoteUserMsg.id)) {
              msgs.push(remoteUserMsg);
            }
            return prev.map((c) =>
              c.id === payload.sessionId
                ? { ...c, messages: msgs, updatedAt: payload.timestamp || new Date().toISOString() }
                : c
            );
          } else {
            const newConv = {
              id: payload.sessionId,
              title: payload.userQuery ? payload.userQuery.slice(0, 45) : (userLanguage === 'id' ? 'Obrolan AI' : 'AI Chat'),
              messages: [remoteUserMsg],
              isLoading: false,
              createdAt: payload.timestamp || new Date().toISOString(),
              updatedAt: payload.timestamp || new Date().toISOString(),
              isPrivate: false
            };
            return [newConv, ...prev];
          }
        });
      },

      // 2. Jawaban selesai di HP lain -> Tampilkan dengan animasi mengetik (typewriter)
      onStreamDone: (payload) => {
        if (!payload || !payload.sessionId) return;
        const botMsgId = payload.assistantMsgId || `bot_${Date.now()}`;

        // Jika user sedang aktif melihat percakapan ini -> Mainkan animasi mengetik!
        if (currentConversationId === payload.sessionId) {
          remoteTypewriterRef.current?.cancel();

          // Pastikan bubble pesan bot ada di state
          setMessages((prev) => {
            const idx = prev.findIndex(
              (m) => m.id === botMsgId || m.id === `bot_live_${payload.sessionId}` || (m.sender === 'bot' && m.isStreaming)
            );
            if (idx !== -1) {
              const updated = [...prev];
              updated[idx] = { ...updated[idx], id: botMsgId, isStreaming: true };
              return updated;
            }
            return [
              ...prev,
              {
                id: botMsgId,
                sender: 'bot',
                text: '',
                isStreaming: true,
                timestamp: new Date()
              }
            ];
          });

          // Jalankan animasi typewriter
          remoteTypewriterRef.current = createTypewriter({
            fullText: payload.text || '',
            speedMs: 16,
            onTick: (revealedText, isDone) => {
              setMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === botMsgId || m.id === `bot_live_${payload.sessionId}`);
                if (idx !== -1) {
                  const updated = [...prev];
                  updated[idx] = {
                    ...updated[idx],
                    id: botMsgId,
                    text: revealedText,
                    isStreaming: !isDone
                  };
                  return updated;
                }
                return prev;
              });
              // Keep viewport stationary during remote typewriter sync — do not force-scroll to bottom
            },
            onComplete: () => {
              setLoading(false);
              setIsSendGenerating(false);
              isSendGeneratingRef.current = false;
              remoteTypewriterRef.current = null;
              // Do not auto-scroll to bottom when AI finishes answering — stay right where the user is reading!

              // Update ke daftar percakapan
              setConversations((prev) =>
                prev.map((c) => {
                  if (c.id === payload.sessionId) {
                    const msgs = [...(c.messages || [])];
                    const botIdx = msgs.findIndex((m) => m.id === botMsgId || m.id === `bot_live_${payload.sessionId}`);
                    const finalBotMsg = {
                      id: botMsgId,
                      sender: 'bot',
                      text: payload.text,
                      isStreaming: false,
                      timestamp: new Date()
                    };
                    if (botIdx !== -1) {
                      msgs[botIdx] = finalBotMsg;
                    } else {
                      msgs.push(finalBotMsg);
                    }
                    return {
                      ...c,
                      messages: msgs,
                      updatedAt: payload.updatedAt || new Date().toISOString()
                    };
                  }
                  return c;
                })
              );
            }
          });
        } else {
          // Jika percakapan tidak sedang aktif dibuka, langsung simpan ke list tanpa animasi
          const finalBotMsg = {
            id: botMsgId,
            sender: 'bot',
            text: payload.text,
            isStreaming: false,
            timestamp: new Date()
          };
          setConversations((prev) =>
            prev.map((c) => {
              if (c.id === payload.sessionId) {
                const msgs = [...(c.messages || [])];
                const botIdx = msgs.findIndex((m) => m.id === botMsgId || m.id === `bot_live_${payload.sessionId}`);
                if (botIdx !== -1) {
                  msgs[botIdx] = finalBotMsg;
                } else {
                  msgs.push(finalBotMsg);
                }
                return {
                  ...c,
                  messages: msgs,
                  updatedAt: payload.updatedAt || new Date().toISOString()
                };
              }
              return c;
            })
          );
        }
      },

      // 3. Update daftar percakapan dari HP lain
      onConversationsUpdated: async () => {
        if (isPrivateChatRef.current || isSendGeneratingRef.current) return;
        try {
          const loaded = await ConversationPersistenceService.loadConversations(isAuthenticated, isGuest);
          if (loaded && Array.isArray(loaded)) {
            setConversations(loaded.filter((c) => c && c.id && c.messages?.length > 0));
          }
        } catch (_e) { }
      },

      // 4. Format database dari HP lain
      onDatabaseFormatted: () => {
        const freshId = Date.now().toString();
        const freshConv = {
          id: freshId,
          title: userLanguage === 'id' ? 'Obrolan AI' : 'AI Chat',
          messages: [],
          isLoading: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          isPrivate: false
        };
        setConversations([freshConv]);
        setCurrentConversationId(freshId);
        rememberConversationId(freshId);
        setMessages([]);
        try {
          localStorage.removeItem('chatbot_conversations');
          localStorage.removeItem('cached_conversations');
          localStorage.removeItem('chatbot_artifacts');
          localStorage.removeItem('chatbot_last_conversation');
        } catch (_e) { }
        showAlert(
          userLanguage === 'id'
            ? 'Database akun telah diformat fresh dari perangkat lain.'
            : 'Account database formatted fresh from another device.',
          'info'
        );
      },

      // 5. Hapus percakapan dari HP lain
      onConversationDeleted: (payload) => {
        const delSessionId = payload?.sessionId;
        if (delSessionId) {
          setConversations((prev) => prev.filter((c) => c.id !== delSessionId));
          if (currentConversationId === delSessionId) {
            createNewConversation();
          }
        }
      }
    });

    // Catch-up polling cepat saat layar HP / APK dibuka kembali
    const catchUpSync = async () => {
      if (isPrivateChatRef.current || switchingConvRef.current) return;
      try {
        const activeId = currentConversationIdRef.current;
        if (isPrivateSession(activeId)) return;

        // 1. Check any active or recently finished background jobs first (works for both Guest & Logged-in!)
        const serverJobs = await fetchActiveServerChatJobs().catch(() => []);
        if (Array.isArray(serverJobs) && serverJobs.length > 0) {
          const matchingJobs = serverJobs.filter(j => !j.isPrivate && (!activeId || String(j.sessionId) === String(activeId) || ['queued', 'searching', 'thinking', 'streaming'].includes(j.status)));
          if (matchingJobs.length > 0) {
            setConversations((prev) => {
              const { convs } = applyServerJobsToConversationList(prev, matchingJobs);
              const updatedTarget = convs.find(c => String(c.id) === String(activeId));
              if (updatedTarget && !isSendGeneratingRef.current && !isProcessingRef.current && activeJobSubscriptionsRef.current.size === 0) {
                setMessages(updatedTarget.messages || []);
              }
              return convs;
            });
            for (const job of matchingJobs) {
              if (['queued', 'searching', 'thinking', 'streaming'].includes(job.status) && !activeJobSubscriptionsRef.current.has(job.id)) {
                attachServerJobRef.current?.(job.id, {
                  sessionId: job.sessionId,
                  userMessageId: job.userMessageId,
                  assistantMessageId: job.assistantMessageId,
                  userPrompt: job.userPrompt,
                  isPrivateTurn: Boolean(job.isPrivate),
                  enableReasoning: isReasoningCapable ? isReasoningEnabled : false
                });
              }
            }
            return;
          }
        }

        if (!isAuthenticated || isGuest || isSendGeneratingRef.current || activeJobSubscriptionsRef.current.size > 0) return;
        const res = await fetch(`/api/realtime/sync-poll?activeSessionId=${encodeURIComponent(activeId || '')}&deviceId=${encodeURIComponent(getDeviceId())}`, {
          credentials: 'include'
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!data || !data.success) return;

        if (activeId && Array.isArray(data.activeMessages) && data.activeMessages.length > 0) {
          setMessages((prev) => {
            if (!isSendGeneratingRef.current && data.activeMessages.length >= prev.length) {
              const prevLast = prev[prev.length - 1];
              const srvLast = data.activeMessages[data.activeMessages.length - 1];
              if (!prevLast || prev.length !== data.activeMessages.length || (srvLast && (srvLast.text || '').length > (prevLast.text || '').length)) {
                return data.activeMessages;
              }
            }
            return prev;
          });
        }
      } catch (_e) { }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') catchUpSync();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleVisibility);

    return () => {
      unsubscribe();
      remoteTypewriterRef.current?.cancel();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleVisibility);
    };
  }, [isAuthenticated, isGuest, currentConversationId]);

  const lastLoadedConversationIdRef = useRef(null);

  // Auto-scroll to bottom ONLY when explicitly switching to an existing conversation from sidebar
  // (NEVER when a new conversation ID is created/synced after AI finishes answering!)
  useEffect(() => {
    if (!currentConversationId || messages.length === 0) return;
    if (lastLoadedConversationIdRef.current === currentConversationId) return;
    lastLoadedConversationIdRef.current = currentConversationId;

    if (!switchingConvRef.current) return;
    if (isGenerating || isSendGeneratingRef.current || isProcessingRef.current || isLockedToUserAskRef.current) return;

    const scrollTimer = setTimeout(() => {
      if (!isGenerating && !isSendGeneratingRef.current && !isProcessingRef.current && !isLockedToUserAskRef.current) {
        scrollToBottom(true);
      }
    }, 100);

    return () => clearTimeout(scrollTimer);
  }, [currentConversationId]);

  // Preload external RAG index when the browser is idle so initial UI mount stays fast
  useEffect(() => {
    const preloadRagIndex = async () => {
      try {
        await ragService.tryLoadRemoteIndex();
      } catch (err) {
        console.debug('RAG preload failed:', err);
      }
    };

    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(() => preloadRagIndex(), { timeout: 2500 });
      return () => window.cancelIdleCallback?.(idleId);
    }
    const timer = setTimeout(preloadRagIndex, 1500);
    return () => clearTimeout(timer);
  }, []);

  // Detect user location and language according to strict country rules:
  // - ID -> 'id'
  // - CN/TW/HK/MO -> 'zh'
  // - All other countries -> strictly 'en' (never Indonesian)
  useEffect(() => {
    if (propLanguage && propLanguage !== userLanguage) {
      setUserLanguage(propLanguage);
    }
  }, [propLanguage]);

  useEffect(() => {
    let isMounted = true;
    detectLanguageAsync().then((lang) => {
      if (isMounted && lang) {
        setUserLanguage(lang);
      }
    });

    const handleLanguageChanged = (e) => {
      const nextLang = e?.detail?.language;
      if (nextLang) {
        setUserLanguage(nextLang);
      }
    };
    const handleStorage = (e) => {
      if (e.key === 'deepernova_language' && e.newValue) {
        setUserLanguage(e.newValue);
      }
    };
    window.addEventListener('deepernova_language_changed', handleLanguageChanged);
    window.addEventListener('storage', handleStorage);

    return () => {
      isMounted = false;
      window.removeEventListener('deepernova_language_changed', handleLanguageChanged);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  // ==========================================
  // AI AGENT & SLASH COMMAND INTEGRATION
  // ==========================================
  const SLASH_COMMANDS = [
    { command: '/brainstorm', desc_id: 'Ganti ke Mode Brainstorming (Diskusi & Ide)', desc_en: 'Switch to Brainstorming Mode (General Chat)' },
    { command: '/agent', desc_id: 'Ganti ke Mode AI Agent (Eksekusi Dokumen)', desc_en: 'Switch to AI Agent Mode (Document Copilot)' },
    { command: '/buatfile', desc_id: 'Buat berkas dokumen baru (Word/Excel/PPT)', desc_en: 'Create a new document, spreadsheet, or slide' },
    { command: '/editfile', desc_id: 'Buka dan sunting berkas yang ada', desc_en: 'Open and edit an existing document' },
    { command: '/perbaiki', desc_id: 'Modifikasi / perbaiki isi berkas aktif', desc_en: 'Modify or edit lines in the active document' },
    { command: '/files', desc_id: 'Lihat daftar berkas di Workspace Cloud', desc_en: 'List files in your cloud workspace' }
  ];

  const fetchWorkspaceFiles = async () => {
    try {
      const response = await fetch('/api/cloud/files', { credentials: 'include' });
      if (!response.ok) return;
      const text = await response.text();
      if (!text || text.trim().startsWith('<')) return;
      const data = JSON.parse(text);
      if (data.success && data.files) {
        setWorkspaceFiles(data.files);
      }
    } catch (error) {
      console.warn('Workspace files fetch skipped (non-JSON response):', error.message);
    }
  };

  const selectActiveFile = async (file) => {
    try {
      const response = await fetch(`/api/cloud/files/${file.id}`, { credentials: 'include' });
      const data = await response.json();
      if (data.success && data.file) {
        setActiveFile(data.file);
        setAiMode('agent');
        showAlert(userLanguage === 'id' ? `Berkas "${data.file.name}" aktif` : `File "${data.file.name}" active`, 'info');
      } else {
        showAlert(userLanguage === 'id' ? 'Gagal memuat berkas.' : 'Failed to load file.', 'error');
      }
    } catch (error) {
      console.error('Error loading cloud file:', error);
      showAlert(userLanguage === 'id' ? 'Gagal memuat berkas.' : 'Failed to load file.', 'error');
    }
  };

  const handleExecuteCommand = async (fullCommand) => {
    const parts = fullCommand.split(' ');
    const command = parts[0].toLowerCase();
    const args = parts.slice(1).join(' ').trim();

    // Add user message to display
    const userMsg = {
      id: Date.now(),
      text: fullCommand,
      sender: 'user',
      timestamp: new Date()
    };
    setMessages(prev => [...prev, userMsg]);
    setInputValue('');
    if (globalThis.textareaRef) {
      globalThis.textareaRef.style.height = 'auto';
    }

    const addBotMessage = (text, isAgentLog = false) => {
      const id = Date.now() + Math.random();
      setMessages(prev => [...prev, {
        id,
        text,
        sender: 'bot',
        timestamp: new Date(),
        isAgentLog
      }]);
      return id;
    };

    if (command === '/brainstorm') {
      setAiMode('brainstorm');
      addBotMessage(userLanguage === 'id'
        ? '🧠 Mode berganti ke **Brainstorming**. Mari berdiskusi bebas, mencari ide, atau riset web.'
        : '🧠 Switched to **Brainstorming Mode**. Let\'s brainstorm, discuss, or run web searches.');
      return;
    }

    if (command === '/agent') {
      setAiMode('agent');
      addBotMessage(userLanguage === 'id'
        ? '🤖 Mode berganti ke **AI Agent (Copilot Dokumen)**. Anda dapat membuat berkas dengan `/buatfile [nama]` atau memperbaikinya dengan `/perbaiki [instruksi]`.'
        : '🤖 Switched to **AI Agent Mode (Document Copilot)**. You can now create files with `/buatfile [name]` or fix/edit with `/perbaiki [instructions]`.');
      fetchWorkspaceFiles();
      return;
    }

    if (command === '/files') {
      setIsAgentExecuting(true);
      setAgentLogs(['🔍 Membaca direktori workspace cloud...']);
      try {
        const response = await fetch('/api/cloud/files', { credentials: 'include' });
        const data = await response.json();
        if (data.success && data.files) {
          setWorkspaceFiles(data.files);
          setAgentLogs(prev => [...prev, `✅ Berkas berhasil di-scan.`]);

          const fileLines = data.files.map(f => {
            const icon = f.type === 'excel' ? '📊' : f.type === 'pptx' ? '🎦' : '📄';
            return `- ${icon} **${f.name}** (Tipe: ${f.type}) - ${new Date(f.updatedAt).toLocaleString()}`;
          }).join('\n');

          setTimeout(() => {
            addBotMessage(userLanguage === 'id'
              ? `### 📁 Daftar Berkas Workspace Cloud\n\n${fileLines || '_Belum ada berkas di workspace ini._'}`
              : `### 📁 Cloud Workspace Files\n\n${fileLines || '_No files created yet in this workspace._'}`);
            setIsAgentExecuting(false);
          }, 600);
        }
      } catch (err) {
        setAgentLogs(prev => [...prev, `❌ Gagal memuat berkas: ${err.message}`]);
        setIsAgentExecuting(false);
      }
      return;
    }

    if (command === '/editfile') {
      if (!args) {
        addBotMessage(userLanguage === 'id'
          ? '❌ Harap tentukan nama file yang ingin sunting. Contoh: `/editfile laporan.docx`'
          : '❌ Please specify the file name you want to open. Example: `/editfile report.docx`');
        return;
      }

      setIsAgentExecuting(true);
      setAgentLogs([`🔍 Mencari berkas "${args}"...`]);

      try {
        const response = await fetch('/api/cloud/files', { credentials: 'include' });
        const data = await response.json();
        const found = data.files?.find(f => f.name.toLowerCase() === args.toLowerCase() || f.name.toLowerCase().replace(/\.[^/.]+$/, "") === args.toLowerCase());

        if (found) {
          setAgentLogs(prev => [...prev, `📂 Berkas ditemukan! Memuat konten berkas...`]);
          const detailRes = await fetch(`/api/cloud/files/${found.id}`, { credentials: 'include' });
          const detailData = await detailRes.json();
          if (detailData.success && detailData.file) {
            setActiveFile(detailData.file);
            setAiMode('agent');
            setAgentLogs(prev => [...prev, `✅ Berkas "${detailData.file.name}" berhasil dibuka.`]);
            setTimeout(() => {
              addBotMessage(userLanguage === 'id'
                ? `📂 Berkas **${detailData.file.name}** berhasil dibuka di panel Agent Workspace!`
                : `📂 File **${detailData.file.name}** successfully loaded into the Agent Workspace!`);
              setIsAgentExecuting(false);
            }, 800);
          } else {
            throw new Error('Gagal memuat detail berkas');
          }
        } else {
          setAgentLogs(prev => [...prev, `❌ Berkas "${args}" tidak ditemukan.`]);
          addBotMessage(userLanguage === 'id'
            ? `❌ Berkas dengan nama atau pola **"${args}"** tidak ditemukan di workspace cloud. Gunakan perintah \`/files\` untuk melihat daftar berkas.`
            : `❌ File matching **"${args}"** was not found. Use \`/files\` to list files.`);
          setIsAgentExecuting(false);
        }
      } catch (err) {
        setAgentLogs(prev => [...prev, `❌ Kesalahan: ${err.message}`]);
        setIsAgentExecuting(false);
      }
      return;
    }

    if (command === '/buatfile') {
      if (!args) {
        addBotMessage(userLanguage === 'id'
          ? '❌ Harap sertakan nama file dan deskripsi/topik. Contoh: `/buatfile Rencana_Bisnis.docx membuat rencana bisnis startup`'
          : '❌ Please specify file name and description. Example: `/buatfile Business_Plan.docx startup plans`');
        return;
      }

      const spaceIdx = args.indexOf(' ');
      const filename = spaceIdx > 0 ? args.substring(0, spaceIdx) : args;
      const topic = spaceIdx > 0 ? args.substring(spaceIdx + 1) : (userLanguage === 'id' ? 'Dokumen kosong' : 'Empty document');

      let fileType = 'docx';
      if (filename.endsWith('.xlsx') || filename.endsWith('.xls') || filename.toLowerCase().includes('excel') || filename.toLowerCase().includes('sheet')) {
        fileType = 'excel';
      } else if (filename.endsWith('.pptx') || filename.endsWith('.ppt') || filename.toLowerCase().includes('slide') || filename.toLowerCase().includes('presentasi')) {
        fileType = 'pptx';
      }

      const finalFilename = filename.includes('.') ? filename : `${filename}.${fileType}`;

      setIsAgentExecuting(true);
      setAgentLogs([
        `⚙️ Menentukan parameter untuk berkas "${finalFilename}"...`,
        `🧠 Mengirim instruksi ke Deepernova AI Agent untuk draf awal tentang "${topic}"...`
      ]);

      try {
        const prompt = `Buat draf isi dokumen awal tentang "${topic}" untuk jenis dokumen "${fileType}". Format output harus sesuai tipe dokumen:
        - Jika "docx": Tulis konten HTML bersih (tag h1, h2, p, ul, li) dibungkus tag [CONTENT_START] dan [CONTENT_END].
        - Jika "pptx": Tulis JSON array slide [{ "id": 1, "type": "slide", "title": "...", "content": "..." }] dibungkus tag [CONTENT_START] dan [CONTENT_END].
        - Jika "excel": Tulis JSON array 2D [[ "Header1", "Header2" ], [ "Row1Col1", "Row1Col2" ]] dibungkus tag [CONTENT_START] dan [CONTENT_END].`;

        const response = await fetch(`${API_BASE_URL}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            model: 'llama-4-maverick',
            messages: [{ role: 'user', content: prompt }],
            stream: false,
            max_tokens: 1024
          })
        });

        const resData = await response.json();
        const aiResponseText = resData.choices?.[0]?.message?.content || '';

        setAgentLogs(prev => [...prev, `📝 Menerima draf konten dari AI. Memproses parsing data...`]);

        const contentMatch = aiResponseText.match(/\[CONTENT_START\]([\s\S]*?)\[CONTENT_END\]/);
        let parsedContent = null;
        const rawContent = contentMatch ? contentMatch[1].trim() : aiResponseText.trim();

        if (fileType === 'docx') {
          parsedContent = [{ id: Date.now(), type: 'html', text: rawContent }];
        } else if (fileType === 'pptx') {
          try {
            parsedContent = JSON.parse(rawContent);
          } catch {
            parsedContent = [
              { id: 1, type: 'slide', title: 'Judul Presentasi', content: topic, notes: '' },
              { id: 2, type: 'slide', title: 'Pendahuluan', content: 'Draf otomatis presentasi', notes: '' }
            ];
          }
        } else if (fileType === 'excel') {
          try {
            const rawTable = JSON.parse(rawContent);
            parsedContent = {
              excelSheets: [{ name: 'Sheet1', data: rawTable }],
              activeSheet: 0
            };
          } catch {
            parsedContent = {
              excelSheets: [{ name: 'Sheet1', data: [['Kolom 1', 'Kolom 2'], ['Data 1', 'Data 2']] }],
              activeSheet: 0
            };
          }
        }

        setAgentLogs(prev => [...prev, `💾 Menyimpan berkas ke database cloud...`]);

        const saveRes = await fetch('/api/cloud/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: null,
            parentId: null,
            name: finalFilename,
            type: fileType,
            content: parsedContent
          })
        });
        const saveResult = await saveRes.json();

        if (saveResult.success && saveResult.file) {
          setAgentLogs(prev => [...prev, `✅ Berkas "${finalFilename}" berhasil dibuat!`]);
          setActiveFile(saveResult.file);
          setAiMode('agent');
          fetchWorkspaceFiles();

          setTimeout(() => {
            addBotMessage(userLanguage === 'id'
              ? `✨ Berkas baru **${finalFilename}** berhasil dibuat tentang topik *"${topic}"*. Berkas sekarang aktif di Workspace Agent.`
              : `✨ New file **${finalFilename}** successfully created about *"${topic}"*. The file is now active in the Agent Workspace.`);
            setIsAgentExecuting(false);
          }, 800);
        } else {
          throw new Error(saveResult.error || 'Database save failed');
        }
      } catch (err) {
        setAgentLogs(prev => [...prev, `❌ Kegagalan pembuatan berkas: ${err.message}`]);
        setIsAgentExecuting(false);
      }
      return;
    }

    if (command === '/perbaiki') {
      if (!activeFile) {
        addBotMessage(userLanguage === 'id'
          ? '❌ Tidak ada berkas aktif saat ini. Buka berkas terlebih dahulu menggunakan `/editfile [nama]` atau buat berkas baru dengan `/buatfile [nama]`.'
          : '❌ No active file loaded. Open a file first using `/editfile [name]` or create a new one with `/buatfile [name]`.');
        return;
      }
      if (!args) {
        addBotMessage(userLanguage === 'id'
          ? '❌ Harap berikan instruksi perbaikan. Contoh: `/perbaiki tambahkan paragraf baru tentang kesimpulan`'
          : '❌ Please specify editing instructions. Example: `/perbaiki add a new paragraph about conclusions`');
        return;
      }

      setIsAgentExecuting(true);
      setAgentLogs([
        `⚙️ Membaca konten berkas "${activeFile.name}"...`,
        `🧠 Mengirim konten dan instruksi perbaikan ke Deepernova AI Agent...`
      ]);

      try {
        const fileContentString = JSON.stringify(activeFile.content);
        const prompt = `Kamu adalah Deepernova AI Agent. Tugasmu adalah memodifikasi konten dokumen berikut sesuai dengan instruksi pengguna.
        
Konten dokumen saat ini:
${fileContentString}

Tipe dokumen: ${activeFile.type}
Instruksi perbaikan: "${args}"

TOLONG kembalikan konten dokumen yang sudah dimodifikasi secara utuh, menggunakan struktur JSON yang sama persis seperti aslinya.
- Jika tipenya docx: Formatnya harus tetap array of html block [{ "id": 1, "type": "html", "text": "HTML_BARU" }]. Harap perbaiki kode HTML-nya langsung.
- Jika tipenya pptx: Formatnya harus tetap array of slide [{ "id": 1, "type": "slide", "title": "Judul Baru", "content": "Konten Baru" }].
- Jika tipenya excel: Formatnya harus tetap object { excelSheets: [...], activeSheet: 0 }.

Bungkus hasil modifikasi final Anda di dalam tag [CONTENT_START] dan [CONTENT_END]. Jangan menambahkan teks penjelasan di luar tag tersebut.`;

        const response = await fetch(`${API_BASE_URL}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            model: 'llama-4-maverick',
            messages: [{ role: 'user', content: prompt }],
            stream: false,
            max_tokens: 1024
          })
        });

        const resData = await response.json();
        const aiResponseText = resData.choices?.[0]?.message?.content || '';

        setAgentLogs(prev => [...prev, `📝 Menerima hasil pembaruan dari AI. Memproses parsing data...`]);

        const contentMatch = aiResponseText.match(/\[CONTENT_START\]([\s\S]*?)\[CONTENT_END\]/);
        const rawContent = contentMatch ? contentMatch[1].trim() : aiResponseText.trim();

        let updatedContent = JSON.parse(rawContent);

        setAgentLogs(prev => [...prev, `💾 Menyimpan perubahan berkas ke database cloud...`]);

        const saveRes = await fetch('/api/cloud/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: activeFile.id,
            parentId: activeFile.parentId,
            name: activeFile.name,
            type: activeFile.type,
            content: updatedContent
          })
        });
        const saveResult = await saveRes.json();

        if (saveResult.success && saveResult.file) {
          setAgentLogs(prev => [...prev, `✅ Perubahan berhasil disimpan!`]);
          setActiveFile(saveResult.file);
          fetchWorkspaceFiles();

          setTimeout(() => {
            addBotMessage(userLanguage === 'id'
              ? `✍️ Berkas **${activeFile.name}** berhasil dimodifikasi sesuai instruksi: *"${args}"*.`
              : `✍️ File **${activeFile.name}** successfully modified with instructions: *"${args}"*.`);
            setIsAgentExecuting(false);
          }, 800);
        } else {
          throw new Error(saveResult.error || 'Save failed');
        }
      } catch (err) {
        setAgentLogs(prev => [...prev, `❌ Kegagalan memodifikasi berkas: ${err.message}`]);
        setIsAgentExecuting(false);
      }
      return;
    }
  };

  useEffect(() => {
    if (aiMode === 'agent') {
      fetchWorkspaceFiles();
    }
  }, [aiMode]);

  useEffect(() => {
    if (inputValue.startsWith('/')) {
      const parts = inputValue.split(' ');
      if (parts.length === 1) {
        setShowSlashMenu(true);
        setSlashSelectedIndex(0);
      } else {
        setShowSlashMenu(false);
      }
    } else {
      setShowSlashMenu(false);
    }
  }, [inputValue]);

  // Pre-fetch files on mount
  useEffect(() => {
    fetchWorkspaceFiles();
  }, []);

  // Detect scroll position untuk show/hide scroll to bottom button
  useEffect(() => {
    const messagesContainer = document.querySelector('.messages-container');

    if (!messagesContainer) return; // Early return jika container belum ready

    const getIsAtMessageBottom = () => {
      const allMessages = messagesContainer.querySelectorAll('.message');
      const lastMsg = allMessages.length > 0 ? allMessages[allMessages.length - 1] : null;
      if (lastMsg) {
        const containerRect = messagesContainer.getBoundingClientRect();
        const msgRect = lastMsg.getBoundingClientRect();
        // If bottom of last message is visible above the bottom input bar (within 130px):
        return (msgRect.bottom - containerRect.bottom) <= 130;
      }
      const distanceFromBottom =
        messagesContainer.scrollHeight - messagesContainer.scrollTop - messagesContainer.clientHeight;
      return distanceFromBottom < 120;
    };

    const handleScroll = () => {
      try {
        const isAtBottom = getIsAtMessageBottom();
        setIsScrolledUp(!isAtBottom);

        if (isAtBottom) {
          holdScrollRef.current = false;
        }

        if (!programmaticScrollRef.current) {
          stopGlide();
        }
      } catch (_err) {
        console.log('Scroll handler error:', _err);
      }
    };

    const handleWheel = (_e) => {
      try {
        stopGlide();

        if (Math.abs(_e.deltaY) > 2) {
          isLockedToUserAskRef.current = false;
        }

        if (_e.deltaY < 0) {
          holdScrollRef.current = true;
          setIsScrolledUp(true);
        } else if (_e.deltaY > 0) {
          const isAtBottom = getIsAtMessageBottom();
          if (isAtBottom) {
            holdScrollRef.current = false;
            setIsScrolledUp(false);
          }
        }
      } catch (_err) {
        // ignore
      }
    };

    const handleTouchMove = () => {
      // User manually drags/swipes on touch screen
      isLockedToUserAskRef.current = false;
      stopGlide();
    };

    messagesContainer.addEventListener('scroll', handleScroll, { passive: true });
    messagesContainer.addEventListener('wheel', handleWheel, { passive: true });
    messagesContainer.addEventListener('touchmove', handleTouchMove, { passive: true });

    // Triple-click to jump to bottom
    const handleTripleClick = () => {
      scrollToBottom(true);
    };
    messagesContainer.addEventListener('triple-click', handleTripleClick);

    // Custom triple-click detection using click events (more reliable than mousedown)
    let clickCount = 0;
    let clickTimer = null;
    const handleClick = (e) => {
      clickCount++;

      if (clickCount === 1) {
        // Start timer for triple-click window
        clickTimer = setTimeout(() => {
          clickCount = 0;
        }, 300);
      }

      if (clickCount === 3) {
        e.preventDefault();
        clearTimeout(clickTimer);
        clickCount = 0;
        scrollToBottom(true);
      }
    };
    messagesContainer.addEventListener('click', handleClick);

    return () => {
      try {
        messagesContainer.removeEventListener('scroll', handleScroll);
        messagesContainer.removeEventListener('wheel', handleWheel);
        messagesContainer.removeEventListener('touchmove', handleTouchMove);
        messagesContainer.removeEventListener('triple-click', handleTripleClick);
        messagesContainer.removeEventListener('click', handleClick);
      } catch (_err) {
        console.log('Remove scroll listener error:', _err);
      }
    };
  }, []);



  // Helper: Set loading state for current conversation
  const setConvLoading = (isLoadingNow) => {
    setLoading(isLoadingNow); // Keep global loading for overall UI
    if (!isLoadingNow) {
      setIsSendGenerating(false);
      isSendGeneratingRef.current = false;
      setLoadingPhase(null);
      clearLoadingPhaseTimers();
      // ALWAYS clear message streaming/generating flags when stopping/finished
      setMessages((prev) =>
        prev.map((msg) =>
          (msg.isStreaming || msg.isThinking || msg.isSearching || msg.isRecallingMemory || msg.isImageGenerating || msg.isReasoning)
            ? {
              ...msg,
              isStreaming: false,
              isThinking: false,
              isSearching: false,
              isRecallingMemory: false,
              isImageGenerating: false,
              isReasoning: false
            }
            : msg
        )
      );
      // ALWAYS clear isLoading on all conversations when loading finishes
      setConversations((prev) =>
        prev.map((c) => (c.isLoading ? { ...c, isLoading: false } : c))
      );
    } else if (currentConversationId) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === currentConversationId
            ? { ...c, isLoading: true }
            : c
        )
      );
    }
  };

  // Helper: Derived active generating state - single source of truth from messages & generation flags
  const isBotResponding = (loading || isGenerating) && messages.some(
    (msg) => msg.sender === 'bot' && (msg.isStreaming || msg.isThinking || msg.isSearching || msg.isRecallingMemory || msg.isImageGenerating)
  );

  // Helper: Get loading state for current conversation (instantly true the moment user sends, true while generating)
  const getConvLoading = () => {
    if (isSendGenerating || isSendGeneratingRef.current) return true;
    if (generatingGreeting) return true;
    return messages.some(
      (msg) => msg.sender === 'bot' && (msg.isStreaming || msg.isThinking || msg.isSearching || msg.isRecallingMemory || msg.isImageGenerating)
    );
  };

  // Memoized Active Conversation & Title
  const activeConv = useMemo(() => {
    return conversations.find(c => c.id === currentConversationId);
  }, [conversations, currentConversationId]);

  // Sync all non-private sessions into Tier-2 Episodic Cross-Session Memory Index
  useEffect(() => {
    memoryService.syncConversationsIndex(conversations);
  }, [conversations]);

  useEffect(() => {
    if (isAuthenticated && !isGuest) {
      memoryService.hydrateFromCloudIfNeeded(isAuthenticated, isGuest);
    }
  }, [isAuthenticated, isGuest]);

  const activeConvTitle = useMemo(() => {
    if (isPrivateChat) {
      return userLanguage === 'zh' ? '🔒 隐私对话' : '🔒 Private Chat';
    }
    if (activeConv?.title) return activeConv.title;
    if (messages.length > 0) {
      const firstUser = messages.find(m => m.sender === 'user' || m.role === 'user');
      if (firstUser?.text) return firstUser.text.slice(0, 32);
    }
    return userLanguage === 'id' ? 'Tanya Deepernova AI' : 'Ask Deepernova AI';
  }, [activeConv, isPrivateChat, messages, userLanguage]);

  // Extract latest AI message for live agentic step parsing
  const latestAiMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].sender === 'ai' || messages[i].sender === 'bot' || messages[i].role === 'assistant') {
        return messages[i];
      }
    }
    return null;
  }, [messages]);

  const isConvSearching = useMemo(() => {
    return messages.some(m => m.isSearching);
  }, [messages]);

  const agenticSteps = useMemo(() => {
    const subSteps = latestAiMessage?.subAgentData?.thoughtSteps;
    if (Array.isArray(subSteps) && subSteps.length > 0) {
      return subSteps.map((s) => ({
        title: `${s.badge ? `[${s.badge}] ` : ''}${s.title || 'Langkah Otonom'}`,
        desc: s.detail || '',
        status: s.status === 'done' || s.status === 'completed' ? 'completed' : 'in-progress'
      }));
    }
    const text = latestAiMessage?.text || latestAiMessage?.content || '';
    const sources = latestAiMessage?.searchSources || foundSources;
    const lastUserMessage = [...messages].reverse().find(m => m.sender === 'user');
    const userPrompt = lastUserMessage?.text || lastUserMessage?.content || '';
    return extractAgenticSteps(text, getConvLoading(), isConvSearching, sources, userPrompt);
  }, [latestAiMessage, messages, isConvSearching, foundSources]);

  const activeSources = useMemo(() => {
    if (latestAiMessage?.searchSources && latestAiMessage.searchSources.length > 0) {
      return latestAiMessage.searchSources;
    }
    return foundSources || [];
  }, [latestAiMessage, foundSources]);

  const handleShareConv = () => {
    setShowConvMenu(false);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(window.location.href);
      }
      showAlert(
        userLanguage === 'id' ? '🔗 Tautan obrolan disalin ke papan klip!' : '🔗 Chat link copied to clipboard!',
        'success',
        3000
      );
    } catch (err) {
      showAlert('Tautan obrolan siap dibagikan.', 'info', 3000);
    }
  };

  const handleExportConv = async (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setShowConvMenu(false);

    // Pull full room messages (prefer live state, fallback to saved conversation record)
    const activeConvObj = conversations.find((c) => c.id === currentConversationId);
    const roomMessages = (Array.isArray(messages) && messages.length > 0)
      ? messages
      : (Array.isArray(activeConvObj?.messages) ? activeConvObj.messages : []);

    if (!roomMessages || roomMessages.length === 0) {
      showAlert(userLanguage === 'id' ? 'Belum ada pesan untuk diekspor' : 'No messages to export', 'warning', 3000);
      return;
    }

    const titleClean = (activeConvTitle || activeConvObj?.title || 'DeeperNova Chat').trim();
    const exportedAt = new Date().toLocaleString(userLanguage === 'id' ? 'id-ID' : 'en-US', {
      dateStyle: 'full',
      timeStyle: 'short'
    });

    const headerLines = [
      `# ${titleClean}`,
      '',
      `> **Source:** DeeperNova AI Chat Export (AI Context & Knowledge Ready)`,
      `> **Exported:** ${exportedAt}`,
      `> **Total Messages:** ${roomMessages.length}`,
      `> **Usage:** Unggah atau tempel file Markdown ini ke AI mana pun sebagai konteks pengetahuan lanjutan.`,
      '',
      '---',
      ''
    ];

    const bodySections = roomMessages.map((m, idx) => {
      const isUserMsg = m.sender === 'user' || m.role === 'user';
      const roleLabel = isUserMsg ? 'User' : 'Assistant (DeeperNova AI)';
      const ts = m.timestamp ? ` · ${new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
      const rawContent = String(m.text || m.content || '').trim();
      const attachedList = Array.isArray(m.attachedFiles) && m.attachedFiles.length > 0
        ? `\n\n_Lampiran: ${m.attachedFiles.map(f => f.name || f).join(', ')}_`
        : '';
      const sourcesList = Array.isArray(m.searchSources) && m.searchSources.length > 0
        ? `\n\n**Referensi:**\n${m.searchSources.slice(0, 8).map((s, si) => `${si + 1}. [${s.title || s.domain || 'Sumber'}](${s.url || s.link || '#'})`).join('\n')}`
        : '';
      return `## ${idx + 1}. ${roleLabel}${ts}\n\n${rawContent}${attachedList}${sourcesList}`;
    });

    const markdownContent = headerLines.join('\n') + bodySections.join('\n\n---\n\n') + '\n';
    const slug = titleClean.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'obrolan_deepernova';
    const mdFilename = `${slug}_context.md`;

    try {
      // Direct synchronous browser Blob download (works reliably inside mobile & desktop click gesture)
      const isCapacitorNative = Boolean(window?.Capacitor?.isNativePlatform?.());
      if (isCapacitorNative) {
        await downloadText(markdownContent, mdFilename, 'text/markdown;charset=utf-8');
      } else {
        const blob = new Blob([markdownContent], { type: 'text/markdown;charset=utf-8' });
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = mdFilename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try { document.body.removeChild(a); } catch { }
          try { URL.revokeObjectURL(blobUrl); } catch { }
        }, 1500);
      }
      showAlert(
        userLanguage === 'id'
          ? `Obrolan diekspor ke ${mdFilename}`
          : `Chat exported to ${mdFilename}`,
        'success',
        3200
      );
    } catch (err) {
      try {
        await downloadText(markdownContent, mdFilename, 'text/markdown;charset=utf-8');
        showAlert(userLanguage === 'id' ? `Obrolan diekspor ke ${mdFilename}` : `Chat exported to ${mdFilename}`, 'success', 3200);
      } catch (_e2) {
        showAlert(userLanguage === 'id' ? 'Gagal mengekspor obrolan (.md)' : 'Failed to export chat (.md)', 'error', 3200);
      }
    }
  };

  const handleDeleteActiveConv = () => {
    setShowConvMenu(false);
    if (currentConversationId) {
      deleteConversation(currentConversationId);
    }
  };

  const startPrivateChat = () => {
    setShowPrivateModal(false);
    const newId = `private_${Date.now()}`;
    isPrivateChatRef.current = true;
    setIsPrivateChat(true);
    remoteTypewriterRef.current?.finishNow();
    deepernovaTtsService.stop();
    deepernovaTtsService.clearCache();
    playingMessageIdRef.current = null;
    setPlayingMessageId(null);
    streamingSeenIdsRef.current.clear();
    autoSpokenIdsRef.current.clear();
    switchingConvRef.current = true;
    setCurrentConversationId(newId);
    setMessages([]);
    currentConversationHistoryRef.current = [];
    lastSentPromptRef.current = '';
    lastSentUserMessageIdRef.current = null;
    lastSentUserInputTextRef.current = '';
    prevMessagesLengthRef.current = 0;
    prevLastMessageTextRef.current = '';
    isLockedToUserAskRef.current = false;
    lockedUserMessageIdRef.current = null;
    setActiveImageFollowUps([]);
    setUploadedImages([]);
    setUploadedFiles([]);
    setTextQueue([]);
    capturedRefImagesRef.current = [];
    setError(null);
    setCompactView(true);
    setTimeout(() => {
      switchingConvRef.current = false;
    }, 300);
  };

  const togglePrivateChat = () => {
    if (isPrivateChatRef.current || isPrivateChat) {
      createNewConversation();
    } else {
      startPrivateChat();
    }
  };

  // Switch conversation
  const switchConversation = (convId) => {
    const conv = conversations.find((c) => c.id === convId);
    if (conv) {
      const nextPrivate = Boolean(conv.isPrivate || String(convId).startsWith('private_'));
      isPrivateChatRef.current = nextPrivate;
      setIsPrivateChat(nextPrivate);
      remoteTypewriterRef.current?.finishNow();
      deepernovaTtsService.stop();
      deepernovaTtsService.clearCache();
      playingMessageIdRef.current = null;
      setPlayingMessageId(null);
      streamingSeenIdsRef.current.clear();
      autoSpokenIdsRef.current.clear();
      if (autoVoiceTimerRef.current) {
        clearTimeout(autoVoiceTimerRef.current);
        autoVoiceTimerRef.current = null;
      }
      switchingConvRef.current = true;
      const convMsgs = conv.messages || [];
      const imageCount = convMsgs.reduce((sum, msg) => sum + (msg.images?.length || 0), 0);
      console.log(`[ChatBot] Switching to conversation "${conv.title}" (${convMsgs.length} messages, ${imageCount} images)`);

      setCurrentConversationId(convId);
      setMessages(convMsgs);
      currentConversationHistoryRef.current = convMsgs;
      lastSentPromptRef.current = '';
      lastSentUserMessageIdRef.current = null;
      lastSentUserInputTextRef.current = '';
      prevMessagesLengthRef.current = convMsgs.length;
      const lastMsg = convMsgs.length > 0 ? convMsgs[convMsgs.length - 1] : null;
      prevLastMessageTextRef.current = lastMsg ? (lastMsg.text || lastMsg.content || '') : '';

      setError(null);
      setCompactView(true);
      rememberConversationId(convId);
      isLockedToUserAskRef.current = false;
      lockedUserMessageIdRef.current = null;

      setTimeout(() => {
        switchingConvRef.current = false;
        scrollToBottom(true);
      }, 150);

      // Re-attach if this conversation has an active running server job
      const pendingMatch = readPendingJobsStorage().find(p => String(p.sessionId) === String(convId));
      if (pendingMatch && !activeJobSubscriptionsRef.current.has(pendingMatch.jobId) && typeof attachServerJobRef.current === 'function') {
        fetchServerChatJobSnapshot(pendingMatch.jobId).then((snap) => {
          if (snap?.id && ['queued', 'searching', 'thinking', 'streaming'].includes(snap.status)) {
            attachServerJobRef.current(snap.id, {
              sessionId: snap.sessionId,
              userMessageId: snap.userMessageId,
              assistantMessageId: snap.assistantMessageId,
              userPrompt: snap.userPrompt,
              isPrivateTurn: Boolean(snap.isPrivate),
              enableReasoning: isReasoningCapable ? isReasoningEnabled : false
            });
          } else if (snap?.id) {
            forgetPendingJob(snap.id);
          }
        }).catch(() => { });
      }
    }
  };

  const handleSearchResultClick = (conversationId, messageId) => {
    switchConversation(conversationId);
    setCompactView(false);
    setSidebarOpen(false);

    setTimeout(() => {
      const element = document.querySelector(`[data-msg-id="${messageId}"]`);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        element.classList.add('search-message-highlight');
        setTimeout(() => {
          element.classList.remove('search-message-highlight');
        }, 3000);
      }
    }, 400);
  };

  // Delete conversation
  const deleteConversation = async (convId) => {
    // Show confirmation dialog first
    setDeleteConfirmConvId(convId);
    setShowDeleteConfirm(true);
  };

  // Confirm and execute deletion
  const confirmDeleteConversation = async (convId) => {
    const apiBaseUrl = API_BASE_URL;

    // Show loading state
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId ? { ...c, isDeleting: true, isLoading: true } : c
      )
    );

    if (isAuthenticated && !isGuest) {
      try {
        const response = await fetch(`${apiBaseUrl}/api/conversations/${encodeURIComponent(convId)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'x-device-id': getDeviceId(),
          },
        });

        if (!response.ok && response.status !== 404 && response.status !== 401) {
          console.warn('Failed to delete conversation from backend:', response.status);
        }
      } catch (err) {
        console.warn('Error deleting conversation from backend (proceeding with local cleanup):', err);
      }
    }

    // Abort any running stream for this deleted conversation
    try {
      const activeCtrl = abortControllersMapRef.current.get(convId);
      if (activeCtrl) {
        activeCtrl.abort();
        abortControllersMapRef.current.delete(convId);
      }
    } catch { }

    // Permanently remove from localStorage / persistence cache so it NEVER comes back on reload
    try {
      ConversationPersistenceService.deleteConversation?.(convId);
      const storageKeys = ['deepernova_conversations', 'deepernova_guest_conversations', 'chat_conversations'];
      for (const sk of storageKeys) {
        const raw = localStorage.getItem(sk);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          localStorage.setItem(sk, JSON.stringify(parsed.filter((c) => c && c.id !== convId)));
        }
      }
    } catch { }

    // Remove from conversations list using functional update to avoid stale closures
    let nextFallbackId = null;
    let shouldCreateFresh = false;
    setConversations((prev) => {
      const remaining = (prev || []).filter((c) => c && c.id !== convId);
      if (currentConversationId === convId) {
        if (remaining.length > 0) {
          nextFallbackId = remaining[0].id;
        } else {
          shouldCreateFresh = true;
        }
      }
      return remaining;
    });

    // Show success feedback
    setCustomAlert({
      type: 'success',
      message: userLanguage === 'id' ? 'Riwayat percakapan berhasil dihapus' : 'Session deleted successfully'
    });

    // Switch to another conversation if current one was deleted
    if (currentConversationId === convId) {
      if (nextFallbackId) {
        switchConversation(nextFallbackId);
      } else if (shouldCreateFresh) {
        createNewConversation();
      }
    }

    // Close confirmation modal
    setShowDeleteConfirm(false);
    setDeleteConfirmConvId(null);
  };

  // Handle file upload and parsing directly on client-side (supports PDF, DOCX, XLSX, XLS, PPTX, CSV, JSON, TXT, Code, etc.)
  const handleFileUpload = async (e) => {
    const rawFiles = e?.target?.files || e?.files || (e instanceof File ? [e] : []);
    const files = Array.from(rawFiles);
    if (!files || files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      // Seamlessly route image files to vision image uploader
      if (file.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
        await handleImageUpload({ files: [file] });
        continue;
      }

      try {
        const { default: ClientFileParser } = await import('../services/clientFileParser');
        const parseResult = await ClientFileParser.parseFile(file);
        const content = parseResult.content;
        const sizeKB = parseResult.meta.sizeKB;
        const tokenEstimate = parseResult.meta.tokenEstimate;

        // Store in memory (skipped in Private Chat)
        if (!isPrivateSession(currentConversationId)) {
          memoryService.addMemory(
            {
              content: content,
              type: 'file_content',
              weight: 2
            },
            currentConversationId,
            userLanguage
          );
        }

        // Add to uploaded files list (keep in-memory rawFile for binary/.zip sandbox transfers)
        const newFile = {
          id: `file_${Date.now()}_${i}`,
          name: file.name,
          size: sizeKB,
          tokens: tokenEstimate,
          content: content,
          fileType: parseResult.fileType,
          rawFile: file
        };

        setUploadedFiles(prev => [...prev, newFile]);

        showAlert(
          userLanguage === 'id'
            ? `✅ "${file.name}" dibaca (${sizeKB}KB · ~${tokenEstimate} token)`
            : `✅ "${file.name}" read (${sizeKB}KB · ~${tokenEstimate} tokens)`,
          'success',
          3000
        );
      } catch (error) {
        console.error('Frontend file upload parse error:', error);
        showAlert(`❌ ${error?.message || 'Gagal membaca file'}`, 'error', 3500);
      }
    }

    if (e.target) {
      e.target.value = '';
    }
    if (window.fileUploadInput) {
      window.fileUploadInput.value = '';
    }
  };

  // Remove file from uploaded list
  const removeUploadedFile = (fileId) => {
    setUploadedFiles(prev => prev.filter(f => f.id !== fileId));
  };

  // Clear all uploaded files and images
  const clearAllAttachments = () => {
    setUploadedFiles([]);
    setUploadedImages([]);
  };

  const uploadImageToServer = async (file) => {
    const formData = new FormData();
    formData.append('image', file);
    const uploadUrl = `${apiBaseUrl}/api/vision/upload`;
    console.log('[ChatBot] Upload image to server:', uploadUrl, file.name, file.type, file.size);

    const response = await fetch(uploadUrl, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => null);
      console.error('[ChatBot] Image upload response error:', response.status, errorData);
      throw new Error(errorData?.error || `Upload failed: ${response.status}`);
    }

    return response.json();
  };

  // Handle image upload from file input or camera file object
  const handleImageUpload = async (e) => {
    const rawFiles = e?.target?.files || e?.files || (e instanceof File ? [e] : []);
    const files = Array.from(rawFiles);
    if (!files.length) return;

    for (const file of files) {
      try {
        // Validate image type
        const validImageTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
        if (!validImageTypes.includes(file.type)) {
          alert(userLanguage === 'id'
            ? '❌ Format gambar tidak didukung. Gunakan: JPG, PNG, WebP, GIF'
            : '❌ Image format not supported. Use: JPG, PNG, WebP, GIF');
          continue;
        }

        // Validate file size (max 10MB)
        if (file.size > 10 * 1024 * 1024) {
          alert(userLanguage === 'id'
            ? '❌ Gambar terlalu besar (max 10MB)'
            : '❌ Image too large (max 10MB)');
          continue;
        }

        const imageId = `img_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
        const reader = new FileReader();
        reader.onload = async (evt) => {
          const rawBase64 = evt.target.result;

          // Compress image to max 768x768 JPEG (80% quality) to avoid huge base64 payloads
          const compressImage = (dataUrl) => new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              const MAX = 768;
              let { width, height } = img;
              if (width > MAX || height > MAX) {
                if (width > height) { height = Math.round((height * MAX) / width); width = MAX; }
                else { width = Math.round((width * MAX) / height); height = MAX; }
              }
              const canvas = document.createElement('canvas');
              canvas.width = width;
              canvas.height = height;
              canvas.getContext('2d').drawImage(img, 0, 0, width, height);
              resolve(canvas.toDataURL('image/jpeg', 0.8));
            };
            img.onerror = () => resolve(dataUrl); // fallback original
            img.src = dataUrl;
          });

          const base64Data = await compressImage(rawBase64);
          console.log(`[ChatBot] Image compressed: ${Math.round(rawBase64.length / 1024)}KB -> ${Math.round(base64Data.length / 1024)}KB`);

          const newImage = {
            id: imageId,
            fileName: file.name,
            dataUrl: base64Data,
            publicUrl: null,
            status: 'uploading',
            analysis: null,
            error: null,
            followUpRemaining: 20,
          };

          setUploadedImages(prev => [...prev, newImage]);
          setAttachmentQueueMinimized(false);

          let gotPublicUrl = false;
          let uploadedUrl = null;
          try {
            const uploadResult = await uploadImageToServer(file);
            uploadedUrl = uploadResult?.url || null;
            setUploadedImages(prev => prev.map(img =>
              img.id === imageId
                ? { ...img, publicUrl: uploadedUrl, status: 'analyzed' }
                : img
            ));
            gotPublicUrl = Boolean(uploadedUrl);
          } catch (uploadError) {
            console.log('[ChatBot] Server upload offline — using compressed base64 dataUrl for vision:', uploadError.message);
            setUploadedImages(prev => prev.map(img =>
              img.id === imageId
                ? { ...img, status: 'analyzed', isLocal: true }
                : img
            ));
          }

          // Auto-save uploaded image to "Gambar Saya" (skipped in Private Chat)
          if (!isPrivateSession(currentConversationId)) {
            saveImageToGallery({
              id: imageId,
              prompt: `Unggahan: ${file.name}`,
              imageUrl: (gotPublicUrl && uploadedUrl) ? uploadedUrl : base64Data,
              type: 'uploaded',
              model: 'user-upload'
            }, isAuthenticated, user).catch(e => console.warn('[ChatBot] Auto-save uploaded image error:', e));
          }

          setCustomAlert({
            type: 'success',
            message: userLanguage === 'id'
              ? `📸 Gambar "${file.name}" siap${gotPublicUrl ? '' : ' (Mode Lokal)'}`
              : `📸 Image "${file.name}" ready${gotPublicUrl ? '' : ' (Local Mode)'}`,
            duration: 2000
          });
        };

        reader.readAsDataURL(file);
      } catch (error) {
        console.error('[ChatBot] Image upload error:', error);
        setCustomAlert({
          type: 'error',
          message: userLanguage === 'id' ? '❌ Error upload gambar' : '❌ Image upload error',
          duration: 3000
        });
      }
    }

    if (window.imageUploadInput) window.imageUploadInput.value = '';
    if (window.cameraCaptureInput) window.cameraCaptureInput.value = '';
  };

  // Remove uploaded image
  const removeUploadedImage = (imageId) => {
    setUploadedImages(prev => prev.filter(img => img.id !== imageId));
  };



  // Save/load uploaded images from localStorage safely
  useEffect(() => {
    if (!currentConversationId) return;

    // Save to localStorage safely without crashing UI
    const storageKey = `deepernova_images_${currentConversationId}`;
    if (uploadedImages.length > 0) {
      try {
        const lightImages = uploadedImages.map(img => {
          const { dataUrl, ...rest } = img;
          return {
            ...rest,
            dataUrl: (dataUrl && dataUrl.length < 2000000) ? dataUrl : null
          };
        });
        localStorage.setItem(storageKey, JSON.stringify(lightImages));
      } catch (err) {
        console.warn('[ChatBot] Prevented QuotaExceededError crash saving uploadedImages:', err.message);
      }
    } else {
      try {
        localStorage.removeItem(storageKey);
      } catch (_e) { }
    }
  }, [uploadedImages, currentConversationId]);

  useEffect(() => {
    if (!currentConversationId) return;

    const activeKey = `deepernova_active_images_${currentConversationId}`;
    if (activeImageFollowUps.length > 0) {
      try {
        localStorage.setItem(activeKey, JSON.stringify(activeImageFollowUps));
      } catch (err) {
        console.warn('[ChatBot] Prevented QuotaExceededError crash saving active followups:', err.message);
      }
    } else {
      try {
        localStorage.removeItem(activeKey);
      } catch (_e) { }
    }
  }, [activeImageFollowUps, currentConversationId]);

  // Load uploaded images from localStorage when conversation changes
  useEffect(() => {
    if (!currentConversationId) return;

    // Always clear ref-based image state when conversation changes to prevent cross-session leaks
    capturedRefImagesRef.current = [];

    const storageKey = `deepernova_images_${currentConversationId}`;
    const savedImages = localStorage.getItem(storageKey);
    if (savedImages) {
      try {
        const parsedImages = JSON.parse(savedImages);
        setUploadedImages(parsedImages);
      } catch (error) {
        console.error('[ChatBot] Error loading saved images:', error);
      }
    } else {
      setUploadedImages([]);
    }

    const activeKey = `deepernova_active_images_${currentConversationId}`;
    const savedActive = localStorage.getItem(activeKey);
    if (savedActive) {
      try {
        const parsedActive = JSON.parse(savedActive);
        setActiveImageFollowUps(Array.isArray(parsedActive) ? parsedActive : []);
      } catch (error) {
        console.error('[ChatBot] Error loading active image follow-ups:', error);
        setActiveImageFollowUps([]);
      }
    } else {
      setActiveImageFollowUps([]);
    }
  }, [currentConversationId]);

  useEffect(() => {
    if (uploadedFiles.length + uploadedImages.length > 0) {
      setAttachmentQueueMinimized(false);
    }
  }, [uploadedFiles.length, uploadedImages.length, currentConversationId]);

  // Handle customAlert auto-dismiss with fade-out animation
  const [dismissingAlert, setDismissingAlert] = useState(false);
  const alertTimeoutRef = useRef(null);



  // Helper to show error banner only when there are no background agent tasks running
  const showErrorBanner = (msg) => {
    if (backgroundAgentCountRef.current > 0 || isProcessingRef.current) {
      console.log('[ChatBot] Suppressed error banner because backend still processing:', msg);
      return;
    }
    setError(humanizeClientError(msg));
  };

  useEffect(() => {
    if (!customAlert || customAlert.duration === 0) return;

    // Clear any existing timeout
    if (alertTimeoutRef.current) clearTimeout(alertTimeoutRef.current);

    // Trigger fade-out after duration - allow 400ms for animation
    const dismissDelay = Math.max(customAlert.duration - 400, 0);
    alertTimeoutRef.current = setTimeout(() => {
      setDismissingAlert(true);
      // Clear after animation completes
      setTimeout(() => {
        setCustomAlert(null);
        setDismissingAlert(false);
      }, 400);
    }, dismissDelay);

    return () => {
      if (alertTimeoutRef.current) clearTimeout(alertTimeoutRef.current);
    };
  }, [customAlert]);

  const openHtmlEditor = (text) => {
    // Try to extract code blocks first (fenced code)
    const codeMatch = text.match(/```[\s\S]*?```/);
    if (codeMatch) {
      const codeContent = codeMatch[0]
        .replace(/^```\w*\n?/, '') // Remove opening fence and language
        .replace(/```$/, '');       // Remove closing fence
      setHtmlContent(codeContent);
      setHtmlFilename(`code-${Date.now()}.txt`);
      setShowHtmlEditor(true);
      return;
    }

    // Try to extract HTML from message
    const htmlMatch = text.match(/<html[^>]*>[\s\S]*<\/html>/i) ||
      text.match(/<body[^>]*>[\s\S]*<\/body>/i) ||
      text.match(/<div[^>]*>[\s\S]*<\/div>/i) ||
      text.match(/<!DOCTYPE[^>]*>[\s\S]*<\/html>/i);

    if (htmlMatch) {
      setHtmlContent(htmlMatch[0]);
      setHtmlFilename(`page-${Date.now()}.html`);
      setShowHtmlEditor(true);
    } else {
      alert(userLanguage === 'id'
        ? '❌ Tidak ada code/HTML ditemukan dalam pesan ini'
        : '❌ No code/HTML found in this message');
    }
  };

  // Download code/HTML file
  const _downloadHtmlFile = () => {
    if (!htmlContent.trim()) {
      alert(userLanguage === 'id' ? 'Code kosong' : 'Code is empty');
      return;
    }

    try {
      // Determine MIME type based on filename or content
      let mimeType = 'text/plain';
      if (htmlFilename.endsWith('.html') || htmlFilename.endsWith('.htm')) {
        mimeType = 'text/html';
      } else if (htmlFilename.endsWith('.js')) {
        mimeType = 'application/javascript';
      } else if (htmlFilename.endsWith('.json')) {
        mimeType = 'application/json';
      } else if (htmlFilename.endsWith('.css')) {
        mimeType = 'text/css';
      }

      downloadText(htmlContent, htmlFilename, mimeType);
      setShowHtmlEditor(false);
    } catch (error) {
      alert(`❌ ${error.message}`);
    }
  };

  // Update conversation title based on first message (only if not manually named)
  const _updateConversationTitle = (convId, newMessages) => {
    // Skip if conversation was already manually named
    if (manuallyNamedConversationsRef.current.has(convId)) {
      return;
    }

    if (newMessages.length > 0 && newMessages[0].sender === 'user') {
      const firstUserMsg = newMessages[0].text;
      const title = firstUserMsg.split('\n')[0].substring(0, 50);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? { ...c, title: title || 'Chat', updatedAt: new Date().toISOString() }
            : c
        )
      );
    }
  };

  // Generate/update chat room title using AI (strictly 2 words summarizing the latest topic)
  const generateChatTitle = async (convId) => {
    if (!convId) return;

    // Respect only explicit manual renames by the user
    if (manuallyNamedConversationsRef.current.has(convId)) {
      return;
    }

    const latestList = Array.isArray(conversationsRef.current) && conversationsRef.current.length > 0
      ? conversationsRef.current
      : conversations;
    const targetConv = latestList.find((c) => c.id === convId);
    const convMessages = (targetConv?.messages || []).filter((m) => m && (m.text || m.content));
    if (convMessages.length < 2) return;

    // Instant 2-word fallback from the latest user prompt
    const latestUserMsg = [...convMessages].reverse().find((m) => m.sender === 'user' || m.role === 'user');
    const rawUserLine = String(latestUserMsg?.text || latestUserMsg?.content || '').split('\n')[0].trim();
    const fallbackWords = rawUserLine.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    const fallbackTitle = fallbackWords.length > 0 ? fallbackWords.join(' ') : 'Chat Baru';

    try {
      const contextMessages = convMessages.slice(-2).map((m) => {
        const prefix = (m.sender === 'user' || m.role === 'user') ? 'User' : 'AI';
        return `${prefix}: ${String(m.text || m.content || '').slice(0, 140)}`;
      }).join('\n');

      const titlePrompt = userLanguage === 'en'
        ? `Summarize the LAST topic below into EXACTLY 2 words for a room name:\n\n${contextMessages}\n\nReply ONLY with 2 words. No punctuation, no quotes, no explanation.`
        : `Simpulkan BAHASAN TERAKHIR di bawah ini menjadi TEPAT 2 KATA saja untuk nama room agar user mudah ingat:\n\n${contextMessages}\n\nBalas HANYA 2 kata saja. Tanpa tanda kutip, tanpa titik, tanpa penjelasan.`;

      const response = await fetch(`${API_BASE_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          model: 'altern-flash-1.4',
          stream: false,
          messages: [{ role: 'user', content: titlePrompt }],
          temperature: 0.2,
          max_tokens: 12,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        let generatedTitle = data.choices?.[0]?.message?.content?.trim() || '';
        generatedTitle = generatedTitle
          .replace(/^["'`*#-]+|["'`*#-]+$/g, '')
          .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .join(' ');
        if (!generatedTitle) generatedTitle = fallbackTitle;

        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, title: generatedTitle, updatedAt: new Date().toISOString() } : c))
        );
      } else {
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, title: fallbackTitle, updatedAt: new Date().toISOString() } : c))
        );
      }
    } catch (error) {
      console.error('Failed to generate chat title:', error);
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, title: fallbackTitle, updatedAt: new Date().toISOString() } : c))
      );
    }
  };

  // Check if message is long (>10 chars AND >1 line)
  const _isLongMessage = (text) => {
    if (!text) return false;
    return text.length > 10 && text.split('\n').length > 1;
  };

  // Toggle message expand/collapse
  const _toggleExpandMessage = (messageId) => {
    setExpandedMessages((prev) => ({
      ...prev,
      [messageId]: !prev[messageId],
    }));
  };

  // Create a placeholder bot message immediately so the response feels faster
  const createBotPlaceholder = () => {
    const placeholderId = `bot_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const placeholderMessage = {
      id: placeholderId,
      text: '',
      sender: 'bot',
      timestamp: new Date(),
      isStreaming: true,
      isPlaceholder: true,
    };
    setMessages((prev) => [...prev, placeholderMessage]);
    setAnimatingMessages((prev) => ({ ...prev, [placeholderId]: true }));
    setIsScrolledUp(false);
    return placeholderId;
  };

  // Add AI message dengan animasi streaming
  const _addStreamingMessage = (text, existingMessageId = null) => {
    const messageId = existingMessageId || Date.now() + 1;
    const emptyMessage = {
      id: messageId,
      text: '',
      sender: 'bot',
      timestamp: new Date(),
      isStreaming: true,
    };

    if (!existingMessageId) {
      setMessages((prev) => [...prev, emptyMessage]);
    } else {
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === messageId ? { ...msg, ...emptyMessage } : msg
        )
      );
    }

    setAnimatingMessages((prev) => ({ ...prev, [messageId]: true }));
    setIsScrolledUp(false); // Hide scroll button

    // Don't scroll saat AI mulai menjawab - biarkan user scroll manual
    // Scroll hanya terjadi di finishStreaming setelah text selesai

    // Store references untuk stop
    currentMessageIdRef.current = messageId;
    currentTextRef.current = text;
    charIndexRef.current = 0;
    isPausedRef.current = false;
    setIsPaused(false);

    // Function untuk update text secara increment - exact AgentChat 32ms smooth cadence
    const updateStreamingText = () => {
      if (charIndexRef.current <= text.length) {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId
              ? { ...msg, text: text.substring(0, charIndexRef.current) }
              : msg
          )
        );
        const remaining = Math.max(0, text.length - charIndexRef.current);
        charIndexRef.current += Math.max(1, getSmoothTypingStep(remaining, false));
      } else {
        // Selesai streaming
        finishStreaming(messageId);
      }
    };

    const interval = setInterval(updateStreamingText, 18);
    streamingIntervalRef.current = interval;
  };

  // Handle long-press on message to show edit button (user messages only)
  const handleMessageLongPress = (messageId, messageText, isSenderUser) => {
    if (!isSenderUser) return; // Only allow editing user messages

    setEditingMessageId(messageId);
    setEditingMessageText(messageText);
  };

  // Clear long-press timeout on mouse up
  const handleMessageMouseUp = () => {
    if (editLongPressTimeoutRef.current) {
      clearTimeout(editLongPressTimeoutRef.current);
      editLongPressTimeoutRef.current = null;
    }
  };

  // Start long-press timer on mouse down
  const handleMessageMouseDown = (messageId, messageText, isSenderUser) => {
    if (!isSenderUser) return;

    editLongPressTimeoutRef.current = setTimeout(() => {
      handleMessageLongPress(messageId, messageText, isSenderUser);
    }, 500); // 500ms for long press
  };

  // Handle edit and resend — routes through the FULL handleSendMessage pipeline
  // so execution flags ([EXECUTE_SEARCH], [ACTIVATE_AGENT], [EXECUTE_IMAGE], memory, reminders, fallback)
  // always execute cleanly and never leave a blank AI response!
  const handleEditAndResend = async () => {
    const editedText = String(editingMessageText || '').trim();
    if (!editingMessageId || !editedText) {
      setEditingMessageId(null);
      setEditingMessageText('');
      return;
    }

    const editIndex = messages.findIndex(m => m.id === editingMessageId);
    if (editIndex === -1) {
      setEditingMessageId(null);
      setEditingMessageText('');
      return;
    }

    // Truncate messages to BEFORE the edited message (remove old turn + subsequent turns)
    const truncatedMessages = messages.slice(0, editIndex);

    // Clear edit modal immediately
    setEditingMessageId(null);
    setEditingMessageText('');
    setMessages(truncatedMessages);
    setCompactView(true);

    // Delegate directly to handleSendMessage with truncatedMessages as base history
    await handleSendMessage(null, editedText, truncatedMessages);
  };

  // Cancel edit
  const handleCancelEdit = () => {
    setEditingMessageId(null);
    setEditingMessageText('');
  };

  // Handle message feedback (like/dislike)
  const handleMessageFeedback = async (messageId, feedbackType) => {
    try {
      // Update local state
      setMessageFeedback((prev) => ({
        ...prev,
        [messageId]: prev[messageId] === feedbackType ? null : feedbackType,
      }));

      // Save to database
      if (isAuthenticated) {
        const response = await fetch(`${apiBaseUrl}/api/message-feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messageId,
            conversationId: currentConversationId,
            feedbackType: messageFeedback[messageId] === feedbackType ? null : feedbackType,
            userId: user?.id,
          }),
        });
        if (!response.ok) console.error('Failed to save feedback');
      }
    } catch (err) {
      console.error('Error saving feedback:', err);
    }
  };

  // Handle copy message text
  const handleCopyMessage = (text) => {
    navigator.clipboard.writeText(text).then(() => {
      showAlert(userLanguage === 'id' ? 'Teks disalin!' : 'Text copied!', 'success', 2000);
    }).catch(() => {
      showAlert(userLanguage === 'id' ? 'Gagal menyalin' : 'Failed to copy', 'error', 2000);
    });
  };

  /**
   * Helper to strip technical markdown, URLs, and code blocks for ultra-clean, natural speech
   */
  const cleanTextForTts = (raw) => {
    if (!raw) return '';
    return raw
      .replace(/<think[\s\S]*?<\/think>/gi, '')
      .replace(/<reasoning[\s\S]*?<\/reasoning>/gi, '')
      .replace(/<thought[\s\S]*?<\/thought>/gi, '')
      .replace(/<\/?(?:reasoning|thought|think|action_pill)\b[^>]*>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\[(?:FILE_DOWNLOAD_START|FILEDOWNLOADSTART):[\s\S]*?\]/gi, '')
      .replace(/\[(?:FILE_DOWNLOAD_END|FILEDOWNLOADEND)\]/gi, '')
      .replace(/\[(?:MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|REMINDER_REQUEST|NAVIGATE_UNIVERSE|EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH)[\s\S]*?\]/gi, '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[\d+\]/g, '')
      .replace(/https?:\/\/\S+/gi, 'tautan')
      .replace(/[#*_~>]/g, ' ')
      .replace(/&/g, ' dan ')
      .replace(/[<>{}\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  /**
   * Handle TTS play/stop for a message with zero latency and natural voice
   */
  const handleTtsToggle = async (message, options = {}) => {
    const { forcePlay = false } = options;
    try {
      deepernovaTtsService.unlockAudio();

      // If already playing this message, stop it (manual toggle only)
      if (!forcePlay && playingMessageIdRef.current === message.id) {
        deepernovaTtsService.stop();
        playingMessageIdRef.current = null;
        setPlayingMessageId(null);
        return;
      }

      // Stop any currently playing audio unconditionally
      deepernovaTtsService.stop();
      deepernovaTtsService.clearCache();

      setTtsLoading(message.id);

      // Always resolve the FRESHEST version of this message from state (avoids stale closures)
      const freshMsg = (messagesRef.current || []).find(m => m.id === message.id);
      const rawText = (freshMsg && (freshMsg.text || freshMsg.content)) || message.text || message.content || '';
      const textForSpeech = cleanTextForTts(rawText);
      console.log('[TTS] Speaking message', message.id, '→', textForSpeech.substring(0, 80));

      if (!textForSpeech) {
        setTtsLoading(null);
        showAlert(
          userLanguage === 'id'
            ? 'Tidak ada teks utama untuk dibaca.'
            : 'No main text available to speak.',
          'warning',
          2500
        );
        return;
      }

      // High-Speed Streaming TTS: starts speaking instantly via audio stream (~200-300ms)
      playingMessageIdRef.current = message.id;
      setPlayingMessageId(message.id);

      const onDone = () => {
        if (playingMessageIdRef.current === message.id) playingMessageIdRef.current = null;
        setPlayingMessageId(prev => (prev === message.id ? null : prev));
        setTtsLoading(null);
      };

      const onStarted = () => {
        setTtsLoading(null);
      };

      deepernovaTtsService.speakStream(
        textForSpeech,
        null,
        onStarted,
        onDone,
        () => {
          onDone();
        }
      );
    } catch (error) {
      if (error?.name === 'AbortError') return;
      console.error('[ChatBot] TTS Error:', error);
      setTtsLoading(null);
      setPlayingMessageId(null);
      showAlert(
        userLanguage === 'id'
          ? 'Gagal memutar audio: ' + (error?.message || 'Error audio')
          : 'Failed to play audio: ' + (error?.message || 'Audio error'),
        'error',
        3000
      );
    }
  };

  /**
   * Global Auto-Voice Toggle:
   * When ON: Automatically speaks all latest AI responses with low latency
   * When OFF: Silent
   */
  const handleToggleAutoVoice = () => {
    deepernovaTtsService.unlockAudio();
    const nextState = !isAutoVoiceEnabled;
    setIsAutoVoiceEnabled(nextState);
    isAutoVoiceEnabledRef.current = nextState;
    try {
      localStorage.setItem('deepernova_auto_voice', String(nextState));
    } catch (_) { }

    if (nextState) {
      showAlert(
        userLanguage === 'id'
          ? '🔊 Mode Suara Aktif: Setiap respon AI baru akan otomatis dibaca'
          : '🔊 Auto-Voice ON: New AI responses will be read aloud',
        'success',
        2500
      );
    } else {
      deepernovaTtsService.stop();
      playingMessageIdRef.current = null;
      setPlayingMessageId(null);
      if (autoVoiceTimerRef.current) {
        clearTimeout(autoVoiceTimerRef.current);
        autoVoiceTimerRef.current = null;
      }
      showAlert(
        userLanguage === 'id'
          ? '🔇 Mode Senyap: Respon AI hening'
          : '🔇 Silent Mode: AI responses silent',
        'info',
        2000
      );
    }
  };

  // 🎙️ AUTO-VOICE ENGINE
  // Watches messages: any bot message that was seen streaming in this session and is now
  // finished gets spoken exactly once, using its FINAL text (never stale/old answers).
  const handleTtsToggleRef = useRef(handleTtsToggle);
  handleTtsToggleRef.current = handleTtsToggle;
  const streamingSeenIdsRef = useRef(new Set());
  const autoSpokenIdsRef = useRef(new Set());
  const autoVoiceTimerRef = useRef(null);

  useEffect(() => {
    const list = messages || [];
    let candidate = null;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.sender === 'bot' || m.role === 'assistant') {
        candidate = m;
        break;
      }
    }
    if (!candidate) return;

    const isBusy = candidate.isStreaming || candidate.isThinking || candidate.isSearching ||
      candidate.isReasoning || candidate.isRecallingMemory || candidate.isImageGenerating;

    if (isBusy) {
      streamingSeenIdsRef.current.add(candidate.id);
      if (autoVoiceTimerRef.current) {
        clearTimeout(autoVoiceTimerRef.current);
        autoVoiceTimerRef.current = null;
      }
      return;
    }

    const text = (candidate.text || candidate.content || '').trim();
    if (!isAutoVoiceEnabledRef.current) return;
    if (!streamingSeenIdsRef.current.has(candidate.id)) return; // skip loaded history
    if (autoSpokenIdsRef.current.has(candidate.id)) return;
    if (!text || /\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):/i.test(text)) return;

    // Small debounce so follow-up updates (search/memory/finalization) settle first
    if (autoVoiceTimerRef.current) clearTimeout(autoVoiceTimerRef.current);
    const targetId = candidate.id;
    autoVoiceTimerRef.current = setTimeout(() => {
      autoVoiceTimerRef.current = null;
      const fresh = (messagesRef.current || []).find(m => m.id === targetId);
      if (!fresh || fresh.isStreaming || !isAutoVoiceEnabledRef.current) return;
      if (autoSpokenIdsRef.current.has(targetId)) return;
      autoSpokenIdsRef.current.add(targetId);
      handleTtsToggleRef.current(fresh, { forcePlay: true });
    }, 350);
  }, [messages]);

  // Handle stop streaming
  const handleStopStreaming = () => {
    isUserStoppedRef.current = true;
    isSearchAbortedRef.current = true;
    isRecallAbortedRef.current = true;
    setIsSendGenerating(false);
    isSendGeneratingRef.current = false;
    setLoading(false);
    setConvLoading(false);

    // Clear any scheduled auto-retry timeouts immediately
    if (autoRetryTimeoutRef.current) {
      clearTimeout(autoRetryTimeoutRef.current);
      autoRetryTimeoutRef.current = null;
    }
    autoRetryCountRef.current = 0;
    partialMessageIdRef.current = null;

    // Abort every active stream controller so X always stops generation no matter what
    abortControllersMapRef.current.forEach((controller) => {
      try {
        controller.abort();
      } catch (err) {
        console.debug('Abort controller error:', err);
      }
    });
    abortControllersMapRef.current.clear();

    // Fallback for global ref (for backward compatibility)
    if (abortControllerRef.current) {
      try {
        abortControllerRef.current.abort();
      } catch (err) {
        console.debug('Abort fallback error:', err);
      }
      abortControllerRef.current = null;
    }

    // Abort all active background job subscribers cleanly
    activeJobSubscriptionsRef.current.forEach((entry, jId) => {
      try {
        entry?.controller?.abort();
      } catch (_) { }
      forgetPendingJob(jId);
    });
    activeJobSubscriptionsRef.current.clear();

    // Explicitly notify server and Python backend to kill GPU token generation instantly
    const stopBody = JSON.stringify({
      sessionId: currentConversationIdRef.current || currentConversationId || null,
      deviceId: getDeviceId()
    });
    const stopUrls = [
      '/api/chat/stop',
      `${API_BASE_URL || ''}/api/chat/stop`,
      'http://localhost:3001/api/chat/stop',
      'http://127.0.0.1:8000/v1/chat/stop'
    ];
    Array.from(new Set(stopUrls)).forEach(url => {
      try {
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: stopBody,
          keepalive: true
        }).catch(() => { });
      } catch (_e) { }
    });

    if (streamingIntervalRef.current) {
      clearInterval(streamingIntervalRef.current);
      streamingIntervalRef.current = null;
    }
    if (smoothStreamTimerRef.current) {
      clearInterval(smoothStreamTimerRef.current);
      smoothStreamTimerRef.current = null;
    }
    if (statusUpdateIntervalRef.current) {
      clearInterval(statusUpdateIntervalRef.current);
      statusUpdateIntervalRef.current = null;
    }
    clearLoadingPhaseTimers();
    if (timeoutInternetCheckRef.current) {
      clearTimeout(timeoutInternetCheckRef.current);
      timeoutInternetCheckRef.current = null;
    }

    if (typingTimerRef.current) {
      clearInterval(typingTimerRef.current);
      typingTimerRef.current = null;
    }

    // Immediately stop streaming flag on all active messages
    const targetMsgId = currentMessageIdRef.current;
    setMessages((prev) =>
      prev.map((msg) =>
        msg.isStreaming || msg.isThinking || msg.isSearching || msg.isRecallingMemory || msg.isImageGenerating || msg.subAgentData?.status === 'running' || (targetMsgId && msg.id === targetMsgId)
          ? {
            ...msg,
            isStreaming: false,
            isThinking: false,
            isReasoning: false,
            isReasoningComplete: true,
            isSearching: false,
            isRecallingMemory: false,
            isImageGenerating: false,
            subAgentData:
              msg.subAgentData?.status === 'running'
                ? { ...msg.subAgentData, status: 'aborted' }
                : msg.subAgentData,
          }
          : msg
      )
    );
    if (targetMsgId) {
      setAnimatingMessages((prev) => ({ ...prev, [targetMsgId]: false }));
    }

    setLoadingStatusMsg('Generasi dihentikan');
    streamingStartTimeRef.current = null;
    isPausedRef.current = false;
    setIsPaused(false);

    // IMMEDIATELY clear ALL generation state — no flicker, no delay, no retries
    setIsSendGenerating(false);
    isSendGeneratingRef.current = false;
    setConvLoading(false);
    setLoading(false);
    setLoadingPhase(null);
    isProcessingRef.current = false;
    currentMessageIdRef.current = null;
  };


  const latestFormatHandlersRef = useRef(null);
  latestFormatHandlersRef.current = {
    setQuizSelections,
    setQuizSubmitted,
    onNavigate,
    openHtmlEditor: (code, filename) => {
      setHtmlContent(code);
      setHtmlFilename(filename);
      setShowHtmlEditor(true);
    },
    showAlert,
    setEnlargedImage,
    setShowImageModal,
    setMessages,
    saveImageToGallery,
    downloadImageDirectly,
    onSelectSuggestion: (cleanLine) => {
      setInputValue(cleanLine);
      setTimeout(() => {
        const sendBtn = document.querySelector('.send-btn');
        if (sendBtn && !sendBtn.disabled) sendBtn.click();
      }, 80);
    },
  };

  const stableFormatHandlers = useMemo(() => ({
    setQuizSelections: (...args) => latestFormatHandlersRef.current.setQuizSelections(...args),
    setQuizSubmitted: (...args) => latestFormatHandlersRef.current.setQuizSubmitted(...args),
    onNavigate: (...args) => latestFormatHandlersRef.current.onNavigate?.(...args),
    openHtmlEditor: (...args) => latestFormatHandlersRef.current.openHtmlEditor(...args),
    showAlert: (...args) => latestFormatHandlersRef.current.showAlert(...args),
    setEnlargedImage: (...args) => latestFormatHandlersRef.current.setEnlargedImage(...args),
    setShowImageModal: (...args) => latestFormatHandlersRef.current.setShowImageModal(...args),
    setMessages: (...args) => latestFormatHandlersRef.current.setMessages(...args),
    saveImageToGallery: (...args) => latestFormatHandlersRef.current.saveImageToGallery(...args),
    downloadImageDirectly: (...args) => latestFormatHandlersRef.current.downloadImageDirectly(...args),
    onSelectSuggestion: (...args) => latestFormatHandlersRef.current.onSelectSuggestion(...args),
  }), []);

  const formatMessageText = (text, isStreaming = false, messageId = null) => {
    const msgObj = messageId ? messages.find((m) => m.id === messageId) : null;
    return formatMessageContent({
      text,
      isStreaming,
      messageId,
      message: msgObj,
      userLanguage,
      quizSelections: messageId ? quizSelections[messageId] : undefined,
      quizSubmitted: messageId ? quizSubmitted[messageId] : undefined,
      handlers: stableFormatHandlers,
    });
  };


  // Helper to accurately locate where the last user ask bubble should sit (locked at top)
  const getLastUserMessageTargetTop = (container) => {
    try {
      if (!container) return null;
      const userMessages = container.querySelectorAll('.message.user');
      if (!userMessages || userMessages.length === 0) return null;

      let targetUserMsg = null;
      const targetId = lockedUserMessageIdRef.current || lastSentUserMessageIdRef.current;
      if (targetId) {
        targetUserMsg = container.querySelector(`[data-msg-id="${targetId}"]`);
      }
      // If targetId was specified but not found in DOM yet, fallback to the last user message
      if (!targetUserMsg) {
        targetUserMsg = userMessages[userMessages.length - 1];
      }
      if (!targetUserMsg) return null;

      const containerRect = container.getBoundingClientRect();
      const userBubble = targetUserMsg.querySelector('.message-content') || targetUserMsg.querySelector('.user-bubble-wrapper') || targetUserMsg;
      if (!userBubble) return null;
      const bubbleRect = userBubble.getBoundingClientRect();

      // Position the user ask bubble cleanly at the very top (accounting for overlay header on mobile)
      const topClearance = window.innerWidth <= 768 ? 72 : 10;
      const targetTop = container.scrollTop + (bubbleRect.top - containerRect.top) - topClearance;
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);

      return Math.max(0, Math.min(targetTop, maxScroll));
    } catch (_e) {
      return null;
    }
  };

  // Dynamically size .chat-generating-spacer = Math.max(0, availableViewport - lastTurnHeight)
  // so:
  // 1) During searching/generating OR when the AI answer is short, the latest user ask bubble stays cleanly anchored at the top.
  // 2) Scrolling up and back down to the bottom NEVER goes offside into blank white space (exact 1-screen stop for short answers, 0px spacer for long answers).
  const syncDynamicBottomSpacer = useCallback(() => {
    try {
      const container = document.querySelector('.messages-container');
      if (!container) return;
      const spacer = container.querySelector('.chat-generating-spacer');
      if (!spacer) return;

      const userMessages = container.querySelectorAll('.message.user');
      if (!userMessages || userMessages.length === 0) {
        spacer.style.height = '0px';
        spacer.style.minHeight = '0px';
        return;
      }

      const lastUserMsg = userMessages[userMessages.length - 1];
      const topClearance = window.innerWidth <= 768 ? 72 : 10;

      // If this is the very first message at the top of a fresh chat (nothing above to scroll past),
      // no extra bottom spacer is needed—keeps scrollbar clean with zero offside.
      const containerRect = container.getBoundingClientRect();
      const userRect = lastUserMsg.getBoundingClientRect();
      const userContentTop = container.scrollTop + (userRect.top - containerRect.top);
      if (userMessages.length === 1 && userContentTop <= topClearance + 32) {
        spacer.style.height = '0px';
        spacer.style.minHeight = '0px';
        return;
      }

      const spacerRect = spacer.getBoundingClientRect();
      const turnHeight = Math.max(0, spacerRect.top - userRect.top);
      const cs = window.getComputedStyle(container);
      const padBottom = parseFloat(cs.paddingBottom) || 0;
      const availableHeight = Math.max(0, container.clientHeight - topClearance - padBottom);
      const targetSpacer = Math.max(0, Math.floor(availableHeight - turnHeight));

      const px = `${targetSpacer}px`;
      if (spacer.style.height !== px) {
        spacer.style.height = px;
        spacer.style.minHeight = px;
      }
    } catch (_e) { }
  }, []);

  // Keep dynamic bottom spacer continuously synced as searching bubbles, streaming text, or viewport height changes
  useEffect(() => {
    if (messages.length === 0) return;
    let rafId = null;
    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncDynamicBottomSpacer();
      });
    };

    scheduleSync();

    const container = document.querySelector('.messages-container');
    let ro = null;
    let mo = null;
    if (container && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleSync);
      ro.observe(container);
      // Observe the last few children (last user bubble, searching/loading row, last bot answer)
      const children = container.children;
      for (let i = Math.max(0, children.length - 4); i < children.length; i++) {
        if (!children[i].classList?.contains('chat-generating-spacer')) {
          ro.observe(children[i]);
        }
      }
    }
    if (container && typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(scheduleSync);
      mo.observe(container, { childList: true, subtree: true });
    }
    window.addEventListener('resize', scheduleSync);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', scheduleSync);
    }

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
      if (mo) mo.disconnect();
      window.removeEventListener('resize', scheduleSync);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', scheduleSync);
      }
    };
  }, [messages.length, isGenerating, loading, currentConversationId, syncDynamicBottomSpacer]);

  // Rock-solid lock: keeps user ask bubble anchored cleanly at the top
  const lockUserAskToTop = (isImmediate = false) => {
    if (holdScrollRef.current) return;
    const el = document.querySelector('.messages-container');
    if (!el) return;

    syncDynamicBottomSpacer();
    const target = getLastUserMessageTargetTop(el);
    if (target === null || isNaN(target)) return;

    const diff = Math.abs(el.scrollTop - target);
    if (diff < 0.75) return; // Already precisely positioned, zero movement!

    if (isImmediate) {
      stopGlide();
      programmaticScrollRef.current = true;
      el.scrollTop = target;
    } else {
      glideToTarget(target);
    }
  };

  // Ultra-silky frame-independent glide engine with smooth exponential braking ("ngerem")
  const glideToTarget = (targetScrollTop) => {
    const scrollElement = document.querySelector('.messages-container');
    if (!scrollElement || targetScrollTop === null || targetScrollTop === undefined) return;

    const maxScroll = Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);
    const clampedTarget = Math.max(0, Math.min(targetScrollTop, maxScroll));
    targetScrollTopRef.current = clampedTarget;

    if (lazyScrollAnimRef.current) return;

    let lastTime = performance.now();
    const startTime = lastTime;
    let prevPos = scrollElement.scrollTop;

    const animateGlide = (currentTime) => {
      const el = document.querySelector('.messages-container');
      if (!el || targetScrollTopRef.current === null) {
        stopGlide();
        return;
      }

      // Hard safety guard: stop after 900ms to guarantee scroll container is never locked
      if (currentTime - startTime > 900) {
        stopGlide();
        return;
      }

      const dt = Math.min((currentTime - lastTime) / 1000, 0.05); // in seconds, capped at 50ms
      lastTime = currentTime;

      const current = el.scrollTop;
      const effectiveMax = Math.max(0, el.scrollHeight - el.clientHeight);
      const target = Math.max(0, Math.min(targetScrollTopRef.current, effectiveMax));
      const diff = target - current;

      // When difference is tiny or position is stuck at container boundary, stop completely
      if (Math.abs(diff) < 1.5 || (Math.abs(current - prevPos) < 0.2 && Math.abs(diff) < 8)) {
        el.scrollTop = target;
        stopGlide();
        return;
      }
      prevPos = current;

      const decay = 1 - Math.exp(-8.0 * dt);
      const step = diff * decay;

      programmaticScrollRef.current = true;
      el.scrollTop = current + step;

      lazyScrollAnimRef.current = requestAnimationFrame(animateGlide);
    };

    lazyScrollAnimRef.current = requestAnimationFrame(animateGlide);
  };

  // Scroll so the user message locks firmly to the top of the chat area
  const scrollToUserMessage = (isImmediate = false) => {
    holdScrollRef.current = false;
    isLockedToUserAskRef.current = true;
    const scrollElement = document.querySelector('.messages-container');
    if (!scrollElement) return;

    stopGlide();

    const doScroll = () => {
      if (holdScrollRef.current || !isLockedToUserAskRef.current) return;
      lockUserAskToTop(isImmediate);
    };

    doScroll();
    requestAnimationFrame(doScroll);
    setTimeout(doScroll, 30);
    setTimeout(doScroll, 80);
    setTimeout(doScroll, 180);
    setTimeout(doScroll, 350);
    setTimeout(doScroll, 600);
    setTimeout(doScroll, 1000);
  };

  // Auto-focus latest user ask: when user sends chat and response begins generating,
  // glide user bubble smoothly up to the top so user focus is 100% on the latest generation!
  useEffect(() => {
    try {
      if (!messages || messages.length === 0) return;
      const lastMsg = messages[messages.length - 1];
      const prevMsg = messages.length > 1 ? messages[messages.length - 2] : null;

      const latestUserMsg = lastMsg?.sender === 'user' ? lastMsg : (prevMsg?.sender === 'user' ? prevMsg : null);
      if (!latestUserMsg || !latestUserMsg.id) return;

      if (isGenerating && lastProcessedUserMsgIdRef.current !== latestUserMsg.id) {
        lastProcessedUserMsgIdRef.current = latestUserMsg.id;
        lockedUserMessageIdRef.current = latestUserMsg.id;
        isLockedToUserAskRef.current = true;
        holdScrollRef.current = false;
        scrollToUserMessage(false);
      }
    } catch (err) {
      console.warn('[ChatBot] Auto-focus user ask error:', err);
    }
  }, [messages, isGenerating]);

  // When generating finishes, keep viewport 100% STILL — NEVER jump to bottom or yank the user's reading position!
  const prevIsGeneratingRef = useRef(false);
  useEffect(() => {
    try {
      if (prevIsGeneratingRef.current && !isGenerating) {
        isLockedToUserAskRef.current = false;
        lockedUserMessageIdRef.current = null;
        stopGlide();
      }
      prevIsGeneratingRef.current = isGenerating;
    } catch (_err) {
      // safe guard
    }
  }, [isGenerating]);

  // Auto-scroll logic during streaming is removed as requested by user.
  // The viewport stays peacefully anchored at the user message, with ample space for AI response.
  const smoothAutoScroll = (_force = false) => {
    // Intentionally no-op to keep chat viewport stable and prevent continuous jitter while generating
  };

  const scrollToBottom = (isImmediate = false) => {
    holdScrollRef.current = false;

    const scrollElement = document.querySelector('.messages-container');
    if (!scrollElement) return;

    stopGlide();

    // Prioritize targeting the last message element to avoid overshooting into bottom padding / spacers
    const allMessages = scrollElement.querySelectorAll('.message');
    if (allMessages && allMessages.length > 0) {
      const lastMsg = allMessages[allMessages.length - 1];
      const containerRect = scrollElement.getBoundingClientRect();
      const msgRect = lastMsg.getBoundingClientRect();

      // Position bottom of last message ~110px above container bottom (clearing bottom input bar)
      const targetScroll = scrollElement.scrollTop + (msgRect.bottom - containerRect.bottom) + 110;
      const maxScroll = Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);
      const clampedScroll = Math.max(0, Math.min(targetScroll, maxScroll));

      if (isImmediate) {
        scrollElement.scrollTop = clampedScroll;
      } else {
        glideToTarget(clampedScroll);
      }
      return;
    }

    const maxScroll = Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);
    if (isImmediate) {
      scrollElement.scrollTop = maxScroll;
    } else {
      glideToTarget(maxScroll);
    }
  };

  // Handle scroll to bottom button click
  const handleScrollToBottomClick = () => {
    // User explicitly requested bottom — clear hold, release lock, and perform scroll
    holdScrollRef.current = false;
    isLockedToUserAskRef.current = false;
    lockedUserMessageIdRef.current = null;
    try {
      const scrollEl = document.querySelector('.messages-container');
      if (scrollEl) scrollEl.classList.remove('prefill-space');
    } catch (_e) {
      // ignore
    }
    scrollToBottom(false);
    setIsScrolledUp(false);
  };

  // Handle show previous messages button
  const handleShowPreviousMessages = () => {
    // Disable compact view to show all messages
    setCompactView(false);
    // Scroll to bottom to show the latest chat
    setTimeout(() => {
      scrollToBottom(true);
    }, 100);
  };


  // Remember active conversation ID and trigger one-time AI title generation after first exchange
  useEffect(() => {
    if (!currentConversationId) return;
    const isAnyStreaming = messages.some((m) => m && (m.isStreaming || m.isThinking || m.isSearching));
    if (isAnyStreaming) return;

    rememberConversationId(currentConversationId);
    if (messages.length === 2 && !aiTitledConversationsRef.current.has(currentConversationId)) {
      const titleConvId = currentConversationId;
      setTimeout(() => {
        if (titleConvId) {
          generateChatTitle(titleConvId);
        }
      }, 300);
    }
  }, [messages, currentConversationId]);


  // Close input menu (+ attachment menu), model menu, and floating menu when clicking or tapping outside
  useEffect(() => {
    if (!showInputMenu && !showModelMenu && !showFloatingMenu && !showSidebarMoreMenu && !showSidebarProfileMenu) return;

    const handleClickOutside = (e) => {
      if (showInputMenu) {
        if (
          !e.target.closest('.file-menu-container') &&
          !e.target.closest('.file-menu-dropdown') &&
          !e.target.closest('[data-composer-portal="true"]')
        ) {
          setShowInputMenu(false);
        }
      }

      if (showModelMenu) {
        const modelSelectorWrapper = document.querySelector('.claude-model-selector-wrapper');
        if (modelSelectorWrapper && !modelSelectorWrapper.contains(e.target) && !e.target.closest('.claude-model-dropdown')) {
          setShowModelMenu(false);
        }
      }

      if (showFloatingMenu) {
        const floatingMenu = document.querySelector('.floating-menu');
        const floatingBtn = document.querySelector('.floating-add-btn');
        if (
          floatingMenu &&
          !floatingMenu.contains(e.target) &&
          (!floatingBtn || !floatingBtn.contains(e.target))
        ) {
          setShowFloatingMenu(false);
        }
      }

      if (showSidebarMoreMenu) {
        const moreWrapper = document.querySelector('.meta-more-wrapper');
        if (moreWrapper && !moreWrapper.contains(e.target)) {
          setShowSidebarMoreMenu(false);
        }
      }

      if (showSidebarProfileMenu) {
        const profileFooter = document.querySelector('.meta-sidebar-footer');
        if (profileFooter && !profileFooter.contains(e.target)) {
          setShowSidebarProfileMenu(false);
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [showInputMenu, showModelMenu, showFloatingMenu, showSidebarMoreMenu, showSidebarProfileMenu]);

  // ==================== SOURCE MANAGEMENT ====================
  /**
   * Load sources for current conversation from backend
   */
  const loadSourcesForConversation = async (conversationId) => {
    try {
      if (!conversationId) return;

      const response = await fetch(`${apiBaseUrl}/api/sources/${encodeURIComponent(conversationId)}`, {
        credentials: 'include',
        headers: { 'x-device-id': getDeviceId() }
      });
      const data = await response.json();

      if (data.success && data.sources) {
        setCurrentSources(data.sources);
      }
    } catch (error) {
      console.error('Error loading sources:', error);
    }
  };

  /**
   * Show sources modal for current conversation
   */
  const handleShowSources = async () => {
    if (!currentConversationId) return;
    await loadSourcesForConversation(currentConversationId);
    setShowSourcesModal(true);
  };

  /**
   * View source details when clicked
   */
  const handleViewSourceDetail = (source) => {
    setSelectedSource(source);
  };

  /**
   * Open source URL in new tab
   */
  const handleOpenSource = (url) => {
    if (url && url.startsWith('http')) {
      window.open(url, '_blank');
    }
  };

  /**
   * Get icon for source type
   */
  const getSourceIcon = (type) => {
    const iconMap = {
      'finance_data': '💰',
      'crypto_data': '₿',
      'stock_data': '📈',
      'macro_data': '📊',
      'web_search': '🔍',
      'news': '📰',
      'economic': '💹'
    };
    return iconMap[type] || '📚';
  };

  /**
   * Generate answer from found sources
   */
  const handleGenerateAnswerFromSources = async (userQuery) => {
    if (!userQuery) return;

    // Build sources context
    const sourcesContext = foundSources.map((s, i) =>
      `[Sumber ${i + 1}] ${s.title}\n${s.description}\nURL: ${s.url}\nSumber: ${s.source}`
    ).join('\n\n');

    const fullQuery = `Berdasarkan sumber-sumber berikut yang telah ditemukan, berikan jawaban untuk pertanyaan: "${userQuery}"\n\nSOURCES:\n${sourcesContext}`;

    // Clear sources panel
    setShowFoundSourcesPanel(false);
    setFoundSources([]);
    // setIsWaitingForAnswer(false); - removed unused setter

    // Add user message to display
    const userMessage = {
      id: Date.now(),
      text: userQuery,
      sender: 'user',
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setCompactView(true);
    // Store the last sent prompt for restore-on-stop functionality
    lastSentPromptRef.current = userQuery;
    lastSentUserMessageIdRef.current = userMessage.id;
    setInputValue('');

    // Create placeholder for bot response
    const placeholderId = `bot_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const botMessage = {
      id: placeholderId,
      text: '',
      sender: 'bot',
      timestamp: new Date(),
      isStreaming: true,
    };
    setMessages((prev) => [...prev, botMessage]);

    try {
      setConvLoading(true);
      const response = await sendMessageToGrok(
        fullQuery,
        [...messages, userMessage],
        userLanguage,
        currentConversationId,
        selectedPersonality,
        new AbortController(),
        selectedModel,
        isAuthenticated,
        isGuest,
        userName || user?.name
      );

      let fullText = '';
      let displayedText = '';
      let streamFinished = false;
      currentStreamingTextRef.current = '';

      let streamUsage = null; // Will hold real API usage data

      const startTypingAnimation = () => {
        if (typingTimerRef.current) return;
        typingTimerRef.current = setInterval(() => {
          if (displayedText.length < fullText.length) {
            const diff = fullText.length - displayedText.length;
            const step = getSmoothTypingStep(diff, streamFinished, displayedText.length, fullText.length);
            displayedText += fullText.substr(displayedText.length, step);
            currentStreamingTextRef.current = displayedText;

            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === placeholderId
                  ? { ...msg, text: sanitizeStreamingText(displayedText), isStreaming: true, isThinking: false }
                  : msg
              )
            );
          } else if (streamFinished) {
            clearInterval(typingTimerRef.current);
            typingTimerRef.current = null;
            finishStreaming(placeholderId, fullText, streamUsage);
          }
        }, 20);
      };

      const streamResult = await processStreamingResponse(
        response,
        (chunk) => {
          const textChunk = typeof chunk === 'object' ? (chunk.type === 'content' ? chunk.content : '') : (typeof chunk === 'string' ? chunk : '');
          if (textChunk) {
            fullText += textChunk;
            currentStreamingTextRef.current = fullText;
            startTypingAnimation();
          }
        }
      );
      streamUsage = streamResult?.usage || null;

      streamFinished = true;
      startTypingAnimation();

      let sourcesWaitCount = 0;
      while ((displayedText.length < fullText.length || typingTimerRef.current !== null) && sourcesWaitCount < 2500) {
        sourcesWaitCount++;
        await new Promise(resolve => setTimeout(resolve, 14));
      }

      finishStreaming(placeholderId, fullText, streamUsage);
      setConvLoading(false);
    } catch (err) {
      setConvLoading(false);
      if (err.isTokenLimitError) {
        setTokenUsage({
          usedTokens: err.usedTokens || MAX_TOKEN_LIMIT,
          resetTime: err.resetTime || (Date.now() + TOKEN_RESET_HOURS * 60 * 60 * 1000)
        });
        showAlert(
          userLanguage === 'id'
            ? `⚠️ Batas token IP (${MAX_TOKEN_LIMIT.toLocaleString('id-ID')}) tercapai! Input terkunci selama 4 jam.`
            : `⚠️ IP Token limit (${MAX_TOKEN_LIMIT.toLocaleString('en-US')}) reached! Input locked for 4 hours.`,
          'error',
          6000
        );
      } else if (err.name !== 'AbortError') {
        showErrorBanner(`Error: ${err.message}`);
      }
    }
  };

  /**
   * Handle inline image generation in chat
   * Generates image and displays it in chat format
   */
  const handleInlineImageGeneration = async (imageRequest, userMessage, imagesToUseParam = null) => {
    // Check token limit before image generation
    if (isTokenUsageLimited()) {
      showAlert(
        userLanguage === 'id'
          ? `⚠️ Limit token ${MAX_TOKEN_LIMIT.toLocaleString('id-ID')} telah tercapai. Penggunaan token akan di-reset dalam ${countdownText || '4 jam'}.`
          : `⚠️ Token limit ${MAX_TOKEN_LIMIT.toLocaleString('en-US')} reached. Token usage will reset in ${countdownText || '4 hours'}.`,
        'error',
        5000
      );
      return;
    }

    // Deduct 30,000 tokens for image generation or edit
    consumeTokens(IMAGE_TOKEN_COST);

    // Define variables outside try block so they're accessible in catch
    let placeholderId = Date.now() + '_img';
    let thinkingStartTime;
    const imageAbortController = new AbortController();

    try {
      console.log('[ChatBot] Starting inline image generation for:', imageRequest.prompt);

      // Store abort controller so handleStopStreaming can abort it
      abortControllersMapRef.current.set('image-' + placeholderId, imageAbortController);

      // Add user message to chat
      setMessages((prev) => [...prev, userMessage]);
      setCompactView(true);

      thinkingStartTime = Date.now();

      // Collect images from parameters, active follow-ups, and message history
      const historyImages = (messages || [])
        .filter(m => m.sender === 'user' && m.images && Array.isArray(m.images))
        .flatMap(m => m.images);

      const imagesToConsider = (imagesToUseParam && imagesToUseParam.length > 0)
        ? imagesToUseParam
        : ((activeImageFollowUps && activeImageFollowUps.length > 0) ? activeImageFollowUps : []);

      const lastUploadedImage = imagesToConsider && imagesToConsider.length > 0 ? imagesToConsider[imagesToConsider.length - 1] : null;
      const isEditRequest = !!lastUploadedImage && ImageGenerationService.detectImageEditRequest(imageRequest.prompt, true);
      const modeLabel = isEditRequest ? '✏️ Edit' : '🎨 Generate';

      console.log('[ChatBot] Mode:', modeLabel);
      console.log('[ChatBot] Last uploaded image:', lastUploadedImage ? (lastUploadedImage.fileName || lastUploadedImage.name || 'image') : 'none');
      console.log('[ChatBot] Is edit request:', isEditRequest);

      // Add thinking placeholder with 2x speed animation initially (pas awal-awal)
      const thinkingMessage = {
        id: placeholderId,
        text: `${modeLabel} sedang membuat gambar...`,
        sender: 'bot',
        timestamp: new Date(),
        isThinking: true,
        isImage: true,
        imagePrompt: imageRequest.prompt,
        isEditMode: isEditRequest,
        imageGenPhase: 'initial', // 2x speed 3-dot animation at initial start
      };

      setMessages((prev) => [...prev, thinkingMessage]);
      setConvLoading(true);
      setError(null);
      setIsScrolledUp(false);

      // Scroll to show thinking message
      setTimeout(() => {
        try {
          const msgEl = document.querySelector(`[data-msg-id="${placeholderId}"]`);
          if (msgEl) msgEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
        } catch (_e) {
          // ignore
        }
      }, 100);

      // Generate image via API with an English prompt that is first refined by the chat model
      console.log('[ChatBot] Calling image generation API...');

      console.log('[ChatBot] 🟡 Step 1: Original prompt:', imageRequest.prompt);

      let englishPrompt = await ImageGenerationService.generateEnglishImagePrompt(imageRequest.prompt);

      // AI responded - transition 3-dot animation speed to 1x normal speed!
      setMessages(prev => prev.map(m => m.id === placeholderId ? { ...m, imageGenPhase: 'responding' } : m));

      if (!englishPrompt) {
        console.warn('[ChatBot] ⚠️ English prompt generation failed, falling back to dictionary translation');
        englishPrompt = ImageGenerationService.translateToEnglish(imageRequest.prompt);
      }
      console.log('[ChatBot] 🟡 Step 2: English prompt:', englishPrompt);

      const refinedPrompt = ImageGenerationService.enhancePrompt(englishPrompt);
      console.log('[ChatBot] 🟡 Step 3: Refined prompt:', refinedPrompt);

      // Transition to generating image phase with 1x normal speed animation
      setMessages(prev => prev.map(m => m.id === placeholderId ? { ...m, imageGenPhase: 'generating' } : m));

      // Reasoning generation removed - focus on direct image generation
      console.log(`[ChatBot] 🟡 Step 4: Calling ${isEditRequest ? 'editImage' : 'generateImage'} with prompt:`, refinedPrompt);

      let imageData;
      if (isEditRequest && lastUploadedImage) {
        // Edit mode: use reference image (auto-selects qwen-image-edit-max)
        console.log('[ChatBot] Using edit mode with reference image:', lastUploadedImage.fileName);
        console.log('[ChatBot] Image object keys:', Object.keys(lastUploadedImage));
        console.log('[ChatBot] publicUrl:', lastUploadedImage.publicUrl?.substring?.(0, 50));
        console.log('[ChatBot] dataUrl:', lastUploadedImage.dataUrl?.substring?.(0, 50));

        // Use publicUrl if available, otherwise fall back to dataUrl
        const referenceImageSource = lastUploadedImage.publicUrl || lastUploadedImage.dataUrl;
        console.log('[ChatBot] Using reference source:', referenceImageSource?.substring?.(0, 50));

        // Call generateImage directly for edit mode with abort signal
        imageData = await ImageGenerationService.generateImage(
          refinedPrompt,
          imageRequest.size || '1024x1024',
          currentConversationId,
          null, // Model auto-selected: qwen-image-edit-max for editing
          referenceImageSource, // Reference image for editing
          imageAbortController.signal // Pass abort signal for timeout support
        );
      } else {
        // Generation mode: create new image (auto-selects imagen-4-fast)
        imageData = await ImageGenerationService.generateImage(
          refinedPrompt,
          imageRequest.size || '1024x1024',
          currentConversationId,
          null, // Model auto-selected: imagen-4-fast for generation
          null, // No reference image for generation
          imageAbortController.signal
        );
      }

      console.log('[ChatBot] 🟡 Step 5: Image', isEditRequest ? 'edited' : 'generated', 'successfully');
      const generationTime = Math.round((Date.now() - thinkingStartTime) / 1000);

      console.log(`[ChatBot] Image ${isEditRequest ? 'edited' : 'generated'} in ${generationTime}s`);

      const assistantIntro = `${isEditRequest ? '[Edit Mode] ' : ''}I ${isEditRequest ? 'edited your image using the prompt' : 'translated your request to English and refined it for the image model'}:\n"${refinedPrompt}"\n\n`;
      const updatedMessage = {
        id: placeholderId,
        text: assistantIntro + `\n\n![Generated Image](${imageData.image.url})`,
        imageUrl: imageData.image.url,
        imageId: imageData.image.id,
        sender: 'bot',
        timestamp: new Date(),
        isImage: true,
        isThinking: false,
        generationTime: generationTime,
        isEditMode: isEditRequest,
      };

      console.log('[ChatBot] 🔴 updatedMessage.text length:', updatedMessage.text.length);
      console.log('[ChatBot] 🔴 updatedMessage.imageUrl:', updatedMessage.imageUrl);
      console.log('[ChatBot] 🔴 updatedMessage.imageId:', updatedMessage.imageId);
      console.log('[ChatBot] 🔴 updatedMessage.text preview:', updatedMessage.text.substring(0, 200));

      setMessages((_prev) => {
        const updated = _prev.map((msg) =>
          msg.id === placeholderId ? updatedMessage : msg
        );

        // Update conversations state with new messages (skip persistence in Private Chat)
        if (!isPrivateSession(currentConversationId)) {
          setConversations((prevConvs) => {
            const updatedConvs = prevConvs.map(conv =>
              conv.id === currentConversationId
                ? { ...conv, messages: updated, updatedAt: new Date().toISOString() }
                : conv
            );

            // Save conversation immediately with updated messages
            ConversationPersistenceService.saveConversations(updatedConvs, isAuthenticated, isGuest)
              .catch(err => console.error('[ChatBot] Error saving conversation:', err));

            // Save generated/edited image to "Gambar Saya"
            saveImageToGallery({
              id: `gen_${placeholderId}`,
              prompt: imageRequest?.prompt || refinedPrompt || 'Gambar Dihasilkan AI',
              imageUrl: imageData.image.url,
              type: isEditRequest ? 'edited' : 'generated',
              model: isEditRequest ? 'qwen-image-edit-max' : 'qwen-image'
            }, isAuthenticated, user).catch(e => console.warn('[ChatBot] Auto-save generated image error:', e));

            return updatedConvs;
          });
        }

        return updated;
      });

      setConvLoading(false);

      // Keep viewport still after image generation finishes — do not yank scroll to bottom!

      // CRITICAL: Clear the processing lock flag on success
      console.log('[ChatBot] Image generation completed successfully, clearing processing lock');
      isProcessingRef.current = false;

      // Clean up the abort controller
      abortControllersMapRef.current.delete('image-' + placeholderId);

    } catch (err) {
      console.error('[ChatBot] Image generation error:', err);

      // Don't show error if it was aborted (user cancelled)
      if (err.name === 'AbortError') {
        console.log('[ChatBot] Image generation cancelled by user');
        // Remove the thinking message
        setMessages((prev) =>
          prev.filter((msg) => msg.id !== placeholderId)
        );
      } else {
        const isSafetyErr = err.message && err.message.includes('melanggar kebijakan kami');
        const cleanErrMsg = String(err.message || '').replace(/https?:\/\/\S+/gi, '').trim() || 'Model gambar sedang sibuk, coba lagi nanti.';
        const displayErrorMessage = isSafetyErr ? `❌ ${cleanErrMsg}` : `❌ Gagal membuat gambar: ${cleanErrMsg}`;

        // Update the thinking placeholder cleanly without spawning a duplicate fallback bubble
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === placeholderId
              ? {
                ...msg,
                text: displayErrorMessage,
                imageUrl: null,
                imageError: cleanErrMsg,
                isThinking: false,
                isError: true,
              }
              : msg
          )
        );

        showErrorBanner(isSafetyErr ? cleanErrMsg : `Failed to generate image: ${cleanErrMsg}`);
      }

      setConvLoading(false);

      // CRITICAL: Clear the processing lock flag
      console.log('[ChatBot] Error occurred, clearing processing lock flag');
      isProcessingRef.current = false;

      // Clean up the abort controller
      abortControllersMapRef.current.delete('image-' + placeholderId);
    }
  };

  const checkForImageRequest = (message) => {
    return ImageGenerationService.detectImageRequest(message);
  };

  const shouldUseRagForInput = (input) => {
    if (!input || typeof input !== 'string') return false;
    const normalized = input.toLowerCase();
    const triggers = [
      'deepernova', 'deepernova', 'deeper nova', 'misi', 'visi', 'fitur', 'produk',
      'tim', 'donasi', 'panduan', 'dokumen', 'manual', 'spesifikasi', 'roadmap',
      'knowledge base', 'pengetahuan', 'layanan', 'kebijakan', 'harga', 'company',
      'team', 'founder', 'cara kerja', 'apa itu'
    ];
    return triggers.some(term => normalized.includes(term));
  };

  /**
   * Call the web search endpoint
   * Returns: { success, answer, searchResults, error }
   */


  /**
   * Subscribe / re-attach UI state cleanly to a server-side background chat job
   * (used both on initial send AND when returning/reopening the APK mid-answer)
   */
  const attachToServerChatJob = async (jobId, opts = {}) => {
    const {
      sessionId,
      assistantMessageId,
      userPrompt = '',
      isPrivateTurn = false,
      enableReasoning = false,
      attachedFilesForTurn = [],
      updatedConversationHistory = null,
      abortController: externalAbortController = null
    } = opts;

    if (!jobId || !sessionId || !assistantMessageId) return;
    if (activeJobSubscriptionsRef.current.has(jobId)) return;

    const subController = externalAbortController || new AbortController();
    abortControllerRef.current = subController;
    abortControllersMapRef.current.set('current', subController);
    abortControllersMapRef.current.set(sessionId, subController);
    activeJobSubscriptionsRef.current.set(jobId, { controller: subController, sessionId });

    const mergeMemoryActionsList = (prevList, incomingList) => {
      const prevArr = Array.isArray(prevList) ? prevList : [];
      const incArr = Array.isArray(incomingList) ? incomingList : [];
      if (incArr.length === 0) return prevArr;
      const merged = [...prevArr];
      for (const act of incArr) {
        if (!act) continue;
        const key = act.id || `${act.type}_${act.detail || act.query || ''}`;
        const existingIdx = merged.findIndex(m => (m?.id || `${m?.type}_${m?.detail || m?.query || ''}`) === key);
        if (existingIdx >= 0) {
          // Keep undone flag if user already clicked Undo locally
          merged[existingIdx] = {
            ...merged[existingIdx],
            ...act,
            ...(merged[existingIdx]?.undone ? { undone: true } : {})
          };
        } else {
          merged.push(act);
        }
      }
      return merged;
    };

    const syncUiBotPatch = (patch, patchOpts = {}) => {
      const applyPatch = (m) => {
        const next = { ...m, ...patch };
        if (Array.isArray(patch.memoryActions)) {
          next.memoryActions = mergeMemoryActionsList(m.memoryActions, patch.memoryActions);
        }
        return next;
      };
      if (currentConversationIdRef.current === sessionId) {
        setMessages((prev) => {
          const exists = prev.some(m => String(m.id) === String(assistantMessageId));
          if (!exists) return prev;
          return prev.map(m => (String(m.id) === String(assistantMessageId) ? applyPatch(m) : m));
        });
      }
      // PERF: Never clone entire conversations array & trigger sidebar/storage effects on every 30fps typing frame!
      if (patchOpts.skipConversationsSync) return;
      setConversations((prev) =>
        prev.map((c) => {
          if (String(c.id) !== String(sessionId)) return c;
          const msgs = Array.isArray(c.messages) ? c.messages : [];
          const hasBot = msgs.some(m => String(m.id) === String(assistantMessageId));
          if (!hasBot) return c;
          return {
            ...c,
            messages: msgs.map(m => (String(m.id) === String(assistantMessageId) ? applyPatch(m) : m)),
            updatedAt: new Date().toISOString()
          };
        })
      );
    };

    const existingBotMsg =
      (messagesRef.current || []).find(m => String(m.id) === String(assistantMessageId)) ||
      (conversationsRef.current || []).flatMap(c => c.messages || []).find(m => String(m.id) === String(assistantMessageId));

    let displayedFullText = existingBotMsg?.text ? String(existingBotMsg.text) : '';
    let targetFullText = displayedFullText;
    let targetReasoningText = enableReasoning && existingBotMsg?.reasoningText ? String(existingBotMsg.reasoningText) : '';
    let displayedReasoningText = targetReasoningText;
    let isReasoningActive = Boolean(enableReasoning && existingBotMsg?.isReasoning);
    let reasoningStartMs = isReasoningActive ? Date.now() : null;
    let reasoningDuration = existingBotMsg?.reasoningDuration || null;
    let isSearchingActive = Boolean(existingBotMsg?.isSearching);
    let latestSearchMeta = {
      searchQuery: existingBotMsg?.searchQuery || null,
      searchSources: Array.isArray(existingBotMsg?.searchSources) ? existingBotMsg.searchSources : [],
      searchImages: Array.isArray(existingBotMsg?.searchImages) ? existingBotMsg.searchImages : [],
      searchSteps: Array.isArray(existingBotMsg?.searchSteps) ? existingBotMsg.searchSteps : [],
      browserPages: Array.isArray(existingBotMsg?.browserPages) ? existingBotMsg.browserPages : []
    };
    let latestSubAgentData = existingBotMsg?.subAgentData || null;

    let smoothTimer = null;
    let pendingDoneCtx = null;
    let finalized = false;
    let doneResolve = null;
    const typingDonePromise = new Promise((resolve) => { doneResolve = resolve; });

    const clearSmoothTyping = () => {
      const activeTimer = smoothTimer;
      if (activeTimer) {
        clearInterval(activeTimer);
        smoothTimer = null;
      }
      if (activeTimer && smoothStreamTimerRef.current === activeTimer) {
        smoothStreamTimerRef.current = null;
      }
    };

    const finalizeDone = (ctx) => {
      if (finalized) return;
      finalized = true;
      clearSmoothTyping();
      forgetPendingJob(jobId);
      clearLoadingPhaseTimers();

      const { finalJob, cleanedFinal, finalText, finalSources, finalImages, finalSteps, finalBrowserPages, finalMemoryActions, createdReminder } = ctx;
      if (finalSources.length > 0 && currentConversationIdRef.current === sessionId) {
        setFoundSources(finalSources);
      }

      if (/\[RECALL_MEMORY:\s*(.+?)\]/.test(finalText) && !isPrivateTurn) {
        triggerRecallMemoryIfNeeded(assistantMessageId, finalText);
        doneResolve?.();
        return;
      }

      if (!isPrivateTurn) {
        triggerMemoryActionsIfNeeded(assistantMessageId, finalText);
      }

      const subAgentAllowed = isAgenticMode && !isSubAgentForbiddenModel(selectedModel);
      const finalSubAgentData = finalJob?.subAgentData || latestSubAgentData || null;
      const parsedSubAgent = (subAgentAllowed && !finalSubAgentData)
        ? parseSubAgentFlag(finalText, userPrompt, userLanguage)
        : null;

      currentStreamingTextRef.current = cleanedFinal;
      syncUiBotPatch({
        text: cleanedFinal,
        reasoningText: enableReasoning ? (finalJob?.reasoningText || targetReasoningText || '') : undefined,
        reasoningDuration: enableReasoning ? (finalJob?.reasoningDuration || reasoningDuration || null) : undefined,
        isStreaming: false,
        isThinking: false,
        isSearching: false,
        isReasoning: false,
        isReasoningComplete: enableReasoning && Boolean(finalJob?.reasoningText || targetReasoningText),
        searchQuery: finalJob?.searchQuery || null,
        searchSources: finalSources,
        searchImages: finalImages,
        searchSteps: finalSteps,
        browserPages: finalBrowserPages || [],
        ...(Array.isArray(finalMemoryActions) && finalMemoryActions.length > 0 ? { memoryActions: finalMemoryActions } : {}),
        ...(finalSubAgentData ? { subAgentData: finalSubAgentData } : {}),
        ...(createdReminder ? { reminder: createdReminder } : {})
      });

      if (currentConversationIdRef.current === sessionId) {
        finishStreaming(assistantMessageId, cleanedFinal, null);
        triggerInlineImageIfNeeded(assistantMessageId, finalText);
      } else {
        setLoading(false);
        setConvLoading(false);
        setIsSendGenerating(false);
        isSendGeneratingRef.current = false;
        isProcessingRef.current = false;
      }

      if (
        subAgentAllowed &&
        parsedSubAgent &&
        (parsedSubAgent.triggered || parsedSubAgent.hasFlag) &&
        !triggeredAgentTasksRef.current.has(assistantMessageId) &&
        typeof handleSubAgentActionRef.current === 'function'
      ) {
        triggeredAgentTasksRef.current.add(assistantMessageId);
        handleSubAgentActionRef.current(assistantMessageId, 'confirm', {
          status: 'running',
          currentStage: 1,
          elapsedSec: '0.1',
          flagTag: parsedSubAgent.flagTag,
          taskDescription: parsedSubAgent.taskDescription,
          userPrompt,
          chatHistory: updatedConversationHistory || messagesRef.current || [],
          conversationId: sessionId,
          attachedFiles: attachedFilesForTurn,
          model: selectedModel || 'qwen2.5-vl-72b',
          introText: '',
          planText: '',
          plannedFiles: [],
          cotText: '',
          thoughtSteps: [],
          files: [],
          activeWritingFile: null,
          finalAnswer: ''
        });
      }

      if (!isPrivateTurn) {
        setTimeout(() => {
          generateChatTitle(sessionId);
        }, 250);
      }

      doneResolve?.();
    };

    const flushTypingTick = () => {
      if (finalized || subController.signal.aborted) {
        clearSmoothTyping();
        doneResolve?.();
        return;
      }

      const isServerFinished = Boolean(pendingDoneCtx);
      let updated = false;

      if (enableReasoning && displayedReasoningText.length < targetReasoningText.length) {
        const diff = targetReasoningText.length - displayedReasoningText.length;
        const step = getSmoothTypingStep(diff, isServerFinished);
        displayedReasoningText += targetReasoningText.slice(displayedReasoningText.length, displayedReasoningText.length + step);
        updated = true;
      }

      if (displayedFullText.length < targetFullText.length) {
        const diff = targetFullText.length - displayedFullText.length;
        const step = getSmoothTypingStep(diff, isServerFinished);
        displayedFullText += targetFullText.slice(displayedFullText.length, displayedFullText.length + step);
        currentStreamingTextRef.current = displayedFullText;
        updated = true;
      }

      if (updated) {
        const now = Date.now();
        if (now - lastScrollTickRef.current > 90) {
          lastScrollTickRef.current = now;
          smoothAutoScroll();
        }
        syncUiBotPatch({
          text: displayedFullText,
          reasoningText: enableReasoning ? displayedReasoningText : undefined,
          reasoningDuration: enableReasoning ? reasoningDuration : undefined,
          isSearching: false,
          isThinking: false,
          isReasoning: enableReasoning && isReasoningActive && displayedFullText.length === 0,
          isReasoningComplete: enableReasoning && (!isReasoningActive || displayedFullText.length > 0) && Boolean(displayedReasoningText),
          isStreaming: true,
          ...latestSearchMeta
        }, { skipConversationsSync: true });
      }

      const doneReasoning = !enableReasoning || displayedReasoningText.length >= targetReasoningText.length;
      const doneText = displayedFullText.length >= targetFullText.length;
      if (pendingDoneCtx && doneReasoning && doneText) {
        finalizeDone(pendingDoneCtx);
      }
    };

    const startSmoothTyping = () => {
      if (!smoothTimer && !finalized && !subController.signal.aborted) {
        // Flush first characters synchronously (0ms frontend delay) before starting 20ms (~50fps) cadence
        if (displayedFullText.length === 0 && targetFullText.length > 0) {
          flushTypingTick();
        }
        if (!finalized && !subController.signal.aborted) {
          smoothTimer = setInterval(flushTypingTick, 20);
          smoothStreamTimerRef.current = smoothTimer;
        }
      }
    };

    try {
      await subscribeToServerChatJob(
        jobId,
        {
          onSnapshot: (snap) => {
            if (!snap || finalized) return;
            if (Array.isArray(snap.searchSources) && snap.searchSources.length > 0) {
              latestSearchMeta = {
                searchQuery: snap.searchQuery || null,
                searchSources: snap.searchSources,
                searchImages: Array.isArray(snap.searchImages) ? snap.searchImages : [],
                searchSteps: Array.isArray(snap.searchSteps) ? snap.searchSteps : [],
                browserPages: Array.isArray(snap.browserPages) ? snap.browserPages : []
              };
              if (currentConversationIdRef.current === sessionId) {
                setFoundSources(snap.searchSources);
              }
            } else {
              latestSearchMeta = {
                searchQuery: snap.searchQuery || latestSearchMeta.searchQuery,
                searchSources: Array.isArray(snap.searchSources) ? snap.searchSources : latestSearchMeta.searchSources,
                searchImages: Array.isArray(snap.searchImages) ? snap.searchImages : latestSearchMeta.searchImages,
                searchSteps: Array.isArray(snap.searchSteps) ? snap.searchSteps : latestSearchMeta.searchSteps,
                browserPages: Array.isArray(snap.browserPages) ? snap.browserPages : latestSearchMeta.browserPages
              };
            }
            if (snap.phaseDetail && currentConversationIdRef.current === sessionId) {
              setLoadingStatusMsg(snap.phaseDetail);
            }
            if (snap.subAgentData) {
              latestSubAgentData = snap.subAgentData;
              activeAgentPhaseRef.current = 'agentic';
            }
            if (Array.isArray(snap.memoryActions) && snap.memoryActions.length > 0) {
              syncUiBotPatch({ memoryActions: snap.memoryActions });
            }

            isSearchingActive = snap.status === 'searching';
            if (enableReasoning && typeof snap.reasoningText === 'string' && snap.reasoningText.length > targetReasoningText.length) {
              targetReasoningText = snap.reasoningText;
              if (!reasoningStartMs) reasoningStartMs = Date.now();
              isReasoningActive = snap.status === 'thinking' && !snap.text;
              reasoningDuration = snap.reasoningDuration || reasoningDuration;
            }

            if (typeof snap.text === 'string' && snap.text.length > 0) {
              const sanitizedSnap = sanitizeStreamingText(snap.text);
              if (sanitizedSnap.length > targetFullText.length || !targetFullText) {
                targetFullText = sanitizedSnap;
              }
              isReasoningActive = false;
            }

            const hasPendingChars =
              displayedFullText.length < targetFullText.length ||
              (enableReasoning && displayedReasoningText.length < targetReasoningText.length);

            if (hasPendingChars) {
              clearLoadingPhaseTimers();
              // Always drain smoothly when viewing this conversation — even if snap.status === 'done'
              // (fast local/edge responses often finish before the stream socket receives its first snapshot).
              if (String(currentConversationIdRef.current || '') === String(sessionId || '')) {
                startSmoothTyping();
              } else {
                displayedFullText = targetFullText;
                displayedReasoningText = targetReasoningText;
                syncUiBotPatch({
                  text: displayedFullText,
                  reasoningText: enableReasoning ? displayedReasoningText : undefined,
                  reasoningDuration: enableReasoning ? reasoningDuration : undefined,
                  isSearching: isSearchingActive,
                  isThinking: !isSearchingActive && snap.status === 'thinking' && !displayedFullText,
                  isStreaming: ['queued', 'searching', 'thinking', 'streaming'].includes(snap.status) && !isSearchingActive,
                  isReasoning: enableReasoning && snap.status === 'thinking',
                  isReasoningComplete: enableReasoning && Boolean(displayedReasoningText) && snap.status !== 'thinking',
                  ...(latestSubAgentData ? { subAgentData: latestSubAgentData } : {}),
                  ...latestSearchMeta
                });
              }
            } else {
              syncUiBotPatch({
                text: displayedFullText,
                reasoningText: enableReasoning ? displayedReasoningText : undefined,
                reasoningDuration: enableReasoning ? reasoningDuration : undefined,
                isSearching: isSearchingActive,
                isThinking: !isSearchingActive && snap.status === 'thinking' && !displayedFullText,
                isStreaming: ['queued', 'searching', 'thinking', 'streaming'].includes(snap.status) && !isSearchingActive,
                isReasoning: enableReasoning && snap.status === 'thinking',
                isReasoningComplete: enableReasoning && Boolean(displayedReasoningText) && snap.status !== 'thinking',
                ...(latestSubAgentData ? { subAgentData: latestSubAgentData } : {}),
                ...latestSearchMeta
              });
            }
          },
          onStatus: (st) => {
            if (finalized) return;
            clearLoadingPhaseTimers();
            isSearchingActive = st?.status === 'searching';
            if (st?.status === 'searching') {
              activeAgentPhaseRef.current = (Array.isArray(st?.browserPages) && st.browserPages.length > 0) ? 'browser' : 'search';
            }
            if (st?.subAgentData) {
              latestSubAgentData = st.subAgentData;
              activeAgentPhaseRef.current = 'agentic';
              targetFullText = '';
              displayedFullText = '';
            }
            if (st?.phaseDetail && currentConversationIdRef.current === sessionId) {
              setLoadingStatusMsg(st.phaseDetail);
            }
            if (st?.searchQuery || Array.isArray(st?.searchSteps) || Array.isArray(st?.browserPages)) {
              latestSearchMeta = {
                ...latestSearchMeta,
                ...(st?.searchQuery ? { searchQuery: st.searchQuery } : {}),
                ...(Array.isArray(st?.searchSteps) ? { searchSteps: st.searchSteps } : {}),
                ...(Array.isArray(st?.browserPages) ? { browserPages: st.browserPages } : {})
              };
            }
            syncUiBotPatch({
              ...(st?.subAgentData ? { text: '', subAgentData: latestSubAgentData } : {}),
              isSearching: isSearchingActive,
              isThinking: !isSearchingActive && !latestSubAgentData && st?.status === 'thinking' && !displayedFullText,
              isStreaming: !isSearchingActive,
              ...latestSearchMeta
            });
          },
          onSearch: (sr) => {
            if (finalized) return;
            clearLoadingPhaseTimers();
            isSearchingActive = false;
            targetFullText = '';
            displayedFullText = '';
            targetReasoningText = '';
            displayedReasoningText = '';
            latestSearchMeta = {
              searchQuery: sr?.searchQuery || null,
              searchSources: Array.isArray(sr?.searchSources) ? sr.searchSources : [],
              searchImages: Array.isArray(sr?.searchImages) ? sr.searchImages : [],
              searchSteps: Array.isArray(sr?.searchSteps) ? sr.searchSteps : [],
              browserPages: Array.isArray(sr?.browserPages) ? sr.browserPages : latestSearchMeta.browserPages
            };
            if (latestSearchMeta.searchSources.length > 0 && currentConversationIdRef.current === sessionId) {
              setFoundSources(latestSearchMeta.searchSources);
            }
            syncUiBotPatch({
              text: '',
              isSearching: false,
              isThinking: true,
              isStreaming: true,
              ...latestSearchMeta
            });
          },
          onReasoningDelta: (d) => {
            if (finalized) return;
            clearLoadingPhaseTimers();
            if (!enableReasoning) return;
            isSearchingActive = false;
            if (!reasoningStartMs) reasoningStartMs = Date.now();
            isReasoningActive = true;
            if (typeof d?.reasoningText === 'string') {
              targetReasoningText = d.reasoningText;
            }
            startSmoothTyping();
          },
          onContentDelta: (d) => {
            if (finalized) return;
            clearLoadingPhaseTimers();
            isSearchingActive = false;
            if (isReasoningActive) {
              isReasoningActive = false;
              if (reasoningStartMs && !reasoningDuration) {
                reasoningDuration = Math.max(0.1, (Date.now() - reasoningStartMs) / 1000).toFixed(1);
              }
            }
            if (typeof d?.text === 'string') {
              targetFullText = sanitizeStreamingText(d.text);
            }
            startSmoothTyping();
          },
          onDone: (finalJob) => {
            if (finalized) return;
            clearLoadingPhaseTimers();
            let finalText = finalJob?.text || '';
            const finalSources = Array.isArray(finalJob?.searchSources) ? finalJob.searchSources : latestSearchMeta.searchSources;
            const finalImages = Array.isArray(finalJob?.searchImages) ? finalJob.searchImages : latestSearchMeta.searchImages;
            const finalSteps = Array.isArray(finalJob?.searchSteps) ? finalJob.searchSteps : latestSearchMeta.searchSteps;
            const finalBrowserPages = Array.isArray(finalJob?.browserPages) ? finalJob.browserPages : latestSearchMeta.browserPages;
            const finalMemoryActions = Array.isArray(finalJob?.memoryActions) ? finalJob.memoryActions : [];

            let createdReminder = null;
            const reminderMatch = finalText.match(/\[REMINDER_REQUEST:\s*(\{[\s\S]*?\})\]/);
            if (reminderMatch) {
              try {
                const payload = JSON.parse(reminderMatch[1]);
                createdReminder = reminderService.addReminder({
                  title: payload.title || 'Pengingat',
                  datetime: payload.datetime || new Date().toISOString(),
                  type: payload.type || 'reminder',
                  description: payload.description || 'Dibuat via AI Chatbot'
                });
                finalText = finalText.replace(/\[REMINDER_REQUEST:\s*\{[\s\S]*?\}\]\n*/g, '').trim();
              } catch (_) { }
            }

            const cleanedFinal = cleanResponseText(finalText);
            if (enableReasoning && typeof finalJob?.reasoningText === 'string') {
              targetReasoningText = finalJob.reasoningText;
            }
            isReasoningActive = false;
            isSearchingActive = false;
            targetFullText = cleanedFinal;
            latestSearchMeta = {
              searchQuery: finalJob?.searchQuery || latestSearchMeta.searchQuery,
              searchSources: finalSources,
              searchImages: finalImages,
              searchSteps: finalSteps,
              browserPages: finalBrowserPages
            };

            const doneCtx = {
              finalJob,
              cleanedFinal,
              finalText,
              finalSources,
              finalImages,
              finalSteps,
              finalBrowserPages,
              finalMemoryActions,
              createdReminder
            };

            const needsVisibleDrain =
              String(currentConversationIdRef.current || '') === String(sessionId || '') &&
              (displayedFullText.length < targetFullText.length ||
                (enableReasoning && displayedReasoningText.length < targetReasoningText.length));

            if (needsVisibleDrain) {
              pendingDoneCtx = doneCtx;
              startSmoothTyping();
            } else {
              displayedFullText = cleanedFinal;
              displayedReasoningText = targetReasoningText;
              finalizeDone(doneCtx);
            }
          },
          onStopped: () => {
            finalized = true;
            clearSmoothTyping();
            forgetPendingJob(jobId);
            clearLoadingPhaseTimers();
            syncUiBotPatch({
              text: displayedFullText || targetFullText,
              isStreaming: false,
              isSearching: false,
              isThinking: false,
              isReasoning: false
            });
            setLoading(false);
            setConvLoading(false);
            setIsSendGenerating(false);
            isSendGeneratingRef.current = false;
            isProcessingRef.current = false;
            doneResolve?.();
          },
          onError: (errJob) => {
            finalized = true;
            clearSmoothTyping();
            forgetPendingJob(jobId);
            clearLoadingPhaseTimers();
            const errTxt = `❌ ${errJob?.error || 'Gagal memproses jawaban dari server.'}`;
            syncUiBotPatch({ text: errTxt, isStreaming: false, isSearching: false, isThinking: false, isReasoning: false });
            setLoading(false);
            setConvLoading(false);
            setIsSendGenerating(false);
            isSendGeneratingRef.current = false;
            isProcessingRef.current = false;
            doneResolve?.();
          }
        },
        { abortSignal: subController.signal }
      );

      if (pendingDoneCtx && !finalized && !subController.signal.aborted) {
        startSmoothTyping();
        await typingDonePromise;
      } else if (!finalized && !pendingDoneCtx) {
        clearSmoothTyping();
        doneResolve?.();
      }
    } finally {
      clearSmoothTyping();
      activeJobSubscriptionsRef.current.delete(jobId);
      if (abortControllerRef.current === subController) {
        abortControllerRef.current = null;
      }
      if (abortControllersMapRef.current.get(sessionId) === subController) {
        abortControllersMapRef.current.delete(sessionId);
      }
    }
  };
  attachServerJobRef.current = attachToServerChatJob;

  const handleSendMessage = async (e, overrideText = null, overrideBaseMessages = null) => {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }

    const effectiveInputValue = typeof overrideText === 'string' ? overrideText : inputValue;

    // Unlock browser audio upon sending so auto-voice can speak seamlessly when generation completes
    deepernovaTtsService.unlockAudio();

    // Check 700k Token Limit
    if (isTokenUsageLimited()) {
      showAlert(
        userLanguage === 'id'
          ? `⚠️ Limit token 700.000 telah tercapai. Penggunaan token akan di-reset dalam ${countdownText || '4 jam'}.`
          : `⚠️ Token limit 700,000 reached. Token usage will reset in ${countdownText || '4 hours'}.`,
        'error',
        5000
      );
      return;
    }

    if (effectiveInputValue.trim().startsWith('/')) {
      handleExecuteCommand(effectiveInputValue.trim());
      return;
    }

    // Check if there's any message content to send (regular text OR text queue OR uploaded images OR uploaded files)
    const hasRegularText = effectiveInputValue.trim().length > 0;
    const hasQueuedText = textQueue.length > 0;
    const hasUploadedImages = uploadedImages.length > 0;
    const hasUploadedFiles = uploadedFiles.length > 0;

    console.log('[DEBUG] hasRegularText:', hasRegularText, 'inputValue:', effectiveInputValue);
    console.log('[DEBUG] hasQueuedText:', hasQueuedText, 'hasUploadedImages:', hasUploadedImages, 'hasUploadedFiles:', hasUploadedFiles);

    if (!hasRegularText && !hasQueuedText && !hasUploadedImages && !hasUploadedFiles) {
      console.log('[DEBUG] No content to send, returning');
      return;
    }

    // Dismiss mobile soft keyboard & collapse input immediately after sending chat
    try {
      if (typeof document !== 'undefined' && document.activeElement && typeof document.activeElement.blur === 'function') {
        if (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT') {
          document.activeElement.blur();
        }
      }
      if (globalThis.textareaRef && typeof globalThis.textareaRef.blur === 'function') {
        globalThis.textareaRef.blur();
      }
      if (globalThis.heroTextareaRef && typeof globalThis.heroTextareaRef.blur === 'function') {
        globalThis.heroTextareaRef.blur();
      }
    } catch (_blurErr) { }

    // Instantly switch Send button into Stop Generating with zero delay!
    isUserStoppedRef.current = false;
    isSearchAbortedRef.current = false;
    isRecallAbortedRef.current = false;
    setIsSendGenerating(true);
    isSendGeneratingRef.current = true;
    setLoading(true);

    // Auto-expire safety timer: isSendGenerating only serves as an instant bridge
    setTimeout(() => {
      if (isSendGeneratingRef.current) {
        isSendGeneratingRef.current = false;
        setIsSendGenerating(false);
      }
    }, 4000);

    const safeStringify = (value, maxLen = 30000) => {
      if (value == null) return '';
      const str = typeof value === 'string' ? value : JSON.stringify(value);
      return str.length > maxLen ? `${str.slice(0, maxLen)}\n...[TRUNCATED]` : str;
    };

    const queuedTextContent = textQueue
      .map(item => safeStringify(item.content, 20000))
      .filter(Boolean)
      .join('\n\n')
      .trim();
    const activeFileContent = activeFile ? safeStringify(activeFile.content, 20000) : '';
    const uploadedFilesContent = uploadedFiles
      .map((file, index) => `=== ATTACHED FILE ${index + 1}: ${file.name} ===\n${safeStringify(file.content, 20000)}`)
      .filter(Boolean)
      .join('\n\n')
      .trim();

    const fullMessageParts = [];
    if (effectiveInputValue.trim()) fullMessageParts.push(effectiveInputValue.trim());
    if (queuedTextContent) fullMessageParts.push(queuedTextContent);
    if (activeFileContent) {
      fullMessageParts.push(`File: ${activeFile.name || 'unknown'}\n${activeFileContent}`);
    }
    if (uploadedFilesContent) fullMessageParts.push(uploadedFilesContent);

    let fullMessage = fullMessageParts.join('\n\n').trim();
    if (!fullMessage) {
      fullMessage = userLanguage === 'id'
        ? 'Silakan periksa berkas atau gambar terlampir.'
        : 'Please review the attached files or images.';
    }

    console.log('[DEBUG] fullMessage:', fullMessage.substring(0, 2000));
    isUserStoppedRef.current = false;

    // Collect all attached files metadata for clean, summarized bubble rendering
    const filesToDisplay = [];
    if (activeFile && activeFile.content) {
      filesToDisplay.push({
        id: activeFile.id || `active_${Date.now()}`,
        name: activeFile.name || 'Berkas Terlampir',
        size: activeFile.size || Math.round(activeFile.content.length / 1024),
        fileType: activeFile.fileType || activeFile.type || 'document'
      });
    }
    if (uploadedFiles && uploadedFiles.length > 0) {
      uploadedFiles.forEach(f => {
        filesToDisplay.push({
          id: f.id,
          name: f.name,
          size: f.size,
          tokens: f.tokens,
          fileType: f.fileType
        });
      });
    }

    // Clean user display text: ONLY the prompt typed by user (never raw file dump!)
    const cleanUserText = effectiveInputValue.trim();

    const userMessageForChat = {
      id: `user_${Date.now()}`,
      text: cleanUserText, // Clean text only, never raw file dump!
      fullPrompt: fullMessage, // Complete prompt with file content for LLM
      sender: 'user',
      timestamp: new Date(),
      textQueue: textQueue.length > 0 ? textQueue : undefined,
      uploadedFiles: filesToDisplay.length > 0 ? filesToDisplay : undefined,
      files: filesToDisplay.length > 0 ? filesToDisplay : undefined,
      images: uploadedImages.length > 0 ? uploadedImages : undefined,
    };

    const placeholderId = `bot_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const botMessage = {
      id: placeholderId,
      text: '',
      sender: 'bot',
      timestamp: new Date(),
      isStreaming: true,
      modelName: currentModelObj?.name || 'Qwen 2.5 VL 72B',
    };

    const baseMessagesForTurn = Array.isArray(overrideBaseMessages) ? overrideBaseMessages : messages;
    const updatedConversationHistory = [...baseMessagesForTurn, userMessageForChat];
    currentConversationHistoryRef.current = updatedConversationHistory;
    setMessages(prev => [...(Array.isArray(overrideBaseMessages) ? baseMessagesForTurn : prev), userMessageForChat, botMessage]);
    lastSentPromptRef.current = fullMessage;
    lastSentUserMessageIdRef.current = userMessageForChat.id;
    lastSentUserInputTextRef.current = effectiveInputValue.trim() || fullMessage;
    currentMessageIdRef.current = placeholderId;

    // Ensure conversation ID is established immediately (ephemeral private_ ID when in Private Chat)
    let activeConvId = currentConversationId;
    if (!activeConvId) {
      activeConvId = isPrivateChatRef.current ? `private_${Date.now()}` : `conv_${Date.now()}`;
      lastLoadedConversationIdRef.current = activeConvId;
      setCurrentConversationId(activeConvId);
      if (!isPrivateSession(activeConvId)) {
        rememberConversationId(activeConvId);
        try { memoryService.processConversation([...baseMessagesForTurn, userMessageForChat], activeConvId, userLanguage); } catch (e) { }
      }
    }

    // Reset internet warning banner & start progressive loading phase timers (Mengirim -> Merenungi -> Lambat)
    setShowNoInternetBanner(false);
    startLoadingPhaseTimers();
    if (timeoutInternetCheckRef.current) clearTimeout(timeoutInternetCheckRef.current);

    // 1. Capture uploaded images to RAM state BEFORE clearing UI input tray
    const imagesToActivate = uploadedImages.map(img => ({
      ...img,
      followUpRemaining: img.followUpRemaining != null ? img.followUpRemaining : 20,
      activatedAt: Date.now(),
    }));

    // Auto-save reference images to permanent gallery storage (skipped in Private Chat)
    if (!isPrivateSession(activeConvId)) {
      imagesToActivate.forEach(img => {
        saveImageToGallery({
          id: img.id,
          prompt: `Referensi: ${img.fileName || 'Gambar'}`,
          imageUrl: img.publicUrl || img.dataUrl || img.url,
          type: 'uploaded',
          model: 'user-upload'
        }, isAuthenticated, user).catch(e => console.warn('[ChatBot] Gallery save warning:', e));
      });
    }

    // Reference images for current turn:
    // If user uploaded new image(s) in this message, use ONLY the new image(s) (do NOT merge previous images).
    // If user didn't upload new image, only retain previous images IF the user explicitly references the image/visual.
    const isExplicitImageFollowUp = activeImageFollowUps.length > 0 &&
      /(gambar|foto|lukisan|image|photo|picture|di atas|ini apa|siapa ini|jelaskan gambar|lihat|visual|yg tadi)/i.test(effectiveInputValue);

    let imagesToPass = [];
    if (imagesToActivate.length > 0) {
      setActiveImageFollowUps(imagesToActivate);
      imagesToPass = imagesToActivate;
      capturedRefImagesRef.current = imagesToActivate;
    } else if (isExplicitImageFollowUp) {
      imagesToPass = activeImageFollowUps;
      capturedRefImagesRef.current = activeImageFollowUps;
    } else {
      // General question or search query: do NOT pass old images to prevent biasing LLM
      imagesToPass = [];
      capturedRefImagesRef.current = [];
      if (activeImageFollowUps.length > 0) {
        setActiveImageFollowUps([]);
      }
    }

    // Capture attached files (with rawFile blobs) BEFORE clearing input tray
    const attachedFilesForTurn = Array.isArray(uploadedFiles) ? [...uploadedFiles] : [];

    // 2. IMMEDIATELY CLEAR INPUT TRAY UI STATE (input text, uploaded images preview, uploaded files)
    setInputValue('');
    setTextQueue([]);
    setUploadedImages([]);
    setUploadedFiles([]);
    setAttachmentQueueMinimized(true);
    if (globalThis.textareaRef) globalThis.textareaRef.style.height = 'auto';
    if (currentConversationId) {
      localStorage.removeItem(`deepernova_images_${currentConversationId}`);
    }

    const detectedImageRequest = checkForImageRequest(effectiveInputValue);
    if (detectedImageRequest && detectedImageRequest.isExplicit) {
      console.log('[ChatBot] Explicit image request directive detected in handleSendMessage:', detectedImageRequest);
      handleInlineImageGeneration(detectedImageRequest, userMessageForChat, imagesToPass);
      return;
    }

    // 100% AI-Flag Driven Agentic Mode:
    // Only route directly to client sandbox upload when user explicitly attached binary/project files (.zip/code/docs);
    // for all text prompts, the AI model itself semantically decides via [SUBAGENT_ORCHESTRATE: ...] flag!
    if (
      isAgenticMode &&
      !isSubAgentForbiddenModel(selectedModel) &&
      imagesToPass.length === 0 &&
      attachedFilesForTurn.length > 0 &&
      typeof handleSubAgentActionRef.current === 'function' &&
      detectExplicitSubAgentUserIntent(cleanUserText, attachedFilesForTurn, true, selectedModel)
    ) {
      clearLoadingPhaseTimers();
      triggeredAgentTasksRef.current.add(placeholderId);
      isProcessingRef.current = false;
      const directTaskDesc = cleanUserText || fullMessage;
      handleSubAgentActionRef.current(placeholderId, 'confirm', {
        taskDescription: directTaskDesc,
        userPrompt: directTaskDesc,
        chatHistory: updatedConversationHistory,
        conversationId: activeConvId || currentConversationId,
        attachedFiles: attachedFilesForTurn,
        model: selectedModel || 'qwen2.5-vl-72b',
        introText: ''
      });
      return;
    }

    const streamingConversationId = activeConvId || currentConversationId;
    if (streamingConversationId) {
      currentConversationIdRef.current = streamingConversationId;
    }
    const isPrivateTurn = isPrivateSession(streamingConversationId);
    const effectiveEnableReasoning = isReasoningCapable ? isReasoningEnabled : false;

    // 100% AI-DECIDED MULTI-STEP SEARCH & AGENTIC EXECUTION (ZERO REGEX/KEYWORD COCOKOLOGI):
    // The AI model itself semantically decides whether to emit [SEARCH_REQUEST: ...],
    // [SUBAGENT_ORCHESTRATE: ...], [IMAGE_REQUEST: ...], [SEND_FILE: ...], or [BROWSER_AGENT: ...].
    const upfrontSearchQuery = null;

    if (upfrontSearchQuery) {
      clearLoadingPhaseTimers();
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === placeholderId
            ? {
              ...msg,
              text: '',
              isStreaming: false,
              isSearching: true,
              searchQuery: upfrontSearchQuery,
              searchResults: null,
              searchSources: [],
              searchSteps: [{ query: upfrontSearchQuery, isSearching: true, sources: [], images: [] }]
            }
            : msg
        )
      );
    }

    if (imagesToPass.length > 0 && !isReasoningImage) {
      setReasoningImages(imagesToPass);
      setReasoningPrompt(effectiveInputValue);
      setReasoningDecision(null);
    }

    const activeWaitingPrompt = cleanUserText || fullMessage;
    activeAgentPhaseRef.current = upfrontSearchQuery ? 'search' : 'thinking';
    setLoadingStatusMsg(
      upfrontSearchQuery
        ? buildContextualWaitingMessage(activeWaitingPrompt, 0, userLanguage, 'search')
        : ''
    );

    if (statusUpdateIntervalRef.current) {
      clearInterval(statusUpdateIntervalRef.current);
      statusUpdateIntervalRef.current = null;
    }

    if (upfrontSearchQuery) {
      statusUpdateIntervalRef.current = setInterval(() => {
        if (streamingStartTimeRef.current && activeAgentPhaseRef.current === 'search') {
          const elapsed = Date.now() - streamingStartTimeRef.current;
          const contextualMsg = buildContextualWaitingMessage(
            activeWaitingPrompt,
            elapsed,
            userLanguage,
            'search'
          );
          setLoadingStatusMsg(contextualMsg);
        }
      }, 2200);
    }

    isProcessingRef.current = true;
    setConvLoading(true);
    setError(null);
    setIsScrolledUp(false);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    abortControllersMapRef.current.set('current', abortController);
    if (streamingConversationId) {
      abortControllersMapRef.current.set(streamingConversationId, abortController);
    }

    holdScrollRef.current = false;
    isLockedToUserAskRef.current = true;
    lockedUserMessageIdRef.current = userMessageForChat.id;
    scrollToUserMessage(false);

    let jobAcceptedOnServer = false;

    // ⚡ ZERO-DELAY MULTI-MODEL EDGE STREAMING + FULL AI FLAG EXECUTION:
    // Routes every model to its authentic upstream weights (<1s TTFT) while letting the AI freely decide
    // multi-step [SEARCH_REQUEST: ...], full agentic [SUBAGENT_ORCHESTRATE: ...], [IMAGE_REQUEST: ...],
    // [SEND_FILE: ...], or any server tool!
    let aiDecidedSearchQuery = null;
    let aiDecidedSubAgentTask = null;
    let aiDecidedImageRequest = false;
    const canUseInstantEdgeStream =
      !upfrontSearchQuery &&
      imagesToPass.length === 0 &&
      (!attachedFilesForTurn || attachedFilesForTurn.length === 0) &&
      !effectiveEnableReasoning;

    if (canUseInstantEdgeStream) {
      try {
        const directResp = await sendMessageToGrok(
          fullMessage,
          updatedConversationHistory,
          userLanguage,
          streamingConversationId,
          selectedPersonality,
          abortController,
          selectedModel,
          isAuthenticated,
          isGuest,
          userName || user?.name || '',
          sessionMessageCount + 1,
          [],
          false,
          true,
          isPrivateTurn
        );
        let directAccumulated = '';
        let directTarget = '';
        let directDisplayed = '';
        let directFinished = false;
        let directNeedsServerTool = false;
        let aiDecidedRecallQuery = null;
        let directTimer = null;
        const flushDirectTick = () => {
          if (abortController.signal.aborted) {
            if (directTimer) { clearInterval(directTimer); directTimer = null; }
            return;
          }
          if (directDisplayed.length < directTarget.length) {
            const diff = directTarget.length - directDisplayed.length;
            const step = getSmoothTypingStep(diff, directFinished);
            directDisplayed += directTarget.slice(directDisplayed.length, directDisplayed.length + step);
            currentStreamingTextRef.current = directDisplayed;
            setMessages((prev) =>
              prev.map((m) => (m.id === placeholderId ? { ...m, text: directDisplayed, isReasoning: false, isThinking: false, isStreaming: true } : m))
            );
          } else if (directFinished && directTimer) {
            clearInterval(directTimer);
            directTimer = null;
          }
        };
        const startDirectTyping = () => {
          if (directTimer || abortController.signal.aborted) return;
          if (directDisplayed.length === 0 && directTarget.length > 0) {
            flushDirectTick();
          }
          if (!abortController.signal.aborted && (!directFinished || directDisplayed.length < directTarget.length)) {
            directTimer = setInterval(flushDirectTick, 20);
            typingTimerRef.current = directTimer;
          }
        };
        const extractToolFlag = (rawStr) => {
          const t = String(rawStr || '').trimStart().replace(/^[`"'*]+/, '').trimStart();
          const isTool = /^\[(?:SEARCH_REQUEST|EXECUTE_SEARCH|SEARCH_WEB|GOOGLE_SEARCH|WEB_SEARCH|SEARCH|IMAGE_REQUEST|SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SUBAGENT_REQUEST|BROWSER_AGENT|RECALL_MEMORY|SEARCH_MEMORY|SEARCH_SESSION|REMINDER_REQUEST|READ_SKILL|READ_HELP):/i.test(t);
          if (!isTool) return { isTool: false, searchQuery: null, subAgentTask: null, recallQuery: null, isImage: false };
          const sq = t.match(/^\[(?:SEARCH_REQUEST|EXECUTE_SEARCH|SEARCH_WEB|GOOGLE_SEARCH|WEB_SEARCH|SEARCH):\s*([^\]\n]+)\]/i);
          const sa = t.match(/^\[(?:SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SUBAGENT_REQUEST):\s*([\s\S]+?)\]/i);
          const rm = t.match(/^\[(?:RECALL_MEMORY|SEARCH_MEMORY|SEARCH_SESSION):\s*([^\]\n]+)\]/i);
          const im = /^\[IMAGE_REQUEST:\s*([^\]\n]+)\]/i.test(t);
          return {
            isTool: true,
            searchQuery: sq && sq[1] ? sq[1].trim() : null,
            subAgentTask: sa && sa[1] ? sa[1].trim() : null,
            recallQuery: rm && rm[1] ? rm[1].trim() : null,
            isImage: im
          };
        };
        const directStreamRes = await processStreamingResponse(
          directResp,
          (chunk) => {
            if (chunk?.type === 'content' && chunk.content) {
              directAccumulated += chunk.content;
              if (directNeedsServerTool) {
                const recheck = extractToolFlag(directAccumulated);
                if (!aiDecidedSearchQuery && recheck.searchQuery) aiDecidedSearchQuery = recheck.searchQuery;
                if (!aiDecidedSubAgentTask && recheck.subAgentTask) aiDecidedSubAgentTask = recheck.subAgentTask;
                if (!aiDecidedImageRequest && recheck.isImage) aiDecidedImageRequest = true;
                if (!aiDecidedRecallQuery && recheck.recallQuery) aiDecidedRecallQuery = recheck.recallQuery;
                return;
              }
              const flagCheck = extractToolFlag(directAccumulated);
              // If the model requests a tool (search, image, subagent, browser, memory, reminder),
              // capture the full flag argument across chunks and execute it directly!
              if (flagCheck.isTool) {
                directNeedsServerTool = true;
                if (flagCheck.searchQuery) aiDecidedSearchQuery = flagCheck.searchQuery;
                if (flagCheck.subAgentTask) aiDecidedSubAgentTask = flagCheck.subAgentTask;
                if (flagCheck.isImage) aiDecidedImageRequest = true;
                if (flagCheck.recallQuery) aiDecidedRecallQuery = flagCheck.recallQuery;
                if (directTimer) { clearInterval(directTimer); directTimer = null; }
                typingTimerRef.current = null;
                return;
              }
              // Hold the first few chars while checking if the response begins with a '[' tool flag
              const trimmedAcc = directAccumulated.trimStart().replace(/^[`"'*]+/, '').trimStart();
              if (directDisplayed.length === 0 && trimmedAcc.startsWith('[') && trimmedAcc.length < 36 && !trimmedAcc.includes(']')) {
                return;
              }
              clearLoadingPhaseTimers();
              directTarget = sanitizeStreamingText(directAccumulated);
              startDirectTyping();
            }
          },
          abortController.signal,
          { isAuthenticated, isGuest, conversationId: streamingConversationId }
        );
        if (directNeedsServerTool) {
          const finalFlag = extractToolFlag(directAccumulated);
          if (!aiDecidedSearchQuery && finalFlag.searchQuery) aiDecidedSearchQuery = finalFlag.searchQuery;
          if (!aiDecidedSubAgentTask && finalFlag.subAgentTask) aiDecidedSubAgentTask = finalFlag.subAgentTask;
          if (!aiDecidedImageRequest && finalFlag.isImage) aiDecidedImageRequest = true;
          if (!aiDecidedRecallQuery && finalFlag.recallQuery) aiDecidedRecallQuery = finalFlag.recallQuery;
        }
        const cleanedDirectFinal = directNeedsServerTool ? '' : cleanResponseText(directAccumulated);
        if (cleanedDirectFinal && cleanedDirectFinal.trim()) {
          directTarget = cleanedDirectFinal;
          directFinished = true;
          startDirectTyping();
          let directWait = 0;
          while (!abortController.signal.aborted && (directDisplayed.length < directTarget.length || directTimer !== null) && directWait < 2500) {
            directWait++;
            await new Promise((r) => setTimeout(r, 14));
          }
          if (directTimer) { clearInterval(directTimer); directTimer = null; }
          typingTimerRef.current = null;
          finishStreaming(placeholderId, cleanedDirectFinal, directStreamRes?.usage || null);
          if (!isPrivateTurn) {
            const hasExplicitTag = /\[(MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|MEMORY_RECALL):/i.test(directAccumulated);
            triggerMemoryActionsIfNeeded(placeholderId, directAccumulated);
            const autoSaved = memoryService.ingestCompletedTurn(
              fullMessage,
              cleanedDirectFinal,
              streamingConversationId,
              activeConv?.title || '',
              userLanguage,
              hasExplicitTag
            );
            const savedMem = autoSaved?.memory || (autoSaved?.id ? autoSaved : null);
            if (savedMem && savedMem.content) {
              const autoKey = `${placeholderId}_AUTO_${savedMem.id}`;
              setMessages((prev) => prev.map((m) => (
                m.id === placeholderId
                  ? {
                    ...m,
                    memoryActions: [...(m.memoryActions || []).filter((a) => a.id !== autoKey), {
                      id: autoKey,
                      memoryId: savedMem.id || null,
                      type: autoSaved?.updated ? 'update' : 'save',
                      tool: 'memory_user_edits',
                      operation: autoSaved?.updated ? 'str_replace' : 'create',
                      status: 'done',
                      label: userLanguage === 'id' ? 'Memori diperbarui' : 'Updated memory',
                      category: savedMem.type || 'profil',
                      detail: savedMem.content,
                      content: savedMem.content,
                      previousContent: autoSaved?.previousContent || null,
                      timestamp: Date.now()
                    }]
                  }
                  : m
              )));
            }
          }
          triggerInlineImageIfNeeded(placeholderId, directAccumulated);
          if (!isPrivateTurn && streamingConversationId) {
            setTimeout(() => generateChatTitle(streamingConversationId), 250);
          }
          return;
        }
        if (directTimer) { clearInterval(directTimer); directTimer = null; }
        typingTimerRef.current = null;
        if (aiDecidedImageRequest) {
          finishStreaming(placeholderId, '', directStreamRes?.usage || null);
          triggerInlineImageIfNeeded(placeholderId, directAccumulated);
          return;
        }
        if (aiDecidedSearchQuery) {
          currentConversationHistoryRef.current = updatedConversationHistory;
          triggerWebSearchIfNeeded(placeholderId, `[SEARCH_REQUEST: ${aiDecidedSearchQuery}]`);
          return;
        }
        if (aiDecidedRecallQuery && !isPrivateTurn) {
          currentConversationHistoryRef.current = updatedConversationHistory;
          triggerRecallMemoryIfNeeded(placeholderId, `[RECALL_MEMORY: ${aiDecidedRecallQuery}]`);
          return;
        }
      } catch (directErr) {
        if (abortController.signal.aborted || directErr?.name === 'AbortError' || isUserStoppedRef.current) {
          if (typingTimerRef.current) { clearInterval(typingTimerRef.current); typingTimerRef.current = null; }
          clearLoadingPhaseTimers();
          isProcessingRef.current = false;
          setConvLoading(false);
          setLoading(false);
          setLoadingPhase(null);
          setIsSendGenerating(false);
          isSendGeneratingRef.current = false;
          return;
        }
        console.warn('[ChatBot] Instant Edge stream fell back to server job:', directErr?.message || directErr);
      }
    }

    try {
      const startRes = await startServerChatJob({
        message: fullMessage,
        conversationHistory: updatedConversationHistory,
        language: userLanguage,
        conversationId: streamingConversationId,
        personality: selectedPersonality,
        deepernovaModel: selectedModel,
        isGuest,
        userName: userName || user?.name,
        sessionMessageCount: sessionMessageCount + 1,
        uploadedImages: imagesToPass,
        enableReasoning: effectiveEnableReasoning,
        enableWebSearch: true,
        browserAgentMode: 'auto',
        isPrivateMode: isPrivateTurn,
        userMessageId: userMessageForChat.id,
        assistantMessageId: placeholderId,
        userPrompt: cleanUserText || fullMessage,
        searchQuery: aiDecidedSearchQuery || upfrontSearchQuery || null,
        subAgentTask: aiDecidedSubAgentTask || null,
        abortController
      });

      const resolvedSessionId = startRes?.sessionId || streamingConversationId;
      const resolvedJobId = startRes?.jobId;
      if (!resolvedJobId) {
        throw new Error('Server did not return a valid job ID');
      }

      jobAcceptedOnServer = true;
      autoRetryCountRef.current = 0;

      if (resolvedSessionId) {
        currentConversationIdRef.current = resolvedSessionId;
        if (resolvedSessionId !== currentConversationId) {
          lastLoadedConversationIdRef.current = resolvedSessionId;
          setCurrentConversationId(resolvedSessionId);
        }
        abortControllersMapRef.current.set(resolvedSessionId, abortController);
      }

      if (!isPrivateTurn) {
        rememberPendingJob({
          jobId: resolvedJobId,
          sessionId: resolvedSessionId,
          userMessageId: userMessageForChat.id,
          assistantMessageId: placeholderId,
          userPrompt: cleanUserText || fullMessage,
          startedAt: Date.now()
        });

        const initialServerMemActions = Array.isArray(startRes?.memoryActions) ? startRes.memoryActions : [];
        if (initialServerMemActions.length > 0 && currentConversationIdRef.current === resolvedSessionId) {
          setMessages((prev) => prev.map((m) => (
            m.id === placeholderId
              ? { ...m, memoryActions: [...(m.memoryActions || []).filter((a) => !initialServerMemActions.some((s) => s.id === a.id)), ...initialServerMemActions] }
              : m
          )));
        }

        const initialBotForState = upfrontSearchQuery
          ? {
            ...botMessage,
            text: '',
            isStreaming: false,
            isSearching: true,
            searchQuery: upfrontSearchQuery,
            searchResults: null,
            searchSources: [],
            searchSteps: [{ query: upfrontSearchQuery, isSearching: true, sources: [], images: [] }],
            ...(initialServerMemActions.length > 0 ? { memoryActions: initialServerMemActions } : {})
          }
          : {
            ...botMessage,
            ...(initialServerMemActions.length > 0 ? { memoryActions: initialServerMemActions } : {})
          };
        const nextMsgsForConv = [...updatedConversationHistory, initialBotForState];
        const firstUser = nextMsgsForConv.find(m => m.sender === 'user' || m.role === 'user');
        const fallbackTitle = firstUser ? (firstUser.text || firstUser.content || '').slice(0, 32) : 'Obrolan AI';

        setConversations((prevConvs) => {
          const prevArr = Array.isArray(prevConvs) ? prevConvs : [];
          const existing = prevArr.find(c => String(c.id) === String(resolvedSessionId));
          const updatedConv = existing
            ? {
              ...existing,
              messages: nextMsgsForConv,
              isLoading: true,
              updatedAt: new Date().toISOString()
            }
            : {
              id: resolvedSessionId,
              title: fallbackTitle,
              messages: nextMsgsForConv,
              isLoading: true,
              updatedAt: new Date().toISOString()
            };
          const updatedList = [updatedConv, ...prevArr.filter(c => String(c.id) !== String(resolvedSessionId))];
          conversationsRef.current = updatedList;
          return updatedList;
        });

        try {
          memoryService.processConversation([...messages, userMessageForChat], resolvedSessionId, userLanguage);
        } catch (_memErr) { }
      }

      await attachToServerChatJob(resolvedJobId, {
        sessionId: resolvedSessionId,
        assistantMessageId: placeholderId,
        userMessageId: userMessageForChat.id,
        userPrompt: cleanUserText || fullMessage,
        isPrivateTurn,
        enableReasoning: effectiveEnableReasoning,
        attachedFilesForTurn,
        updatedConversationHistory,
        abortController
      });
    } catch (err) {
      if (statusUpdateIntervalRef.current) {
        clearInterval(statusUpdateIntervalRef.current);
        statusUpdateIntervalRef.current = null;
      }
      clearLoadingPhaseTimers();
      if (timeoutInternetCheckRef.current) {
        clearTimeout(timeoutInternetCheckRef.current);
        timeoutInternetCheckRef.current = null;
      }

      const isAborted = isUserStoppedRef.current ||
        abortController?.signal?.aborted ||
        err?.name === 'AbortError' ||
        (err?.message && /abort|cancel/i.test(err.message));

      if (isAborted) {
        if (
          isSearchAbortedRef.current ||
          isRecallAbortedRef.current ||
          triggeredSearchRequestsRef.current.has(placeholderId) ||
          triggeredRecallRequestsRef.current.has(placeholderId)
        ) {
          return;
        }
        autoRetryCountRef.current = 0;
        partialMessageIdRef.current = null;
        isProcessingRef.current = false;
        setConvLoading(false);
        setLoading(false);
        setLoadingPhase(null);
        showErrorBanner(userLanguage === 'id' ? 'Permintaan dihentikan.' : 'Request stopped.');
        return;
      }

      if (!jobAcceptedOnServer) {
        if (err?.tokenLimitError || err?.status === 429) {
          setInputValue(lastSentUserInputTextRef.current || fullMessage || '');
          if (placeholderId || lastSentUserMessageIdRef.current) {
            setMessages((prev) =>
              prev.filter((m) => m.id !== placeholderId && m.id !== lastSentUserMessageIdRef.current)
            );
          }
          showAlert(
            err?.message || (
              userLanguage === 'id'
                ? '⚠️ Batas penggunaan token tercapai. Silakan coba lagi nanti.'
                : '⚠️ Token limit reached. Please try again later.'
            ),
            'error',
            5000
          );
        } else {
          // Automatic seamless Edge /api/chat failover so chat NEVER stalls with a disconnect popup
          let fallbackSucceeded = false;
          try {
            console.warn('[ChatBot] Server job start failed, failing over to Vercel Edge /api/chat:', err?.message || err);
            const fallbackResp = await sendMessageToGrok(
              fullMessage,
              updatedConversationHistory,
              userLanguage,
              streamingConversationId,
              selectedPersonality,
              abortController,
              selectedModel,
              isAuthenticated,
              isGuest,
              userName || user?.name || '',
              sessionMessageCount + 1,
              imagesToPass,
              effectiveEnableReasoning,
              true,
              isPrivateTurn
            );
            let edgeAccumulated = '';
            let edgeTarget = '';
            let edgeDisplayed = '';
            let edgeReasoning = '';
            let edgeFinished = false;
            let edgeTimer = null;
            const startEdgeTyping = () => {
              if (edgeTimer || abortController.signal.aborted) return;
              edgeTimer = setInterval(() => {
                if (abortController.signal.aborted) {
                  clearInterval(edgeTimer);
                  edgeTimer = null;
                  return;
                }
                if (edgeDisplayed.length < edgeTarget.length) {
                  const diff = edgeTarget.length - edgeDisplayed.length;
                  const step = getSmoothTypingStep(diff, edgeFinished);
                  edgeDisplayed += edgeTarget.slice(edgeDisplayed.length, edgeDisplayed.length + step);
                  currentStreamingTextRef.current = edgeDisplayed;
                  setMessages((prev) =>
                    prev.map((m) => (m.id === placeholderId ? { ...m, text: edgeDisplayed, isReasoning: false, isThinking: false, isStreaming: true } : m))
                  );
                } else if (edgeFinished) {
                  clearInterval(edgeTimer);
                  edgeTimer = null;
                }
              }, 20);
              typingTimerRef.current = edgeTimer;
            };
            await processStreamingResponse(
              fallbackResp,
              (chunk) => {
                if (chunk?.type === 'reasoning') {
                  if (effectiveEnableReasoning) {
                    edgeReasoning += chunk.content || '';
                    setMessages((prev) =>
                      prev.map((m) => (m.id === placeholderId ? { ...m, reasoningText: edgeReasoning, isReasoning: true, isThinking: false, isStreaming: true } : m))
                    );
                  }
                } else if (chunk?.type === 'content') {
                  edgeAccumulated += chunk.content || '';
                  edgeTarget = sanitizeStreamingText(edgeAccumulated);
                  startEdgeTyping();
                }
              },
              abortController.signal,
              { isAuthenticated, isGuest, conversationId: streamingConversationId }
            );
            // Jalur cadangan juga harus menjalankan search, bukan menghapus flag lalu dianggap gagal
            if (/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):\s*.+?\]/i.test(edgeAccumulated)) {
              if (edgeTimer) { clearInterval(edgeTimer); edgeTimer = null; }
              typingTimerRef.current = null;
              triggerWebSearchIfNeeded(placeholderId, edgeAccumulated);
              return;
            }
            const cleanedEdgeFinal = cleanResponseText(edgeAccumulated);
            edgeTarget = cleanedEdgeFinal;
            edgeFinished = true;
            startEdgeTyping();
            let edgeWait = 0;
            while (!abortController.signal.aborted && (edgeDisplayed.length < edgeTarget.length || edgeTimer !== null) && edgeWait < 2500) {
              edgeWait++;
              await new Promise((r) => setTimeout(r, 14));
            }
            if (edgeTimer) {
              clearInterval(edgeTimer);
              edgeTimer = null;
            }
            typingTimerRef.current = null;
            finishStreaming(placeholderId, cleanedEdgeFinal, null);
            fallbackSucceeded = Boolean(cleanedEdgeFinal && cleanedEdgeFinal.trim());
          } catch (edgeErr) {
            console.warn('[ChatBot] Edge /api/chat failover also failed:', edgeErr?.message || edgeErr);
          }

          if (!fallbackSucceeded) {
            setInputValue(lastSentUserInputTextRef.current || fullMessage || '');
            if (placeholderId || lastSentUserMessageIdRef.current) {
              setMessages((prev) =>
                prev.filter((m) => m.id !== placeholderId && m.id !== lastSentUserMessageIdRef.current)
              );
            }
            setConnectionErrorMessage(
              userLanguage === 'id'
                ? 'Pesan Anda tidak terkirim karena masalah koneksi internet. Teks Anda telah dikembalikan ke kolom input.'
                : 'Your message was not sent due to network connection issues. Your text has been restored to the input box.'
            );
            setShowConnectionErrorModal(true);
          }
        }

        autoRetryCountRef.current = 0;
        setConvLoading(false);
        setLoading(false);
        setIsSendGenerating(false);
        isSendGeneratingRef.current = false;
        isProcessingRef.current = false;
      } else {
        // Once the server has accepted the background job, never show offline rollback modal on transient socket drops
        console.warn('[ChatBot] Server job accepted; keeping optimistic message active:', err?.message || err);
      }
      abortControllerRef.current = null;
      if (streamingConversationId) {
        abortControllersMapRef.current.delete(streamingConversationId);
      }
    } finally {
      if (statusUpdateIntervalRef.current) {
        clearInterval(statusUpdateIntervalRef.current);
        statusUpdateIntervalRef.current = null;
      }
      clearLoadingPhaseTimers();
      if (timeoutInternetCheckRef.current) {
        clearTimeout(timeoutInternetCheckRef.current);
        timeoutInternetCheckRef.current = null;
      }
      if (
        !isSearchAbortedRef.current &&
        !isRecallAbortedRef.current &&
        !triggeredSearchRequestsRef.current.has(placeholderId) &&
        !triggeredRecallRequestsRef.current.has(placeholderId)
      ) {
        isProcessingRef.current = false;
        setIsSendGenerating(false);
        isSendGeneratingRef.current = false;
        setLoading(false);
        setConvLoading(false);
        console.log('[ChatBot] 🔓 Finished message processing & fully restored send button');
      }
    }
  };

  const triggerInlineImageIfNeeded = (messageId, text) => {
    if (!text) return;

    // Find all matches globally
    const matches = [...text.matchAll(/\[IMAGE_REQUEST:\s*(.+?)\]/g)];
    if (matches.length === 0) return;

    // Check if we already processed this messageId
    if (triggeredImageRequestsRef.current.has(messageId)) {
      return;
    }
    triggeredImageRequestsRef.current.add(messageId);

    console.log(`[ChatBot] 🎨 IMAGE_REQUESTs detected: ${matches.length} images for message ${messageId}`);

    // Initialize states for all detected images
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId
          ? {
            ...msg,
            isImageGenerating: true,
            imageUrls: msg.imageUrls || [],
            imageErrors: msg.imageErrors || [],
            imageGeneratingStates: matches.map(() => true)
          }
          : msg
      )
    );

    // Process each image request in parallel
    matches.forEach((match, index) => {
      const imagePrompt = match[1].trim();
      setTimeout(async () => {
        try {
          console.log(`[ChatBot] Starting in-place image #${index + 1} generation for:`, imagePrompt);
          let englishPrompt = await ImageGenerationService.generateEnglishImagePrompt(imagePrompt);
          if (!englishPrompt) {
            englishPrompt = ImageGenerationService.translateToEnglish(imagePrompt);
          }
          const refinedPrompt = ImageGenerationService.enhancePrompt(englishPrompt);

          const imageAbortController = new AbortController();
          abortControllersMapRef.current.set(`image-${messageId}-${index}`, imageAbortController);

          const availableRefList = (capturedRefImagesRef.current && capturedRefImagesRef.current.length > 0)
            ? capturedRefImagesRef.current
            : ((uploadedImages && uploadedImages.length > 0)
              ? uploadedImages
              : (activeImageFollowUps && activeImageFollowUps.length > 0 ? activeImageFollowUps : []));

          // Helper to find targeted photo index from prompt (1st, 2nd, 3rd, 4th, etc.)
          const findTargetPhotoIndex = (text = '') => {
            if (!text || typeof text !== 'string') return -1;
            const lower = text.toLowerCase();
            if (/\b(?:foto|gambar|image|picture|slide)\s*(?:ke-?5|kelima|5|five)\b|\b(?:ke-?5|kelima)\s*(?:foto|gambar)\b/i.test(lower)) return 4;
            if (/\b(?:foto|gambar|image|picture|slide)\s*(?:ke-?4|keempat|4|four)\b|\b(?:ke-?4|keempat)\s*(?:foto|gambar)\b/i.test(lower)) return 3;
            if (/\b(?:foto|gambar|image|picture|slide)\s*(?:ke-?3|ketiga|3|three)\b|\b(?:ke-?3|ketiga)\s*(?:foto|gambar)\b/i.test(lower)) return 2;
            if (/\b(?:foto|gambar|image|picture|slide)\s*(?:ke-?2|kedua|2|two|second)\b|\b(?:ke-?2|kedua)\s*(?:foto|gambar)\b/i.test(lower)) return 1;
            if (/\b(?:foto|gambar|image|picture|slide)\s*(?:ke-?1|pertama|kesatu|1|one|first)\b|\b(?:ke-?1|pertama|kesatu)\s*(?:foto|gambar)\b/i.test(lower)) return 0;
            if (/\b(?:foto|gambar|image)\s*(?:terakhir|paling akhir|last)\b/i.test(lower)) return 999;
            return -1;
          };

          // Smart reference image picker based on imagePrompt, userPrompt, or iteration index
          let activeRefObj = null;
          if (availableRefList.length > 0) {
            const promptTargetIdx = findTargetPhotoIndex(imagePrompt);
            const userTargetIdx = findTargetPhotoIndex(lastSentUserInputTextRef.current || '');

            if (promptTargetIdx >= 0) {
              activeRefObj = promptTargetIdx === 999
                ? availableRefList[availableRefList.length - 1]
                : (availableRefList[promptTargetIdx] || availableRefList[0]);
            } else if (userTargetIdx >= 0) {
              activeRefObj = userTargetIdx === 999
                ? availableRefList[availableRefList.length - 1]
                : (availableRefList[userTargetIdx] || availableRefList[0]);
            } else if (matches.length > 1) {
              activeRefObj = availableRefList[index] || availableRefList[0];
            } else {
              activeRefObj = availableRefList[0];
            }
          }

          const refImg = activeRefObj ? (activeRefObj.dataUrl || activeRefObj.url || activeRefObj.base64 || (typeof activeRefObj === 'string' ? activeRefObj : null)) : null;
          console.log(`[ChatBot] Generating image #${index + 1} with targeted reference image:`, refImg ? (typeof refImg === 'string' ? refImg.substring(0, 30) + '...' : 'present') : 'none');

          const imageData = await ImageGenerationService.generateImage(
            refinedPrompt,
            '1024x1024',
            currentConversationId,
            null,
            refImg,
            imageAbortController.signal
          );

          console.log(`[ChatBot] Image #${index + 1} generated successfully:`, imageData.image.url);

          setMessages((prev) => {
            const updated = prev.map((msg) => {
              if (msg.id === messageId) {
                const newUrls = [...(msg.imageUrls || [])];
                newUrls[index] = imageData.image.url;

                const newStates = [...(msg.imageGeneratingStates || [])];
                newStates[index] = false;

                // Keep legacy fields populated using the first generated image
                const firstUrl = newUrls.find(u => u) || imageData.image.url;

                return {
                  ...msg,
                  imageUrl: firstUrl,
                  imageUrls: newUrls,
                  imageGeneratingStates: newStates,
                  isImage: false,
                  isImageGenerating: newStates.some(state => state)
                };
              }
              return msg;
            });

            if (!isPrivateSession(currentConversationId)) {
              setConversations((prevConvs) => {
                const updatedConvs = prevConvs.map(conv =>
                  conv.id === currentConversationId
                    ? { ...conv, messages: updated, updatedAt: new Date().toISOString() }
                    : conv
                );
                ConversationPersistenceService.saveConversations(updatedConvs, isAuthenticated, isGuest)
                  .catch(err => console.error('[ChatBot] Error saving conversation:', err));
                return updatedConvs;
              });
            }

            return updated;
          });

          abortControllersMapRef.current.delete(`image-${messageId}-${index}`);
        } catch (err) {
          console.error(`[ChatBot] Error generating image #${index + 1}:`, err);
          const isSafetyErr = err.message && (err.message.includes('melanggar kebijakan') || err.message.includes('kebijakan'));
          const displayErrorMessage = isSafetyErr ? err.message : 'Model gambar sedang sangat sibuk, coba lagi nanti.';

          setMessages((prev) =>
            prev.map((msg) => {
              if (msg.id === messageId) {
                const newErrors = [...(msg.imageErrors || [])];
                newErrors[index] = displayErrorMessage;

                const newStates = [...(msg.imageGeneratingStates || [])];
                newStates[index] = false;

                return {
                  ...msg,
                  imageErrors: newErrors,
                  imageGeneratingStates: newStates,
                  isImageGenerating: newStates.some(state => state)
                };
              }
              return msg;
            })
          );
        }
      }, index * 150);
    });
  };

  // ============================================================
  // 🔍 SHARED SEARCH EXECUTION & CONVERSATIONAL SYNTHESIS
  // Executes web search, extracts media/sources, and calls AI to synthesize
  // response in full conversation context without reciting news like a robot.
  // ============================================================
  async function executeSearchAndSynthesize({ messageId, searchQuery, userPrompt = '', baseHistory = null, usedSearches = 0 }) {
    try {
      if (isUserStoppedRef.current) {
        console.log('[ChatBot] Search cancelled early by user stop');
        return;
      }

      const isGuestMode = Boolean(isGuest || !isAuthenticated || !user);
      const allowMultiStepComparison = isComparisonSearchRequest(userPrompt || searchQuery);
      console.log(`[ChatBot] Executing web search (isGuestMode: ${isGuestMode}, multiStep: ${allowMultiStepComparison}): "${searchQuery}"`);
      // Total jatah search per jawaban = MAX_SEARCHES, dibagi antara variasi otomatis dan kata kunci baru dari AI
      const MAX_SEARCHES = 3;
      let searchCount = usedSearches;
      const keywordsOf = (q) => String(q || '').toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
        .filter((w) => w.length > 2 && !/^(yang|dan|apa|siapa|berapa|bagaimana|kapan|dimana|hari|ini|itu|terbaru|terkini|sekarang|tolong|cari|the|what|who)$/.test(w));
      const wanted = keywordsOf(searchQuery);
      const isRelevant = (r) => {
        if (!wanted.length) return true;
        const hay = `${r.title || ''} ${r.snippet || ''}`.toLowerCase();
        return wanted.filter((w) => hay.includes(w)).length >= Math.ceil(wanted.length / 2);
      };
      const variants = [...new Set([
        searchQuery,
        wanted.join(' '),
        `${wanted.join(' ')} ${new Date().getFullYear()}`,
        userPrompt
      ].map((q) => String(q || '').trim()).filter(Boolean))].slice(0, usedSearches ? 1 : 2);

      let searchData = null;
      let resultsList = [];
      let aiOverviewText = '';
      for (const query of variants) {
        if (searchCount >= MAX_SEARCHES) break;
        searchCount += 1;
        let attempt = null;
        try {
          attempt = await executeWebSearch(query, {
            isGuest: isGuestMode,
            limit: 16,
            includeImages: true,
            allowMultiStep: allowMultiStepComparison,
            userPrompt,
            language: userLanguage
          });
        } catch (searchErr) {
          console.warn('[ChatBot] Search gagal, coba kata kunci lain:', searchErr?.message);
        }
        if (isUserStoppedRef.current) return;
        const found = (attempt?.success && attempt.data?.organic_results) || [];
        searchData = searchData || attempt;
        if (found.some(isRelevant)) {
          searchData = attempt;
          resultsList = found.filter(isRelevant);
          aiOverviewText = attempt.data._ai_overview_text || '';
          break;
        }
      }
      // Tidak ada sumber bikinan: kalau tetap kosong, AI diberi tahu apa adanya
      searchData = searchData || { success: false, data: {} };

      // Extract search images from results (inline images, organic thumbnails, and news images)
      const searchImages = [];
      if (searchData.success && searchData.data) {
        // 1. Extract from inline_images
        if (searchData.data.inline_images && Array.isArray(searchData.data.inline_images)) {
          searchData.data.inline_images.forEach(img => {
            const rawImgUrl = String(img.thumbnail || img.imageUrl || img.link || '').replace(/&amp;/g, '&').trim();
            if (rawImgUrl && !rawImgUrl.endsWith('.php') && !rawImgUrl.includes('.ico') && !rawImgUrl.includes('favicons?sz=') && !rawImgUrl.startsWith('data:image/svg')) {
              let sourceDomain = '';
              if (img.source) {
                try {
                  sourceDomain = new URL(img.source).hostname.replace('www.', '');
                } catch (e) {
                  sourceDomain = img.source;
                }
              }
              searchImages.push({
                url: rawImgUrl,
                title: img.title || searchQuery,
                source: img.source || '',
                sourceDomain
              });
            }
          });
        }
        // 2. Extract from organic_results thumbnails/rich snippets
        if (searchData.data.organic_results && Array.isArray(searchData.data.organic_results)) {
          searchData.data.organic_results.forEach(result => {
            let imgUrl = result.thumbnail;
            if (!imgUrl && result.rich_snippet && result.rich_snippet.top && result.rich_snippet.top.detected_extensions) {
              imgUrl = result.rich_snippet.top.detected_extensions.thumbnail;
            }

            if (imgUrl && typeof imgUrl === 'string' && !imgUrl.endsWith('.php') && !imgUrl.includes('.ico') && !imgUrl.includes('favicons?sz=') && !imgUrl.startsWith('data:image/svg')) {
              let sourceDomain = '';
              const url = result.link || result.url || '';
              if (url) {
                try {
                  sourceDomain = new URL(url).hostname.replace('www.', '');
                } catch (e) {
                  sourceDomain = url;
                }
              }
              searchImages.push({
                url: imgUrl,
                title: result.title || searchQuery,
                source: url,
                sourceDomain
              });
            }
          });
        }
        // 3. Extract from knowledge_graph image
        if (searchData.data.knowledge_graph) {
          const kg = searchData.data.knowledge_graph;
          if (kg.image && typeof kg.image === 'string' && !kg.image.includes('favicons?sz=') && !kg.image.includes('.ico')) {
            let sourceDomain = '';
            if (kg.source) {
              try {
                sourceDomain = new URL(kg.source).hostname.replace('www.', '');
              } catch (e) {
                sourceDomain = kg.source;
              }
            }
            searchImages.push({
              url: kg.image,
              title: kg.title || searchQuery,
              source: kg.source || '',
              sourceDomain
            });
          }
          if (Array.isArray(kg.header_images)) {
            kg.header_images.forEach(img => {
              if (img.image && typeof img.image === 'string' && !img.image.includes('favicons?sz=') && !img.image.includes('.ico')) {
                searchImages.push({
                  url: img.image,
                  title: kg.title || searchQuery,
                  source: '',
                  sourceDomain: ''
                });
              }
            });
          }
        }
        // 4. Extract from news_results
        if (searchData.data.news_results && Array.isArray(searchData.data.news_results)) {
          searchData.data.news_results.forEach(news => {
            if (news.thumbnail && typeof news.thumbnail === 'string' && !news.thumbnail.includes('favicons?sz=') && !news.thumbnail.includes('.ico')) {
              let sourceDomain = '';
              if (news.link) {
                try {
                  sourceDomain = new URL(news.link).hostname.replace('www.', '');
                } catch (e) {
                  sourceDomain = news.link;
                }
              }
              searchImages.push({
                url: news.thumbnail,
                title: news.title || searchQuery,
                source: news.link || '',
                sourceDomain
              });
            }
          });
        }
      }

      // Filter duplicates
      const uniqueImages = [];
      const seenUrls = new Set();
      for (const img of searchImages) {
        if (img.url && !seenUrls.has(img.url)) {
          seenUrls.add(img.url);
          uniqueImages.push(img);
        }
      }

      // If uniqueImages is still empty or few, immediately fetch authentic verified photos from dedicated image search
      if (uniqueImages.length < 3) {
        try {
          const directImgs = await fetchImagesForQuery(searchQuery, 8);
          if (Array.isArray(directImgs)) {
            for (const dImg of directImgs) {
              const u = dImg.imageUrl || dImg.thumbnail;
              if (u && !seenUrls.has(u) && !u.includes('favicons?sz=') && !u.includes('.ico') && !u.startsWith('data:image/svg')) {
                seenUrls.add(u);
                uniqueImages.push({
                  url: u,
                  title: dImg.title || searchQuery,
                  source: dImg.link || '',
                  sourceDomain: dImg.sourceDomain || ''
                });
              }
            }
          }
        } catch (_imgErr) { }
      }

      // Verify candidate images actually download cleanly on server BEFORE passing them to UI or LLM
      let verifiedImages = [];
      if (uniqueImages.length > 0) {
        try {
          const prewarmUrls = uniqueImages
            .slice(0, 8)
            .map(i => i.url)
            .filter(u => {
              if (!u || typeof u !== 'string') return false;
              if (/\.php(?:[?#]|$)|\/ajax\/|\/rss\/articles\/|favicons\?sz=/i.test(u)) return false;
              try {
                const parsed = new URL(u);
                return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.includes('.');
              } catch {
                return false;
              }
            });
          if (prewarmUrls.length > 0) {
            const imgVerifyCtrl = new AbortController();
            const imgVerifyTimer = setTimeout(() => imgVerifyCtrl.abort(), 4000);
            try {
              const cacheResp = await fetch(`${API_BASE_URL}/api/images/cache-batch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ urls: prewarmUrls }),
                signal: imgVerifyCtrl.signal
              });
              if (cacheResp.ok) {
                const cacheData = await cacheResp.json();
                if (Array.isArray(cacheData?.validUrls)) {
                  const validSet = new Set(cacheData.validUrls);
                  verifiedImages = uniqueImages.filter(img => validSet.has(img.url));
                }
              }
            } finally {
              clearTimeout(imgVerifyTimer);
            }
          }
        } catch (_) {
          verifiedImages = [];
        }
      }

      // Map sources using uniqueImages for fallback thumbnails
      let sources = resultsList.map((item, idx) => {
        let domain = item.domain || '';
        const url = item.link || item.url || '';
        if (!domain && url) {
          try {
            domain = new URL(url).hostname;
          } catch (e) {
            domain = url;
          }
        }

        let thumbnail = item.thumbnail || null;
        if (!thumbnail && uniqueImages.length > 0) {
          const cleanDom = domain.replace('www.', '');
          const matchedImg = uniqueImages.find(img => img.sourceDomain === cleanDom);
          if (matchedImg) {
            thumbnail = matchedImg.url;
          }
        }

        return {
          title: item.title || 'Untitled',
          link: url || '#',
          url: url || '#',
          snippet: item.snippet || item.description || item.content || '',
          domain: domain,
          thumbnail: thumbnail,
          position: item.position || (idx + 1),
          accuracyScore: item.accuracyScore || item.score || null,
          score: item.score || item.accuracyScore || null,
          pagerank: item.pagerank ?? null,
          trustScore: item.trustScore ?? null,
          bm25: item.bm25 ?? null,
          isLiveNews: item.isLiveNews ?? false,
          date: item.date || item.formattedDate || null,
          publishedAt: item.publishedAt || item.published_at || null,
          sourceEngine: item.sourceEngine || (domain && (domain.includes('google') || domain.includes('serp')) ? 'Google Search (SerpAPI)' : 'DeeperNova Search')
        };
      });

      // Filter out image thumbnails or gstatic URLs so they NEVER show up as web article source bubbles
      sources = sources.filter(s => {
        if (!s || !s.link) return false;
        const l = (s.link || '').toLowerCase();
        const d = (s.domain || '').toLowerCase();
        const isImage =
          d.includes('gstatic.com') ||
          d.includes('googleusercontent.com') ||
          d.startsWith('encrypted') ||
          l.includes('encrypted-tbn') ||
          l.includes('/images?q=tbn:') ||
          isLikelyImageUrl(l);
        return !isImage;
      });


      // Neural Ranking: Sort sources by accuracy score
      sources.sort((a, b) => (Number(b.accuracyScore || b.score || 0) - Number(a.accuracyScore || a.score || 0)));
      sources.forEach((s, i) => { s.position = i + 1; });

      // Always populate foundSources state so top source bar & active sources are visible!
      setFoundSources(sources);

      // Multi-Hop Deep Search Steps & Facets Integration
      const searchFacets = searchData.data?.search_facets || [];
      const updatedSteps = [];
      if (searchFacets.length > 0) {
        updatedSteps.push({
          query: searchQuery,
          label: 'Riset Topik Utama & Berita Terkini',
          isSearching: false,
          sources: sources.slice(0, 4),
          images: verifiedImages.slice(0, 3)
        });
        searchFacets.forEach((f, idx) => {
          const facetImgs = verifiedImages.filter(img => img.facetTopic === f.topic);
          updatedSteps.push({
            query: f.query,
            label: f.label,
            isSearching: false,
            sources: sources.slice(4 + idx * 3, 4 + (idx + 1) * 3),
            images: (facetImgs.length > 0 ? facetImgs : verifiedImages.slice(3 + idx * 2)).slice(0, 3)
          });
        });
      } else {
        updatedSteps.push({
          query: searchQuery,
          label: 'Riset Komprehensif (DeeperNova & Google)',
          isSearching: false,
          sources: sources,
          images: verifiedImages.slice(0, 8)
        });
      }

      // Update message state with sources and strictly verified images
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id === messageId) {
            return {
              ...msg,
              text: '', // Strictly empty so search result bubbles appear FIRST!
              isSearching: false,
              isThinking: true,
              searchQuery: searchQuery,
              searchResults: resultsList,
              searchSources: sources,
              searchImages: verifiedImages.slice(0, 10),
              searchSteps: updatedSteps
            };
          }
          return msg;
        })
      );

      // Render search result bubbles smoothly before AI starts typing response
      await new Promise(resolve => setTimeout(resolve, 30));

      // Build high-signal, rich factual context from search results for the AI
      // Provide deep snippets (~750 chars) so the AI reads concrete numbers, quotes, and facts from Google & Deepernova!
      const topContextSources = sources.slice(0, 6);
      const searchContext = topContextSources.map((s, idx) => {
        const engineName = s.sourceEngine || 'DeeperNova Search';
        const rankBadge = `[Sumber #${idx + 1} | Mesin: ${engineName} | Relevansi: ${Math.round(s.accuracyScore || 95)}%${s.date ? ' | Tanggal: ' + s.date : ''}]`;
        const cleanSnippet = (s.snippet || s.description || s.content || '').slice(0, 480).trim();
        return `${rankBadge}\nJudul: ${s.title}\nURL: ${s.link}\nKutipan Teks & Bukti Fakta:\n${cleanSnippet}`;
      }).join('\n\n----------------------------------------\n\n');

      // Initialize context history if empty
      searchContextHistoryRef.current[messageId] = searchContextHistoryRef.current[messageId] || [];
      searchContextHistoryRef.current[messageId].push(`--- HASIL PENCARIAN WEB (Kata Kunci: "${searchQuery}") ---\n${searchContext}`);

      // Single search only — no multi-step
      const currentStep = searchContextHistoryRef.current[messageId].length;

      // Helper: replace [Sumber N] with actual markdown links and clean domain badges
      const replaceCitationsWithLinks = (text) => {
        if (!sources || sources.length === 0 || !text) return text || '';
        let res = text;
        res = res.replace(/\[Sumber\s*#?\s*(\d+)[^\]]*\](?!\()/gi, (match, numStr) => {
          const idx = parseInt(numStr, 10) - 1;
          if (idx >= 0 && idx < sources.length) {
            const s = sources[idx];
            if (!s?.link || isLikelyImageUrl(s.link)) {
              return '';
            }
            let domain = s.domain;
            if (!domain && s.link) {
              try {
                domain = new URL(s.link).hostname.replace(/^www\./i, '');
              } catch (e) {
                domain = 'Sumber ' + numStr;
              }
            }
            const cleanLabel = formatBubbleDomainLabel(domain);
            return `[${cleanLabel}](${s.link})`;
          }
          return match;
        });
        return res;
      };

      const currentTurnInput = (lastSentUserInputTextRef.current || '').trim();
      const userQuery = userPrompt || currentTurnInput || lastSentPromptRef.current || searchQuery || 'the query';
      const accumulatedHistoryContext = searchContextHistoryRef.current[messageId].join('\n\n');

      const nowTime = new Date();
      const currentYear = nowTime.getFullYear();
      const dayNameId = nowTime.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' });
      const dateFormattedId = nowTime.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' });

      const canSearchAgain = searchCount < MAX_SEARCHES;

      // Build a clear, focused conclusion prompt with strict latest-topic priority and warm, friendly tone
      let conclusionPrompt = `[INSTRUKSI SISTEM: Waktu saat ini adalah tahun ${currentYear}, hari ${dayNameId}, ${dateFormattedId}. DILARANG mengucapkan terima kasih atas hasil pencarian atau menyebut "terima kasih atas informasinya". Pengguna TIDAK memberikan data ini; data ini didapat otomatis oleh mesin pencari internal. Bersikaplah SANGAT RAMAH, hangat, santun, dan solutif. DILARANG kaku dan DILARANG memanggil dengan sebutan "bro", "cuy", atau bahasa gaul canggung. Pahami Pertanyaan Pengguna sesuai konteks obrolan sebelumnya; kalau topiknya baru, fokus ke topik baru. LANGSUNG jawab pertanyaan pengguna secara ramah, komprehensif, terstruktur, dan akurat.]\n\n`;
      conclusionPrompt += `Pertanyaan Pengguna: "${userQuery}"\n\n`;
      conclusionPrompt += `--- DATA HASIL PENCARIAN WEB TERVERIFIKASI ---\n${accumulatedHistoryContext}\n\n`;
      if (aiOverviewText) {
        conclusionPrompt += `--- RINGKASAN INTISARI PENCARIAN ---\n${aiOverviewText}\n\n`;
      }

      // 🌟 Extract and inject ONLY Verified Real Images (already confirmed downloadable)
      if (verifiedImages.length > 0) {
        const topImages = verifiedImages.slice(0, 5);
        conclusionPrompt += `--- DAFTAR FOTO TERVERIFIKASI (SUDAH SIAP TAMPIL) ---\n` +
          topImages.map((img, idx) => {
            const cleanTitle = (img.title || searchQuery).replace(/[\[\]]/g, '').trim();
            return `[Foto #${idx + 1}] "${cleanTitle}" | URL: ${img.url}`;
          }).join('\n') +
          `\n\n📌 ATURAN FOTO:\n` +
          `- Boleh sisipkan 1-${Math.min(4, topImages.length)} foto relevan dari daftar URL di atas memakai \`![Keterangan](URL_Foto)\` tepat di bawah subjudul terkait.\n` +
          `- DILARANG mengarang URL gambar di luar daftar di atas atau menuliskan \`[Foto](URL)\` tanpa \`!\`.\n\n`;
      } else {
        conclusionPrompt += `--- CATATAN MEDIA ---\n- Tidak ada foto terverifikasi yang dapat dimuat. DILARANG menyisipkan sintaks gambar \`![...](...)\` maupun mengarang URL gambar.\n\n`;
      }

      // Check if user is asking for comparison (e.g. A vs B, bandingkan X dan Y)
      const isComparisonQuery = /\b(?:bandingkan|perbedaan|bagusan\s+mana|pilih\s+mana|vs\.?|versus|compare)\b/i.test(userQuery);
      if (isComparisonQuery) {
        conclusionPrompt += `--- PANDUAN KHUSUS PERBANDINGAN KOMPREHENSIF (WAJIB) ---
- Lakukan perbandingan seimbang & mendalam antara kedua entitas berdasarkan data riil dari Google & Deepernova di atas.
- Sajikan perbandingan spesifikasi/fitur kunci, kelebihan dan kekurangan masing-masing dalam format yang jelas (poin-poin atau tabel ringkas).
- Berikan kesimpulan atau rekomendasi akhir yang tegas dan aplikatif bagi pengguna.\n\n`;
      }
      conclusionPrompt += `--- PANDUAN JAWABAN PENCARIAN ---
- Bersikaplah ramah, santun, dan langsung mulai jawaban di paragraf pertama (JANGAN berterima kasih atas hasil pencarian; tahun sekarang ${currentYear}, tanggal ${dateFormattedId}).
- STRICT ANTI-HALUSINASI: Hanya nyatakan fakta, angka, tanggal, nama tokoh, dan detail yang BENAR-BENAR ada pada DATA HASIL PENCARIAN WEB di atas. DILARANG mengarang detail yang tidak tertulis di sumber; jika ada detail yang belum disebut sumber, katakan apa adanya.
- Awali 1-2 kalimat ringkasan inti, gunakan subjudul \`###\`, buat poin berjudul **tebal**, pisahkan paragraf dengan blank line, dan tebalkan angka/tanggal penting.
- Sajikan penjelasan lengkap dan mengalir dengan sitasi link ringkas \`[Nama Web](URL)\` di akhir kalimat penting (dilarang membuat sitasi untuk URL gambar).
- Jawab pertanyaan "${userQuery}" sesuai konteks obrolan. Data web yang membahas hal lain WAJIB diabaikan.`;
      if (canSearchAgain) {
        conclusionPrompt += `\n\nSEBELUM MENJAWAB, CEK: apakah data web di atas sesuai konteks obrolan dan menjawab pertanyaan? Jika TIDAK, balas HANYA satu baris [SEARCH_REQUEST: kata kunci baru yang berbeda dan memuat subjek obrolan]. Sisa jatah search: ${MAX_SEARCHES - searchCount}.`;
      } else {
        conclusionPrompt += `\n\nJatah search HABIS. DILARANG menulis [SEARCH_REQUEST]. Kalau data tidak sesuai konteks, jangan terbawa: bilang singkat belum ketemu, lalu lanjutkan obrolan secara nyambung tanpa mengarang.`;
      }
      if (resultsList.length === 0) {
        conclusionPrompt += `\n\nPENCARIAN TIDAK MENEMUKAN HASIL RELEVAN. Jika tidak bisa search lagi, katakan singkat bahwa informasinya belum ditemukan dan tetap nyambung dengan obrolan. DILARANG mengarang fakta, angka, atau sumber.`;
      }

      const activePersonalityAppend = PERSONALITIES[selectedPersonality]?.systemPromptAppend || '';
      if (activePersonalityAppend) {
        conclusionPrompt += `\n\n${activePersonalityAppend}\n`;
      }

      console.log(`[ChatBot] Sending search results to Deepernova for step ${currentStep} conclusion...`);

      if (isUserStoppedRef.current) {
        console.log('[ChatBot] Search conclusion cancelled early by user stop');
        return;
      }

      // Build history with clean conversational turns (omit pending message and search request flags)
      const sourceHistory = Array.isArray(baseHistory) && baseHistory.length > 0
        ? baseHistory
        : ((currentConversationHistoryRef.current && currentConversationHistoryRef.current.length > 0) ? currentConversationHistoryRef.current : messages);
      const cleanHistoryForSearch = sourceHistory
        .filter(msg => msg && msg.id !== messageId)
        .filter(msg => {
          const txt = (msg.text || msg.content || '').trim();
          return !/^\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):/i.test(txt) && !msg.isSearching;
        })
        .slice(-6); // Cukup untuk memahami pertanyaan lanjutan

      const newAbortController = new AbortController();
      abortControllerRef.current = newAbortController;
      if (currentConversationId) {
        abortControllersMapRef.current.set(currentConversationId, newAbortController);
      }

      const botResponse = await sendMessageToGrok(
        conclusionPrompt,
        cleanHistoryForSearch,
        userLanguage,
        currentConversationId,
        selectedPersonality,
        newAbortController,
        selectedModel,
        isAuthenticated,
        isGuest,
        userName || user?.name,
        sessionMessageCount + 2,
        [],
        false, // enableReasoning = false (ALWAYS disabled for search conclusion so it reads & summarizes news immediately!)
        true,
        isPrivateSession(currentConversationId)
      );

      let finalResponseText = '';
      let displayedSearchText = '';
      let searchStreamFinished = false;
      let searchTypingTimer = null;
      let searchReasoningText = '';
      let isSearchReasoning = false;
      let searchReasoningStartTime = null;
      let searchReasoningDuration = null;

      const startSearchTypingAnimation = () => {
        if (searchTypingTimer) return;
        searchTypingTimer = setInterval(() => {
          if (displayedSearchText.length < finalResponseText.length) {
            const diff = finalResponseText.length - displayedSearchText.length;
            const baseStep = getSmoothTypingStep(diff, searchStreamFinished, displayedSearchText.length, finalResponseText.length);
            const step = searchStreamFinished ? Math.max(baseStep, Math.ceil(diff / 3), 24) : baseStep;

            displayedSearchText += finalResponseText.substr(displayedSearchText.length, step);

            const now = Date.now();
            if (now - lastScrollTickRef.current > 75) {
              lastScrollTickRef.current = now;
              smoothAutoScroll();
            }

            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId
                  ? {
                    ...msg,
                    text: sanitizeStreamingText(displayedSearchText),
                    isThinking: false,
                    isStreaming: true,
                    isSearching: false,
                    searchSources: (msg.searchSources && msg.searchSources.length > 0) ? msg.searchSources : sources,
                    searchSteps: (msg.searchSteps && msg.searchSteps.length > 0)
                      ? msg.searchSteps.map(s => ({ ...s, isSearching: false, sources: (s.sources && s.sources.length > 0) ? s.sources : sources }))
                      : [{ query: searchQuery, isSearching: false, sources: sources, images: verifiedImages.slice(0, 6) }],
                    reasoningText: searchReasoningText || msg.reasoningText,
                    reasoningDuration: searchReasoningDuration || msg.reasoningDuration,
                    isReasoning: isSearchReasoning,
                    isReasoningComplete: !isSearchReasoning && !!(searchReasoningText || msg.reasoningText)
                  }
                  : msg
              )
            );
          } else if (searchStreamFinished) {
            clearInterval(searchTypingTimer);
            searchTypingTimer = null;
          }
        }, 18);
      };

      await processStreamingResponse(botResponse, (chunk) => {
        // 1. Handle live reasoning chunk from reasoning models
        if (typeof chunk === 'object' && chunk.type === 'reasoning') {
          if (!searchReasoningStartTime) {
            searchReasoningStartTime = Date.now();
          }
          isSearchReasoning = true;
          searchReasoningText += chunk.content;

          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === messageId
                ? {
                  ...msg,
                  reasoningText: searchReasoningText,
                  isReasoning: true,
                  isThinking: true,
                  isStreaming: true
                }
                : msg
            )
          );
          return;
        }

        // 2. Handle regular text content chunk
        const textChunk = typeof chunk === 'object' ? (chunk.type === 'content' ? chunk.content : '') : (typeof chunk === 'string' ? chunk : '');
        if (textChunk) {
          if (isSearchReasoning && !searchReasoningDuration) {
            searchReasoningDuration = Math.max(0.1, ((Date.now() - searchReasoningStartTime) / 1000)).toFixed(1);
            isSearchReasoning = false;
          }
          finalResponseText += textChunk;
          const head = finalResponseText.trimStart();
          const maybeFlag = head.startsWith('[') && (head.length < 17 || /^\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):/i.test(head));
          if (!maybeFlag) startSearchTypingAnimation();
        }
      }, newAbortController.signal);

      // AI menilai hasil tidak sesuai konteks: cari lagi dengan kata kunci baru
      const retryFlag = /\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):\s*([^\]\n]+)\]/i;
      const retryMatch = finalResponseText.match(retryFlag);
      if (retryMatch) {
        if (searchTypingTimer) {
          clearInterval(searchTypingTimer);
          searchTypingTimer = null;
        }
        if (isUserStoppedRef.current) return;
        if (canSearchAgain) {
          delete searchContextHistoryRef.current[messageId]; // hasil yang melenceng dibuang
          setMessages((prev) => prev.map((msg) => (msg.id === messageId
            ? { ...msg, text: '', isSearching: true, isThinking: false, searchQuery: retryMatch[1].trim() }
            : msg)));
          await executeSearchAndSynthesize({ messageId, searchQuery: retryMatch[1].trim(), userPrompt, baseHistory, usedSearches: searchCount });
          return;
        }
        finalResponseText = finalResponseText.replace(new RegExp(retryFlag.source, 'gi'), '').trim()
          || 'Aku belum ketemu informasi yang pas soal itu. Boleh kasih detail tambahan?';
        searchReasoningText = '';
      }

      searchStreamFinished = true;
      if (isSearchReasoning) {
        isSearchReasoning = false;
        if (searchReasoningStartTime && !searchReasoningDuration) {
          searchReasoningDuration = Math.max(0.1, ((Date.now() - searchReasoningStartTime) / 1000)).toFixed(1);
        }
      }

      // GUARANTEE: NEVER RETURN EMPTY AFTER SEARCH!
      if (!finalResponseText || !finalResponseText.trim()) {
        const candidateReasoning = (searchReasoningText || '').trim();
        if (candidateReasoning) {
          console.warn('[ChatBot] Search conclusion stream ended with reasoning but empty text. Extracting answer...');
          const extracted = extractResponseFromReasoning(candidateReasoning);
          if (extracted && extracted.trim()) {
            finalResponseText = extracted;
          }
        }

        if (!finalResponseText || !finalResponseText.trim()) {
          console.warn('[ChatBot] Synthesizing verified answer directly from search results...');
          if (aiOverviewText && aiOverviewText.trim()) {
            finalResponseText = aiOverviewText.trim();
          } else if (sources && sources.length > 0) {
            const topSources = sources.slice(0, 4);
            const bulletPoints = topSources
              .filter(s => s.snippet && s.snippet.trim())
              .map((s) => `- **${s.title}**: ${s.snippet} [${s.domain || 'Sumber'}](${s.link})`)
              .join('\n\n');
            finalResponseText = `Berdasarkan penelusuran web terkini mengenai **${userQuery}**:\n\n${bulletPoints}`;
          } else {
            finalResponseText = generateInstantBoronResponse(userQuery);
          }
        }
        displayedSearchText = finalResponseText;
      }

      // Guarantee: If sources is empty but text contains markdown links, parse them into sources so bubbles definitely show!
      if ((!sources || sources.length === 0) && finalResponseText) {
        const linkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s\)]+)\)/g;
        let match;
        const seenLinks = new Set();
        while ((match = linkRegex.exec(finalResponseText)) !== null) {
          const title = match[1];
          const link = match[2];
          if (!seenLinks.has(link)) {
            seenLinks.add(link);
            let domain = '';
            try { domain = new URL(link).hostname; } catch (e) { domain = link; }
            sources.push({
              title,
              link,
              snippet: title,
              domain: domain || 'Web',
              thumbnail: null
            });
          }
        }
      }

      startSearchTypingAnimation();

      // Wait for typing animation to catch up completely with smooth, fluid pace
      let searchCatchUpWaitCount = 0;
      while ((displayedSearchText.length < finalResponseText.length || searchTypingTimer !== null) && searchCatchUpWaitCount < 600) {
        searchCatchUpWaitCount++;
        if (newAbortController.signal.aborted || isUserStoppedRef.current) {
          if (searchTypingTimer) {
            clearInterval(searchTypingTimer);
            searchTypingTimer = null;
          }
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 14));
      }

      if (searchTypingTimer) {
        clearInterval(searchTypingTimer);
        searchTypingTimer = null;
      }

      // Finalize: save and clean up
      const cleanedFinalText = replaceCitationsWithLinks(cleanResponseText(finalResponseText));
      const finalizedSources = (sources && sources.length > 0) ? sources : [];
      setMessages((prev) => {
        const updated = prev.map((msg) =>
          msg.id === messageId
            ? {
              ...msg,
              text: cleanedFinalText,
              reasoningText: searchReasoningText || msg.reasoningText,
              reasoningDuration: searchReasoningDuration || msg.reasoningDuration,
              isStreaming: false,
              isThinking: false,
              isSearching: false,
              isRecallingMemory: false,
              isImageGenerating: false,
              isReasoning: false,
              isReasoningComplete: !!(searchReasoningText || msg.reasoningText),
              searchSources: (msg.searchSources && msg.searchSources.length > 0) ? msg.searchSources : finalizedSources,
              searchSteps: (msg.searchSteps && msg.searchSteps.length > 0) ? msg.searchSteps : [{ query: searchQuery, isSearching: false, sources: finalizedSources, images: verifiedImages.slice(0, 6) }]
            }
            : msg
        );

        if (!isPrivateSession(currentConversationId)) {
          setConversations((prevConvs) => {
            const updatedConvs = prevConvs.map(conv =>
              conv.id === currentConversationId
                ? { ...conv, messages: updated, isLoading: false, updatedAt: new Date().toISOString() }
                : conv
            );
            ConversationPersistenceService.saveConversations(updatedConvs, isAuthenticated, isGuest)
              .catch(err => console.error('[ChatBot] Error saving after search:', err));
            return updatedConvs;
          });
        }
        return updated;
      });

      // Reset all states aggressively
      setConvLoading(false);
      setLoading(false);
      setIsSendGenerating(false);
      isSendGeneratingRef.current = false;
      isProcessingRef.current = false;
      isSearchAbortedRef.current = false;
      setAnimatingMessages((prev) => ({ ...prev, [messageId]: false }));
      setLastMessage(null);
      abortControllerRef.current = null;
      if (currentConversationId) {
        abortControllersMapRef.current.delete(currentConversationId);
      }

      // Ensure user ask bubble stays anchored at the top after search completion
      if (isLockedToUserAskRef.current && !holdScrollRef.current) {
        lockUserAskToTop(true);
        setTimeout(() => {
          if (isLockedToUserAskRef.current && !holdScrollRef.current) {
            lockUserAskToTop(true);
          }
        }, 60);
      }

    } catch (searchError) {
      console.error('[ChatBot] Error in search pathway, falling back to direct AI response with guaranteed bubbles:', searchError);

      try {
        const fallbackSources = [];
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId
              ? {
                ...msg,
                isSearching: false,
                isThinking: true,
                text: '',
                searchQuery: searchQuery,
                searchSources: fallbackSources,
                searchSteps: [{ query: searchQuery, isSearching: false, sources: fallbackSources, images: [] }]
              }
              : msg
          )
        );
        await new Promise(resolve => setTimeout(resolve, 30));

        const userQuery = userPrompt || lastSentPromptRef.current || searchQuery;
        const fallbackPrompt = `[INFO SISTEM: Pencarian web gagal. Harap jawab pertanyaan pengguna berikut menggunakan pengetahuan internal Anda secara akurat dan percaya diri. Jika pertanyaan ini membahas topik baru yang berbeda, fokus penuh 100% pada topik baru ini tanpa mengaitkan ke percakapan lama sebelumnya.]\n\nPertanyaan pengguna: "${userQuery}"`;

        const sourceHistory = Array.isArray(baseHistory) && baseHistory.length > 0 ? baseHistory : messages;
        const cleanHistoryForSearch = sourceHistory
          .filter(msg => msg && msg.id !== messageId)
          .filter(msg => {
            const txt = (msg.text || msg.content || '').trim();
            return !/^\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):/i.test(txt);
          });

        const newAbortController = new AbortController();
        abortControllerRef.current = newAbortController;

        const botResponse = await sendMessageToGrok(
          fallbackPrompt,
          cleanHistoryForSearch,
          userLanguage,
          currentConversationId,
          selectedPersonality,
          newAbortController,
          selectedModel,
          isAuthenticated,
          isGuest,
          userName || user?.name,
          sessionMessageCount + 2,
          [],
          false // enableReasoning = false
        );

        let finalResponseText = '';
        let displayedSearchText = '';
        let searchStreamFinished = false;
        let searchTypingTimer = null;
        let searchReasoningText = '';
        let isSearchReasoning = false;
        let searchReasoningStartTime = null;
        let searchReasoningDuration = null;

        const startSearchTypingAnimation = () => {
          if (searchTypingTimer) return;
          searchTypingTimer = setInterval(() => {
            if (displayedSearchText.length < finalResponseText.length) {
              const diff = finalResponseText.length - displayedSearchText.length;
              const step = getSmoothTypingStep(diff, searchStreamFinished, displayedSearchText.length, finalResponseText.length);

              displayedSearchText += finalResponseText.substr(displayedSearchText.length, step);

              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === messageId
                    ? {
                      ...msg,
                      text: sanitizeStreamingText(displayedSearchText),
                      isThinking: false,
                      isStreaming: true,
                      reasoningText: searchReasoningText || msg.reasoningText,
                      reasoningDuration: searchReasoningDuration || msg.reasoningDuration,
                      isReasoning: isSearchReasoning,
                      isReasoningComplete: !isSearchReasoning && !!(searchReasoningText || msg.reasoningText)
                    }
                    : msg
                )
              );
            } else if (searchStreamFinished) {
              clearInterval(searchTypingTimer);
              searchTypingTimer = null;
            }
          }, 18);
        };

        await processStreamingResponse(botResponse, (chunk) => {
          if (typeof chunk === 'object' && chunk.type === 'reasoning') {
            if (!searchReasoningStartTime) searchReasoningStartTime = Date.now();
            isSearchReasoning = true;
            searchReasoningText += chunk.content;
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === messageId
                  ? {
                    ...msg,
                    reasoningText: searchReasoningText,
                    isReasoning: true,
                    isThinking: true,
                    isStreaming: true
                  }
                  : msg
              )
            );
            return;
          }

          const textChunk = typeof chunk === 'object' ? (chunk.type === 'content' ? chunk.content : '') : (typeof chunk === 'string' ? chunk : '');
          if (textChunk) {
            if (isSearchReasoning && !searchReasoningDuration) {
              searchReasoningDuration = Math.max(0.1, ((Date.now() - searchReasoningStartTime) / 1000)).toFixed(1);
              isSearchReasoning = false;
            }
            finalResponseText += textChunk;
            startSearchTypingAnimation();
          }
        }, newAbortController.signal);

        searchStreamFinished = true;
        if (isSearchReasoning) {
          isSearchReasoning = false;
          if (searchReasoningStartTime && !searchReasoningDuration) {
            searchReasoningDuration = Math.max(0.1, ((Date.now() - searchReasoningStartTime) / 1000)).toFixed(1);
          }
        }

        // Guaranteed fallback response if model finished empty
        if (!finalResponseText || !finalResponseText.trim()) {
          const candidateReasoning = (searchReasoningText || '').trim();
          if (candidateReasoning) {
            const extracted = extractResponseFromReasoning(candidateReasoning);
            if (extracted && extracted.trim()) {
              finalResponseText = extracted;
            }
          }
          if (!finalResponseText || !finalResponseText.trim()) {
            finalResponseText = generateInstantBoronResponse(userQuery);
          }
          displayedSearchText = finalResponseText;
        }

        startSearchTypingAnimation();

        let searchCatchUpWaitCount = 0;
        while ((displayedSearchText.length < finalResponseText.length || searchTypingTimer !== null) && searchCatchUpWaitCount < 600) {
          searchCatchUpWaitCount++;
          if (newAbortController.signal.aborted || isUserStoppedRef.current) {
            if (searchTypingTimer) {
              clearInterval(searchTypingTimer);
              searchTypingTimer = null;
            }
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 14));
        }

        if (searchTypingTimer) {
          clearInterval(searchTypingTimer);
          searchTypingTimer = null;
        }

        setMessages((prev) => {
          const updated = prev.map((msg) =>
            msg.id === messageId
              ? {
                ...msg,
                text: cleanResponseText(finalResponseText),
                reasoningText: searchReasoningText || msg.reasoningText,
                reasoningDuration: searchReasoningDuration || msg.reasoningDuration,
                isStreaming: false,
                isThinking: false,
                isSearching: false,
                isRecallingMemory: false,
                isImageGenerating: false,
                isReasoning: false,
                isReasoningComplete: !!(searchReasoningText || msg.reasoningText)
              }
              : msg
          );
          if (!isPrivateSession(currentConversationId)) {
            setConversations((prevConvs) => {
              const updatedConvs = prevConvs.map(conv =>
                conv.id === currentConversationId
                  ? { ...conv, messages: updated, isLoading: false, updatedAt: new Date().toISOString() }
                  : conv
              );
              ConversationPersistenceService.saveConversations(updatedConvs, isAuthenticated, isGuest)
                .catch(err => console.error('[ChatBot] Error saving after fallback search:', err));
              return updatedConvs;
            });
          }
          return updated;
        });

        setIsSendGenerating(false);
        isSendGeneratingRef.current = false;
        setConvLoading(false);
        setLoading(false);
        isProcessingRef.current = false;
        isSearchAbortedRef.current = false;
        setAnimatingMessages((prev) => ({ ...prev, [messageId]: false }));
        setLastMessage(null);
        abortControllerRef.current = null;
        if (currentConversationId) {
          abortControllersMapRef.current.delete(currentConversationId);
        }

      } catch (fallbackError) {
        console.error('[ChatBot] Fallback AI execution failed:', fallbackError);
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId
              ? {
                ...msg,
                isSearching: false,
                isThinking: false,
                isStreaming: false,
                isRecallingMemory: false,
                isImageGenerating: false,
                isReasoning: false,
                text: fallbackError?.message || 'Gagal memproses jawaban.'
              }
              : msg
          )
        );
        setIsSendGenerating(false);
        isSendGeneratingRef.current = false;
        setConvLoading(false);
        setLoading(false);
        isProcessingRef.current = false;
        setAnimatingMessages((prev) => ({ ...prev, [messageId]: false }));
      }
    } finally {
      setIsSendGenerating(false);
      isSendGeneratingRef.current = false;
      isProcessingRef.current = false;
      isSearchAbortedRef.current = false;
      setLoading(false);
      setConvLoading(false);
    }
  }

  const triggerWebSearchIfNeeded = (messageId, text) => {
    if (!text) return;
    let searchQuery = null;
    const searchRequestMatch =
      text.match(/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):\s*(.+?)\]/i) ||
      text.match(/<search(?:_request)?>\s*([\s\S]+?)\s*<\/search(?:_request)?>/i);
    if (searchRequestMatch && searchRequestMatch[1]) {
      searchQuery = searchRequestMatch[1].trim();
    } else {
      return;
    }

    if (searchQuery) {
      if (triggeredSearchRequestsRef.current.has(messageId)) {
        return; // Already triggered!
      }
      triggeredSearchRequestsRef.current.add(messageId);
      isSearchAbortedRef.current = true;

      const currentTurnText = (lastSentUserInputTextRef.current || '').trim();
      const historyPool = (currentConversationHistoryRef.current && currentConversationHistoryRef.current.length > 0)
        ? currentConversationHistoryRef.current
        : (Array.isArray(messages) ? messages : []);
      const lastUserMsg = [...historyPool].reverse().find(m => m && (m.sender === 'user' || m.role === 'user'));
      const userPrompt = currentTurnText || (lastUserMsg ? (lastUserMsg.text || lastUserMsg.content || '') : '') || searchQuery;
      const finalSearchQuery = sanitizeSearchQuery(searchQuery.replace(/^["']|["']$/g, '').trim(), userPrompt);

      console.log(`[ChatBot] 🔍 AI-determined SEARCH_REQUEST: "${finalSearchQuery}" (userPrompt: "${userPrompt}") for message ${messageId}`);

      // 1) IMMEDIATELY WIPE any preamble or streaming text! NEVER show hallucinated text before search!
      currentStreamingTextRef.current = '';

      // 2) Stop current stream if still active
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }

      // 3) Stop typing animation, smooth streamer, and status updates immediately
      if (smoothStreamTimerRef.current) {
        clearInterval(smoothStreamTimerRef.current);
        smoothStreamTimerRef.current = null;
      }
      if (typingTimerRef.current) {
        clearInterval(typingTimerRef.current);
        typingTimerRef.current = null;
      }
      if (statusUpdateIntervalRef.current) {
        clearInterval(statusUpdateIntervalRef.current);
        statusUpdateIntervalRef.current = null;
      }

      // 4) Remove prefill-space
      const scrollEl = document.querySelector('.messages-container');
      if (scrollEl) {
        try { scrollEl.classList.remove('prefill-space'); } catch (e) { }
      }

      // 5) Mark the message as searching with STRICTLY EMPTY text
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id === messageId) {
            const initialSteps = msg.searchSteps || [];
            if (!initialSteps.some(s => s.query === finalSearchQuery)) {
              initialSteps.push({
                query: finalSearchQuery,
                isSearching: true,
                sources: [],
                images: []
              });
            }
            return {
              ...msg,
              text: '', // STRICTLY EMPTY! Wipe any ngawur text!
              isStreaming: false,
              isSearching: true,
              searchQuery: finalSearchQuery,
              searchResults: null,
              searchSources: [],
              searchSteps: initialSteps
            };
          }
          return msg;
        })
      );

      // 6) Execute search and synthesis directly with fresh history and prompt
      executeSearchAndSynthesize({
        messageId,
        searchQuery: finalSearchQuery,
        userPrompt,
        baseHistory: historyPool
      });
    }
  };

  // ============================================================
  // 🧠 AUTONOMOUS MEMORY ACTION HANDLER (CLAUDE-STYLE CoT)
  // ============================================================
  const triggerMemoryActionsIfNeeded = (messageId, text) => {
    if (!text || typeof text !== 'string') return;
    const actionRegex = /\[(MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|MEMORY_RECALL):\s*([\s\S]*?)\]/gi;
    let match;

    while ((match = actionRegex.exec(text)) !== null) {
      const rawTagType = match[1].toUpperCase();
      const rawPayload = match[2].trim();
      const actionKey = `${messageId}_${rawTagType}_${rawPayload.substring(0, 50)}`;

      if (processedMemoryActionsRef.current.has(actionKey)) {
        continue;
      }
      processedMemoryActionsRef.current.add(actionKey);

      let parsedPayload = {};
      if (rawPayload.startsWith('{') && rawPayload.endsWith('}')) {
        try {
          parsedPayload = JSON.parse(rawPayload);
        } catch (e) {
          try {
            const relaxedJson = rawPayload.replace(/(['"])?([a-zA-Z0-9_]+)(['"])?:/g, '"$2":');
            parsedPayload = JSON.parse(relaxedJson);
          } catch (e2) {
            parsedPayload = { content: rawPayload };
          }
        }
      } else {
        if (rawTagType === 'MEMORY_DELETE') {
          parsedPayload = { target: rawPayload.replace(/^['"]|['"]$/g, '') };
        } else if (rawTagType === 'MEMORY_RECALL') {
          parsedPayload = { query: rawPayload.replace(/^['"]|['"]$/g, '') };
        } else {
          parsedPayload = { content: rawPayload.replace(/^['"]|['"]$/g, '') };
        }
      }

      const actionName = rawTagType === 'MEMORY_SAVE' ? 'save' :
        rawTagType === 'MEMORY_UPDATE' ? 'update' :
          rawTagType === 'MEMORY_DELETE' ? 'delete' : 'recall';

      parsedPayload.action = actionName;

      // 1) Immediately show live Claude-style "Updating memory…" / "Saving to memory…" shimmer disclosure
      const pendingLabel = actionName === 'delete'
        ? (userLanguage === 'en' ? 'Removing from memory…' : 'Menghapus dari memori…')
        : (actionName === 'update'
          ? (userLanguage === 'en' ? 'Updating memory…' : 'Memperbarui memori…')
          : (userLanguage === 'en' ? 'Saving to memory…' : 'Menyimpan ke memori…'));
      const pendingText = String(parsedPayload.content || parsedPayload.target || parsedPayload.query || '').trim();
      setMessages(prev => prev.map(msg => {
        if (msg.id !== messageId) return msg;
        const existingActions = msg.memoryActions || [];
        if (existingActions.some(a => a.id === actionKey)) return msg;
        return {
          ...msg,
          memoryActions: [...existingActions, {
            id: actionKey,
            type: actionName,
            tool: 'memory_user_edits',
            operation: actionName === 'delete' ? 'delete' : (actionName === 'update' ? 'str_replace' : 'create'),
            status: 'running',
            label: pendingLabel,
            category: parsedPayload.category || 'preferensi',
            detail: pendingText,
            content: pendingText,
            timestamp: Date.now()
          }]
        };
      }));

      (async () => {
        try {
          await new Promise((r) => setTimeout(r, 240));
          const result = await memoryService.executeAction(parsedPayload, {
            isAuthenticated,
            isGuest,
            conversationId: currentConversationId,
            language: userLanguage
          });

          if (result && result.success) {
            setMessages(prev => prev.map(msg => {
              if (msg.id !== messageId) return msg;
              const existingActions = msg.memoryActions || [];
              const completedAction = {
                id: actionKey,
                memoryId: result.memoryId || result.memory?.id || null,
                type: actionName,
                tool: result.tool || 'memory_user_edits',
                operation: result.operation || (actionName === 'delete' ? 'delete' : (actionName === 'update' ? 'str_replace' : 'create')),
                status: 'done',
                label: result.displayMessage,
                category: result.category || parsedPayload.category,
                detail: result.content || result.target || result.query,
                content: result.content || result.target || result.query,
                previousContent: result.previousContent || null,
                timestamp: Date.now()
              };
              const hasExisting = existingActions.some(a => a.id === actionKey);
              return {
                ...msg,
                memoryActions: hasExisting
                  ? existingActions.map(a => (a.id === actionKey ? completedAction : a))
                  : [...existingActions, completedAction]
              };
            }));
          } else {
            setMessages(prev => prev.map(msg => (
              msg.id === messageId
                ? { ...msg, memoryActions: (msg.memoryActions || []).filter(a => a.id !== actionKey) }
                : msg
            )));
          }
        } catch (err) {
          console.warn('[ChatBot] Autonomous memory action error:', err);
          setMessages(prev => prev.map(msg => (
            msg.id === messageId
              ? { ...msg, memoryActions: (msg.memoryActions || []).filter(a => a.id !== actionKey) }
              : msg
          )));
        }
      })();
    }
  };

  // Claude-style 1-click Undo handler for saved/updated memory entries
  const handleUndoMemoryAction = useCallback(async (messageId, action) => {
    if (!action) return;
    const res = await memoryService.undoMemoryAction(action, { isAuthenticated, isGuest });
    if (res?.success) {
      setMessages(prev => prev.map(msg => {
        if (msg.id !== messageId) return msg;
        return {
          ...msg,
          memoryActions: (msg.memoryActions || []).map(a => (
            a.id === action.id ? { ...a, undone: true } : a
          ))
        };
      }));
    }
  }, [isAuthenticated, isGuest]);

  // ============================================================
  // 🧠 RECALL MEMORY & MULTI-STEP REASONING HANDLER
  // ============================================================
  const triggerRecallMemoryIfNeeded = (messageId, text) => {
    if (!text) return;
    const recallRequestMatch = text.match(/\[(?:RECALL_MEMORY|SEARCH_MEMORY|SEARCH_SESSION):\s*(.+?)\]/i);
    if (recallRequestMatch && recallRequestMatch[1]) {
      const recallQuery = recallRequestMatch[1].trim();

      if (triggeredRecallRequestsRef.current.has(messageId)) {
        return; // Already triggered for this turn
      }
      triggeredRecallRequestsRef.current.add(messageId);

      console.log(`[ChatBot] 🧠 RECALL_MEMORY detected: "${recallQuery}" for message ${messageId}`);

      // 1) Clean streaming text
      const cleanedStreamingText = text.replace(/\[RECALL_MEMORY:\s*(.+?)\]/g, '').trim();
      currentStreamingTextRef.current = cleanedStreamingText;

      // 2) Stop current stream if active
      if (abortControllerRef.current) {
        isRecallAbortedRef.current = true;
        abortControllerRef.current.abort();
      }

      // 3) Stop typing animation & intervals
      if (typingTimerRef.current) {
        clearInterval(typingTimerRef.current);
        typingTimerRef.current = null;
      }
      if (statusUpdateIntervalRef.current) {
        clearInterval(statusUpdateIntervalRef.current);
        statusUpdateIntervalRef.current = null;
      }

      // 4) Update message state with live Claude-style "Searching past chats…" card
      const livePillId = `${messageId}_RECALL_${recallQuery}`;
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id === messageId) {
            const initialSteps = msg.memoryRecallSteps ? [...msg.memoryRecallSteps] : [];
            if (!initialSteps.some(s => s.query === recallQuery)) {
              initialSteps.push({
                step: initialSteps.length + 1,
                query: recallQuery,
                isRecalling: true,
                snippet: null
              });
            }
            const prevActions = msg.memoryActions || [];
            const nextActions = prevActions.some((a) => a.id === livePillId)
              ? prevActions
              : [...prevActions, {
                id: livePillId,
                type: 'recall',
                tool: 'conversation_search',
                status: 'running',
                query: recallQuery,
                timestamp: Date.now()
              }];
            return {
              ...msg,
              text: cleanedStreamingText || msg.text || '',
              isStreaming: false,
              isRecallingMemory: true,
              memoryRecallQuery: recallQuery,
              memoryRecallSteps: initialSteps,
              memoryActions: nextActions
            };
          }
          return msg;
        })
      );

      // 5) Execute full-account cross-session SQLite DB + local vault memory lookup asynchronously
      (async () => {
        try {
          await new Promise((r) => setTimeout(r, 220));
          const recallResult = await memoryService.recallMemoryWithServer(recallQuery, {
            currentConversationId,
            conversations,
            isAuthenticated,
            isGuest,
            language: userLanguage,
            limit: 8
          });

          console.log(`[ChatBot] 🧠 Recalled ${recallResult.results.length} memories for "${recallQuery}"`);

          let snippetSummary = '';
          if (recallResult.results.length > 0) {
            snippetSummary = recallResult.results.map((r, i) => `${i + 1}. ${r.content.substring(0, 120)}`).join(' | ');
          } else {
            snippetSummary = userLanguage === 'id' ? 'Tidak ada memori terkait ditemukan' : 'No related memories found';
          }

          // Accumulate recall context history for this message turn
          if (!recallContextHistoryRef.current[messageId]) {
            recallContextHistoryRef.current[messageId] = [];
          }
          recallContextHistoryRef.current[messageId].push({
            query: recallQuery,
            context: recallResult.formattedContext
          });

          // Update step state & morph live Claude search card in-place from running -> done with clickable past-chat matches
          const matchedCards = Array.isArray(recallResult.matches) ? recallResult.matches : [];
          const recallTool = recallResult.tool || 'conversation_search';
          const completedLabel = recallTool === 'recent_chats'
            ? (userLanguage === 'en'
              ? `Checked recent chats${matchedCards.length ? ` · ${matchedCards.length} chats` : ''}`
              : `Memeriksa obrolan terbaru${matchedCards.length ? ` · ${matchedCards.length} sesi` : ''}`)
            : (userLanguage === 'en'
              ? `Searched past chats${matchedCards.length ? ` · ${matchedCards.length} found` : ''}`
              : `Mencari di arsip obrolan${matchedCards.length ? ` · ${matchedCards.length} sesi ditemukan` : ''}`);

          setMessages((prev) =>
            prev.map((msg) => {
              if (msg.id === messageId) {
                const steps = msg.memoryRecallSteps || [];
                const updatedSteps = steps.map((s) =>
                  s.query === recallQuery
                    ? { ...s, isRecalling: false, snippet: snippetSummary }
                    : s
                );
                const completedAction = {
                  id: livePillId,
                  type: 'recall',
                  tool: recallTool,
                  status: 'done',
                  label: completedLabel,
                  query: recallQuery,
                  totalSessions: recallResult.totalAccountSessions || conversations.length || 0,
                  durationMs: recallResult.durationMs || 8,
                  matches: matchedCards,
                  snippet: snippetSummary,
                  detail: recallQuery,
                  timestamp: Date.now()
                };
                const prevActions = msg.memoryActions || [];
                const nextActions = prevActions.some((a) => a.id === livePillId)
                  ? prevActions.map((a) => (a.id === livePillId ? completedAction : a))
                  : [...prevActions, completedAction];
                return {
                  ...msg,
                  isRecallingMemory: false,
                  memoryRecallSteps: updatedSteps,
                  memoryActions: nextActions
                };
              }
              return msg;
            })
          );

          // Build multi-step prompt
          const currentStep = (recallContextHistoryRef.current[messageId] || []).length;
          const isMaxStepsReached = currentStep >= 3;

          const accumulatedRecallContexts = recallContextHistoryRef.current[messageId]
            .map((item, idx) => `[LANGKAH RECALL ${idx + 1} - "${item.query}"]:\n${item.context}`)
            .join('\n\n');

          const recallConclusionPrompt = userLanguage === 'id'
            ? `[KONTEKS MEMORI (SAMPEL SEMENTARA)]:\n${accumulatedRecallContexts}\n\n` +
            `INSTRUKSI MENJAWAB (PENTING):\n` +
            `1. Anda baru saja melakukan penarikan memori. Gunakan data memori di atas sebagai pegangan untuk MENJAWAB PERTANYAAN PENGGUNA SECARA LANGSUNG, UTUH, DAN DETAIL.\n` +
            `2. ${isMaxStepsReached ? 'JANGAN memicu tag [RECALL_MEMORY] lagi.' : 'Jika masih membutuhkan fakta/preferensi lain yang spesifik, Anda BOLEH memicu recall lanjutan dengan format tag: [RECALL_MEMORY: kata kunci baru]. Jika sudah cukup, LANGSUNG BERIKAN JAWABAN AKHIR LENGKAP Anda tanpa tag recall.'}\n` +
            `3. Berikan jawaban yang terstruktur, akurat, dan sopan.`
            : `[MEMORY CONTEXT (TEMPORARY SAMPLE)]:\n${accumulatedRecallContexts}\n\n` +
            `INSTRUCTIONS (CRITICAL):\n` +
            `1. You just recalled memory. Use the context above to ANSWER THE USER'S QUESTION DIRECTLY, FULLY, AND ACCURATELY.\n` +
            `2. ${isMaxStepsReached ? 'DO NOT trigger [RECALL_MEMORY] anymore.' : 'If additional keywords are needed, you MAY output [RECALL_MEMORY: new keywords]. Otherwise, IMMEDIATELY PROVIDE YOUR COMPLETE FINAL ANSWER without recall tags.'}\n` +
            `3. Provide a clear, comprehensive, and polite answer.`;

          const baseRecallHistory = (Array.isArray(currentConversationHistoryRef.current) && currentConversationHistoryRef.current.length > 0)
            ? currentConversationHistoryRef.current
            : messages;
          const hasTargetMsg = baseRecallHistory.some((msg) => msg.id === messageId);
          const historyWithRecall = hasTargetMsg
            ? baseRecallHistory.map((msg) => (
              msg.id === messageId
                ? { ...msg, text: `[RECALL_MEMORY: ${recallQuery}]`, sender: 'bot' }
                : msg
            ))
            : [...baseRecallHistory, { id: messageId, text: `[RECALL_MEMORY: ${recallQuery}]`, sender: 'bot' }];

          const newAbortController = new AbortController();
          abortControllerRef.current = newAbortController;

          const safeImages = (messages.find(m => m.id === messageId)?.uploadedImages) || [];

          const botResponse = await sendMessageToGrok(
            recallConclusionPrompt,
            historyWithRecall,
            userLanguage,
            currentConversationId,
            selectedPersonality,
            newAbortController,
            selectedModel,
            isAuthenticated,
            isGuest,
            userName || user?.name,
            sessionMessageCount + 1,
            safeImages
          );

          let rawRecallText = '';
          let finalResponseText = '';
          let displayedRecallText = '';
          let recallStreamFinished = false;
          let recallTypingTimer = null;
          let isRedirectedToNextRecall = false;

          const startRecallTypingAnimation = () => {
            if (recallTypingTimer) return;
            recallTypingTimer = setInterval(() => {
              if (displayedRecallText.length < finalResponseText.length) {
                const diff = finalResponseText.length - displayedRecallText.length;
                const step = getSmoothTypingStep(diff, recallStreamFinished, displayedRecallText.length, finalResponseText.length);
                displayedRecallText += finalResponseText.substr(displayedRecallText.length, step);

                const now = Date.now();
                if (now - lastScrollTickRef.current > 75) {
                  lastScrollTickRef.current = now;
                  smoothAutoScroll();
                }

                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === messageId
                      ? { ...msg, text: sanitizeStreamingText(displayedRecallText), isThinking: false, isStreaming: true, isRecallingMemory: false }
                      : msg
                  )
                );
              } else if (recallStreamFinished) {
                clearInterval(recallTypingTimer);
                recallTypingTimer = null;
              }
            }, 18);
          };

          await processStreamingResponse(botResponse, (chunk) => {
            const textChunk = typeof chunk === 'object' ? (chunk.type === 'content' ? chunk.content : '') : (typeof chunk === 'string' ? chunk : '');
            if (textChunk) {
              rawRecallText += textChunk;
              finalResponseText = sanitizeStreamingText(rawRecallText);

              // Multi-step recall detection during streaming
              if (!isMaxStepsReached && !isRedirectedToNextRecall) {
                const nextRecallMatch = rawRecallText.match(/\[RECALL_MEMORY:\s*(.+?)\]/);
                if (nextRecallMatch) {
                  isRedirectedToNextRecall = true;
                  const nextQuery = nextRecallMatch[1].trim();
                  console.log(`[ChatBot] 🧠 Multi-step RECALL_MEMORY detected at step ${currentStep}: "${nextQuery}"`);

                  newAbortController.abort();
                  if (recallTypingTimer) {
                    clearInterval(recallTypingTimer);
                    recallTypingTimer = null;
                  }

                  // Reset guard for next turn
                  triggeredRecallRequestsRef.current.delete(messageId);

                  const newStep = {
                    step: currentStep + 1,
                    query: nextQuery,
                    isRecalling: true,
                    snippet: null
                  };

                  setMessages((prev) =>
                    prev.map((msg) => {
                      if (msg.id === messageId) {
                        return {
                          ...msg,
                          isRecallingMemory: true,
                          memoryRecallSteps: [...(msg.memoryRecallSteps || []), newStep]
                        };
                      }
                      return msg;
                    })
                  );

                  triggerRecallMemoryIfNeeded(messageId, rawRecallText);
                  return;
                }
              }

              if (!isRedirectedToNextRecall) {
                startRecallTypingAnimation();
              }
            }
          }, newAbortController.signal);

          if (isRedirectedToNextRecall) {
            return;
          }

          recallStreamFinished = true;
          startRecallTypingAnimation();

          let recallWaitCount = 0;
          while ((displayedRecallText.length < finalResponseText.length || recallTypingTimer !== null) && recallWaitCount < 600) {
            recallWaitCount++;
            if (newAbortController.signal.aborted || isUserStoppedRef.current) {
              if (recallTypingTimer) {
                clearInterval(recallTypingTimer);
                recallTypingTimer = null;
              }
              return;
            }
            await new Promise(resolve => setTimeout(resolve, 14));
          }

          if (recallTypingTimer) {
            clearInterval(recallTypingTimer);
            recallTypingTimer = null;
          }

          const cleanedFinalText = finalResponseText
            .replace(/\[RECALL_MEMORY:\s*(.+?)\]/g, '')
            .replace(/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):\s*(.+?)\]/gi, '')
            .replace(/\[REMINDER_REQUEST:\s*\{[\s\S]*?\}\]/g, '')
            .trim();

          setMessages((prev) => {
            const updated = prev.map((msg) =>
              msg.id === messageId
                ? {
                  ...msg,
                  text: cleanResponseText(cleanedFinalText),
                  isStreaming: false,
                  isThinking: false,
                  isSearching: false,
                  isRecallingMemory: false,
                  isImageGenerating: false,
                  isReasoning: false
                }
                : msg
            );

            if (!isPrivateSession(currentConversationId)) {
              setConversations((prevConvs) => {
                const updatedConvs = prevConvs.map(conv =>
                  conv.id === currentConversationId
                    ? { ...conv, messages: updated, isLoading: false, updatedAt: new Date().toISOString() }
                    : conv
                );
                ConversationPersistenceService.saveConversations(updatedConvs, isAuthenticated, isGuest)
                  .catch(err => console.error('[ChatBot] Error saving after recall memory:', err));
                return updatedConvs;
              });
            }
            return updated;
          });

          if (!isPrivateSession(currentConversationId)) {
            triggerMemoryActionsIfNeeded(messageId, rawRecallText);
          }
          isRecallAbortedRef.current = false;
          isProcessingRef.current = false;
          setLoading(false);
          setIsSendGenerating(false);
          isSendGeneratingRef.current = false;
          setConvLoading(false);
          setLoading(false);
          isProcessingRef.current = false;
          setAnimatingMessages((prev) => ({ ...prev, [messageId]: false }));
          setLastMessage(null);
          abortControllerRef.current = null;
          if (currentConversationId) {
            abortControllersMapRef.current.delete(currentConversationId);
          }

        } catch (err) {
          isRecallAbortedRef.current = false;
          console.error('[ChatBot] Error during recall memory processing:', err);
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === messageId
                ? {
                  ...msg,
                  isRecallingMemory: false,
                  isStreaming: false,
                  isThinking: false,
                  isSearching: false,
                  isImageGenerating: false,
                  isReasoning: false
                }
                : msg
            )
          );
          setIsSendGenerating(false);
          isSendGeneratingRef.current = false;
          setConvLoading(false);
          setLoading(false);
          isProcessingRef.current = false;
          abortControllerRef.current = null;
          if (currentConversationId) {
            abortControllersMapRef.current.delete(currentConversationId);
          }
        } finally {
          setIsSendGenerating(false);
          isSendGeneratingRef.current = false;
          isProcessingRef.current = false;
          setLoading(false);
          setConvLoading(false);
        }
      })();
    }
  };

  const handleRetry = async () => {
    if (!lastMessage && !partialMessageIdRef.current) return;

    setError(null);
    setConvLoading(true);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    // Store controller per conversation
    if (currentConversationId) {
      abortControllersMapRef.current.set(currentConversationId, abortController);
    }

    // Capture conversationId NOW so streaming callback uses the right conversation
    const streamingConversationId = currentConversationId;

    try {
      // If continuing from partial response, send continuation prompt
      if (partialMessageIdRef.current) {
        const continuePrompt = `[Lanjutkan dari mana tadi, jangan ulangi pesan sebelumnya, hanya lanjutkan teks berikutnya]`;
        const response = await sendMessageToGrok(continuePrompt, messages, userLanguage, streamingConversationId, selectedPersonality, abortController, selectedModel, isAuthenticated, isGuest, userName || user?.name, false);
        const msgId = partialMessageIdRef.current;

        const initialText = messages.find(m => m.id === msgId)?.text || '';
        let accumulatedRetryText = '';
        let displayedText = '';
        let streamFinished = false;
        currentStreamingTextRef.current = '';

        const startTypingAnimation = () => {
          if (typingTimerRef.current) return;
          typingTimerRef.current = setInterval(() => {
            if (displayedText.length < accumulatedRetryText.length) {
              const diff = accumulatedRetryText.length - displayedText.length;
              const step = getSmoothTypingStep(diff, streamFinished, displayedText.length, accumulatedRetryText.length);
              displayedText += accumulatedRetryText.substr(displayedText.length, step);
              currentStreamingTextRef.current = initialText + displayedText;

              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === msgId
                    ? { ...msg, text: sanitizeStreamingText(initialText + displayedText), isStreaming: true, isThinking: false }
                    : msg
                )
              );
            } else if (streamFinished) {
              clearInterval(typingTimerRef.current);
              typingTimerRef.current = null;
              finishStreaming(msgId, initialText + accumulatedRetryText);
            }
          }, 18);
        };

        await processStreamingResponse(response, (chunk) => {
          const textChunk = typeof chunk === 'object' ? (chunk.type === 'content' ? chunk.content : '') : (typeof chunk === 'string' ? chunk : '');
          if (textChunk) {
            accumulatedRetryText += textChunk;
            currentStreamingTextRef.current = initialText + accumulatedRetryText;
            triggerInlineImageIfNeeded(msgId, initialText + accumulatedRetryText);
            triggerWebSearchIfNeeded(msgId, initialText + accumulatedRetryText);
            if (triggeredSearchRequestsRef.current.has(msgId)) return;
            startTypingAnimation();
          }
        }, abortController.signal);

        if (abortController.signal.aborted) {
          return;
        }

        streamFinished = true;
        startTypingAnimation();

        let retryWaitCount = 0;
        while ((displayedText.length < accumulatedRetryText.length || typingTimerRef.current !== null) && retryWaitCount < 600) {
          if (abortController.signal.aborted) {
            return;
          }
          retryWaitCount++;
          await new Promise(resolve => setTimeout(resolve, 14));
        }

        if (abortController.signal.aborted) {
          return;
        }

        finishStreaming(msgId, initialText + accumulatedRetryText);
        triggerInlineImageIfNeeded(msgId, initialText + accumulatedRetryText);

        partialMessageIdRef.current = null;
        // Keep compact focus when continuing partial responses
        setCompactView(true);
      } else {
        // Full retry for non-partial errors
        const response = await sendMessageToGrok(lastMessage, messages, userLanguage, streamingConversationId, selectedPersonality, abortController, selectedModel, isAuthenticated, isGuest, userName || user?.name, false);
        const placeholderId = createBotPlaceholder();
        currentMessageIdRef.current = placeholderId;

        let accumulatedFullRetryText = '';
        let displayedText = '';
        let streamFinished = false;
        currentStreamingTextRef.current = '';

        const startTypingAnimation = () => {
          if (typingTimerRef.current) return;
          typingTimerRef.current = setInterval(() => {
            if (displayedText.length < accumulatedFullRetryText.length) {
              const diff = accumulatedFullRetryText.length - displayedText.length;
              const step = getSmoothTypingStep(diff, streamFinished, displayedText.length, accumulatedFullRetryText.length);
              displayedText += accumulatedFullRetryText.substr(displayedText.length, step);
              currentStreamingTextRef.current = displayedText;

              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === placeholderId
                    ? { ...msg, text: sanitizeStreamingText(displayedText), isStreaming: true, isThinking: false }
                    : msg
                )
              );
            } else if (streamFinished) {
              clearInterval(typingTimerRef.current);
              typingTimerRef.current = null;
              finishStreaming(placeholderId, accumulatedFullRetryText);
            }
          }, 18);
        };

        await processStreamingResponse(response, (chunk) => {
          const textChunk = typeof chunk === 'object' ? (chunk.type === 'content' ? chunk.content : '') : (typeof chunk === 'string' ? chunk : '');
          if (textChunk) {
            accumulatedFullRetryText += textChunk;
            currentStreamingTextRef.current = accumulatedFullRetryText;
            triggerInlineImageIfNeeded(placeholderId, accumulatedFullRetryText);
            triggerWebSearchIfNeeded(placeholderId, accumulatedFullRetryText);
            if (triggeredSearchRequestsRef.current.has(placeholderId)) return;
            startTypingAnimation();
          }
        }, abortController.signal);

        if (abortController.signal.aborted) {
          return;
        }

        streamFinished = true;
        startTypingAnimation();

        let fullRetryWaitCount = 0;
        while ((displayedText.length < accumulatedFullRetryText.length || typingTimerRef.current !== null) && fullRetryWaitCount < 600) {
          if (abortController.signal.aborted) {
            return;
          }
          fullRetryWaitCount++;
          await new Promise(resolve => setTimeout(resolve, 14));
        }

        if (abortController.signal.aborted) {
          return;
        }

        finishStreaming(placeholderId, accumulatedFullRetryText);
        triggerInlineImageIfNeeded(placeholderId, accumulatedFullRetryText);
      }

      setConvLoading(false);
      abortControllerRef.current = null;
      // Clean up conversation-specific abort controller
      if (currentConversationId) {
        abortControllersMapRef.current.delete(currentConversationId);
      }
      setLastMessage(null);
    } catch (err) {
      if (err.name !== 'AbortError') {
        showErrorBanner(`Gagal: ${err.message}. Klik Continue untuk coba lagi.`);
      }
      setIsSendGenerating(false);
      isSendGeneratingRef.current = false;
      setLoading(false);
      setConvLoading(false);
      isProcessingRef.current = false;
      abortControllerRef.current = null;
      // Clean up conversation-specific abort controller
      if (currentConversationId) {
        abortControllersMapRef.current.delete(currentConversationId);
      }
    }
  };

  // Auto-retry function (called automatically, no user interaction needed)
  const handleRetryAuto = async () => {
    if (!partialMessageIdRef.current) return;

    // CRITICAL: Keep the lock held throughout the entire retry process
    // isProcessingRef.current should ALREADY be true from the initial request
    // Do NOT clear it until we're completely done

    setConvLoading(true);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    // Store controller per conversation
    if (currentConversationId) {
      abortControllersMapRef.current.set(currentConversationId, abortController);
    }

    // Capture conversationId NOW so streaming callback uses the right conversation
    const streamingConversationId = currentConversationId;

    try {
      // Continue from partial response (same as handleRetry but without user error message)
      const msgId = partialMessageIdRef.current;
      const initialText = messages.find(m => m.id === msgId)?.text || '';
      const continuePrompt = `[Lanjutkan dari mana tadi, jangan ulangi pesan sebelumnya, hanya lanjutkan teks berikutnya]`;
      const response = await sendMessageToGrok(continuePrompt, messages, userLanguage, streamingConversationId, selectedPersonality, abortController, selectedModel, isAuthenticated, isGuest, userName || user?.name, false);

      let accumulatedAutoRetryText = '';
      let displayedText = '';
      let streamFinished = false;
      currentStreamingTextRef.current = '';

      const startTypingAnimation = () => {
        if (typingTimerRef.current) return;
        typingTimerRef.current = setInterval(() => {
          if (displayedText.length < accumulatedAutoRetryText.length) {
            const diff = accumulatedAutoRetryText.length - displayedText.length;
            const step = getSmoothTypingStep(diff, streamFinished, displayedText.length, accumulatedAutoRetryText.length);
            displayedText += accumulatedAutoRetryText.substr(displayedText.length, step);
            currentStreamingTextRef.current = initialText + displayedText;

            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === msgId
                  ? { ...msg, text: sanitizeStreamingText(initialText + displayedText), isStreaming: true, isThinking: false }
                  : msg
              )
            );
          } else if (streamFinished) {
            clearInterval(typingTimerRef.current);
            typingTimerRef.current = null;
            finishStreaming(msgId, initialText + accumulatedAutoRetryText);
          }
        }, 18);
      };

      await processStreamingResponse(response, (chunk) => {
        const textChunk = typeof chunk === 'object' ? (chunk.type === 'content' ? chunk.content : '') : (typeof chunk === 'string' ? chunk : '');
        if (textChunk) {
          accumulatedAutoRetryText += textChunk;
          currentStreamingTextRef.current = initialText + accumulatedAutoRetryText;
          triggerInlineImageIfNeeded(msgId, initialText + accumulatedAutoRetryText);
          triggerWebSearchIfNeeded(msgId, initialText + accumulatedAutoRetryText);
          if (triggeredSearchRequestsRef.current.has(msgId)) return;
          startTypingAnimation();
        }
      }, abortController.signal);

      if (abortController.signal.aborted) {
        return;
      }

      streamFinished = true;
      startTypingAnimation();

      let autoRetryWaitCount = 0;
      while ((displayedText.length < accumulatedAutoRetryText.length || typingTimerRef.current !== null) && autoRetryWaitCount < 600) {
        if (abortController.signal.aborted) {
          return;
        }
        autoRetryWaitCount++;
        await new Promise(resolve => setTimeout(resolve, 14));
      }

      if (abortController.signal.aborted) {
        return;
      }

      finishStreaming(msgId, initialText + accumulatedAutoRetryText);
      triggerInlineImageIfNeeded(msgId, initialText + accumulatedAutoRetryText);

      partialMessageIdRef.current = null;
      setConvLoading(false);
      abortControllerRef.current = null;
      // Clean up conversation-specific abort controller
      if (currentConversationId) {
        abortControllersMapRef.current.delete(currentConversationId);
      }

      // Reset auto-retry counter on success
      autoRetryCountRef.current = 0;
    } catch (err) {
      // If auto-retry fails again, give up and clear lock
      if (err.name !== 'AbortError') {
        console.error('[Auto-Retry Failed]', err.message);
      }
      setLoading(false);
      setConvLoading(false);
      abortControllerRef.current = null;
      // Clean up conversation-specific abort controller
      if (currentConversationId) {
        abortControllersMapRef.current.delete(currentConversationId);
      }

      // Rollback user input and remove stuck placeholder messages
      setInputValue(lastSentUserInputTextRef.current || '');
      if (partialMessageIdRef.current || lastSentUserMessageIdRef.current) {
        setMessages((prev) =>
          prev.filter((m) => m.id !== partialMessageIdRef.current && m.id !== lastSentUserMessageIdRef.current)
        );
      }
      partialMessageIdRef.current = null;

      // Show connection error popup
      setConnectionErrorMessage(
        userLanguage === 'id'
          ? 'Pesan Anda tidak terkirim karena masalah koneksi jaringan. Teks Anda telah dikembalikan ke kolom input.'
          : 'Your message was not sent due to network issues. Your text has been restored to the input box.'
      );
      setShowConnectionErrorModal(true);
      autoRetryCountRef.current = 0;
    } finally {
      // CRITICAL: Clear the lock ONLY after retry attempt (success or final fail)
      isProcessingRef.current = false;
      console.log('[ChatBot] 🔓 Auto-retry processing lock cleared');
      setIsSendGenerating(false);
      isSendGeneratingRef.current = false;
      setLoading(false);
      setConvLoading(false);
    }
  };

  const latestSubAgentDepsRef = useRef({});
  latestSubAgentDepsRef.current = {
    currentConversationId,
    selectedModel,
    userLanguage,
    isAuthenticated,
    isGuest,
  };

  const handleSubAgentAction = useCallback(async (messageId, action, subAgentMeta) => {
    if (!messageId || !action) return;
    const {
      currentConversationId: convId,
      selectedModel: activeModel,
      userLanguage: lang,
      isAuthenticated: authed,
      isGuest: guest,
    } = latestSubAgentDepsRef.current;

    if (action === 'clarify_reply' && subAgentMeta?.reply) {
      const replyText = String(subAgentMeta.reply || '').trim();
      if (!replyText) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.subAgentData
            ? {
              ...m,
              subAgentData: {
                ...m.subAgentData,
                status: 'completed',
                clarification: m.subAgentData.clarification
                  ? { ...m.subAgentData.clarification, answered: replyText }
                  : { question: '', answered: replyText }
              }
            }
            : m
        )
      );
      if (typeof handleSendMessageRef.current === 'function') {
        handleSendMessageRef.current(null, replyText);
      }
      return;
    }

    if (action === 'cancel') {
      const controller = abortControllersMapRef.current.get(`subagent-${messageId}`);
      if (controller) {
        try {
          controller.abort();
        } catch (_e) {
          // ignore
        }
        abortControllersMapRef.current.delete(`subagent-${messageId}`);
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
              ...m,
              isStreaming: false,
              subAgentData: m.subAgentData ? { ...m.subAgentData, status: 'aborted' } : m.subAgentData,
            }
            : m
        )
      );
      setConvLoading(false);
      setLoading(false);
      setIsSendGenerating(false);
      isSendGeneratingRef.current = false;
      return;
    }

    if (action === 'dismiss') {
      setMessages((prev) => {
        const updatedMessages = prev.map((m) =>
          m.id === messageId
            ? {
              ...m,
              isStreaming: false,
              subAgentData: m.subAgentData ? { ...m.subAgentData, status: 'dismissed' } : m.subAgentData,
            }
            : m
        );
        if (!isPrivateSession(convId)) {
          setConversations((prevConvs) => {
            const updatedConvs = (prevConvs || []).map((c) =>
              c.id === convId ? { ...c, messages: updatedMessages, updatedAt: new Date().toISOString() } : c
            );
            ConversationPersistenceService.saveConversations(updatedConvs, authed, guest).catch(() => { });
            return updatedConvs;
          });
        }
        return updatedMessages;
      });
      return;
    }

    if (action === 'confirm' && subAgentMeta) {
      if (isSubAgentForbiddenModel(subAgentMeta.model || activeModel)) {
        return;
      }
      const {
        attachedFiles: rawAttachedFiles = [],
        chatHistory: passedHistory = null,
        conversationId: passedConvId = null,
        ...sanitizedMeta
      } = subAgentMeta;
      const taskDescription = sanitizedMeta.taskDescription || sanitizedMeta.userPrompt || '';
      const userPrompt = sanitizedMeta.userPrompt || taskDescription;
      const introText = sanitizedMeta.introText || '';
      const targetConvId = passedConvId || convId;

      const runningSubAgentData = {
        ...sanitizedMeta,
        status: 'running',
        currentStage: 1,
        elapsedSec: '0.1',
        thoughtSteps: [
          {
            id: 'init_plan',
            agent: 'Planner',
            badge: 'PLANNER',
            title:
              lang === 'en'
                ? 'Analyzing task specifications & file architecture...'
                : 'Menganalisis spesifikasi tugas & merancang struktur berkas...',
            detail: taskDescription,
            status: 'running',
          },
        ],
        files: [],
        activeWritingFile: null,
        finalAnswer: '',
      };

      setConvLoading(true);
      setLoading(true);
      setIsSendGenerating(true);
      isSendGeneratingRef.current = true;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
              ...m,
              ...(introText && !m.text ? { text: introText } : {}),
              isStreaming: true,
              subAgentData: runningSubAgentData,
            }
            : m
        )
      );

      const subAgentController = new AbortController();
      abortControllersMapRef.current.set(`subagent-${messageId}`, subAgentController);

      try {
        const finalSubAgentState = await executeSynchronousSubAgent({
          taskDescription,
          userPrompt,
          chatHistory: passedHistory || messagesRef.current || [],
          conversationId: targetConvId,
          attachedFiles: rawAttachedFiles,
          effort: sanitizedMeta.effort || 'high',
          language: lang || 'id',
          model: sanitizedMeta.model || activeModel || 'qwen2.5-vl-72b',
          abortSignal: subAgentController.signal,
          onUpdate: (liveSubAgentState) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId
                  ? {
                    ...m,
                    isStreaming: liveSubAgentState.status === 'running',
                    subAgentData: liveSubAgentState,
                  }
                  : m
              )
            );
          },
        });

        setMessages((prev) => {
          const updatedMessages = prev.map((m) =>
            m.id === messageId
              ? {
                ...m,
                isStreaming: false,
                subAgentData: finalSubAgentState,
              }
              : m
          );

          if (!isPrivateSession(targetConvId)) {
            setConversations((prevConvs) => {
              const updatedConvs = (prevConvs || []).map((c) =>
                c.id === targetConvId
                  ? { ...c, messages: updatedMessages, isLoading: false, updatedAt: new Date().toISOString() }
                  : c
              );
              ConversationPersistenceService.saveConversations(updatedConvs, authed, guest).catch(() => { });
              return updatedConvs;
            });
          }

          return updatedMessages;
        });
      } catch (subAgentErr) {
        console.error('[ChatBot] Confirmed Sub-Agent execution error:', subAgentErr);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                ...m,
                isStreaming: false,
                subAgentData: {
                  ...(m.subAgentData || runningSubAgentData),
                  status: subAgentErr?.name === 'AbortError' ? 'aborted' : 'error',
                },
              }
              : m
          )
        );
      } finally {
        abortControllersMapRef.current.delete(`subagent-${messageId}`);
        setConvLoading(false);
        setLoading(false);
        setIsSendGenerating(false);
        isSendGeneratingRef.current = false;
        isProcessingRef.current = false;
      }
    }
  }, []);
  handleSubAgentActionRef.current = handleSubAgentAction;
  handleSendMessageRef.current = handleSendMessage;

  const renderEmptyHeroState = () => (
    <ChatEmptyHero
      userLanguage={userLanguage}
      aiGreeting={aiGreeting}
      isPrivateChat={isPrivateChat}
      uploadedFiles={uploadedFiles}
      uploadedImages={uploadedImages}
      attachmentQueueMinimized={attachmentQueueMinimized}
      setAttachmentQueueMinimized={setAttachmentQueueMinimized}
      clearAllAttachments={clearAllAttachments}
      removeUploadedFile={removeUploadedFile}
      removeUploadedImage={removeUploadedImage}
      isConvGenerating={getConvLoading()}
      textareaElementRef={textareaElementRef}
      inputValue={inputValue}
      setInputValue={setInputValue}
      scheduleTextareaResize={scheduleTextareaResize}
      textQueue={textQueue}
      setTextQueue={setTextQueue}
      handleTextQueueItemClick={handleTextQueueItemClick}
      handleRemoveTextItem={handleRemoveTextItem}
      handleSendMessage={handleSendMessage}
      handlePaste={handlePaste}
      handleImageUpload={handleImageUpload}
      handleFileUpload={handleFileUpload}
      isTokenLimited={isTokenUsageLimited()}
      showInputMenu={showInputMenu}
      setShowInputMenu={setShowInputMenu}
      showModelMenu={showModelMenu}
      setShowModelMenu={setShowModelMenu}
      loading={loading}
      currentModelObj={currentModelObj}
      selectedModel={selectedModel}
      setSelectedModel={setSelectedModel}
      isReasoningCapable={isReasoningCapable}
      isReasoningEnabled={isReasoningEnabled}
      reasoningByModel={reasoningByModel}
      toggleReasoning={toggleReasoning}
      isSttListening={isSttListening}
      toggleSpeechToText={toggleSpeechToText}
      isAutoVoiceEnabled={isAutoVoiceEnabled}
      handleToggleAutoVoice={handleToggleAutoVoice}
      handleOpenCamera={handleOpenCamera}
      setShowGlobalMemorySettings={setShowGlobalMemorySettings}
      isLoggedIn={Boolean(isAuthenticated && !isGuest && user?.id)}
      onOpenLogin={() => window.dispatchEvent(new Event('dpn-open-login'))}
      onOpenBilling={() => setShowBillingModal(true)}
    />
  );

  const memoizedMessageList = useMemo(() => {
    if (messages.length === 0) {
      return null;
    }

    let lastBotIndex = -1;
    let lastUserIndex = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (lastBotIndex === -1 && (messages[i].sender === 'bot' || messages[i].role === 'assistant')) {
        lastBotIndex = i;
      }
      if (lastUserIndex === -1 && messages[i]?.sender === 'user') {
        lastUserIndex = i;
      }
      if (lastBotIndex !== -1 && lastUserIndex !== -1) break;
    }

    return messages.map((message, index) => {
      const isLastMessage = index === messages.length - 1;
      const isLastBotMessage = index === lastBotIndex;
      const shouldHideByCompact = Boolean(compactView && !isScrolledUp && lastUserIndex !== -1 && index < lastUserIndex);
      const isLatestUserMessage = message.sender === 'user' && index === lastUserIndex;
      const msgKey = message.id || index;

      return (
        <ChatMessageItem
          key={msgKey}
          message={message}
          isLatestUserMessage={isLatestUserMessage}
          shouldHideByCompact={shouldHideByCompact}
          isExpanded={expandedUserMessageId === msgKey}
          feedbackValue={message.id ? (messageFeedback[message.id] || null) : null}
          isPlayingTts={Boolean(message.id && playingMessageId === message.id)}
          isLoadingTts={Boolean(message.id && ttsLoading === message.id)}
          userLanguage={userLanguage}
          currentModelName={currentModelObj?.shortName || currentModelObj?.name || 'AI'}
          loadingPhase={loadingPhase}
          loadingStatusMsg={loadingStatusMsg}
          latestUserPromptText={lastSentUserInputTextRef.current}
          localModelProgress={localModelProgress}
          hdUpscalingMap={hdUpscalingMap}
          quizSelectedAnswers={message.id ? quizSelections[message.id] : undefined}
          quizIsSubmitted={Boolean(message.id && quizSubmitted[message.id])}
          setQuizSelections={stableFormatHandlers.setQuizSelections}
          setQuizSubmitted={stableFormatHandlers.setQuizSubmitted}
          onNavigate={stableFormatHandlers.onNavigate}
          onMessageMouseDown={handleMessageMouseDown}
          onMessageMouseUp={handleMessageMouseUp}
          onImageClick={handleImageClick}
          onUpscaleHD={handleUpscaleHD}
          onShowSearchSources={setActiveSearchSources}
          onMessageFeedback={handleMessageFeedback}
          onCopyMessage={handleCopyMessage}
          onTtsToggle={handleTtsToggle}
          onSubAgentAction={handleSubAgentAction}
          onOpenPastSession={switchConversation}
          onOpenGlobalMemory={() => setShowGlobalMemorySettings(true)}
          onUndoMemoryAction={handleUndoMemoryAction}
        />
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    messages,
    compactView,
    isScrolledUp,
    expandedUserMessageId,
    messageFeedback,
    userLanguage,
    playingMessageId,
    ttsLoading,
    isSlowProcessing,
    loadingPhase,
    quizSelections,
    quizSubmitted,
    stableFormatHandlers,
    localModelProgress,
    hdUpscalingMap,
    currentModelObj,
  ]);

  const modalCtx = {
    showPrivateModal,
    setShowPrivateModal,
    userLanguage,
    startPrivateChat,
    showFoundSourcesPanel,
    setShowFoundSourcesPanel,
    foundSources,
    pendingAnswerMessage,
    handleGenerateAnswerFromSources,
    showPersonalityModal,
    setShowPersonalityModal,
    selectedPersonality,
    setSelectedPersonality,
    showNameSetupModal,
    setShowNameSetupModal,
    pendingUserName,
    setPendingUserName,
    saveUserName,
    skipNameSetup,
    showSettingsModal,
    setShowSettingsModal,
    user,
    setCustomAlert,
    setUserLanguage,
    saveLanguage,
    isPrivateChat,
    setIsPrivateChat,
    togglePrivateChat,
    isAgenticMode,
    toggleAgenticMode,
    showTokenUsage,
    setShowTokenUsage,
    setShowApiDashboard,
    isAuthenticated,
    isGuest,
    setShowFormatDbModal,
    openLogoutConfirm,
    showHtmlEditor,
    setShowHtmlEditor,
    htmlFilename,
    setHtmlFilename,
    htmlContent,
    setHtmlContent,
    setShowHtmlPreview,
    showHtmlPreview,
    showLogoutConfirm,
    closeLogoutConfirm,
    confirmLogout,
    logoutLoading,
    showFormatDbModal,
    formatDbLoading,
    formatDbError,
    setFormatDbError,
    handleCopyFormatConfirmText,
    formatDbCopied,
    formatDbConfirmText,
    setFormatDbConfirmText,
    showFormatDbPassword,
    setShowFormatDbPassword,
    formatDbPassword,
    setFormatDbPassword,
    handleFormatDatabaseAccount,
    editingMessageId,
    handleCancelEdit,
    editingMessageText,
    setEditingMessageText,
    handleEditAndResend,
    showApiDashboard,
    showSourcesModal,
    setShowSourcesModal,
    currentSources,
    getSourceIcon,
    handleOpenSource,
    handleViewSourceDetail,
    selectedSource,
    setSelectedSource,
    isTokenUsageLimited,
    showAlert,
    tokenUsage,
    MAX_TOKEN_LIMIT,
    countdownText,
    showFloatingMenu,
    createNewConversation,
    setShowFloatingMenu,
    handleShowSources,
    showTextPopup,
    selectedTextItem,
    setShowTextPopup,
    setSelectedTextItem,
    setEditingTextContent,
    editingTextContent,
    handleSaveTextEdit,
    showVoiceDevModal,
    setShowVoiceDevModal,
    showVoiceChat,
    setShowVoiceChat,
    showSavedImagesGallery,
    setShowSavedImagesGallery,
    showDeleteConfirm,
    setShowDeleteConfirm,
    setDeleteConfirmConvId,
    confirmDeleteConversation,
    deleteConfirmConvId,
    showDonationModal,
    setShowDonationModal,
    activeSearchSources,
    setActiveSearchSources,
    showImageModal,
    enlargedImage,
    closeImageModal,
    handleDownloadImage,
    aiMode,
    setAiMode,
    activeFile,
    onNavigate,
    setActiveFile,
    openActiveFileViewer,
    fetchWorkspaceFiles,
    isAgentExecuting,
    agentLogs,
    workspaceSearch,
    setWorkspaceSearch,
    workspaceFiles,
    selectActiveFile,
    showGlobalMemorySettings,
    setShowGlobalMemorySettings,
    showConnectionErrorModal,
    setShowConnectionErrorModal,
    connectionErrorMessage,
    isReasoningImage,
    reasoningImages,
    reasoningPrompt,
    reasoningStep,
    reasoningDecision,
    showCameraModal,
    handleCloseCamera,
    capturedPhoto,
    handleFlipCamera,
    isCameraFlashing,
    cameraLoading,
    cameraError,
    startCameraStream,
    cameraFacingMode,
    isCameraEnhancingHD,
    videoRef,
    handleRetakePhoto,
    handleEnhanceCapturedPhotoHD,
    handleUsePhoto,
    handleCapturePhoto,
    canvasRef,
  };

  return (
    <div className={`chatbot-app ${isGenerating ? 'ai-generating' : ''}`}>
      <ChatPrimaryModals ctx={modalCtx} />

      <ChatSidebar
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        userLanguage={userLanguage}
        user={user}
        isAuthenticated={isAuthenticated}
        isGuest={isGuest}
        conversations={conversations}
        currentConversationId={currentConversationId}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        searchResults={searchResults}
        showSidebarSearchInput={showSidebarSearchInput}
        setShowSidebarSearchInput={setShowSidebarSearchInput}
        showSidebarMoreMenu={showSidebarMoreMenu}
        setShowSidebarMoreMenu={setShowSidebarMoreMenu}
        showSidebarProfileMenu={showSidebarProfileMenu}
        setShowSidebarProfileMenu={setShowSidebarProfileMenu}
        onNavigate={onNavigate}
        createNewConversation={createNewConversation}
        switchConversation={switchConversation}
        deleteConversation={deleteConversation}
        handleSearchResultClick={handleSearchResultClick}
        parseConvTimestamp={parseConvTimestamp}
        setShowSavedImagesGallery={setShowSavedImagesGallery}
        setShowAgenticPanel={setShowAgenticPanel}
        setAgenticActiveTab={setAgenticActiveTab}
        setShowApiDashboard={setShowApiDashboard}
        setShowPersonalityModal={setShowPersonalityModal}
        setShowPrivateModal={setShowPrivateModal}
        isPrivateChat={isPrivateChat}
        startPrivateChat={startPrivateChat}
        setShowGlobalMemorySettings={setShowGlobalMemorySettings}
        setShowSettingsModal={setShowSettingsModal}
        setShowFormatDbModal={setShowFormatDbModal}
        openLogoutConfirm={openLogoutConfirm}
        onLoginRequest={onLoginRequest}
        showAlert={showAlert}
      />


      {/* Main chat area */}
      <div className="chatbot-container">
        {/* Modern Agentic Header (Clean: Dock Button on Left, Conversation Title in Center, Agent Steps on Right) */}
        <div className={`chatbot-header modern-agentic-header ${messages.length === 0 ? 'empty-hero-header' : ''}`}>
          <div className="header-left-actions">
            <button
              type="button"
              className="header-dock-btn"
              onClick={() => {
                if (typeof document !== 'undefined' && document.activeElement && (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT')) {
                  document.activeElement.blur();
                }
                setSidebarOpen(!sidebarOpen);
              }}
              title={sidebarOpen ? (userLanguage === 'zh' ? '收起侧边栏' : userLanguage === 'id' ? 'Tutup sidebar' : 'Close sidebar') : (userLanguage === 'zh' ? '打开侧边栏' : userLanguage === 'id' ? 'Buka sidebar' : 'Open sidebar')}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                <line x1="9" y1="3" x2="9" y2="21"></line>
              </svg>
            </button>
          </div>

          {messages.length > 0 && (
            <div className="header-center-title">
              <div
                className="header-title-pill"
                onClick={() => setShowConvMenu(!showConvMenu)}
                title={userLanguage === 'zh' ? '会话选项' : userLanguage === 'id' ? 'Opsi percakapan' : 'Conversation options'}
              >
                <span className="header-title-text">{activeConvTitle}</span>
                <i className={`fa-solid fa-chevron-down header-chevron ${showConvMenu ? 'open' : ''}`}></i>
              </div>

              {showConvMenu && (
                <div
                  className="header-conv-dropdown"
                  style={{ pointerEvents: 'auto', zIndex: 9999 }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="dropdown-menu-item"
                    onClick={handleExportConv}
                  >
                    <i className="fa-solid fa-download"></i>
                    <span>{userLanguage === 'zh' ? '导出对话 (.md)' : userLanguage === 'id' ? 'Ekspor Obrolan (.md)' : 'Export Chat (.md)'}</span>
                  </button>
                  <button
                    type="button"
                    className="dropdown-menu-item"
                    onClick={() => {
                      setShowConvMenu(false);
                      setAgenticActiveTab('langkah');
                      setShowStepsModal(true);
                    }}
                  >
                    <i className="fa-solid fa-list-check"></i>
                    <span>{userLanguage === 'zh' ? '查看步骤' : userLanguage === 'id' ? 'Lihat Langkah' : 'View Steps'}</span>
                  </button>
                  <div className="dropdown-divider"></div>
                  <button
                    type="button"
                    className="dropdown-menu-item delete"
                    onClick={handleDeleteActiveConv}
                  >
                    <i className="fa-regular fa-trash-can"></i>
                    <span>{userLanguage === 'zh' ? '删除会话' : userLanguage === 'id' ? 'Hapus Percakapan' : 'Delete Chat'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {messages.length === 0 && (
            <div className="header-right-actions">
              <button
                type="button"
                className="header-switch-agent-btn header-switch-office-agent-btn"
                onClick={() => onNavigate?.('office-agent')}
                title={userLanguage === 'zh' ? '打开 DeeperNova Office Agent — 自主 AI 团队与实时云电脑' : userLanguage === 'id' ? 'Buka Office Agent — Karyawan AI Otonom & Cloud Computer Live' : 'Open Office Agent — Autonomous AI Team & Live Cloud Computer'}
              >
                <span className="header-codex-icon-tile header-office-icon-tile" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 32 32" fill="none">
                    <circle cx="16" cy="16" r="13" fill="currentColor" fillOpacity="0.18" />
                    <circle cx="16" cy="16" r="11" stroke="currentColor" strokeWidth="2.2" />
                    <rect x="11" y="12.2" width="3.2" height="6.2" rx="1.6" fill="currentColor" />
                    <rect x="17.8" y="12.2" width="3.2" height="6.2" rx="1.6" fill="currentColor" />
                  </svg>
                </span>
                <span className="header-switch-text-col">
                  <span className="header-codex-label">Office Agent</span>
                  <span className="header-switch-desc">
                    {userLanguage === 'zh' ? 'AI 团队与云电脑' : userLanguage === 'id' ? 'Tim AI & Cloud Computer' : 'AI Team & Cloud VM'}
                  </span>
                </span>
                <span className="header-codex-arrow" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="7" y1="17" x2="17" y2="7"></line>
                    <polyline points="7 7 17 7 17 17"></polyline>
                  </svg>
                </span>
              </button>
              <button
                type="button"
                className="header-switch-agent-btn"
                onClick={() => onNavigate?.('agent')}
                title={userLanguage === 'zh' ? '进入 DeeperNova Codex — 自主编程与文件沙盒' : userLanguage === 'id' ? 'Buka DeeperNova Codex — Coding, Riset & Sandbox Otonom' : 'Open DeeperNova Codex — Autonomous Coding & File Sandbox'}
              >
                <span className="header-codex-icon-tile" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="4 17 10 11 4 5"></polyline>
                    <line x1="12" y1="19" x2="20" y2="19"></line>
                  </svg>
                </span>
                <span className="header-switch-text-col">
                  <span className="header-codex-label">Codex</span>
                  <span className="header-switch-desc">
                    {userLanguage === 'zh' ? '自主代码沙盒' : userLanguage === 'id' ? 'Coding & Sandbox AI' : 'Autonomous Code AI'}
                  </span>
                </span>
                <span className="header-codex-arrow" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="7" y1="17" x2="17" y2="7"></line>
                    <polyline points="7 7 17 7 17 17"></polyline>
                  </svg>
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Custom Alert Notification */}
        {customAlert && (
          <div className={`custom-alert alert-${customAlert.type}${dismissingAlert ? ' dismissing' : ''}`}>
            <div className="alert-content">
              <span className="alert-message">{customAlert.message}</span>
              <button
                className="alert-close"
                onClick={() => {
                  setDismissingAlert(true);
                  setTimeout(() => {
                    setCustomAlert(null);
                    setDismissingAlert(false);
                  }, 400);
                }}
              >
                ✕
              </button>
            </div>
          </div>
        )}

        <div className={`messages-container ${isGenerating ? 'generating-active prefill-space' : ''}${messages.length === 0 ? ' empty-hero-active' : ''}`}>
          {messages.length > 0 && (
            <div className="dpn-chat-winter-scenery" aria-hidden="true">
              <div className="dpn-chat-snowline" />
              <div className="dpn-chat-pines">{Array.from({ length: 7 }).map((_, i) => (
                <span key={i}><img src="/assets/winter/christmas-pine.svg" alt="" draggable="false" /></span>
              ))}</div>
            </div>
          )}

          {messages.length === 0 ? renderEmptyHeroState() : memoizedMessageList}

          {loading && (isGenerating || getConvLoading()) && loadingPhase && !messages.some(msg => msg.sender === 'bot' && (msg.isStreaming || msg.isThinking || msg.isRecallingMemory || msg.isSearching)) && (
            <div className="message bot loading">
              <div className="message-content">
                <div className="typing-indicator-row">
                  <div className="typing-indicator">
                    <span></span>
                    <span></span>
                    <span></span>
                    <span></span>
                  </div>
                  {localModelProgress.isLoading ? (
                    <span style={{ color: '#ea580c', fontWeight: 600, fontSize: '13.5px' }}>
                      ⚡ {localModelProgress.statusText || `Memuat Engine AI (${localModelProgress.pct}%)...`}
                    </span>
                  ) : (
                    <SmoothWaitingStatus
                      userLanguage={userLanguage}
                      overrideText={loadingStatusMsg}
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Dynamic generation spacer: ONLY expands while AI is actively generating; collapses to 0 when finished so bottom scroll has a crisp boundary */}
          {messages.length > 0 && (
            <div className={`chat-generating-spacer ${isGenerating ? 'is-active' : ''}`} aria-hidden="true" />
          )}

          <div ref={messagesEndRef} />

          {isScrolledUp && (
            <button
              className={`scroll-to-bottom-btn ${isGenerating ? 'generating' : ''}`}
              onClick={handleScrollToBottomClick}
              title="Scroll ke bawah"
              aria-label="Scroll ke bawah"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ display: 'block' }}
              >
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </button>
          )}
        </div>

        {error && (
          <div className="error-banner">
            <div className="error-content">
              <div className="error-message">
                <p>Sorry, Pesan kamu tidak berhasil dikirim</p>
              </div>
              <div className="error-actions">
                <button
                  className="retry-button"
                  onClick={handleRetry}
                  disabled={loading}
                >
                  {userLanguage === 'zh' ? '继续' : userLanguage === 'id' ? 'Lanjutkan' : 'Continue'}
                </button>
                <button
                  className="error-close"
                  onClick={() => {
                    if (retryIntervalRef.current) {
                      clearInterval(retryIntervalRef.current);
                    }
                    setError(null);
                    setLastMessage(null);
                    partialMessageIdRef.current = null;
                  }}
                >
                  ×
                </button>
              </div>
            </div>
          </div>
        )}

        <ChatComposerBar
          hasMessages={messages.length > 0}
          handleSendMessage={handleSendMessage}
          isTokenUsageLimited={isTokenUsageLimited}
          userLanguage={userLanguage}
          countdownFullText={countdownFullText}
          activeFile={activeFile}
          onNavigate={onNavigate}
          onViewActiveFile={openActiveFileViewer}
          setActiveFile={setActiveFile}
          showAlert={showAlert}
          showSlashMenu={showSlashMenu}
          setShowSlashMenu={setShowSlashMenu}
          SLASH_COMMANDS={SLASH_COMMANDS}
          inputValue={inputValue}
          setInputValue={setInputValue}
          slashSelectedIndex={slashSelectedIndex}
          setSlashSelectedIndex={setSlashSelectedIndex}
          textareaElementRef={textareaElementRef}
          uploadedFiles={uploadedFiles}
          uploadedImages={uploadedImages}
          setUploadedImages={setUploadedImages}
          attachmentQueueMinimized={attachmentQueueMinimized}
          setAttachmentQueueMinimized={setAttachmentQueueMinimized}
          clearAllAttachments={clearAllAttachments}
          removeUploadedFile={removeUploadedFile}
          removeUploadedImage={removeUploadedImage}
          hdUpscalingMap={hdUpscalingMap}
          setHdUpscalingMap={setHdUpscalingMap}
          textQueue={textQueue}
          setTextQueue={setTextQueue}
          handleTextQueueItemClick={handleTextQueueItemClick}
          handleRemoveTextItem={handleRemoveTextItem}
          getConvLoading={getConvLoading}
          handleImageUpload={handleImageUpload}
          handleFileUpload={handleFileUpload}
          scheduleTextareaResize={scheduleTextareaResize}
          handlePaste={handlePaste}
          showInputMenu={showInputMenu}
          setShowInputMenu={setShowInputMenu}
          showModelMenu={showModelMenu}
          setShowModelMenu={setShowModelMenu}
          loading={loading}
          currentModelObj={currentModelObj}
          handleOpenCamera={handleOpenCamera}
          setShowGlobalMemorySettings={setShowGlobalMemorySettings}
          selectedModel={selectedModel}
          setSelectedModel={setSelectedModel}
          isReasoningCapable={isReasoningCapable}
          isReasoningEnabled={isReasoningEnabled}
          reasoningByModel={reasoningByModel}
          toggleReasoning={toggleReasoning}
          isSttListening={isSttListening}
          toggleSpeechToText={toggleSpeechToText}
          isAutoVoiceEnabled={isAutoVoiceEnabled}
          handleToggleAutoVoice={handleToggleAutoVoice}
          handleStopStreaming={handleStopStreaming}
        />

        <ChatSecondaryModals ctx={modalCtx} />

        {viewerFile && (
          <Suspense fallback={null}>
            <FileViewer
              mode="modal"
              file={viewerFile}
              onClose={() => setViewerFile(null)}
              userLanguage={userLanguage}
            />
          </Suspense>
        )}
      </div>

      {showAgenticPanel && (
        <Suspense fallback={null}>
          <ClaudeArtifactsPanel
            isOpen={showAgenticPanel}
            onClose={() => setShowAgenticPanel(false)}
            messages={messages}
            conversations={conversations}
            currentConversationId={currentConversationId}
            activeConvTitle={activeConvTitle}
            userLanguage={userLanguage}
            onQuickPrompt={(promptText) => {
              setInputValue(promptText);
              setTimeout(() => {
                if (textareaElementRef.current) textareaElementRef.current.focus();
              }, 80);
            }}
          />
        </Suspense>
      )}

      {showStepsModal && (
        <div
          className="steps-drawer-overlay"
          onClick={() => setShowStepsModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Langkah & Sumber AI"
        >
          <div className="steps-drawer-card" onClick={(e) => e.stopPropagation()}>
            <div className="steps-drawer-head">
              <div className="steps-drawer-tabs">
                <button
                  type="button"
                  className={`steps-drawer-tab ${agenticActiveTab === 'langkah' ? 'active' : ''}`}
                  onClick={() => setAgenticActiveTab('langkah')}
                >
                  {userLanguage === 'zh' ? '执行步骤' : userLanguage === 'id' ? 'Langkah' : 'Steps'}
                  {agenticSteps.length > 0 && <span className="steps-drawer-count">{agenticSteps.length}</span>}
                </button>
                <button
                  type="button"
                  className={`steps-drawer-tab ${agenticActiveTab === 'sumber' ? 'active' : ''}`}
                  onClick={() => setAgenticActiveTab('sumber')}
                >
                  {userLanguage === 'zh' ? '参考来源' : userLanguage === 'id' ? 'Sumber' : 'Sources'}
                  {activeSources.length > 0 && <span className="steps-drawer-count">{activeSources.length}</span>}
                </button>
              </div>
              <button
                type="button"
                className="steps-drawer-close"
                onClick={() => setShowStepsModal(false)}
                aria-label="Tutup"
                title="Tutup"
              >
                ✕
              </button>
            </div>
            <div className="steps-drawer-body">
              <ChatAgenticRightPanel
                showAgenticPanel={true}
                setShowAgenticPanel={setShowStepsModal}
                agenticActiveTab={agenticActiveTab}
                setAgenticActiveTab={setAgenticActiveTab}
                agenticSteps={agenticSteps}
                activeSources={activeSources}
                userLanguage={userLanguage}
              />
            </div>
          </div>
        </div>
      )}
      <BillingModal
        open={showBillingModal}
        onClose={() => setShowBillingModal(false)}
        user={user}
        apiHeaders={{
          'x-device-id': getDeviceId(),
          ...(user?.id ? { 'x-office-owner': String(user.id) } : {})
        }}
      />
      <PremiumWelcomeModal user={user} />
    </div>
  );
};

export default ChatBot;
