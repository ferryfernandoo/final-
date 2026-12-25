// ============================================================
// Deepernova AI ChatBot — Modular Constants & Pure Helpers
// ============================================================

export const formatBubbleDomainLabel = (cleanDomain) => {
  if (!cleanDomain) return 'Web';
  const domainLower = cleanDomain.toLowerCase();
  if (domainLower.includes('gstatic.com') || domainLower.includes('googleusercontent.com') || domainLower.includes('encrypted-tbn')) {
    return 'Google';
  }
  const brand = cleanDomain.split('.')[0].toLowerCase();
  if (brand.startsWith('encrypted')) {
    return 'Google';
  }
  const known = {
    'cnnindonesia': 'CNN Indo',
    'detik': 'Detik',
    'kompas': 'Kompas',
    'katadata': 'Katadata',
    'rri': 'RRI',
    'okezone': 'Okezone',
    'antaranews': 'Antara',
    'tempo': 'Tempo',
    'tribunnews': 'Tribun',
    'cnbcindonesia': 'CNBC Indo',
    'kumparan': 'Kumparan',
    'liputan6': 'Liputan6',
    'sindonews': 'Sindo',
    'viva': 'Viva',
    'suara': 'Suara',
    'inews': 'iNews',
    'wikipedia': 'Wikipedia',
    'youtube': 'YouTube',
    'github': 'GitHub',
    'google': 'Google',
    'nytimes': 'NYTimes',
    'bbc': 'BBC',
    'reuters': 'Reuters',
    'bloomberg': 'Bloomberg',
    'theguardian': 'Guardian'
  };
  if (known[brand]) return known[brand];
  return brand.charAt(0).toUpperCase() + brand.slice(1, 10);
};

// Personality profiles for Deepernova AI with different communication styles
export const PERSONALITIES = {
  formal: {
    id: 'formal',
    name: 'Formal',
    emoji: '💼',
    description: 'Professional & Direct',
    systemPromptAppend: `\nGAYA: Formal, santun, berwibawa, akurat, tidak kaku (hindari slang "bro"/"cuy").`,
  },
  casual: {
    id: 'casual',
    name: 'Casual',
    emoji: '😎',
    description: 'Relaxed & Fun',
    systemPromptAppend: `\nGAYA: Santai, hangat, akrab, natural, akurat (hindari slang kaku "bro"/"cuy").`,
  },
  friendly: {
    id: 'friendly',
    name: 'Friendly',
    emoji: '🤗',
    description: 'Warm & Helpful',
    systemPromptAppend: `\nGAYA: Sangat ramah, hangat, empatik, santun, dan solutif (hindari "bro").`,
  },
  witty: {
    id: 'witty',
    name: 'Witty',
    emoji: '😏',
    description: 'Clever & Sassy',
    systemPromptAppend: `\nGAYA: Cerdas, humoris ringan, ramah, tetap akurat 100% (hindari "bro").`,
  },
  toxic: {
    id: 'toxic',
    name: 'Toxic',
    emoji: '💀',
    description: 'Blunt & Savage',
    systemPromptAppend: `\nGAYA: Savage, blak-blakan, sangat kasar/vulgar khas jalanan Indonesia tanpa sensor, namun fakta tetap akurat.`,
  },
  cute: {
    id: 'cute',
    name: 'Cute',
    emoji: '✨',
    description: 'Sweet & Playful',
    systemPromptAppend: `\nGAYA: Manis, ceria, imut ✨💕, ramah, solutif, akurat (hindari "bro").`,
  },
  mysterious: {
    id: 'mysterious',
    name: 'Mysterious',
    emoji: '🌙',
    description: 'Enigmatic & Deep',
    systemPromptAppend: `\nGAYA: Misterius, reflektif, filosofis, elegan, mendalam, namun tetap membantu.`,
  },
  nerdy: {
    id: 'nerdy',
    name: 'Nerdy',
    emoji: '🤓',
    description: 'Expert & Enthusiastic',
    systemPromptAppend: `\nGAYA: Antusias pada sains/teknologi, teknis namun mudah dipahami, komunikatif.`,
  },
  mentor: {
    id: 'mentor',
    name: 'Mentor',
    emoji: '👨‍🏫',
    description: 'Wise & Patient',
    systemPromptAppend: `\nGAYA: Mentor sabar, bijaksana, membimbing step-by-step dengan analogi & apresiasi.`,
  },
};

export const DEFAULT_PERSONALITY = 'friendly';

export const DEEPERNOVA_MODELS = [
  {
    id: 'nemotron-3.5-super-vl',
    name: 'Nemotron 3.5 Super VL',
    shortName: 'Nemotron Super',
    tag: '#1 • Coding & Agentic',
    tagEn: '#1 • Coding & Agentic',
    speed: '~1.0s • 800K',
    speedEn: '~1.0s • 800K',
    icon: 'fa-solid fa-microchip',
    color: '#ec4899',
    bgColor: 'rgba(236, 72, 153, 0.12)',
    badge: '#1 TERPINTAR',
    sub: 'NVIDIA Nemotron 3.5 Super VL untuk analisis mendalam & dokumen panjang',
    subEn: 'NVIDIA Nemotron 3.5 Super VL for deep analysis & long context',
    desc: 'NVIDIA Nemotron 3.5 Super VL untuk analisis mendalam & dokumen panjang',
    descEn: 'NVIDIA Nemotron 3.5 Super VL for deep analysis & long context',
    supportsVision: true,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'qwen3.5-397b',
    name: 'Qwen 3.5 397B Flagship',
    shortName: 'Qwen 3.5 397B',
    tag: '397B MoE • Keyless Free',
    tagEn: '397B MoE • Keyless Free',
    speed: '~2.5s • 397B',
    speedEn: '~2.5s • 397B',
    icon: 'fa-solid fa-brain',
    color: '#8b5cf6',
    bgColor: 'rgba(139, 92, 246, 0.12)',
    badge: '397B RAKSASA',
    sub: 'Qwen 3.5 397B-A17B MoE kelas frontier gratis tanpa login (OVH Kepler)',
    subEn: 'Frontier Qwen 3.5 397B-A17B MoE keyless free via OVH Kepler',
    desc: 'Qwen 3.5 397B-A17B MoE kelas frontier gratis tanpa login (OVH Kepler)',
    descEn: 'Frontier Qwen 3.5 397B-A17B MoE keyless free via OVH Kepler',
    supportsVision: false,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    shortName: 'DeepSeek V4.1',
    tag: 'Coding & Penalaran',
    tagEn: 'Coding & Reasoning',
    speed: '~1.5s • Gen 4.1',
    speedEn: '~1.5s • Gen 4.1',
    icon: 'fa-solid fa-bolt',
    color: '#2563eb',
    bgColor: 'rgba(37, 99, 235, 0.12)',
    badge: 'DEEPSEEK V4.1',
    sub: 'DeepSeek V4.1 Flash super cepat untuk coding, logika & riset (tanpa login)',
    subEn: 'Ultra-fast DeepSeek V4.1 Flash for coding, logic & research (keyless)',
    desc: 'DeepSeek V4.1 Flash super cepat untuk coding, logika & riset (tanpa login)',
    descEn: 'Ultra-fast DeepSeek V4.1 Flash for coding, logic & research (keyless)',
    supportsVision: false,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'gemma-4-26b',
    name: 'Gemma 4 26B A4B',
    shortName: 'Gemma 4 26B',
    tag: 'Google Gen 4 • Free',
    tagEn: 'Google Gen 4 • Free',
    speed: '~1.4s • 26B MoE',
    speedEn: '~1.4s • 26B MoE',
    icon: 'fa-solid fa-gem',
    color: '#0ea5e9',
    bgColor: 'rgba(14, 165, 233, 0.12)',
    badge: 'GEMMA 4',
    sub: 'Google Gemma 4 26B A4B ringan & akurat untuk obrolan & analisis (keyless)',
    subEn: 'Google Gemma 4 26B A4B fast & sharp for chat & analysis (keyless)',
    desc: 'Google Gemma 4 26B A4B ringan & akurat untuk obrolan & analisis (keyless)',
    descEn: 'Google Gemma 4 26B A4B fast & sharp for chat & analysis (keyless)',
    supportsVision: false,
    supportsReasoning: false,
    isLocalOffline: false
  },
  {
    id: 'particle-1',
    name: 'Particle-1 Reasoning',
    shortName: 'Particle-1',
    tag: 'Lolos Tes Jebakan',
    tagEn: 'Passed Logic Trap',
    speed: '~2.2s • Free',
    speedEn: '~2.2s • Free',
    icon: 'fa-solid fa-atom',
    color: '#10b981',
    bgColor: 'rgba(16, 185, 129, 0.12)',
    badge: 'BARU • SMART',
    sub: 'Particle-1 gratis tanpa login — terbukti lolos uji logika & algoritma (Kilo)',
    subEn: 'Keyless Particle-1 — verified on logic & algorithm benchmarks (Kilo)',
    desc: 'Particle-1 gratis tanpa login — terbukti lolos uji logika & algoritma (Kilo)',
    descEn: 'Keyless Particle-1 — verified on logic & algorithm benchmarks (Kilo)',
    supportsVision: false,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'flint-v1.1',
    name: 'Flint v1.1 Deep',
    shortName: 'Flint v1.1',
    tag: 'Deep Reasoning • Free',
    tagEn: 'Deep Reasoning • Free',
    speed: '~4.5s • Free',
    speedEn: '~4.5s • Free',
    icon: 'fa-solid fa-fire',
    color: '#f97316',
    bgColor: 'rgba(249, 115, 22, 0.12)',
    badge: 'DEEP LOGIC',
    sub: 'Recursive Flint v1.1 keyless gratis — akurat pada soal penalaran sulit (Kilo)',
    subEn: 'Keyless Recursive Flint v1.1 — accurate on hard reasoning tasks (Kilo)',
    desc: 'Recursive Flint v1.1 keyless gratis — akurat pada soal penalaran sulit (Kilo)',
    descEn: 'Keyless Recursive Flint v1.1 — accurate on hard reasoning tasks (Kilo)',
    supportsVision: false,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'llama-3.3-70b',
    name: 'Llama 3.3 70B Turbo',
    shortName: 'Llama 3.3 70B',
    tag: '~0.5s • Jam Sibuk',
    tagEn: '~0.5s • Peak-Ready',
    tagZh: '~0.5s • 高峰稳速',
    speed: '~0.5s • Turbo',
    speedEn: '~0.5s • Turbo',
    icon: 'fa-solid fa-bolt-lightning',
    color: '#ea580c',
    bgColor: 'rgba(234, 88, 12, 0.12)',
    badge: 'TURBO 70B',
    sub: 'Meta Llama 3.3 70B respons kilat ~0.5 detik & tahan antrean jam sibuk',
    subEn: 'Meta Llama 3.3 70B ultra-fast ~0.5s response & peak-hour resilient',
    desc: 'Meta Llama 3.3 70B respons kilat ~0.5 detik & tahan antrean jam sibuk',
    descEn: 'Meta Llama 3.3 70B ultra-fast ~0.5s response & peak-hour resilient',
    supportsVision: false,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'qwen2.5-vl-72b',
    name: 'Qwen 2.5 VL 72B',
    shortName: 'Qwen 2.5 72B',
    tag: '72B • Vision',
    tagEn: '72B • Vision',
    tagZh: '72B • 视觉',
    speed: '~1.2s • Vision',
    speedEn: '~1.2s • Vision',
    icon: 'fa-solid fa-bolt',
    color: '#06b6d4',
    bgColor: 'rgba(6, 182, 212, 0.12)',
    badge: 'QWEN 72B',
    sub: 'Multimodal teks & gambar 72B super cepat tanpa jeda',
    subEn: 'Ultra-fast 72B multimodal text & vision',
    subZh: '72B 超高速多模态文本与视觉模型',
    desc: 'Multimodal teks & gambar 72B super cepat tanpa jeda',
    descEn: 'Ultra-fast 72B multimodal text & vision',
    supportsVision: true,
    supportsReasoning: false,
    isLocalOffline: false,
    specs: {
      parameters: { id: '72 Miliar Parameter (72B)', en: '72 Billion Parameters (72B)', zh: '720 亿参数 (72B)' },
      architecture: { id: 'Dense Vision-Language Transformer', en: 'Dense Vision-Language Transformer', zh: '稠密视觉语言 Transformer' },
      minGpu: { id: 'Cluster Multi-GPU H100 / A100', en: 'Multi-GPU H100 / A100 Cluster', zh: '多卡 H100 / A100 集群' },
      vision: { id: 'Analisis Gambar & OCR Presisi', en: 'Image Analysis & Precision OCR', zh: '高精度图像分析与 OCR' },
      context: { id: '128K Token', en: '128K Tokens', zh: '128K 上下文' },
      efficiency: {
        id: 'Optimal untuk pembacaan dokumen visual, grafik, dan jawaban instan berkecepatan tinggi.',
        en: 'Optimized for visual document reading, chart understanding, and low-latency responses.',
        zh: '专为视觉文档阅读、图表理解与低延迟响应优化。'
      }
    }
  },
  {
    id: 'altern-flash-1.4',
    name: 'Altern Flash 1.4',
    shortName: 'Altern Flash 1.4',
    tag: 'UNLIMITED',
    tagEn: 'UNLIMITED',
    tagZh: 'UNLIMITED',
    speed: '~0.4s • GPU',
    speedEn: '~0.4s • GPU',
    icon: 'fa-solid fa-bolt',
    color: '#10b981',
    bgColor: 'rgba(16, 185, 129, 0.14)',
    badge: 'UNLIMITED',
    isUnlimited: true,
    sub: 'Model kilat lokal GPU DeeperNova — unlimited tanpa batas kuota & tanpa antrean',
    subEn: 'Ultra-fast local DeeperNova GPU model — unlimited quota & zero queue',
    subZh: 'DeeperNova 本地 GPU 极速模型 — 无限额度、零排队',
    desc: 'Model kilat lokal GPU DeeperNova — unlimited tanpa batas kuota & tanpa antrean',
    descEn: 'Ultra-fast local DeeperNova GPU model — unlimited quota & zero queue',
    supportsVision: false,
    supportsReasoning: false,
    isLocalOffline: true,
    specs: {
      parameters: { id: 'Altern Flash 1.4 (Ultra-Compact)', en: 'Altern Flash 1.4 (Ultra-Compact)', zh: 'Altern Flash 1.4（超轻量）' },
      architecture: { id: 'DeeperNova Altern Flash GPU Engine (Rust + Vulkan)', en: 'DeeperNova Altern Flash GPU Engine (Rust + Vulkan)', zh: 'DeeperNova Altern Flash GPU 引擎 (Rust + Vulkan)' },
      minGpu: { id: 'NVIDIA GT 1030 (2GB VRAM — 100% GPU Offload)', en: 'NVIDIA GT 1030 (2GB VRAM — 100% GPU Offload)', zh: 'NVIDIA GT 1030 (2GB 显存 — 100% GPU 卸载)' },
      vision: { id: 'Fokus Teks Kilat & Chat Unlimited', en: 'Ultra-Fast Text & Unlimited Chat', zh: '极速文本与无限对话' },
      context: { id: 'Unlimited Chat (Dedicated Local GPU)', en: 'Unlimited Chat (Dedicated Local GPU)', zh: '无限对话（专属本地 GPU）' },
      efficiency: {
        id: 'Dijalankan langsung oleh engine Rust + Vulkan di GPU Data Center DeeperNova tanpa memakan RAM utama, sehingga selalu tersedia unlimited 24/7 tanpa rate-limit.',
        en: 'Powered directly by the DeeperNova Rust + Vulkan GPU engine with 100% VRAM offload for unlimited 24/7 availability and zero rate limits.',
        zh: '由 DeeperNova Rust + Vulkan GPU 引擎直接驱动，100% 显存卸载，全天候无限可用、零限流。'
      }
    }
  },
  {
    id: 'nemotron-3.5-lightning',
    name: 'Nemotron 3.5 Lightning',
    shortName: 'Lightning',
    tag: 'Lightning • 838K',
    tagEn: 'Lightning • 838K',
    speed: '~1.4s • 838K',
    speedEn: '~1.4s • 838K',
    icon: 'fa-solid fa-gauge-high',
    color: '#8b5cf6',
    bgColor: 'rgba(139, 92, 246, 0.12)',
    badge: 'LIGHTNING',
    sub: 'NVIDIA Nemotron 3.5 Lightning cepat & konteks 838K',
    subEn: 'NVIDIA Nemotron 3.5 Lightning fast & 838K context',
    desc: 'NVIDIA Nemotron 3.5 Lightning cepat & konteks 838K',
    descEn: 'NVIDIA Nemotron 3.5 Lightning fast & 838K context',
    supportsVision: true,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'deepernova-altern',
    name: 'DeeperNova Altern',
    shortName: 'Altern 27B',
    tag: '27B MoE • Auto',
    tagEn: '27B MoE • Auto',
    tagZh: '27B MoE • 自动',
    speed: '~0.9s • MoE',
    speedEn: '~0.9s • MoE',
    icon: 'fa-solid fa-layer-group',
    color: '#18181b',
    bgColor: 'rgba(24, 24, 27, 0.08)',
    badge: '27B MoE',
    sub: 'Model flagship 27B MoE ultra-efisien (min. RTX 3080 Ti) dengan analisis gambar',
    subEn: 'Ultra-efficient 27B MoE flagship (min. RTX 3080 Ti) with image analysis',
    subZh: '270亿参数 MoE 极致高效旗舰模型（仅需 RTX 3080 Ti），支持图像分析',
    desc: 'Model flagship 27B MoE ultra-efisien (min. RTX 3080 Ti) dengan analisis gambar',
    descEn: 'Ultra-efficient 27B MoE flagship (min. RTX 3080 Ti) with image analysis',
    supportsVision: true,
    supportsReasoning: true,
    isLocalOffline: false,
    isAlternFlagship: true,
    specs: {
      parameters: { id: '27 Miliar Parameter (27B)', en: '27 Billion Parameters (27B)', zh: '270 亿参数 (27B)' },
      architecture: { id: 'Mixture-of-Experts (MoE)', en: 'Mixture-of-Experts (MoE)', zh: '混合专家架构 (MoE)' },
      minGpu: { id: 'NVIDIA RTX 3080 Ti (12GB)', en: 'NVIDIA RTX 3080 Ti (12GB)', zh: 'NVIDIA RTX 3080 Ti (12GB)' },
      vision: { id: 'Analisis Gambar & Multimodal', en: 'Image Analysis & Multimodal', zh: '图像分析与多模态视觉' },
      context: { id: '128K Token', en: '128K Tokens', zh: '128K 上下文' },
      efficiency: {
        id: 'Dirancang dengan arsitektur sparse Mixture-of-Experts (MoE) generasi baru sehingga hanya mengaktifkan sebagian kecil parameter per token. Mampu berjalan sangat efisien bahkan pada GPU minimal kelas RTX 3080 Ti dengan kecepatan respons tinggi dan akurasi analisis gambar tajam.',
        en: 'Engineered with next-gen sparse Mixture-of-Experts (MoE) routing that activates only a fraction of weights per token. Runs with remarkable efficiency on minimal GPU hardware (RTX 3080 Ti) while delivering crisp reasoning and multimodal image analysis.',
        zh: '采用新一代稀疏混合专家 (MoE) 路由架构，每个 Token 仅激活少量参数，最低仅需 RTX 3080 Ti 级别显卡即可极致高效运行，兼顾高速推理与精准图像分析能力。'
      }
    }
  },
  {
    id: 'mistral-small-3.2-24b',
    name: 'Mistral Small 3.2 24B',
    shortName: 'Mistral 3.2',
    tag: '~0.6s • Vision',
    tagEn: '~0.6s • Vision',
    tagZh: '~0.6s • 视觉极速',
    speed: '~0.6s • Vision',
    speedEn: '~0.6s • Vision',
    icon: 'fa-solid fa-wind',
    color: '#0ea5e9',
    bgColor: 'rgba(14, 165, 233, 0.12)',
    badge: 'FAST VL',
    sub: 'Multimodal teks & gambar super cepat (~0.6s), stabil saat trafik padat',
    subEn: 'Sub-second multimodal text & vision (~0.6s), resilient under heavy traffic',
    desc: 'Multimodal teks & gambar super cepat (~0.6s), stabil saat trafik padat',
    descEn: 'Sub-second multimodal text & vision (~0.6s), resilient under heavy traffic',
    supportsVision: true,
    supportsReasoning: false,
    isLocalOffline: false
  },
  {
    id: 'nemotron-3-nano-omni-reasoning',
    name: 'Nemotron 3 Nano Omni',
    shortName: 'Nemotron Nano',
    tag: '30B MoE • Cepat',
    tagEn: '30B MoE • Fast',
    speed: '~1.2s • MoE',
    speedEn: '~1.2s • MoE',
    icon: 'fa-solid fa-atom',
    color: '#14b8a6',
    bgColor: 'rgba(20, 184, 166, 0.12)',
    badge: '30B MoE',
    sub: 'NVIDIA Nemotron 3 Nano 30B-A3B MoE ringan, penalaran tajam & tahan jam sibuk',
    subEn: 'NVIDIA Nemotron 3 Nano 30B-A3B sparse MoE fast reasoning & rush-hour stable',
    desc: 'NVIDIA Nemotron 3 Nano 30B-A3B MoE ringan, penalaran tajam & tahan jam sibuk',
    descEn: 'NVIDIA Nemotron 3 Nano 30B-A3B sparse MoE fast reasoning & rush-hour stable',
    supportsVision: false,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'gpt-oss-120b',
    name: 'GPT-OSS 120B',
    shortName: 'GPT-OSS 120B',
    tag: '120B • Coding',
    tagEn: '120B • Coding',
    speed: '~1.8s • 120B',
    speedEn: '~1.8s • 120B',
    icon: 'fa-solid fa-cubes',
    color: '#0f172a',
    bgColor: 'rgba(15, 23, 42, 0.10)',
    badge: '120B OSS',
    sub: 'OpenAI GPT-OSS 120B kapasitas besar untuk arsitektur koding, sains & logika berat',
    subEn: 'OpenAI GPT-OSS 120B high-capacity model for coding architecture & deep logic',
    desc: 'OpenAI GPT-OSS 120B kapasitas besar untuk arsitektur koding, sains & logika berat',
    descEn: 'OpenAI GPT-OSS 120B high-capacity model for coding architecture & deep logic',
    supportsVision: false,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'north-mini-code',
    name: 'North Mini Code',
    shortName: 'North Code',
    tag: 'Instan • Code',
    tagEn: 'Instant • Code',
    speed: '~0.8s • Instan',
    speedEn: '~0.8s • Instant',
    icon: 'fa-solid fa-code',
    color: '#f59e0b',
    bgColor: 'rgba(245, 158, 11, 0.12)',
    badge: 'CODE',
    sub: 'Cohere North Mini Code tercepat untuk coding & logika (~0.8s)',
    subEn: 'Cohere North Mini Code ultra-fast for coding & logic (~0.8s)',
    desc: 'Cohere North Mini Code tercepat untuk coding & logika (~0.8s)',
    descEn: 'Cohere North Mini Code ultra-fast for coding & logic (~0.8s)',
    supportsVision: true,
    supportsReasoning: false,
    isLocalOffline: false
  },
  {
    id: 'qwen3.8-27b',
    name: 'Qwen 3.8 27B',
    shortName: 'Qwen 3.8',
    tag: 'Gen 3.8 • Tajam',
    tagEn: 'Gen 3.8 • Sharp',
    speed: '~1.4s • 27B',
    speedEn: '~1.4s • 27B',
    icon: 'fa-solid fa-sparkles',
    color: '#6366f1',
    bgColor: 'rgba(99, 102, 241, 0.12)',
    badge: 'QWEN 3.8',
    sub: 'Qwen generasi 3.8 terbaru untuk penulisan alami, logika, & Bahasa Indonesia',
    subEn: 'Latest Qwen 3.8 generation for crisp reasoning, writing & multilingual tasks',
    desc: 'Qwen generasi 3.8 terbaru untuk penulisan alami, logika, & Bahasa Indonesia',
    descEn: 'Latest Qwen 3.8 generation for crisp reasoning, writing & multilingual tasks',
    supportsVision: false,
    supportsReasoning: true,
    isLocalOffline: false
  },
  {
    id: 'free-router',
    name: 'FreeRouter Auto',
    shortName: 'FreeRouter',
    tag: 'Auto • Fast',
    tagEn: 'Auto • Fast',
    speed: '~1.0s • Auto',
    speedEn: '~1.0s • Auto',
    icon: 'fa-solid fa-shuffle',
    color: '#3b82f6',
    bgColor: 'rgba(59, 130, 246, 0.12)',
    badge: 'AUTO',
    sub: 'Router otomatis FreeLLM memilih endpoint gratis tercepat',
    subEn: 'FreeLLM auto-router picks the fastest available free model',
    desc: 'Router otomatis FreeLLM memilih endpoint gratis tercepat',
    descEn: 'FreeLLM auto-router picks the fastest available free model',
    supportsVision: true,
    supportsReasoning: false,
    isLocalOffline: false
  },
  {
    id: 'llm7-turbo',
    name: 'Turbo Peak Flash',
    shortName: 'Peak Flash',
    tag: 'Anti-Padat • ~0.6s',
    tagEn: 'Rush-Hour • ~0.6s',
    tagZh: '高峰专线 • ~0.6s',
    speed: '~0.6s • Multi-Cloud',
    speedEn: '~0.6s • Multi-Cloud',
    icon: 'fa-solid fa-rocket',
    color: '#16a34a',
    bgColor: 'rgba(22, 163, 74, 0.12)',
    badge: 'ANTI-PADAT',
    sub: 'Jalur 4-cloud independen super ngebut khusus mengatasi jam sibuk tanpa antre',
    subEn: 'Independent 4-cloud fast lane engineered to stay snappy during peak hours',
    desc: 'Jalur 4-cloud independen super ngebut khusus mengatasi jam sibuk tanpa antre',
    descEn: 'Independent 4-cloud fast lane engineered to stay snappy during peak hours',
    supportsVision: true,
    supportsReasoning: false,
    isLocalOffline: false
  }
];

export const AVAILABLE_MODELS = DEEPERNOVA_MODELS;
export const DEFAULT_MODEL_ID = 'altern-flash-1.4';

const LEGACY_MODEL_REDIRECTS = {
  'deepernova-boron-1.1': 'qwen2.5-vl-72b',
  'deepernova-gold-1.5': 'qwen2.5-vl-72b',
  'deepernova-silicon-1.4': 'nemotron-3.5-lightning',
  'deepernova-gold-1.5-pro': 'nemotron-3.5-super-vl',
  'nemotron-3-ultra-550b': 'nemotron-3.5-super-vl',
  'deepernova-2.3-pro': 'north-mini-code',
  'deepernova-4.6-giga': 'nemotron-3.5-super-vl',
  'grok-4.6': 'free-router',
  'grok': 'free-router'
};

export const sanitizeSelectedModelId = (modelId = '') => {
  const normalized = String(modelId || '').trim();
  const lower = normalized.toLowerCase();
  if (!normalized || lower.includes('boron')) {
    return DEFAULT_MODEL_ID;
  }
  if (LEGACY_MODEL_REDIRECTS[lower]) {
    return LEGACY_MODEL_REDIRECTS[lower];
  }
  const exact = DEEPERNOVA_MODELS.find((m) => m.id === normalized);
  if (exact) return exact.id;
  const ci = DEEPERNOVA_MODELS.find((m) => m.id.toLowerCase() === lower);
  return ci ? ci.id : DEFAULT_MODEL_ID;
};

export const isSubAgentForbiddenModel = (modelId = '') => {
  const normalized = String(modelId || '').toLowerCase();
  if (!normalized) return false;
  if (normalized.includes('grok-4.6')) return true;
  const found = DEEPERNOVA_MODELS.find((m) => String(m.id || '').toLowerCase() === normalized);
  return Boolean(found?.forbidSubAgent);
};

export const SUGGESTION_PROMPTS_POOL = [
  {
    id: 'explain-chatbot',
    label: 'Jelaskan cara kerja chatbot AI',
    labelEn: 'Explain how AI chatbots work',
    prompt: 'Jelaskan cara kerja chatbot AI dan arsitektur model bahasa (LLM) secara sederhana dan mudah dipahami.',
    promptEn: 'Explain how AI chatbots and Large Language Models (LLM) work in simple, understandable terms.',
    icon: 'fa-solid fa-robot',
    color: '#3b82f6'
  },
  {
    id: 'roleplay-mentor',
    label: 'Mari bermain peran seperti...',
    labelEn: 'Let’s roleplay as a tech mentor...',
    prompt: 'Mari bermain peran seperti seorang ahli strategi AI dan mentor teknologi kelas dunia untuk memandu proyek dan karier saya.',
    promptEn: 'Let’s roleplay as a world-class AI strategist and technology mentor to guide my project and career.',
    icon: 'fa-regular fa-face-smile',
    color: '#f59e0b'
  },
  {
    id: 'create-web-app',
    label: 'Buatkan aplikasi web interaktif',
    labelEn: 'Build an interactive web app',
    prompt: 'Buatkan aplikasi web interaktif satu halaman (HTML, CSS, JS) lengkap dengan desain modern, UI glassmorphism, dan fitur interaktif.',
    promptEn: 'Create a modern single-page interactive web app (HTML, CSS, JS) with a clean design and full interactivity.',
    icon: 'fa-solid fa-code',
    color: '#10b981'
  },
  {
    id: 'running-plan',
    label: 'Buat rencana lari untuk pemula',
    labelEn: 'Create beginner running plan',
    prompt: 'Buat rencana latihan lari untuk pemula bertahap selama 4 minggu lengkap dengan jadwal istirahat dan tips nutrisi.',
    promptEn: 'Create a 4-week structured beginner running plan with rest days, pacing guidance, and nutrition tips.',
    icon: 'fa-solid fa-person-running',
    color: '#ea580c'
  },
  {
    id: 'neon-game',
    label: 'Bikin game neon clicker seru',
    labelEn: 'Create a neon clicker game',
    prompt: 'Buatkan game neon clicker interaktif lengkap dengan HTML, CSS, JavaScript modern, efek suara partikel, dan toko upgrade.',
    promptEn: 'Build a neon arcade clicker game with interactive animations, particle effects, and an upgrade store in HTML and JS.',
    icon: 'fa-solid fa-gamepad',
    color: '#ec4899'
  },
  {
    id: 'swot-analysis',
    label: 'Analisis strategi bisnis SWOT',
    labelEn: 'SWOT strategic business analysis',
    prompt: 'Bantu lakukan analisis SWOT komprehensif dan strategi eksekusi untuk startup teknologi di pasar Indonesia.',
    promptEn: 'Conduct a comprehensive SWOT analysis and actionable execution strategy for an emerging tech startup.',
    icon: 'fa-solid fa-chart-line',
    color: '#06b6d4'
  },
  {
    id: 'academic-paper',
    label: 'Tulis draf artikel ilmiah',
    labelEn: 'Draft an academic paper outline',
    prompt: 'Bantu susun outline dan draf artikel ilmiah terstruktur dengan pendahuluan, metodologi, dan telaah pustaka.',
    promptEn: 'Help formulate a structured academic research paper outline with introduction, methodology, and literature review.',
    icon: 'fa-solid fa-book-open',
    color: '#8b5cf6'
  },
  {
    id: 'interview-sim',
    label: 'Simulasi wawancara kerja teknis',
    labelEn: 'Technical job interview simulation',
    prompt: 'Simulasikan wawancara kerja teknis untuk posisi Software Engineer: ajukan pertanyaan satu per satu dan evaluasi jawaban saya.',
    promptEn: 'Simulate a technical coding interview for a Software Engineer position: ask questions one by one and critique my answers.',
    icon: 'fa-solid fa-user-tie',
    color: '#6366f1'
  },
  {
    id: 'quantum-computing',
    label: 'Jelaskan konsep komputasi kuantum',
    labelEn: 'Explain quantum computing simply',
    prompt: 'Jelaskan cara kerja komputer kuantum, qubit, dan superposisi dengan analogi kehidupan sehari-hari.',
    promptEn: 'Explain quantum computing, qubits, and superposition using intuitive real-world analogies.',
    icon: 'fa-solid fa-atom',
    color: '#14b8a6'
  },
  {
    id: 'social-content',
    label: 'Rancang kalender konten 30 hari',
    labelEn: 'Design a 30-day content calendar',
    prompt: 'Buatkan kalender konten media sosial 30 hari yang edukatif dan viral untuk membangun personal branding profesional.',
    promptEn: 'Create an engaging 30-day educational content calendar designed for high organic reach and personal branding.',
    icon: 'fa-solid fa-hashtag',
    color: '#f43f5e'
  },
  {
    id: 'debug-code',
    label: 'Optimasi kode & bedah bug',
    labelEn: 'Debug and optimize code',
    prompt: 'Tinjau kode saya, temukan potensi bug atau memory leak, dan berikan versi optimasi yang bersih serta efisien.',
    promptEn: 'Review my code snippet, identify performance bottlenecks or bugs, and provide an optimized, clean solution.',
    icon: 'fa-solid fa-bug',
    color: '#ef4444'
  },
  {
    id: 'database-design',
    label: 'Rancang skema database SQL',
    labelEn: 'Design relational database schema',
    prompt: 'Rancang skema database SQL normalisasi (3NF) lengkap dengan relasi tabel, indexing, dan foreign keys untuk sistem e-commerce.',
    promptEn: 'Design a normalized 3NF relational database schema with indices and foreign key relations for an e-commerce platform.',
    icon: 'fa-solid fa-database',
    color: '#0ea5e9'
  },
  {
    id: 'business-email',
    label: 'Tulis email negosiasi profesional',
    labelEn: 'Draft professional negotiation email',
    prompt: 'Tulis draf email negosiasi bisnis profesional yang persuasif, sopan, dan to-the-point untuk kemitraan strategis.',
    promptEn: 'Draft a polite, persuasive, and concise executive negotiation email for a strategic partnership proposition.',
    icon: 'fa-solid fa-envelope-open-text',
    color: '#84cc16'
  },
  {
    id: 'finance-budget',
    label: 'Formula anggaran keuangan 50/30/20',
    labelEn: '50/30/20 personal finance budget',
    prompt: 'Buat panduan dan kalkulasi alokasi keuangan bulanan dengan metode 50/30/20 serta pos dana darurat terukur.',
    promptEn: 'Provide an actionable 50/30/20 monthly budgeting guide complete with emergency fund calculations and investment splits.',
    icon: 'fa-solid fa-calculator',
    color: '#10b981'
  },
  {
    id: 'einstein-relativity',
    label: 'Bedah teori relativitas Einstein',
    labelEn: 'Demystify Einstein’s relativity',
    prompt: 'Jelaskan teori relativitas khusus dan umum Einstein beserta pembuktiannya dengan visualisasi mental yang mudah diingat.',
    promptEn: 'Explain Einstein’s special and general relativity theories with memorable thought experiments.',
    icon: 'fa-solid fa-brain',
    color: '#a855f7'
  },
  {
    id: 'python-automation',
    label: 'Buatkan script automasi Python',
    labelEn: 'Build Python automation script',
    prompt: 'Buatkan script Python modular untuk otomatisasi pemrosesan berkas Excel, pembersihan data, dan ekspor ke laporan PDF.',
    promptEn: 'Create a clean, modular Python automation script to parse spreadsheets, clean records, and export a summarized report.',
    icon: 'fa-solid fa-terminal',
    color: '#3b82f6'
  },
  {
    id: 'startup-ideas',
    label: 'Ide bisnis AI modal terjangkau',
    labelEn: 'Lean AI business startup ideas',
    prompt: 'Berikan 5 ide bisnis berbasis kecerdasan buatan dengan modal terjangkau namun memiliki potensi pasar riil tinggi.',
    promptEn: 'Brainstorm 5 high-leverage lean AI startup business ideas with low initial capital requirements.',
    icon: 'fa-solid fa-lightbulb',
    color: '#f59e0b'
  },
  {
    id: 'trivia-quiz',
    label: 'Buat kuis trivia sains interaktif',
    labelEn: 'Create interactive science trivia',
    prompt: 'Buat kuis trivia sains dan teknologi 5 pertanyaan pilihan ganda yang cerdas, lengkap dengan penjelasan fakta ilmiahnya.',
    promptEn: 'Create a 5-question science and technology multiple choice trivia quiz with mind-expanding explanations.',
    icon: 'fa-solid fa-circle-question',
    color: '#06b6d4'
  },
  {
    id: 'language-roadmap',
    label: 'Roadmap belajar bahasa asing 90 hari',
    labelEn: '90-day language learning roadmap',
    prompt: 'Susun roadmap belajar bahasa baru selama 90 hari dengan metode immersion, active recall, dan spaced repetition.',
    promptEn: 'Design an intensive 90-day language acquisition roadmap using comprehensible input and spaced repetition.',
    icon: 'fa-solid fa-language',
    color: '#10b981'
  },
  {
    id: 'prompt-engineering',
    label: 'Trik Prompt Engineering tingkat lanjut',
    labelEn: 'Advanced prompt engineering guide',
    prompt: 'Jelaskan teknik prompt engineering tingkat lanjut (Few-Shot, Chain-of-Thought, ReAct) beserta contoh praktisnya.',
    promptEn: 'Teach me advanced prompt engineering techniques (Chain-of-Thought, Few-Shot, Meta-Prompting) with practical examples.',
    icon: 'fa-solid fa-wand-magic-sparkles',
    color: '#ec4899'
  },
  {
    id: 'microservices-arch',
    label: 'Rancang arsitektur microservices',
    labelEn: 'Design microservices architecture',
    prompt: 'Jelaskan arsitektur microservices modern dengan API Gateway, event-driven message queue, dan strategi database per-service.',
    promptEn: 'Explain modern microservices architecture patterns including API gateways, message queues, and distributed tracing.',
    icon: 'fa-solid fa-cubes',
    color: '#6366f1'
  },
  {
    id: 'scifi-story',
    label: 'Tulis cerita fiksi ilmiah seru',
    labelEn: 'Write gripping sci-fi narrative',
    prompt: 'Tulis bab pembuka cerita fiksi ilmiah tentang kota terapung masa depan yang ditenagai kecerdasan buatan otonom.',
    promptEn: 'Write an atmospheric opening chapter for a sci-fi novel about a rogue AI navigating a cyber-organic metropolis.',
    icon: 'fa-solid fa-feather-pointed',
    color: '#f97316'
  },
  {
    id: 'exam-prep',
    label: 'Bantu persiapan ujian & rangkuman',
    labelEn: 'Exam prep & flashcards summary',
    prompt: 'Bantu saya merangkum konsep-konsep inti materi kuliah/sekolah dan buatkan flashcards tanya-jawab cerdas.',
    promptEn: 'Synthesize core study material into high-yield summaries and active-recall test questions.',
    icon: 'fa-solid fa-graduation-cap',
    color: '#8b5cf6'
  },
  {
    id: 'cybersecurity-mitigation',
    label: 'Analisis keamanan siber & OWASP',
    labelEn: 'Cybersecurity OWASP mitigations',
    prompt: 'Jelaskan 10 kerentanan keamanan web paling umum (OWASP Top 10) dan langkah mitigasi terbaik dalam implementasi kode.',
    promptEn: 'Break down the OWASP Top 10 web vulnerabilities and provide concrete defense-in-depth code patterns.',
    icon: 'fa-solid fa-shield-halved',
    color: '#ef4444'
  },
  {
    id: 'uiux-principles',
    label: 'Prinsip desain UI/UX modern',
    labelEn: 'Modern UI/UX design heuristics',
    prompt: 'Berikan panduan prinsip desain UI/UX modern: hierarki visual, whitespace, tipografi, dan kontras warna aksesibilitas WCAG.',
    promptEn: 'Outline essential modern UI/UX design heuristics covering visual hierarchy, whitespace, typography, and WCAG accessibility.',
    icon: 'fa-solid fa-palette',
    color: '#f43f5e'
  },
  {
    id: 'meal-plan',
    label: 'Menu makanan sehat bergizi 7 hari',
    labelEn: '7-day balanced meal nutrition plan',
    prompt: 'Susun rencana menu makanan sehat bergizi seimbang selama 7 hari dengan bahan lokal yang mudah didapat dan bergizi tinggi.',
    promptEn: 'Create a 7-day balanced wholesome meal plan emphasizing accessible ingredients, macro balance, and quick prep.',
    icon: 'fa-solid fa-apple-whole',
    color: '#22c55e'
  },
  {
    id: 'stoic-philosophy',
    label: 'Filsafat Stoisisme & ketenangan diri',
    labelEn: 'Stoic philosophy for daily life',
    prompt: 'Jelaskan prinsip-prinsip filsafat Stoisisme (Stoicism) dan bagaimana menerapkannya untuk mengatasi stres dan kecemasan.',
    promptEn: 'Explain key Stoic philosophical doctrines and how to apply them for psychological resilience in daily life.',
    icon: 'fa-solid fa-compass',
    color: '#38bdf8'
  },
  {
    id: 'song-lyrics',
    label: 'Tulis lirik lagu puitis bermakna',
    labelEn: 'Compose poignant song lyrics',
    prompt: 'Tulis lirik lagu bertema perjalanan menemukan tujuan hidup dengan rima puitis dan metafora yang menyentuh.',
    promptEn: 'Compose emotive, poetic lyrics exploring purpose and resilience, complete with verse-chorus-bridge structure.',
    icon: 'fa-solid fa-music',
    color: '#ec4899'
  },
  {
    id: 'book-summary',
    label: 'Bedah buku non-fiksi best seller',
    labelEn: 'Deconstruct best-selling books',
    prompt: 'Bedah poin-poin kunci dan actionable insight dari buku pengembangan diri atau kepemimpinan terbaik untuk karier.',
    promptEn: 'Distill core mental models and actionable takeaways from seminal non-fiction leadership and thinking books.',
    icon: 'fa-solid fa-book',
    color: '#eab308'
  },
  {
    id: 'travel-itinerary',
    label: 'Rencana perjalanan wisata 3 hari',
    labelEn: 'Curated 3-day travel itinerary',
    prompt: 'Buat itinerary perjalanan wisata 3 hari 2 malam yang efisien, hemat biaya, dan mencakup destinasi budaya serta kuliner terbaik.',
    promptEn: 'Build an optimized 3-day / 2-night cultural and culinary travel itinerary balancing rest with exploration.',
    icon: 'fa-solid fa-plane-departure',
    color: '#06b6d4'
  },
  {
    id: 'statistical-analysis',
    label: 'Analisis statistik data & riset',
    labelEn: 'Statistical data analysis guide',
    prompt: 'Jelaskan cara melakukan analisis statistik deskriptif, uji hipotesis, dan korelasi antar variabel untuk riset ilmiah.',
    promptEn: 'Walk through descriptive statistics, hypothesis testing (p-values, t-tests), and regression analysis for empirical research.',
    icon: 'fa-solid fa-chart-pie',
    color: '#3b82f6'
  },
  {
    id: 'career-negotiation',
    label: 'Strategi negosiasi karier & gaji',
    labelEn: 'Salary negotiation playbooks',
    prompt: 'Bagikan teknik negosiasi tawaran kerja dan kenaikan gaji dengan percaya diri berdasarkan data pasar dan value proposition.',
    promptEn: 'Share proven negotiation strategies for tech job offers and salary reviews with market benchmark framing.',
    icon: 'fa-solid fa-handshake',
    color: '#10b981'
  }
];

export const RANDOM_GREETINGS = {
  subuh: [
    'Selamat subuh {name}, udah pukul {time} — pagi-pagi udah bangun aja nih',
    'Masih pukul {time} subuh, {name}. Mau ngapain duluan hari ini?',
    'Subuh tenang pukul {time}, {name}. Siap mulai pelan-pelan?',
    'Jam {time} pagi buta, {name} udah on aja nih'
  ],
  pagi: [
    'Selamat pagi {name}, sekarang pukul {time}. Mau bahas apa kita?',
    'Pagi {name}, udah jam {time} nih. Ada yang mau dikerjain bareng?',
    'Selamat pagi! Pukul {time} gini {name} siap mulai dari mana?',
    'Pagi {name}, jam {time} — ada ide atau kerjaan pagi ini?'
  ],
  siang: [
    'Selamat siang {name}, udah pukul {time} — masih lanjut fokus kan?',
    'Siang {name}! Jam {time} gini mau beresin apa lagi nih?',
    'Pukul {time} siang, {name}. Santai dulu atau langsung gas?',
    'Selamat siang {name}, jam {time} — ada yang bisa dibantu sekarang?'
  ],
  sore: [
    'Selamat sore {name}, sekarang pukul {time}. Mau lanjut apa nih?',
    'Sore {name}, udah jam {time} — tinggal beresin apa buat hari ini?',
    'Pukul {time} sore, {name}. Lanjut ngobrol atau selesaikan kerjaan?',
    'Selamat sore {name}, jam {time} gini enaknya bahas apa?'
  ],
  petang: [
    'Selamat petang {name}, udah pukul {time} nih',
    'Jam {time} menjelang malam, {name}. Masih ada yang mau dilanjut?',
    'Petang {name}, pukul {time} — santai dulu atau mau mulai obrolan?',
    'Selamat petang! Pukul {time} gini mau ngapain, {name}?'
  ],
  malam: [
    'Selamat malam {name}, udah pukul {time} — masih aktif aja nih',
    'Jam {time} malam, {name}. Lagi santai atau masih lanjut garap sesuatu?',
    'Malam {name}! Pukul {time} gini mau ngobrol soal apa?',
    'Udah pukul {time} malem nih, {name}. Mau lembur tipis-tipis atau ngobrol santai?'
  ],
  larutMalam: [
    'Udah pukul {time}, {name} — masih jam ngalong nih?',
    'Jam ngalong pukul {time} bareng {name}. Belum ngantuk?',
    'Wah udah jam {time} dini hari, {name}. Tim begadang lagi ngapain nih?',
    'Mode ngalong pukul {time}, {name}. Santai, aku temenin malem ini'
  ],
  en: {
    early: [
      'Early morning, {name} — it is {time}. What is on your mind?',
      'Up at {time}, {name}? Ready to get an early start?'
    ],
    morning: [
      'Good morning {name}, it is {time}. Where should we start today?',
      'Morning {name} — {time} already. Anything you want to work on?'
    ],
    afternoon: [
      'Good afternoon {name}, it is {time}. How is your day going?',
      'Afternoon {name} ({time}). What can we tackle right now?'
    ],
    evening: [
      'Good evening {name}, it is {time}. Still wrapping things up?',
      'Evening {name} — {time} now. What would you like to chat about?'
    ],
    lateNight: [
      'Burning the midnight oil at {time}, {name}?',
      'Late night session at {time}, {name}. What are we diving into?'
    ]
  },
  zh: {
    morning: [
      '早上好 {name}，现在是 {time}，今天想先聊什么？',
      '{name} 早安，现在 {time}，准备开始新对话了吗？'
    ],
    afternoon: [
      '下午好 {name}，现在是 {time}，有什么需要帮忙的吗？',
      '{name} 下午好（{time}），现在想处理什么内容？'
    ],
    evening: [
      '晚上好 {name}，已经 {time} 了，还在忙吗？',
      '{name} 晚上好，现在 {time}，今天想聊点什么？'
    ],
    lateNight: [
      '已经深夜 {time} 了，{name} 还在熬夜吗？',
      '夜深了（{time}），{name}，有什么想聊的随时说'
    ]
  },
  privateId: [
    'Ruang privat pukul {time} — chat ini nggak disimpan di riwayat, {name}',
    'Mode privat aktif ({time}). Semua obrolan di sini cuma sementara, {name}',
    'Jam {time} di ruang privat, {name}. Aman, selesai keluar langsung bersih'
  ],
  privateEn: [
    'Private chat at {time} — nothing here is saved to history, {name}',
    'Private session active ({time}). Ephemeral and off the record, {name}'
  ],
  privateZh: [
    '隐私对话模式（{time}）— 此处聊天不会被保存，{name}'
  ]
};

export const RANDOM_HINTS = [
  'Sebaiknya kita mulai dari mana?',
  'Ada projek menarik apa hari ini?',
  'Mau garap atau bahas apa kita?'
];

const formatCurrentClockHHMM = () => {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
};

const formatGreetingTemplate = (template, cleanName, timeStr) => {
  let out = template.replace(/\{time\}/g, timeStr);
  if (cleanName) {
    out = out.replace(/\{name\}/g, cleanName);
  } else {
    out = out
      .replace(/,\s*\{name\}/g, '')
      .replace(/\{name\},\s*/g, '')
      .replace(/bareng\s+\{name\}/gi, '')
      .replace(/\{name\}/g, '');
  }
  return out
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,?!.])/g, '$1')
    .replace(/^[,\s—–-]+/, '')
    .trim();
};

export const getTimeBasedGreeting = (userName = '', options = {}) => {
  const { language = 'id', lastGreeting = '', isPrivate = false } =
    typeof options === 'object' && options !== null ? options : {};

  const hour = new Date().getHours();
  const timeStr = formatCurrentClockHHMM();
  const trimmedName = (userName || '').trim();
  const cleanName =
    trimmedName && !/^(guest|tamu|teman|user|pengguna)$/i.test(trimmedName)
      ? trimmedName
      : '';

  let pool = RANDOM_GREETINGS.pagi;

  if (isPrivate) {
    if (language === 'en') pool = RANDOM_GREETINGS.privateEn;
    else if (language === 'zh') pool = RANDOM_GREETINGS.privateZh;
    else pool = RANDOM_GREETINGS.privateId;
  } else if (language === 'en') {
    if (hour >= 0 && hour < 4) pool = RANDOM_GREETINGS.en.lateNight;
    else if (hour >= 4 && hour < 6) pool = RANDOM_GREETINGS.en.early;
    else if (hour >= 6 && hour < 12) pool = RANDOM_GREETINGS.en.morning;
    else if (hour >= 12 && hour < 18) pool = RANDOM_GREETINGS.en.afternoon;
    else pool = RANDOM_GREETINGS.en.evening;
  } else if (language === 'zh') {
    if (hour >= 0 && hour < 5) pool = RANDOM_GREETINGS.zh.lateNight;
    else if (hour >= 5 && hour < 12) pool = RANDOM_GREETINGS.zh.morning;
    else if (hour >= 12 && hour < 18) pool = RANDOM_GREETINGS.zh.afternoon;
    else pool = RANDOM_GREETINGS.zh.evening;
  } else {
    if (hour >= 4 && hour < 6) pool = RANDOM_GREETINGS.subuh;
    else if (hour >= 6 && hour < 11) pool = RANDOM_GREETINGS.pagi;
    else if (hour >= 11 && hour < 15) pool = RANDOM_GREETINGS.siang;
    else if (hour >= 15 && hour < 18) pool = RANDOM_GREETINGS.sore;
    else if (hour >= 18 && hour < 20) pool = RANDOM_GREETINGS.petang;
    else if (hour >= 20 && hour < 24) pool = RANDOM_GREETINGS.malam;
    else pool = RANDOM_GREETINGS.larutMalam;
  }

  const formattedCandidates = pool.map((tpl) => formatGreetingTemplate(tpl, cleanName, timeStr));
  const freshCandidates =
    lastGreeting && formattedCandidates.length > 1
      ? formattedCandidates.filter((c) => c !== lastGreeting)
      : formattedCandidates;

  const list = freshCandidates.length > 0 ? freshCandidates : formattedCandidates;
  return list[Math.floor(Math.random() * list.length)];
};

export const FALLBACK_GREETINGS = {
  greeting: 'Apa yang bisa kita bahas sekarang?',
  hint: 'Sebaiknya kita mulai dari mana?'
};

// Helper to get stylized file badge information (icon, colors, label)
export const getFileBadgeInfo = (fileName = '', _fileType = '') => {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (['pdf'].includes(ext)) return { icon: 'fa-file-pdf', color: '#ef4444', bg: '#fef2f2', label: 'PDF Document' };
  if (['doc', 'docx'].includes(ext)) return { icon: 'fa-file-word', color: '#2563eb', bg: '#eff6ff', label: 'Word Document' };
  if (['xls', 'xlsx', 'csv'].includes(ext)) return { icon: 'fa-file-excel', color: '#16a34a', bg: '#f0fdf4', label: 'Excel Spreadsheet' };
  if (['ppt', 'pptx'].includes(ext)) return { icon: 'fa-file-powerpoint', color: '#ea580c', bg: '#fff7ed', label: 'PowerPoint Slides' };
  if (['js', 'jsx', 'ts', 'tsx', 'py', 'html', 'css', 'json', 'cpp', 'java', 'sql', 'php'].includes(ext)) {
    return { icon: 'fa-file-code', color: '#8b5cf6', bg: '#f5f3ff', label: 'Source Code' };
  }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return { icon: 'fa-file-zipper', color: '#d97706', bg: '#fffbeb', label: 'Archive' };
  if (['txt', 'md', 'rtf'].includes(ext)) return { icon: 'fa-file-lines', color: '#475569', bg: '#f8fafc', label: 'Text Document' };
  return { icon: 'fa-file', color: '#ea580c', bg: '#fff7ed', label: 'Document' };
};

// Helper to extract clean user display text without the raw file content dump
export const getCleanUserDisplayText = (message) => {
  if (!message || typeof message.text !== 'string') return '';
  let text = message.text;
  if (text.includes('=== ATTACHED FILE')) {
    text = text.split(/=== ATTACHED FILE \d+:/i)[0];
  }
  if (text.startsWith('File:') && text.includes('\n')) {
    const lines = text.split('\n');
    if (lines[0].startsWith('File:')) {
      text = '';
    }
  }
  return text.trim();
};

// Helper to extract attached files from message (supports new and legacy messages)
export const getMessageAttachedFiles = (message) => {
  if (!message) return [];
  if (Array.isArray(message.files) && message.files.length > 0) return message.files;
  if (Array.isArray(message.uploadedFiles) && message.uploadedFiles.length > 0) return message.uploadedFiles;

  if (typeof message.text === 'string' && message.text.includes('=== ATTACHED FILE')) {
    const matches = [...message.text.matchAll(/=== ATTACHED FILE \d+: ([^\n=]+) ===/gi)];
    if (matches.length > 0) {
      return matches.map((m, i) => ({
        id: `legacy_file_${message.id || Date.now()}_${i}`,
        name: m[1].trim(),
        size: null
      }));
    }
  }
  return [];
};

/**
 * Smooth Claude-style character streaming cadence (paired with 20ms / ~50fps interval):
 * Strictly capped per-tick step so fast LLM bursts or finished server snapshots
 * glide fluidly onto the screen instead of flashing/popping in all at once.
 */
export const getSmoothTypingStep = (diff, isFinished = false) => {
  if (diff <= 0) return 0;

  if (isFinished) {
    if (diff <= 15) return Math.min(diff, 2);
    if (diff <= 80) return 4;
    if (diff <= 250) return 6;
    if (diff <= 800) return 8;
    return Math.min(diff, 10);
  }

  // Live streaming cadence: gentle start, steady glide, strictly capped
  if (diff <= 10) return Math.min(diff, 2);
  if (diff <= 40) return 3;
  if (diff <= 120) return 4;
  if (diff <= 300) return 6;
  return Math.min(diff, 8);
};

