import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { API_BASE_URL } from '../apiConfig';
import { getDeviceId } from '../services/realtimeSyncService';
import { registerBackHandler } from '../services/mobileNavigationService';
import { SUPPORTED_LANGUAGES, LANGUAGE_OPTIONS, detectLanguageSync, saveLanguage } from '../utils/languageDetector';
import { officeAgentTranslations } from '../locales/officeAgentTranslations';
import OfficeMascot, { MASCOT_STYLES, resolveMascotKind } from './OfficeMascot';
import BillingModal from './BillingModal';
import PremiumWelcomeModal from './PremiumWelcomeModal';
import BankSandiModal from './BankSandiModal';
import './OfficeAgent.css';

const OFFICE_MODELS = [
  { id: 'nemotron-3.5-super-vl', label: 'Nemotron 3.5 Super VL', badge: '#1 Top' },
  { id: 'qwen3.5-397b', label: 'Qwen 3.5 397B Flagship', badge: '397B' },
  { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', badge: 'V4.1' },
  { id: 'qwen3.8-27b', label: 'Qwen 3.8 27B (Verified)', badge: '1.7s' },
  { id: 'gemma-4-26b', label: 'Gemma 4 26B A4B', badge: 'Gen 4' },
  { id: 'particle-1', label: 'Particle-1 Reasoning', badge: 'Smart' },
  { id: 'flint-v1.1', label: 'Flint v1.1 Deep', badge: 'Deep' },
  { id: 'llama-3.3-70b', label: 'Llama 3.3 70B Turbo', badge: '70B' },
  { id: 'qwen2.5-vl-72b', label: 'Qwen 2.5 VL 72B', badge: 'Vision' },
  { id: 'nemotron-3.5-lightning', label: 'Nemotron 3.5 Lightning', badge: 'Fast' },
  { id: 'mistral-small-3.2-24b', label: 'Mistral Small 3.2 24B', badge: '24B' },
  { id: 'gpt-oss-120b', label: 'GPT-OSS 120B', badge: '120B' },
  { id: 'free-router', label: 'FreeRouter Auto', badge: 'Auto' }
];

const BOT_ACCENT_SWATCHES = ['#0890ff', '#06b6d4', '#f97316', '#10b981', '#a855f7', '#ec4899', '#eab308'];

const ROLE_PRESETS = [
  { name: 'Chief of Staff', role: 'Executive Coordinator, Multi-Bot Orchestrator & Approval Guard', accent: '#0890ff' },
  { name: 'Canva Designer', role: 'Brand Designer, Canva Connect & 1080x1350 Visual Production', accent: '#06b6d4' },
  { name: 'Instagram Ops', role: 'Social Media Publisher, Live Trend Scout & Routine Operator', accent: '#f97316' },
  { name: 'Inbox & Calendar', role: 'Email Triage, Meeting Summaries & Follow-up Drafting', accent: '#10b981' },
  { name: 'Growth Researcher', role: 'Competitor Intelligence, Pricing Audits & Web Scraping', accent: '#a855f7' }
];

const OAUTH_DCR_PROVIDERS = new Set([
  'canva', 'notion', 'linear', 'atlassian',
  'cloudflare', 'sentry', 'webflow', 'paypal', 'huggingface'
]);

const CONNECTORS_CATALOG = [
  {
    provider: 'canva',
    name: 'Canva Official MCP',
    category: 'Social & Design',
    badge: 'CV',
    color: '#00c4cc',
    oauthMcp: true,
    cloudApp: 'canva',
    desc: '1-Click Official Canva Remote MCP (OAuth 2.1 + PKCE) untuk membuat & mengedit desain Canva asli + sesi Cloud VM.',
    tokenLabel: 'Canva Access Token (Opsional jika pakai Login OAuth)',
    defaultScopes: 'design:content:read,design:content:write,asset:read,brandtemplate:content:read'
  },
  {
    provider: 'figma',
    name: 'Figma API & Cloud VM',
    category: 'Social & Design',
    badge: 'FG',
    color: '#a259ff',
    cloudApp: 'figma',
    desc: 'Inspeksi file, halaman & frame desain Figma asli via Personal Access Token (`figma.get_file`) atau langsung di Cloud VM.',
    tokenLabel: 'Figma Personal Access Token (figd_...)',
    defaultScopes: 'file_content:read'
  },
  {
    provider: 'google_workspace',
    name: 'Google Workspace',
    category: 'Productivity',
    badge: 'GW',
    color: '#4285f4',
    cloudApp: 'google_docs',
    desc: 'Operasikan Google Docs, Sheets, Gmail & Drive asli di Cloud VM persisten atau via OAuth Access Token (`google.create_doc/create_sheet`).',
    tokenLabel: 'Google OAuth Access Token (ya29....)',
    defaultScopes: 'documents,spreadsheets,drive.file,gmail.readonly'
  },
  {
    provider: 'notion',
    name: 'Notion Official MCP',
    category: 'Productivity',
    badge: 'NT',
    color: '#cbd5e1',
    oauthMcp: true,
    cloudApp: 'notion',
    desc: '1-Click Official Notion Remote MCP (OAuth 2.1) atau Integration Secret (`ntn_...`) untuk baca/tulis halaman & database.',
    tokenLabel: 'Notion Integration Secret (ntn_...)',
    defaultScopes: 'read_content,update_content,insert_content'
  },
  {
    provider: 'slack',
    name: 'Slack Workspace',
    category: 'Productivity',
    badge: 'SL',
    color: '#4a154b',
    needsAccountField: 'Default Channel ID (mis. C01234567 — opsional jika pakai Webhook)',
    tokenLabel: 'Slack Bot Token (xoxb-...) atau Incoming Webhook URL',
    desc: 'Baca riwayat channel (`slack.read_channel`) & kirim pesan terverifikasi via Approval Gate (`slack.send_message`).',
    defaultScopes: 'chat:write,channels:read,channels:history'
  },
  {
    provider: 'telegram',
    name: 'Telegram Bot',
    category: 'Social & Design',
    badge: 'TG',
    color: '#229ed9',
    needsAccountField: 'Default Telegram Chat ID (mis. 123456789 atau @channel)',
    tokenLabel: 'Telegram Bot Token dari @BotFather (123456:ABC...)',
    desc: 'Jembatan gaya GrokBot/OpenClaw: baca pesan masuk (`telegram.get_updates`) & balas via Approval Gate (`telegram.send_message`).',
    defaultScopes: 'bot:updates,bot:sendMessage'
  },
  {
    provider: 'discord',
    name: 'Discord Channel / Bot',
    category: 'Social & Design',
    badge: 'DC',
    color: '#5865f2',
    needsAccountField: 'Discord Channel ID (kosongkan jika pakai Webhook URL)',
    tokenLabel: 'Discord Webhook URL atau Bot Token',
    desc: 'Kirim update tim, laporan riset, dan notifikasi otomatis ke server Discord (`discord.send_message`).',
    defaultScopes: 'webhook,messages.write'
  },
  {
    provider: 'instagram',
    name: 'Instagram Graph API',
    category: 'Social & Design',
    badge: 'IG',
    color: '#e1306c',
    cloudApp: 'instagram',
    needsIgUserId: true,
    tokenLabel: 'Meta / Instagram Graph Access Token',
    desc: 'Publikasi 2-tahap resmi Meta Graph API v21.0, cek kuota 50 post/24 jam, atau kelola langsung via Cloud VM.',
    defaultScopes: 'instagram_basic,instagram_content_publish'
  },
  {
    provider: 'github',
    name: 'GitHub',
    category: 'Engineering',
    badge: 'GH',
    color: '#475569',
    cloudApp: 'github',
    tokenLabel: 'GitHub Personal Access Token (ghp_... / github_pat_...)',
    desc: 'Daftar repositori, inspeksi issue/PR, dan buat GitHub Issue nyata (`github.list_repos`, `github.create_issue`).',
    defaultScopes: 'repo,read:user'
  },
  {
    provider: 'linear',
    name: 'Linear Official MCP',
    category: 'Engineering',
    badge: 'LN',
    color: '#5e6ad2',
    oauthMcp: true,
    tokenLabel: 'Linear API Key (lin_api_...)',
    desc: '1-Click Official Linear Remote MCP (OAuth 2.1 + DCR) untuk kelola sprint, issue, project & roadmap.',
    defaultScopes: 'read,write,issues:create'
  },
  {
    provider: 'atlassian',
    name: 'Atlassian (Jira & Confluence)',
    category: 'Engineering',
    badge: 'JR',
    color: '#0052cc',
    oauthMcp: true,
    desc: '1-Click Official Atlassian Remote MCP (OAuth 2.1 SSE) untuk cari & buat tiket Jira serta dokumen Confluence.',
    defaultScopes: 'jira:work,confluence:content'
  },
  {
    provider: 'webflow',
    name: 'Webflow Official MCP',
    category: 'Social & Design',
    badge: 'WF',
    color: '#146ef5',
    oauthMcp: true,
    desc: '1-Click Official Webflow Remote MCP (OAuth 2.1 SSE) untuk mengelola situs, CMS collections, dan halaman live.',
    defaultScopes: 'mcp'
  },
  {
    provider: 'cloudflare',
    name: 'Cloudflare Official MCP',
    category: 'Engineering',
    badge: 'CF',
    color: '#f38020',
    oauthMcp: true,
    desc: '1-Click Official Cloudflare Remote MCP (OAuth 2.1) untuk Workers, KV, R2, dan analitik edge.',
    defaultScopes: 'mcp'
  },
  {
    provider: 'sentry',
    name: 'Sentry Official MCP',
    category: 'Engineering',
    badge: 'ST',
    color: '#362d59',
    oauthMcp: true,
    desc: '1-Click Official Sentry Remote MCP (OAuth 2.1) untuk investigasi error produksi & stacktrace live.',
    defaultScopes: 'mcp'
  },
  {
    provider: 'huggingface',
    name: 'Hugging Face Official MCP',
    category: 'Engineering',
    badge: 'HF',
    color: '#f59e0b',
    oauthMcp: true,
    desc: '1-Click Official Hugging Face Remote MCP (OAuth 2.1) untuk akses model, dataset, Spaces & riset AI.',
    defaultScopes: 'mcp'
  },
  {
    provider: 'paypal',
    name: 'PayPal Official MCP',
    category: 'CRM & Business',
    badge: 'PP',
    color: '#003087',
    oauthMcp: true,
    desc: '1-Click Official PayPal Remote MCP (OAuth 2.1) untuk invoice, transaksi, produk & laporan pembayaran.',
    defaultScopes: 'mcp'
  },
  {
    provider: 'whatsapp_business',
    name: 'WhatsApp Cloud API',
    category: 'CRM & Business',
    badge: 'WA',
    color: '#25d366',
    needsAccountField: 'WhatsApp Phone Number ID (Meta Developer Console)',
    tokenLabel: 'Meta Permanent System User Token',
    desc: 'Kirim balasan pelanggan WhatsApp Business resmi (`whatsapp.send_message`) dengan Human Approval Gate.',
    defaultScopes: 'whatsapp_business_messaging'
  },
  {
    provider: 'custom_api',
    name: 'Custom REST / Webhook API',
    category: 'CRM & Business',
    badge: 'API',
    color: '#0890ff',
    needsAccountField: 'Base Endpoint / Webhook URL (https://...)',
    tokenLabel: 'Bearer Token / API Key (Opsional)',
    desc: 'Hubungkan ERP, CRM, atau webhook internal perusahaan (`http.call_connected_api`) terenkripsi AES-256-GCM.',
    defaultScopes: 'custom:read,custom:write'
  }
];

const QUICK_STARTERS = [
  {
    tag: 'Riset Live',
    title: 'Cari tren AI terbaru & rangkum',
    prompt: 'Buka Google di Cloud Computer, cari berita & tren AI paling menarik hari ini, lalu buat ringkasan singkat untuk saya.'
  },
  {
    tag: 'Desain & Canva',
    title: 'Buka Canva & buat konsep konten',
    prompt: 'Buka Canva di Cloud Computer dan bantu saya siapkan konsep desain poster modern untuk media sosial.'
  },
  {
    tag: 'Dokumen & File',
    title: 'Buat laporan rapi di workspace',
    prompt: 'Buatkan laporan singkat tentang strategi produktivitas tim menggunakan AI dan simpan hasilnya sebagai file di workspace.'
  }
];

function formatTime(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('id-ID', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '—';
  }
}

function formatTimer(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

const PROVIDER_BRAND_SLUGS = {
  canva: 'canva',
  google_workspace: 'google',
  instagram: 'instagram',
  notion: 'notion',
  github: 'github',
  figma: 'figma',
  slack: 'slack',
  telegram: 'telegram',
  discord: 'discord',
  vercel: 'vercel',
  linear: 'linear',
  atlassian: 'atlassian',
  webflow: 'webflow',
  cloudflare: 'cloudflare',
  sentry: 'sentry',
  huggingface: 'huggingface',
  paypal: 'paypal',
  whatsapp_business: 'whatsapp',
  custom_api: 'openapiinitiative'
};

function getManusToolIcon(toolName = '') {
  const n = String(toolName || '').toLowerCase();
  if (n.includes('search')) return 'search';
  if (n.includes('open_tab') || n.includes('open_app') || n.includes('browser_preview')) return 'globe';
  if (n.includes('switch_tab')) return 'layers';
  if (n.includes('click')) return 'mouse-pointer-click';
  if (n.includes('fill_input') || n.includes('type') || n.includes('press_key')) return 'keyboard';
  if (n.includes('read_screen') || n.includes('scroll')) return 'eye';
  if (n.includes('codeact')) return 'terminal';
  if (n.includes('delegate') || n.includes('teammate')) return 'users';
  if (n.includes('poster') || n.includes('asset') || n.includes('canva')) return 'sparkles';
  if (n.includes('todo')) return 'check-square';
  if (n.includes('write_') || n.includes('read_workspace')) return 'file-text';
  return 'zap';
}

/**
 * Crisp UI icon loaded directly from jsDelivr Lucide CDN (inherits currentColor for Light & Dark modes)
 */
function CdnIcon({ name, size = 15, className = '', spin = false }) {
  return (
    <span
      className={`gb-cdn-icon ${spin ? 'is-spin' : ''} ${className}`.trim()}
      style={{
        '--icon-size': `${size}px`,
        '--icon-url': `url("https://cdn.jsdelivr.net/npm/lucide-static@0.469.0/icons/${name}.svg")`
      }}
      aria-hidden="true"
    />
  );
}

const LOCAL_OFFICE_LOGOS = {
  canva: '/assets/office-logos/canva.svg',
  figma: '/assets/office-logos/figma.svg',
  google: '/assets/office-logos/google_workspace.svg',
  google_workspace: '/assets/office-logos/google_workspace.svg',
  googledocs: '/assets/office-logos/googledocs.png',
  googlesheets: '/assets/office-logos/googlesheets.png',
  gmail: '/assets/office-logos/gmail.svg',
  notion: '/assets/office-logos/notion.svg',
  slack: '/assets/office-logos/slack.svg',
  telegram: '/assets/office-logos/telegram.svg',
  discord: '/assets/office-logos/discord.svg',
  instagram: '/assets/office-logos/instagram.svg',
  github: '/assets/office-logos/github.svg',
  vercel: '/assets/office-logos/vercel.svg',
  linear: '/assets/office-logos/linear.svg',
  atlassian: '/assets/office-logos/atlassian.svg',
  webflow: '/assets/office-logos/webflow.svg',
  cloudflare: '/assets/office-logos/cloudflare.svg',
  sentry: '/assets/office-logos/sentry.svg',
  huggingface: '/assets/office-logos/huggingface.svg',
  paypal: '/assets/office-logos/paypal.svg',
  whatsapp: '/assets/office-logos/whatsapp_business.svg',
  whatsapp_business: '/assets/office-logos/whatsapp_business.svg',
  openapiinitiative: '/assets/office-logos/custom_api.svg',
  custom_api: '/assets/office-logos/custom_api.svg',
  youtube: '/assets/office-logos/youtube.svg',
  research_mcp: '/assets/office-logos/research_mcp.svg',
  design_mcp: '/assets/office-logos/design_mcp.svg',
  docs_mcp: '/assets/office-logos/docs_mcp.svg',
  social_mcp: '/assets/office-logos/social_mcp.svg'
};

function resolveMcpLogoSlug(server) {
  const txt = `${server?.name || ''} ${server?.endpoint || ''} ${server?.provider || ''}`.toLowerCase();
  if (txt.includes('canva')) return 'canva';
  if (txt.includes('figma')) return 'figma';
  if (txt.includes('notion')) return 'notion';
  if (txt.includes('linear')) return 'linear';
  if (txt.includes('atlassian') || txt.includes('jira') || txt.includes('confluence')) return 'atlassian';
  if (txt.includes('cloudflare')) return 'cloudflare';
  if (txt.includes('sentry')) return 'sentry';
  if (txt.includes('github')) return 'github';
  if (txt.includes('slack')) return 'slack';
  if (txt.includes('discord')) return 'discord';
  if (txt.includes('telegram')) return 'telegram';
  if (txt.includes('instagram')) return 'instagram';
  if (txt.includes('whatsapp')) return 'whatsapp_business';
  if (txt.includes('webflow')) return 'webflow';
  if (txt.includes('hugging')) return 'huggingface';
  if (txt.includes('paypal')) return 'paypal';
  if (txt.includes('vercel')) return 'vercel';
  if (txt.includes('google') || txt.includes('gmail')) return 'google_workspace';
  if (txt.includes('research')) return 'research_mcp';
  if (txt.includes('design')) return 'design_mcp';
  if (txt.includes('doc')) return 'docs_mcp';
  if (txt.includes('social')) return 'social_mcp';
  return 'custom_api';
}

/**
 * Official full-color transparent local brand logo (pre-downloaded & bg-removed in /assets/office-logos/)
 */
function BrandLogoCdn({ slug, color = '#0890ff', size = 20, alt = '' }) {
  const key = String(slug || '').toLowerCase();
  const localSrc = LOCAL_OFFICE_LOGOS[key];
  const hex = String(color || '#0890ff').replace('#', '');
  const src = localSrc || `https://api.iconify.design/simple-icons/${encodeURIComponent(slug)}.svg?color=%23${encodeURIComponent(hex)}`;
  return (
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      className="gb-brand-cdn-img"
      loading="lazy"
      decoding="async"
    />
  );
}

/**
 * Expressive animated 3D-style character mascot avatar
 */
function BotFaceAvatar({ kind = 'chief', color = '#0890ff', working = false, size = 34, isPrimary = false, float = false }) {
  return (
    <OfficeMascot
      kind={kind}
      color={color}
      size={size}
      working={working}
      isPrimary={isPrimary}
      float={float}
    />
  );
}

const EXTERNAL_MCP_PRESETS = [
  { name: 'Canva Official MCP', transport: 'streamable_http', endpoint: 'https://mcp.canva.com/mcp', provider: 'canva' },
  { name: 'Notion Official MCP', transport: 'streamable_http', endpoint: 'https://mcp.notion.com/mcp', provider: 'notion' },
  { name: 'Linear Official MCP', transport: 'streamable_http', endpoint: 'https://mcp.linear.app/mcp', provider: 'linear' },
  { name: 'Atlassian Jira/Confluence MCP', transport: 'sse', endpoint: 'https://mcp.atlassian.com/v1/sse', provider: 'atlassian' },
  { name: 'Cloudflare Official MCP', transport: 'streamable_http', endpoint: 'https://mcp.cloudflare.com/mcp', provider: 'cloudflare' },
  { name: 'Sentry Official MCP', transport: 'streamable_http', endpoint: 'https://mcp.sentry.dev/mcp', provider: 'sentry' }
];

export default function OfficeAgent({ user, userLanguage, onLanguageChange, isAuthenticated = false, isGuest = false, onLoginRequest, onNavigate }) {
  // Appearance: crisp Light Mode by default, Night Mode selectable in Settings
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('dpn_office_theme_v2');
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  // Global synchronized language state (Landing Page <-> ChatBot <-> Codex <-> Office Agent)
  const [lang, setLang] = useState(() => {
    if (userLanguage && SUPPORTED_LANGUAGES.includes(userLanguage)) return userLanguage;
    return detectLanguageSync() || 'id';
  });

  useEffect(() => {
    if (userLanguage && SUPPORTED_LANGUAGES.includes(userLanguage) && userLanguage !== lang) {
      setLang(userLanguage);
    }
  }, [userLanguage]);

  useEffect(() => {
    const onLangEvent = (e) => {
      const next = e?.detail?.language;
      if (next && SUPPORTED_LANGUAGES.includes(next)) setLang(next);
    };
    const onStorage = (e) => {
      if (e.key === 'deepernova_language' && e.newValue && SUPPORTED_LANGUAGES.includes(e.newValue)) {
        setLang(e.newValue);
      }
    };
    window.addEventListener('deepernova_language_changed', onLangEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('deepernova_language_changed', onLangEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const handleSelectLanguage = useCallback((code) => {
    if (!SUPPORTED_LANGUAGES.includes(code)) return;
    setLang(code);
    saveLanguage(code);
    onLanguageChange?.(code);
  }, [onLanguageChange]);

  const t = officeAgentTranslations[lang] || officeAgentTranslations.id;

  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState({ type: '', text: '' });

  // Navigation: rail sections + channel selection + right split-pane Cloud Computer
  const [section, setSection] = useState('workspace'); // workspace | routines | connectors | skills | activity
  const [vaultOpen, setVaultOpen] = useState(false);
  const [channelType, setChannelType] = useState('bot'); // bot | group
  const [activeBotId, setActiveBotId] = useState('');
  const [activeGroupId, setActiveGroupId] = useState('');
  const [rosterSearch, setRosterSearch] = useState('');
  const [longPressBotId, setLongPressBotId] = useState('');
  const [deletingBotId, setDeletingBotId] = useState('');
  const longPressTimerRef = useRef(null);
  const longPressFiredRef = useRef(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mcpToolOutputs, setMcpToolOutputs] = useState({});
  const [runningMcpKey, setRunningMcpKey] = useState('');

  // Right Split-Pane: Live Streaming Cloud Computer Preview & Pages
  const [computerOpen, setComputerOpen] = useState(true);
  const [computerExpanded, setComputerExpanded] = useState(false);
  const [computerTab, setComputerTab] = useState('browser'); // browser | pages | terminal | files
  const [browserUrlInput, setBrowserUrlInput] = useState('desktop://home');
  const [browserBusy, setBrowserBusy] = useState(false);
  const [takeoverActive, setTakeoverActive] = useState(true);
  const [takeoverTextInput, setTakeoverTextInput] = useState('');
  const [liveFrameSrc, setLiveFrameSrc] = useState('');
  const [clientMedia, setClientMedia] = useState(null);
  const clientIframeRef = useRef(null);
  const clientSearchScrollRef = useRef(null);
  const [typedQueryText, setTypedQueryText] = useState('');
  const [activeClickedIdx, setActiveClickedIdx] = useState(null);
  const [vmStreamStatus, setVmStreamStatus] = useState('booting'); // booting | live | reconnecting
  const [vmTabs, setVmTabs] = useState([]);
  const [vmAudioEnabled, setVmAudioEnabled] = useState(true);
  const [vmAudioActive, setVmAudioActive] = useState(false);
  const vmAudioEnabledRef = useRef(true);
  const vmAudioCtxRef = useRef(null);
  const vmAudioNextTimeRef = useRef(0);
  const vmAudioActiveTimerRef = useRef(null);
  const [clickRipple, setClickRipple] = useState(null);
  const [activePageArtifact, setActivePageArtifact] = useState(null);
  const [terminalInput, setTerminalInput] = useState('');
  const [terminalLog, setTerminalLog] = useState([
    { type: 'sys', text: 'DeeperNova Cloud Computer VM initialized. Type `ls`, `node -v`, or inspect shared files.' }
  ]);
  const [terminalBusy, setTerminalBusy] = useState(false);

  // Core backend data
  const [ownerKey, setOwnerKey] = useState('');
  const [creditStatus, setCreditStatus] = useState({
    isAuthenticated: Boolean(isAuthenticated && !isGuest),
    unlimited: Boolean(isAuthenticated && !isGuest),
    total: 30,
    used: 0,
    remaining: 30,
    exhausted: false,
    costPerMessage: 10
  });
  const [loginGateModal, setLoginGateModal] = useState({ open: false, reason: '' });
  const [billingOpen, setBillingOpen] = useState(false);
  const [billingSub, setBillingSub] = useState(() => {
    try { return JSON.parse(localStorage.getItem('dpn_billing_sub') || 'null'); } catch { return null; }
  });

  useEffect(() => {
    let alive = true;
    const fetchSub = async () => {
      try {
        const resp = await fetch(`${API_BASE_URL}/api/billing/plans`, {
          credentials: 'include',
          headers: {
            'x-device-id': getDeviceId(),
            ...(user?.id ? { 'x-office-owner': String(user.id) } : {})
          }
        });
        const raw = await resp.text();
        const data = raw ? JSON.parse(raw) : {};
        if (alive && data?.subscription) {
          setBillingSub(data.subscription);
          try { localStorage.setItem('dpn_billing_sub', JSON.stringify(data.subscription)); } catch { }
        }
      } catch { }
    };
    fetchSub();
    const onUpd = (e) => { if (e?.detail) setBillingSub(e.detail); };
    window.addEventListener('dpn-billing-updated', onUpd);
    return () => {
      alive = false;
      window.removeEventListener('dpn-billing-updated', onUpd);
    };
  }, [user?.id]);

  const proBadgeLabel = billingSub?.badgeLabel
    || (billingSub?.planId === 'pro_max_29k'
      ? 'PRO MAX'
      : (billingSub?.planId === 'pro_10k' || billingSub?.planId === 'starter_10k')
        ? 'PRO'
        : (billingSub?.isActivePaid || Number(billingSub?.creditsBalance || 0) > 0)
          ? 'VIP'
          : '');

  const openLoginGate = useCallback((reason = '') => {
    setLoginGateModal({
      open: true,
      reason: reason || 'Kredit gratis Office Agent Anda sudah habis. Silakan login untuk melanjutkan menggunakan AI & Cloud Computer.'
    });
  }, []);

  const handleGoToLogin = useCallback(() => {
    setLoginGateModal({ open: false, reason: '' });
    if (typeof onLoginRequest === 'function') {
      onLoginRequest();
    } else if (typeof onNavigate === 'function') {
      onNavigate('chat');
    } else {
      window.location.href = '/';
    }
  }, [onLoginRequest, onNavigate]);
  const [workspaceScope, setWorkspaceScope] = useState('');
  const [bots, setBots] = useState([]);
  const [groups, setGroups] = useState([]);
  const [memoriesByBot, setMemoriesByBot] = useState({});
  const [messagesByBot, setMessagesByBot] = useState({});
  const [groupMessagesById, setGroupMessagesById] = useState({});
  const [computerState, setComputerState] = useState({ url: 'about:blank', title: 'Cloud Computer Ready', screenshotUrl: null, status: 'idle' });
  const [browserSessions, setBrowserSessions] = useState({});
  const [pendingOAuthStateId, setPendingOAuthStateId] = useState('');
  const [bridgeMessages, setBridgeMessages] = useState([]);
  const [routines, setRoutines] = useState([]);
  const [connections, setConnections] = useState([]);
  const [mcpServers, setMcpServers] = useState([]);
  const [skills, setSkills] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [workspaceFiles, setWorkspaceFiles] = useState([]);
  const [officeAssets, setOfficeAssets] = useState([]);
  const [journeyLogs, setJourneyLogs] = useState([]);
  const [liveAgentFeed, setLiveAgentFeed] = useState([]);
  const [liveScreenHud, setLiveScreenHud] = useState(null);
  const [workingBotsMap, setWorkingBotsMap] = useState({});
  const hudClearTimerRef = useRef(null);
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const designUploadRef = useRef(null);

  // Composer + Voice + Running states
  const [promptInput, setPromptInput] = useState('');
  const [composerFocused, setComposerFocused] = useState(false);
  const [selectedModel, setSelectedModel] = useState('nemotron-3.5-super-vl');
  const [isSending, setIsSending] = useState(false);
  const [runningRoutineId, setRunningRoutineId] = useState('');

  // Grok Bot "Teach a Task" (Show-a-Bot) Live Recording Bar
  const [recordingTask, setRecordingTask] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedSteps, setRecordedSteps] = useState([]);
  const [compileSkillName, setCompileSkillName] = useState('');

  // Modals & Command Palette (Ctrl+K)
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [headerMoreOpen, setHeaderMoreOpen] = useState(false);
  const [vmAppsOpen, setVmAppsOpen] = useState(false);
  const [hireModalOpen, setHireModalOpen] = useState(false);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [connectModalApp, setConnectModalApp] = useState(null);
  const [connectorSearch, setConnectorSearch] = useState('');
  const [connectorCategory, setConnectorCategory] = useState('All');

  // Inline Approval Editing & Secure Form Submission State
  const [editingApprovalId, setEditingApprovalId] = useState('');
  const [editedCaption, setEditedCaption] = useState('');
  const [inlineSecureInputs, setInlineSecureInputs] = useState({});
  const [inlineSecureSaved, setInlineSecureSaved] = useState({});
  const [connTestResults, setConnTestResults] = useState({});

  // Forms
  const [newBotForm, setNewBotForm] = useState({
    name: '',
    role: '',
    avatar: 'catbot',
    accentColor: '#0890ff',
    model: 'nemotron-3.5-super-vl',
    systemRules: ''
  });
  const [newGroupForm, setNewGroupForm] = useState({
    name: '',
    description: '',
    memberBotIds: []
  });
  const [connModalForm, setConnModalForm] = useState({
    label: '',
    igUserId: '',
    accessToken: '',
    refreshToken: '',
    scopes: ''
  });
  const [newMcpForm, setNewMcpForm] = useState({
    name: '',
    transport: 'streamable_http',
    endpoint: '',
    authHeader: ''
  });
  const [newRoutineForm, setNewRoutineForm] = useState({
    botId: '',
    name: '',
    prompt: '',
    scheduleType: 'daily',
    scheduleExpr: 'daily:09:00',
    timezone: 'Asia/Jakarta',
    approvalRequired: true
  });
  const [newMemForm, setNewMemForm] = useState({ kind: 'rule', content: '', pinned: true });

  const threadEndRef = useRef(null);
  const vmImgRef = useRef(null);
  const vmViewportRef = useRef(null);
  const vmTextInputRef = useRef(null);
  const urlBarFocusedRef = useRef(false);
  const lastWheelAtRef = useRef(0);
  const [aiCursor, setAiCursor] = useState(null);
  const aiCursorTimerRef = useRef(null);
  const [llmPool, setLlmPool] = useState(null);
  const [poolForm, setPoolForm] = useState({ platform: 'groq', keys: '', label: '' });
  const [poolBusy, setPoolBusy] = useState(false);
  const [modelFallbackNotice, setModelFallbackNotice] = useState(null);
  const modelFallbackTimerRef = useRef(null);
  const sendAbortRef = useRef(null);
  const [liveTaskPlan, setLiveTaskPlan] = useState([]);
  const [planExpanded, setPlanExpanded] = useState(true);
  const [stepHistory, setStepHistory] = useState([]);
  const [replayStepIndex, setReplayStepIndex] = useState(null); // null = LIVE stream, 0..N-1 = Manus Replay Scrubber!
  const [isSteerSending, setIsSteerSending] = useState(false);

  const apiHeaders = useMemo(() => ({
    'Content-Type': 'application/json',
    'x-device-id': getDeviceId(),
    ...(user?.id ? { 'x-office-owner': String(user.id) } : {})
  }), [user?.id]);

  const notify = useCallback((type, text) => {
    const rawText = String(text || '').trim();
    if (!rawText) return;
    const isRawJsonErr = /unexpected token|not valid json|unexpected end of json|json\.parse|syntaxerror/i.test(rawText);
    const cleanType = isRawJsonErr ? 'info' : type;
    const cleanText = isRawJsonErr ? 'Menyinkronkan ulang koneksi server...' : rawText;
    setBanner({ type: cleanType, text: cleanText });
    const ttl = cleanType === 'error' ? 5500 : 3600;
    setTimeout(() => setBanner((b) => (b.text === cleanText ? { type: '', text: '' } : b)), ttl);
  }, []);

  const safeReadJson = useCallback(async (resp) => {
    const raw = await resp.text().catch(() => '');
    if (!raw) return { success: false, __nonJson: true, status: resp.status };
    try {
      return JSON.parse(raw);
    } catch {
      return {
        success: false,
        __nonJson: true,
        status: resp.status,
        error: resp.status >= 500
          ? 'Koneksi server sempat sibuk, menyinkronkan hasil otomatis...'
          : 'Respon server belum lengkap, menyambung ulang...'
      };
    }
  }, []);

  const applyTheme = useCallback((nextTheme) => {
    const clean = nextTheme === 'dark' ? 'dark' : 'light';
    setTheme(clean);
    try { localStorage.setItem('dpn_office_theme_v2', clean); } catch { }
  }, []);

  const toggleTheme = useCallback(() => {
    applyTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, applyTheme]);

  const loadLlmPool = useCallback(async () => {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/llm-pool`, { credentials: 'include', headers: apiHeaders });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.pool) setLlmPool(data.pool);
    } catch { }
  }, [apiHeaders]);

  useEffect(() => {
    if (settingsOpen) loadLlmPool();
  }, [settingsOpen, loadLlmPool]);

  const handleAddPoolAccounts = async (e) => {
    e?.preventDefault();
    if (!poolForm.keys.trim() || poolBusy) return;
    setPoolBusy(true);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/llm-pool`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify(poolForm)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success) throw new Error(data.error || 'Gagal menambah akun AI');
      setLlmPool(data.pool);
      setPoolForm((p) => ({ ...p, keys: '', label: '' }));
      notify('ok', `${data.added} akun AI ditambahkan! Auto-failover langsung aktif.`);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setPoolBusy(false);
    }
  };

  const handleRemovePoolAccount = async (platform, index) => {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/llm-pool`, {
        method: 'DELETE',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ platform, index })
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.pool) {
        setLlmPool(data.pool);
        notify('ok', 'Akun AI dihapus dari pool.');
      }
    } catch { }
  };

  const loadBootstrap = useCallback(async (preferredBotId = '') => {
    try {
      const q = preferredBotId ? `?botId=${encodeURIComponent(preferredBotId)}` : '';
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/bootstrap${q}`, {
        credentials: 'include',
        headers: {
          'x-device-id': getDeviceId(),
          ...(user?.id ? { 'x-office-owner': String(user.id) } : {})
        }
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed to initialize Office Agent');

      setOwnerKey(data.ownerKey || '');
      if (data.credits) setCreditStatus(data.credits);
      setWorkspaceScope(data.workspaceScope || '');
      setBots(data.bots || []);
      setGroups(data.groups || []);
      setMemoriesByBot(data.memoriesByBot || {});
      setMessagesByBot(data.messagesByBot || {});
      setGroupMessagesById(data.groupMessagesById || {});
      if (data.computerState) setComputerState(data.computerState);
      if (data.browserSessions) setBrowserSessions(data.browserSessions);
      setBridgeMessages(data.bridgeMessages || []);
      setRoutines(data.routines || []);
      setConnections(data.connections || []);
      setMcpServers(data.mcpServers || []);
      setSkills(data.skills || []);
      setApprovals(data.approvals || []);
      setAuditLogs(data.auditLogs || []);
      setWorkspaceFiles(data.workspaceFiles || []);
      if (Array.isArray(data.assets)) setOfficeAssets(data.assets);
      if (Array.isArray(data.journeyLogs)) setJourneyLogs(data.journeyLogs);

      setActiveBotId((prev) => {
        const pick = preferredBotId || prev || data.activeBotId || data.bots?.[0]?.id || '';
        return (data.bots || []).some((b) => b.id === pick) ? pick : (data.bots?.[0]?.id || '');
      });
      setActiveGroupId((prev) => prev || data.groups?.[0]?.id || '');
      setNewRoutineForm((prev) => ({ ...prev, botId: prev.botId || data.bots?.[0]?.id || '' }));
    } catch (err) {
      notify('error', err.message);
    } finally {
      setLoading(false);
    }
  }, [user?.id, notify]);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  // Triple-redundant listener for real Official OAuth popup completion (postMessage + BroadcastChannel + storage + state poll)
  useEffect(() => {
    const handleDonePayload = (d) => {
      if (!d || d.type !== 'dpn_office_oauth_done') return;
      setPendingOAuthStateId('');
      if (d.ok) {
        notify('ok', `✅ ${d.name || d.provider} terhubung resmi! (${d.toolsDiscovered || 0} live MCP tools tersinkron)`);
        loadBootstrap(activeBotId);
      } else {
        notify('error', `OAuth gagal: ${d.error || 'Dibatalkan'}`);
      }
    };

    const onOAuthMsg = (ev) => handleDonePayload(ev?.data);
    const onStorageEv = (ev) => {
      if (ev.key === 'dpn_office_oauth_event' && ev.newValue) {
        try { handleDonePayload(JSON.parse(ev.newValue)); } catch { }
      }
    };

    let bc = null;
    try {
      bc = new BroadcastChannel('dpn_office_oauth');
      bc.onmessage = (ev) => handleDonePayload(ev?.data);
    } catch { }

    window.addEventListener('message', onOAuthMsg);
    window.addEventListener('storage', onStorageEv);
    return () => {
      window.removeEventListener('message', onOAuthMsg);
      window.removeEventListener('storage', onStorageEv);
      try { bc?.close(); } catch { }
    };
  }, [activeBotId, loadBootstrap, notify]);

  // Poll `/oauth/status` while an OAuth popup flow is pending (100% immune to COOP/cross-origin restrictions)
  useEffect(() => {
    if (!pendingOAuthStateId) return;
    let cancelled = false;
    const iv = setInterval(async () => {
      try {
        const r = await fetch(`${API_BASE_URL}/api/office-agent/oauth/status?state=${encodeURIComponent(pendingOAuthStateId)}`, { credentials: 'include' });
        const d = await r.json();
        if (cancelled) return;
        if (d.status === 'completed') {
          setPendingOAuthStateId('');
          notify('ok', `✅ ${d.name || d.provider} terhubung via OAuth 2.1! (${d.toolsDiscovered || 0} live MCP tools aktif)`);
          loadBootstrap(activeBotId);
        } else if (d.status === 'error') {
          setPendingOAuthStateId('');
          notify('error', d.error || 'OAuth gagal');
        }
      } catch { }
    }, 2200);
    return () => { cancelled = true; clearInterval(iv); };
  }, [pendingOAuthStateId, activeBotId, loadBootstrap, notify]);

  // Keep Cloud Computer OPEN BY DEFAULT on all laptops, tablets & desktops (>= 768px)! Only collapse on narrow phones.
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setComputerOpen(false);
    }
  }, []);

  // Auto-open Cloud Computer on desktop/tablet/laptop (>= 768px) — backend prewarms Chromium in /bootstrap & streams live frames via /computer/stream automatically.

  const unlockVmAudioContext = useCallback(() => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!vmAudioCtxRef.current) {
        const ctx = new Ctx({ latencyHint: 'playback' });
        // Studio-clear master chain: 40Hz sub-rumble highpass -> gentle anti-clipping limiter -> speakers
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 40;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 18;
        comp.ratio.value = 3;
        comp.attack.value = 0.005;
        comp.release.value = 0.12;
        hp.connect(comp);
        comp.connect(ctx.destination);
        ctx.__dpnMasterIn = hp;
        vmAudioCtxRef.current = ctx;
      }
      if (vmAudioCtxRef.current.state === 'suspended') {
        vmAudioCtxRef.current.resume().catch(() => { });
      }
      return vmAudioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const handleToggleVmAudio = useCallback(() => {
    setVmAudioEnabled((prev) => {
      const next = !prev;
      vmAudioEnabledRef.current = next;
      if (next) {
        unlockVmAudioContext();
        notify('info', '🔊 Suara Cloud Computer Studio-Clear aktif!');
      } else {
        setVmAudioActive(false);
      }
      return next;
    });
  }, [unlockVmAudioContext, notify]);

  const handleIncomingVmAudio = useCallback((ev) => {
    if (!vmAudioEnabledRef.current) return;
    try {
      const data = JSON.parse(ev.data || '{}');
      if (!data.pcm) return;

      const ctx = unlockVmAudioContext();
      if (!ctx || ctx.state === 'suspended') return;

      const binStr = atob(data.pcm);
      const len = binStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = binStr.charCodeAt(i);
      const pcm16 = new Int16Array(bytes.buffer);
      if (pcm16.length === 0) return;

      const sampleRate = Number(data.sampleRate) || 48000;
      const audioBuf = ctx.createBuffer(1, pcm16.length, sampleRate);
      const ch = audioBuf.getChannelData(0);
      for (let i = 0; i < pcm16.length; i++) {
        ch[i] = pcm16[i] / 32768;
      }

      const now = ctx.currentTime;
      // Smooth 110ms adaptive jitter buffer (eliminates Cloudflare Tunnel micro-stutter & clicks!)
      const isFreshStream = vmAudioNextTimeRef.current < now - 0.02 || vmAudioNextTimeRef.current - now > 0.48;
      if (isFreshStream) {
        vmAudioNextTimeRef.current = now + 0.11;
        const fadeN = Math.min(64, ch.length);
        for (let i = 0; i < fadeN; i++) {
          ch[i] *= 0.5 * (1 - Math.cos((Math.PI * i) / fadeN));
        }
      }

      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.__dpnMasterIn || ctx.destination);
      src.start(vmAudioNextTimeRef.current);
      vmAudioNextTimeRef.current += audioBuf.duration;

      setVmAudioActive(true);
      if (vmAudioActiveTimerRef.current) clearTimeout(vmAudioActiveTimerRef.current);
      vmAudioActiveTimerRef.current = setTimeout(() => setVmAudioActive(false), 550);
    } catch { }
  }, [unlockVmAudioContext]);

  const applyModelFallbackNotice = useCallback((fb) => {
    if (!fb || !fb.toModel) return;
    setSelectedModel(fb.toModel);
    setModelFallbackNotice(fb);
    if (modelFallbackTimerRef.current) clearTimeout(modelFallbackTimerRef.current);
    modelFallbackTimerRef.current = setTimeout(() => setModelFallbackNotice(null), 10000);
  }, []);

  const handleIncomingAgentActivity = useCallback((ev) => {
    try {
      const data = JSON.parse(ev.data || '{}');
      if (data.kind === 'model_fallback' && data.toModel) {
        applyModelFallbackNotice(data);
        return;
      }
      if (data.kind === 'plan_update' && Array.isArray(data.steps)) {
        setLiveTaskPlan(data.steps);
        return;
      }
      if (data.kind === 'client_media' && data.clientMedia) {
        setClientMedia(data.clientMedia);
        setComputerOpen(true);
        setComputerTab('browser');
        setBrowserUrlInput(data.clientMedia.url || '');
        if (data.clientMedia.type === 'search' && data.clientMedia.query) {
          const fullQ = String(data.clientMedia.query);
          setTypedQueryText('');
          let idx = 0;
          const t = setInterval(() => {
            idx += 2;
            setTypedQueryText(fullQ.slice(0, idx));
            if (idx >= fullQ.length) clearInterval(t);
          }, 28);
        }
        return;
      }
      if (data.kind === 'step_snapshot' && data.step) {
        setStepHistory((prev) => {
          if (prev.some((s) => s.id === data.step.id)) return prev;
          return [...prev.slice(-29), data.step];
        });
        return;
      }
      if (data.kind === 'ai_cursor') {
        setAiCursor(data);
        setComputerOpen(true);
        setComputerTab('browser');
        const xPct = Math.min(92, Math.max(4, ((data.x || 400) / 1280) * 100));
        const yPct = Math.min(90, Math.max(6, ((data.y || 260) / 800) * 100));
        if (data.action === 'click') {
          setClickRipple({ id: Date.now(), left: `${xPct}%`, top: `${yPct}%` });
          try {
            clientIframeRef.current?.contentWindow?.postMessage({ type: 'dpn_click_ring', xPct, yPct }, '*');
          } catch { }
          setActiveClickedIdx(1);
          setTimeout(() => setActiveClickedIdx(null), 900);
        } else if (data.action === 'scroll') {
          const deltaY = (data.y || 500) < 300 ? -380 : 420;
          try {
            clientSearchScrollRef.current?.scrollBy({ top: deltaY, behavior: 'smooth' });
            clientIframeRef.current?.contentWindow?.postMessage({ type: 'dpn_scroll', deltaY }, '*');
          } catch { }
        }
        if (aiCursorTimerRef.current) clearTimeout(aiCursorTimerRef.current);
        aiCursorTimerRef.current = setTimeout(() => setAiCursor(null), 6500);
        return;
      }
      if (data.kind === 'bot_status' && data.botId) {
        setWorkingBotsMap((prev) => {
          const next = { ...prev };
          if (data.status === 'working') {
            next[data.botId] = { active: true, text: data.message || 'Sedang bekerja...' };
          } else {
            delete next[data.botId];
          }
          return next;
        });
        return;
      }
      if (!data.message) return;
      if (data.kind === 'browser') {
        setComputerOpen(true);
        setComputerTab('browser');
      }
      if (data.kind === 'done' || data.kind === 'stopped') {
        setWorkingBotsMap({});
        setLiveScreenHud(data);
        if (hudClearTimerRef.current) clearTimeout(hudClearTimerRef.current);
        hudClearTimerRef.current = setTimeout(() => setLiveScreenHud(null), 4200);
        if (aiCursorTimerRef.current) clearTimeout(aiCursorTimerRef.current);
        aiCursorTimerRef.current = setTimeout(() => setAiCursor(null), data.kind === 'stopped' ? 400 : 1800);
        return;
      }
      if (data.botId) {
        setWorkingBotsMap((prev) => ({
          ...prev,
          [data.botId]: { active: true, text: data.message }
        }));
      }
      setLiveScreenHud(data);
      if (hudClearTimerRef.current) clearTimeout(hudClearTimerRef.current);
      setLiveAgentFeed((prev) => {
        if (prev.some((x) => x.id === data.id)) return prev;
        return [...prev.slice(-14), data];
      });
    } catch { }
  }, [applyModelFallbackNotice]);

  // Always keep lightweight live agent activity stream connected so sidebar animations & live timeline NEVER miss an event!
  useEffect(() => {
    if (!ownerKey) return;
    const es = new EventSource(`${API_BASE_URL}/api/office-agent/activity/stream?ownerKey=${encodeURIComponent(ownerKey)}`, { withCredentials: true });
    es.addEventListener('agent_activity', handleIncomingAgentActivity);
    return () => {
      es.removeEventListener('agent_activity', handleIncomingAgentActivity);
      es.close();
    };
  }, [ownerKey, handleIncomingAgentActivity]);

  // Server Browser VM is disabled to preserve Data Center RAM — browser runs 100% on user's device!
  // Live Real Cloud VM Screencast SSE — stays LIVE both when full Computer pane is open AND when AI is playing in the mini PiP dock!
  const hasAnyActiveAiWork = isSending || Object.values(workingBotsMap || {}).some((w) => w?.active);
  const shouldStreamLiveVm = Boolean(ownerKey) && ((computerOpen && computerTab === 'browser') || hasAnyActiveAiWork);
  useEffect(() => {
    if (!shouldStreamLiveVm) return;
    setVmStreamStatus((prev) => (liveFrameSrc ? prev : 'booting'));
    const streamUrl = `${API_BASE_URL}/api/office-agent/computer/stream?ownerKey=${encodeURIComponent(ownerKey)}`;
    const es = new EventSource(streamUrl, { withCredentials: true });

    const onStatus = (ev) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (data.state === 'booting' && !liveFrameSrc) setVmStreamStatus('booting');
      } catch { }
    };

    const onFrame = (ev) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (data.frame) {
          setClientMedia(null);
          setLiveFrameSrc(`data:image/jpeg;base64,${data.frame}`);
          setVmStreamStatus('live');
        }
        if (Array.isArray(data.tabs)) setVmTabs(data.tabs);
        if (data.url || data.title) {
          setComputerState((prev) => ({
            ...prev,
            url: data.url || prev.url,
            title: data.title || prev.title,
            status: 'online'
          }));
          if (data.url && !urlBarFocusedRef.current) {
            setBrowserUrlInput(data.url);
          }
        }
      } catch { }
    };

    const onMeta = (ev) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (Array.isArray(data.tabs)) setVmTabs(data.tabs);
        if (data.url || data.title) {
          setComputerState((prev) => ({
            ...prev,
            url: data.url || prev.url,
            title: data.title || prev.title,
            status: 'online'
          }));
          if (data.url && !urlBarFocusedRef.current) {
            setBrowserUrlInput(data.url);
          }
        }
      } catch { }
    };

    es.addEventListener('status', onStatus);
    es.addEventListener('frame', onFrame);
    es.addEventListener('meta', onMeta);
    es.addEventListener('audio', handleIncomingVmAudio);
    es.addEventListener('ai_cursor', handleIncomingAgentActivity);
    es.addEventListener('agent_activity', handleIncomingAgentActivity);
    es.onerror = () => {
      setVmStreamStatus('reconnecting');
    };

    return () => {
      es.removeEventListener('status', onStatus);
      es.removeEventListener('frame', onFrame);
      es.removeEventListener('meta', onMeta);
      es.removeEventListener('audio', handleIncomingVmAudio);
      es.removeEventListener('ai_cursor', handleIncomingAgentActivity);
      es.removeEventListener('agent_activity', handleIncomingAgentActivity);
      es.close();
    };
  }, [shouldStreamLiveVm, ownerKey, handleIncomingVmAudio, handleIncomingAgentActivity]);

  // Command Palette shortcut (Ctrl+K / Cmd+K) & Esc
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setCmdPaletteOpen(false);
        setNewMenuOpen(false);
        setHireModalOpen(false);
        setGroupModalOpen(false);
        setConnectModalApp(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Teach-a-Task live timer
  useEffect(() => {
    if (!recordingTask) return;
    const t = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recordingTask]);

  // Mobile / Android hardware back button handling (native stack order)
  useEffect(() => {
    return registerBackHandler(() => {
      if (mobileMoreOpen) { setMobileMoreOpen(false); return true; }
      if (settingsOpen) { setSettingsOpen(false); return true; }
      if (cmdPaletteOpen) { setCmdPaletteOpen(false); return true; }
      if (connectModalApp) { setConnectModalApp(null); return true; }
      if (hireModalOpen) { setHireModalOpen(false); return true; }
      if (groupModalOpen) { setGroupModalOpen(false); return true; }
      if (computerOpen && typeof window !== 'undefined' && window.innerWidth <= 920) {
        setComputerOpen(false);
        return true;
      }
      if (mobileDrawerOpen) { setMobileDrawerOpen(false); return true; }
      if (section !== 'workspace') { setSection('workspace'); return true; }
      onNavigate?.('chat');
      return true;
    });
  }, [mobileMoreOpen, cmdPaletteOpen, connectModalApp, hireModalOpen, groupModalOpen, computerOpen, mobileDrawerOpen, section, onNavigate]);

  // Derived active channel objects
  const primaryBot = useMemo(() => bots.find((b) => b.isCoordinator) || bots[0] || null, [bots]);
  const teamBots = useMemo(() => bots.filter((b) => b.id !== primaryBot?.id), [bots, primaryBot]);
  const activeBot = useMemo(() => bots.find((b) => b.id === activeBotId) || primaryBot, [bots, activeBotId, primaryBot]);
  const activeGroup = useMemo(() => groups.find((g) => g.id === activeGroupId) || groups[0] || null, [groups, activeGroupId]);

  const activeThreadMessages = useMemo(() => {
    if (channelType === 'group' && activeGroup) {
      return groupMessagesById[activeGroup.id] || [];
    }
    return activeBot ? (messagesByBot[activeBot.id] || []) : [];
  }, [channelType, activeGroup, groupMessagesById, activeBot, messagesByBot]);

  const activeMemories = useMemo(() => (activeBot ? (memoriesByBot[activeBot.id] || []) : []), [memoriesByBot, activeBot]);
  const pendingApprovals = useMemo(() => approvals.filter((a) => a.status === 'pending'), [approvals]);

  useEffect(() => {
    if (section === 'workspace' && activeThreadMessages.length > 1) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeThreadMessages.length, section, channelType, activeBotId, activeGroupId]);

  // --------------------------------------------------------------------------
  // CORE ACTIONS
  // --------------------------------------------------------------------------
  const handleSendMessage = async (overrideText = '') => {
    const text = String(overrideText || promptInput).trim();
    if (!text) return;

    // HARD CREDIT GATE: If guest free credits are exhausted, ALWAYS force Login on every send attempt!
    if (!isSending && !creditStatus.isAuthenticated && !creditStatus.unlimited && (creditStatus.exhausted || (typeof creditStatus.remaining === 'number' && creditStatus.remaining < (creditStatus.costPerMessage || 10)))) {
      openLoginGate(`Kredit gratis Office Agent Anda sudah habis (${creditStatus.remaining ?? 0}/${creditStatus.total || 30}). Silakan login untuk mengirim perintah dan melanjutkan pekerjaan.`);
      return;
    }

    // MANUS LIVE MID-TASK STEERING: If agent is ALREADY working, send instruction straight into its live steerQueue without killing the run!
    if (isSending) {
      if (isSteerSending) return;
      setIsSteerSending(true);
      if (!overrideText) setPromptInput('');
      setLiveAgentFeed((prev) => [...prev.slice(-14), {
        id: `steer_${Date.now()}`,
        kind: 'steered',
        botColor: '#0890ff',
        message: `🧭 Arahan baru dikirim: "${text}"`
      }]);
      try {
        const resp = await fetch(`${API_BASE_URL}/api/office-agent/runs/steer`, {
          method: 'POST',
          credentials: 'include',
          headers: apiHeaders,
          body: JSON.stringify({ message: text })
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.steeredActiveRun) {
          notify('ok', 'Arahan baru dikirim langsung ke agent yang sedang bekerja!');
        }
      } catch { } finally {
        setIsSteerSending(false);
      }
      return;
    }

    if (!overrideText) setPromptInput('');
    setIsSending(true);
    setReplayStepIndex(null);
    setLiveTaskPlan([]);
    setLiveAgentFeed([{
      id: `init_${Date.now()}`,
      kind: 'thinking',
      botName: activeBot?.name || 'Chief of Staff',
      botColor: activeBot?.accentColor || '#0890ff',
      message: `${activeBot?.name || 'Chief of Staff'} menerima perintah & mulai mengoordinasikan aksi...`
    }]);
    setBanner({ type: '', text: '' });

    if (recordingTask) {
      setRecordedSteps((prev) => [
        ...prev,
        { actor: activeBot?.name || 'Chief of Staff', action: 'prompt_instruction', detail: text.slice(0, 180) }
      ]);
    }

    if (sendAbortRef.current) {
      try { sendAbortRef.current.abort(); } catch { }
    }
    const controller = new AbortController();
    sendAbortRef.current = controller;

    try {
      if (channelType === 'group' && activeGroup) {
        setGroupMessagesById((prev) => ({
          ...prev,
          [activeGroup.id]: [...(prev[activeGroup.id] || []), {
            id: `tmp_${Date.now()}`,
            senderType: 'user',
            senderName: 'You',
            content: text,
            createdAt: Date.now()
          }]
        }));
        const resp = await fetch(`${API_BASE_URL}/api/office-agent/groups/${encodeURIComponent(activeGroup.id)}/run`, {
          method: 'POST',
          credentials: 'include',
          headers: apiHeaders,
          signal: controller.signal,
          body: JSON.stringify({ message: text, model: selectedModel })
        });
        const data = await safeReadJson(resp);
        if (data?.__nonJson) {
          notify('info', 'AI sedang menyelesaikan tugas di server, menyinkronkan hasil...');
          await loadBootstrap(activeBotId);
          return;
        }
        if (data?.credits) setCreditStatus(data.credits);
        if (resp.status === 402 || data?.requireLogin || data?.code === 'LOGIN_REQUIRED') {
          setGroupMessagesById((prev) => ({
            ...prev,
            [activeGroup.id]: (prev[activeGroup.id] || []).filter((m) => !String(m.id || '').startsWith('tmp_'))
          }));
          openLoginGate(data?.error);
          return;
        }
        if (!resp.ok || !data.success) throw new Error(data.error || 'Group execution failed');
        if (data.result?.leadResult?.modelFallback) {
          applyModelFallbackNotice(data.result.leadResult.modelFallback);
        }
        const snap = data.result?.leadResult?.browserSnapshot;
        if (snap?.screenshotUrl) {
          setComputerState(snap);
          setComputerOpen(true);
          setComputerTab('browser');
        }
        const firstArt = data.result?.leadResult?.artifacts?.[0];
        if (firstArt) {
          setActivePageArtifact(firstArt);
          setComputerOpen(true);
          setComputerTab('pages');
        }
        await loadBootstrap(activeBotId);
      } else if (activeBot) {
        setMessagesByBot((prev) => ({
          ...prev,
          [activeBot.id]: [...(prev[activeBot.id] || []), {
            id: `tmp_${Date.now()}`,
            senderType: 'user',
            senderName: 'You',
            content: text,
            createdAt: Date.now()
          }]
        }));
        const resp = await fetch(`${API_BASE_URL}/api/office-agent/bots/${encodeURIComponent(activeBot.id)}/run`, {
          method: 'POST',
          credentials: 'include',
          headers: apiHeaders,
          signal: controller.signal,
          body: JSON.stringify({ message: text, model: selectedModel })
        });
        const data = await safeReadJson(resp);
        if (data?.__nonJson) {
          notify('info', 'AI sedang menyelesaikan tugas di server, menyinkronkan hasil...');
          await loadBootstrap(activeBotId);
          return;
        }
        if (data?.credits) setCreditStatus(data.credits);
        if (resp.status === 402 || data?.requireLogin || data?.code === 'LOGIN_REQUIRED') {
          setMessagesByBot((prev) => ({
            ...prev,
            [activeBot.id]: (prev[activeBot.id] || []).filter((m) => !String(m.id || '').startsWith('tmp_'))
          }));
          openLoginGate(data?.error);
          return;
        }
        if (!resp.ok || !data.success) throw new Error(data.error || 'Execution failed');
        if (data.result?.modelFallback) {
          applyModelFallbackNotice(data.result.modelFallback);
        }
        if (Array.isArray(data.result?.taskPlan) && data.result.taskPlan.length > 0) {
          setLiveTaskPlan(data.result.taskPlan);
        }
        if (Array.isArray(data.result?.toolSteps) && data.result.toolSteps.length > 0) {
          setStepHistory((prev) => {
            const existingIds = new Set(prev.map((x) => x.id));
            const merged = [...prev];
            for (const st of data.result.toolSteps) {
              if (!existingIds.has(st.id)) merged.push(st);
            }
            return merged.slice(-30);
          });
        }
        if (data.result?.browserSnapshot?.clientMedia) {
          setClientMedia(data.result.browserSnapshot.clientMedia);
          setComputerState(data.result.browserSnapshot);
          setBrowserUrlInput(data.result.browserSnapshot.url || '');
          setComputerOpen(true);
          setComputerTab('browser');
        } else if (data.result?.browserSnapshot?.screenshotUrl || data.result?.browserSnapshot?.requestTakeover) {
          setClientMedia(null);
          setComputerState(data.result.browserSnapshot);
          setComputerOpen(true);
          setComputerTab('browser');
          if (data.result.browserSnapshot.requestTakeover) {
            setTakeoverActive(true);
            notify('info', data.result.browserSnapshot.takeoverReason || 'Silakan selesaikan login di layar Cloud Computer, lalu klik Selesai.');
          }
        } else if (data.result?.artifacts?.length > 0) {
          setActivePageArtifact(data.result.artifacts[0]);
          setComputerOpen(true);
          setComputerTab('pages');
        }
        await loadBootstrap(activeBot.id);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        notify('error', err.message);
      }
      await loadBootstrap(activeBotId);
    } finally {
      if (sendAbortRef.current === controller) sendAbortRef.current = null;
      setIsSending(false);
    }
  };

  const handleStopAgent = async () => {
    try { sendAbortRef.current?.abort(); } catch { }
    sendAbortRef.current = null;
    setIsSending(false);
    setWorkingBotsMap({});
    setAiCursor(null);
    setLiveScreenHud({ kind: 'stopped', message: 'Agent dihentikan oleh Anda.' });
    notify('info', 'Agent dihentikan.');
    try {
      await fetch(`${API_BASE_URL}/api/office-agent/runs/stop`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders
      });
    } catch { }
    await loadBootstrap(activeBotId);
  };

  // Ultra-low-latency direct input to Live Cloud Computer (click, dblclick, wheel, type, key, tabs)
  const sendLiveVmInput = useCallback(async (payload) => {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/computer/input`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify(payload)
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.success) {
        if (Array.isArray(data.tabs)) setVmTabs(data.tabs);
        if (data.url && !urlBarFocusedRef.current) setBrowserUrlInput(data.url);
        if (data.url || data.title) {
          setComputerState((prev) => ({ ...prev, url: data.url || prev.url, title: data.title || prev.title, status: 'online' }));
        }
        if (recordingTask && data.stepRecorded) {
          setRecordedSteps((prev) => [
            ...prev,
            { actor: activeBot?.name || 'Chief of Staff', ...data.stepRecorded }
          ]);
        }
      }
      return data;
    } catch {
      return null;
    }
  }, [apiHeaders, recordingTask, activeBot?.name]);

  const mapPointerToVmCoords = (e) => {
    const targetEl = vmImgRef.current || e.currentTarget;
    const rect = targetEl.getBoundingClientRect();
    const relX = Math.min(1, Math.max(0, (e.clientX - rect.left) / (rect.width || 1)));
    const relY = Math.min(1, Math.max(0, (e.clientY - rect.top) / (rect.height || 1)));
    return {
      x: Math.round(relX * 1280),
      y: Math.round(relY * 800),
      pctX: relX * 100,
      pctY: relY * 100
    };
  };

  // Live Cloud Computer Browser Navigation & Direct Interactive Controls
  const handleBrowserNavigate = async (e) => {
    e?.preventDefault();
    if (!browserUrlInput.trim() || browserBusy) return;
    setBrowserBusy(true);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/computer/browser/navigate`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ url: browserUrlInput.trim() })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Navigation failed');
      setComputerState(data.computerState);
      if (data.computerState?.clientMedia) {
        setClientMedia(data.computerState.clientMedia);
      } else {
        setClientMedia(null);
      }
      if (Array.isArray(data.computerState?.tabs)) setVmTabs(data.computerState.tabs);
      setBrowserUrlInput(data.computerState.url);
      if (recordingTask) {
        setRecordedSteps((prev) => [
          ...prev,
          { actor: activeBot?.name || 'Chief of Staff', action: 'browser_preview', detail: `Navigate to ${data.computerState.url}` }
        ]);
      }
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleViewportClick = async (e) => {
    if (!takeoverActive || !liveFrameSrc) return;
    if (vmAudioEnabledRef.current) unlockVmAudioContext();
    const isTouchMobile = typeof window !== 'undefined' && (window.innerWidth <= 920 || window.matchMedia?.('(pointer: coarse)')?.matches);
    if (!isTouchMobile) {
      vmViewportRef.current?.focus();
    }
    const { x, y, pctX, pctY } = mapPointerToVmCoords(e);
    setClickRipple({ id: Date.now(), left: `${pctX}%`, top: `${pctY}%` });
    setTimeout(() => setClickRipple(null), 420);

    if (takeoverTextInput.trim()) {
      const textToType = takeoverTextInput.trim();
      setTakeoverTextInput('');
      await sendLiveVmInput({ action: 'type', x, y, text: textToType });
    } else {
      await sendLiveVmInput({ action: 'click', x, y });
    }
  };

  const handleOpenMobileVmKeyboard = () => {
    if (vmTextInputRef.current) {
      vmTextInputRef.current.focus();
      vmTextInputRef.current.click();
    }
  };

  const handleSubmitVmText = async (pressEnter = false) => {
    const val = takeoverTextInput;
    if (!val) {
      if (pressEnter) await handleBrowserControlAction('key', { key: 'Enter' });
      return;
    }
    setTakeoverTextInput('');
    await sendLiveVmInput({ action: 'type', text: val, pressEnter });
  };

  const handleViewportDoubleClick = async (e) => {
    if (!takeoverActive || !liveFrameSrc) return;
    const { x, y } = mapPointerToVmCoords(e);
    await sendLiveVmInput({ action: 'dblclick', x, y });
  };

  const handleViewportWheel = (e) => {
    if (!takeoverActive || !liveFrameSrc) return;
    const now = Date.now();
    if (now - lastWheelAtRef.current < 90) return;
    lastWheelAtRef.current = now;
    const { x, y } = mapPointerToVmCoords(e);
    sendLiveVmInput({ action: 'wheel', x, y, deltaX: e.deltaX || 0, deltaY: e.deltaY || 240 });
  };

  const handleViewportKeyDown = (e) => {
    if (!takeoverActive || !liveFrameSrc) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
    e.preventDefault();
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      sendLiveVmInput({ action: 'type', text: e.key });
    } else {
      sendLiveVmInput({
        action: 'key',
        key: e.key,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        metaKey: e.metaKey
      });
    }
  };

  const handleOpenCloudApp = async (appKey, enableTakeover = true) => {
    if (browserBusy) return;
    setComputerOpen(true);
    setComputerTab('browser');
    if (enableTakeover) setTakeoverActive(true);
    setBrowserBusy(true);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/computer/browser/navigate`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ app: appKey })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed to launch cloud app');
      setComputerState(data.computerState);
      if (data.computerState?.clientMedia) {
        setClientMedia(data.computerState.clientMedia);
      } else {
        setClientMedia(null);
      }
      if (Array.isArray(data.computerState?.tabs)) setVmTabs(data.computerState.tabs);
      setBrowserUrlInput(data.computerState.url);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleStartOfficialOAuth = async (provider, customMcpUrl = '', customName = '') => {
    try {
      if (provider === 'google_workspace') {
        const resp = await fetch(`${API_BASE_URL}/api/office-agent/oauth/google/start`, {
          method: 'POST',
          credentials: 'include',
          headers: apiHeaders,
          body: JSON.stringify({})
        });
        const data = await safeReadJson(resp);
        if (data.success && data.authorizeUrl) {
          if (data.state) setPendingOAuthStateId(data.state);
          window.open(data.authorizeUrl, 'dpn_oauth_popup', 'width=560,height=720');
          return;
        }
        notify('info', data.message || 'Membuka Google Docs langsung di Cloud Computer (login tersimpan permanen).');
        handleOpenCloudApp('google_docs', true);
        return;
      }

      const resp = await fetch(`${API_BASE_URL}/api/office-agent/oauth/mcp/start`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ provider, mcpUrl: customMcpUrl, name: customName })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success || !data.authorizeUrl) {
        throw new Error(data.error || `OAuth ${provider} gagal dimulai`);
      }
      if (data.state) setPendingOAuthStateId(data.state);
      const popup = window.open(data.authorizeUrl, 'dpn_oauth_popup', 'width=560,height=740');
      if (!popup) {
        window.location.href = data.authorizeUrl;
      } else {
        notify('info', `Jendela login resmi ${data.name} dibuka — klik Izinkan/Allow untuk menyinkronkan MCP asli!`);
      }
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleBrowserControlAction = async (action, extra = {}) => {
    await sendLiveVmInput({ action, ...extra });
  };

  const handleViewportScroll = async (deltaY) => {
    await sendLiveVmInput({ action: 'wheel', x: 640, y: 400, deltaX: 0, deltaY });
  };

  // Switch Cloud Computer focus to the active AI employee's own browser tab when clicking a bot!
  useEffect(() => {
    if (!computerOpen || computerTab !== 'browser' || channelType !== 'bot' || !activeBotId) return;
    const hasOwnedTab = vmTabs.some((tb) => tb.botId === activeBotId && !tb.active);
    if (hasOwnedTab) {
      sendLiveVmInput({ action: 'focus_bot_tab', botId: activeBotId });
    }
  }, [activeBotId, channelType]);

  // Upload user-created design into Shared Office Asset Vault (custody: Canva Creative Lead, logged by Leader AI!)
  const handleUploadUserDesign = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 9 * 1024 * 1024) {
      notify('error', 'Ukuran file maksimal 9 MB.');
      return;
    }
    setUploadingAsset(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Gagal membaca file'));
        reader.readAsDataURL(file);
      });
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/assets/upload`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          title: file.name.replace(/\.[^.]+$/, ''),
          filename: file.name,
          dataUrl,
          notes: `Desain buatan User (${file.name}) — disimpan untuk diserahkan ke tim Instagram / Canva saat ditagih.`
        })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Upload desain gagal');
      if (Array.isArray(data.assets)) setOfficeAssets(data.assets);
      if (Array.isArray(data.journeyLogs)) setJourneyLogs(data.journeyLogs);
      notify('ok', `Desain User "${data.asset.title}" disimpan ke Asset Vault (penjaga: Canva Creative Lead) & dicatat oleh Chief of Staff!`);
      setComputerOpen(true);
      setComputerTab('files');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setUploadingAsset(false);
    }
  };

  // Live Cloud VM Terminal
  const handleRunTerminal = async (e) => {
    e.preventDefault();
    const cmd = terminalInput.trim();
    if (!cmd || terminalBusy) return;
    setTerminalInput('');
    setTerminalBusy(true);
    setTerminalLog((prev) => [...prev, { type: 'cmd', text: `$ ${cmd}` }]);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/computer/terminal`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ command: cmd })
      });
      const data = await safeReadJson(resp);
      if (data.stdout) setTerminalLog((prev) => [...prev, { type: 'out', text: data.stdout }]);
      if (data.stderr) setTerminalLog((prev) => [...prev, { type: 'err', text: data.stderr }]);
      if (data.error) setTerminalLog((prev) => [...prev, { type: 'err', text: data.error }]);
      if (Array.isArray(data.files)) setWorkspaceFiles(data.files);
    } catch (err) {
      setTerminalLog((prev) => [...prev, { type: 'err', text: err.message }]);
    } finally {
      setTerminalBusy(false);
    }
  };

  // Teach a Task (Show-a-Bot) Start & Compile
  const handleStartTeachTask = () => {
    setSection('workspace');
    setComputerOpen(true);
    setComputerTab('browser');
    setTakeoverActive(true);
    setRecordingTask(true);
    setRecordingSeconds(0);
    setRecordedSteps([]);
    setCompileSkillName('');
    notify('info', 'Teach-a-Task Recording aktif! Lakukan langkah di Cloud Browser atau chat, lalu klik Stop & Compile.');
  };

  const handleStopAndCompileTask = async () => {
    const finalName = compileSkillName.trim() || `Demonstrated Workflow ${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
    const stepsToSave = recordedSteps.length > 0
      ? recordedSteps
      : [{ actor: activeBot?.name || 'Chief of Staff', action: 'browser_preview', detail: `Inspect ${browserUrlInput} and summarize findings` }];
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/skills`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          botId: activeBot?.id || '',
          name: finalName,
          triggerPhrase: finalName.toLowerCase(),
          steps: stepsToSave
        })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed to compile skill');
      setRecordingTask(false);
      setTakeoverActive(false);
      notify('ok', `Skill "${data.skill.name}" berhasil dikompilasi (${stepsToSave.length} langkah)!`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      notify('error', err.message);
    }
  };

  // Bot & Group CRUD
  const handleCreateBot = async (e) => {
    e.preventDefault();
    if (!newBotForm.name.trim()) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/bots`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify(newBotForm)
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Cannot create bot');
      setHireModalOpen(false);
      setNewBotForm({ name: '', role: '', accentColor: '#0890ff', model: 'nemotron-3.5-super-vl', systemRules: '' });
      setChannelType('bot');
      setSection('workspace');
      notify('ok', `Bot "${data.bot.name}" siap di Cloud Computer.`);
      await loadBootstrap(data.bot.id);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleCreateGroup = async (e) => {
    e.preventDefault();
    if (!newGroupForm.name.trim() || newGroupForm.memberBotIds.length < 2) {
      notify('error', 'Pilih minimal 2 bot untuk membuat Group Chat.');
      return;
    }
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/groups`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          ...newGroupForm,
          leadBotId: newGroupForm.memberBotIds[0]
        })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed creating group');
      setGroupModalOpen(false);
      setNewGroupForm({ name: '', description: '', memberBotIds: [] });
      setChannelType('group');
      setActiveGroupId(data.group.id);
      setSection('workspace');
      notify('ok', `Group #${data.group.name} dibuat!`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleClearCurrentThread = async () => {
    if (channelType === 'group' && activeGroup) {
      await fetch(`${API_BASE_URL}/api/office-agent/groups/${encodeURIComponent(activeGroup.id)}/messages`, {
        method: 'DELETE',
        credentials: 'include',
        headers: apiHeaders
      });
    } else if (activeBot) {
      await fetch(`${API_BASE_URL}/api/office-agent/bots/${encodeURIComponent(activeBot.id)}/messages`, {
        method: 'DELETE',
        credentials: 'include',
        headers: apiHeaders
      });
    }
    await loadBootstrap(activeBotId);
    notify('ok', 'Percakapan dibersihkan.');
  };

  // Connectors & Secure Forms
  const openConnectModal = (appMeta) => {
    setConnectModalApp(appMeta);
    setConnModalForm({
      label: appMeta.name,
      igUserId: '',
      accessToken: '',
      refreshToken: '',
      scopes: appMeta.defaultScopes || ''
    });
  };

  const handleSaveVaultConnection = async (e) => {
    e.preventDefault();
    if (!connectModalApp) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/connections`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          provider: connectModalApp.provider,
          ...connModalForm
        })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed saving connection');
      setConnectModalApp(null);
      notify('ok', `${connectModalApp.name} terenkripsi AES-256-GCM di Vault!`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleInlineSecureFormSubmit = async (formReq) => {
    const vals = inlineSecureInputs[formReq.id] || {};
    if (!vals.accessToken?.trim()) {
      notify('error', 'Masukkan Access Token / API Secret pada Secure Form.');
      return;
    }
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/connections`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          provider: formReq.provider,
          label: vals.label || formReq.label || formReq.provider,
          igUserId: vals.igUserId || '',
          accessToken: vals.accessToken.trim()
        })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Vault save failed');
      setInlineSecureSaved((p) => ({ ...p, [formReq.id]: data.connection.meta?.tokenPreview || 'Encrypted' }));
      setInlineSecureInputs((p) => ({ ...p, [formReq.id]: {} }));
      notify('ok', 'Kredensial disimpan langsung ke AES-256-GCM Vault (tidak masuk transkrip LLM).');
      await loadBootstrap(activeBotId);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleTestConnection = async (connId) => {
    const resp = await fetch(`${API_BASE_URL}/api/office-agent/connections/${encodeURIComponent(connId)}/test`, {
      method: 'POST',
      credentials: 'include',
      headers: apiHeaders
    });
    const data = await safeReadJson(resp);
    setConnTestResults((p) => ({ ...p, [connId]: data }));
  };

  const handleRevokeConnection = async (connId) => {
    await fetch(`${API_BASE_URL}/api/office-agent/connections/${encodeURIComponent(connId)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: apiHeaders
    });
    await loadBootstrap(activeBotId);
    notify('ok', 'Koneksi dicabut dari Vault.');
  };

  // Custom MCP (with Claude-style automatic OAuth 2.1 + DCR discovery when endpoint returns 401!)
  const handleAddMcp = async (e) => {
    e.preventDefault();
    const cleanName = newMcpForm.name.trim();
    const cleanEndpoint = newMcpForm.endpoint.trim();
    if (!cleanName || !cleanEndpoint) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/mcp`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify(newMcpForm)
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'MCP connect failed');
      setNewMcpForm({ name: '', transport: 'streamable_http', endpoint: '', authHeader: '' });
      if (data.needsOAuth) {
        notify('info', `${cleanName} dilindungi OAuth 2.1 — membuka jendela login resmi secara otomatis...`);
        await handleStartOfficialOAuth('custom_mcp', cleanEndpoint, cleanName);
        return;
      }
      notify('ok', data.syncError ? `MCP disimpan (${data.syncError})` : `MCP terhubung: ${data.toolsDiscovered || 0} tools ditemukan.`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleSyncMcp = async (id) => {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/mcp/${encodeURIComponent(id)}/sync`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'MCP sync error');
      notify('ok', `tools/list berhasil: ${(data.tools || []).length} tools.`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleQuickInvokeMcpTool = async (srv, tool) => {
    const runKey = `${srv.id}:${tool.name}`;
    setRunningMcpKey(runKey);
    try {
      const sampleArgsMap = {
        search_web_live: { query: 'AI productivity trends 2026', limit: 4 },
        extract_news_brief: { topic: 'AI agents' },
        fetch_webpage_markdown: { url: 'https://example.com' },
        capture_site_screenshot: { url: 'https://example.com' },
        generate_ig_poster: { filename: `mcp-poster-${Date.now()}.png`, title: 'DeeperNova MCP Studio', subtitle: 'Generated live via Built-in Creative MCP' },
        generate_square_banner: { filename: `mcp-banner-${Date.now()}.png`, title: 'DeeperNova Office', subtitle: 'Ready Out of the Box' },
        generate_html_landing_page: { filename: 'mcp-demo-page.html', html: '<html><body style="font-family:sans-serif;padding:40px"><h1>DeeperNova MCP Page</h1><p>Generated live by Design MCP.</p></body></html>' },
        create_executive_markdown: { path: 'reports/mcp-check.md', content: '# Executive Check\nGenerated directly by Office Docs MCP.' },
        create_csv_spreadsheet: { path: 'reports/mcp-tracker.csv', headers: ['Task', 'Owner', 'Status'], rows: [['Setup MCP', 'Office Agent', 'Online']] },
        analyze_workspace_files: {},
        run_python_analytics: { code: 'print("Python MCP OK:", sum([10, 20, 30]))' },
        canva_check_or_list: { limit: 5 },
        instagram_check_quota: {},
        instagram_stage_post: { caption: 'Test staged post from DeeperNova Social MCP #DeeperNova' },
        schedule_office_routine: { name: 'Daily MCP Digest', prompt: 'Summarize workspace files & latest AI news.', scheduleExpr: 'daily:09:00' }
      };
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/mcp/${encodeURIComponent(srv.id)}/invoke`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ toolName: tool.name, arguments: sampleArgsMap[tool.name] || {} })
      });
      const data = await safeReadJson(resp);
      setMcpToolOutputs((prev) => ({ ...prev, [srv.id]: { tool: tool.name, ok: data.success, result: data.result || data.error } }));
      if (data.success) {
        notify('ok', `MCP ${tool.name} berhasil dieksekusi!`);
        await loadBootstrap(activeBotId);
      } else {
        notify('error', data.error || 'MCP invoke failed');
      }
    } catch (err) {
      setMcpToolOutputs((prev) => ({ ...prev, [srv.id]: { tool: tool.name, ok: false, result: err.message } }));
      notify('error', err.message);
    } finally {
      setRunningMcpKey('');
    }
  };

  // Routines
  const handleCreateRoutine = async (e) => {
    e.preventDefault();
    if (!newRoutineForm.name.trim() || !newRoutineForm.prompt.trim()) return;
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/routines`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          ...newRoutineForm,
          botId: newRoutineForm.botId || activeBot?.id || bots[0]?.id
        })
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Failed creating routine');
      setNewRoutineForm((p) => ({ ...p, name: '', prompt: '' }));
      notify('ok', `Routine "${data.routine.name}" dijadwalkan!`);
      await loadBootstrap(activeBotId);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleToggleRoutine = async (r) => {
    await fetch(`${API_BASE_URL}/api/office-agent/routines/${encodeURIComponent(r.id)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: apiHeaders,
      body: JSON.stringify({ enabled: !r.enabled })
    });
    await loadBootstrap(activeBotId);
  };

  const handleRunRoutineNow = async (r) => {
    setRunningRoutineId(r.id);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/routines/${encodeURIComponent(r.id)}/run`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders
      });
      const data = await safeReadJson(resp);
      if (!resp.ok || !data.success) throw new Error(data.error || 'Routine failed');
      notify('ok', `Routine "${r.name}" selesai.`);
      await loadBootstrap(r.botId);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setRunningRoutineId('');
    }
  };

  const handleBrowserAgentRun = async () => {
    if (browserBusy || isSending) return;
    const task = String(promptInput || '').trim();
    const targetUrl = String(browserUrlInput || '').trim();
    if (!activeBot?.id) {
      notify('error', 'Pilih satu Office Bot terlebih dahulu.');
      return;
    }
    if (!task && (!targetUrl || targetUrl === 'desktop://home')) {
      notify('error', 'Masukkan tugas atau URL target dulu.');
      return;
    }

    setBrowserBusy(true);
    setIsSending(true);
    setComputerOpen(true);
    setComputerTab('browser');
    setTakeoverActive(false);
    setLiveAgentFeed((prev) => [...prev.slice(-14), {
      id: `browser_run_${Date.now()}`,
      kind: 'thinking',
      botName: activeBot.name,
      botColor: activeBot.accentColor || '#0890ff',
      message: 'Browser Agent mulai: merencanakan, membuka layar, mengoperasikan, lalu memverifikasi hasil.'
    }]);

    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/computer/agent/run`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({
          botId: activeBot.id,
          task,
          url: targetUrl !== 'desktop://home' ? targetUrl : '',
          model: selectedModel
        })
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 402 || data?.requireLogin || data?.code === 'LOGIN_REQUIRED') {
        openLoginGate(data?.error);
        return;
      }
      if (!resp.ok || !data.success) throw new Error(data.error || 'Browser Agent gagal dijalankan');
      if (data?.credits) setCreditStatus(data.credits);
      if (Array.isArray(data.result?.taskPlan)) setLiveTaskPlan(data.result.taskPlan);
      if (Array.isArray(data.result?.toolSteps)) {
        setStepHistory((prev) => [...prev, ...data.result.toolSteps].slice(-30));
      }
      if (data.result?.browserSnapshot?.clientMedia) {
        setClientMedia(data.result.browserSnapshot.clientMedia);
        setComputerState(data.result.browserSnapshot);
        setBrowserUrlInput(data.result.browserSnapshot.url || targetUrl);
      } else if (data.result?.browserSnapshot?.screenshotUrl) {
        setComputerState(data.result.browserSnapshot);
        setBrowserUrlInput(data.result.browserSnapshot.url || targetUrl);
      }
      notify('ok', data.result?.finalReply ? 'Browser Agent selesai & hasil sudah diverifikasi.' : 'Browser Agent selesai.');
      await loadBootstrap(activeBot.id);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBrowserBusy(false);
      setIsSending(false);
    }
  };

  const handleStartBotLongPress = useCallback((botId) => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressFiredRef.current = false;
    longPressTimerRef.current = setTimeout(() => {
      longPressFiredRef.current = true;
      setLongPressBotId(botId);
    }, 520);
  }, []);

  const handleCancelBotLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const handleDeleteBot = useCallback(async (bot) => {
    if (!bot?.id || bot.isCoordinator || deletingBotId) return;
    setDeletingBotId(bot.id);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/bots/${encodeURIComponent(bot.id)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: apiHeaders
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success) throw new Error(data.error || 'Gagal menghapus karyawan AI');
      setLongPressBotId('');
      notify('ok', `Karyawan "${bot.name}" berhasil dihapus dari tim.`);
      const nextBotId = activeBotId === bot.id ? (bots.find((x) => x.isCoordinator)?.id || '') : activeBotId;
      await loadBootstrap(nextBotId);
    } catch (err) {
      notify('error', err.message || 'Gagal menghapus karyawan');
    } finally {
      setDeletingBotId('');
    }
  }, [apiHeaders, deletingBotId, activeBotId, bots]);

  // Memory & Approvals
  const handleAddMemory = async (e) => {
    e.preventDefault();
    if (!activeBot || !newMemForm.content.trim()) return;
    const resp = await fetch(`${API_BASE_URL}/api/office-agent/bots/${encodeURIComponent(activeBot.id)}/memories`, {
      method: 'POST',
      credentials: 'include',
      headers: apiHeaders,
      body: JSON.stringify(newMemForm)
    });
    if (resp.ok) {
      setNewMemForm((p) => ({ ...p, content: '' }));
      notify('ok', 'Durable memory tersimpan.');
      await loadBootstrap(activeBot.id);
    }
  };

  const handleDecideApproval = async (apr, decision) => {
    try {
      const editedPayload = (editingApprovalId === apr.id && editedCaption !== '') ? { caption: editedCaption } : null;
      const resp = await fetch(`${API_BASE_URL}/api/office-agent/approvals/${encodeURIComponent(apr.id)}/decide`, {
        method: 'POST',
        credentials: 'include',
        headers: apiHeaders,
        body: JSON.stringify({ decision, editedPayload })
      });
      const data = await safeReadJson(resp);
      setEditingApprovalId('');
      setEditedCaption('');
      if (data.error) notify('error', data.error);
      else notify('ok', decision === 'approve' ? 'Disetujui & dieksekusi!' : 'Aksi ditolak.');
      await loadBootstrap(activeBotId);
    } catch (err) {
      notify('error', err.message);
    }
  };

  // Filtered Connectors Catalog
  const filteredCatalog = useMemo(() => {
    const q = connectorSearch.trim().toLowerCase();
    return CONNECTORS_CATALOG.filter((item) => {
      const catOk = connectorCategory === 'All' || item.category === connectorCategory;
      const qOk = !q || item.name.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [connectorSearch, connectorCategory]);

  // Filtered Roster
  const filteredBots = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return teamBots.filter((b) => !q || b.name.toLowerCase().includes(q) || b.role.toLowerCase().includes(q));
  }, [teamBots, rosterSearch]);

  const filteredGroups = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return groups.filter((g) => !q || g.name.toLowerCase().includes(q));
  }, [groups, rosterSearch]);

  // Command Palette Items
  const paletteActions = useMemo(() => {
    const items = [
      ...bots.map((b) => ({
        id: `bot_${b.id}`,
        group: 'Bots',
        label: b.name,
        sub: b.role,
        run: () => { setChannelType('bot'); setActiveBotId(b.id); setSection('workspace'); }
      })),
      ...groups.map((g) => ({
        id: `grp_${g.id}`,
        group: 'Group Chats',
        label: `#${g.name}`,
        sub: `${g.memberBotIds?.length || 0} bots collaborating`,
        run: () => { setChannelType('group'); setActiveGroupId(g.id); setSection('workspace'); }
      })),
      { id: 'act_new_bot', group: 'Actions', label: 'Create New Specialist Bot', sub: 'Add an AI teammate', run: () => setHireModalOpen(true) },
      { id: 'act_new_grp', group: 'Actions', label: 'Start Multi-Bot Group Chat', sub: 'Combine 2-6 bots', run: () => setGroupModalOpen(true) },
      { id: 'act_teach', group: 'Actions', label: 'Teach a Task (Show-a-Bot)', sub: 'Record workflow into reusable Skill', run: handleStartTeachTask },
      { id: 'act_comp', group: 'View', label: computerOpen ? 'Hide Cloud Computer Preview' : 'Open Cloud Computer Preview', sub: 'Browser · Pages · Terminal · Files', run: () => setComputerOpen((v) => !v) },
      { id: 'act_conn', group: 'View', label: 'Open Connectors & MCP Catalog', sub: 'Canva, Instagram, Workspace, Custom MCP', run: () => setSection('connectors') },
      { id: 'act_theme', group: 'Appearance', label: `Switch to ${theme === 'dark' ? 'Light' : 'GrokNight Dark'} Mode`, sub: 'Toggle UI theme', run: toggleTheme }
    ];
    const q = cmdQuery.trim().toLowerCase();
    return q ? items.filter((i) => i.label.toLowerCase().includes(q) || i.sub.toLowerCase().includes(q)) : items;
  }, [bots, groups, computerOpen, theme, cmdQuery, toggleTheme]);

  // --------------------------------------------------------------------------
  // RENDER MESSAGE ITEM (BOT OR GROUP STREAM)
  // --------------------------------------------------------------------------
  const renderStreamMessage = (msg) => {
    let meta = {};
    try { meta = msg.metadataJson ? JSON.parse(msg.metadataJson) : (msg.metadata || {}); } catch { }
    const isUser = msg.senderType === 'user';
    const senderBot = bots.find((b) => b.id === msg.senderBotId || b.name === msg.senderName);
    const accentColor = msg.senderColor || senderBot?.accentColor || activeBot?.accentColor || '#0890ff';

    return (
      <div key={msg.id} className={`gb-msg-wrap ${isUser ? 'is-user' : 'is-bot'}`}>
        {!isUser && (
          <BotFaceAvatar
            kind={senderBot || activeBot || msg.senderName}
            color={accentColor}
            size={36}
            isPrimary={Boolean(senderBot?.isCoordinator)}
          />
        )}
        <div className="gb-msg-content" style={{ '--bot-accent': accentColor }}>
          <div className="gb-msg-header">
            <span className="gb-msg-author">{msg.senderName || (isUser ? 'You' : activeBot?.name)}</span>
            <div className="gb-msg-badges">
              {msg.senderType === 'routine' && <span className="gb-badge gb-badge-amber">Routine</span>}
              {meta.delegatedBy && <span className="gb-badge gb-badge-blue">via {meta.delegatedBy}</span>}
              {meta.modelUsed && <span className="gb-badge">{meta.modelUsed}</span>}
              {meta.durationMs && <span className="gb-badge">{(meta.durationMs / 1000).toFixed(1)}s</span>}
              <span className="gb-msg-time">{formatTime(msg.createdAt)}</span>
            </div>
          </div>

          {/* Inter-bot bridge delegation log */}
          {Array.isArray(meta.bridgeEvents) && meta.bridgeEvents.length > 0 && (
            <div className="gb-bridge-trace">
              <div className="gb-trace-label">Multi-Bot Coordination (`agent-bridge`)</div>
              {meta.bridgeEvents.map((ev) => (
                <div key={ev.id} className="gb-bridge-row">
                  <span className="gb-bridge-route">{ev.from} → {ev.to}</span>
                  <span className="gb-bridge-desc">{ev.task}</span>
                </div>
              ))}
            </div>
          )}

          {/* Manus Completed Task Checklist (`todo.md`) */}
          {Array.isArray(meta.taskPlan) && meta.taskPlan.length > 0 && (
            <div className="gb-manus-msg-plan">
              <div className="gb-manus-msg-plan-head">
                <CdnIcon name="check-square" size={13} />
                <span>Rencana Tugas (`todo.md`) — {meta.taskPlan.filter((s) => s.status === 'done').length}/{meta.taskPlan.length} selesai</span>
              </div>
              {meta.taskPlan.map((ps) => (
                <div key={ps.id || ps.title} className={`gb-manus-plan-item is-${ps.status}`}>
                  <CdnIcon name={ps.status === 'done' ? 'check' : ps.status === 'in_progress' ? 'loader-2' : 'circle'} size={12} spin={ps.status === 'in_progress'} />
                  <span>{ps.title}</span>
                </div>
              ))}
            </div>
          )}

          {/* Manus Interactive Clickable Action Pills -> Click any pill to jump Manus's Computer to that step's snapshot! */}
          {Array.isArray(meta.toolSteps) && meta.toolSteps.length > 0 && (
            <div className="gb-tool-row">
              {meta.toolSteps.map((st, sIdx) => (
                <button
                  key={st.id || sIdx}
                  type="button"
                  className={`gb-manus-action-pill is-${st.status}`}
                  title={st.url ? `${st.label || st.name} (${st.url}) — Klik untuk lihat layar langkah ini` : (st.label || st.name)}
                  onClick={() => {
                    setComputerOpen(true);
                    setComputerTab('browser');
                    if (st.screenshotUrl) {
                      setStepHistory((prev) => {
                        const foundIdx = prev.findIndex((p) => p.id === st.id);
                        if (foundIdx >= 0) {
                          setReplayStepIndex(foundIdx);
                          return prev;
                        }
                        const next = [...prev, st].slice(-30);
                        setReplayStepIndex(next.length - 1);
                        return next;
                      });
                    } else {
                      setReplayStepIndex(null);
                    }
                  }}
                >
                  <CdnIcon name={getManusToolIcon(st.name)} size={12} />
                  <span className="gb-manus-pill-txt">{st.label || st.name}</span>
                  {st.screenshotUrl && <CdnIcon name="arrow-up-right" size={11} />}
                </button>
              ))}
            </div>
          )}

          <div className="gb-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content || ''}</ReactMarkdown>
          </div>

          {/* Grok Bot Inline Encrypted Secure Forms */}
          {Array.isArray(meta.secureForms) && meta.secureForms.length > 0 && (
            <div className="gb-secure-stack">
              {meta.secureForms.map((sf) => {
                const savedPreview = inlineSecureSaved[sf.id];
                const vals = inlineSecureInputs[sf.id] || {};
                return (
                  <div key={sf.id} className="gb-secure-card">
                    <div className="gb-secure-head">
                      <span className="gb-lock-badge">AES-256-GCM Secure Form</span>
                      <strong>{sf.label || sf.provider}</strong>
                    </div>
                    <p className="gb-muted">{sf.reason}</p>
                    {savedPreview ? (
                      <div className="gb-secure-done">Encrypted &amp; stored in Vault ({savedPreview}) — hidden from chat history.</div>
                    ) : (
                      <div className="gb-secure-fields">
                        {sf.provider === 'instagram' && (
                          <input
                            type="text"
                            placeholder="Instagram Business User ID"
                            value={vals.igUserId || ''}
                            onChange={(e) => setInlineSecureInputs((p) => ({ ...p, [sf.id]: { ...vals, igUserId: e.target.value } }))}
                          />
                        )}
                        <input
                          type="password"
                          placeholder="Paste Access Token / Secret (encrypted directly to Vault)"
                          value={vals.accessToken || ''}
                          onChange={(e) => setInlineSecureInputs((p) => ({ ...p, [sf.id]: { ...vals, accessToken: e.target.value } }))}
                        />
                        <button type="button" className="gb-btn-blue" onClick={() => handleInlineSecureFormSubmit(sf)}>
                          Encrypt &amp; Submit Securely
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Inline Artifact Cards -> Open directly in right-hand Pages pane */}
          {Array.isArray(meta.artifacts) && meta.artifacts.length > 0 && (
            <div className="gb-artifact-strip">
              {meta.artifacts.map((art, i) => {
                const mediaUrl = art.mediaId
                  ? `${API_BASE_URL}/api/office-agent/media/${encodeURIComponent(art.mediaId)}`
                  : `${API_BASE_URL}/api/office-agent/workspace/file?path=${encodeURIComponent(art.path)}&ownerKey=${encodeURIComponent(ownerKey)}`;
                return (
                  <button
                    key={`${art.path}_${i}`}
                    type="button"
                    className="gb-artifact-pill"
                    onClick={() => {
                      setActivePageArtifact({ ...art, previewUrl: mediaUrl });
                      setComputerOpen(true);
                      setComputerTab('pages');
                    }}
                  >
                    {art.kind === 'image' && <img src={mediaUrl} alt={art.path} />}
                    <div>
                      <strong>{art.path}</strong>
                      <span>Open in Pages pane →</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* GrokBot 1-Click Proactive Next-Action Suggestions */}
          {!isUser && Array.isArray(meta.suggestedFollowUps) && meta.suggestedFollowUps.length > 0 && (
            <div className="gb-grok-followups">
              {meta.suggestedFollowUps.map((sug, sIdx) => (
                <button
                  key={sIdx}
                  type="button"
                  className="gb-grok-followup-chip"
                  disabled={isSending}
                  onClick={() => handleSendMessage(sug)}
                >
                  <CdnIcon name="sparkles" size={12} />
                  <span>{sug}</span>
                  <CdnIcon name="arrow-right" size={11} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className={`gb-root theme-${theme} gb-loading`}>
        <div className="gb-spinner" />
        <span>{t.booting}</span>
      </div>
    );
  }

  return (
    <div className={`gb-root theme-${theme}`}>
      {/* ==================== 1. FAR-LEFT SLIM APP RAIL (GROK BOT SHELL) ==================== */}
      <aside className="gb-rail" aria-label="Office Agent Primary Rail">
        <div className="gb-rail-top">
          <button
            type="button"
            className="gb-rail-brand"
            title="DeeperNova Office Agent"
            onClick={() => setSection('workspace')}
          >
            <CdnIcon name="sparkles" size={19} />
          </button>

          <div className="gb-rail-new-wrap">
            <button
              type="button"
              className="gb-rail-plus"
              title="New Bot, Group Chat, or Teach a Task"
              onClick={() => setNewMenuOpen((v) => !v)}
            >
              <CdnIcon name="plus" size={17} />
            </button>
            {newMenuOpen && (
              <div className="gb-popover" onClick={() => setNewMenuOpen(false)}>
                <button type="button" onClick={() => setHireModalOpen(true)}>
                  <CdnIcon name="bot" size={14} /> New Specialist Bot
                </button>
                <button type="button" onClick={() => {
                  setNewGroupForm({ name: '', description: '', memberBotIds: bots.slice(0, 3).map((b) => b.id) });
                  setGroupModalOpen(true);
                }}>
                  <CdnIcon name="users" size={14} /> New Multi-Bot Group Chat
                </button>
                <button type="button" onClick={handleStartTeachTask}>
                  <CdnIcon name="graduation-cap" size={14} /> Teach a Task (Show-a-Bot)
                </button>
              </div>
            )}
          </div>

          <nav className="gb-rail-nav">
            <button
              type="button"
              className={section === 'workspace' ? 'is-active' : ''}
              title="Bots & Group Chats"
              onClick={() => setSection('workspace')}
            >
              <CdnIcon name="message-square" size={18} />
            </button>
            <button
              type="button"
              className={section === 'routines' ? 'is-active' : ''}
              title="Routines (Scheduled Workflows)"
              onClick={() => setSection('routines')}
            >
              <CdnIcon name="clock" size={18} />
            </button>
            <button
              type="button"
              className={section === 'connectors' ? 'is-active' : ''}
              title="Connectors & Custom MCP"
              onClick={() => setSection('connectors')}
            >
              <CdnIcon name="layout-grid" size={18} />
            </button>
            <button
              type="button"
              className={section === 'skills' ? 'is-active' : ''}
              title="Skills (Show-a-Bot) & Memory"
              onClick={() => setSection('skills')}
            >
              <CdnIcon name="zap" size={18} />
            </button>
            <button
              type="button"
              className={vaultOpen ? 'is-active' : ''}
              title="Bank Sandi (Brankas Akun Terenkripsi & Auto-OTP)"
              onClick={() => setVaultOpen(true)}
            >
              <CdnIcon name="key-round" size={18} />
            </button>
            <button
              type="button"
              className={section === 'activity' ? 'is-active' : ''}
              title="Approvals & Audit Activity"
              onClick={() => setSection('activity')}
            >
              <CdnIcon name="shield-check" size={18} />
              {pendingApprovals.length > 0 && <span className="gb-rail-dot">{pendingApprovals.length}</span>}
            </button>
          </nav>
        </div>

        <div className="gb-rail-bottom">
          <BankSandiModal isOpen={vaultOpen} onClose={() => setVaultOpen(false)} headersBuilder={() => apiHeaders} />
          <button
            type="button"
            className={computerOpen ? 'is-active' : ''}
            title="Toggle Live Cloud Computer Panel"
            onClick={() => setComputerOpen((v) => !v)}
          >
            <CdnIcon name="monitor" size={18} />
            <span className="gb-vm-online-dot" />
          </button>
          <button type="button" title="Command Palette (Ctrl+K)" onClick={() => setCmdPaletteOpen(true)}>
            <CdnIcon name="command" size={17} />
          </button>
          <button type="button" className={settingsOpen ? 'is-active' : ''} title={t.settings} onClick={() => setSettingsOpen(true)}>
            <CdnIcon name="settings" size={17} />
          </button>
          <button type="button" title={t.moreBackChat} onClick={() => onNavigate?.('chat')}>
            <CdnIcon name="chevron-left" size={17} />
          </button>
        </div>
      </aside>

      {/* ==================== 2. SECONDARY DRAWER: CLEAN ROSTER ==================== */}
      <aside className={`gb-drawer ${mobileDrawerOpen ? 'is-open' : ''}`}>
        <div className="gb-drawer-top">
          <div className="gb-drawer-title-row">
            <h2>{t.brand}</h2>
            <div className="gb-drawer-links">
              <button type="button" onClick={() => setHireModalOpen(true)} title="Tambah Karyawan AI">
                <CdnIcon name="plus" size={15} />
              </button>
              <button type="button" className="gb-drawer-close-mobile" onClick={() => setMobileDrawerOpen(false)} aria-label={t.close}>
                <CdnIcon name="x" size={15} />
              </button>
            </div>
          </div>
          {(teamBots.length + groups.length) >= 4 && (
            <div className="gb-search-row">
              <input
                type="text"
                placeholder={t.filterPlaceholder}
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
              />
            </div>
          )}
        </div>

        <div className="gb-drawer-scroll">
          {/* PRIMARY BOT */}
          {primaryBot && (() => {
            const pWork = workingBotsMap[primaryBot.id];
            const isPWorking = Boolean(pWork?.active) || primaryBot.status === 'working' || (isSending && activeBot?.id === primaryBot.id);
            return (
              <div className="gb-section-block">
                <div className="gb-section-label">{t.primaryBot}</div>
                <button
                  type="button"
                  className={`gb-roster-item ${section === 'workspace' && channelType === 'bot' && activeBot?.id === primaryBot.id ? 'is-selected' : ''} ${isPWorking ? 'is-working-live' : ''}`}
                  style={{ '--bot-accent': primaryBot.accentColor || '#0890ff' }}
                  onClick={() => {
                    setChannelType('bot');
                    setActiveBotId(primaryBot.id);
                    setSection('workspace');
                    setMobileDrawerOpen(false);
                  }}
                >
                  <BotFaceAvatar kind={primaryBot} color={primaryBot.accentColor} working={isPWorking} size={38} isPrimary />
                  <div className="gb-roster-meta">
                    <div className="gb-roster-name-row">
                      <strong>{primaryBot.name}</strong>
                      {isPWorking && <span className="gb-bot-live-chip">Aktif</span>}
                    </div>
                    <span>{isPWorking && pWork?.text ? pWork.text : primaryBot.role}</span>
                  </div>
                </button>
              </div>
            );
          })()}

          {/* TEAM BOTS (Long-press / tahan untuk menampilkan tombol Hapus karyawan!) */}
          <div className="gb-section-block">
            <div className="gb-section-label">
              <span>{t.teamBots} ({teamBots.length})</span>
              <button type="button" onClick={() => setHireModalOpen(true)}>{t.addBot}</button>
            </div>
            {teamBots.length === 0 && (
              <div className="gb-empty-team-hint">
                Belum ada karyawan AI. Suruh <strong>Chief of Staff</strong> kerja paralel agar ia merancang spek &amp; mengajukan rekrutmen, atau klik <strong>+ Bot</strong>.
              </div>
            )}
            {filteredBots.map((b) => {
              const bWork = workingBotsMap[b.id];
              const isBWorking = Boolean(bWork?.active) || b.status === 'working' || (isSending && activeBot?.id === b.id);
              const isDeleteRevealed = longPressBotId === b.id;
              return (
                <div
                  key={b.id}
                  className={`gb-roster-item-wrap ${isDeleteRevealed ? 'is-delete-mode' : ''}`}
                  onPointerDown={() => handleStartBotLongPress(b.id)}
                  onPointerUp={handleCancelBotLongPress}
                  onPointerLeave={handleCancelBotLongPress}
                  onPointerCancel={handleCancelBotLongPress}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setLongPressBotId((prev) => (prev === b.id ? '' : b.id));
                  }}
                  title="Tahan (long-press) atau klik kanan untuk menghapus karyawan ini"
                >
                  <button
                    type="button"
                    className={`gb-roster-item ${section === 'workspace' && channelType === 'bot' && activeBot?.id === b.id ? 'is-selected' : ''} ${isBWorking ? 'is-working-live' : ''}`}
                    style={{ '--bot-accent': b.accentColor || '#06b6d4' }}
                    onClick={() => {
                      if (longPressFiredRef.current) {
                        longPressFiredRef.current = false;
                        return;
                      }
                      if (isDeleteRevealed) {
                        setLongPressBotId('');
                        return;
                      }
                      setChannelType('bot');
                      setActiveBotId(b.id);
                      setSection('workspace');
                      setMobileDrawerOpen(false);
                    }}
                  >
                    <BotFaceAvatar kind={b} color={b.accentColor} working={isBWorking} size={36} />
                    <div className="gb-roster-meta">
                      <div className="gb-roster-name-row">
                        <strong>{b.name}</strong>
                        {isBWorking && <span className="gb-bot-live-chip">Aktif</span>}
                      </div>
                      <span>{isBWorking && bWork?.text ? bWork.text : b.role}</span>
                    </div>
                  </button>
                  {isDeleteRevealed && (
                    <div className="gb-roster-delete-bar">
                      <button
                        type="button"
                        className="gb-roster-delete-btn"
                        disabled={deletingBotId === b.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteBot(b);
                        }}
                      >
                        <CdnIcon name="trash-2" size={13} />
                        <span>{deletingBotId === b.id ? 'Menghapus...' : 'Hapus'}</span>
                      </button>
                      <button
                        type="button"
                        className="gb-roster-delete-cancel"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLongPressBotId('');
                        }}
                        title="Batal"
                      >
                        <CdnIcon name="x" size={13} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* MULTI-BOT GROUP CHATS (only shown when groups exist) */}
          {groups.length > 0 && (
            <div className="gb-section-block">
              <div className="gb-section-label">
                <span>{t.groupChats} ({groups.length})</span>
                <button
                  type="button"
                  onClick={() => {
                    setNewGroupForm({ name: '', description: '', memberBotIds: bots.slice(0, 3).map((b) => b.id) });
                    setGroupModalOpen(true);
                  }}
                >
                  {t.addGroup}
                </button>
              </div>
              {filteredGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`gb-roster-item ${section === 'workspace' && channelType === 'group' && activeGroup?.id === g.id ? 'is-selected' : ''}`}
                  onClick={() => {
                    setChannelType('group');
                    setActiveGroupId(g.id);
                    setSection('workspace');
                    setMobileDrawerOpen(false);
                  }}
                >
                  <span className="gb-hash-tile">#</span>
                  <div className="gb-roster-meta">
                    <strong>#{g.name}</strong>
                    <span>{g.memberBotIds?.length || 0} bots</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* BOTTOM COMPACT GUEST CREDITS / ACCOUNT STATUS */}
        <div className="gb-drawer-footer">
          <button
            type="button"
            onClick={() => {
              if (!user || user.guest || user.isGuest || !user.id) {
                window.dispatchEvent(new Event('dpn-open-login'));
              } else {
                setBillingOpen(true);
              }
            }}
            style={{
              width: '100%',
              marginBottom: 8,
              padding: '9px 12px',
              borderRadius: 12,
              border: '1px solid rgba(56, 189, 248, 0.45)',
              background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.2), rgba(37, 99, 235, 0.22))',
              color: 'inherit',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <span>{(!user || user.guest || user.isGuest || !user.id) ? '🔑 Login / Buat Akun' : '💎 Upgrade Plan / Top-Up'}</span>
            <span style={{ fontSize: 11, padding: '2px 7px', borderRadius: 999, background: '#0ea5e9', color: '#fff' }}>
              {(!user || user.guest || user.isGuest || !user.id) ? 'LOGIN' : 'Rp 10rb'}
            </span>
          </button>
          {!creditStatus.isAuthenticated && !creditStatus.unlimited ? (
            <div
              className={`gb-credit-card ${creditStatus.exhausted ? 'is-exhausted' : (creditStatus.remaining <= 10 ? 'is-low' : '')}`}
              onClick={() => openLoginGate('Login untuk membuka akses penuh Office Agent tanpa batas kredit tamu.')}
            >
              <div className="gb-credit-head">
                <span className="gb-credit-title">
                  <CdnIcon name="zap" size={13} />
                  <strong>Kredit Gratis</strong>
                </span>
                <span className="gb-credit-val">{creditStatus.remaining ?? 0} / {creditStatus.total || 30}</span>
              </div>
              <div className="gb-credit-bar">
                <div
                  className="gb-credit-bar-fill"
                  style={{ width: `${Math.max(0, Math.min(100, ((creditStatus.remaining ?? 0) / (creditStatus.total || 30)) * 100))}%` }}
                />
              </div>
              <div className="gb-credit-foot">
                <span>{creditStatus.exhausted ? 'Kredit habis — wajib login' : `${creditStatus.costPerMessage || 10} kredit / pesan`}</span>
                <button
                  type="button"
                  className="gb-credit-login-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleGoToLogin();
                  }}
                >
                  Login
                </button>
              </div>
            </div>
          ) : (
            <div className="gb-credit-card is-verified" onClick={() => setBillingOpen(true)} style={{ cursor: 'pointer' }}>
              <div className="gb-credit-head" style={{ alignItems: 'center' }}>
                <span className="gb-credit-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    padding: proBadgeLabel ? 2 : 0,
                    background: proBadgeLabel ? 'linear-gradient(135deg, #fde047, #f59e0b, #d97706)' : 'transparent',
                    boxShadow: proBadgeLabel ? '0 0 12px rgba(245, 158, 11, 0.55)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  }}>
                    {user?.picture ? (
                      <img src={user.picture} alt={user.name || 'User'} style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} />
                    ) : (
                      <span style={{ width: '100%', height: '100%', borderRadius: '50%', background: '#1e293b', color: '#fff', fontSize: 11, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {(user?.name || 'D').charAt(0).toUpperCase()}
                      </span>
                    )}
                  </span>
                  <strong>{user?.name || 'Akun Terverifikasi'}</strong>
                </span>
                {proBadgeLabel ? (
                  <span style={{
                    padding: '2px 8px',
                    borderRadius: 999,
                    fontSize: 10,
                    fontWeight: 900,
                    letterSpacing: '0.07em',
                    background: 'linear-gradient(135deg, #fef08a 0%, #f59e0b 60%, #d97706 100%)',
                    color: '#451a03',
                    boxShadow: '0 2px 10px rgba(245, 158, 11, 0.4)'
                  }}>
                    {proBadgeLabel}
                  </span>
                ) : (
                  <span className="gb-credit-val">Aktif</span>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>

      {mobileDrawerOpen && <div className="gb-backdrop" onClick={() => setMobileDrawerOpen(false)} />}

      {/* ==================== 3. CENTRAL MAIN CANVAS ==================== */}
      <main className="gb-canvas">
        {/* Global Notification Toast / Error */}
        {banner.text && (
          <div className={`gb-toast is-${banner.type || 'info'}`}>
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner({ type: '', text: '' })}>×</button>
          </div>
        )}

        {/* Grok Bot Floating "Teach a Task" (Show-a-Bot) Recording Bar */}
        {recordingTask && (
          <div className="gb-record-bar">
            <div className="gb-record-left">
              <span className="gb-rec-dot" />
              <strong>Teach a Task Recording</strong>
              <span className="gb-mono">{formatTimer(recordingSeconds)}</span>
              <span className="gb-badge">{recordedSteps.length} steps captured</span>
            </div>
            <div className="gb-record-right">
              <input
                type="text"
                placeholder="Skill name (e.g. Daily Competitor Audit)"
                value={compileSkillName}
                onChange={(e) => setCompileSkillName(e.target.value)}
              />
              <button type="button" className="gb-btn-blue" onClick={handleStopAndCompileTask}>
                Stop &amp; Compile Skill
              </button>
              <button type="button" className="gb-btn-subtle" onClick={() => { setRecordingTask(false); setTakeoverActive(false); }}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* ---------- VIEW A: WORKSPACE (BOT CHAT OR GROUP CHAT) ---------- */}
        {section === 'workspace' && (
          <div className="gb-chat-shell">
            <header className="gb-chat-header">
              <div className="gb-chat-header-left">
                <button type="button" className="gb-mobile-burger" onClick={() => setMobileDrawerOpen(true)}>☰</button>
                {channelType === 'group' && activeGroup ? (
                  <>
                    <div className="gb-avatar-stack">
                      {(activeGroup.memberBotIds || []).slice(0, 4).map((id) => {
                        const mb = bots.find((x) => x.id === id);
                        return <BotFaceAvatar key={id} kind={mb} color={mb?.accentColor || '#0890ff'} size={30} />;
                      })}
                    </div>
                    <div>
                      <h3>#{activeGroup.name}</h3>
                      <p>{activeGroup.description || `${activeGroup.memberBotIds?.length || 0} bots collaborating in shared VM`}</p>
                    </div>
                  </>
                ) : activeBot ? (
                  <>
                    <BotFaceAvatar kind={activeBot} color={activeBot.accentColor} working={isSending || activeBot.status === 'working'} size={38} isPrimary={Boolean(activeBot.isCoordinator)} />
                    <div>
                      <h3>{activeBot.name}</h3>
                      <p>{activeBot.role}</p>
                    </div>
                  </>
                ) : null}
              </div>

              <div className="gb-chat-header-actions">
                <button
                  type="button"
                  className={`gb-hdr-pill ${computerOpen ? 'is-on' : ''}`}
                  onClick={() => setComputerOpen((v) => !v)}
                >
                  <span className="gb-green-pulse" />
                  <span>Agents Computer</span>
                </button>
                <div className="gb-hdr-more-wrap">
                  <button
                    type="button"
                    className={`gb-hdr-icon-btn ${headerMoreOpen ? 'is-on' : ''}`}
                    onClick={() => setHeaderMoreOpen((v) => !v)}
                    title="Opsi lainnya"
                    aria-label="Opsi lainnya"
                  >
                    <CdnIcon name="more-horizontal" size={16} />
                  </button>
                  {headerMoreOpen && (
                    <div className="gb-hdr-more-menu" onClick={() => setHeaderMoreOpen(false)}>
                      <button type="button" onClick={handleStartTeachTask}>
                        <CdnIcon name="graduation-cap" size={14} />
                        <span>{String(t.teachTaskBadge || 'Ajari Tugas').replace(/^[•●·\s]+/, '')}</span>
                      </button>
                      <button type="button" onClick={() => setSection('skills')}>
                        <CdnIcon name="brain" size={14} />
                        <span>{t.memory} ({activeMemories.length})</span>
                      </button>
                      <button type="button" onClick={() => setSettingsOpen(true)}>
                        <CdnIcon name="settings" size={14} />
                        <span>{t.settings}</span>
                      </button>
                      <div className="gb-mob-divider" />
                      <button type="button" onClick={handleClearCurrentThread}>
                        <CdnIcon name="trash-2" size={14} />
                        <span>{t.clear}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Ultra-clean Android / Mobile right header controls (only 2 crisp buttons) */}
              <div className="gb-mobile-header-actions">
                <button
                  type="button"
                  className={`gb-mob-icon-btn ${computerOpen ? 'is-on' : ''}`}
                  onClick={() => { setMobileMoreOpen(false); setComputerOpen((v) => !v); }}
                  aria-label={t.cloudComputer}
                  title={t.cloudComputer}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="2" y="3" width="20" height="14" rx="2" />
                    <line x1="8" y1="21" x2="16" y2="21" />
                    <line x1="12" y1="17" x2="12" y2="21" />
                  </svg>
                  <span className="gb-vm-online-dot" />
                </button>
                <div className="gb-mob-more-wrap">
                  <button
                    type="button"
                    className={`gb-mob-icon-btn ${mobileMoreOpen ? 'is-on' : ''}`}
                    onClick={() => setMobileMoreOpen((v) => !v)}
                    aria-label={t.settings}
                    title={t.settings}
                  >
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <circle cx="12" cy="5" r="1.5" fill="currentColor" />
                      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
                      <circle cx="12" cy="19" r="1.5" fill="currentColor" />
                    </svg>
                    {pendingApprovals.length > 0 && <span className="gb-rail-dot">{pendingApprovals.length}</span>}
                  </button>
                  {mobileMoreOpen && (
                    <div className="gb-mob-dropdown" onClick={() => setMobileMoreOpen(false)}>
                      <button type="button" onClick={() => setSettingsOpen(true)}>
                        <CdnIcon name="settings" size={14} />
                        <span>{t.moreSettings}</span>
                      </button>
                      <button type="button" onClick={handleStartTeachTask}>
                        <CdnIcon name="graduation-cap" size={14} />
                        <span>{String(t.moreTeach || 'Ajari Tugas').replace(/^[^\p{L}\p{N}]+/u, '')}</span>
                      </button>
                      <button type="button" onClick={() => setSection('skills')}>
                        <CdnIcon name="brain" size={14} />
                        <span>{String(t.moreSkills || 'Memori').replace(/^[^\p{L}\p{N}]+/u, '')} ({activeMemories.length})</span>
                      </button>
                      <button type="button" onClick={() => setSection('activity')}>
                        <CdnIcon name="activity" size={14} />
                        <span>{String(t.moreActivity || 'Aktivitas').replace(/^[^\p{L}\p{N}]+/u, '')} {pendingApprovals.length > 0 ? `(${pendingApprovals.length})` : ''}</span>
                      </button>
                      <button type="button" onClick={() => setCmdPaletteOpen(true)}>
                        <CdnIcon name="search" size={14} />
                        <span>{String(t.moreJump || 'Cari Cepat').replace(/^[^\p{L}\p{N}]+/u, '')}</span>
                      </button>
                      <div className="gb-mob-divider" />
                      <button type="button" onClick={() => onNavigate?.('chat')}>
                        <CdnIcon name="message-square" size={14} />
                        <span>{String(t.moreBackChat || 'Kembali ke Chat').replace(/^[^\p{L}\p{N}]+/u, '')}</span>
                      </button>
                      <button type="button" onClick={() => onNavigate?.('agent')}>
                        <CdnIcon name="terminal" size={14} />
                        <span>{String(t.moreOpenCodex || 'Buka Codex Agent').replace(/^[^\p{L}\p{N}]+/u, '')}</span>
                      </button>
                      <div className="gb-mob-divider" />
                      <button type="button" className="is-danger" onClick={handleClearCurrentThread}>
                        <CdnIcon name="trash-2" size={14} />
                        <span>{String(t.moreClear || 'Bersihkan Chat').replace(/^[^\p{L}\p{N}]+/u, '')}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>

            {/* Inline Human-in-the-Loop Approval Gate Banner */}
            {pendingApprovals.length > 0 && (
              <div className="gb-approval-banner">
                <div className="gb-approval-banner-head">
                  <strong>Human Approval Required ({pendingApprovals.length})</strong>
                  <span>Execution paused before external mutation — verify before releasing.</span>
                </div>
                {pendingApprovals.map((apr) => {
                  let payload = {};
                  let prevMeta = {};
                  try { payload = JSON.parse(apr.payloadJson || '{}'); } catch { }
                  try { prevMeta = JSON.parse(apr.previewMetaJson || '{}'); } catch { }
                  const isEditing = editingApprovalId === apr.id;
                  const isHireApproval = apr.actionName === 'office.hire_employee';
                  const proposedEmployees = isHireApproval
                    ? (Array.isArray(payload.employees) && payload.employees.length > 0 ? payload.employees : [payload])
                    : [];
                  return (
                    <div key={apr.id} className={`gb-approval-card ${isHireApproval ? 'is-hire-card' : ''}`}>
                      <div className="gb-approval-row">
                        {prevMeta.publicMediaPath && (
                          <img
                            src={`${API_BASE_URL}${prevMeta.publicMediaPath}`}
                            alt="Staged media"
                            className="gb-approval-thumb"
                            onClick={() => {
                              setActivePageArtifact({ path: apr.title, kind: 'image', previewUrl: `${API_BASE_URL}${prevMeta.publicMediaPath}` });
                              setComputerOpen(true);
                              setComputerTab('pages');
                            }}
                          />
                        )}
                        <div className="gb-approval-info">
                          <div className="gb-approval-title">
                            <span className={`gb-badge ${isHireApproval ? 'gb-badge-blue' : 'gb-badge-amber'}`}>
                              {isHireApproval ? 'REKRUTMEN AI' : apr.provider.toUpperCase()}
                            </span>
                            <strong>{apr.title}</strong>
                            {!isHireApproval && <span className="gb-mono gb-muted">{apr.actionName}</span>}
                          </div>
                          {isHireApproval ? (
                            <div className="gb-hire-proposal-box">
                              {payload.reason && <p className="gb-hire-reason">{payload.reason}</p>}
                              <div className="gb-hire-candidates">
                                {proposedEmployees.map((emp, eIdx) => (
                                  <div key={`${emp.name || 'emp'}_${eIdx}`} className="gb-hire-candidate" style={{ '--emp-color': emp.accentColor || '#06b6d4' }}>
                                    <div className="gb-hire-candidate-head">
                                      <span className="gb-hire-dot" />
                                      <strong>{emp.name}</strong>
                                      <span className="gb-hire-role">{emp.role}</span>
                                    </div>
                                    {emp.systemRules && <p className="gb-hire-spec">{emp.systemRules}</p>}
                                    {Array.isArray(emp.skills) && emp.skills.length > 0 && (
                                      <div className="gb-hire-skills">
                                        {emp.skills.map((sk, sIdx) => (
                                          <span key={sIdx} className="gb-hire-skill-chip">{sk}</span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : isEditing ? (
                            <textarea rows={3} value={editedCaption} onChange={(e) => setEditedCaption(e.target.value)} />
                          ) : (
                            <p>{payload.caption || JSON.stringify(payload)}</p>
                          )}
                          <div className="gb-approval-btns">
                            <button type="button" className="gb-btn-green" onClick={() => handleDecideApproval(apr, 'approve')}>
                              {isHireApproval ? '✓ Setujui & Rekrut' : 'Approve & Execute'}
                            </button>
                            {!isHireApproval && (
                              <button
                                type="button"
                                className="gb-btn-subtle"
                                onClick={() => {
                                  if (isEditing) setEditingApprovalId('');
                                  else { setEditingApprovalId(apr.id); setEditedCaption(payload.caption || ''); }
                                }}
                              >
                                {isEditing ? 'Done Edit' : 'Edit'}
                              </button>
                            )}
                            <button type="button" className="gb-btn-danger" onClick={() => handleDecideApproval(apr, 'reject')}>
                              {isHireApproval ? 'Tolak' : 'Reject'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Thread Stream */}
            <div className="gb-thread">
              {activeThreadMessages.length <= 1 && !isSending ? (
                <div className="gb-clean-empty-hero">
                  <h2>Suruh agent lakukan tugas</h2>
                </div>
              ) : (
                activeThreadMessages.map(renderStreamMessage)
              )}

              {isSending && (
                <div className="gb-live-agent-card">
                  <div className="gb-live-agent-head">
                    <BotFaceAvatar kind={activeBot} color={activeBot?.accentColor || '#0890ff'} working size={34} />
                    <div>
                      <strong>{channelType === 'group' ? `#${activeGroup?.name} sedang berkolaborasi...` : `${activeBot?.name} sedang beraksi di Cloud Computer...`}</strong>
                      <div className="gb-muted">Pantau perintah antar-AI &amp; aksi layar secara live di bawah ini</div>
                    </div>
                  </div>
                  <div className="gb-live-agent-steps">
                    {liveAgentFeed.map((ev, idx) => (
                      <div key={ev.id || idx} className={`gb-live-step is-${ev.kind || 'tool'} ${idx === liveAgentFeed.length - 1 ? 'is-current' : ''}`}>
                        {ev.kind === 'thought' ? (
                          <CdnIcon name="sparkles" size={13} />
                        ) : (
                          <CdnIcon name={getManusToolIcon(ev.tool || ev.kind)} size={13} />
                        )}
                        <span>{ev.message}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            {/* Manus Floating Mini-Computer PiP Dock (shown when right Computer pane is closed!) */}
            {!computerOpen && (clientMedia || liveFrameSrc || computerState?.screenshotUrl || isSending) && (
              <button
                type="button"
                className="gb-manus-pip-dock"
                onClick={() => {
                  setComputerOpen(true);
                  setComputerTab('browser');
                }}
                title="Klik untuk membuka Agents Computer layar penuh"
              >
                <div className="gb-manus-pip-thumb">
                  {clientMedia?.type === 'youtube' && clientMedia?.embedUrl ? (
                    <iframe
                      key={`pip-${clientMedia.videoId}`}
                      src={clientMedia.embedUrl}
                      title={clientMedia.title || 'YouTube Mini Player'}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      style={{ width: '100%', height: '100%', border: 'none', pointerEvents: 'none' }}
                    />
                  ) : clientMedia?.type === 'web' && clientMedia?.url ? (
                    <iframe
                      key={`pip-${clientMedia.url}`}
                      src={`${API_BASE_URL}/api/office-agent/client-proxy?url=${encodeURIComponent(clientMedia.url)}`}
                      title={clientMedia.title || 'Live Mini Browser'}
                      sandbox="allow-scripts"
                      style={{ width: '250%', height: '250%', transform: 'scale(0.4)', transformOrigin: '0 0', border: 'none', pointerEvents: 'none', background: '#fff' }}
                    />
                  ) : (liveFrameSrc || computerState?.screenshotUrl) ? (
                    <div className="gb-pip-live-stage">
                      <img
                        src={liveFrameSrc || `${API_BASE_URL}${computerState.screenshotUrl}`}
                        alt="Live Computer Mini Preview"
                      />
                      {(hasAnyActiveAiWork || aiCursor) && (
                        <span
                          className="gb-pip-live-cursor"
                          style={{
                            left: aiCursor ? `${Math.min(88, Math.max(10, (aiCursor.x / 1280) * 100))}%` : undefined,
                            top: aiCursor ? `${Math.min(85, Math.max(15, (aiCursor.y / 800) * 100))}%` : undefined
                          }}
                        />
                      )}
                      {hasAnyActiveAiWork && <span className="gb-pip-live-badge">LIVE</span>}
                    </div>
                  ) : clientMedia ? (
                    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#0f172a', color: '#38bdf8', padding: 6, fontSize: 10, textAlign: 'center', gap: 3 }}>
                      <CdnIcon name={clientMedia.type === 'search' ? 'search' : 'globe'} size={16} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%', color: '#e2e8f0', fontWeight: 600 }}>
                        {clientMedia.title || clientMedia.query || clientMedia.url}
                      </span>
                    </div>
                  ) : (
                    <div className={`gb-pip-live-stage ${hasAnyActiveAiWork ? 'is-boot-anim' : ''}`}>
                      <CdnIcon name="monitor" size={18} />
                      {hasAnyActiveAiWork && <span className="gb-pip-live-cursor is-orbit" />}
                    </div>
                  )}
                </div>
                <div className="gb-manus-pip-meta">
                  <div className="gb-manus-pip-top">
                    <span className="gb-green-pulse" style={{ background: '#0890ff' }} />
                    <strong>Agents Computer</strong>
                    {liveTaskPlan.length > 0 && (
                      <span className="gb-manus-pip-step">
                        {liveTaskPlan.filter((s) => s.status === 'done').length}/{liveTaskPlan.length}
                      </span>
                    )}
                  </div>
                  <span>{liveScreenHud?.message || computerState?.title || 'Layar Cloud VM Aktif — klik untuk buka'}</span>
                </div>
                <CdnIcon name="maximize-2" size={14} />
              </button>
            )}

            {/* Manus Live `todo.md` Task Progress Dock above Composer (stays visible so user sees full TODO plan!) */}
            {liveTaskPlan.length > 0 && (
              <div className="gb-manus-plan-dock">
                <button
                  type="button"
                  className="gb-manus-plan-bar"
                  onClick={() => setPlanExpanded((v) => !v)}
                >
                  <CdnIcon
                    name={isSending ? 'loader-2' : 'check'}
                    size={14}
                    spin={isSending}
                  />
                  <span className="gb-manus-plan-cur">
                    {(liveTaskPlan.find((s) => s.status === 'in_progress') || liveTaskPlan[liveTaskPlan.length - 1])?.title}
                  </span>
                  <span className="gb-manus-plan-count">
                    {liveTaskPlan.filter((s) => s.status === 'done').length} / {liveTaskPlan.length}
                  </span>
                  <CdnIcon name={planExpanded ? 'chevron-down' : 'chevron-up'} size={13} />
                </button>
                {planExpanded && (
                  <div className="gb-manus-plan-list">
                    {liveTaskPlan.map((ps) => (
                      <div key={ps.id || ps.title} className={`gb-manus-plan-item is-${ps.status}`}>
                        <CdnIcon
                          name={ps.status === 'done' ? 'check' : ps.status === 'in_progress' ? 'loader-2' : 'circle'}
                          size={13}
                          spin={ps.status === 'in_progress'}
                        />
                        <span>{ps.title}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Slim Credit Exhausted Notice directly above the Chat Input */}
            {!creditStatus.isAuthenticated && !creditStatus.unlimited && creditStatus.exhausted && (
              <div className="gb-credit-exhausted-pill" role="alert">
                <CdnIcon name="lock" size={13} />
                <span>
                  Kredit gratis Office Agent habis (<strong>0/{creditStatus.total || 30}</strong>). Login dulu untuk lanjut kirim perintah.
                </span>
                <button type="button" className="gb-credit-exhausted-cta" onClick={handleGoToLogin}>
                  Login Sekarang
                </button>
              </div>
            )}

            {/* Slim Auto-Fallback Notification Popup directly above the Chat Input */}
            {modelFallbackNotice && (
              <div className="gb-fallback-pill" role="status" aria-live="polite">
                <CdnIcon name="refresh-cw" size={13} />
                <span className="gb-fallback-pill-text">
                  Model <strong>{modelFallbackNotice.fromLabel || modelFallbackNotice.fromModel}</strong> bermasalah — fallback ke <strong>{modelFallbackNotice.toLabel || modelFallbackNotice.toModel}</strong> (sehat)
                </span>
                <button
                  type="button"
                  className="gb-fallback-pill-x"
                  onClick={() => setModelFallbackNotice(null)}
                  aria-label="Tutup notifikasi fallback"
                >
                  <CdnIcon name="x" size={12} />
                </button>
              </div>
            )}

            {/* Chatbot-Identical Apple Liquid Glass Morphing Composer */}
            <form
              className={`gb-composer oa-chatbot-composer ${(composerFocused || promptInput.trim().length > 0 || isSending) ? 'is-expanded' : 'is-collapsed'}`}
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
            >
              <div className="oa-composer-input-row">
                <input
                  ref={designUploadRef}
                  type="file"
                  accept="image/*,.pdf,.html"
                  style={{ display: 'none' }}
                  onChange={handleUploadUserDesign}
                />
                <button
                  type="button"
                  className="oa-composer-plus-btn"
                  title="Upload desain / file ke Asset Vault"
                  disabled={uploadingAsset}
                  onClick={() => designUploadRef.current?.click()}
                >
                  <CdnIcon name={uploadingAsset ? 'loader-2' : 'plus'} size={17} spin={uploadingAsset} />
                </button>
                <textarea
                  rows={composerFocused || promptInput.trim().length > 0 ? 2 : 1}
                  placeholder={isSending
                    ? 'Arahkan langkah agent secara live...'
                    : 'Suruh agent lakukan tugas apa saja...'}
                  value={promptInput}
                  onFocus={() => setComposerFocused(true)}
                  onBlur={() => setComposerFocused(false)}
                  onChange={(e) => setPromptInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                />
              </div>
              <div className="gb-composer-bar oa-composer-toolbar">
                <div className="gb-composer-left">
                  <select
                    className={`oa-model-pill-select ${modelFallbackNotice ? 'is-fallback-switched' : ''}`}
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                  >
                    {OFFICE_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </div>
                {isSending ? (
                  <div className="gb-manus-send-cluster">
                    {promptInput.trim().length > 0 && (
                      <button
                        type="submit"
                        className="gb-send-btn is-steer"
                        disabled={isSteerSending}
                        title="Kirim arahan baru secara live saat agent bekerja"
                      >
                        <CdnIcon name="compass" size={14} />
                        <span>Arahkan</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="gb-send-btn is-stop oa-circle-send"
                      onClick={handleStopAgent}
                      title="Hentikan Agent Sekarang"
                    >
                      <CdnIcon name="square" size={13} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="submit"
                    className={`gb-send-btn oa-circle-send ${promptInput.trim() ? 'has-text' : ''}`}
                    disabled={!promptInput.trim()}
                    title="Kirim perintah"
                  >
                    <CdnIcon name="arrow-up" size={17} />
                  </button>
                )}
              </div>
            </form>
          </div>
        )}

        {/* ---------- VIEW B: ROUTINES ---------- */}
        {section === 'routines' && (
          <div className="gb-page-scroll">
            <div className="gb-page-header">
              <div>
                <h2>Routines</h2>
                <p>Autonomous background schedules that execute on your Cloud Computer even when your laptop is closed.</p>
              </div>
              <button type="button" className="gb-mobile-burger" onClick={() => setMobileDrawerOpen(true)}>☰</button>
            </div>

            <div className="gb-two-col">
              <div className="gb-card">
                <h3>New Scheduled Routine</h3>
                <form className="gb-form" onSubmit={handleCreateRoutine}>
                  <label>Assigned Bot</label>
                  <select value={newRoutineForm.botId} onChange={(e) => setNewRoutineForm((p) => ({ ...p, botId: e.target.value }))}>
                    {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>

                  <label>Routine Title</label>
                  <input type="text" placeholder="e.g. Daily 08:00 WIB Competitor & IG Brief" value={newRoutineForm.name} onChange={(e) => setNewRoutineForm((p) => ({ ...p, name: e.target.value }))} />

                  <div className="gb-row-2">
                    <div>
                      <label>Cadence</label>
                      <select
                        value={newRoutineForm.scheduleType}
                        onChange={(e) => setNewRoutineForm((p) => ({
                          ...p,
                          scheduleType: e.target.value,
                          scheduleExpr: e.target.value === 'interval' ? 'every:60m' : e.target.value === 'daily' ? 'daily:09:00' : 'cron:0 9 * * 1-5'
                        }))}
                      >
                        <option value="daily">Daily</option>
                        <option value="interval">Interval</option>
                        <option value="weekly">Weekly</option>
                        <option value="cron">Cron</option>
                      </select>
                    </div>
                    <div>
                      <label>Schedule</label>
                      <input type="text" value={newRoutineForm.scheduleExpr} onChange={(e) => setNewRoutineForm((p) => ({ ...p, scheduleExpr: e.target.value }))} />
                    </div>
                  </div>

                  <label>Autonomous Prompt</label>
                  <textarea rows={4} placeholder="Describe what the bot should research, draft, design, or stage..." value={newRoutineForm.prompt} onChange={(e) => setNewRoutineForm((p) => ({ ...p, prompt: e.target.value }))} />

                  <label className="gb-check">
                    <input type="checkbox" checked={newRoutineForm.approvalRequired} onChange={(e) => setNewRoutineForm((p) => ({ ...p, approvalRequired: e.target.checked }))} />
                    Enforce Human Approval Gate before external actions
                  </label>
                  <button type="submit" className="gb-btn-blue">Schedule Routine</button>
                </form>
              </div>

              <div className="gb-stack">
                {routines.map((r) => {
                  const botObj = bots.find((b) => b.id === r.botId);
                  return (
                    <div key={r.id} className="gb-card">
                      <div className="gb-card-top">
                        <div className="gb-flex-row">
                          <BotFaceAvatar kind={botObj} color={botObj?.accentColor || '#0890ff'} size={34} />
                          <div>
                            <strong>{r.name}</strong>
                            <div className="gb-muted">{botObj?.name || 'Bot'} · {r.scheduleExpr} ({r.timezone})</div>
                          </div>
                        </div>
                        <span className={`gb-badge ${r.enabled ? 'gb-badge-green' : ''}`}>{r.enabled ? 'Active' : 'Paused'}</span>
                      </div>
                      <p className="gb-card-desc">{r.prompt}</p>
                      {r.lastSummary && <div className="gb-last-trace">Last run ({r.lastStatus}): {r.lastSummary}</div>}
                      <div className="gb-card-foot">
                        <span className="gb-muted">Next: {r.enabled ? formatTime(r.nextRunAt) : 'Paused'}</span>
                        <div className="gb-btn-row">
                          <button type="button" className="gb-btn-subtle" onClick={() => handleToggleRoutine(r)}>{r.enabled ? 'Pause' : 'Enable'}</button>
                          <button type="button" className="gb-btn-blue" disabled={runningRoutineId === r.id} onClick={() => handleRunRoutineNow(r)}>
                            {runningRoutineId === r.id ? 'Running...' : 'Run now'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ---------- VIEW C: CONNECTORS CATALOG & PRE-CONFIGURED MCP ---------- */}
        {section === 'connectors' && (
          <div className="gb-page-scroll">
            <div className="gb-page-header">
              <div>
                <h2>{t.connectorsTitle}</h2>
                <p>{t.connectorsSub}</p>
              </div>
              <button type="button" className="gb-mobile-burger" onClick={() => setMobileDrawerOpen(true)}>☰</button>
            </div>

            {/* PRE-CONFIGURED READY-TO-USE MCP SERVERS AT THE VERY TOP! */}
            <div className="gb-card gb-mcp-featured">
              <div className="gb-card-top">
                <div>
                  <h3>{t.builtinMcpHeading} ({mcpServers.length})</h3>
                  <p className="gb-muted">{t.builtinMcpSub}</p>
                </div>
                <span className="gb-badge gb-badge-green">
                  {mcpServers.reduce((acc, m) => acc + (m.tools?.length || 0), 0)} Tools ONLINE
                </span>
              </div>

              <div className="gb-mcp-grid">
                {mcpServers.map((m) => {
                  const isBuiltin = m.transport === 'builtin' || String(m.endpoint || '').startsWith('builtin://');
                  const lastOut = mcpToolOutputs[m.id];
                  const mcpLogoSlug = resolveMcpLogoSlug(m);
                  return (
                    <div key={m.id} className="gb-subcard gb-mcp-card">
                      <div className="gb-card-top">
                        <div className="gb-mcp-title-with-logo">
                          <span className="gb-app-tile is-real-logo">
                            <BrandLogoCdn slug={mcpLogoSlug} size={24} alt={m.name} />
                          </span>
                          <div>
                            <strong>{m.name}</strong>
                            <div className="gb-mono gb-muted gb-ellipsis">{m.endpoint}</div>
                          </div>
                        </div>
                        <span className={`gb-badge ${m.lastError ? 'gb-badge-red' : 'gb-badge-green'}`}>
                          {isBuiltin ? 'READY' : `${(m.tools || []).length} tools`}
                        </span>
                      </div>
                      {m.lastError && <div className="gb-err-text">{m.lastError}</div>}

                      {Array.isArray(m.tools) && m.tools.length > 0 && (
                        <div className="gb-mcp-tools-list">
                          {m.tools.map((tool) => {
                            const key = `${m.id}:${tool.name}`;
                            const isRunning = runningMcpKey === key;
                            return (
                              <button
                                key={tool.name}
                                type="button"
                                className="gb-mcp-tool-btn"
                                title={tool.description}
                                disabled={Boolean(runningMcpKey)}
                                onClick={() => handleQuickInvokeMcpTool(m, tool)}
                              >
                                <span className="gb-tool-dot" />
                                <span>{isRunning ? '...' : tool.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {lastOut && (
                        <pre className="gb-mini-pre">
                          {`[${lastOut.tool}] ${JSON.stringify(lastOut.result, null, 2).slice(0, 500)}`}
                        </pre>
                      )}

                      <div className="gb-card-foot">
                        <span className="gb-muted">{formatTime(m.lastSyncAt)}</span>
                        <div className="gb-btn-row">
                          <button type="button" className="gb-btn-subtle" onClick={() => handleSyncMcp(m.id)}>{t.syncToolsBtn}</button>
                          {!isBuiltin && (
                            <button type="button" className="gb-btn-danger" onClick={async () => {
                              await fetch(`${API_BASE_URL}/api/office-agent/mcp/${encodeURIComponent(m.id)}`, { method: 'DELETE', credentials: 'include', headers: apiHeaders });
                              loadBootstrap(activeBotId);
                            }}>Remove</button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="gb-filter-bar gb-mt">
              <input
                type="text"
                placeholder={t.searchConnectors}
                value={connectorSearch}
                onChange={(e) => setConnectorSearch(e.target.value)}
              />
              <div className="gb-cat-pills">
                {['All', 'Social & Design', 'Productivity', 'Engineering', 'CRM & Business'].map((cat) => (
                  <button key={cat} type="button" className={connectorCategory === cat ? 'is-active' : ''} onClick={() => setConnectorCategory(cat)}>
                    {cat === 'All' ? t.catAll : cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="gb-catalog-grid">
              {filteredCatalog.map((app) => {
                const linked = connections.find((c) => c.provider === app.provider);
                const vmLoggedIn = Boolean(browserSessions?.[app.provider]);
                const supportsOAuth = Boolean(app.oauthMcp || OAUTH_DCR_PROVIDERS.has(app.provider));
                return (
                  <div key={app.provider} className={`gb-app-card ${(linked || vmLoggedIn) ? 'is-connected' : ''}`}>
                    <div className="gb-app-head">
                      <span className="gb-app-tile is-real-logo">
                        <BrandLogoCdn slug={app.provider} color={app.color} size={26} alt={app.name} />
                      </span>
                      <div>
                        <strong>{app.name}</strong>
                        <span className="gb-muted">{app.category}</span>
                      </div>
                      {linked ? (
                        <span className="gb-badge gb-badge-green">API / MCP Linked</span>
                      ) : vmLoggedIn ? (
                        <span className="gb-badge gb-badge-green">VM Logged In</span>
                      ) : null}
                    </div>
                    <p>{app.desc}</p>
                    {linked && connTestResults[linked.id] && (
                      <pre className="gb-mini-pre">{JSON.stringify(connTestResults[linked.id], null, 2)}</pre>
                    )}
                    <div className="gb-card-foot">
                      <span className="gb-mono gb-muted">
                        {linked
                          ? (linked.meta?.tokenPreview || 'OAuth 2.1 Active')
                          : vmLoggedIn
                            ? 'Cloud VM Session Active'
                            : supportsOAuth
                              ? '1-Click OAuth 2.1'
                              : 'Ready to connect'}
                      </span>
                      <div className="gb-btn-row">
                        {linked ? (
                          <>
                            <button type="button" className="gb-btn-subtle" onClick={() => handleTestConnection(linked.id)}>{t.test}</button>
                            {app.cloudApp && (
                              <button type="button" className="gb-btn-subtle" onClick={() => handleOpenCloudApp(app.cloudApp, true)}>
                                Cloud VM
                              </button>
                            )}
                            <button type="button" className="gb-btn-danger" onClick={() => handleRevokeConnection(linked.id)}>{t.disconnect}</button>
                          </>
                        ) : (
                          <>
                            {supportsOAuth && (
                              <button type="button" className="gb-btn-blue" onClick={() => handleStartOfficialOAuth(app.provider)}>
                                Login OAuth
                              </button>
                            )}
                            {app.cloudApp && (
                              <button
                                type="button"
                                className={!supportsOAuth && app.provider === 'google_workspace' ? 'gb-btn-blue' : 'gb-btn-subtle'}
                                onClick={() => handleOpenCloudApp(app.cloudApp, true)}
                              >
                                Cloud VM
                              </button>
                            )}
                            {(!supportsOAuth || app.tokenLabel) && (
                              <button type="button" className="gb-btn-subtle" onClick={() => openConnectModal(app)}>
                                {supportsOAuth ? 'Token' : t.connect}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Custom External MCP Servers + Webhook Endpoint */}
            <div className="gb-two-col gb-mt">
              <div className="gb-card">
                <h3>{t.addCustomMcp}</h3>
                <p className="gb-muted">{t.addCustomMcpSub}</p>
                <div className="gb-preset-bar">
                  <span className="gb-muted">{t.presetsLabel}</span>
                  {EXTERNAL_MCP_PRESETS.map((pr) => (
                    <button
                      key={pr.name}
                      type="button"
                      className="gb-btn-subtle gb-preset-logo-btn"
                      onClick={() => setNewMcpForm({ name: pr.name, transport: pr.transport, endpoint: pr.endpoint, authHeader: '' })}
                    >
                      <BrandLogoCdn slug={pr.provider} size={15} alt={pr.name} />
                      <span>{pr.name}</span>
                    </button>
                  ))}
                </div>
                <form className="gb-form" onSubmit={handleAddMcp}>
                  <label>Server Name</label>
                  <input type="text" placeholder="e.g. Canva Official MCP" value={newMcpForm.name} onChange={(e) => setNewMcpForm((p) => ({ ...p, name: e.target.value }))} />
                  <label>Transport</label>
                  <select value={newMcpForm.transport} onChange={(e) => setNewMcpForm((p) => ({ ...p, transport: e.target.value }))}>
                    <option value="streamable_http">Streamable HTTP (Remote URL)</option>
                    <option value="stdio">Local stdio (CLI)</option>
                  </select>
                  <label>{newMcpForm.transport === 'stdio' ? 'Command' : 'Endpoint URL'}</label>
                  <input type="text" placeholder={newMcpForm.transport === 'stdio' ? 'npx -y @canva/cli@latest mcp' : 'https://mcp.canva.com/mcp'} value={newMcpForm.endpoint} onChange={(e) => setNewMcpForm((p) => ({ ...p, endpoint: e.target.value }))} />
                  <label>Bearer Auth Header (Encrypted)</label>
                  <input type="password" placeholder="Optional Authorization header" value={newMcpForm.authHeader} onChange={(e) => setNewMcpForm((p) => ({ ...p, authHeader: e.target.value }))} />
                  <button type="submit" className="gb-btn-blue">{t.connectSyncBtn}</button>
                </form>
              </div>

              <div className="gb-card">
                <h3>Meta / Instagram Webhook</h3>
                <p className="gb-muted">Use this callback URL in Meta Developer Console (`hub.challenge` &amp; `X-Hub-Signature-256` verified automatically).</p>
                <div className="gb-webhook-strip">
                  <strong>Webhook Callback URL</strong>
                  <code>{`${typeof window !== 'undefined' ? window.location.origin : 'https://www.deepernova.com'}/api/office-agent/webhooks/instagram`}</code>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ---------- VIEW D: SKILLS (SHOW-A-BOT) & DURABLE MEMORY ---------- */}
        {section === 'skills' && (
          <div className="gb-page-scroll">
            <div className="gb-page-header">
              <div>
                <h2>Skills &amp; Durable Memory</h2>
                <p>Teach repeatable multi-step workflows via Show-a-Bot and maintain cross-chat rules for each bot.</p>
              </div>
              <div className="gb-btn-row">
                <button type="button" className="gb-btn-blue" onClick={handleStartTeachTask}>● Teach a Task Now</button>
                <button type="button" className="gb-mobile-burger" onClick={() => setMobileDrawerOpen(true)}>☰</button>
              </div>
            </div>

            <div className="gb-two-col">
              <div className="gb-card">
                <h3>Durable Memory — {activeBot?.name}</h3>
                <form className="gb-form" onSubmit={handleAddMemory}>
                  <div className="gb-row-2">
                    <select value={newMemForm.kind} onChange={(e) => setNewMemForm((p) => ({ ...p, kind: e.target.value }))}>
                      <option value="rule">Standing Rule</option>
                      <option value="preference">Preference</option>
                      <option value="fact">Fact</option>
                      <option value="log">Dated Log</option>
                    </select>
                    <label className="gb-check">
                      <input type="checkbox" checked={newMemForm.pinned} onChange={(e) => setNewMemForm((p) => ({ ...p, pinned: e.target.checked }))} />
                      Pin permanently
                    </label>
                  </div>
                  <textarea rows={2} placeholder="e.g. Never send external messages without my explicit approval." value={newMemForm.content} onChange={(e) => setNewMemForm((p) => ({ ...p, content: e.target.value }))} />
                  <button type="submit" className="gb-btn-blue">Save Memory</button>
                </form>

                <div className="gb-stack gb-mt">
                  {activeMemories.map((m) => (
                    <div key={m.id} className="gb-subcard">
                      <div className="gb-card-top">
                        <span className="gb-badge gb-badge-blue">{m.kind}</span>
                        <button type="button" className="gb-link-del" onClick={async () => {
                          await fetch(`${API_BASE_URL}/api/office-agent/memories/${encodeURIComponent(m.id)}`, { method: 'DELETE', credentials: 'include', headers: apiHeaders });
                          loadBootstrap(activeBotId);
                        }}>Delete</button>
                      </div>
                      <p className="gb-card-desc">{m.content}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="gb-card">
                <h3>Compiled &ldquo;Show-a-Bot&rdquo; Skills ({skills.length})</h3>
                <div className="gb-stack">
                  {skills.map((sk) => (
                    <div key={sk.id} className="gb-subcard">
                      <div className="gb-card-top">
                        <strong>{sk.name}</strong>
                        <button
                          type="button"
                          className="gb-btn-blue"
                          onClick={() => {
                            setSection('workspace');
                            handleSendMessage(`Jalankan Skill "${sk.name}":\n${sk.compiledMarkdown}`);
                          }}
                        >
                          Run Skill
                        </button>
                      </div>
                      <pre className="gb-mini-pre">{sk.compiledMarkdown}</pre>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ---------- VIEW E: APPROVALS & TRANSPARENT AUDIT ACTIVITY ---------- */}
        {section === 'activity' && (
          <div className="gb-page-scroll">
            <div className="gb-page-header">
              <div>
                <h2>Approvals &amp; Security Audit Ledger</h2>
                <p>Zero silent background actions — every external publish gate, tool execution, and bridge handoff is logged.</p>
              </div>
              <button type="button" className="gb-mobile-burger" onClick={() => setMobileDrawerOpen(true)}>☰</button>
            </div>

            <div className="gb-card gb-mb-14">
              <div className="gb-card-top">
                <div>
                  <h3>Jurnal Perjalanan Kantor — Chief of Staff ({journeyLogs.length})</h3>
                  <p className="gb-muted">Catatan real-time semua aktivitas anak buah AI: buka tab browser, searching Google, simpan desain user, tagih aset antar-AI, hingga serah terima.</p>
                </div>
                <span className="gb-badge gb-badge-green">LIVE CHRONICLE</span>
              </div>
              <div className="gb-audit-scroll gb-mt-sm">
                {journeyLogs.length === 0 ? (
                  <p className="gb-muted">Belum ada catatan perjalanan. Mulai suruh Chief of Staff atau chat anak buah AI langsung!</p>
                ) : journeyLogs.map((j) => (
                  <div key={j.id} className="gb-audit-item">
                    <div className="gb-card-top">
                      <div className="gb-flex-row">
                        <span className="gb-tab-bot-dot" style={{ background: j.actorColor || '#0890ff' }} />
                        <strong>{j.actorName}{j.targetName ? ` → ${j.targetName}` : ''}</strong>
                        <span className="gb-badge">{j.category}</span>
                      </div>
                      <span className="gb-muted">{formatTime(j.createdAt)}</span>
                    </div>
                    <p>{j.summary}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="gb-two-col">
              <div className="gb-card">
                <h3>Approval Queue &amp; History ({approvals.length})</h3>
                <div className="gb-stack">
                  {approvals.length === 0 ? (
                    <p className="gb-muted">No approval requests yet.</p>
                  ) : approvals.map((apr) => {
                    let payload = {};
                    try { payload = JSON.parse(apr.payloadJson || '{}'); } catch { }
                    return (
                      <div key={apr.id} className="gb-subcard">
                        <div className="gb-card-top">
                          <strong>{apr.title}</strong>
                          <span className={`gb-badge ${apr.status === 'pending' ? 'gb-badge-amber' : apr.status === 'executed' ? 'gb-badge-green' : ''}`}>{apr.status}</span>
                        </div>
                        <p className="gb-card-desc">{payload.caption || apr.actionName}</p>
                        {apr.status === 'pending' && (
                          <div className="gb-btn-row">
                            <button type="button" className="gb-btn-green" onClick={() => handleDecideApproval(apr, 'approve')}>Approve</button>
                            <button type="button" className="gb-btn-danger" onClick={() => handleDecideApproval(apr, 'reject')}>Reject</button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="gb-card">
                <h3>Audit Ledger ({auditLogs.length})</h3>
                <div className="gb-audit-scroll">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="gb-audit-item">
                      <div className="gb-card-top">
                        <span className={`gb-badge ${log.status === 'error' ? 'gb-badge-red' : log.status === 'pending_approval' ? 'gb-badge-amber' : 'gb-badge-green'}`}>
                          {log.provider}.{log.actionName}
                        </span>
                        <span className="gb-muted">{formatTime(log.createdAt)}</span>
                      </div>
                      <p>{log.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ==================== 4. RIGHT DYNAMIC SPLIT PANE: AGENTS COMPUTER ==================== */}
      {computerOpen && (
        <aside className={`gb-computer-pane ${computerExpanded ? 'is-expanded' : ''}`} aria-label="Agents Computer Preview">
          <div className="gb-comp-chrome">
            <div className="gb-comp-title">
              <span className="gb-green-pulse" />
              <strong>Agents Computer</strong>
              <span className={`gb-live-pill is-${vmStreamStatus}`}>
                {vmStreamStatus === 'live' ? 'LIVE' : vmStreamStatus === 'reconnecting' ? 'SYNC' : 'BOOT'}
              </span>
            </div>
            <div className="gb-comp-tabs">
              <button type="button" className={computerTab === 'browser' ? 'is-active' : ''} onClick={() => setComputerTab('browser')}>{t.browserTab}</button>
              <button type="button" className={computerTab === 'files' ? 'is-active' : ''} onClick={() => setComputerTab('files')}>{t.filesTab}</button>
              <button type="button" className={computerTab === 'terminal' ? 'is-active' : ''} onClick={() => setComputerTab('terminal')}>{t.terminalTab}</button>
              {activePageArtifact && (
                <button type="button" className={computerTab === 'pages' ? 'is-active' : ''} onClick={() => setComputerTab('pages')}>{t.pagesTab}</button>
              )}
            </div>
            <div className="gb-comp-win-btns">
              <button
                type="button"
                className={`gb-comp-audio ${vmAudioEnabled ? 'is-on' : ''} ${vmAudioActive ? 'is-playing' : ''}`}
                onClick={handleToggleVmAudio}
                title={vmAudioEnabled ? 'Suara VM Aktif (klik untuk mute)' : 'Suara VM Mati (klik untuk nyalakan)'}
              >
                <CdnIcon name={vmAudioEnabled ? 'volume-2' : 'volume-x'} size={14} />
              </button>
              <button
                type="button"
                className="gb-comp-expand"
                onClick={() => setComputerExpanded((v) => !v)}
                title={computerExpanded ? 'Restore size' : 'Expand'}
              >
                <CdnIcon name={computerExpanded ? 'minimize-2' : 'maximize-2'} size={14} />
              </button>
              <button type="button" className="gb-comp-close" onClick={() => setComputerOpen(false)} title="Tutup">
                <CdnIcon name="x" size={15} />
              </button>
            </div>
          </div>

          {/* SUBTAB 1: REAL-TIME LIVE CLOUD OS DESKTOP STREAM */}
          {computerTab === 'browser' && (
            <div className="gb-comp-body">
              {/* Show Multi-Tab Strip ONLY when more than 1 tab is open */}
              {vmTabs.length > 1 && (
                <div className="gb-vm-tabs-bar">
                  {vmTabs.map((tb) => {
                    const isOwnerWorking = Boolean(tb.botId && workingBotsMap[tb.botId]?.active);
                    const ownerColor = tb.botColor || (tb.botName ? '#0890ff' : '#64748b');
                    return (
                      <div
                        key={tb.index}
                        className={`gb-vm-tab-pill ${tb.active ? 'is-active' : ''} ${tb.botName ? 'is-bot-owned' : ''} ${isOwnerWorking ? 'is-bot-working' : ''}`}
                        style={{ '--tab-owner-color': ownerColor }}
                        onClick={() => handleBrowserControlAction('switch_tab', { index: tb.index })}
                        title={`${tb.botName ? `Tab milik ${tb.botName}` : 'Tab Anda'} — ${tb.url || tb.title}`}
                      >
                        <span className="gb-vm-tab-owner-badge" style={{ background: ownerColor }}>
                          {isOwnerWorking && <span className="gb-tab-live-dot" />}
                          {tb.botName ? tb.botName.split(' ').slice(0, 2).join(' ') : 'Anda'}
                        </span>
                        <span className="gb-vm-tab-label">{tb.title || 'Tab'}</span>
                        <button
                          type="button"
                          className="gb-vm-tab-x"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            handleBrowserControlAction('close_tab', { index: tb.index });
                          }}
                          aria-label="Close tab"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    className="gb-vm-tab-add"
                    onClick={() => handleBrowserControlAction('new_tab')}
                    title="Tab Baru"
                  >
                    +
                  </button>
                </div>
              )}

              {/* Clean Minimal Browser Address Bar */}
              <form className="gb-browser-bar" onSubmit={handleBrowserNavigate}>
                <button type="button" className="gb-vm-nav-btn" onClick={() => handleBrowserControlAction('back')} title="Back">
                  <CdnIcon name="arrow-left" size={14} />
                </button>
                <button type="button" className="gb-vm-nav-btn" onClick={() => handleBrowserControlAction('reload')} title="Reload">
                  <CdnIcon name="rotate-cw" size={13} />
                </button>
                <button
                  type="button"
                  className={`gb-vm-nav-btn ${vmAppsOpen ? 'is-active' : ''}`}
                  onClick={() => setVmAppsOpen((v) => !v)}
                  title="Shortcut Aplikasi Cepat"
                >
                  <CdnIcon name="layout-grid" size={14} />
                </button>
                <input
                  type="text"
                  value={browserUrlInput}
                  onFocus={() => { urlBarFocusedRef.current = true; }}
                  onBlur={() => { urlBarFocusedRef.current = false; }}
                  onChange={(e) => setBrowserUrlInput(e.target.value)}
                  placeholder="https://... atau cari di Google"
                />
                <button type="submit" className="gb-vm-go-btn" disabled={browserBusy} title="Buka URL">
                  <CdnIcon name={browserBusy ? 'loader-2' : 'arrow-right'} size={14} spin={browserBusy} />
                </button>
                <button
                  type="button"
                  className="gb-browser-agent-run-btn"
                  disabled={browserBusy || isSending || !activeBot}
                  onClick={handleBrowserAgentRun}
                  title="Jalankan bot di halaman ini"
                >
                  <CdnIcon name={browserBusy || isSending ? 'loader-2' : 'play'} size={13} spin={browserBusy || isSending} />
                </button>
              </form>

              {/* Collapsible App Shortcuts Dock (toggled by grid icon) */}
              {vmAppsOpen && (
                <div className="gb-vm-app-dock">
                  {[
                    { id: 'home', label: 'Desktop', icon: 'monitor' },
                    { id: 'google', label: 'Google', slug: 'google', color: '#4285F4' },
                    { id: 'canva', label: 'Canva', slug: 'canva', color: '#00C4CC' },
                    { id: 'google_docs', label: 'Docs', slug: 'googledocs', color: '#4285F4' },
                    { id: 'google_sheets', label: 'Sheets', slug: 'googlesheets', color: '#34A853' },
                    { id: 'gmail', label: 'Gmail', slug: 'gmail', color: '#EA4335' },
                    { id: 'instagram', label: 'IG', slug: 'instagram', color: '#E4405F' },
                    { id: 'youtube', label: 'YT', slug: 'youtube', color: '#FF0000' },
                    { id: 'github', label: 'GitHub', slug: 'github', color: '#181717' }
                  ].map((shortcut) => (
                    <button
                      key={shortcut.id}
                      type="button"
                      disabled={browserBusy}
                      onClick={() => {
                        setVmAppsOpen(false);
                        handleOpenCloudApp(shortcut.id, true);
                      }}
                    >
                      {shortcut.slug ? (
                        <BrandLogoCdn slug={shortcut.slug} color={shortcut.color} size={13} alt={shortcut.label} />
                      ) : (
                        <CdnIcon name={shortcut.icon} size={13} />
                      )}
                      <span>{shortcut.label}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Live Streaming Interactive Cloud Desktop Viewport + Historical Step Replay! */}
              <div
                ref={vmViewportRef}
                tabIndex={0}
                onKeyDown={handleViewportKeyDown}
                className={`gb-browser-viewport ${takeoverActive ? 'is-interactive' : ''} ${liveFrameSrc ? 'is-streaming' : ''}`}
              >
                {(() => {
                  const replayStep = replayStepIndex !== null ? stepHistory[replayStepIndex] : null;
                  const activeClientMedia = replayStep?.clientMedia || (!replayStep ? clientMedia : null);
                  if (activeClientMedia?.type === 'youtube' && activeClientMedia?.embedUrl) {
                    return (
                      <div className="gb-vm-screen-stage" style={{ position: 'relative', width: '100%', height: '100%', background: '#000' }}>
                        <iframe
                          key={activeClientMedia.videoId}
                          src={activeClientMedia.embedUrl}
                          title={activeClientMedia.title || 'YouTube Player'}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                          style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
                        />
                        {aiCursor && (
                          <div
                            className={`gb-vm-ai-cursor is-${aiCursor.action || 'move'}`}
                            style={{
                              left: `${Math.min(92, Math.max(4, (aiCursor.x / 1280) * 100))}%`,
                              top: `${Math.min(90, Math.max(6, (aiCursor.y / 800) * 100))}%`,
                              '--cursor-color': aiCursor.botColor || '#0890ff',
                              pointerEvents: 'none',
                              zIndex: 40
                            }}
                          >
                            <svg className="gb-ai-cursor-svg" width="22" height="22" viewBox="0 0 24 24" fill="none">
                              <path d="M4 3L19.5 11.2L12.6 13.4L9.8 20.5L4 3Z" fill="var(--cursor-color, #0890ff)" stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" />
                            </svg>
                            <span className="gb-ai-cursor-tag">
                              {aiCursor.botName || 'AI'}{aiCursor.label ? ` • ${aiCursor.label}` : ''}
                            </span>
                          </div>
                        )}
                        <div
                          style={{
                            position: 'absolute',
                            top: 10,
                            right: 10,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            background: 'rgba(15, 23, 42, 0.82)',
                            backdropFilter: 'blur(8px)',
                            color: '#e2e8f0',
                            padding: '5px 10px',
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 600,
                            border: '1px solid rgba(52, 211, 153, 0.35)'
                          }}
                        >
                          <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#34d399', display: 'inline-block' }} />
                          <span>Native HD di Perangkat Anda • 0 MB RAM Server</span>
                          <button
                            type="button"
                            onClick={() => setClientMedia(null)}
                            style={{
                              marginLeft: 4,
                              background: 'rgba(255,255,255,0.12)',
                              color: '#fff',
                              border: 'none',
                              borderRadius: 999,
                              padding: '2px 7px',
                              fontSize: 10,
                              cursor: 'pointer'
                            }}
                          >
                            Tutup
                          </button>
                        </div>
                      </div>
                    );
                  }
                  const renderLiveAiCursorOverlay = () => (!replayStep && aiCursor ? (
                    <div
                      className={`gb-vm-ai-cursor is-${aiCursor.action || 'move'}`}
                      style={{
                        left: `${Math.min(92, Math.max(4, (aiCursor.x / 1280) * 100))}%`,
                        top: `${Math.min(90, Math.max(6, (aiCursor.y / 800) * 100))}%`,
                        '--cursor-color': aiCursor.botColor || '#0890ff',
                        transition: 'left 0.42s cubic-bezier(0.22, 1, 0.36, 1), top 0.42s cubic-bezier(0.22, 1, 0.36, 1)',
                        pointerEvents: 'none',
                        zIndex: 40
                      }}
                    >
                      <svg className="gb-ai-cursor-svg" width="22" height="22" viewBox="0 0 24 24" fill="none">
                        <path d="M4 3L19.5 11.2L12.6 13.4L9.8 20.5L4 3Z" fill="var(--cursor-color, #0890ff)" stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" />
                      </svg>
                      <span className="gb-ai-cursor-tag">
                        {aiCursor.botName || 'AI'}{aiCursor.label ? ` • ${aiCursor.label}` : ''}
                      </span>
                    </div>
                  ) : null);

                  if (activeClientMedia?.type === 'search' && Array.isArray(activeClientMedia?.results)) {
                    return (
                      <div ref={clientSearchScrollRef} className="gb-vm-screen-stage" style={{ position: 'relative', width: '100%', height: '100%', background: '#ffffff', color: '#202124', overflowY: 'auto', scrollBehavior: 'smooth' }}>
                        <div style={{ position: 'sticky', top: 0, zIndex: 10, display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: '#fff', borderBottom: '1px solid #e5e7eb' }}>
                          <span style={{ fontWeight: 800, fontSize: 16, letterSpacing: '-0.03em' }}>
                            <span style={{ color: '#4285F4' }}>G</span><span style={{ color: '#EA4335' }}>o</span><span style={{ color: '#FBBC05' }}>o</span><span style={{ color: '#4285F4' }}>g</span><span style={{ color: '#34A853' }}>l</span><span style={{ color: '#EA4335' }}>e</span>
                          </span>
                          <div style={{ flex: 1, padding: '6px 12px', borderRadius: 999, background: '#f1f3f4', fontSize: 12.5, color: '#1f2937', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {(!replayStep && typedQueryText && activeClientMedia.query?.startsWith(typedQueryText)) ? typedQueryText : activeClientMedia.query}
                          </div>
                          {replayStep ? (
                            <button type="button" onClick={() => setReplayStepIndex(null)} style={{ fontSize: 11, background: '#0890ff', color: '#fff', border: 'none', borderRadius: 999, padding: '4px 10px', cursor: 'pointer', fontWeight: 600 }}>
                              ● LIVE
                            </button>
                          ) : (
                            <a href={activeClientMedia.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#1a73e8', textDecoration: 'none', fontWeight: 600, whiteSpace: 'nowrap' }}>
                              Tab Baru ↗
                            </a>
                          )}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '14px 16px' }}>
                          {activeClientMedia.results.map((r) => (
                            <div
                              key={r.index}
                              onClick={() => {
                                setReplayStepIndex(null);
                                setClientMedia({ type: 'web', title: r.title, url: r.url, offloadedToClient: true });
                                setBrowserUrlInput(r.url);
                              }}
                              style={{ cursor: 'pointer', padding: '6px 8px', borderRadius: 8, transition: 'background 0.15s' }}
                            >
                              <div style={{ fontSize: 11, color: '#4d5156', marginBottom: 2, wordBreak: 'break-all' }}>{r.url}</div>
                              <div style={{ fontSize: 14.5, fontWeight: 600, color: '#1a0dab', marginBottom: 3 }}>{r.title}</div>
                              {r.snippet && <div style={{ fontSize: 12.5, color: '#4d5156', lineHeight: 1.45 }}>{r.snippet}</div>}
                            </div>
                          ))}
                        </div>
                        {renderLiveAiCursorOverlay()}
                      </div>
                    );
                  }
                  if (activeClientMedia?.type === 'web' && activeClientMedia?.url) {
                    return (
                      <div className="gb-vm-screen-stage" style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#0f172a' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 12px', background: 'rgba(15,23,42,0.95)', borderBottom: '1px solid rgba(255,255,255,0.08)', fontSize: 11, color: '#e2e8f0', gap: 8 }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            🌐 {activeClientMedia.title || activeClientMedia.url} • <strong style={{ color: '#34d399' }}>{replayStep ? `Replay Langkah #${replayStepIndex + 1}` : 'Browser Perangkat Anda (0 MB RAM Server)'}</strong>
                          </span>
                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            {replayStep && (
                              <button type="button" onClick={() => setReplayStepIndex(null)} style={{ color: '#fff', background: '#0890ff', border: 'none', borderRadius: 999, padding: '3px 9px', cursor: 'pointer', fontWeight: 600 }}>
                                ● LIVE
                              </button>
                            )}
                            <a href={activeClientMedia.url} target="_blank" rel="noopener noreferrer" style={{ color: '#38bdf8', textDecoration: 'none', padding: '3px 9px', borderRadius: 999, background: 'rgba(56,189,248,0.14)' }}>
                              Buka di Tab Baru ↗
                            </a>
                            <button type="button" onClick={() => { setReplayStepIndex(null); setClientMedia(null); }} style={{ color: '#cbd5e1', background: 'rgba(255,255,255,0.1)', border: 'none', borderRadius: 999, padding: '3px 8px', cursor: 'pointer' }}>
                              Tutup
                            </button>
                          </div>
                        </div>
                        <iframe
                          ref={clientIframeRef}
                          key={activeClientMedia.url}
                          src={`${API_BASE_URL}/api/office-agent/client-proxy?url=${encodeURIComponent(activeClientMedia.url)}`}
                          title={activeClientMedia.title || 'Client Browser'}
                          sandbox="allow-scripts allow-forms allow-popups"
                          style={{ flex: 1, width: '100%', border: 'none', background: '#fff' }}
                        />
                        {renderLiveAiCursorOverlay()}
                        {!replayStep && clickRipple && (
                          <span
                            key={clickRipple.id}
                            className="gb-vm-click-ripple"
                            style={{ left: clickRipple.left, top: clickRipple.top, zIndex: 39, pointerEvents: 'none' }}
                          />
                        )}
                      </div>
                    );
                  }
                  if (!replayStep && !clientMedia && !liveFrameSrc && !computerState?.screenshotUrl) {
                    return (
                      <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, textAlign: 'center', color: '#94a3b8' }}>
                        {renderLiveAiCursorOverlay()}
                        <div style={{ fontSize: 14, fontWeight: 700, color: '#e2e8f0' }}>
                          {vmStreamStatus === 'reconnecting'
                            ? '🔄 Menyambungkan ulang Agents Computer VM...'
                            : '🖥️ Menyalakan Agents Computer VM (Mode Hemat RAM)...'}
                        </div>
                        <div style={{ fontSize: 12, maxWidth: 380, lineHeight: 1.5 }}>
                          Cloud Chromium VM aktif dengan YouTube Eco Saver (240p/360p) &amp; Auto-Sleep 60 detik. AI akan menggerakkan kursor, klik, ketik, dan scroll langsung di layar ini.
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginTop: 4 }}>
                          {[
                            { label: 'Google', app: 'google' },
                            { label: 'YouTube (Eco)', app: 'youtube' },
                            { label: 'Canva', app: 'canva' },
                            { label: 'Wikipedia', app: 'wikipedia' }
                          ].map((q) => (
                            <button
                              key={q.label}
                              type="button"
                              onClick={() => handleOpenCloudApp(q.app)}
                              style={{ padding: '6px 12px', borderRadius: 999, border: '1px solid rgba(148,163,184,0.28)', background: 'rgba(255,255,255,0.06)', color: '#e2e8f0', fontSize: 12, cursor: 'pointer' }}
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  }
                  const activeImgSrc = replayStep?.screenshotUrl
                    ? `${API_BASE_URL}${replayStep.screenshotUrl}`
                    : (liveFrameSrc || (computerState?.screenshotUrl ? `${API_BASE_URL}${computerState.screenshotUrl}` : ''));

                  if (activeImgSrc) {
                    return (
                      <div className="gb-vm-screen-stage">
                        <img
                          ref={vmImgRef}
                          src={activeImgSrc}
                          alt={replayStep?.title || computerState.title || 'Live Cloud Computer Desktop'}
                          draggable={false}
                          onClick={replayStep ? () => setReplayStepIndex(null) : handleViewportClick}
                          onDoubleClick={replayStep ? undefined : handleViewportDoubleClick}
                          onWheel={replayStep ? undefined : handleViewportWheel}
                        />
                        {replayStep && (
                          <div className="gb-manus-replay-banner">
                            <CdnIcon name="history" size={13} />
                            <span>Replay Langkah #{replayStepIndex + 1}: {replayStep.label || replayStep.name}</span>
                            <button type="button" onClick={() => setReplayStepIndex(null)}>● Kembali LIVE</button>
                          </div>
                        )}
                        {!replayStep && clickRipple && (
                          <span
                            key={clickRipple.id}
                            className="gb-vm-click-ripple"
                            style={{ left: clickRipple.left, top: clickRipple.top }}
                          />
                        )}
                        {!replayStep && aiCursor && (
                          <div
                            className={`gb-vm-ai-cursor is-${aiCursor.action || 'move'}`}
                            style={{
                              left: `${Math.min(97, Math.max(2, (aiCursor.x / 1280) * 100))}%`,
                              top: `${Math.min(95, Math.max(3, (aiCursor.y / 800) * 100))}%`,
                              '--cursor-color': aiCursor.botColor || '#0890ff'
                            }}
                          >
                            <svg className="gb-ai-cursor-svg" width="22" height="22" viewBox="0 0 24 24" fill="none">
                              <path d="M4 3L19.5 11.5L12.2 13.6L9.4 20.5L4 3Z" fill="var(--cursor-color)" stroke="#ffffff" strokeWidth="1.8" strokeLinejoin="round" />
                            </svg>
                            {(aiCursor.action === 'click' || aiCursor.action === 'scroll') && (
                              <span key={aiCursor.ts} className="gb-ai-cursor-ring" />
                            )}
                            <div className="gb-ai-cursor-tag">
                              <strong>{aiCursor.botName || 'AI'}</strong>
                              {aiCursor.label ? <span>{aiCursor.label}</span> : null}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div className="gb-vm-screen-stage gb-vm-instant-preview">
                      <iframe
                        src={`${API_BASE_URL}/api/office-agent/desktop-home`}
                        title="DeeperNova Cloud OS Desktop"
                        className="gb-vm-desktop-iframe"
                        style={{ width: '100%', height: '100%', border: 'none', background: '#f8fafc', pointerEvents: 'none' }}
                      />
                      <div className="gb-vm-agent-hud is-browser" style={{ bottom: 12, left: 12, right: 'auto' }}>
                        <span className="gb-hud-pulse" style={{ background: '#0890ff' }} />
                        <span>Menyambungkan Cloud Computer Live...</span>
                      </div>
                    </div>
                  );
                })()}

                {/* Real-Time Agent Screen HUD Pill — shows WHO is controlling the screen & WHAT they are doing! */}
                {liveScreenHud?.message && replayStepIndex === null && (
                  <div className={`gb-vm-agent-hud is-${liveScreenHud.kind || 'browser'}`}>
                    <span className="gb-hud-pulse" style={{ background: liveScreenHud.botColor || '#0890ff' }} />
                    <span>{liveScreenHud.message}</span>
                  </div>
                )}
              </div>

              {/* Timeline Replay Scrubber (only shown when agent has recorded steps) */}
              {stepHistory.length > 0 && (
                <div className="gb-manus-scrubber">
                  <button
                    type="button"
                    className="gb-scrubber-btn"
                    disabled={replayStepIndex === 0}
                    onClick={() => setReplayStepIndex((prev) => (prev === null ? Math.max(0, stepHistory.length - 1) : Math.max(0, prev - 1)))}
                    title="Mundur 1 langkah"
                  >
                    <CdnIcon name="skip-back" size={12} />
                  </button>
                  <button
                    type="button"
                    className="gb-scrubber-btn"
                    disabled={replayStepIndex === null}
                    onClick={() => setReplayStepIndex((prev) => (prev === null || prev >= stepHistory.length - 1 ? null : prev + 1))}
                    title="Maju 1 langkah"
                  >
                    <CdnIcon name="skip-forward" size={12} />
                  </button>
                  <input
                    type="range"
                    className="gb-scrubber-slider"
                    min={0}
                    max={Math.max(1, stepHistory.length)}
                    value={replayStepIndex === null ? Math.max(1, stepHistory.length) : replayStepIndex}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (v >= stepHistory.length) setReplayStepIndex(null);
                      else setReplayStepIndex(v);
                    }}
                  />
                  <button
                    type="button"
                    className={`gb-scrubber-live ${replayStepIndex === null ? 'is-live' : ''}`}
                    onClick={() => setReplayStepIndex(null)}
                    title="Lompat ke layar LIVE real-time"
                  >
                    <span className="gb-scrubber-dot" />
                    <span>{replayStepIndex === null ? 'LIVE' : `${replayStepIndex + 1}/${stepHistory.length}`}</span>
                  </button>
                </div>
              )}

              {/* Ultra-Compact Direct Keyboard & Control Strip */}
              <form
                className="gb-takeover-controls"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSubmitVmText(true);
                }}
              >
                <input
                  ref={vmTextInputRef}
                  type="text"
                  inputMode="text"
                  enterKeyHint="send"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="Ketik teks ke layar VM..."
                  value={takeoverTextInput}
                  onChange={(e) => setTakeoverTextInput(e.target.value)}
                />
                <button type="submit" title="Kirim + Enter">
                  <CdnIcon name="corner-down-left" size={14} />
                </button>
                <button
                  type="button"
                  className={takeoverActive ? 'is-live-ctrl' : ''}
                  onClick={() => {
                    setReplayStepIndex(null);
                    setTakeoverActive((v) => !v);
                  }}
                  title={takeoverActive ? 'Kendali Anda aktif (klik untuk mode pantau)' : 'Ambil alih kendali layar'}
                >
                  <CdnIcon name={takeoverActive ? 'hand' : 'mouse-pointer'} size={13} />
                </button>
              </form>
            </div>
          )}

          {/* SUBTAB 2: PAGES / ARTIFACTS */}
          {computerTab === 'pages' && (
            <div className="gb-comp-body gb-pages-body">
              {activePageArtifact ? (
                <div className="gb-page-preview">
                  <div className="gb-page-preview-head">
                    <strong>{activePageArtifact.path}</strong>
                    <a
                      href={`${API_BASE_URL}/api/office-agent/workspace/file?path=${encodeURIComponent(activePageArtifact.path)}&ownerKey=${encodeURIComponent(ownerKey)}&download=1`}
                      target="_blank"
                      rel="noreferrer"
                      className="gb-btn-blue"
                    >
                      Download
                    </a>
                  </div>
                  {activePageArtifact.kind === 'image' || /\.(png|jpe?g|webp)$/i.test(activePageArtifact.path || '') ? (
                    <img
                      src={activePageArtifact.previewUrl || `${API_BASE_URL}/api/office-agent/workspace/file?path=${encodeURIComponent(activePageArtifact.path)}&ownerKey=${encodeURIComponent(ownerKey)}`}
                      alt={activePageArtifact.path}
                      className="gb-page-img"
                    />
                  ) : (
                    <iframe
                      title={activePageArtifact.path}
                      src={`${API_BASE_URL}/api/office-agent/workspace/file?path=${encodeURIComponent(activePageArtifact.path)}&ownerKey=${encodeURIComponent(ownerKey)}`}
                      className="gb-page-iframe"
                    />
                  )}
                </div>
              ) : (
                <div className="gb-viewport-empty">
                  <strong>Pages &amp; Artifacts</strong>
                  <p>Generated 1080×1350 visual posters, campaign briefs, and HTML dashboards open side-by-side here.</p>
                </div>
              )}
            </div>
          )}

          {/* SUBTAB 3: LIVE CLOUD TERMINAL */}
          {computerTab === 'terminal' && (
            <div className="gb-comp-body gb-term-body">
              <div className="gb-term-output">
                {terminalLog.map((line, i) => (
                  <pre key={i} className={`gb-term-line is-${line.type}`}>{line.text}</pre>
                ))}
              </div>
              <form className="gb-term-input" onSubmit={handleRunTerminal}>
                <span>$</span>
                <input
                  type="text"
                  placeholder="ls, node -v, python --version..."
                  value={terminalInput}
                  onChange={(e) => setTerminalInput(e.target.value)}
                  disabled={terminalBusy}
                />
                <button type="submit" disabled={terminalBusy}>Run</button>
              </form>
            </div>
          )}

          {/* SUBTAB 4: SHARED DESIGN VAULT (USER + AI DESIGNS) & VM FILES */}
          {computerTab === 'files' && (
            <div className="gb-comp-body gb-files-body">
              <div className="gb-asset-upload-head">
                <div>
                  <strong>Shared Design Vault ({officeAssets.length})</strong>
                  <div className="gb-muted">Desain buatan User &amp; AI disimpan di sini agar bisa ditagih tim IG</div>
                </div>
                <button
                  type="button"
                  className="gb-btn-blue"
                  disabled={uploadingAsset}
                  onClick={() => designUploadRef.current?.click()}
                >
                  {uploadingAsset ? '...' : '+ Upload Desain'}
                </button>
              </div>

              {officeAssets.length > 0 && (
                <div className="gb-asset-grid">
                  {officeAssets.map((a) => {
                    let delivered = [];
                    try { delivered = JSON.parse(a.deliveredToJson || '[]'); } catch { }
                    return (
                      <div key={a.id} className="gb-asset-card">
                        {a.publicUrl && a.kind === 'design' && (
                          <img
                            src={`${API_BASE_URL}${a.publicUrl}`}
                            alt={a.title}
                            onClick={() => {
                              setActivePageArtifact({ path: a.title, kind: 'image', previewUrl: `${API_BASE_URL}${a.publicUrl}` });
                              setComputerTab('pages');
                            }}
                          />
                        )}
                        <div className="gb-asset-meta">
                          <div className="gb-card-top">
                            <span className={`gb-badge ${a.sourceType === 'user' ? 'gb-badge-blue' : 'gb-badge-green'}`}>
                              {a.sourceType === 'user' ? 'Desain User' : 'Desain AI'}
                            </span>
                            <span className="gb-mono gb-muted">{a.id}</span>
                          </div>
                          <strong>{a.title}</strong>
                          {delivered.length > 0 && (
                            <div className="gb-asset-delivered">
                              ✓ Diserahkan ke {delivered[delivered.length - 1].toBotName}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="gb-files-subhead">Shared VM Files ({workspaceFiles.length})</div>
              {workspaceFiles.length === 0 ? (
                <div className="gb-viewport-empty">
                  <strong>Shared VM Disk Empty</strong>
                  <p>Files created by any bot in your organization appear here automatically.</p>
                </div>
              ) : workspaceFiles.map((f) => (
                <div key={f.path} className="gb-file-item">
                  <div
                    className="gb-file-name"
                    onClick={() => {
                      setActivePageArtifact({ path: f.path, kind: /\.(png|jpe?g|webp)$/i.test(f.path) ? 'image' : 'file' });
                      setComputerTab('pages');
                    }}
                  >
                    <strong>{f.path}</strong>
                    <span className="gb-muted">{f.size} B</span>
                  </div>
                  <a
                    href={`${API_BASE_URL}/api/office-agent/workspace/file?path=${encodeURIComponent(f.path)}&ownerKey=${encodeURIComponent(ownerKey)}&download=1`}
                    target="_blank"
                    rel="noreferrer"
                    className="gb-btn-subtle"
                  >
                    ↓
                  </a>
                </div>
              ))}
            </div>
          )}
        </aside>
      )}

      {/* ==================== MODALS: COMMAND PALETTE, NEW BOT, NEW GROUP, CONNECT APP ==================== */}
      {cmdPaletteOpen && (
        <div className="gb-modal-overlay" onClick={() => setCmdPaletteOpen(false)}>
          <div className="gb-palette" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              type="text"
              placeholder="Jump to bot, group chat, Teach a Task, Connectors, or view..."
              value={cmdQuery}
              onChange={(e) => setCmdQuery(e.target.value)}
            />
            <div className="gb-palette-list">
              {paletteActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => {
                    act.run();
                    setCmdPaletteOpen(false);
                    setCmdQuery('');
                  }}
                >
                  <div>
                    <strong>{act.label}</strong>
                    <span>{act.sub}</span>
                  </div>
                  <span className="gb-badge">{act.group}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {hireModalOpen && (
        <div className="gb-modal-overlay" onClick={() => setHireModalOpen(false)}>
          <div className="gb-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gb-modal-head">
              <BotFaceAvatar kind={newBotForm.avatar} color={newBotForm.accentColor} size={56} float />
              <div>
                <h3>Create Persistent AI Teammate</h3>
                <p className="gb-muted">Choose a mascot character &amp; color for your Cloud Computer teammate.</p>
              </div>
            </div>
            <div className="gb-mascot-picker">
              {MASCOT_STYLES.map((ms) => (
                <button
                  key={ms.id}
                  type="button"
                  className={`gb-mascot-opt ${newBotForm.avatar === ms.id ? 'is-picked' : ''}`}
                  onClick={() => setNewBotForm((f) => ({ ...f, avatar: ms.id }))}
                >
                  <BotFaceAvatar kind={ms.id} color={newBotForm.accentColor} size={36} />
                  <span>{ms.label}</span>
                </button>
              ))}
            </div>
            <div className="gb-preset-row">
              {ROLE_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => setNewBotForm((f) => ({ ...f, name: p.name, role: p.role, accentColor: p.accent }))}
                >
                  {p.name}
                </button>
              ))}
            </div>
            <form className="gb-form" onSubmit={handleCreateBot}>
              <label>Bot Name</label>
              <input type="text" required value={newBotForm.name} onChange={(e) => setNewBotForm((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. Revenue Ops Lead" />
              <label>Role</label>
              <input type="text" value={newBotForm.role} onChange={(e) => setNewBotForm((p) => ({ ...p, role: e.target.value }))} placeholder="What does this teammate own?" />
              <label>Accent Identity</label>
              <div className="gb-swatches">
                {BOT_ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={newBotForm.accentColor === hex ? 'is-picked' : ''}
                    style={{ background: hex }}
                    onClick={() => setNewBotForm((p) => ({ ...p, accentColor: hex }))}
                  />
                ))}
              </div>
              <label>Standing Rules</label>
              <textarea rows={3} value={newBotForm.systemRules} onChange={(e) => setNewBotForm((p) => ({ ...p, systemRules: e.target.value }))} placeholder="Permanent boundaries & voice..." />
              <div className="gb-btn-row gb-end">
                <button type="button" className="gb-btn-subtle" onClick={() => setHireModalOpen(false)}>Cancel</button>
                <button type="submit" className="gb-btn-blue">Create Bot</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {groupModalOpen && (
        <div className="gb-modal-overlay" onClick={() => setGroupModalOpen(false)}>
          <div className="gb-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Create Multi-Bot Group Chat (2–6 Bots)</h3>
            <p className="gb-muted">Bots coordinate directly inside one shared channel and hand off milestones autonomously.</p>
            <form className="gb-form" onSubmit={handleCreateGroup}>
              <label>Channel Name</label>
              <input type="text" required placeholder="e.g. q4-product-launch" value={newGroupForm.name} onChange={(e) => setNewGroupForm((p) => ({ ...p, name: e.target.value }))} />
              <label>Goal / Description</label>
              <input type="text" placeholder="Shared mission for this bot squad" value={newGroupForm.description} onChange={(e) => setNewGroupForm((p) => ({ ...p, description: e.target.value }))} />
              <label>Select 2–6 Participating Bots</label>
              <div className="gb-member-picks">
                {bots.map((b) => {
                  const checked = newGroupForm.memberBotIds.includes(b.id);
                  return (
                    <label key={b.id} className={`gb-member-chip ${checked ? 'is-on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setNewGroupForm((p) => ({
                            ...p,
                            memberBotIds: checked
                              ? p.memberBotIds.filter((x) => x !== b.id)
                              : [...p.memberBotIds, b.id].slice(0, 6)
                          }));
                        }}
                      />
                      <BotFaceAvatar kind={b} color={b.accentColor} size={26} />
                      <span>{b.name}</span>
                    </label>
                  );
                })}
              </div>
              <div className="gb-btn-row gb-end">
                <button type="button" className="gb-btn-subtle" onClick={() => setGroupModalOpen(false)}>Cancel</button>
                <button type="submit" className="gb-btn-blue">Launch Group Chat</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {connectModalApp && (
        <div className="gb-modal-overlay" onClick={() => setConnectModalApp(null)}>
          <div className="gb-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gb-modal-head">
              <span className="gb-app-tile" style={{ background: connectModalApp.color }}>{connectModalApp.badge}</span>
              <div>
                <h3>Connect {connectModalApp.name}</h3>
                <p className="gb-muted">Encrypted server-side with AES-256-GCM. Plaintext keys never reach the LLM.</p>
              </div>
            </div>
            <form className="gb-form" onSubmit={handleSaveVaultConnection}>
              <label>Account Label</label>
              <input type="text" required value={connModalForm.label} onChange={(e) => setConnModalForm((p) => ({ ...p, label: e.target.value }))} />
              {(connectModalApp.needsIgUserId || connectModalApp.needsAccountField) && (
                <>
                  <label>{connectModalApp.needsAccountField || 'Instagram Business User ID'}</label>
                  <input
                    type="text"
                    placeholder={connectModalApp.needsIgUserId ? '17841400000000000' : 'ID / Endpoint URL'}
                    value={connModalForm.igUserId}
                    onChange={(e) => setConnModalForm((p) => ({ ...p, igUserId: e.target.value }))}
                  />
                </>
              )}
              <label>{connectModalApp.tokenLabel || 'OAuth Access Token / API Key / Webhook'}</label>
              <input
                type="password"
                required={connectModalApp.provider !== 'custom_api'}
                placeholder="Paste token / webhook securely..."
                value={connModalForm.accessToken}
                onChange={(e) => setConnModalForm((p) => ({ ...p, accessToken: e.target.value }))}
              />
              <label>Scopes</label>
              <input type="text" value={connModalForm.scopes} onChange={(e) => setConnModalForm((p) => ({ ...p, scopes: e.target.value }))} />
              <div className="gb-btn-row gb-end">
                <button type="button" className="gb-btn-subtle" onClick={() => setConnectModalApp(null)}>Cancel</button>
                <button type="submit" className="gb-btn-blue">Encrypt &amp; Connect</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== SETTINGS MODAL (LIGHT/NIGHT MODE + GLOBAL LANGUAGE SYNC) ==================== */}
      {settingsOpen && (
        <div className="gb-modal-overlay" onClick={() => setSettingsOpen(false)}>
          <div className="gb-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gb-modal-head">
              <div>
                <h3>{t.settingsTitle}</h3>
                <p className="gb-muted">{t.settingsSub}</p>
              </div>
            </div>

            <div className="gb-form">
              <label>{t.appearanceLabel}</label>
              <div className="gb-settings-grid">
                <button
                  type="button"
                  className={`gb-choice-card ${theme === 'light' ? 'is-picked' : ''}`}
                  onClick={() => applyTheme('light')}
                >
                  <strong>{t.lightMode}</strong>
                </button>
                <button
                  type="button"
                  className={`gb-choice-card ${theme === 'dark' ? 'is-picked' : ''}`}
                  onClick={() => applyTheme('dark')}
                >
                  <strong>{t.darkMode}</strong>
                </button>
              </div>

              <label>{t.languageLabel}</label>
              <div className="gb-settings-grid gb-settings-grid-3">
                {LANGUAGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    className={`gb-choice-card ${lang === opt.code ? 'is-picked' : ''}`}
                    onClick={() => handleSelectLanguage(opt.code)}
                  >
                    <span>{opt.flag}</span>
                    <strong>{opt.label}</strong>
                  </button>
                ))}
              </div>

              <label>{t.defaultModelLabel}</label>
              <select value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)}>
                {OFFICE_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>{m.label} ({m.badge})</option>
                ))}
              </select>

              <label>{t.mcpReadyLabel}</label>
              <div className="gb-subcard">
                <strong>{mcpServers.length} MCP Servers · {mcpServers.reduce((acc, m) => acc + (m.tools?.length || 0), 0)} Tools ONLINE</strong>
                <div className="gb-muted">Pre-configured DeeperNova MCP suite active &amp; synced.</div>
              </div>

              {/* MULTI-ACCOUNT FREELLM POOL (INSTANT A -> B -> C AUTO-FAILOVER) */}
              <label>Multi-Akun FreeLLM Pool (Auto-Failover A → B → C)</label>
              <div className="gb-subcard">
                <div className="gb-card-top">
                  <strong>{llmPool ? `${llmPool.totalActive} Pool Aktif (${llmPool.keyedCount} Akun Keyed · ${llmPool.keylessCount} Keyless)` : 'Memuat status pool...'}</strong>
                  <span className="gb-badge gb-badge-green">Hedged Race ON</span>
                </div>
                <div className="gb-muted" style={{ marginBottom: 8 }}>
                  Jika Akun A kena limit (429/402) atau lambat &gt;950ms, sistem otomatis pindah ke Akun B, C, dst. secara instan tanpa restart!
                </div>
                {llmPool?.targets?.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
                    {llmPool.targets.map((tg) => (
                      <span
                        key={tg.id}
                        className={`gb-badge ${tg.status === 'healthy' ? 'gb-badge-green' : 'gb-badge-amber'}`}
                        title={`${tg.label} (${tg.keyPreview})`}
                      >
                        {tg.platform} · {tg.status === 'healthy' ? 'Siap' : `Cooldown ${tg.cooldownSec}s`}
                      </span>
                    ))}
                  </div>
                )}
                {llmPool?.localAccounts?.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10 }}>
                    {llmPool.localAccounts.map((acc) => (
                      <div key={`${acc.platform}_${acc.index}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                        <span><strong>{acc.label}</strong> ({acc.platform}) · <code>{acc.keyPreview}</code></span>
                        <button type="button" className="gb-btn-subtle" onClick={() => handleRemovePoolAccount(acc.platform, acc.index)}>Hapus</button>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <select
                    value={poolForm.platform}
                    onChange={(e) => setPoolForm((p) => ({ ...p, platform: e.target.value }))}
                  >
                    {(llmPool?.supportedProviders || [
                      { id: 'groq', name: 'Groq Free Tier (Super Cepat ~300ms)' },
                      { id: 'gemini', name: 'Google AI Studio (Gemini)' },
                      { id: 'cerebras', name: 'Cerebras Cloud (Ultra Cepat)' },
                      { id: 'openrouter', name: 'OpenRouter (:free models)' },
                      { id: 'mistral', name: 'Mistral AI Free Tier' },
                      { id: 'nvidia', name: 'NVIDIA NIM Free Credits' },
                      { id: 'freellmapi', name: 'FreeLLM Gateway Key' }
                    ]).map((pr) => (
                      <option key={pr.id} value={pr.id}>{pr.name}</option>
                    ))}
                  </select>
                  <textarea
                    rows={2}
                    placeholder="Tempel 1 atau banyak API key (pisahkan baris baru atau koma untuk Akun A, Akun B, Akun C...)"
                    value={poolForm.keys}
                    onChange={(e) => setPoolForm((p) => ({ ...p, keys: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="gb-btn-blue"
                    disabled={poolBusy || !poolForm.keys.trim()}
                    onClick={handleAddPoolAccounts}
                  >
                    <CdnIcon name={poolBusy ? 'loader-2' : 'plus'} size={14} spin={poolBusy} />
                    <span>{poolBusy ? 'Menyimpan...' : 'Tambah ke Pool Auto-Failover'}</span>
                  </button>
                </div>
              </div>

              <div className="gb-btn-row gb-end">
                <button type="button" className="gb-btn-blue" onClick={() => setSettingsOpen(false)}>{t.close}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 5. NATIVE ANDROID / MOBILE BOTTOM NAVIGATION BAR ==================== */}
      <nav className="gb-mobile-bottom-nav" aria-label="Office Agent Mobile Navigation">
        <button
          type="button"
          className={section === 'workspace' && !mobileDrawerOpen && !computerOpen ? 'is-active' : ''}
          onClick={() => { setSection('workspace'); setMobileDrawerOpen(false); setComputerOpen(false); setMobileMoreOpen(false); }}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span>{t.navChat}</span>
        </button>
        <button
          type="button"
          className={mobileDrawerOpen ? 'is-active' : ''}
          onClick={() => { setMobileDrawerOpen((v) => !v); setComputerOpen(false); setMobileMoreOpen(false); }}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
          <span>{t.navBots}</span>
        </button>
        <button
          type="button"
          className={section === 'routines' && !mobileDrawerOpen && !computerOpen ? 'is-active' : ''}
          onClick={() => { setSection('routines'); setMobileDrawerOpen(false); setComputerOpen(false); setMobileMoreOpen(false); }}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="9" />
            <polyline points="12 7 12 12 15.5 14" />
          </svg>
          <span>{t.navRoutines}</span>
        </button>
        <button
          type="button"
          className={section === 'connectors' && !mobileDrawerOpen && !computerOpen ? 'is-active' : ''}
          onClick={() => { setSection('connectors'); setMobileDrawerOpen(false); setComputerOpen(false); setMobileMoreOpen(false); }}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </svg>
          <span>{t.navApps}</span>
        </button>
        <button
          type="button"
          className={computerOpen ? 'is-active' : ''}
          onClick={() => { setComputerOpen((v) => !v); setMobileDrawerOpen(false); setMobileMoreOpen(false); }}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="2" y="3" width="20" height="14" rx="2" />
            <line x1="8" y1="21" x2="16" y2="21" />
            <line x1="12" y1="17" x2="12" y2="21" />
          </svg>
          <span>{t.navVm}</span>
          {pendingApprovals.length > 0 && <span className="gb-mob-nav-badge">{pendingApprovals.length}</span>}
        </button>
      </nav>

      {/* ==================== MANDATORY LOGIN GATE MODAL (CREDITS EXHAUSTED) ==================== */}
      {loginGateModal.open && (
        <div className="gb-modal-overlay gb-login-gate-overlay" onClick={() => setLoginGateModal({ open: false, reason: '' })}>
          <div className="gb-modal gb-login-gate-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gb-login-gate-icon">
              <CdnIcon name="lock" size={26} />
            </div>
            <h3>Login untuk Melanjutkan Office Agent</h3>
            <p className="gb-login-gate-desc">
              {loginGateModal.reason || 'Kredit gratis Office Agent Anda sudah habis. Masuk ke akun DeeperNova untuk terus menggunakan AI Agent & Cloud Computer.'}
            </p>
            <div className="gb-login-gate-meter">
              <div className="gb-credit-head">
                <span>Sisa Kredit Tamu</span>
                <strong>{creditStatus.remaining ?? 0} / {creditStatus.total || 30}</strong>
              </div>
              <div className="gb-credit-bar">
                <div
                  className="gb-credit-bar-fill"
                  style={{ width: `${Math.max(0, Math.min(100, ((creditStatus.remaining ?? 0) / (creditStatus.total || 30)) * 100))}%` }}
                />
              </div>
            </div>
            <ul className="gb-login-gate-perks">
              <li><CdnIcon name="check" size={14} /> Cloud Computer persisten & sesi login akun tetap tersimpan</li>
              <li><CdnIcon name="check" size={14} /> Semua karyawan AI & eksekusi otonom tanpa batas kredit tamu</li>
              <li><CdnIcon name="check" size={14} /> Sinkronisasi file workspace, memori, dan rutinitas otomatis</li>
            </ul>
            <div className="gb-login-gate-actions">
              <button
                type="button"
                className="gb-btn-blue gb-login-gate-primary"
                onClick={() => {
                  setLoginGateModal({ open: false, reason: '' });
                  setBillingOpen(true);
                }}
              >
                <span>💎 Upgrade QRIS (Mulai Rp 10rb)</span>
              </button>
              <button type="button" className="gb-btn-blue gb-login-gate-primary" onClick={handleGoToLogin}>
                <CdnIcon name="log-in" size={15} />
                <span>Login / Daftar Sekarang</span>
              </button>
              <button type="button" className="gb-btn-ghost" onClick={() => setLoginGateModal({ open: false, reason: '' })}>
                Nanti Saja
              </button>
            </div>
          </div>
        </div>
      )}

      <BillingModal
        open={billingOpen}
        onClose={() => setBillingOpen(false)}
        user={user}
        apiHeaders={apiHeaders}
        onPaymentSuccess={(sub, order) => {
          notify('success', `🎉 Pembayaran ${order?.planName || order?.plan_name || 'QRIS'} berhasil! +${order?.creditsGrant || order?.credits_grant || 0} kredit aktif.`);
          loadBootstrap(activeBotId);
        }}
      />
      <PremiumWelcomeModal user={user} />
    </div>
  );
}
