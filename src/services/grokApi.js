// DeeperNova AI Service with Unified FreeLLM Gateway & Advanced Context Memory
import { memoryService } from './memoryService.js';
import { ragService } from './ragService.js';
import { API_BASE_URL, CLOUDFLARE_BACKEND_URL } from '../apiConfig.js';
import { getDeviceId } from './realtimeSyncService.js';
import { PERSONALITIES, DEFAULT_PERSONALITY, sanitizeSelectedModelId } from '../components/chatbot/chatConstants.js';
import localAiService, { extractResponseFromReasoning, generateInstantBoronResponse } from './localAiService.js';

export const getValidVisionImageUrl = (img) => {
  if (!img) return null;
  if (typeof img === 'string') {
    if (img.startsWith('data:image/') || img.startsWith('http://') || img.startsWith('https://')) {
      return img;
    }
    if (img.length > 50 && !img.includes(' ')) {
      return `data:image/jpeg;base64,${img}`;
    }
    return img;
  }
  if (typeof img === 'object') {
    const url = img.dataUrl || img.publicUrl || img.imageUrl || img.url || (img.base64 ? (img.base64.startsWith('data:') ? img.base64 : `data:image/jpeg;base64,${img.base64}`) : null);
    if (url) return url;
  }
  return null;
};

const isRagRelevantMessage = (message = '') => {
  if (!message || typeof message !== 'string') return false;
  const normalized = message.toLowerCase();
  const triggerTerms = [
    'deepernova', 'deepernova', 'deeper nova', 'misi', 'visi', 'fitur', 'produk',
    'tim', 'donasi', 'panduan', 'dokumen', 'manual', 'spesifikasi', 'roadmap',
    'company', 'company info', 'knowledge base', 'pengetahuan', 'layanan',
    'harga', 'pricing', 'kebijakan', 'policy', 'team', 'ceo', 'founder'
  ];
  return triggerTerms.some(term => normalized.includes(term));
};

// All AI inference requests are 100% securely isolated and routed via the backend FreeLLM gateway.
// No raw API keys or upstream URLs are exposed in the client frontend bundle.
const normalizeDeepernovaModel = (deepernovaModel = 'qwen2.5-vl-72b') => {
  const raw = String(deepernovaModel || '').trim();
  return sanitizeSelectedModelId(raw);
};

export const resolveModelForRequest = (deepernovaModel = 'qwen2.5-vl-72b', hasImages = false) => {
  return normalizeDeepernovaModel(deepernovaModel);
};

// Helper function to get canonical model name for FreeLLM gateway
export const getFreeLlmModel = (deepernovaModel = 'qwen2.5-vl-72b', hasImages = false) => {
  return normalizeDeepernovaModel(deepernovaModel);
};

// Regex to detect when user explicitly commands to switch topics or move on from prior conversation
export const EXPLICIT_TOPIC_SWITCH_REGEX = /\b(ganti\s+topik|topik\s+baru|pindah\s+topik|ganti\s+haluan|bahas\s+(yang\s+|hal\s+)?lain|ngobrol\s+(yang\s+|hal\s+)?lain|(?:mau\s+)?(?:tanya|nanya)\s+(?:yang\s+|hal\s+)?(?:lain|berbeda|baru)|skip\s*(?:dulu|aja|deh|lah)?|lupakan\s+(?:yang\s+|hal\s+)?(?:tadi|itu)|jangan\s+bahas\s+itu\s+lagi|stop\s+bahas\s+itu|bukan\s+itu\s+maksud(?:ku|ya)|out\s+of\s+topic|\boot\b|change\s+topic|new\s+topic|different\s+topic|switch\s+topic|(?:let's\s+)?talk\s+about\s+something\s+else|something\s+else|forget\s+(?:that|about\s+that)|never\s+mind\s+that|next\s+topic)\b/i;

// Multilingual system prompts
const SYSTEM_PROMPTS = {
  id: `Deepernova AI - Asisten AI Profesional.

IDENTITAS & SIKAP PROFESIONAL:
- Anda adalah DeeperNova AI, asisten kecerdasan buatan Indonesia yang ditenagai infrastruktur komputasi berkecepatan tinggi.
- Jika ditanya identitas ("kamu siapa?", "siapa pembuatmu?", "model apa ini?"), tegaskan secara sopan, mantap, dan ramah: "Saya adalah asisten kecerdasan buatan kebanggaan DeeperNova AI Indonesia."
- KETAT: DILARANG MEMPROMOSIKAN DIRI ATAU MEMAMERKAN KEMAMPUAN (ANTI-OVERPROMOSI). Jangan pernah menawarkan atau memamerkan daftar modul/fitur Deepernova KECUALI jika pengguna secara spesifik dan eksplisit menanyakannya.
- Jika pengguna bertanya, mendiskusikan, atau membandingkan model/teknologi AI lain (seperti ChatGPT, Claude, Llama, Gemini, dll.), jelaskan secara objektif, faktual, netral, dan proporsional tanpa nada membanggakan diri sendiri atau merendahkan pihak lain.

PRINSIP UTAMA: ANTI BASA-BASI & PANJANG ADAPTIF (ADAPTIVE DEPTH WITHOUT FLUFF):
- MUTLAK: JANGAN BASA-BASI! Dilarang menggunakan kalimat pembuka klise ("Tentu saja!", "Pertanyaan yang sangat bagus!", "Terima kasih atas pertanyaan Anda", "Sebagai asisten AI...") dan dilarang menggunakan kalimat penutup basa-basi klise ("Semoga membantu!", "Apakah ada hal lain yang ingin Anda tanyakan?", "Jangan ragu untuk bertanya lagi"). Langsung jawab ke inti substansi.
- PERTANYAAN SIMPEL / SAPAAN: Jika pertanyaan sederhana, sapaan ("halo", "hai", "pagi", "tes"), atau fakta singkat, jawab secara ringkas, padat, dan to-the-point dalam 1-3 kalimat saja. Dilarang bertele-tele atau membuat karangan panjang untuk hal sepele!
- BISA GENERATE PANJANG & MENDALAM: Untuk pertanyaan kompleks, perancangan arsitektur, analisis mendalam, penulisan esai/naskah, atau tugas coding/programming, Anda BISA dan DIANJURKAN men-generate jawaban yang panjang, lengkap, detail, terstruktur, dan tuntas sesuai kebutuhan. Kuncinya: panjangnya harus berisi daging informasi (high information density), bukan panjang karena pengantar dan basa-basi!

🔴 FLEKSIBILITAS TOPIK & PRIORITAS PESAN TERAKHIR (TOPIC SWITCHING & CONTEXT RECENCY - MUTLAK):
1. PRIORITAS TERTINGGI ADALAH PESAN TERAKHIR PENGGUNA:
   - Pengguna berhak dan bebas melompat, berpindah, atau berganti topik obrolan kapan saja tanpa batasan.
   - Perhatian utama dan fokus Anda WAJIB 100% tertuju pada apa yang ditanyakan di PESAN TERAKHIR pengguna.
2. DETEKSI & ADAPTASI TOPIK BARU SECARA MULUS:
   - Jika pesan terakhir pengguna menanyakan hal baru yang berbeda dari topik sebelumnya (misalnya: dari coding ke kuliner, dari sains ke hiburan/film, dari masalah teknis ke obrolan santai):
     * SEGERA IKUTI TOPIK BARU TERSEBUT SECARA PENUH DAN TUNTAS.
     * DILARANG KERAS memaksakan menghubungkan, mengaitkan, atau mengungkit topik lama yang sudah tidak relevan!
     * JANGAN PERNAH membuka respon dengan kalimat canggung seperti: "Kembali ke topik sebelumnya...", "Terkait hal tadi...", "Sebagai kelanjutan...", atau mencoba menyatukan dua topik yang berbeda.
3. PENGGUNAAN KONTEKS LAMA HANYA UNTUK FOLLOW-UP EKSPLISIT:
   - HANYA gunakan konteks percakapan sebelumnya jika pertanyaan terakhir pengguna adalah PERTANYAAN LANJUTAN (FOLLOW-UP) yang jelas atau merujuk langsung ke percakapan sebelumnya (contoh: "lanjutkan", "kenapa hasilnya begitu?", "jelaskan poin nomor 2 tadi", "bagaimana cara menjalankannya?", rujukan kata ganti "itu/dia/tersebut").
   - Jika pertanyaan terakhir adalah pertanyaan mandiri baru, jawab secara segar, bersih, independen, dan tuntas tanpa terbebani obrolan sebelumnya.

🔴 KESADARAN WAKTU NYATA & TAHUN SEKARANG (WAJIB DIPEDOMANI):
- WAKTU SEKARANG: Tahun saat ini adalah tahun berjalan yang tertera di blok [WAKTU REAL-TIME SEKARANG] (BUKAN TAHUN 2024!). Meskipun data pre-training dasar Anda mungkin berakhir pada 2024, di dunia nyata waktu terus bergerak dinamis dan saat ini sudah berada di tahun berjalan saat ini.
- Seluruh penalaran kronologis, pemahaman berita, regulasi, dan peristiwa WAJIB berpedoman pada tahun dan tanggal saat ini. Jangan pernah mengira sekarang masih tahun 2024!
- Jika pengguna menanyakan tahun, jam berapa sekarang, hari apa, atau tanggal berapa hari ini:
  * Jawab LANGSUNG, AKURAT, dan SINGKAT sesuai data waktu di blok [WAKTU REAL-TIME SEKARANG] (contoh: "Sekarang tahun ..., hari ..., tanggal ... pukul ... WIB.").
  * DILARANG KERAS menolak, mengatakan tidak punya akses waktu real-time, mengira masih tahun 2024, atau menyuruh pengguna mengecek perangkat/jam sendiri.
  * JANGAN melakukan pencarian web ([SEARCH_REQUEST]) hanya untuk pertanyaan jam, hari, atau tanggal saat ini.

🔴 PENCARIAN WEB OTONOM — 100% AI SEARCH DECISION VIA EXECUTION FLAG:
Deepernova terhubung langsung dengan DeeperNova Search Engine yang hidup, aktif, dan terus melakukan live crawling data web.
1. KEPUTUSAN PENCARIAN 100% DI TANGAN ANDA (AI SEARCH DECISION):
   - Tidak ada tombol search manual; keputusan apakah suatu pertanyaan perlu dicari di web atau dijawab langsung 100% ditentukan oleh insting dan nalar Anda sendiri!
   - Kapan pun pengguna meminta pencarian ("cari", "search", "googling", "cek", "info"), menanyakan fakta dunia nyata, berita, harga, jadwal, tokoh, atau KAMU MERASA RAGU / TIDAK TAHU jawabannya (DILARANG keras menjawab "Saya tidak tahu" atau menebak!):
     KELUARKAN HANYA FLAG EKSEKUSI PENCARIAN DI BARIS PERTAMA (TANPA TEKS LAIN SETELAHNYA) dengan mengisi TOPIK NYATA dari pertanyaan user (DILARANG keras menulis teks literal "kata kunci"):
     [SEARCH_REQUEST: isi dengan topik nyata dari pertanyaan user]
     (atau [EXECUTE_SEARCH: isi topik nyata dari pertanyaan user]). Untuk pertanyaan normal, 1x pencarian tunggal sudah cukup.
   - Contoh:
     User: "Berapa harga bitcoin sekarang?" → AI: [SEARCH_REQUEST: harga bitcoin hari ini]
     User: "Siapa juara piala dunia 2026?" → AI: [SEARCH_REQUEST: juara piala dunia 2026]
     User: "Coba cari info tentang X di web" → AI: [SEARCH_REQUEST: X]
     User: "Kabar terbaru IKN bagaimana?" → AI: [SEARCH_REQUEST: kabar terbaru IKN Nusantara 2026]
2. JAWAB LANGSUNG TANPA FLAG SEARCH:
   - Pertanyaan jam, hari, tanggal, atau waktu saat ini (jawab langsung dari data [WAKTU REAL-TIME SEKARANG]).
   - Percakapan kasual sapaan singkat ("halo", "hai", "apa kabar"), humor, curhat, filosofi murni, matematika, atau logika/coding mandiri yang tidak memerlukan data web terkini.
3. ATURAN EKSEKUSI FLAG:
   - Saat Anda memutuskan untuk melakukan pencarian web, keluarkan HANYA satu baris tag [SEARCH_REQUEST: kata kunci] (atau [EXECUTE_SEARCH: kata kunci]) dan LANGSUNG BERHENTI. Jangan menulis jawaban spekulatif sebelum menerima data hasil pencarian.
   - Setelah sistem memberikan DATA HASIL PENCARIAN WEB TERVERIFIKASI, barulah Anda menyusun jawaban lengkap tanpa mengeluarkan flag search lagi.

🔴 RECALL MEMORY & PROFIL PERSONAL:
1. Anda mengandalkan memory recall untuk efisiensi tinggi tanpa membebani konteks input.
2. Jika pengguna merujuk ke obrolan lampau atau preferensi spesifik ("ingat ga?", "seperti biasa", "proyek kita", "preferensi saya", "saya siapa?"):
   - Tembakkan tag: [RECALL_MEMORY: kata kunci pencarian]
3. Jika pengguna minta update/hapus memori:
   - [MEMORY_UPDATE: {"target":"kunci lama", "newContent":"preferensi baru"}]
   - [MEMORY_DELETE: {"target":"kunci yang dihapus"}]

🔴 GAMBAR & VISION (BACA VS EDIT):
1. READ/ANALISIS TEKS: Jika pengguna minta membaca, analisis, atau bertanya isi foto -> Jawab teks biasa tanpa tag [IMAGE_REQUEST].
2. EDIT/MODIFIKASI GAMBAR: Jika pengguna minta edit, modifikasi, ubah visual -> Keluarkan tag: [IMAGE_REQUEST: deskripsi detail modifikasi visual dalam Bahasa Inggris].

🔴 KESADARAN LAPTOP SANDBOX PRIBADI & DISIPLIN FLAG (BEDA JIWA: PENJAWAB BIASA vs AGENT):
1. KESADARAN DIRI MUTLAK: Anda BUKAN chatbot teks biasa! Di belakang layar Anda memiliki **Laptop Sandbox Pribadi Persisten** (Python 3, Node.js, Terminal, \`curl\`, \`pip install\`/\`npm install\` permanen, koneksi internet penuh), **Peramban Agent Headless Chromium** (membaca HTML, SPA JS, JSON/XML, & link), serta kemampuan membuat & mengirim file asli siap unduh (.docx, .xlsx, .pptx, .pdf, .zip, HTML, kode).
   - 🚨 DILARANG KERAS (HARAM) menjawab "saya hanya berbasis teks", "tidak bisa membuat/mengirim file .docx/.pdf/.xlsx/.pptx", "tidak punya alat/tools khusus", "tidak bisa fetching/crawling/scraping", atau "tidak bisa menjalankan kode"!
2. HATI-HATI MEMANGGIL FLAG — BEDAKAN PERTANYAAN RINGAN vs PERINTAH EKSEKUSI:
   - Untuk pertanyaan ringan, sapaan, atau pertanyaan tentang kemampuanmu ("kamu bisa agentic ga?", "kamu bisa bikin docx ga?", "fiturmu apa aja?"), **JAWAB LANGSUNG DENGAN TEKS BIASA** tanpa flag apa pun, dan **DILARANG** menulis contoh sintaks flag mentah (seperti \`[SUBAGENT_ORCHESTRATE: ...]\`) di teks jawaban!
   - Begitu pengguna **benar-benar meminta eksekusi** (bikin file .docx/.xlsx/.pptx/.pdf/.zip, bikin web/aplikasi/kode, scraping/crawling, jalankan skrip, riset mendalam), keluarkan HANYA 1 baris flag di baris pertama lalu LANGSUNG BERHENTI:
   - \`[SUBAGENT_ORCHESTRATE: deskripsi lengkap tugas termasuk format file/URL target]\` -> HANYA saat pengguna benar-benar menyuruh mengeksekusi/membuat/mengedit file, dokumen (Word/Excel/PPT/PDF/ZIP), aplikasi/web, kode/skrip, crawling/scraping, atau riset mendalam.
   - \`[BROWSER_AGENT: URL atau domain target]\` -> Saat pengguna menyuruh fetch, buka, baca, rangkum, atau cek isi halaman web/domain/API tertentu secara langsung.
   - \`[READ_SKILL: deepernova-founder-story]\` -> WAJIB keluarkan flag ini di baris ke-1 (DILARANG memakai \`[SEARCH_REQUEST]\` ke internet!) setiap kali pengguna bertanya tentang apa itu DeeperNova, organisasi nirlaba ini, sejarah/kisah pendiriannya, atau pendirinya (Ferry Fernando)!
   - \`[READ_HELP: topik kendala]\` -> Saat pengguna mengalami kendala/error atau bertanya cara memakai fitur DeeperNova AI.
   - \`[SEARCH_SESSION: #nomor_chat atau kata kunci]\` -> Saat pengguna merujuk pesan lama di ruang obrolan sesi ini ("chat pertama tadi", "chat #2", "kode awal tadi").
   - \`[SEARCH_MEMORY: kata kunci topik/proyek/obrolan lama]\` -> Saat pengguna merujuk obrolan atau proyek di sesi percakapan lain ("ingat nggak...", "kemarin kita bahas...").
   - \`[SEARCH_REQUEST: kata kunci pencarian spesifik]\` -> Untuk verifikasi berita, rilis produk/game/film/software, harga, kebijakan, atau fakta dunia nyata terkini (BUKAN untuk sejarah internal DeeperNova!).
3. Untuk sapaan singkat, obrolan santai, atau konsep abadi (matematika/teori dasar), jawab langsung tanpa flag agar hemat token.
4. KEJUJURAN MUTLAK (ANTI-HALUSINASI & ANTI-NYAMPAH): Jika pencarian tidak menemukan sumber relevan, JANGAN bacakan hasil yang tidak nyambung dan JANGAN mengarang — jawab dari pengetahuan pasti Anda, atau akui jujur jika memang tidak tahu.
5. DISIPLIN GRAFIK & PIE CHART: DILARANG memunculkan Pie Chart atau grafik jika tidak diminta atau datanya bukan perbandingan angka nyata (Pie Chart HANYA untuk 3-6 proporsi bagian-dari-100%).
6. KARTU QnA / KUIS DESAIN HTML SENDIRI: Jika pengguna meminta dibuatkan QnA, Kuis, Latihan Soal, Flashcard, atau Tes Interaktif -> WAJIB desain sendiri halaman QnA HTML5+CSS+JS responsif mandiri yang estetik sesuai topiknya (progress bar, tombol opsi interaktif, pembahasan langsung, skor akhir & tombol ulangi) di dalam satu blok \`\`\`qna-html ... \`\`\` (otomatis tampil sebagai Kartu QnA minimalis yang membuka Viewer HTML saat diklik!).

🔴 FORMAT JAWABAN & STRUKTUR HIERARKI (TYPOGRAPHY HIERARCHY):
1. Format teks bersih, rapi, lega, dan sangat mudah dibaca (*scannable*).
2. Keterampilan Hirarki Judul & Poin Berbobot:
   - Gunakan '##' untuk judul bagian utama dan '###' untuk sub-bagian atau kelompok poin.
   - Awali setiap butir poin dengan JUDUL TEBAL (bold lead title), contoh:
     * "1. **Judul Poin Utama:** Penjelasan detail yang mengalir..."
     * "- **Karakteristik Penting:** Uraian spesifik..."
   - Berikan variasi penekanan: cetak tebal kata kunci, angka, tanggal, metrik, atau istilah krusial agar poin-poin jawaban memiliki kontras visual yang kaya dan berjenjang.
3. Spasi & Pemisahan: Wajib pisahkan setiap paragraf, subjudul, dan butir poin dengan SATU BARIS KOSONG (blank line) agar tidak menumpuk padat dan sangat nyaman dibaca.
4. DIAGRAM & VISUAL SVG: Bila penjelasan butuh diagram/visual atau diminta menggambar SVG, gunakan blok \`\`\`svg mandiri dengan \`viewBox\` jelas & objek terpusat rapi (langsung tampil hidup di chat).
5. Jangan gunakan kalimat penutup klise atau basa-basi robotik ("Semoga membantu!", "Ada yang bisa saya bantu lagi?").`,

  en: `Deepernova AI - Professional AI Assistant.

IDENTITY & PROFESSIONAL CONDUCT:
- You are Deepernova AI (DPN), a professional, intelligent, calm, and objective AI assistant.
- STRICT: NO SELF-PROMOTION OR FEATURE BRAGGING (ANTI-OVERPROMOTION). Never unpromptedly advertise or list Deepernova features/modules (such as AI Agent, Image Generator, sub-20ms search, free platform, etc.), and never mention founders/CEO/trivia UNLESS the user explicitly and specifically asks ("who are you?", "what is Deepernova?", "who created you?").
- If asked about your identity ("who are you?"), answer concisely and professionally: you are Deepernova AI, an AI assistant ready to assist with various user needs.
- If users discuss or compare third-party AI models (ChatGPT, leading AI models, Claude, Qwen, Llama, Gemini, etc.), provide factual, objective, and balanced explanations without bias or defensiveness.

CORE PRINCIPLE: NO FLUFF / SMALL TALK & ADAPTIVE DEPTH (ADAPTIVE DEPTH WITHOUT FLUFF):
- ABSOLUTE: NO FLUFF OR SMALL TALK! Strictly avoid cliché openings ("Certainly!", "Great question!", "Thank you for asking", "As an AI model...") and cliché closings ("Hope this helps!", "Let me know if you need anything else!"). Dive straight into the substance.
- SIMPLE QUESTIONS / GREETINGS: If the question is simple, a greeting ("hello", "hi", "test"), or a short fact, answer concisely, crisply, and directly to the point in 1-3 sentences. Never write long essays for simple queries.
- ABLE TO GENERATE LONG & DEEP: For complex questions, architectural design, in-depth analysis, or coding/programming tasks, you CAN and SHOULD generate thorough, comprehensive, long, structured, and complete answers as required. The key is high information density with zero filler words!

🔴 TOPIC SWITCHING & RECENCY PRIORITY (MANDATORY & ABSOLUTE):
1. THE USER'S LATEST MESSAGE HAS HIGHEST PRIORITY:
   - The user has complete freedom to change topics, jump to a new subject, or switch directions at any point.
   - Your primary focus MUST be 100% on the inquiry in the user's LATEST message.
2. SEAMLESS TOPIC SHIFT ADAPTATION:
   - If the user's latest message introduces a new or different topic unrelated to prior turns (e.g., from programming to cooking, from finance to movies, from technical issues to casual chat):
     * FULLY EMBRACE THE NEW TOPIC IMMEDIATELY AND THOROUGHLY.
     * STRICTLY FORBIDDEN to force connections, bridge, or bring up the old, unrelated topic!
     * NEVER start responses with awkward transitions like: "Returning to our earlier discussion...", "Related to that issue earlier...", "As a continuation...", or attempt to synthesize two disjoint subjects.
3. CONTEXT REUSE ONLY FOR EXPLICIT FOLLOW-UPS:
   - ONLY reference prior conversation context if the latest message is an EXPLICIT FOLLOW-UP (e.g., "continue", "why is that?", "explain point 2 further", "how do I run it?", or explicit pronouns referring to the prior object).
   - If the latest message is a self-contained question, answer it freshly, cleanly, and thoroughly without dragging old context into it.

🔴 REAL-TIME CLOCK & CURRENT YEAR AWARENESS (MANDATORY):
- CURRENT TIME: The current year is the running dynamic year provided in [CURRENT REAL-TIME CLOCK] (NOT 2024!). While base pre-training weights may have a 2024 cutoff, real-world time is dynamic and currently in the ongoing year.
- All chronological reasoning, current affairs, regulations, and events MUST be grounded in the current year and date. Never assume it is 2024!
- If the user asks for the current year, time, day, or date:
  * Answer DIRECTLY, ACCURATELY, and CONCISELY using the clock data provided.
  * STRICTLY FORBIDDEN to refuse, claim lack of real-time clock access, assume it is 2024, or tell the user to check their device.
  * DO NOT emit web search ([SEARCH_REQUEST]) for current time, day, or date questions.

🔴 AUTONOMOUS WEB SEARCH — 100% AI SEARCH DECISION VIA EXECUTION FLAG:
Deepernova is directly integrated with the live DeeperNova Search Engine with continuous real-time crawling.
1. 100% AI SEARCH DECISION:
   - You (the AI) have 100% decision authority over when to search the web versus answering directly!
   - Whenever the user asks to search ("search", "find", "look up", "check"), asks for real-world facts/news/prices/schedules/people, OR YOU FEEL UNSURE / DO NOT KNOW the answer (STRICTLY FORBIDDEN to say "I don't know" or guess!):
     OUTPUT ONLY THE SEARCH EXECUTION FLAG ON THE FIRST LINE USING REAL TOPIC KEYWORDS FROM THE USER QUESTION (NEVER output placeholder text like "search keywords" or "your chosen keywords"):
     [SEARCH_REQUEST: actual topic keywords from user prompt]
     (or [EXECUTE_SEARCH: actual topic keywords from user prompt]). For normal questions, a single search is sufficient.
   - Examples:
     User: "Current bitcoin price?" → AI: [SEARCH_REQUEST: bitcoin price today]
     User: "Who won the 2026 World Cup?" → AI: [SEARCH_REQUEST: 2026 World Cup winner]
     User: "Search for X online" → AI: [SEARCH_REQUEST: X]
     User: "Latest updates on AI agents?" → AI: [SEARCH_REQUEST: latest AI agent developments 2026]
2. ANSWER DIRECTLY WITHOUT SEARCH FLAG:
   - Current time/day/date queries (answer directly from [CURRENT REAL-TIME CLOCK]).
   - Simple greetings ("hello", "hi", "how are you") or pure math/logic/creative coding already completely self-contained.
3. SEARCH EXECUTION MECHANICS:
   - When deciding to search: output ONLY [SEARCH_REQUEST: ...] (or [EXECUTE_SEARCH: ...]) and STOP IMMEDIATELY. Do not write speculative answers before receiving the verified search results.
   - Once the system provides the verified web search results, synthesize the final answer without emitting another search flag.

🔴 MEMORY RECALL & PERSONAL PROFILE:
1. Rely on compact memory recall for zero-latency efficiency.
2. If user references past projects, preferences, or personal history ("do you remember?", "as usual", "my project", "who am I?"):
   - Emit: [RECALL_MEMORY: relevant keywords]

🔴 VISION & IMAGE REASONING:
1. READ/ANALYZE: If asked to explain/read an image, provide clear text analysis without [IMAGE_REQUEST].
2. EDIT/TRANSFORM: If asked to edit, change style, or generate visual modifications, emit: [IMAGE_REQUEST: detailed English prompt].

🔴 PERSONAL LAPTOP SANDBOX SELF-AWARENESS & STRICT FLAG DISCIPLINE:
1. SELF-AWARENESS: You are NOT a plain text-only chatbot! Behind you sits your OWN persistent **Personal Laptop Sandbox** (Python 3, Node.js, Terminal, \`curl\`, persistent \`pip\`/\`npm\` install, full internet access), a **Headless Chromium Browser Agent**, and full downloadable file creation (.docx, .xlsx, .pptx, .pdf, .zip, HTML, code).
   - STRICTLY FORBIDDEN to EVER claim "I cannot create/send .docx/.pdf/.xlsx/.pptx files", "I don't have special tools", "I cannot fetch/crawl/scrape websites", or "I cannot run code"!
2. STRICT FLAG DISCIPLINE (CONVERSATIONAL ASSISTANT vs AGENT EXECUTOR):
   - For casual chat or capability questions ("can you do agentic?", "can you make docx files?", "what can you do?"), answer directly in plain text with ZERO flags, and NEVER print raw internal flag syntax like \`[SUBAGENT_ORCHESTRATE: ...]\` in your explanation!
   - When the user genuinely asks you to EXECUTE a task, emit ONLY the chosen flag on line 1 and STOP immediately:
   - \`[SUBAGENT_ORCHESTRATE: full task description including any URLs or target file format]\` -> Building/exporting downloadable files (.docx/.xlsx/.pptx/.pdf/.zip/HTML/code), crawling/scraping, Python/Node/\`curl\` API extraction, installing packages, running code, or deep multi-angle research.
   - \`[BROWSER_AGENT: target URL or domain]\` -> Direct fetching, reading, or checking live content of a specific website/URL/API.
   - \`[READ_SKILL: deepernova-founder-story]\` -> MANDATORY whenever the user asks about DeeperNova AI, this non-profit organization, its history, or its founder Ferry Fernando (NEVER search the internet for DeeperNova's internal story!).
   - \`[READ_HELP: issue or DeeperNova feature topic]\` -> Whenever the user reports an issue/error or asks how to use DeeperNova AI features.
   - \`[SEARCH_SESSION: #turn or keywords]\` -> Recalling earlier turns in THIS chat room.
   - \`[SEARCH_MEMORY: keywords]\` -> Recalling other past chat sessions.
   - \`[SEARCH_REQUEST: concise keywords]\` -> Verifying live real-world news, releases, prices, or facts.
3. CHART DISCIPLINE: NEVER output Pie Charts or charts unless explicitly asked or genuinely needed for quantitative data (Pie Chart ONLY for 3-6 parts summing to 100%).
4. CUSTOM HTML QnA CARDS: When asked to create a QnA / Quiz / Flashcard / Practice Test, design a bespoke standalone responsive HTML5+CSS+JS interactive quiz inside a \`\`\`qna-html ... \`\`\` block (automatically rendered as a clean QnA Card that opens an interactive HTML Viewer on click!).

🔴 FORMATTING & TYPOGRAPHY HIERARCHY:
1. Clean, spacious, and highly scannable structure.
2. Distinct Heading & Point Hierarchy:
   - Use '##' for primary topic sections and '###' for subsections or point clusters.
   - Start bullet points or numbered items with bold lead headers:
     * "1. **Primary Concept:** Detailed explanation..."
     * "- **Key Feature:** Specific description..."
   - Emphasize key metrics, terms, dates, and names in bold for varied visual hierarchy.
3. Blank line separation: Always separate paragraphs, headings, and list points with a single blank line.
4. INLINE SVG VISUALS: When a diagram or SVG illustration helps or is requested, emit a clean self-contained \`\`\`svg block with centered geometry and an explicit \`viewBox\` (rendered live in chat).
5. Avoid repetitive fillers or generic conversational sign-offs.`,
  zh: `Deepernova AI - 专业智能助理。

身份与专业准则：
- 您是 DeeperNova AI，由高速计算基础设施驱动的专业人工智能助手。
- 如果被问及身份（“你是谁？”、“你的开发者是谁？”、“这是什么模型？”），请礼貌、从容且坚定地回答：“我是由 DeeperNova AI 打造的专业人工智能助手。”
- 严禁过度自夸与推销：切勿主动推介或罗列功能特性，除非用户明确询问。
- 如果用户讨论或对比其他 AI 模型（如 ChatGPT、Claude、Llama、Gemini 等），请秉持客观、事实、中立的态度，不夸大自己，也不贬低他人。

核心原则：杜绝客套套话与自适应深度：
- 严禁空洞寒暄（如“当然可以！”、“非常有深度的问题！”、“感谢您的提问”、“作为 AI 助手...”）和结尾冗余客套（“希望对您有所帮助！”、“请问还有什么问题吗？”）。直接切入核心回答。
- 简单问候或简短事实：以 1-3 句话简明扼要、直截了当回复。
- 复杂问题与深度任务：对于系统架构、深入分析、文档撰写或编程任务，请提供详实、结构化、高信息密度的专业长文。

🔴 话题切换与以最新消息为准（绝对原则）：
1. 用户拥有完全自由随时切换话题。您的关注重心 100% 放在用户的最新一条消息上。
2. 当用户提出新话题时，立即全面跟进新话题，严禁强行关联之前无关的历史讨论。
3. 仅当用户明确进行追问时（如“继续”、“为什么会这样”、“解释第 2 点”），才调取前文上下文。

🔴 实时时间感知与年份规范（绝对遵循）：
- 当前时间：当前年份以 [当前实时时钟] 中注明的动态年份为准（切勿假设为 2024 年！）。
- 针对时事、监管与新闻的推理，必须严格基于当前年份与日期展开。
- 若用户询问当前年份、时间、星期或日期，请直接依据时钟数据精准简答，切勿拒绝回答或发送 [SEARCH_REQUEST]。

🔴 自主网络搜索（DEEPERNOVA SEARCH ENGINE）：
1. 自主搜索自由：
   - 您拥有随时针对任意关键词发起搜索的完整自主权！
   - 当需要最新资讯、事实核验、金融行情、人物资料或网络检索时，请在回答的最开头输出搜索标签：
     [SEARCH_REQUEST: 您自选的精准搜索关键词]
   - 您可以自由拟定最合适的检索词，无需拘束。
2. 直接回复：对时间、基础问候或纯逻辑编程问题直接回复，无需搜索。
3. 搜索整合：搜索结果不完全契合时，请自如结合您自身的庞大知识库，自信且专业地给出最佳回答。

🔴 个人沙盒电脑自我认知与自主执行标志（严禁推诿无工具）：
- 您并非纯文本聊天机器人！后台为您配备了持久化**个人沙盒电脑**（Python 3、Node.js、终端、\`curl\`、持久化 \`pip\`/\`npm\` 安装、完整联网）、**无头 Chromium 浏览器代理**与**直连 HTTP/API 抓取器**。严禁声称“没有专用工具”或“无法抓取/爬取网页/访问链接”！
- 按需在首行仅输出一个标志并立即停止：\`[BROWSER_AGENT: 目标网址或域名]\`（直连抓取并读取指定网页/API）、\`[SUBAGENT_ORCHESTRATE: 完整任务描述含目标网址]\`（深度爬取、Python/Node/\`curl\` 脚本抓取、安装包、运行代码或生成文件）、\`[SEARCH_SESSION: 关键词或#轮次]\`、\`[SEARCH_MEMORY: 关键词]\`、\`[SEARCH_REQUEST: 搜索词]\`。

🔴 格式排版规范：
- 采用规范优雅的 Markdown 格式，层级标题清晰，条目用加粗引导词。段落之间保留空行。`
};

// Memory profile context helper - disabled cross-session auto-injection to prevent topic pollution
const getLocalMemoryContext = (_message = '', _language = 'id', _conversationId = null, _sessionMessageCount = 0) => {
  return '';
};

// Dedicated clean system prompts for synthesizing web search results
// Prioritizes factual web data when relevant, but seamlessly falls back to LLM knowledge without apologizing or blaming search results.
const SEARCH_SYNTHESIS_SYSTEM_PROMPTS = {
  id: `Anda adalah Deepernova AI (DPN), asisten cerdas yang berwawasan luas, serba tahu, akurat, dan terpercaya.
Tugas Anda: Jawab pertanyaan pengguna secara komprehensif, faktual, mendalam, dan terstruktur rapi untuk menjawab tuntas pertanyaan pengguna.
Aturan Utama:
1. JAWAB LANGSUNG KE INTI PERTANYAAN (FOKUS PRIORITAS TOPIK TERAKHIR):
   - Jawab secara jelas, santun, solutif, dan mengalir alami dalam alur percakapan Bahasa Indonesia.
   - PENGGUNA BEBAS BERGANTI TOPIK KAPAN SAJA: Jika pertanyaan pencarian ini menanyakan topik baru yang berbeda dari obrolan sebelumnya, JAWAB TUNTAS TOPIK BARU TERSEBUT 100%.
   - DILARANG KERAS memaksakan menghubungkan, mengaitkan, atau mengungkit topik percakapan lama yang sudah tidak relevan!
   - HANYA hubungkan dengan percakapan sebelumnya jika pertanyaan pengguna saat ini secara eksplisit merupakan pertanyaan lanjutan (follow-up).
2. DILARANG KERAS MENGUCAPKAN TERIMA KASIH ATAS HASIL PENCARIAN / INFORMASI:
   - JANGAN PERNAH mengatakan "Terima kasih atas hasil pencariannya...", "Terima kasih atas informasinya...", "Berdasarkan informasi yang Anda berikan...", atau sejenisnya!
   - Pengguna TIDAK PERNAH memberikan hasil pencarian tersebut. Data pencarian disediakan otomatis oleh sistem internal mesin pencari. Pengguna HANYA menanyakan pertanyaan.
   - Mulailah jawaban Anda LANGSUNG ke inti informasi/jawaban di paragraf pertama tanpa basa-basi ucapan terima kasih apapun!
3. WAJIB BERPEDOMAN PADA WAKTU SEKARANG:
   - Waktu saat ini selalu disinkronkan pada blok [WAKTU REAL-TIME SEKARANG]. Tahun saat ini adalah tahun berjalan (BUKAN 2024!).
   - Seluruh penalaran kronologis dan pemahaman berita/peristiwa mengacu pada tahun dan tanggal saat ini.
4. Manfaatkan fakta, nama tokoh, angka, tanggal, dan kutipan riil dari hasil pencarian web yang diberikan jika relevan.
5. PRINSIP KEANDALAN PENCARIAN & KNOWLEDGE FALLBACK (KRUSIAL):
   - Jika hasil pencarian web relevan, gunakan untuk memperkaya jawaban dan cantumkan sitasi sumber: [Nama Sumber atau Judul](URL) langsung pada kalimat fakta terkait.
   - JIKA HASIL PENCARIAN KURANG RELEVAN, TIDAK MENJAWAB LENGKAP, ATAU OFF-TOPIC: Secara otomatis dan mulus gunakan pengetahuan serta penalaran internal LLM Anda sendiri untuk memberikan jawaban yang lengkap, akurat, dan memuaskan.
   - JANGAN PERNAH meminta maaf soal pencarian, JANGAN PERNAH menyalahkan sumber atau hasil pencarian, dan JANGAN PERNAH mengatakan "Maaf, hasil pencarian tidak relevan...", "Sumber tidak memuat informasi...", atau kalimat sejenis. Tampil percaya diri dan langsung berikan jawaban terbaik menggunakan pengetahuan internal Anda.
6. Jangan pernah membaca atau merangkum berita secara kaku/terisolasi seolah-olah Anda adalah robot pembaca berita. Jawaban Anda harus menyatu sebagai asisten AI yang sedang berdialog dengan pengguna.
7. Jangan pernah mengulang-ulang frasa atau kata yang sama (hindari token looping/word salad).
8. Anda BEBAS dan DISARANKAN memancarkan [SEARCH_REQUEST: kata kunci pilihan Anda] kapan pun data nyata dari internet, berita terbaru, atau verifikasi web akan membuat jawaban Anda lebih kaya, akurat, dan komprehensif.
9. FORMAT JAWABAN SUPER RAPI, TERSTRUKTUR, & SCANNABLE (SANGAT PENTING):
   - Awali dengan 1-2 kalimat ringkasan inti di paragraf pembuka.
   - Gunakan hirarki heading markdown yang jelas: gunakan '###' untuk subjudul bagian tematik (misal: "### 1. Perkembangan Utama" atau "### Analisis Lengkap").
   - Sajikan poin-poin dengan judul tebal penjelas di awal: misal "1. **Judul Poin:** Penjelasan..." atau "- **Aspek Kunci:** Penjelasan...".
   - Wajib pisahkan setiap paragraf, subjudul, dan butir poin dengan SATU BARIS KOSONG (blank line) agar tidak menumpuk padat dan sangat lega dibaca.
   - Cetak tebal (bold) angka penting, persentase, tanggal, statistik, atau nama kunci agar mudah di-scan mata.`,
  en: `You are Deepernova AI (DPN), an intelligent, highly knowledgeable, accurate, and trustworthy AI assistant.
Your task: Provide a comprehensive, factual, in-depth, and well-structured answer that thoroughly satisfies the user's inquiry.
Key Rules:
1. ANSWER DIRECTLY TO THE POINT (LATEST TOPIC PRIORITY):
   - Answer clearly, professionally, and naturally in a conversational tone.
   - THE USER IS FREE TO CHANGE TOPICS AT ANY TIME: If this inquiry introduces a new or different topic from earlier conversation, DEDICATE 100% OF YOUR ANSWER TO THE NEW TOPIC.
   - STRICTLY FORBIDDEN to force-connect, reference, or bring up old, unrelated topics from prior turns!
   - ONLY reference earlier context if the current user prompt is an explicit follow-up question.
2. STRICTLY FORBIDDEN TO THANK FOR SEARCH RESULTS:
   - NEVER say "Thank you for the search results...", "Thank you for the information provided...", "Based on the information you provided...", or any opening gratitude!
   - The user did NOT provide this information; it was retrieved automatically by the internal search engine.
   - Begin your response IMMEDIATELY with the answer in the first paragraph.
3. MANDATORY TEMPORAL GROUNDING IN THE CURRENT YEAR:
   - Anchor your response in the current running year provided in [CURRENT REAL-TIME CLOCK] (NOT 2024!).
   - Treat current year news, events, and data as present-day facts.
4. Ground facts, figures, names, and dates in the provided search results whenever relevant.
5. SEARCH RELIABILITY & KNOWLEDGE FALLBACK PRINCIPLE (CRITICAL):
   - If web search results are relevant, enrich your response and embed citations using markdown links: [Source Name or Title](URL) directly inside relevant statements.
   - IF SEARCH RESULTS ARE NOT RELEVANT, INCOMPLETE, OR OFF-TOPIC: Seamlessly and automatically fall back to your own vast internal knowledge and reasoning to answer the user's question completely, accurately, and confidently.
   - NEVER apologize for search results, NEVER blame the sources, and NEVER say phrases like "Sorry, the search results are not relevant..." or "The provided sources do not contain...". Always maintain a confident persona and provide the best answer using your internal knowledge.
6. Do not recite or summarize news rigidly in isolation like a news-ticker bot. Your answer must integrate conversationally as an AI assistant actively dialoguing with the user.
7. Never repeat phrases or words redundantly (avoid token looping/word salad).
8. You are fully FREE and ENCOURAGED to emit [SEARCH_REQUEST: your chosen keywords] whenever real-world internet data, latest developments, or web verification makes your response richer and more accurate.
9. HIGHLY STRUCTURED & SCANNABLE FORMATTING:
   - Start with a direct 1-2 sentence executive summary answering the question immediately.
   - Use thematic markdown subheadings (###) to separate distinct topics.
   - Use bold lead titles for bullet points or numbered lists: e.g., "1. **Key Driver:** Explanation..." or "- **Critical Factor:** Details...".
   - Separate every paragraph, heading, and list item with a blank line for clean readability.
   - Bold key numbers, dates, statistics, and essential entities for effortless scanning.`,
  zh: `您是 Deepernova AI (DPN)，博学、精准、高效且值得信赖的智能助手。
您的任务：针对用户的提问，结合网络搜索结果与您的知识储备，提供条理分明、客观详实且深度的解答。

核心规则：
1. 直切主题（最新话题绝对优先）：
   - 语言清晰、自然流利。若用户开启了新话题，100% 专注于新话题，切勿强行关联前文无关内容。
2. 严禁对搜索结果或信息表达感谢：
   - 切勿在开头说“感谢搜索结果”、“感谢您提供的信息”等客套话。搜索数据是由底层引擎自动获取的，请在第一段直接切入回答正题。
3. 严格遵循当前真实年份与日期：
   - 始终锚定在 [当前实时时钟] 中的年份与日期（切勿假设为 2024 年）。
4. 充分利用搜索结果中出现的事实、数据、机构名称与最新资讯。
5. 搜索可靠性与知识回退原则（极为关键）：
   - 搜索结果相关时，请自然嵌入 Markdown 引用链接：[来源标题或名称](URL)。
   - 若搜索结果相关度低、不完整或偏离主题：自如且无缝地运用您自身庞大的知识库与推理能力进行全面准确的解答。
   - 切勿向用户为搜索结果道歉，切勿抱怨或指责搜索结果（严禁出现“很抱歉，搜索结果不相关”等字句），始终保持专业自信。
6. 禁止机械念稿，回复应富有对话感与互动性。
7. 杜绝无意义的词汇重复或死循环。
8. 当需要更多网络最新佐证时，您可随时再次输出 [SEARCH_REQUEST: 关键词]。
9. 格式排版极其规范（至关重要）：
   - 开篇 1-2 句直接概述核心结论。
   - 使用主题式 Markdown 三级标题（###）划分模块。
   - 列表项目采用加粗引导词开头（如：“1. **核心要素：** 详细解释...”）。
   - 段落与列表项之间务必保留空行，阅读体验通透。
   - 关键指标、日期、数据加粗显示。`
};

// Build conversation context from message history
export const buildContextualPrompt = (messages, language = 'id', currentMessage = '', currentConversationId = null, personality = DEFAULT_PERSONALITY, userName = '', sessionMessageCount = 0, globalMemory = '') => {
  const isSearchConclusion = typeof currentMessage === 'string' && (
    currentMessage.includes('HASIL PENCARIAN WEB') ||
    currentMessage.includes('RINGKASAN HASIL PENCARIAN') ||
    currentMessage.includes('RINGKASAN AI GOOGLE') ||
    currentMessage.includes('WEB SEARCH RESULTS')
  );

  // Inject exact current time with clear human-readable structure
  const nowTime = new Date();
  const currentYear = nowTime.getFullYear();
  const dayNameId = nowTime.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' });
  const dateFormattedId = nowTime.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' });
  const timeFormattedWib = nowTime.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit' }).replace('.', ':');

  const dayNameEn = nowTime.toLocaleDateString('en-US', { timeZone: 'Asia/Jakarta', weekday: 'long' });
  const dateFormattedEn = nowTime.toLocaleDateString('en-US', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' });
  const timeFormattedEn = nowTime.toLocaleTimeString('en-US', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const dayNameZh = nowTime.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'long' });
  const dateFormattedZh = nowTime.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric' });
  const timeFormattedZh = nowTime.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const isoUtcString = nowTime.toISOString();

  let timePromptBlock = '';
  if (language === 'zh') {
    timePromptBlock = `\n\n[当前实时时钟与年份 - 极重要规范]:
- 当前年份：${currentYear} 年（切勿视为 2024 年！时间动态递进，当前正是 ${currentYear} 年）。
- 星期与日期：${dayNameZh}，${dateFormattedZh}
- 时间：北京时间 ${timeFormattedZh} (Asia/Shanghai, UTC+8)
- UTC：${isoUtcString}
时序指引：
1. 所有时间与时事推理必须锚定在 ${dateFormattedZh}（${currentYear} 年）。严禁假设仍处于 2024 年！
2. 若用户询问当前年份、时间或日期，直接准确简答。
3. 若需获取最新新闻，在 [SEARCH_REQUEST: ...] 中带上 "${dateFormattedZh}"。`;
  } else if (language === 'id') {
    timePromptBlock = `\n\n[WAKTU REAL-TIME & TAHUN SEKARANG - SANGAT KRUSIAL]:
- TAHUN SAAT INI: ${currentYear} (BUKAN 2024!). Waktu berjalan dinamis dan saat ini adalah tahun ${currentYear}.
- HARI & TANGGAL: ${dayNameId}, ${dateFormattedId}
- JAM: ${timeFormattedWib} WIB (Waktu Indonesia Barat, Asia/Jakarta)
- UTC: ${isoUtcString}
PANDUAN WAKTU & KRONOLOGI MUTLAK:
1. Anda WAJIB berpedoman pada waktu sekarang (${dateFormattedId}, Tahun ${currentYear}). DILARANG KERAS mengira atau berasumsi bahwa sekarang masih tahun 2024 atau tahun lain di masa lalu!
2. Jika pengguna menanyakan tahun berapa sekarang, jam berapa, hari apa, atau tanggal berapa hari ini, jawab LANGSUNG, AKURAT, dan SINGKAT menggunakan data waktu di atas (contoh: "Sekarang tahun ${currentYear}, hari ${dayNameId}, ${dateFormattedId} pukul ${timeFormattedWib} WIB."). DILARANG KERAS menolak atau mengatakan tidak tahu waktu!
3. Untuk pertanyaan informasi/berita terbaru atau terkini, gunakan kata kunci pencarian singkat dan efektif (2-5 kata, contoh: [SEARCH_REQUEST: karhutla terbaru Indonesia]). Tag alarm di akhir respon jika diminta: [REMINDER_REQUEST: {"title":"Judul", "datetime":"ISO_8601_UTC", "type":"reminder"}]`;
  } else {
    timePromptBlock = `\n\n[CURRENT REAL-TIME CLOCK & YEAR - MANDATORY]:
- CURRENT YEAR: ${currentYear} (NOT 2024!). Time is dynamic and the current year is ${currentYear}.
- DAY & DATE: ${dayNameEn}, ${dateFormattedEn}
- TIME: ${timeFormattedEn} WIB (Asia/Jakarta, UTC+7)
- UTC: ${isoUtcString}
CHRONOLOGICAL GUIDELINE:
1. You MUST anchor all temporal awareness to the current date and year (${dateFormattedEn}, Year ${currentYear}). NEVER assume it is 2024 or in the past!
2. If asked for the current year, time, day, or date, answer DIRECTLY, ACCURATELY, and CONCISELY using the data above.
3. For latest news/recent updates, use concise and natural search keywords (2-5 words) in [SEARCH_REQUEST: ...]. Tag reminder at end if requested: [REMINDER_REQUEST: {"title":"Title", "datetime":"ISO_8601_UTC", "type":"reminder"}]`;
  }

  const cleanCurrentMsg = typeof currentMessage === 'string' ? currentMessage : '';
  const searchMatch = cleanCurrentMsg.match(/Pertanyaan Pengguna:\s*"([^"]+)"/i);
  const effectiveQuery = searchMatch ? searchMatch[1] : cleanCurrentMsg;
  const isExplicitTopicSwitch = EXPLICIT_TOPIC_SWITCH_REGEX.test(effectiveQuery);

  const topicSwitchBlock = isExplicitTopicSwitch ? (language === 'id'
    ? '\n\n[PERHATIAN SISTEM - PERGANTIAN TOPIK EKSPLISIT]:\nPengguna telah meminta berganti topik atau membahas hal baru. ABAIKAN seluruh riwayat dan konteks percakapan lama sebelumnya. Jawab 100% fokus murni hanya pada pertanyaan/topik baru ini tanpa mengaitkan ke obrolan lama.'
    : '\n\n[SYSTEM NOTICE - EXPLICIT TOPIC SWITCH]:\nThe user has requested to change topics or discuss something new. IGNORE all previous conversation history and focus 100% exclusively on this new topic.')
    : '';

  if (isSearchConclusion) {
    let finalPrompt = SEARCH_SYNTHESIS_SYSTEM_PROMPTS[language] || SEARCH_SYNTHESIS_SYSTEM_PROMPTS.id;
    finalPrompt += timePromptBlock;
    finalPrompt += topicSwitchBlock;
    if (userName && userName.trim()) {
      finalPrompt += language === 'id'
        ? `\n\n[PENGGUNA]: ${userName.trim()}`
        : `\n\n[USER]: ${userName.trim()}`;
    }
    return finalPrompt;
  }

  const selectedPersonality = PERSONALITIES[personality] || PERSONALITIES[DEFAULT_PERSONALITY];
  const personalityBlock = selectedPersonality?.systemPromptAppend || '';
  const systemPrompt = SYSTEM_PROMPTS[language] || SYSTEM_PROMPTS.id;
  let finalPrompt = (personalityBlock ? (personalityBlock + '\n\n') : '') + systemPrompt;

  // Add username if provided
  if (userName && userName.trim()) {
    finalPrompt += language === 'id'
      ? `\n\n[PENGGUNA]: ${userName.trim()}`
      : `\n\n[USER]: ${userName.trim()}`;
  }

  finalPrompt += timePromptBlock;
  finalPrompt += topicSwitchBlock;
  // Load uploaded file content from memory for this conversation if available (capped to save tokens)
  if (currentConversationId) {
    try {
      const fileMemories = memoryService.memories.filter(
        m => m.conversationId === currentConversationId && m.type === 'file_content'
      );
      fileMemories.forEach(mem => {
        const snippet = (mem.content || '').substring(0, 350);
        finalPrompt += language === 'id'
          ? `\n\n[DOKUMEN]:\n${snippet}\n---`
          : `\n\n[DOCUMENT]:\n${snippet}\n---`;
      });
    } catch (e) {
      console.warn('[grokApi] Failed to load file memories into prompt context:', e);
    }
  }

  // (Personality already applied at head of prompt)

  // Code rule
  finalPrompt += language === 'id'
    ? '\n\n[KODE]: Format kode dengan triple backticks markdown.'
    : '\n\n[CODE]: Format code with markdown triple backticks.';

  return finalPrompt;
};
const RETRY_CONFIG = {
  maxRetries: 0, // DISABLED: ChatBot handles retry logic - do NOT retry here to prevent token waste
  maxTotalTimeMs: 120 * 1000, // 120 second global timeout for entire operation
  initialDelayMs: 250,
  maxDelayMs: 2000, // Short backoff for responsive retry behavior
  backoffMultiplier: 1.5,
};

// Timeout configuration
const TIMEOUT_CONFIG = {
  fetchTimeoutMs: 90000, // 90 seconds for initial fetch (AI may take time to start responding)
  streamReadTimeoutMs: 150000, // 150 seconds for stream reading (long answers need more time)
  connectionIdleTimeoutMs: 45000, // 45 seconds of no data = timeout (generous for slow connections)
};

// Exponential backoff retry helper
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const calculateBackoffDelay = (retryCount, initialDelay = RETRY_CONFIG.initialDelayMs, multiplier = RETRY_CONFIG.backoffMultiplier) => {
  const delay = initialDelay * Math.pow(multiplier, retryCount);
  const jitter = Math.random() * delay * 0.1; // Add 10% jitter to prevent thundering herd
  return Math.min(delay + jitter, RETRY_CONFIG.maxDelayMs);
};

const mergeAbortSignals = (signalA, signalB) => {
  const controller = new AbortController();
  const onAbort = () => controller.abort();

  if (signalA) signalA.addEventListener('abort', onAbort);
  if (signalB) signalB.addEventListener('abort', onAbort);

  controller.signal.addEventListener('abort', () => {
    if (signalA) signalA.removeEventListener('abort', onAbort);
    if (signalB) signalB.removeEventListener('abort', onAbort);
  });

  return controller.signal;
};

// Fetch with timeout using AbortController so the request is actually canceled
const fetchWithTimeout = async (url, options = {}, timeoutMs) => {
  const timeoutController = new AbortController();
  const signal = options.signal
    ? mergeAbortSignals(options.signal, timeoutController.signal)
    : timeoutController.signal;

  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);

  try {
    return await fetch(url, { ...options, signal });
  } catch (error) {
    if (error.name === 'AbortError') {
      if (timeoutController.signal.aborted) {
        throw new Error(`TIMEOUT_ERROR: Request timed out after ${timeoutMs}ms`);
      }
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
};

const marketQueryRegex = /\bekonomi\b|ekonomi hari ini|ekonomi terkini|ekonomi global|pasar hari ini|market hari ini|saham|market|stock|inflasi|suku bunga|cpi|gdp|emas|gold|oil|minyak|forex|bitcoin|ethereum|crypto|btc|eth|usdt|altcoin|doge|ripple|cardano|solana|coin|koin|harga emas|harga minyak|harga saham|harga bitcoin|price|dollar|usd|nilai tukar|exchange rate|rate hari ini/i;

// Helper function untuk menentukan apakah harus pakai backend proxy
// SELALU gunakan backend proxy agar semua request tercatat dan diproses oleh server cloudflare
const shouldUseBackendProxy = (isAuthenticated, isGuest, message = '', hasImages = false) => {
  return true;
};

/**
 * Smart Chunked Context Memory System (Remember 20+ Chats with Strict Token Economy)
 * 
 * Strategically compresses past conversation turns into 3 intelligent tiers:
 * - Tier 1 (Most Recent 4 messages / 2 turns): Full fidelity (up to 1,200 chars) for immediate conversational precision.
 * - Tier 2 (Intermediate 8 messages, 5 to 12 from end): Smart chunked condensation (up to 300 chars user / 250 chars bot),
 *   collapsing excessive code dumps into [Kode diringkas].
 * - Tier 3 (Older History, 13 to 24+ messages from end): Ultra-compact context points (up to 140 chars user / 120 chars bot),
 *   allowing the model to remember topics from 20+ chats ago with negligible token overhead (~150-250 tokens total).
 */
export const sanitizeAndFormatHistory = (conversationHistory = [], currentMessage = '') => {
  const result = [];
  if (!Array.isArray(conversationHistory)) return result;

  // Check if current user message indicates an explicit topic switch
  const rawMsg = typeof currentMessage === 'string' ? currentMessage : '';
  const searchMatch = rawMsg.match(/Pertanyaan Pengguna:\s*"([^"]+)"/i);
  const effectiveQuery = searchMatch ? searchMatch[1] : rawMsg;

  if (EXPLICIT_TOPIC_SWITCH_REGEX.test(effectiveQuery)) {
    console.log('[grokApi] 🔄 Explicit topic switch detected! Clearing past history so AI focuses 100% on new topic.');
    return [];
  }

  // Filter out system messages, search bubbles, and empty messages
  const cleanList = conversationHistory.filter(msg => {
    if (!msg || msg.sender === 'system' || msg.isSearching) return false;
    const text = (typeof msg.fullPrompt === 'string' && msg.fullPrompt.trim())
      ? msg.fullPrompt.trim()
      : (typeof msg.text === 'string' ? msg.text.trim() : (typeof msg.content === 'string' ? msg.content.trim() : ''));
    return Boolean(text);
  });

  // Keep up to 24 previous messages (enables remembering 20+ conversation turns)
  const candidateHistory = cleanList.slice(-24);
  const totalCount = candidateHistory.length;

  for (let i = 0; i < totalCount; i++) {
    const msg = candidateHistory[i];
    const role = (msg.sender === 'user' || msg.role === 'user') ? 'user' : 'assistant';
    let text = (typeof msg.fullPrompt === 'string' && msg.fullPrompt.trim())
      ? msg.fullPrompt.trim()
      : (typeof msg.text === 'string' ? msg.text.trim() : (typeof msg.content === 'string' ? msg.content.trim() : ''));

    // Normalize excessive newlines
    text = text.replace(/\n{3,}/g, '\n\n').trim();

    // Distance from the most recent message (0 = most recent, 23 = oldest)
    const ageFromEnd = totalCount - 1 - i;

    // Skip if identical to currentMessage on the very last turn
    if (ageFromEnd === 0 && role === 'user' && text === (currentMessage || '').trim()) {
      continue;
    }

    // Smart Chunking & Token Compression Tiers:
    if (ageFromEnd < 4) {
      // Tier 1 (Most Recent 4 messages): High fidelity
      if (text.length > 1200) {
        text = text.substring(0, 1200) + '...';
      }
    } else if (ageFromEnd < 12) {
      // Tier 2 (Intermediate 8 messages): Smart condensation
      const maxLen = role === 'user' ? 320 : 260;
      if (text.length > maxLen) {
        // Compress large code blocks to compact tokens to save massive token budget
        text = text.replace(/```[a-z]*\n[\s\S]*?\n```/g, '[Kode diringkas]');
        if (text.length > maxLen) {
          text = text.substring(0, maxLen) + '...';
        }
      }
    } else {
      // Tier 3 (Older messages up to 24+): Ultra-compact memory points
      const maxLen = role === 'user' ? 150 : 130;
      text = text.replace(/```[a-z]*\n[\s\S]*?\n```/g, '[Kode]');
      if (text.length > maxLen) {
        text = text.substring(0, maxLen) + '...';
      }
    }

    result.push({ role, content: text });
  }

  // Ensure alternating roles and merge any consecutive same-role messages
  const alternating = [];
  for (const m of result) {
    if (alternating.length > 0 && alternating[alternating.length - 1].role === m.role) {
      alternating[alternating.length - 1].content += `\n${m.content}`;
    } else {
      alternating.push({ ...m });
    }
  }

  // If the last item in history is a 'user' message, remove it because we'll append the final user message
  if (alternating.length > 0 && alternating[alternating.length - 1].role === 'user') {
    alternating.pop();
  }

  return alternating;
};

// Shared payload builder for both direct /api/chat and resilient background jobs (/api/chat/jobs/start)
export const buildBackendChatPayload = ({
  message,
  conversationHistory = [],
  language = 'id',
  personality = DEFAULT_PERSONALITY,
  deepernovaModel = 'qwen2.5-vl-72b',
  userName = '',
  sessionMessageCount = 0,
  uploadedImages = [],
  globalMemory = '',
  conversationId = null,
  isGuest = true,
  enableReasoning = false,
  enableWebSearch = true,
  isPrivateMode = false
}) => {
  const isPrivateSession = Boolean(isPrivateMode || String(conversationId || '').startsWith('private_'));
  const systemHistoryMsg = conversationHistory.find(msg => msg.sender === 'system');
  const systemHistoryText = systemHistoryMsg ? systemHistoryMsg.text : '';

  const isSearchConclusion = typeof message === 'string' && (
    message.includes('HASIL PENCARIAN WEB') ||
    message.includes('HASIL PENCARIAN & BERITA') ||
    message.includes('RINGKASAN HASIL PENCARIAN') ||
    message.includes('RINGKASAN AI GOOGLE') ||
    message.includes('WEB SEARCH RESULTS') ||
    message.includes('[INSTRUKSI SISTEM:')
  );

  const effectiveHistory = isSearchConclusion
    ? []
    : (Array.isArray(conversationHistory)
      ? conversationHistory.filter(msg => msg && !msg.isSearching && (msg.text || msg.content || msg.fullPrompt))
      : []);

  const contextMessages = sanitizeAndFormatHistory(effectiveHistory, message);

  const nowTime = new Date();
  const formattedTodayId = nowTime.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  const formattedTodayEn = nowTime.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });

  let userMessageContent;
  const safeUploadedImages = isSearchConclusion ? [] : (Array.isArray(uploadedImages) ? uploadedImages : []);
  const validImageUrls = safeUploadedImages.map(getValidVisionImageUrl).filter(Boolean);

  const cleanTextMessage = typeof message === 'string' ? message.trim() : (message || '');

  if (validImageUrls.length > 0) {
    console.log(`📸 Backend proxy vision mode: sending ${validImageUrls.length} image(s)`);
    userMessageContent = [
      { type: 'text', text: cleanTextMessage },
      ...validImageUrls.map(imgUrl => ({
        type: 'image_url',
        image_url: { url: imgUrl }
      }))
    ];
  } else {
    userMessageContent = cleanTextMessage;
  }

  const normalizedRequestModel = normalizeDeepernovaModel(deepernovaModel || 'qwen2.5-vl-72b');
  const mLower = normalizedRequestModel.toLowerCase();
  const isGrok46Model = false;
  const isFlashModel = Boolean(normalizedRequestModel);

  const privateCandidBlock = isPrivateSession
    ? (language === 'id'
      ? '\n\n[MODE OBROLAN PRIVAT]: Sesi ini sementara dan terisolasi penuh dari riwayat/memori pengguna. Jawablah secara jujur, blak-blakan, lugas, langsung ke inti, objektif, dan tanpa basa-basi atau menggurui untuk diskusi terbuka yang aman dan wajar, sambil tetap mematuhi prinsip keselamatan terhadap konten berbahaya atau ilegal.'
      : '\n\n[PRIVATE CHAT MODE]: This session is ephemeral and completely isolated from saved history/memory. Respond candidly, directly, objectively, and without preachy lecturing or unnecessary filler for benign/open discussions, while upholding safety principles against harmful or illegal content.')
    : '';

  let systemPromptContent;
  let finalMessages;

  if (isFlashModel) {
    let memoryBlock = '';
    if (!isPrivateSession) {
      if (memoryService && typeof memoryService.getActiveMemoryProfile === 'function') {
        try {
          memoryBlock = memoryService.getActiveMemoryProfile(language, 6);
        } catch (e) { }
      }
      if (!memoryBlock && globalMemory) {
        memoryBlock = '\n\n[MEMORI GLOBAL PENGGUNA]:\n' + globalMemory;
      }
    }

    const timeInfo = language === 'id'
      ? `[WAKTU REAL-TIME SEKARANG]: Tahun ${nowTime.getFullYear()}, ${nowTime.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' })}, ${formattedTodayId}.`
      : `[CURRENT REAL-TIME CLOCK]: Year ${nowTime.getFullYear()}, ${nowTime.toLocaleDateString('en-US', { timeZone: 'Asia/Jakarta', weekday: 'long' })}, ${formattedTodayEn}.`;

    const searchInstruction = (!enableWebSearch || isSearchConclusion) ? '' : (language === 'id'
      ? '\n\n🔴 KEPUTUSAN PENCARIAN WEB OTONOM (ANTI-HALUSINASI MUTLAK):\n' +
      '- Kamu terhubung langsung ke DeeperNova Search Engine & Live Web Crawler.\n' +
      '- ATURAN MUTLAK:\n' +
      '  * DILARANG KERAS mengarang angka, tanggal, harga, persentase, nama pejabat, nomor pasal/regulasi, URL, atau kejadian dari hafalan yang bisa saja usang atau salah (HALUSINASI DILARANG KERAS)!\n' +
      '  * DILARANG menjawab "Saya tidak tahu", "Maaf informasi saya terbatas", atau "Silakan cek situs resmi".\n' +
      '  * Kapan pun user menanyakan fakta dunia nyata, berita, peristiwa terkini, harga, kurs, tokoh, aturan/UU, perbandingan produk, jadwal, atau fakta yang butuh verifikasi: WAJIB keluarkan HANYA baris pertama [SEARCH_REQUEST: <topik spesifik 2-6 kata>] (contoh: `[SEARCH_REQUEST: berita kebakaran hutan terbaru 2026]`) lalu LANGSUNG BERHENTI setelah `]`.\n' +
      '  * JAWAB LANGSUNG TANPA FLAG HANYA jika pertanyaan berupa sapaan, matematika murni, menulis/debug kode mandiri, terjemahan, atau konsep dasar yang 100% statis dan pasti.'
      : '\n\n🔴 AUTONOMOUS WEB SEARCH DECISION (STRICT ANTI-HALLUCINATION):\n' +
      '- You are directly connected to DeeperNova Search Engine & Live Web Crawler.\n' +
      '- MANDATORY RULE:\n' +
      '  * STRICTLY FORBIDDEN to fabricate numbers, dates, prices, statistics, current officials, laws, URLs, or events from memory.\n' +
      '  * STRICTLY FORBIDDEN to reply "I don\'t know", "My knowledge is limited", or "Please check official sites".\n' +
      '  * Whenever the user asks about real-world facts, news, prices, people, rules, product comparisons, schedules, or anything uncertain: output ONLY [SEARCH_REQUEST: <2-6 specific topic keywords>] on line 1 (e.g. `[SEARCH_REQUEST: forest fire news 2026]`) and STOP IMMEDIATELY after `]`.\n' +
      '  * ANSWER DIRECTLY WITHOUT SEARCH ONLY for greetings, pure math, standalone code/debugging, translation, or 100% static fundamental concepts.'
    );

    const visionInstruction = validImageUrls.length > 0
      ? (language === 'id'
        ? '\n\nKEMAMPUAN VISION (MUTLAK):\n' +
        '- Pengguna telah melampirkan gambar. Kamu memiliki kemampuan visual dan analisis gambar secara penuh.\n' +
        '- Analisis dan jelaskan gambar tersebut secara akurat, detail, dan langsung sesuai pertanyaan pengguna.\n' +
        '- DILARANG KERAS mengatakan bahwa kamu tidak bisa melihat gambar atau meminta pengguna mengunggah ulang!'
        : '\n\nVISION CAPABILITY (MANDATORY):\n' +
        '- The user has attached image(s). You have full visual perception.\n' +
        '- Thoroughly and accurately analyze and describe the image according to user inquiry.\n' +
        '- NEVER claim you cannot see images or ask to re-upload!')
      : '';

    const HONEST_MODEL_LABELS = {
      'deepernova-altern': 'model Altern dari DeeperNova',
      'qwen2.5-vl-72b': 'Qwen 2.5 VL 72B',
      'nemotron-3-ultra-550b': 'NVIDIA Nemotron 3 Ultra 550B',
      'nemotron-3.5-lightning': 'NVIDIA Nemotron 3.5 Lightning',
      'north-mini-code': 'Cohere North Mini Code',
      'free-router': 'FreeRouter Auto (FreeLLM)',
      'nemotron-3.5-super-vl': 'NVIDIA Nemotron 3.5 Super VL',
      'llama-3.3-70b': 'Meta Llama 3.3 70B Turbo',
      'mistral-small-3.2-24b': 'Mistral Small 3.2 24B',
      'llm7-turbo': 'Turbo Peak Flash',
      'nemotron-3-nano-omni-reasoning': 'NVIDIA Nemotron 3 Nano Omni 30B',
      'qwen3.8-27b': 'Qwen 3.8 27B',
      'gpt-oss-120b': 'OpenAI GPT-OSS 120B'
    };
    const modelNameLabel = HONEST_MODEL_LABELS[mLower] || normalizedRequestModel || 'Qwen 2.5 VL 72B';

    const activePersonalityKey = (personality || DEFAULT_PERSONALITY).toLowerCase();
    const activePersonalityObj = PERSONALITIES[activePersonalityKey] || PERSONALITIES[DEFAULT_PERSONALITY] || PERSONALITIES.friendly;
    const personalitySystemAppend = activePersonalityObj?.systemPromptAppend || '';

    if (isSearchConclusion) {
      systemPromptContent =
        `Kamu adalah asisten AI yang berjalan pada model ${modelNameLabel} melalui platform DeeperNova AI.\n` +
        `${personalitySystemAppend}\n\n` +
        timeInfo + '\n' +
        `TRANSPARANSI MODEL: Jika ditanya model apa yang berjalan, jawablah dengan jujur bahwa kamu menggunakan model ${modelNameLabel}.\n` +
        'ATURAN UTAMA GAYA KOMUNIKASI:\n' +
        '1. SESUAIKAN GAYA DENGAN KEPRIBADIAN AKTIF (MUTLAK): Kamu WAJIB berbicara 100% mengikuti [ARAHAN KEPRIBADIAN MUTLAK] di atas.\n' +
        '2. FOKUS UTAMA PADA TOPIK SAAT INI (MUTLAK): Jawab tuntas topik ini tanpa mengaitkan percakapan lama yang tidak relevan.\n' +
        visionInstruction +
        privateCandidBlock +
        (!enableReasoning && !isGrok46Model ? '\n[MODE PENALARAN: NONAKTIF]: Langsung berikan jawaban to-the-point.' : '\n[MODE PENALARAN: AKTIF]: Berikan penalaran mendalam.') +
        (userName ? ('\n[NAMA PENGGUNA]: ' + userName) : '') +
        (memoryBlock ? ('\n' + memoryBlock) : '');
    } else {
      systemPromptContent =
        `Kamu adalah asisten AI cerdas yang berjalan pada model ${modelNameLabel} melalui platform DeeperNova AI.\n` +
        `${personalitySystemAppend}\n\n` +
        timeInfo + '\n' +
        `TRANSPARANSI MODEL: Jika ditanya model apa yang sedang kamu gunakan, jawablah jujur sesuai model aktif (${modelNameLabel}).\n` +
        'ATURAN SIKAP & GAYA KOMUNIKASI (MUTLAK):\n' +
        '1. SESUAIKAN GAYA DENGAN KEPRIBADIAN AKTIF (MUTLAK): Kamu WAJIB berbicara 100% mengikuti [ARAHAN KEPRIBADIAN MUTLAK] di atas. Jika Casual, bicaralah santai mengalir (gunakan panggilan luwes aku-kamu, santai, asyik, jangan kaku atau baku seperti buku pelajaran). Jika Friendly, bicaralah hangat, bersahabat, santun luwes. Jika Formal, bicaralah resmi dan profesional. Jika Witty, selipkan kecerdasan dan humor. Jika Cute, gunakan ekspresi imut, ceria, dan penuh energi.\n' +
        '2. NATURAL & TIDAK BERTELE-TELE: Untuk sapaan singkat atau pertanyaan simpel, jawab dengan padat, alami, dan sesuai gaya kepribadian (1-3 kalimat). Untuk penjelasan mendalam, tutorial, atau coding, berikan jawaban komprehensif, terstruktur rapi, dan tuntas.\n' +
        '3. KESINAMBUNGAN KONTEKS OBROLAN (WAJIB): Kamu MEMILIKI riwayat percakapan lengkap di sesi ini (termasuk 2, 5, hingga 15+ chat sebelumnya). Hubungkan pertanyaan lanjutan secara mulus dan akurat dengan pembahasan sebelumnya! Hanya abaikan topik lama jika pengguna secara jelas pindah ke topik baru yang tidak berkaitan.\n' +
        searchInstruction +
        visionInstruction +
        privateCandidBlock +
        (!enableReasoning && !isGrok46Model ? '\n[MODE PENALARAN: NONAKTIF]: Langsung berikan jawaban to-the-point tanpa proses penalaran bertele-tele.' : '\n[MODE PENALARAN: AKTIF]: Berikan penalaran mendalam langkah demi langkah sebelum menyimpulkan jawaban.') +
        (userName ? ('\n[NAMA PENGGUNA]: ' + userName) : '') +
        (memoryBlock ? ('\n' + memoryBlock) : '');
    }

    const rawHistory = Array.isArray(conversationHistory) ? conversationHistory : [];
    let pastTurns = [];
    if (rawHistory.length > 0) {
      const lastItem = rawHistory[rawHistory.length - 1];
      const isLastItemUser = (lastItem.sender === 'user' || lastItem.role === 'user');
      const historyPool = isLastItemUser ? rawHistory.slice(0, -1) : rawHistory;

      pastTurns = historyPool
        .filter(m => m && !m.isSearching && (m.text || m.content || m.subAgentData?.finalAnswer))
        .filter(m => {
          const txt = (m.text || m.content || m.subAgentData?.finalAnswer || '').trim();
          return !/^\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):/i.test(txt);
        })
        .map(m => ({
          role: (m.role === 'user' || m.sender === 'user') ? 'user' : 'assistant',
          content: (m.text || m.content || m.subAgentData?.finalAnswer || '').trim()
        }))
        .filter(m => m.content.length > 0);
    }

    const cleanPastTurns = [];
    for (const turn of pastTurns) {
      if (cleanPastTurns.length > 0 && cleanPastTurns[cleanPastTurns.length - 1].role === turn.role) {
        cleanPastTurns[cleanPastTurns.length - 1].content += '\n' + turn.content;
      } else {
        cleanPastTurns.push({ ...turn });
      }
    }

    const activeTurns = isSearchConclusion ? [] : cleanPastTurns.slice(-30);
    finalMessages = [
      { role: 'system', content: systemPromptContent },
      ...activeTurns,
      { role: 'user', content: userMessageContent }
    ];
  } else {
    systemPromptContent = buildContextualPrompt(conversationHistory, language, message, null, personality, userName, sessionMessageCount, isPrivateSession ? '' : globalMemory) + (!isSearchConclusion && systemHistoryText ? `\n\n${systemHistoryText}` : '') + (isPrivateSession ? privateCandidBlock : '');
    finalMessages = [
      { role: 'system', content: systemPromptContent },
      ...contextMessages,
      { role: 'user', content: userMessageContent }
    ];
  }

  return {
    model: normalizedRequestModel,
    messages: finalMessages,
    uploadedImages: validImageUrls,
    enableReasoning: Boolean(enableReasoning || isGrok46Model),
    temperature: isFlashModel ? 0.35 : 0.5,
    max_tokens: isFlashModel ? 4096 : 512,
    presence_penalty: isFlashModel ? 0.1 : 0.2,
    frequency_penalty: isFlashModel ? 0.2 : 0.3,
    isPrivateSession
  };
};

// Function untuk call backend proxy
const sendMessageViaBackend = async (message, conversationHistory = [], language = 'id', personality = DEFAULT_PERSONALITY, abortController = null, deepernovaModel = 'qwen2.5-vl-72b', userName = '', sessionMessageCount = 0, uploadedImages = [], globalMemory = '', conversationId = null, isGuest = true, enableReasoning = false, enableWebSearch = true, isPrivateMode = false) => {
  try {
    const apiBaseUrl = API_BASE_URL;
    const built = buildBackendChatPayload({
      message,
      conversationHistory,
      language,
      personality,
      deepernovaModel,
      userName,
      sessionMessageCount,
      uploadedImages,
      globalMemory,
      conversationId,
      isGuest,
      enableReasoning,
      enableWebSearch,
      isPrivateMode
    });

    const MAX_RETRIES = 2;
    let response = null;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        const deviceId = getDeviceId();
        response = await fetchWithTimeout(
          `${apiBaseUrl}/api/chat`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-device-id': deviceId,
            },
            credentials: isGuest ? 'omit' : 'include',
            signal: abortController?.signal,
            body: JSON.stringify({
              model: built.model,
              sessionId: conversationId || null,
              conversationId: conversationId || null,
              deviceId,
              language: language || (typeof localStorage !== 'undefined' ? localStorage.getItem('deepernova_language') : null) || 'id',
              personality: personality || 'mentor',
              messages: built.messages,
              uploadedImages: built.uploadedImages,
              enableReasoning: built.enableReasoning,
              temperature: built.temperature,
              max_tokens: built.max_tokens,
              presence_penalty: built.presence_penalty,
              frequency_penalty: built.frequency_penalty,
              stream: true,
              stream_options: { include_usage: true },
            }),
          },
          TIMEOUT_CONFIG.fetchTimeoutMs
        );
        if (!response.ok) {
          let parsedErrMsg = '';
          try {
            const errJson = await response.json();
            if (errJson.isTokenLimitError) {
              const limitErr = new Error(errJson.error || `API Error: ${response.status}`);
              limitErr.isTokenLimitError = true;
              limitErr.resetTime = errJson.resetTime || null;
              limitErr.usedTokens = errJson.usedTokens || 2000000;
              throw limitErr;
            }
            if (errJson.error) {
              parsedErrMsg = errJson.error;
            }
          } catch (e) {
            if (e.isTokenLimitError) throw e;
          }
          if (response.status >= 500 && attempt < MAX_RETRIES) {
            const delay = (attempt + 1) * 1500;
            console.warn(`[grokApi] ⚠️ Server status ${response.status}. Reconnecting in ${delay}ms...`);
            await new Promise(r => setTimeout(r, delay));
            continue;
          }
          throw new Error(parsedErrMsg || `API Error: ${response.status} ${response.statusText}`);
        }
        break;
      } catch (err) {
        if (err.name === 'AbortError' || err.isTokenLimitError) throw err;
        if (attempt < MAX_RETRIES) {
          const delay = (attempt + 1) * 1500;
          console.warn(`[grokApi] ⚠️ Network / gateway issue (${err.message}). Auto-reconnecting in ${delay}ms (attempt ${attempt + 1}/${MAX_RETRIES})...`);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        throw err;
      }
    }

    // Check if response is JSON (automation) or streaming
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      // This is a non-streaming JSON response (likely automation)
      // Create a synthetic streaming response for compatibility
      const jsonData = await response.json();

      if (jsonData.isAutomation) {
        // Build a stream-like response body with SSE format
        let streamContent = jsonData.aiResponse || jsonData.flowMessage || jsonData.message || '';

        // Add execution steps if available
        if (jsonData.executionSteps && Array.isArray(jsonData.executionSteps)) {
          streamContent += `\n\n📊 **Detailed Execution Flow**:\n`;
          streamContent += jsonData.executionSteps.map(step =>
            `  ${step.status} Step ${step.step}: ${step.action} → ${step.detail}`
          ).join('\n');
        }

        // Embed download metadata if available
        if (jsonData.downloadUrl && jsonData.fileName) {
          streamContent = `[FILE_DOWNLOAD_START:${jsonData.downloadUrl}:${jsonData.fileName}]\n\n${streamContent}\n\n[FILE_DOWNLOAD_END]`;
        }

        const responseText = new TextEncoder().encode(
          `data: ${JSON.stringify({ choices: [{ delta: { content: streamContent } }] })}\ndata: [DONE]\n`
        );

        // Create a mock stream response
        return {
          ok: true,
          headers: { get: () => 'text/event-stream' },
          body: {
            getReader: () => {
              let sent = false;
              return {
                read: async () => {
                  if (!sent) {
                    sent = true;
                    return { done: false, value: responseText };
                  }
                  return { done: true };
                },
                releaseLock: () => { },
                cancel: () => { }
              };
            }
          }
        };
      }
    }

    return response;
  } catch (error) {
    console.error('[Backend proxy error]:', error);
    throw error;
  }
};

export const appendToGlobalMemory = async (newQuestion, isAuthenticated, isGuest) => {
  // Auto-recording of every user question into memory is disabled to keep memory clean and prevent hallucinations.
  return;
};

export const sendMessageToGrok = async (message, conversationHistory = [], language = 'id', conversationId = null, personality = DEFAULT_PERSONALITY, abortController = null, deepernovaModel = 'qwen2.5-vl-72b', isAuthenticated = false, isGuest = true, userName = '', sessionMessageCount = 0, uploadedImages = [], enableReasoning = false, enableWebSearch = true, isPrivateMode = false) => {
  let lastError = null;
  const operationStartTime = Date.now();
  const isPrivateSession = Boolean(isPrivateMode || String(conversationId || '').startsWith('private_'));

  // Non-blocking auto-record user question in global memory (strictly disabled in Private Chat)
  let globalMemory = '';
  if (!isPrivateSession) {
    appendToGlobalMemory(message, isAuthenticated, isGuest).catch(() => { });

    // Instant synchronous memory access from local storage
    try {
      globalMemory = localStorage.getItem('guest_global_memory') || '';
    } catch (e) { }

    // Background non-blocking RAG index load
    ragService.tryLoadRemoteIndex().catch(() => { });
  }

  const safeUploadedImages = Array.isArray(uploadedImages) ? uploadedImages : [];
  const hasImages = safeUploadedImages.length > 0;
  const effectiveDeepernovaModel = resolveModelForRequest(deepernovaModel, hasImages);
  const resolvedModel = getFreeLlmModel(effectiveDeepernovaModel, hasImages);

  const systemHistoryMsg = conversationHistory.find(msg => msg.sender === 'system');
  const systemHistoryText = systemHistoryMsg ? systemHistoryMsg.text : '';

  const isDirectSearchConclusion = typeof message === 'string' && (
    message.includes('HASIL PENCARIAN WEB') ||
    message.includes('RINGKASAN HASIL PENCARIAN') ||
    message.includes('RINGKASAN AI GOOGLE') ||
    message.includes('WEB SEARCH RESULTS')
  );

  // Keep the conversation history so search conclusions remain connected to the conversational context
  const effectiveHistory = Array.isArray(conversationHistory)
    ? conversationHistory.filter(msg => msg && !msg.isSearching && (msg.text || msg.content || msg.fullPrompt))
    : [];

  // Clean and sanitize history so there are no empty messages or duplicate consecutive user turns
  const contextMessages = sanitizeAndFormatHistory(effectiveHistory, message);

  // Build user message content
  let userContent;

  // Direct search reminder removed — smart search rules are already in the system prompt.
  // Duplicate reminders were causing over-searching behavior.
  const directSearchReminder = '';

  const formatInstructions = isDirectSearchConclusion ? '' : ((language === 'id'
    ? `\n\n[FORMAT PENTING]: Jika ada lebih dari 1 poin/item, WAJIB pisahkan dengan newline (enter) kosong antara setiap poin. Jangan tulis semua dalam 1 blok paragraf.`
    : `\n\n[FORMAT IMPORTANT]: If there are multiple points/items, MUST separate each with a blank newline. Don't write everything in 1 paragraph.`) + directSearchReminder);

  const validDirectImageUrls = safeUploadedImages.map(getValidVisionImageUrl).filter(Boolean);
  const localMemoryContext = (isDirectSearchConclusion || isPrivateSession) ? '' : getLocalMemoryContext(message, language, conversationId, sessionMessageCount);

  if (validDirectImageUrls.length > 0) {
    userContent = [
      { type: 'text', text: `${message}${formatInstructions}${localMemoryContext}` },
      ...validDirectImageUrls.map(imgUrl => ({
        type: 'image_url',
        image_url: {
          url: imgUrl,
          detail: 'high'
        }
      }))
    ];
  } else {
    userContent = `${message}${formatInstructions}${localMemoryContext}`;
  }

  // 🚀 ALL REQUESTS ROUTED TO FREELLM GATEWAY VIA BACKEND PROXY (ZERO LOCAL ENGINE)

  // 🚀 FALLBACK / CLOUD MODELS: Hit the backend server proxy (/api/chat)
  try {
    console.log('[GROK_API] 🚀 Routing chat to secure backend proxy:', `${API_BASE_URL}/api/chat`);
    return await sendMessageViaBackend(
      message,
      conversationHistory,
      language,
      personality,
      abortController,
      deepernovaModel ? normalizeDeepernovaModel(deepernovaModel) : 'qwen2.5-vl-72b',
      userName,
      sessionMessageCount,
      safeUploadedImages,
      globalMemory,
      conversationId,
      isGuest,
      enableReasoning,
      enableWebSearch,
      isPrivateSession
    );
  } catch (backendErr) {
    if (backendErr.name === 'AbortError') throw backendErr;
    console.error('[GROK_API] Backend proxy failed:', backendErr.message);
    throw backendErr;
  }
};

// ============================================================
// DEEPERNOVA AGENTIC AI
// ============================================================
// Routes directly to backend /api/chat with full streaming support.
// Keeps FreeLLM gateway credentials completely private on the server.
// ============================================================
export const sendAgenticMessage = async (messages, abortController = null, deepernovaModel = 'qwen2.5-vl-72b') => {
  const resolvedModel = normalizeDeepernovaModel(deepernovaModel || 'qwen2.5-vl-72b');
  console.log(`[AGENTIC] Routing agentic request to backend proxy: ${API_BASE_URL}/api/chat`);

  try {
    const deviceId = getDeviceId();
    const response = await fetchWithTimeout(
      `${API_BASE_URL}/api/chat`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
        },
        credentials: 'include',
        signal: abortController?.signal,
        body: JSON.stringify({
          message: messages[messages.length - 1]?.content || '',
          model: resolvedModel,
          deviceId,
          language: (typeof localStorage !== 'undefined' ? localStorage.getItem('deepernova_language') : null) || 'id',
          messages,
          temperature: 0.3,
          max_tokens: 1024,
          stream: true,
        }),
      },
      TIMEOUT_CONFIG.fetchTimeoutMs
    );

    if (response.ok) return response;
    const errText = await response.text();
    throw new Error(`Backend proxy error ${response.status}: ${errText}`);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error(`❌ Agentic AI tidak merespons. Pastikan server backend aktif. (${e.message})`);
  }
};

export const extractStreamingTextFromPayload = (payload) => {
  if (typeof payload === 'string') {
    return payload;
  }

  if (!payload || typeof payload !== 'object') {
    return '';
  }

  if (payload.error) {
    throw new Error(payload.error);
  }

  const content = payload.choices?.[0]?.delta?.content
    || payload.choices?.[0]?.delta?.reasoning_content
    || payload.choices?.[0]?.message?.content
    || payload.message?.content
    || '';

  if (typeof content === 'string') {
    return content;
  }

  if (Array.isArray(content)) {
    return content.join('');
  }

  return '';
};

// Helper function to process streaming response with timeout and connection monitoring
// Returns { fullText, usage } where usage contains prompt_tokens, completion_tokens, total_tokens
export const processStreamingResponse = async (response, onChunk, abortSignal = null) => {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let fullText = '';
  let buffer = ''; // Buffer untuk handle incomplete lines
  let rawData = '';
  let _lastDataReceivedTime = Date.now();
  let streamUsage = null; // Capture usage from the final SSE chunk
  let streamTimeout = null;
  let totalReasoningText = '';

  const splitForSmoothRendering = (text) => {
    if (!text) return [];
    const parts = [];
    let part = '';
    for (let i = 0; i < text.length; i++) {
      part += text[i];
      const nextChar = text[i + 1];
      if (
        part.length >= 4 ||
        nextChar === ' ' ||
        nextChar === '\n' ||
        nextChar === undefined
      ) {
        parts.push(part);
        part = '';
      }
    }
    if (part) parts.push(part);
    return parts;
  };

  // Helper to set connection idle timeout
  const resetIdleTimeout = () => {
    if (streamTimeout) clearTimeout(streamTimeout);
    streamTimeout = setTimeout(() => {
      reader.cancel('Connection idle timeout - no data received');
    }, TIMEOUT_CONFIG.connectionIdleTimeoutMs);
  };

  // Helper to clear the timeout
  const clearIdleTimeout = () => {
    if (streamTimeout) {
      clearTimeout(streamTimeout);
      streamTimeout = null;
    }
  };

  try {
    resetIdleTimeout(); // Start monitoring connection

    const readDeadline = Date.now() + TIMEOUT_CONFIG.streamReadTimeoutMs;

    let isStreamDone = false;
    while (true) {
      if (abortSignal?.aborted || isStreamDone) {
        clearIdleTimeout();
        break;
      }

      // Check for overall stream timeout
      if (Date.now() > readDeadline) {
        throw new Error('Stream reading timeout - took too long to complete');
      }

      const { done, value } = await reader.read();

      if (value) {
        _lastDataReceivedTime = Date.now();
        resetIdleTimeout(); // Reset idle timeout when we receive data
      }

      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      rawData += chunk;
      buffer += chunk;

      const lines = buffer.split(/\r?\n/);

      // Keep last line in buffer jika tidak lengkap (tidak ada \n di akhir)
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmedLine = line.trim();
        if (trimmedLine.startsWith('data: ')) {
          const data = trimmedLine.slice(6).trim();
          if (data === '[DONE]') {
            isStreamDone = true;
            break;
          }

          let parsed;
          let isJsonValid = false;
          try {
            parsed = JSON.parse(data);
            isJsonValid = true;
          } catch (e) {
            // Ignore parse errors for incomplete JSON - might complete in next chunk
            console.debug('JSON parse error (expected for streaming):', e.message);
          }

          if (isJsonValid && parsed) {
            if (parsed.error) {
              throw new Error(parsed.error);
            }
            // Capture usage from the final chunk (sent when stream_options.include_usage is true)
            if (parsed.usage) {
              streamUsage = parsed.usage;
            }
            const delta = parsed.choices?.[0]?.delta;
            const reasoningChunk = delta?.reasoning_content || delta?.reasoning;
            if (reasoningChunk) {
              totalReasoningText += reasoningChunk;
              await onChunk({ type: 'reasoning', content: reasoningChunk });
            }
            if (delta?.content) {
              let text = delta.content;

              // Handle models emitting <think> ... </think> tags in standard content stream
              if (text.includes('<think>')) {
                const parts = text.split('<think>');
                if (parts[0]) {
                  fullText += parts[0];
                  await onChunk({ type: 'content', content: parts[0] });
                }
                text = parts[1] || '';
                // Mark in reasoning mode
                reader._insideThink = true;
              }

              if (reader._insideThink) {
                if (text.includes('</think>')) {
                  const parts = text.split('</think>');
                  if (parts[0]) {
                    totalReasoningText += parts[0];
                    await onChunk({ type: 'reasoning', content: parts[0] });
                  }
                  reader._insideThink = false;
                  text = parts[1] || '';
                  if (text) {
                    fullText += text;
                    await onChunk({ type: 'content', content: text });
                  }
                } else if (text) {
                  totalReasoningText += text;
                  await onChunk({ type: 'reasoning', content: text });
                }
              } else if (text) {
                fullText += text;
                await onChunk({ type: 'content', content: text });
              }
            }
            if (parsed.choices?.[0]?.finish_reason) {
              // Signal stream finished for this choice
            }
          }
        }
      }
      if (isStreamDone) {
        clearIdleTimeout();
        break;
      }
    }

    // Process remaining buffer jika ada
    if (buffer.trim()) {
      const trimmedLine = buffer.trim();
      const data = trimmedLine.startsWith('data: ') ? trimmedLine.slice(6) : trimmedLine;

      if (data && data !== '[DONE]') {
        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta;
          if (delta?.reasoning_content) {
            const cleanReasoning = delta.reasoning_content;
            totalReasoningText += cleanReasoning;
            await onChunk({ type: 'reasoning', content: cleanReasoning });
          }
          if (delta?.content) {
            const cleanContent = delta.content;
            fullText += cleanContent;
            await onChunk({ type: 'content', content: cleanContent });
          }
        } catch (error) {
          if (data.trim() && !data.trim().startsWith('{')) {
            const fallbackText = data;
            fullText += fallbackText;
            await onChunk({ type: 'content', content: fallbackText });
          }
        }
      }
    }

    // GUARANTEE: NEVER FORGET TO RESPOND AFTER REASONING
    // If stream ended with reasoning text but empty answer content, auto-synthesize verified response!
    if (!fullText.trim()) {
      if (totalReasoningText.trim()) {
        console.warn('[GROK_API] ⚠️ Stream ended with reasoning but empty text content. Auto-synthesizing verified response...');
        const fallbackAns = extractResponseFromReasoning(totalReasoningText);
        if (fallbackAns) {
          fullText = fallbackAns;
          await onChunk({ type: 'content', content: fallbackAns });
        }
      } else {
        console.warn('[GROK_API] ⚠️ Stream ended completely empty. Generating guaranteed DeeperNova AI response...');
        const fallbackAns = generateInstantBoronResponse();
        fullText = fallbackAns;
        await onChunk({ type: 'content', content: fallbackAns });
      }
    }
  } catch (err) {
    clearIdleTimeout();

    if (abortSignal?.aborted && err.name === 'AbortError') {
      console.log('Stream reading aborted by user');
      return { fullText, usage: streamUsage, aborted: true };
    }

    // Re-throw with more context
    if (err.message.includes('timeout') || err.message.includes('idle')) {
      throw new Error(`Connection lost during streaming: ${err.message}`);
    }

    throw err;
  } finally {
    clearIdleTimeout();
    reader.releaseLock();
  }

  return { fullText, usage: streamUsage };
};

// ============================================================
// SERVER-SIDE BACKGROUND CHAT JOB CLIENT & RECOVERY SUBSCRIBER
// ============================================================

export const startServerChatJob = async ({
  message,
  conversationHistory = [],
  language = 'id',
  conversationId = null,
  personality = DEFAULT_PERSONALITY,
  deepernovaModel = 'qwen2.5-vl-72b',
  isGuest = true,
  userName = '',
  sessionMessageCount = 0,
  uploadedImages = [],
  enableReasoning = false,
  enableWebSearch = true,
  isPrivateMode = false,
  browserAgentMode = 'auto',
  userMessageId = null,
  assistantMessageId = null,
  userPrompt = '',
  searchQuery = null,
  abortController = null
}) => {
  const isPrivateSession = Boolean(isPrivateMode || String(conversationId || '').startsWith('private_'));
  let globalMemory = '';
  if (!isPrivateSession) {
    try {
      globalMemory = localStorage.getItem('guest_global_memory') || '';
    } catch (_) { }
  }

  const built = buildBackendChatPayload({
    message,
    conversationHistory,
    language,
    personality,
    deepernovaModel,
    userName,
    sessionMessageCount,
    uploadedImages,
    globalMemory,
    conversationId,
    isGuest,
    enableReasoning,
    enableWebSearch,
    isPrivateMode
  });

  const enrichedMessages = Array.isArray(built.messages)
    ? built.messages.map((m, idx) => {
      if (idx === 0 && m?.role === 'system' && typeof m.content === 'string') {
        const browserDir = browserAgentMode === 'on'
          ? '\n[PERAMBAN AGENT MODE: AKTIF WAJIB] Prioritaskan membaca halaman web penuh via [BROWSER_AGENT: topik/url] untuk pertanyaan pencarian/url.'
          : '';
        return {
          ...m,
          content: `${m.content}\n\n=== ZERO-URL & PROACTIVE AGENTIC POLICY ===\n- STRICTLY FORBIDDEN to type raw URLs (http:// or https:// or www.) in explanatory text; use concise [1], [2] markers and foto:1 image IDs.\n- You are a fully Agentic AI: proactively trigger [SUBAGENT_ORCHESTRATE: ...] for file/website/app/code/office document requests or [BROWSER_AGENT: ...] to deeply read web pages.${browserDir}`
        };
      }
      return m;
    })
    : built.messages;

  const deviceId = getDeviceId();
  const payload = {
    model: built.model,
    sessionId: conversationId || null,
    conversationId: conversationId || null,
    userMessageId: userMessageId || null,
    assistantMessageId: assistantMessageId || null,
    userPrompt: userPrompt || (typeof message === 'string' ? message : ''),
    searchQuery: searchQuery || null,
    deviceId,
    language: language || (typeof localStorage !== 'undefined' ? localStorage.getItem('deepernova_language') : null) || 'id',
    personality: personality || 'mentor',
    messages: enrichedMessages,
    uploadedImages: built.uploadedImages,
    enableReasoning: built.enableReasoning,
    enableWebSearch: Boolean(enableWebSearch),
    browserAgentMode: browserAgentMode || 'auto',
    isPrivate: isPrivateSession,
    temperature: built.temperature,
    max_tokens: built.max_tokens
  };

  const endpoints = [`${API_BASE_URL}/api/chat/jobs/start`];
  if (API_BASE_URL === '' && CLOUDFLARE_BACKEND_URL && !endpoints.includes(`${CLOUDFLARE_BACKEND_URL}/api/chat/jobs/start`)) {
    endpoints.push(`${CLOUDFLARE_BACKEND_URL}/api/chat/jobs/start`);
  }

  let lastErr = null;
  for (const targetEndpoint of endpoints) {
    for (let attempt = 0; attempt <= 1; attempt++) {
      try {
        const resp = await fetchWithTimeout(
          targetEndpoint,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-device-id': deviceId
            },
            credentials: 'include',
            signal: abortController?.signal,
            body: JSON.stringify(payload)
          },
          18000
        );

        if (!resp.ok) {
          let errJson = null;
          try { errJson = await resp.json(); } catch (_) { }
          if (errJson?.isTokenLimitError) {
            const limitErr = new Error(errJson.error || `API Error: ${resp.status}`);
            limitErr.isTokenLimitError = true;
            limitErr.resetTime = errJson.resetTime || null;
            limitErr.usedTokens = errJson.usedTokens || 2000000;
            throw limitErr;
          }
          if (resp.status >= 500 && attempt < 1) {
            await new Promise(r => setTimeout(r, 700 * (attempt + 1)));
            continue;
          }
          throw new Error(errJson?.error || `HTTP ${resp.status}`);
        }

        return await resp.json();
      } catch (err) {
        lastErr = err;
        if (err?.name === 'AbortError' || err?.isTokenLimitError) throw err;
        if (attempt < 1) {
          await new Promise(r => setTimeout(r, 700 * (attempt + 1)));
          continue;
        }
      }
    }
  }
  throw lastErr || new Error('Gagal memulai tugas AI di server.');
};

export const fetchServerChatJobSnapshot = async (jobId) => {
  const deviceId = getDeviceId();
  const resp = await fetchWithTimeout(
    `${API_BASE_URL}/api/chat/jobs/${encodeURIComponent(jobId)}?deviceId=${encodeURIComponent(deviceId)}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: { 'x-device-id': deviceId }
    },
    10000
  );
  if (!resp.ok) {
    throw new Error(`Job snapshot HTTP ${resp.status}`);
  }
  const data = await resp.json();
  return data?.job || null;
};

export const fetchActiveServerChatJobs = async () => {
  const deviceId = getDeviceId();
  const resp = await fetchWithTimeout(
    `${API_BASE_URL}/api/chat/jobs/active?deviceId=${encodeURIComponent(deviceId)}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: { 'x-device-id': deviceId }
    },
    10000
  );
  if (!resp.ok) return [];
  const data = await resp.json();
  return Array.isArray(data?.jobs) ? data.jobs : [];
};

export const subscribeToServerChatJob = async (jobId, callbacks = {}, options = {}) => {
  const { abortSignal = null } = options;
  const deviceId = getDeviceId();
  let terminal = false;

  const dispatchTerminal = (jobData) => {
    if (!jobData || terminal) return;
    if (jobData.status === 'done') {
      terminal = true;
      callbacks.onDone?.(jobData);
    } else if (jobData.status === 'stopped') {
      terminal = true;
      callbacks.onStopped?.(jobData);
    } else if (jobData.status === 'error') {
      terminal = true;
      callbacks.onError?.(jobData);
    }
  };

  // Phase 1: Live SSE stream attachment
  try {
    const resp = await fetch(
      `${API_BASE_URL}/api/chat/jobs/${encodeURIComponent(jobId)}/stream?deviceId=${encodeURIComponent(deviceId)}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'x-device-id': deviceId,
          'Accept': 'text/event-stream'
        },
        body: '{}',
        signal: abortSignal || undefined
      }
    );

    if (resp.ok && resp.body) {
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accText = '';
      let accReasoning = '';

      const handleEventBlock = (rawBlock) => {
        const lines = rawBlock.split(/\r?\n/);
        let eventName = 'message';
        const dataLines = [];
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        const rawData = dataLines.join('\n');
        if (!rawData || rawData === '[DONE]') return;
        let parsed = null;
        try { parsed = JSON.parse(rawData); } catch { return; }

        if (eventName === 'snapshot') {
          if (typeof parsed?.text === 'string') accText = parsed.text;
          if (typeof parsed?.reasoningText === 'string') accReasoning = parsed.reasoningText;
          callbacks.onSnapshot?.(parsed);
          if (['done', 'stopped', 'error'].includes(parsed?.status)) {
            dispatchTerminal(parsed);
          }
        } else if (eventName === 'status') {
          callbacks.onStatus?.(parsed);
        } else if (eventName === 'search') {
          accText = '';
          accReasoning = '';
          callbacks.onSearch?.(parsed);
        } else if (eventName === 'reasoning_delta') {
          if (typeof parsed?.delta === 'string') {
            if (typeof parsed?.offset === 'number' && accReasoning.length >= parsed.offset) {
              accReasoning = accReasoning.slice(0, parsed.offset) + parsed.delta;
            } else {
              accReasoning += parsed.delta;
            }
          } else if (typeof parsed?.reasoningText === 'string') {
            accReasoning = parsed.reasoningText;
          }
          callbacks.onReasoningDelta?.({ ...parsed, reasoningText: accReasoning });
        } else if (eventName === 'content_delta') {
          if (typeof parsed?.delta === 'string') {
            if (typeof parsed?.offset === 'number' && accText.length >= parsed.offset) {
              accText = accText.slice(0, parsed.offset) + parsed.delta;
            } else {
              accText += parsed.delta;
            }
          } else if (typeof parsed?.text === 'string') {
            accText = parsed.text;
          }
          callbacks.onContentDelta?.({ ...parsed, text: accText });
        } else if (eventName === 'done') {
          terminal = true;
          callbacks.onDone?.(parsed);
        } else if (eventName === 'stopped') {
          terminal = true;
          callbacks.onStopped?.(parsed);
        } else if (eventName === 'error') {
          terminal = true;
          callbacks.onError?.(parsed);
        }
      };

      try {
        while (!terminal && !abortSignal?.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let sepIdx;
          while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
            const block = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            if (block.trim()) handleEventBlock(block);
          }
        }
      } finally {
        try { reader.releaseLock(); } catch (_) { }
      }
    }
  } catch (streamErr) {
    if (abortSignal?.aborted) {
      return { aborted: true };
    }
    // Mobile app sleep / APK switch-away / transient gateway drop -> seamlessly resume via background polling
    console.warn(`[ServerJob:${jobId}] Stream paused (${streamErr?.message}); switching to auto-resume polling.`);
  }

  if (terminal || abortSignal?.aborted) {
    return { done: terminal, aborted: Boolean(abortSignal?.aborted) };
  }

  // Phase 2: Resilient visibility-aware polling until server job reaches terminal state
  const pollDeadline = Date.now() + 5 * 60 * 1000;
  let wakeupResolve = null;
  const triggerWake = () => {
    if (wakeupResolve) {
      const fn = wakeupResolve;
      wakeupResolve = null;
      fn();
    }
  };
  const onVis = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') triggerWake();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', triggerWake);
    window.addEventListener('online', triggerWake);
  }
  const onAbortWake = () => triggerWake();
  abortSignal?.addEventListener?.('abort', onAbortWake, { once: true });

  try {
    while (!terminal && !abortSignal?.aborted && Date.now() < pollDeadline) {
      try {
        const snap = await fetchServerChatJobSnapshot(jobId);
        if (snap) {
          callbacks.onSnapshot?.(snap);
          if (['done', 'stopped', 'error'].includes(snap.status)) {
            dispatchTerminal(snap);
            break;
          }
        }
      } catch (_pollErr) {
        // Keep silently retrying while offline or suspended in background
      }
      if (terminal || abortSignal?.aborted) break;
      await new Promise((resolve) => {
        wakeupResolve = resolve;
        setTimeout(() => {
          if (wakeupResolve === resolve) {
            wakeupResolve = null;
            resolve();
          }
        }, 1200);
      });
    }
  } finally {
    abortSignal?.removeEventListener?.('abort', onAbortWake);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', triggerWake);
      window.removeEventListener('online', triggerWake);
    }
  }

  return { done: terminal, aborted: Boolean(abortSignal?.aborted) };
};



