// ============================================================
// Deepernova AI ChatBot — Memoized Meta AI / ChatGPT Sidebar
// ============================================================
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { API_BASE_URL } from '../../apiConfig';
import { getDeviceId } from '../../services/realtimeSyncService';

export // Tonjolan cair di tepi sidebar yang mengikuti jari, lalu memantul balik
function createLiquidPull(getEdge, panel) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const path = document.createElementNS(NS, 'path');
  svg.setAttribute('class', 'dpn-liquid-pull');
  svg.appendChild(path);
  let width = 0;
  let y = 0;
  let frame = 0;
  const draw = () => {
    const h = 130 + Math.abs(width) * 1.4;
    path.setAttribute('d', `M0 ${y - h} C0 ${y - h * 0.45} ${width} ${y - h * 0.42} ${width} ${y} C${width} ${y + h * 0.42} 0 ${y + h * 0.45} 0 ${y + h}Z`);
    if (panel) {
      panel.style.transformOrigin = 'left center';
      panel.style.scale = `${1 + width / 1800} 1`;
    }
    svg.style.left = `${getEdge() - 1}px`;
  };
  const remove = () => {
    cancelAnimationFrame(frame);
    svg.remove();
    if (panel) panel.style.scale = '';
  };
  return {
    pull(distance, fingerY) {
      cancelAnimationFrame(frame);
      if (!svg.isConnected) document.body.appendChild(svg);
      width = 90 * (1 - Math.exp(-Math.max(0, distance) / 130)); // makin ditarik makin berat
      y = fingerY;
      draw();
    },
    release() {
      if (!svg.isConnected) return;
      cancelAnimationFrame(frame);
      let speed = 0;
      const tick = () => {
        speed = (speed - width * 0.16) * 0.84;
        width += speed;
        draw();
        if (Math.abs(width) > 0.4 || Math.abs(speed) > 0.4) frame = requestAnimationFrame(tick);
        else remove();
      };
      tick();
    },
    remove
  };
}

const ChatSidebar = React.memo(({
  sidebarOpen,
  setSidebarOpen,
  userLanguage = 'id',
  user,
  isAuthenticated,
  isGuest,
  conversations = [],
  currentConversationId,
  searchQuery = '',
  setSearchQuery,
  searchResults = [],
  showSidebarSearchInput,
  setShowSidebarSearchInput,
  showSidebarMoreMenu,
  setShowSidebarMoreMenu,
  showSidebarProfileMenu,
  setShowSidebarProfileMenu,
  onNavigate,
  createNewConversation,
  switchConversation,
  deleteConversation,
  handleSearchResultClick,
  parseConvTimestamp,
  setShowSavedImagesGallery,
  setShowAgenticPanel,
  setAgenticActiveTab,
  setShowApiDashboard,
  setShowPersonalityModal,
  setShowPrivateModal,
  isPrivateChat = false,
  startPrivateChat,
  setShowGlobalMemorySettings,
  setShowSettingsModal,
  setShowFormatDbModal,
  openLogoutConfirm,
  onLoginRequest,
  showAlert
}) => {
  const [billingSub, setBillingSub] = useState(() => {
    try { return JSON.parse(localStorage.getItem('dpn_billing_sub') || 'null'); } catch { return null; }
  });
  const [billingUsage, setBillingUsage] = useState(null);

  useEffect(() => {
    let alive = true;
    const loadQuota = () => {
      fetch(`${API_BASE_URL}/api/billing/plans`, {
        credentials: 'include',
        headers: {
          'x-device-id': getDeviceId(),
          ...(user?.id ? { 'x-office-owner': String(user.id) } : {})
        }
      })
        .then((r) => r.text())
        .then((raw) => {
          const d = raw ? JSON.parse(raw) : {};
          if (alive) {
            if (d?.subscription) {
              setBillingSub(d.subscription);
              try { localStorage.setItem('dpn_billing_sub', JSON.stringify(d.subscription)); } catch { }
            }
            if (d?.usage) setBillingUsage(d.usage);
          }
        })
        .catch(() => { });
    };
    loadQuota();
    const onUpd = (e) => {
      if (e?.detail) setBillingSub(e.detail);
      loadQuota();
    };
    window.addEventListener('dpn-billing-updated', onUpd);
    return () => {
      alive = false;
      window.removeEventListener('dpn-billing-updated', onUpd);
    };
  }, [user?.id, showSidebarProfileMenu]);

  const proTierBadge = billingSub?.badgeLabel
    || (billingSub?.planId === 'pro_max_29k'
      ? 'PRO MAX'
      : (billingSub?.planId === 'pro_10k' || billingSub?.planId === 'starter_10k')
        ? 'PRO'
        : (billingSub?.isActivePaid || Number(billingSub?.creditsBalance || 0) > 0)
          ? 'VIP'
          : '');

  const sortedPublicConversations = useMemo(() => {
    const publicConvs = conversations.filter(c => !c.isPrivate);
    if (!parseConvTimestamp) return publicConvs;
    return [...publicConvs].sort((a, b) => parseConvTimestamp(b) - parseConvTimestamp(a));
  }, [conversations, parseConvTimestamp]);

  // Interactive touch swipe: swipe right from left edge/screen to open, drag left on sidebar to close smoothly
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDraggingSidebar, setIsDraggingSidebar] = useState(false);
  const sidebarTouchRef = useRef({ startX: 0, startY: 0, active: false, lockedAxis: null });
  const panelRef = useRef(null);
  const liquidRef = useRef(null);

  const pullLiquid = (distance, fingerY) => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (!liquidRef.current) {
      liquidRef.current = createLiquidPull(
        () => Math.max(0, panelRef.current?.getBoundingClientRect().right || 0),
        sidebarOpen ? panelRef.current : null
      );
    }
    liquidRef.current.pull(distance, fingerY);
  };
  const releaseLiquid = () => {
    liquidRef.current?.release();
    liquidRef.current = null;
  };

  // Desktop: tarik tepi kanan sidebar dengan mouse
  const handleSidebarMouseDown = (e) => {
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect || e.button !== 0 || rect.right - e.clientX > 18) return;
    e.preventDefault();
    const startX = e.clientX;
    const move = (ev) => pullLiquid(ev.clientX - startX, ev.clientY);
    const up = () => {
      releaseLiquid();
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || sidebarOpen) return;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let axis = null;
    // Geser dari mana saja di layar, kecuali di elemen yang memang bisa digeser ke samping
    const blocked = (el) => {
      if (el?.closest?.('input, textarea, select, [contenteditable="true"], pre, .table-container, [class*="modal"], [class*="overlay"], [class*="drawer"]')) return true;
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true;
      }
      return false;
    };
    // Sidebar ikut jari selama ditarik
    const follow = (dx) => {
      const el = panelRef.current;
      if (!el) return;
      const w = el.offsetWidth || 320;
      const x = Math.min(0, dx - w) + 24 * (1 - Math.exp(-Math.max(0, dx - w) / 80));
      el.style.setProperty('transition', 'none', 'important');
      el.style.setProperty('transform', `translate3d(${x}px, 0, 0)`, 'important');
      el.style.setProperty('opacity', '1', 'important');
    };
    const settle = () => ['transition', 'transform', 'opacity'].forEach((p) => panelRef.current?.style.removeProperty(p));
    const onTouchStart = (e) => {
      if (window.innerWidth >= 769 || e.touches.length !== 1 || blocked(e.target)) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      axis = null;
      tracking = true;
    };
    const onTouchMove = (e) => {
      if (!tracking || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (!axis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        axis = dx > 0 && dx > Math.abs(dy) * 1.2 ? 'x' : 'y';
        if (axis === 'y') { tracking = false; return; }
      }
      follow(Math.max(0, dx));
      pullLiquid(dx, t.clientY);
    };
    const onTouchCancel = () => { tracking = false; releaseLiquid(); settle(); };
    const onTouchEnd = (e) => {
      if (!tracking) return;
      tracking = false;
      releaseLiquid();
      settle();
      const t = e.changedTouches[0];
      if (axis === 'x' && t.clientX - startX > 60) setSidebarOpen(true);
    };
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      releaseLiquid();
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchcancel', onTouchCancel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [sidebarOpen, setSidebarOpen]);

  const handleSidebarTouchStart = (e) => {
    if (typeof window === 'undefined' || window.innerWidth >= 769 || !sidebarOpen || e.touches.length !== 1) return;
    const t = e.touches[0];
    sidebarTouchRef.current = { startX: t.clientX, startY: t.clientY, active: true, lockedAxis: null };
  };

  const handleSidebarTouchMove = (e) => {
    const st = sidebarTouchRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;
    if (!st.lockedAxis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      st.lockedAxis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (st.lockedAxis !== 'x') return;
    if (dx < 0) {
      releaseLiquid();
      setIsDraggingSidebar(true);
      setDragOffsetX(Math.max(dx, -320));
    } else {
      setIsDraggingSidebar(false);
      setDragOffsetX(0);
      pullLiquid(dx, t.clientY);
    }
  };

  const handleSidebarTouchEnd = () => {
    const st = sidebarTouchRef.current;
    if (!st.active) return;
    st.active = false;
    releaseLiquid();
    if (isDraggingSidebar && dragOffsetX < -65) {
      setSidebarOpen(false);
    }
    setIsDraggingSidebar(false);
    setDragOffsetX(0);
  };

  return (
    <>
      <div
        ref={panelRef}
        onMouseDown={handleSidebarMouseDown}
        className={`sidebar meta-ai-sidebar ${sidebarOpen ? 'open' : 'closed'}`}
        onTouchStart={handleSidebarTouchStart}
        onTouchMove={handleSidebarTouchMove}
        onTouchEnd={handleSidebarTouchEnd}
        onTouchCancel={handleSidebarTouchEnd}
        style={isDraggingSidebar ? {
          transform: `translateX(${dragOffsetX}px)`,
          transition: 'none'
        } : undefined}
      >
        {/* Top Header: Rotating Gradient Logo Orb & Collapse Sidebar Button */}
        <div className="meta-sidebar-top-bar">
          <div
            className="lp-brand meta-sidebar-brand"
            onClick={() => onNavigate?.('landing')}
            title={userLanguage === 'zh' ? '返回首页' : userLanguage === 'id' ? 'Kembali ke Beranda' : 'Return to Home'}
          >
            <img src="/logo.png" alt="Deepernova AI" className="lp-brand-icon meta-sidebar-brand-icon" />
            <div className="lp-brand-text meta-sidebar-brand-text">
              <span className="lp-brand-name meta-sidebar-brand-name">Deepernova AI</span>
              <span className="lp-brand-sub meta-sidebar-brand-sub">indonesian technology research</span>
            </div>
          </div>

          <button
            type="button"
            className="meta-sidebar-collapse-btn"
            onClick={() => setSidebarOpen(false)}
            title={userLanguage === 'zh' ? '收起侧边栏' : userLanguage === 'id' ? 'Tutup sidebar' : 'Collapse sidebar'}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
              <line x1="9" y1="3" x2="9" y2="21"></line>
            </svg>
          </button>
        </div>

        {/* Primary Meta AI Nav Items */}
        <div className="meta-sidebar-nav-list">
          {/* 1. New chat (Ctrl+Shift+O) */}
          <button
            type="button"
            className="meta-sidebar-nav-btn"
            onClick={createNewConversation}
            title={userLanguage === 'zh' ? '开始新对话 (Ctrl+Shift+O)' : userLanguage === 'id' ? 'Mulai percakapan baru (Ctrl+Shift+O)' : 'Start new conversation (Ctrl+Shift+O)'}
          >
            <div className="meta-nav-left-content">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
              </svg>
              <span>{userLanguage === 'zh' ? '新建对话' : userLanguage === 'id' ? 'New chat' : 'New chat'}</span>
            </div>
            <span className="meta-nav-shortcut">Ctrl+Shift+O</span>
          </button>

          {/* 2. Private chat (No-Save Ephemeral Mode) */}
          <button
            type="button"
            className={`meta-sidebar-nav-btn ${isPrivateChat ? 'active private-active' : ''}`}
            onClick={() => {
              startPrivateChat?.();
              if (typeof window !== 'undefined' && window.innerWidth <= 960) {
                setSidebarOpen(false);
              }
            }}
            title={
              userLanguage === 'zh'
                ? '隐私对话（不保存到历史或记忆）'
                : userLanguage === 'id'
                  ? 'Private Chat (Obrolan aman tanpa disimpan ke riwayat)'
                  : 'Private Chat (Zero history saved)'
            }
          >
            <div className="meta-nav-left-content">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
              </svg>
              <span>{userLanguage === 'zh' ? '隐私对话' : userLanguage === 'id' ? 'Private chat' : 'Private chat'}</span>
            </div>
            {isPrivateChat && <span className="meta-nav-shortcut">{userLanguage === 'zh' ? '开启' : userLanguage === 'id' ? 'Aktif' : 'On'}</span>}
          </button>

          {/* 2. Search (Ctrl+K) */}
          <button
            type="button"
            className={`meta-sidebar-nav-btn ${showSidebarSearchInput ? 'active' : ''}`}
            onClick={() => {
              setShowSidebarSearchInput(prev => !prev);
              setTimeout(() => {
                const el = document.querySelector('.meta-sidebar-search-box input');
                if (el) el.focus();
              }, 60);
            }}
            title={userLanguage === 'zh' ? '搜索历史 (Ctrl+K)' : userLanguage === 'id' ? 'Cari riwayat (Ctrl+K)' : 'Search history (Ctrl+K)'}
          >
            <div className="meta-nav-left-content">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
              <span>{userLanguage === 'zh' ? '搜索' : userLanguage === 'id' ? 'Search' : 'Search'}</span>
            </div>
            <span className="meta-nav-shortcut">Ctrl+K</span>
          </button>

          {/* Inline search bar popup */}
          {showSidebarSearchInput && (
            <div className="meta-sidebar-search-box">
              <input
                type="text"
                placeholder={userLanguage === 'zh' ? "搜索对话..." : userLanguage === 'id' ? "Cari obrolan..." : "Search chats..."}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                autoFocus
              />
              {searchQuery && (
                <button type="button" onClick={() => setSearchQuery('')}>✕</button>
              )}
            </div>
          )}

          {/* 3. Universe */}
          <button
            type="button"
            className="meta-sidebar-nav-btn"
            onClick={() => onNavigate?.('universe')}
            title={userLanguage === 'zh' ? 'Deepernova Universe (应用与创作生态)' : userLanguage === 'id' ? 'Deepernova Universe (Ekosistem Aplikasi & Produktivitas)' : 'Deepernova Universe (Apps & Ecosystem)'}
          >
            <div className="meta-nav-left-content">
              <img
                src="https://img.icons8.com/fluency/96/universe.png"
                alt="Universe"
                style={{ width: 18, height: 18, objectFit: 'contain' }}
              />
              <span>{userLanguage === 'zh' ? 'Universe 生态' : userLanguage === 'id' ? 'Universe' : 'Universe'}</span>
            </div>
          </button>

          {/* 4. Media */}
          <button
            type="button"
            className="meta-sidebar-nav-btn"
            onClick={() => setShowSavedImagesGallery(true)}
            title={userLanguage === 'zh' ? '媒体相册与 AI 照片' : userLanguage === 'id' ? 'Galeri Media & Foto AI' : 'Media Gallery & AI Photos'}
          >
            <div className="meta-nav-left-content">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                <circle cx="8.5" cy="8.5" r="1.5"></circle>
                <polyline points="21 15 16 10 5 21"></polyline>
              </svg>
              <span>{userLanguage === 'zh' ? '媒体相册' : userLanguage === 'id' ? 'Media' : 'Media'}</span>
            </div>
          </button>

          {/* 4. Artifacts */}
          <button
            type="button"
            className="meta-sidebar-nav-btn"
            onClick={() => {
              setShowAgenticPanel(true);
              setAgenticActiveTab('langkah');
            }}
            title={userLanguage === 'zh' ? '构件与 AI 代码' : userLanguage === 'id' ? 'Artefak & Kode AI' : 'Artifacts & AI Code'}
          >
            <div className="meta-nav-left-content">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="7" height="7"></rect>
                <rect x="14" y="3" width="7" height="7"></rect>
                <rect x="14" y="14" width="7" height="7"></rect>
                <rect x="3" y="14" width="7" height="7"></rect>
              </svg>
              <span>{userLanguage === 'zh' ? '构件产物' : userLanguage === 'id' ? 'Artifacts' : 'Artifacts'}</span>
            </div>
          </button>

          {/* 5. Scheduled */}
          <button
            type="button"
            className="meta-sidebar-nav-btn"
            onClick={() => {
              showAlert?.(
                userLanguage === 'id'
                  ? '📅 Fitur Jadwal & Alarm AI aktif: Anda dapat meminta AI untuk menyetel alarm atau jadwal di dalam obrolan.'
                  : '📅 Scheduled tasks active: ask DeeperNova AI to set reminders in chat.',
                'info',
                3500
              );
            }}
            title={userLanguage === 'zh' ? '日程与提醒' : userLanguage === 'id' ? 'Jadwal & Pengingat AI' : 'Scheduled & Reminders'}
          >
            <div className="meta-nav-left-content">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                <line x1="16" y1="2" x2="16" y2="6"></line>
                <line x1="8" y1="2" x2="8" y2="6"></line>
                <line x1="3" y1="10" x2="21" y2="10"></line>
              </svg>
              <span>{userLanguage === 'zh' ? '日程计划' : userLanguage === 'id' ? 'Scheduled' : 'Scheduled'}</span>
            </div>
          </button>

          {/* 6. More */}
          <div className="meta-more-wrapper">
            <button
              type="button"
              className={`meta-sidebar-nav-btn ${showSidebarMoreMenu ? 'active' : ''}`}
              onClick={() => setShowSidebarMoreMenu(!showSidebarMoreMenu)}
              title={userLanguage === 'zh' ? '更多菜单' : userLanguage === 'id' ? 'Menu Lainnya' : 'More Menu'}
            >
              <div className="meta-nav-left-content">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="1.5"></circle>
                  <circle cx="19" cy="12" r="1.5"></circle>
                  <circle cx="5" cy="12" r="1.5"></circle>
                </svg>
                <span>{userLanguage === 'zh' ? '更多' : userLanguage === 'id' ? 'More' : 'More'}</span>
              </div>
            </button>

            {showSidebarMoreMenu && (
              <div className="meta-more-dropdown-card" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="meta-more-dropdown-item"
                  onClick={() => {
                    setShowApiDashboard(true);
                    setShowSidebarMoreMenu(false);
                  }}
                >
                  <i className="fa-solid fa-cloud-bolt"></i>
                  <span>{userLanguage === 'zh' ? '开发者 API 平台' : 'AI & API Platforms'}</span>
                </button>
                <button
                  type="button"
                  className="meta-more-dropdown-item"
                  onClick={() => {
                    setShowPersonalityModal(true);
                    setShowSidebarMoreMenu(false);
                  }}
                >
                  <i className="fa-solid fa-masks-theater"></i>
                  <span>{userLanguage === 'zh' ? 'AI 性格设定' : userLanguage === 'id' ? 'Kepribadian AI' : 'AI Personality'}</span>
                </button>
                <button
                  type="button"
                  className="meta-more-dropdown-item"
                  onClick={() => {
                    setShowPrivateModal(true);
                    setShowSidebarMoreMenu(false);
                  }}
                >
                  <i className="fa-solid fa-user-shield"></i>
                  <span>{userLanguage === 'zh' ? '隐私对话' : userLanguage === 'id' ? 'Obrolan Privat' : 'Private Chat'}</span>
                </button>
                <button
                  type="button"
                  className="meta-more-dropdown-item"
                  onClick={() => {
                    setShowGlobalMemorySettings(true);
                    setShowSidebarMoreMenu(false);
                  }}
                >
                  <i className="fa-solid fa-dna"></i>
                  <span>{userLanguage === 'zh' ? '微调与记忆库' : userLanguage === 'id' ? 'Fine-Tune & Memori' : 'Fine-Tune & Memory'}</span>
                </button>
                <div className="meta-more-dropdown-divider"></div>
                <button
                  type="button"
                  className="meta-more-dropdown-item"
                  onClick={() => {
                    setShowSettingsModal(true);
                    setShowSidebarMoreMenu(false);
                  }}
                >
                  <i className="fa-solid fa-gear"></i>
                  <span>{userLanguage === 'zh' ? '系统设置' : userLanguage === 'id' ? 'Pengaturan' : 'Settings'}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Section: History Header */}
        <div className="meta-sidebar-section-header">
          <span>{userLanguage === 'zh' ? '历史会话' : userLanguage === 'id' ? 'History' : 'History'}</span>
        </div>

        {/* History Scroll Area */}
        <div className="meta-sidebar-history-container">
          {searchQuery.trim() ? (
            <div className="search-results-list">
              <div className="search-results-header">
                {userLanguage === 'zh' ? `搜索结果 (${searchResults.length})` : userLanguage === 'id' ? `Hasil pencarian (${searchResults.length})` : `Search results (${searchResults.length})`}
              </div>
              {searchResults.length === 0 ? (
                <div className="search-results-empty">
                  {userLanguage === 'zh' ? '未找到相关消息' : userLanguage === 'id' ? 'Tidak ditemukan pesan' : 'No messages found'}
                </div>
              ) : (
                searchResults.map((result, idx) => {
                  const matchIndex = result.text.toLowerCase().indexOf(searchQuery.toLowerCase());
                  const start = Math.max(0, matchIndex - 30);
                  const end = Math.min(result.text.length, matchIndex + searchQuery.length + 40);
                  const snippet = (start > 0 ? '...' : '') + result.text.substring(start, end) + (end < result.text.length ? '...' : '');

                  return (
                    <div
                      key={`${result.messageId}-${idx}`}
                      className="search-result-item"
                      onClick={() => handleSearchResultClick(result.conversationId, result.messageId)}
                    >
                      <div className="result-conv-title">{result.conversationTitle}</div>
                      <div className="result-sender">{result.sender === 'user' ? (userLanguage === 'zh' ? '👤 您' : userLanguage === 'id' ? '👤 Anda' : '👤 You') : '🤖 AI'}</div>
                      <div className="result-snippet">
                        {snippet.split(new RegExp(`(${searchQuery.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')})`, 'gi')).map((part, i) =>
                          part.toLowerCase() === searchQuery.toLowerCase() ? (
                            <mark key={i} className="search-highlight">{part}</mark>
                          ) : part
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : sortedPublicConversations.length === 0 ? (
            <div className="meta-empty-history-wrapper">
              <div className="meta-empty-chat-icon-bubble">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                </svg>
              </div>
              <div className="meta-empty-chat-main-text">
                {userLanguage === 'zh' ? '暂无对话记录' : userLanguage === 'id' ? 'Belum ada obrolan' : 'No conversations yet'}
              </div>
              <div className="meta-empty-chat-sub-text">
                {userLanguage === 'zh' ? '开始与 DeeperNova AI 对话' : userLanguage === 'id' ? 'Mulai obrolan dengan DeeperNova AI' : 'Start a conversation with DeeperNova AI'}
              </div>
              <button
                type="button"
                className="meta-empty-chat-btn"
                onClick={createNewConversation}
              >
                {userLanguage === 'zh' ? '新建对话' : userLanguage === 'id' ? 'Obrolan baru' : 'New chat'}
              </button>
            </div>
          ) : (
            <div className="meta-chat-items-list">
              {sortedPublicConversations.map((conv) => (
                <div
                  key={conv.id}
                  className={`meta-chat-item ${currentConversationId === conv.id ? 'active' : ''}`}
                  onClick={() => switchConversation(conv.id)}
                  title={conv.title}
                >
                  <i className="fa-regular fa-message meta-chat-item-icon"></i>
                  <span className="meta-chat-item-text">{conv.title}</span>
                  {conv.isLoading && (
                    <span
                      className="meta-chat-running-badge"
                      role="status"
                      aria-label={userLanguage === 'zh' ? '正在生成回复' : userLanguage === 'id' ? 'Sedang memproses jawaban' : 'Generating response'}
                      title={userLanguage === 'zh' ? '正在生成回复...' : userLanguage === 'id' ? 'Sedang memproses jawaban...' : 'Generating response...'}
                    >
                      <span className="meta-chat-running-spinner" aria-hidden="true" />
                    </span>
                  )}
                  <button
                    type="button"
                    className="meta-chat-delete-icon"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteConversation(conv.id);
                    }}
                    title={userLanguage === 'zh' ? '删除会话' : userLanguage === 'id' ? 'Hapus percakapan' : 'Delete conversation'}
                  >
                    <i className="fa-regular fa-trash-can"></i>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottom Profile Footer */}
        <div className="meta-sidebar-footer">
          <div
            className="meta-sidebar-user-section"
            onClick={() => setShowSidebarProfileMenu(!showSidebarProfileMenu)}
          >
            <div
              className="meta-sidebar-avatar-circle"
              style={proTierBadge ? {
                padding: '2px',
                background: 'linear-gradient(135deg, #fde047, #f59e0b, #d97706, #fef08a)',
                boxShadow: '0 0 14px rgba(245, 158, 11, 0.55)'
              } : undefined}
            >
              {user?.picture ? (
                <img src={user.picture} alt={user.name || 'User'} className="meta-sidebar-avatar-img" style={{ borderRadius: '50%' }} />
              ) : (
                <div className="meta-sidebar-avatar-initial" style={{ borderRadius: '50%' }}>
                  {(isGuest || !isAuthenticated || user?.guest)
                    ? 'T'
                    : (user?.name ? user.name.charAt(0).toUpperCase() : 'D')}
                </div>
              )}
            </div>
            <span
              className="meta-sidebar-handle-text"
              title={(isGuest || !isAuthenticated || user?.guest) ? 'Tamu (Guest)' : (user?.name || 'DeeperNova User')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <span>
                {(isGuest || !isAuthenticated || user?.guest)
                  ? (userLanguage === 'zh' ? '访客 (未登录)' : userLanguage === 'id' ? 'Akun Tamu' : 'Guest Account')
                  : (user?.name || 'DeeperNova User')}
              </span>
              {proTierBadge && (
                <span style={{
                  padding: '2px 7px',
                  borderRadius: 999,
                  fontSize: 9.5,
                  fontWeight: 900,
                  letterSpacing: '0.07em',
                  background: 'linear-gradient(135deg, #fef08a 0%, #f59e0b 60%, #d97706 100%)',
                  color: '#451a03',
                  boxShadow: '0 2px 8px rgba(245, 158, 11, 0.4)',
                  flexShrink: 0
                }}>
                  {proTierBadge}
                </span>
              )}
            </span>
          </div>

          {(isGuest || !isAuthenticated || user?.guest) && onLoginRequest ? (
            <button
              type="button"
              className="meta-sidebar-login-btn"
              onClick={() => {
                setShowSidebarProfileMenu(false);
                onLoginRequest();
              }}
              title={userLanguage === 'zh' ? '登录账号' : userLanguage === 'id' ? 'Masuk / Login Akun' : 'Log in'}
            >
              <i className="fa-solid fa-right-to-bracket"></i>
              <span>{userLanguage === 'zh' ? '登录' : 'Login'}</span>
            </button>
          ) : (
            <button
              type="button"
              className="meta-sidebar-bell-btn"
              onClick={() => {
                showAlert?.(
                  userLanguage === 'id'
                    ? '🔔 Semua fitur DeeperNova AI berjalan normal tanpa kendala.'
                    : '🔔 All DeeperNova AI systems operational.',
                  'info',
                  3000
                );
              }}
              title="Notifikasi"
            >
              <i className="fa-regular fa-bell"></i>
            </button>
          )}

          {showSidebarProfileMenu && (
            <div className="meta-profile-popover" onClick={(e) => e.stopPropagation()}>
              <div className="meta-popover-header">
                <strong>
                  {(isGuest || !isAuthenticated || user?.guest)
                    ? (userLanguage === 'zh' ? '访客模式 (Guest)' : userLanguage === 'id' ? 'Mode Tamu (Belum Login)' : 'Guest Mode')
                    : (user?.name || 'DeeperNova User')}
                </strong>
                <span>
                  {(isGuest || !isAuthenticated || user?.guest)
                    ? (userLanguage === 'zh' ? '登录以同步历史会话与云端文件' : userLanguage === 'id' ? 'Login untuk sinkronisasi riwayat & cloud' : 'Sign in to sync chats & cloud files')
                    : (user?.email || 'user@deepernova.com')}
                </span>
              </div>
              <div className="meta-popover-divider"></div>
              <div style={{
                margin: '6px 10px 8px',
                padding: '10px 12px',
                borderRadius: 12,
                background: proTierBadge ? 'linear-gradient(135deg, rgba(254,249,195,0.22), rgba(245,158,11,0.10))' : 'rgba(148,163,184,0.10)',
                border: proTierBadge ? '1px solid rgba(245,158,11,0.42)' : '1px solid rgba(148,163,184,0.18)',
                fontSize: 11.5
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontWeight: 800 }}>
                    {proTierBadge ? `👑 ${billingUsage?.planName || billingSub?.planName || proTierBadge}` : 'Paket Free'}
                  </span>
                  {billingUsage?.daysRemaining > 0 && (
                    <span style={{ fontSize: 10.5, opacity: 0.8 }}>{billingUsage.daysRemaining} hari lagi</span>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ opacity: 0.78 }}>Saldo Kredit VM</span>
                  <strong>{billingUsage?.vmCreditsBalance ?? billingSub?.creditsBalance ?? 0} kredit</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                  <span style={{ opacity: 0.78 }}>Model Pro Hari Ini</span>
                  <strong>{billingUsage?.proMessagesUsed ?? 0} / {billingUsage?.proMessagesLimit ?? 15}</strong>
                </div>
                <div style={{ width: '100%', height: 5, borderRadius: 999, background: 'rgba(148,163,184,0.22)', overflow: 'hidden', marginBottom: 6 }}>
                  <div style={{
                    width: `${Math.min(100, Math.round(((billingUsage?.proMessagesUsed ?? 0) / Math.max(1, billingUsage?.proMessagesLimit ?? 15)) * 100))}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: ((billingUsage?.proMessagesUsed ?? 0) >= (billingUsage?.proMessagesLimit ?? 15))
                      ? '#ef4444'
                      : 'linear-gradient(90deg, #0ea5e9, #f59e0b)'
                  }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ opacity: 0.78 }}>Altern Flash 1.4</span>
                  <strong style={{ color: '#10b981' }}>∞ Unlimited</strong>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowSidebarProfileMenu(false);
                    if (!isAuthenticated || isGuest) {
                      window.dispatchEvent(new Event('dpn-open-login'));
                    } else {
                      window.dispatchEvent(new Event('dpn-open-billing'));
                    }
                  }}
                  style={{
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 9,
                    border: 'none',
                    background: 'linear-gradient(135deg, #0f172a, #1e293b)',
                    color: '#ffffff',
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {(!isAuthenticated || isGuest)
                    ? '🔑 Login / Buat Akun'
                    : (proTierBadge ? '💎 Kelola Paket / Top-Up Kredit' : '👑 Upgrade Plan (Rp 10rb/bln)')}
                </button>
                {proTierBadge && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowSidebarProfileMenu(false);
                      window.dispatchEvent(new Event('dpn-open-vip-card'));
                    }}
                    style={{
                      width: '100%',
                      marginTop: 6,
                      padding: '7px 10px',
                      borderRadius: 9,
                      border: '1px solid rgba(245, 158, 11, 0.5)',
                      background: 'linear-gradient(135deg, #18181b, #09090b)',
                      color: '#fde047',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    💳 Kartu VIP Hitam &amp; Cetak
                  </button>
                )}
              </div>
              <div className="meta-popover-divider"></div>
              {(isGuest || !isAuthenticated || user?.guest) && onLoginRequest && (
                <button
                  type="button"
                  className="meta-popover-item"
                  style={{ color: '#ea580c', fontWeight: 700 }}
                  onClick={() => {
                    setShowSidebarProfileMenu(false);
                    onLoginRequest();
                  }}
                >
                  <i className="fa-solid fa-right-to-bracket"></i>
                  <span>{userLanguage === 'zh' ? '立即登录 / 注册' : userLanguage === 'id' ? 'Login / Daftar Akun' : 'Log in / Sign up'}</span>
                </button>
              )}
              <button
                type="button"
                className="meta-popover-item"
                onClick={() => {
                  setShowSettingsModal(true);
                  setShowSidebarProfileMenu(false);
                }}
              >
                <i className="fa-solid fa-gear"></i>
                <span>{userLanguage === 'zh' ? '账户设置' : userLanguage === 'id' ? 'Pengaturan Akun' : 'Account Settings'}</span>
              </button>
              <button
                type="button"
                className="meta-popover-item"
                onClick={() => {
                  onNavigate?.('landing');
                  setShowSidebarProfileMenu(false);
                }}
              >
                <i className="fa-solid fa-house"></i>
                <span>{userLanguage === 'zh' ? '返回首页' : userLanguage === 'id' ? 'Kembali ke Beranda' : 'Back to Home'}</span>
              </button>
              {isAuthenticated && !isGuest && (
                <>
                  <button
                    type="button"
                    className="meta-popover-item danger"
                    onClick={() => {
                      setShowSidebarProfileMenu(false);
                      setShowFormatDbModal(true);
                    }}
                  >
                    <i className="fa-solid fa-triangle-exclamation"></i>
                    <span>{userLanguage === 'zh' ? '格式化账户数据库' : userLanguage === 'id' ? 'Format Database Akun' : 'Format Account Database'}</span>
                  </button>
                  <div className="meta-popover-divider"></div>
                  <button
                    type="button"
                    className="meta-popover-item delete"
                    onClick={() => {
                      setShowSidebarProfileMenu(false);
                      openLogoutConfirm();
                    }}
                  >
                    <i className="fa-solid fa-arrow-right-from-bracket"></i>
                    <span>{userLanguage === 'zh' ? '退出登录' : 'Logout'}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
        />
      )}
    </>
  );
});

export default ChatSidebar;

