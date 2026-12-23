import React, { useState, useEffect, lazy, Suspense } from 'react';
import { Capacitor } from '@capacitor/core';
import { CookieConsent } from './components/CookieConsent';

// Route-level code splitting so initial boot downloads only the active view
const ChatBot = lazy(() => import('./components/ChatBot'));
const AgentChat = lazy(() => import('./components/AgentChat'));
const OfficeAgent = lazy(() => import('./components/OfficeAgent'));
const Login = lazy(() => import('./components/Login'));
const LandingPage = lazy(() => import('./components/LandingPage'));
const FileViewer = lazy(() => import('./components/FileViewer'));
const DeepernovaUniverse = lazy(() => import('./components/DeepernovaUniverse'));
const AICalendarHub = lazy(() => import('./components/AICalendarHub'));
const AIManagerOffice = lazy(() => import('./components/AIManagerOffice'));
const HelpCenter = lazy(() => import('./components/HelpCenter'));
const DtePortal = lazy(() => import('./components/DtePortal'));
const ApiMarketplace = lazy(() => import('./components/ApiMarketplace'));
const CloudSyncModal = lazy(() => import('./components/CloudSyncModal'));

const PageLoaderFallback = () => (
  <div style={{
    position: 'fixed',
    inset: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '14px',
    background: 'radial-gradient(640px 360px at 50% 35%, rgba(14,165,233,0.16), transparent 70%), #070b14',
    color: '#f8fafc',
    fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
    zIndex: 9999
  }}>
    <img
      src="/logo192.png"
      alt="DeeperNova AI"
      width="68"
      height="68"
      style={{
        borderRadius: '18px',
        boxShadow: '0 12px 36px rgba(14,165,233,0.32)',
        animation: 'dpnSplashPulse 1.4s ease-in-out infinite'
      }}
    />
    <div style={{
      fontSize: '20px',
      fontWeight: 800,
      letterSpacing: '-0.02em',
      background: 'linear-gradient(135deg, #ffffff 0%, #7dd3fc 100%)',
      WebkitBackgroundClip: 'text',
      WebkitTextFillColor: 'transparent'
    }}>
      DeeperNova AI
    </div>
    <div style={{
      width: '140px',
      height: '3px',
      borderRadius: '999px',
      background: 'rgba(148,163,184,0.18)',
      overflow: 'hidden'
    }}>
      <div style={{
        width: '45%',
        height: '100%',
        background: 'linear-gradient(90deg, #0ea5e9, #38bdf8, #6366f1)',
        borderRadius: '999px',
        animation: 'dpnTopLoadBar 0.85s ease-in-out infinite'
      }} />
    </div>
    <style>{`@keyframes dpnSplashPulse { 0%,100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.05); opacity: 0.9; } } @keyframes dpnTopLoadBar { 0% { transform: translateX(-120%); } 100% { transform: translateX(260%); } }`}</style>
  </div>
);
import { ConversationPersistenceService } from './services/conversationPersistenceService'
import { API_BASE_URL, SEARCH_ENGINE_URL } from './apiConfig';
import { safeSetItem, safeGetItem, safeRemoveItem } from './utils/safeStorage.js';
import { initMobileNavigation, setNavigationDispatcher, registerBackHandler } from './services/mobileNavigationService';
import { detectLanguageSync, saveLanguage } from './utils/languageDetector';
import './App.css'

export const isNativePlatform = () => {
  if (typeof window === 'undefined') return false;
  return (
    (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) ||
    Capacitor.isNativePlatform() ||
    window.location.protocol === 'capacitor:' ||
    window.location.protocol === 'ionic:'
  );
};

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary] Caught runtime render error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          height: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0f172a',
          color: '#ffffff',
          padding: '24px',
          textAlign: 'center',
          fontFamily: 'system-ui, sans-serif'
        }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>⚠️</div>
          <h2 style={{ fontSize: '22px', fontWeight: '800', marginBottom: '8px' }}>Terjadi Kendala Memuat Tampilan</h2>
          <p style={{ color: '#94a3b8', fontSize: '14px', maxWidth: '520px', marginBottom: '16px' }}>
            Aplikasi mengalami kendala saat memproses tampilan dokumen. Informasi sesi telah dibersihkan agar aplikasi dapat berjalan dengan normal.
          </p>
          {this.state.error?.message && (
            <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#fca5a5', padding: '8px 16px', borderRadius: '6px', fontSize: '12px', marginBottom: '20px', maxWidth: '500px', wordBreak: 'break-word' }}>
              Error Detail: {this.state.error.message}
            </div>
          )}
          <div style={{ display: 'flex', gap: '12px' }}>
            <button
              onClick={() => {
                sessionStorage.removeItem('open_target_artifact');
                sessionStorage.removeItem('cloud_file_to_parse');
                if (typeof window !== 'undefined') window.deepernova_active_cloud_file = null;
                window.location.reload();
              }}
              style={{
                background: '#2563eb',
                color: '#ffffff',
                border: 'none',
                padding: '10px 20px',
                borderRadius: '8px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              🔄 Bersihkan Cache & Refresh
            </button>
            <button
              onClick={() => {
                sessionStorage.removeItem('open_target_artifact');
                sessionStorage.removeItem('cloud_file_to_parse');
                if (typeof window !== 'undefined') window.deepernova_active_cloud_file = null;
                this.setState({ hasError: false, error: null });
                this.props.onNavigate?.('office');
              }}
              style={{
                background: 'rgba(255, 255, 255, 0.1)',
                color: '#cbd5e1',
                border: '1px solid rgba(255, 255, 255, 0.2)',
                padding: '10px 20px',
                borderRadius: '8px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              📂 Kembali ke Cloud Storage
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

let __dpnBootVisitRecorded = false;

function App() {
  const isNative = isNativePlatform();
  const [userLanguage, setUserLanguage] = useState(() => detectLanguageSync());

  // Record 1 honest unfiltered web visit + deduplicated visitor IP per page load
  useEffect(() => {
    if (__dpnBootVisitRecorded) return;
    __dpnBootVisitRecorded = true;
    const base = (API_BASE_URL || '').replace(/\/+$/, '');
    fetch(`${base}/api/public-stats/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: typeof window !== 'undefined' ? window.location.pathname : '/' }),
      keepalive: true
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.success && data?.stats && typeof window !== 'undefined') {
          window.__dpnLatestPublicStats = data.stats;
          window.dispatchEvent(new CustomEvent('dpn_public_stats_updated', { detail: data.stats }));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const handleLanguageChanged = (e) => {
      const nextLang = e?.detail?.language;
      if (nextLang && ['id', 'en', 'zh'].includes(nextLang)) {
        setUserLanguage(nextLang);
      }
    };
    window.addEventListener('deepernova_language_changed', handleLanguageChanged);
    const handleStorage = (e) => {
      if (e.key === 'deepernova_language' && e.newValue && ['id', 'en', 'zh'].includes(e.newValue)) {
        setUserLanguage(e.newValue);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('deepernova_language_changed', handleLanguageChanged);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    try {
      const saved = safeGetItem('authUser');
      if (saved) {
        const u = JSON.parse(saved);
        return Boolean(u && !u.guest && (u.id || u.email));
      }
    } catch (_) {}
    return false;
  });
  const [isGuest, setIsGuest] = useState(() => {
    try {
      const saved = safeGetItem('guestSession');
      if (saved) {
        const g = JSON.parse(saved);
        return Boolean(g && g.guest);
      }
    } catch (_) {}
    return false;
  });
  const [user, setUser] = useState(() => {
    try {
      const savedAuth = safeGetItem('authUser');
      if (savedAuth) {
        const u = JSON.parse(savedAuth);
        if (u && !u.guest) return u;
      }
      const savedGuest = safeGetItem('guestSession');
      if (savedGuest) return JSON.parse(savedGuest);
    } catch (_) {}
    return null;
  });
  // Zero blocking splash screen on entry: render active view immediately from cached state
  // while /auth/me verifies silently in the background!
  const [loading, setLoading] = useState(false);
  const [modelReady, setModelReady] = useState(true);
  const getInitialView = () => {
    if (typeof window !== 'undefined') {
      const path = (window.location.pathname || '').toLowerCase();
      const hash = (window.location.hash || '').toLowerCase();
      if (path === '/office-agent' || hash === '#office-agent') return 'office-agent';
      if (path === '/agent' || hash === '#agent') return 'agent';
      if (path === '/help' || hash === '#help') return 'help';
      if (path === '/codedance' || hash === '#codedance') return 'agent';
      if (path === '/viewer' || hash === '#viewer' || path === '/documents' || hash === '#documents') return 'viewer';
      if (path === '/chat' || hash === '#chat') return 'chat';
      if (path === '/universe' || hash === '#universe') return 'universe';
      if (path === '/office' || hash === '#office' || path === '/cloud' || hash === '#cloud') return 'office';
      if (path === '/dte' || hash === '#dte') return 'dte';
      if (path === '/api' || hash === '#api') return 'api';
      // Native Capacitor APK opens straight in chat
      if (isNativePlatform()) return 'chat';
      // Web default: Landing Page (where APKs can be downloaded and user can click Start Chat)
      return 'landing';
    }
    return 'landing';
  };

  // On Native Capacitor (APK): open directly in 'chat' view (no landing page)
  // On Web: open LandingPage or direct path (e.g. /help)
  const [currentView, setCurrentView] = useState(getInitialView);
  const [showLoginView, setShowLoginView] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [pendingPostLoginRedirect, setPendingPostLoginRedirect] = useState(null);
  const [localConvsToSync, setLocalConvsToSync] = useState([]);

  // Enhanced navigation handler that supports browser URL pushState
  const handleNavigate = (view) => {
    const targetView = view === 'documents' ? 'viewer' : view;
    if (targetView === 'office') {
      if (!isAuthenticated || isGuest) {
        setPendingPostLoginRedirect('office');
        setShowLoginView(true);
        return;
      }
      try {
        // Track where the user entered Cloud Storage from
        sessionStorage.setItem('cloud_entry_view', currentView || 'chat');
      } catch (_) {}
    }

    if (targetView === 'search') {
      const searchUrl = `${SEARCH_ENGINE_URL}${SEARCH_ENGINE_URL.includes('?') ? '&' : '?'}lang=${userLanguage || 'id'}`;
      window.open(searchUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    if ((targetView === 'agent' || targetView === 'office-agent') && !isAuthenticated && !isGuest) {
      handleGuestLogin();
    }

    setCurrentView(targetView);
    if (typeof window !== 'undefined' && window.history && window.history.pushState) {
      const routeMap = {
        'office-agent': '/office-agent',
        agent: '/agent',
        help: '/help',
        viewer: '/viewer',
        chat: '/chat',
        universe: '/universe',
        office: '/office',
        dte: '/dte',
        api: '/api',
        landing: '/'
      };
      if (routeMap[targetView]) {
        try {
          window.history.pushState({ view: targetView, deepernova_active: true, timestamp: Date.now() }, '', routeMap[targetView]);
        } catch (_) {}
      }
    }
  };

  // 1. Initialize Global Mobile Phone Back Button & Gesture Manager
  useEffect(() => {
    const cleanup = initMobileNavigation();
    const onOpenLogin = () => setShowLoginView(true);
    window.addEventListener('dpn-open-login', onOpenLogin);
    return () => {
      cleanup?.();
      window.removeEventListener('dpn-open-login', onOpenLogin);
    };
  }, []);

  // 2. Back handler for App-level modal overlays (Login & Cloud Sync)
  useEffect(() => {
    if (!showLoginView) return;
    return registerBackHandler(() => {
      setShowLoginView(false);
      return true;
    }, 40);
  }, [showLoginView]);

  useEffect(() => {
    if (!showSyncModal) return;
    return registerBackHandler(() => {
      setShowSyncModal(false);
      return true;
    }, 40);
  }, [showSyncModal]);

  // 3. Register central view navigation hierarchy for mobile back button
  useEffect(() => {
    setNavigationDispatcher({
      onNavigateBack: () => {
        if (showLoginView) {
          setShowLoginView(false);
          return true;
        }
        if (showSyncModal) {
          setShowSyncModal(false);
          return true;
        }

        // Secondary Views navigate back to parent view
        if (currentView === 'viewer') {
          const originView = sessionStorage.getItem('viewer_return_view') || 'chat';
          handleNavigate(originView);
          return true;
        }
        if (currentView === 'office') {
          const originView = sessionStorage.getItem('cloud_entry_view') || 'chat';
          handleNavigate(originView);
          return true;
        }
        if (currentView === 'universe') {
          handleNavigate('chat');
          return true;
        }
        if (currentView === 'calendar') {
          handleNavigate('universe');
          return true;
        }
        if (currentView === 'office-agent') {
          handleNavigate('chat');
          return true;
        }
        if (currentView === 'agent') {
          handleNavigate('chat');
          return true;
        }
        if (currentView === 'help') {
          handleNavigate('chat');
          return true;
        }
        if (currentView === 'dte') {
          handleNavigate('chat');
          return true;
        }
        if (currentView === 'api') {
          handleNavigate('landing');
          return true;
        }
        if (currentView === 'chat') {
          // On mobile web, back from chat returns to landing page
          if (!isNative) {
            handleNavigate('landing');
            return true;
          }
          // On Native APK, chat is root -> return false to trigger double-tap exit guard
          return false;
        }
        if (currentView === 'landing') {
          // Landing is root on web -> return false to trigger double-tap exit guard
          return false;
        }
        return false;
      }
    });
  }, [currentView, showLoginView, showSyncModal, isNative]);

  // Listen to browser forward/back buttons & hash navigation
  useEffect(() => {
    const handleUrlChange = () => {
      const path = (window.location.pathname || '').toLowerCase();
      const hash = (window.location.hash || '').toLowerCase();
      if (path === '/office-agent' || hash === '#office-agent') {
        if (!isAuthenticated && !isGuest) handleGuestLogin();
        setCurrentView('office-agent');
      }
      else if (path === '/agent' || hash === '#agent') {
        if (!isAuthenticated && !isGuest) handleGuestLogin();
        setCurrentView('agent');
      }
      else if (path === '/help' || hash === '#help') setCurrentView('help');
      else if (path === '/codedance' || hash === '#codedance') setCurrentView('agent');
      else if (path === '/viewer' || hash === '#viewer' || path === '/documents' || hash === '#documents') setCurrentView('viewer');
      else if (path === '/chat' || hash === '#chat') setCurrentView('chat');
      else if (path === '/universe' || hash === '#universe') setCurrentView('universe');
      else if (path === '/office' || hash === '#office' || path === '/cloud' || hash === '#cloud') setCurrentView('office');
      else if (path === '/dte' || hash === '#dte') setCurrentView('dte');
      else if (path === '/api' || hash === '#api') setCurrentView('api');
      else if (path === '/search' || hash === '#search') window.open(SEARCH_ENGINE_URL, '_blank', 'noopener,noreferrer');
      else if (path === '/' || path === '/landing' || hash === '#landing' || hash === '#home') setCurrentView(isNativePlatform() ? 'chat' : 'landing');
    };
    window.addEventListener('popstate', handleUrlChange);
    window.addEventListener('hashchange', handleUrlChange);
    return () => {
      window.removeEventListener('popstate', handleUrlChange);
      window.removeEventListener('hashchange', handleUrlChange);
    };
  }, [isAuthenticated, isGuest]);

  // Synchronize active view class on document.body and document.documentElement for clean scroll behavior
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const allViews = ['view-landing', 'view-chat', 'view-agent', 'view-office-agent', 'view-documents', 'view-help', 'view-dte', 'view-office', 'view-universe'];
    document.body.classList.remove(...allViews);
    document.documentElement.classList.remove(...allViews);
    
    const activeClass = `view-${currentView || 'landing'}`;
    document.body.classList.add(activeClass);
    document.documentElement.classList.add(activeClass);
    document.body.setAttribute('data-view', currentView || 'landing');
  }, [currentView]);

  useEffect(() => {
    const verifyAuth = async () => {
      console.log('[AUTH] Connecting to API:', API_BASE_URL);

      const parseResponse = async (response) => {
        const text = await response.text();
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          return JSON.parse(text);
        }
        throw new Error(text || `Unexpected response type: ${contentType}`);
      };

      try {
        const authCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const authTimeout = authCtrl ? setTimeout(() => authCtrl.abort(), 4500) : null;
        const response = await fetch(`${API_BASE_URL}/auth/me`, {
          credentials: 'include',
          signal: authCtrl?.signal
        }).finally(() => { if (authTimeout) clearTimeout(authTimeout); });

        if (response.ok) {
          const data = await parseResponse(response);
          const isAuthFlag = Boolean(data.authenticated ?? data.isAuthenticated);
          const isGuestFlag = Boolean(data.guest ?? data.isGuest);
          if (isAuthFlag) {
            setIsAuthenticated(true);
            setIsGuest(false);
            setUser(data.user || null);
            safeSetItem('authUser', JSON.stringify(data.user));
            safeRemoveItem('guestSession');
            return;
          }

          if (isGuestFlag) {
            setIsAuthenticated(false);
            setIsGuest(true);
            setUser(data.user || null);
            safeSetItem('guestSession', JSON.stringify(data.user || { guest: true }));
            safeRemoveItem('authUser');
            return;
          }

          safeRemoveItem('authUser');
          setIsAuthenticated(false);
          setIsGuest(false);
          setUser(null);
          return;
        }

        if (response.status === 401) {
          safeRemoveItem('authUser');
          const guestSessionStr = safeGetItem('guestSession');
          if (guestSessionStr) {
            try {
              const guestUser = JSON.parse(guestSessionStr);
              if (guestUser.guest) {
                setIsAuthenticated(false);
                setIsGuest(true);
                setUser(guestUser);
                return;
              }
            } catch {
              console.log('Invalid guest session in localStorage');
              safeRemoveItem('guestSession');
            }
          }

          // If in Native Capacitor APK, auto-initialize guest session so APK is immediately usable in Chat
          if (isNative) {
            const defaultGuest = { name: 'Guest', email: 'guest@deepernova.com', guest: true };
            setIsAuthenticated(false);
            setIsGuest(true);
            setUser(defaultGuest);
            safeSetItem('guestSession', JSON.stringify(defaultGuest));
            return;
          }

          setIsAuthenticated(false);
          setIsGuest(false);
          setUser(null);
          return;
        }

        const data = await parseResponse(response);
        throw new Error(data.error || 'Auth check failed');
      } catch (error) {
        console.error('Auth check error:', error);
        const localAuth = safeGetItem('authUser');
        if (localAuth) {
          try {
            const parsed = JSON.parse(localAuth);
            if (parsed && !parsed.guest && (parsed.id || parsed.email)) {
              console.log('[AUTH] Preserving local session despite network error');
              setIsAuthenticated(true);
              setIsGuest(false);
              setUser(parsed);
              return;
            }
          } catch (_) {}
        }
        if (isNative) {
          const defaultGuest = { name: 'Guest', email: 'guest@deepernova.com', guest: true };
          setIsAuthenticated(false);
          setIsGuest(true);
          setUser(defaultGuest);
          safeSetItem('guestSession', JSON.stringify(defaultGuest));
        } else {
          setIsAuthenticated(false);
          setIsGuest(false);
          setUser(null);
        }
      } finally {
        setLoading(false);
      }
    };

    verifyAuth();

    const params = new URLSearchParams(window.location.search);
    if (params.get('session_started')) {
      verifyAuth();
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  const triggerPostAuthSync = (userData) => {
    setIsAuthenticated(true);
    setIsGuest(false);
    setUser(userData);
    setShowLoginView(false);
    safeSetItem('authUser', JSON.stringify(userData));
    safeRemoveItem('guestSession');

    const localConvs = ConversationPersistenceService.loadFromLocalStorage();
    if (localConvs && Array.isArray(localConvs) && localConvs.length > 0) {
      setLocalConvsToSync(localConvs);
      setShowSyncModal(true);
    } else {
      if (pendingPostLoginRedirect) {
        setCurrentView(pendingPostLoginRedirect);
        setPendingPostLoginRedirect(null);
      } else {
        setCurrentView('chat');
      }
    }
  };

  const handleLoginSuccess = (userData) => {
    console.log('[App] User logged in and saved to localStorage:', userData.email);
    triggerPostAuthSync(userData);
  };

  const handleGuestLogin = (guestUser) => {
    setIsAuthenticated(false);
    setIsGuest(true);
    setShowLoginView(false);
    const guest = guestUser || { name: 'Guest', email: 'guest@deepernova.com', guest: true };
    setUser(guest);
    safeSetItem('guestSession', JSON.stringify(guest));
    safeRemoveItem('authUser');
    console.log('[App] Guest session started');
  };

  const handleSignupSuccess = (userData) => {
    console.log('[App] User signed up and saved to localStorage:', userData.email);
    triggerPostAuthSync(userData);
  };

  const handleConfirmCloudSync = async () => {
    if (localConvsToSync.length > 0) {
      console.log(`[App] Syncing ${localConvsToSync.length} local conversations to cloud...`);
      await ConversationPersistenceService.saveToBackend(localConvsToSync);
    }
    setShowSyncModal(false);
    setLocalConvsToSync([]);
    if (pendingPostLoginRedirect) {
      setCurrentView(pendingPostLoginRedirect);
      setPendingPostLoginRedirect(null);
    } else {
      setCurrentView('chat');
    }
  };

  const handleSkipCloudSync = () => {
    console.log('[App] User skipped cloud sync.');
    setShowSyncModal(false);
    setLocalConvsToSync([]);
    if (pendingPostLoginRedirect) {
      setCurrentView(pendingPostLoginRedirect);
      setPendingPostLoginRedirect(null);
    } else {
      setCurrentView('chat');
    }
  };

  const handleUpdateUser = (updatedFields) => {
    setUser((prevUser) => {
      const nextUser = { ...(prevUser || {}), ...updatedFields };
      if (isAuthenticated) {
        safeSetItem('authUser', JSON.stringify(nextUser));
      } else if (isGuest) {
        safeSetItem('guestSession', JSON.stringify(nextUser));
      }
      return nextUser;
    });
  };

  const handleLogout = async () => {
    try {
      await fetch(`${API_BASE_URL}/auth/logout`, {
        method: 'POST',
        credentials: 'include',
      });
    } catch (error) {
      console.error('Logout request failed:', error);
    } finally {
      ConversationPersistenceService.clearMemoryCache();
      // Clear ALL localStorage keys to prevent AI hallucinations from stale cache
      const ALL_STORAGE_KEYS = [
        'authUser',
        'guestSession',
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
      ];
      ALL_STORAGE_KEYS.forEach((key) => {
        safeRemoveItem(key);
      });
      try {
        Object.keys(localStorage).forEach((k) => {
          if (k.startsWith('deepernova_cloud_files_') || k.startsWith('deepernova_')) {
            localStorage.removeItem(k);
          }
        });
      } catch (_e) {}
      try { sessionStorage.clear(); } catch (_e) {}
      if (typeof window !== 'undefined') window.deepernova_file_cache = null;
      console.log('[App] User logged out — ALL localStorage & sessionStorage cleared');
      
      setIsAuthenticated(false);
      setIsGuest(false);
      setUser(null);

      // On Web: return to landing page on logout
      if (!isNative) {
        setCurrentView('landing');
      } else {
        // On APK: auto-restart guest session
        const defaultGuest = { name: 'Guest', email: 'guest@deepernova.com', guest: true };
        setIsGuest(true);
        setUser(defaultGuest);
        safeSetItem('guestSession', JSON.stringify(defaultGuest));
      }
    }
  };

  // Native DeeperNova GPU AI is ready immediately

  if (loading) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh',
        width: '100vw',
        background: '#ffffff',
        color: '#0f172a',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        gap: '18px',
        userSelect: 'none'
      }}>
        <div style={{
          position: 'relative',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center'
        }}>
          <img
            src="/logo.png"
            alt="Deepernova AI"
            style={{
              width: '68px',
              height: '68px',
              objectFit: 'contain',
              borderRadius: '16px',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.08)',
              animation: 'pulseLogo 2s ease-in-out infinite'
            }}
          />
        </div>
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '6px'
        }}>
          <span style={{
            fontSize: '18px',
            fontWeight: '700',
            letterSpacing: '-0.02em',
            color: '#0f172a'
          }}>
            Deepernova AI
          </span>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <div style={{
              width: '14px',
              height: '14px',
              border: '2px solid #e2e8f0',
              borderTopColor: '#f97316',
              borderRadius: '50%',
              animation: 'spinLoader 0.8s linear infinite'
            }} />
            <span style={{
              fontSize: '13px',
              color: '#64748b',
              fontWeight: '500'
            }}>
              Memuat Deepernova AI...
            </span>
          </div>
        </div>
        <style>{`
          @keyframes spinLoader {
            to { transform: rotate(360deg); }
          }
          @keyframes pulseLogo {
            0%, 100% { transform: scale(1); opacity: 1; }
            50% { transform: scale(1.04); opacity: 0.92; }
          }
        `}</style>
      </div>
    );
  }

  // 1. Dedicated Landing Page & Android APK Download Portal (/landing or #unduh-apk)
  if (currentView === 'landing') {
    return (
      <ErrorBoundary onNavigate={handleNavigate}>
        <Suspense fallback={<PageLoaderFallback />}>
          <LandingPage
            onStartChat={() => {
              if (!isAuthenticated && !isGuest) {
                handleGuestLogin();
              }
              setShowLoginView(false);
              handleNavigate('chat');
            }}
            onOpenOffice={() => handleNavigate('office')}
            onOpenUniverse={() => handleNavigate('universe')}
            onOpenLogin={() => {
              setPendingPostLoginRedirect('chat');
              setShowLoginView(true);
              handleNavigate('chat');
            }}
            onNavigate={handleNavigate}
            isAuthenticated={isAuthenticated}
            isGuest={isGuest}
            user={user}
            userLanguage={userLanguage}
            onLanguageChange={saveLanguage}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 1.5. Help & Problem Solving Center (Publicly accessible without requiring login)
  if (currentView === 'help') {
    return (
      <ErrorBoundary onNavigate={handleNavigate}>
        <Suspense fallback={<PageLoaderFallback />}>
          <HelpCenter onNavigate={handleNavigate} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 1.6. Dedicated DTE System Portal (/dte) (Publicly accessible without requiring login)
  if (currentView === 'dte') {
    return (
      <ErrorBoundary onNavigate={handleNavigate}>
        <Suspense fallback={<PageLoaderFallback />}>
          <DtePortal onNavigate={handleNavigate} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 1.7. Dedicated AI & API Platforms (/api) (Publicly accessible documentation, live hit tester, usage reports)
  if (currentView === 'api') {
    return (
      <ErrorBoundary onNavigate={handleNavigate}>
        <Suspense fallback={<PageLoaderFallback />}>
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => handleNavigate('landing')}
              style={{
                position: 'fixed',
                bottom: '24px',
                left: '24px',
                zIndex: 9999,
                background: '#ffffff',
                color: '#ea580c',
                border: '1.5px solid rgba(234, 88, 12, 0.35)',
                padding: '10px 18px',
                borderRadius: '999px',
                cursor: 'pointer',
                fontSize: '13px',
                fontWeight: '700',
                backdropFilter: 'blur(12px)',
                boxShadow: '0 8px 24px rgba(234, 88, 12, 0.16)',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              ← Kembali ke Beranda
            </button>
            <ApiMarketplace 
              onLogout={handleLogout} 
              onNavigate={handleNavigate}
              user={user}
              isAuthenticated={isAuthenticated}
              onLoginRequest={() => {
                setPendingPostLoginRedirect('api');
                setShowLoginView(true);
              }}
            />
          </div>
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 1.75. Dedicated GrokBot-Style Office Agent Studio (/office-agent)
  if (currentView === 'office-agent' && !showLoginView) {
    return (
      <ErrorBoundary onNavigate={handleNavigate}>
        <Suspense fallback={<PageLoaderFallback />}>
          <OfficeAgent
            user={user}
            userLanguage={userLanguage}
            onLanguageChange={saveLanguage}
            isAuthenticated={isAuthenticated}
            isGuest={isGuest}
            onLogout={handleLogout}
            onLoginRequest={() => {
              setPendingPostLoginRedirect('office-agent');
              setShowLoginView(true);
            }}
            onNavigate={handleNavigate}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 1.8. Dedicated Autonomous AI Agent & Code Execution Sandbox (/agent)
  if (currentView === 'agent') {
    return (
      <ErrorBoundary onNavigate={handleNavigate}>
        <Suspense fallback={<PageLoaderFallback />}>
          <AgentChat
            user={user}
            userLanguage={userLanguage}
            onLanguageChange={saveLanguage}
            isAuthenticated={isAuthenticated}
            isGuest={isGuest}
            onLogout={handleLogout}
            onNavigate={handleNavigate}
            onUpdateUser={handleUpdateUser}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 2. Explicit Login View (when opened from Landing Page or unauthenticated)
  if ((showLoginView || (!isAuthenticated && !isGuest && !isNative))) {
    console.log('[App] Rendering: Login form');
    return (
      <>
        <CookieConsent />
        <div style={{ position: 'relative' }}>
          {showLoginView && (
            <button
              onClick={() => {
                setShowLoginView(false);
                setCurrentView('chat');
              }}
              style={{
                position: 'fixed',
                top: '20px',
                left: '20px',
                zIndex: 1000,
                background: 'rgba(15, 23, 42, 0.8)',
                color: '#ffffff',
                border: '1px solid rgba(255, 255, 255, 0.2)',
                padding: '8px 16px',
                borderRadius: '8px',
                cursor: 'pointer',
                fontSize: '13px',
                fontWeight: '600',
                backdropFilter: 'blur(10px)'
              }}
            >
              ← Kembali ke Chat
            </button>
          )}
          <Suspense fallback={<PageLoaderFallback />}>
            <Login
              onLoginSuccess={handleLoginSuccess}
              onGuestLogin={(guest) => {
                handleGuestLogin(guest);
                setCurrentView('chat');
              }}
              onSignupSuccess={handleSignupSuccess}
            />
          </Suspense>
          <div style={{ textAlign: 'center', padding: '16px 0 24px' }}>
            <button
              type="button"
              onClick={() => {
                setShowLoginView(false);
                handleNavigate('landing');
              }}
              style={{
                background: 'rgba(255, 255, 255, 0.95)',
                color: '#ea580c',
                border: '1px solid rgba(234, 88, 12, 0.3)',
                padding: '8px 18px',
                borderRadius: '999px',
                cursor: 'pointer',
                fontSize: '13px',
                fontWeight: '700',
                boxShadow: '0 4px 14px rgba(0,0,0,0.06)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              <i className="fa-brands fa-android" /> Buka Beranda & Unduh APK Android (.apk)
            </button>
          </div>
        </div>
      </>
    );
  }

  console.log(`[App] Rendering: ${currentView} (isNative=${isNative}, isAuthenticated=${isAuthenticated}, isGuest=${isGuest})`);
  
  if (currentView === 'viewer') {
    return (
      <ErrorBoundary onNavigate={handleNavigate}>
        <Suspense fallback={<PageLoaderFallback />}>
          <FileViewer mode="page" onNavigate={handleNavigate} userLanguage={userLanguage} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (currentView === 'universe') {
    return (
      <Suspense fallback={<PageLoaderFallback />}>
        {showSyncModal && (
          <CloudSyncModal
            onConfirmSync={handleConfirmCloudSync}
            onSkipSync={handleSkipCloudSync}
            conversationCount={localConvsToSync.length}
          />
        )}
        <DeepernovaUniverse 
          onNavigate={handleNavigate} 
          isAuthenticated={isAuthenticated}
          isGuest={isGuest}
          user={user}
          userLanguage={userLanguage}
          onLanguageChange={saveLanguage}
          onLoginRequest={(targetView = 'office') => {
            setPendingPostLoginRedirect(targetView);
            localStorage.removeItem('authUser');
            localStorage.removeItem('guestSession');
            setIsAuthenticated(false);
            setIsGuest(false);
            setUser(null);
            setShowLoginView(true);
          }}
        />
      </Suspense>
    );
  }
  if (currentView === 'office') {
    if (!isAuthenticated || isGuest) {
      return (
        <>
          <CookieConsent />
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => {
                setShowLoginView(false);
                setCurrentView('landing');
              }}
              style={{
                position: 'fixed',
                top: '20px',
                left: '20px',
                zIndex: 1000,
                background: 'rgba(15, 23, 42, 0.8)',
                color: '#ffffff',
                border: '1px solid rgba(255, 255, 255, 0.2)',
                padding: '8px 16px',
                borderRadius: '8px',
                cursor: 'pointer',
                fontSize: '13px',
                fontWeight: '600',
                backdropFilter: 'blur(10px)'
              }}
            >
              ← Kembali ke Beranda
            </button>
            <Suspense fallback={<PageLoaderFallback />}>
              <Login
                onLoginSuccess={(userData) => {
                  setPendingPostLoginRedirect('office');
                  handleLoginSuccess(userData);
                }}
                onGuestLogin={(guest) => {
                  handleGuestLogin(guest);
                  setCurrentView('chat');
                }}
                onSignupSuccess={(userData) => {
                  setPendingPostLoginRedirect('office');
                  handleSignupSuccess(userData);
                }}
              />
            </Suspense>
          </div>
        </>
      );
    }

    return (
      <Suspense fallback={<PageLoaderFallback />}>
        {showSyncModal && (
          <CloudSyncModal
            onConfirmSync={handleConfirmCloudSync}
            onSkipSync={handleSkipCloudSync}
            conversationCount={localConvsToSync.length}
          />
        )}
        <AIManagerOffice 
          user={user} 
          onNavigate={handleNavigate} 
          isAuthenticated={isAuthenticated} 
          onLoginRequest={() => {
            setPendingPostLoginRedirect('office');
            setShowLoginView(true);
          }}
        />
      </Suspense>
    );
  }
  if (currentView === 'calendar') {
    return (
      <Suspense fallback={<PageLoaderFallback />}>
        <AICalendarHub onNavigate={handleNavigate} />
      </Suspense>
    );
  }
  
  return (
    <Suspense fallback={<PageLoaderFallback />}>
      {showSyncModal && (
        <CloudSyncModal
          onConfirmSync={handleConfirmCloudSync}
          onSkipSync={handleSkipCloudSync}
          conversationCount={localConvsToSync.length}
        />
      )}
      <ChatBot
        user={user}
        userLanguage={userLanguage}
        onLanguageChange={saveLanguage}
        isAuthenticated={isAuthenticated}
        isGuest={isGuest}
        onLogout={handleLogout}
        onLoginRequest={() => {
          setPendingPostLoginRedirect('chat');
          setShowLoginView(true);
        }}
        onNavigate={handleNavigate}
        onUpdateUser={handleUpdateUser}
      />
    </Suspense>
  )
}

export default App
