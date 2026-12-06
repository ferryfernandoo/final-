import React, { useState, useEffect } from 'react';
import { API_BASE_URL, SEARCH_ENGINE_URL } from '../apiConfig';
import {
  SUPPORTED_LANGUAGES,
  LANGUAGE_OPTIONS,
  detectLanguageSync,
  detectLanguageAsync,
  saveLanguage
} from '../utils/languageDetector';
import { landingTranslations } from '../locales/landingTranslations';
import './LandingPage.css';

const openSearch = (q) => {
  const rawBase = (SEARCH_ENGINE_URL && !SEARCH_ENGINE_URL.includes('trycloudflare.com'))
    ? SEARCH_ENGINE_URL
    : '/search';
  const base = rawBase.replace(/\/+$/, '');
  const searchBase = base.endsWith('/search') ? base : `${base}/search`;
  const url = q ? `${searchBase}?q=${encodeURIComponent(q)}` : searchBase;
  window.open(url, '_blank', 'noopener,noreferrer');
};

const LandingPage = ({
  onStartChat,
  onOpenOffice,
  onOpenUniverse,
  onOpenLogin,
  onNavigate,
  isAuthenticated,
  isGuest,
  user,
  onLanguageChange
}) => {
  const [activeFaq, setActiveFaq] = useState(null);
  const [scrolled, setScrolled] = useState(false);
  const [currentLang, setCurrentLang] = useState(() => detectLanguageSync());
  const [langDropdownOpen, setLangDropdownOpen] = useState(false);
  const [liveStats, setLiveStats] = useState(() => (
    typeof window !== 'undefined' && window.__dpnLatestPublicStats
      ? window.__dpnLatestPublicStats
      : null
  ));

  useEffect(() => {
    let active = true;
    const base = (API_BASE_URL || '').replace(/\/+$/, '');

    const onVisitStats = (e) => {
      if (active && e?.detail) {
        setLiveStats((prev) => ({ ...(prev || {}), ...e.detail }));
      }
    };
    window.addEventListener('dpn_public_stats_updated', onVisitStats);

    const fetchLatestStats = () => {
      fetch(`${base}/api/public-stats`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && data?.success && data?.stats) {
            window.__dpnLatestPublicStats = data.stats;
            setLiveStats((prev) => ({ ...(prev || {}), ...data.stats }));
          }
        })
        .catch(() => {});
    };

    fetchLatestStats();
    const pollTimer = setInterval(fetchLatestStats, 25000);
    return () => {
      active = false;
      clearInterval(pollTimer);
      window.removeEventListener('dpn_public_stats_updated', onVisitStats);
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    detectLanguageAsync().then((detected) => {
      if (isMounted && detected && SUPPORTED_LANGUAGES.includes(detected)) {
        setCurrentLang(detected);
      }
    });

    const handleLanguageChanged = (e) => {
      const nextLang = e?.detail?.language;
      if (nextLang && SUPPORTED_LANGUAGES.includes(nextLang)) {
        setCurrentLang(nextLang);
      }
    };

    const handleStorage = (e) => {
      if (e.key === 'deepernova_language' && e.newValue && SUPPORTED_LANGUAGES.includes(e.newValue)) {
        setCurrentLang(e.newValue);
      }
    };

    const handleOutsideClick = (e) => {
      if (!e.target.closest('.lp-lang-picker')) {
        setLangDropdownOpen(false);
      }
    };

    window.addEventListener('deepernova_language_changed', handleLanguageChanged);
    window.addEventListener('storage', handleStorage);
    document.addEventListener('click', handleOutsideClick);

    return () => {
      isMounted = false;
      window.removeEventListener('deepernova_language_changed', handleLanguageChanged);
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('click', handleOutsideClick);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.add('view-landing');
    document.body.classList.add('view-landing');
    document.body.setAttribute('data-view', 'landing');

    const prevHtmlOverflowY = document.documentElement.style.overflowY;
    const prevBodyOverflowY = document.body.style.overflowY;

    document.documentElement.style.overflowY = 'auto';
    document.body.style.overflowY = 'visible';

    const onScroll = () => setScrolled(window.scrollY > 6);
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      document.documentElement.style.overflowY = prevHtmlOverflowY;
      document.body.style.overflowY = prevBodyOverflowY;
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const handleSelectLanguage = (code) => {
    saveLanguage(code);
    setCurrentLang(code);
    onLanguageChange?.(code);
    setLangDropdownOpen(false);
  };

  const scrollTo = (id) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const t = landingTranslations[currentLang] || landingTranslations.id;
  const currentOption = LANGUAGE_OPTIONS.find((opt) => opt.code === currentLang) || LANGUAGE_OPTIONS[0];

  const hasStoredAuth = () => {
    try {
      const raw = localStorage.getItem('authUser') || sessionStorage.getItem('authUser');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed && !parsed.guest && (parsed.id || parsed.email || parsed.name || parsed.username));
    } catch {
      return false;
    }
  };

  const loggedIn = Boolean((isAuthenticated && !isGuest) || (user && !isGuest && !user.guest) || hasStoredAuth());

  return (
    <div className="lp">
      {/* ===== MINIMAL STICKY NAVBAR ===== */}
      <header className={`lp-nav ${scrolled ? 'is-scrolled' : ''}`}>
        <div className="lp-nav-inner">
          <button
            type="button"
            className="lp-brand"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          >
            <img src="/logo.png" alt="Deepernova AI" className="lp-brand-icon" />
            <span className="lp-brand-name">Deepernova</span>
          </button>

          <nav className="lp-nav-links" aria-label="Navigasi utama">
            <button type="button" onClick={() => scrollTo('produk')}>{t.nav.products}</button>
            <button type="button" onClick={() => scrollTo('statistik')}>{currentLang === 'en' ? 'Stats' : currentLang === 'zh' ? '数据' : 'Statistik'}</button>
            <button type="button" onClick={() => scrollTo('unduh-apk')}>{t.nav.download}</button>
            <button type="button" onClick={() => onNavigate?.('api')}>{t.nav.api}</button>
            <button type="button" onClick={() => scrollTo('faq')}>{t.nav.faq}</button>
            <button type="button" onClick={() => onNavigate?.('help')}>{t.nav.help}</button>
          </nav>

          <div className="lp-nav-actions">
            <div className="lp-lang-picker">
              <button
                type="button"
                className="lp-lang-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setLangDropdownOpen((prev) => !prev);
                }}
                aria-label={t.nav.language}
                aria-expanded={langDropdownOpen}
              >
                <span className="lp-lang-flag">{currentOption.flag}</span>
                <span className="lp-lang-label">{currentOption.shortLabel}</span>
                <i className={`fa-solid fa-chevron-down lp-lang-arrow ${langDropdownOpen ? 'open' : ''}`} />
              </button>

              {langDropdownOpen && (
                <div className="lp-lang-menu" role="menu">
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      className={`lp-lang-item ${opt.code === currentLang ? 'active' : ''}`}
                      onClick={() => handleSelectLanguage(opt.code)}
                      role="menuitem"
                    >
                      <span className="lp-lang-item-flag">{opt.flag}</span>
                      <span className="lp-lang-item-name">{opt.label}</span>
                      {opt.code === currentLang && (
                        <i className="fa-solid fa-check lp-lang-check" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!loggedIn && (
              <button type="button" onClick={onOpenLogin} className="lp-btn lp-btn-ghost">
                {t.nav.login}
              </button>
            )}
            <button type="button" onClick={onStartChat} className="lp-btn lp-btn-dark">
              {t.nav.startChat}
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* ===== CLEAN PROFESSIONAL HERO ===== */}
        <section className="lp-hero">
          <div className="lp-container lp-hero-inner">
            <h1 className="lp-hero-title">
              {t.hero.titleLead}{' '}
              <span className="lp-text-accent">{t.hero.titleAccent}</span>{' '}
              {t.hero.titleTrail}
            </h1>

            <p className="lp-hero-sub">{t.hero.sub}</p>

            <div className="lp-hero-actions">
              <button type="button" onClick={onStartChat} className="lp-btn lp-btn-dark lp-btn-lg">
                <span>{t.hero.primaryCta}</span>
                <i className="fa-solid fa-arrow-right" />
              </button>
              <button type="button" onClick={() => onNavigate?.('agent')} className="lp-btn lp-btn-outline lp-btn-lg">
                <i className="fa-solid fa-terminal" />
                <span>{t.hero.secondaryCta}</span>
              </button>
              <button type="button" onClick={() => onNavigate?.('office-agent')} className="lp-btn lp-btn-outline lp-btn-lg">
                <i className="fa-solid fa-briefcase" />
                <span>{currentLang === 'en' ? 'Office Agent' : currentLang === 'zh' ? 'Office Agent 办公智能体' : 'Office Agent'}</span>
              </button>
            </div>

            <div className="lp-metrics-strip">
              {t.hero.metrics.map((m, idx) => (
                <div key={idx} className="lp-metric-item">
                  <span className="lp-metric-label">{m.label}</span>
                  <strong className="lp-metric-value">{m.value}</strong>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===== CORE PRODUCTS (4 CONCISE CARDS) ===== */}
        <section id="produk" className="lp-section">
          <div className="lp-container">
            <div className="lp-section-head">
              <h2>{t.products.heading}</h2>
              <p>{t.products.sub}</p>
            </div>

            <div className="lp-product-grid">
              {/* 1. AI Chat & Browser Agent */}
              <article className="lp-card" onClick={onStartChat}>
                <div className="lp-card-top">
                  <div className="lp-icon-box">
                    <i className="fa-solid fa-comments" />
                  </div>
                </div>
                <h3>{t.products.chat.title}</h3>
                <p>{t.products.chat.desc}</p>
                <span className="lp-card-link">
                  {t.products.chat.link} <i className="fa-solid fa-arrow-right" />
                </span>
              </article>

              {/* 2. Autonomous Coding Agent */}
              <article className="lp-card" onClick={() => onNavigate?.('agent')}>
                <div className="lp-card-top">
                  <div className="lp-icon-box">
                    <i className="fa-solid fa-code" />
                  </div>
                </div>
                <h3>{t.products.agent.title}</h3>
                <p>{t.products.agent.desc}</p>
                <span className="lp-card-link">
                  {t.products.agent.link} <i className="fa-solid fa-arrow-right" />
                </span>
              </article>

              {/* 3. Document Studio */}
              <article className="lp-card" onClick={onOpenOffice}>
                <div className="lp-card-top">
                  <div className="lp-icon-box">
                    <i className="fa-solid fa-file-lines" />
                  </div>
                </div>
                <h3>{t.products.docs.title}</h3>
                <p>{t.products.docs.desc}</p>
                <span className="lp-card-link">
                  {t.products.docs.link} <i className="fa-solid fa-arrow-right" />
                </span>
              </article>

              {/* 4. Search & Developer API */}
              <article className="lp-card" onClick={() => onNavigate?.('api')}>
                <div className="lp-card-top">
                  <div className="lp-icon-box">
                    <i className="fa-solid fa-magnifying-glass" />
                  </div>
                </div>
                <h3>{t.products.api.title}</h3>
                <p>{t.products.api.desc}</p>
                <form
                  className="lp-mini-search"
                  onClick={(e) => e.stopPropagation()}
                  onSubmit={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const q = e.currentTarget.elements.namedItem('q')?.value?.trim();
                    openSearch(q);
                  }}
                >
                  <input
                    type="text"
                    name="q"
                    placeholder={t.products.api.placeholder}
                    autoComplete="off"
                    aria-label="Search"
                  />
                  <button type="submit" aria-label="Search">
                    <i className="fa-solid fa-arrow-right" />
                  </button>
                </form>
                <span className="lp-card-link">
                  {t.products.api.link} <i className="fa-solid fa-arrow-right" />
                </span>
              </article>
            </div>
          </div>
        </section>

        {/* ===== HONEST LIVE PLATFORM STATS (UNFILTERED WEB VISITORS & UNIQUE VISITOR IPS) ===== */}
        <section id="statistik" className="lp-section lp-section-subtle">
          <div className="lp-container">
            <div className="lp-section-head">
              <h2>
                {currentLang === 'en'
                  ? 'Live Platform Traffic & Transparency'
                  : currentLang === 'zh'
                    ? '实时访问与活跃用户统计'
                    : 'Statistik Kunjungan & Pengguna Real-Time'}
              </h2>
              <p>
                {currentLang === 'en'
                  ? '100% honest telemetry recorded directly from DeeperNova servers — zero artificial baselines.'
                  : currentLang === 'zh'
                    ? '100% 来自 DeeperNova 服务器的真实实时统计，无任何虚增基数。'
                    : 'Data 100% jujur dan murni langsung dari server DeeperNova — tanpa angka tambahan buatan.'}
              </p>
            </div>

            <div className="lp-live-stats-grid">
              <div className="lp-live-stat-card">
                <span className="lp-live-stat-label">
                  {currentLang === 'en' ? 'Total Web Visits' : currentLang === 'zh' ? '网站总访问次数' : 'Jumlah Pengunjung Web'}
                </span>
                <strong className="lp-live-stat-val">
                  {liveStats ? Number(liveStats.totalVisitors ?? 0).toLocaleString() : '—'}
                </strong>
                <span className="lp-live-stat-sub">
                  {currentLang === 'en' ? 'All incoming web hits (unfiltered)' : currentLang === 'zh' ? '全部进入网站访问（不过滤 IP）' : 'Seluruh kunjungan masuk web (tanpa filter IP)'}
                </span>
              </div>

              <div className="lp-live-stat-card">
                <span className="lp-live-stat-label">
                  {currentLang === 'en' ? 'Active Users (Unique IP)' : currentLang === 'zh' ? '活跃用户（独立 IP）' : 'Pengguna Aktif'}
                </span>
                <strong className="lp-live-stat-val">
                  {liveStats ? Number(liveStats.activeIpUsers ?? 0).toLocaleString() : '—'}
                </strong>
                <span className="lp-live-stat-sub">
                  {currentLang === 'en' ? 'Unique visitor IPs recorded' : currentLang === 'zh' ? '按访问者真实 IP 去重统计' : 'IP pengunjung unik yang masuk'}
                </span>
              </div>

              <div className="lp-live-stat-card">
                <span className="lp-live-stat-label">
                  {currentLang === 'en' ? 'Messages Processed' : currentLang === 'zh' ? '真实处理消息数' : 'Pesan AI Diproses'}
                </span>
                <strong className="lp-live-stat-val">
                  {liveStats ? Number(liveStats.totalMessages ?? 0).toLocaleString() : '—'}
                </strong>
                <span className="lp-live-stat-sub">
                  {currentLang === 'en' ? 'Real chat & agent interactions' : currentLang === 'zh' ? '服务器真实对话与代理记录' : 'Interaksi nyata di database server'}
                </span>
              </div>

              <div className="lp-live-stat-card">
                <span className="lp-live-stat-label">
                  {currentLang === 'en' ? 'Server Status & Uptime' : currentLang === 'zh' ? '服务器状态与运行时间' : 'Status & Uptime Server'}
                </span>
                <strong className="lp-live-stat-val">{liveStats?.uptime || 'Online'}</strong>
                <span className="lp-live-stat-sub lp-live-online">
                  ● {currentLang === 'en' ? 'All Systems Operational' : currentLang === 'zh' ? '所有服务正常在线' : 'Semua Sistem Online'}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* ===== COMPACT ANDROID APK DOWNLOAD (ONLY DEEPERNOVA APPS) ===== */}
        <section id="unduh-apk" className="lp-section">
          <div className="lp-container">
            <div className="lp-section-head">
              <h2>{t.download.heading}</h2>
              <p>{t.download.sub}</p>
            </div>

            <div className="lp-apk-grid">
              <div className="lp-apk-card">
                <div className="lp-apk-info">
                  <div className="lp-apk-head">
                    <img src="/logo192.png" alt="DeeperNova AI" className="lp-apk-logo" />
                    <div>
                      <h3>{t.download.aiApp.title}</h3>
                      <span className="lp-apk-meta">{t.download.aiApp.meta}</span>
                    </div>
                  </div>
                  <p>{t.download.aiApp.desc}</p>
                </div>
                <a
                  href="/deepernova-ai.apk"
                  download="deepernova-ai.apk"
                  className="lp-btn lp-btn-dark lp-apk-btn"
                >
                  <i className="fa-brands fa-android" />
                  <span>{t.download.aiApp.btn}</span>
                </a>
              </div>

              <div className="lp-apk-card">
                <div className="lp-apk-info">
                  <div className="lp-apk-head">
                    <img
                      src="/search/icons/icon-192.png"
                      alt="DeeperNova Search"
                      className="lp-apk-logo"
                      onError={(e) => { e.currentTarget.src = '/logo192.png'; }}
                    />
                    <div>
                      <h3>{t.download.searchApp.title}</h3>
                      <span className="lp-apk-meta">{t.download.searchApp.meta}</span>
                    </div>
                  </div>
                  <p>{t.download.searchApp.desc}</p>
                </div>
                <a
                  href="/DPN-Search.apk"
                  download="DPN-Search.apk"
                  className="lp-btn lp-btn-outline lp-apk-btn"
                >
                  <i className="fa-brands fa-android" />
                  <span>{t.download.searchApp.btn}</span>
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* ===== MINIMAL FAQ ===== */}
        <section id="faq" className="lp-section lp-section-subtle">
          <div className="lp-container lp-container-narrow">
            <div className="lp-section-head">
              <h2>{t.faq.heading}</h2>
            </div>

            <div className="lp-faq-list">
              {t.faq.items.map((item, idx) => {
                const isOpen = activeFaq === idx;
                return (
                  <div key={item.q} className={`lp-faq-row ${isOpen ? 'open' : ''}`}>
                    <button
                      type="button"
                      className="lp-faq-trigger"
                      aria-expanded={isOpen}
                      onClick={() => setActiveFaq(isOpen ? null : idx)}
                    >
                      <span>{item.q}</span>
                      <i className="fa-solid fa-chevron-down" />
                    </button>
                    {isOpen && (
                      <div className="lp-faq-content">
                        <p>{item.a}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ===== CLEAN CTA BANNER ===== */}
        <section className="lp-section">
          <div className="lp-container">
            <div className="lp-cta-box">
              <div>
                <h2>{t.cta.heading}</h2>
                <p>{t.cta.sub}</p>
              </div>
              <button type="button" onClick={onStartChat} className="lp-btn lp-btn-primary lp-btn-lg">
                <span>{t.cta.button}</span>
                <i className="fa-solid fa-arrow-right" />
              </button>
            </div>
          </div>
        </section>

        {/* ===== POWERED BY & SECURED WITH — INFINITE LOGO MARQUEE ===== */}
        <section className="lp-tech-marquee-section" aria-label="Powered by AI, Cloud & Security Ecosystem">
          <div className="lp-container">
            <div className="lp-marquee-header">
              <p className="lp-marquee-sub">
                {currentLang === 'en'
                  ? 'Multi-model AI inference, autonomous search & sandbox infrastructure, and enterprise edge security.'
                  : currentLang === 'zh'
                    ? '多模型 AI 推理、自主搜索与沙盒引擎、企业级边缘网络与安全防护。'
                    : 'Inferensi AI multi-model, mesin riset & sandbox otonom, serta keamanan jaringan edge berlapis.'}
              </p>
            </div>
          </div>

          {(() => {
            const AI_ECOSYSTEM_LOGOS = [
              { id: 'deepernova', name: 'DeeperNova AI', tag: 'Core Platform', img: '/logo192.png' },
              { id: 'office-agent', name: 'Office Agent', tag: 'Multi-Bot & MCP', img: '/logo192.png' },
              { id: 'codex', name: 'DeeperNova Codex', tag: 'Async Agent', img: '/logo192.png' },
              { id: 'dpnsearch', name: 'DPN Search', tag: 'Live Crawler', img: '/search/icons/icon-192.png' },
              { id: 'nvidia', name: 'NVIDIA', tag: 'AI Compute', img: '/logos/nvidia.svg' },
              { id: 'nemotron', name: 'NVIDIA Nemotron', tag: '3.5 Lightning & Ultra', img: '/logos/nemotron.svg' },
              { id: 'qwen', name: 'Qwen 2.5 VL', tag: 'Multimodal AI', img: '/logos/qwen.svg' },
              { id: 'alibabacloud', name: 'Alibaba Cloud', tag: 'Qwen Ecosystem', img: '/logos/alibabacloud.svg' },
              { id: 'cohere', name: 'Cohere North', tag: 'Code Specialist', img: '/logos/cohere.svg' },
              { id: 'mistral', name: 'Mistral AI', tag: 'Fast Inference', img: '/logos/mistral.svg' },
              { id: 'meta', name: 'Meta Llama', tag: 'Open Weights', img: '/logos/meta.svg' },
              { id: 'deepseek', name: 'DeepSeek', tag: 'Deep Reasoning', img: '/logos/deepseek.svg' },
              { id: 'cerebras', name: 'Cerebras', tag: 'Wafer-Scale AI', img: '/logos/cerebras.svg' },
              { id: 'groq', name: 'Groq LPU', tag: 'Ultra-Low Latency', img: '/logos/groq.svg' },
              { id: 'gemini', name: 'Google Gemini', tag: 'Edge Failover', img: '/logos/gemini.svg' },
              { id: 'openrouter', name: 'OpenRouter', tag: 'Model Mesh', img: '/logos/openrouter.svg' },
              { id: 'huggingface', name: 'Hugging Face', tag: 'Model Hub', img: '/logos/huggingface.svg' },
              { id: 'python', name: 'Python 3.13', tag: 'Sandbox Engine', img: '/logos/python.svg' },
              { id: 'numpy', name: 'NumPy & Analytics', tag: 'Scientific Compute', img: '/logos/numpy.svg' }
            ];
            const INFRA_SECURITY_LOGOS = [
              { id: 'cloudflare', name: 'Cloudflare', tag: 'Secured Tunnel & CDN', img: '/logos/cloudflare.svg' },
              { id: 'cfworkers', name: 'Cloudflare Edge', tag: 'Zero-Trust Routing', img: '/logos/cloudflareworkers.svg' },
              { id: 'vercel', name: 'Vercel Edge', tag: 'Global Network', img: '/logos/vercel.svg' },
              { id: 'gcloud', name: 'Google Cloud', tag: 'AI Infrastructure', img: '/logos/googlecloud.svg' },
              { id: 'letsencrypt', name: 'Secured with TLS 1.3', tag: 'HSTS Preload SSL', img: '/logos/letsencrypt.svg' },
              { id: 'openssl', name: 'OpenSSL 3', tag: 'End-to-End Crypto', img: '/logos/openssl.svg' },
              { id: 'owasp', name: 'OWASP Security', tag: 'Anti-SSRF & CSP', img: '/logos/owasp.svg' },
              { id: 'nodejs', name: 'Node.js', tag: 'Async Runtime', img: '/logos/nodejs.svg' },
              { id: 'express', name: 'Express.js', tag: 'API Core', img: '/logos/express.svg' },
              { id: 'react', name: 'React', tag: 'Reactive UI', img: '/logos/react.svg' },
              { id: 'vite', name: 'Vite', tag: 'Edge Bundler', img: '/logos/vite.svg' },
              { id: 'sqlite', name: 'SQLite WAL', tag: 'Persistent Memory', img: '/logos/sqlite.svg' },
              { id: 'docker', name: 'Isolated Sandbox', tag: 'Jailed Execution', img: '/logos/docker.svg' },
              { id: 'puppeteer', name: 'Puppeteer', tag: 'Browser Automation', img: '/logos/puppeteer.svg' },
              { id: 'chromium', name: 'Headless Chromium', tag: 'Peramban Agent', img: '/logos/chromium.svg' },
              { id: 'android', name: 'Android Native', tag: 'Official APK', img: '/logos/android.svg' },
              { id: 'capacitor', name: 'Capacitor', tag: 'Mobile Bridge', img: '/logos/capacitor.svg' },
              { id: 'officepro', name: 'Office Suite Pro', tag: 'Word · Excel · PPT', img: '/logos/microsoftoffice.svg' },
              { id: 'github', name: 'GitHub', tag: 'CI/CD Pipeline', img: '/logos/github.svg' },
              { id: 'linux', name: 'Linux Core', tag: 'Server OS', img: '/logos/linux.svg' }
            ];

            const renderBadgeIcon = (item) => {
              if (item.img) {
                return (
                  <img
                    src={item.img}
                    alt={item.name}
                    className="lp-marquee-img"
                    width="38"
                    height="38"
                    loading="eager"
                    decoding="async"
                    onError={(e) => { e.currentTarget.src = '/logo192.png'; }}
                  />
                );
              }
              return <i className={item.icon} style={{ color: item.color, fontSize: 16 }} aria-hidden="true" />;
            };

            return (
              <div className="lp-marquee-stack">
                <div className="lp-marquee-viewport">
                  <div className="lp-marquee-track lp-marquee-left">
                    {[...AI_ECOSYSTEM_LOGOS, ...AI_ECOSYSTEM_LOGOS].map((item, idx) => (
                      <div key={`ai_${item.id}_${idx}`} className="lp-marquee-pill">
                        <span className="lp-marquee-icon-wrap">{renderBadgeIcon(item)}</span>
                        <span className="lp-marquee-text">
                          <strong>{item.name}</strong>
                          <small>{item.tag}</small>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lp-marquee-viewport">
                  <div className="lp-marquee-track lp-marquee-right">
                    {[...INFRA_SECURITY_LOGOS, ...INFRA_SECURITY_LOGOS].map((item, idx) => (
                      <div key={`sec_${item.id}_${idx}`} className="lp-marquee-pill is-security">
                        <span className="lp-marquee-icon-wrap">{renderBadgeIcon(item)}</span>
                        <span className="lp-marquee-text">
                          <strong>{item.name}</strong>
                          <small>{item.tag}</small>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
        </section>
      </main>

      {/* ===== CLEAN PROFESSIONAL FOOTER ===== */}
      <footer className="lp-footer">
        <div className="lp-container lp-footer-top">
          <div className="lp-footer-brand">
            <img src="/logo.png" alt="Deepernova" className="lp-brand-icon" />
            <span className="lp-brand-name">Deepernova</span>
          </div>

          <div className="lp-footer-nav">
            <button type="button" onClick={onStartChat}>{t.footer.chat}</button>
            <button type="button" onClick={() => onNavigate?.('agent')}>{t.footer.agent}</button>
            <button type="button" onClick={onOpenOffice}>{t.footer.docs}</button>
            {onOpenUniverse && (
              <button type="button" onClick={onOpenUniverse}>Universe</button>
            )}
            <button type="button" onClick={() => openSearch()}>{t.footer.search}</button>
            <button type="button" onClick={() => onNavigate?.('api')}>{t.footer.api}</button>
            <button type="button" onClick={() => onNavigate?.('help')}>{t.footer.help}</button>
          </div>
        </div>

        <div className="lp-container lp-footer-bottom">
          <span>© {new Date().getFullYear()} Deepernova · {t.footer.copyright}</span>
          <div className="lp-footer-langs">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                className={`lp-footer-lang-item ${opt.code === currentLang ? 'active' : ''}`}
                onClick={() => handleSelectLanguage(opt.code)}
              >
                {opt.shortLabel}
              </button>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
