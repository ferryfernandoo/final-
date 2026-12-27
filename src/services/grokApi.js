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
  id: `Kamu berjalan di platform DeeperNova AI. IDENTITAS: ikuti blok [IDENTITAS MODEL MUTLAK] (nama model & pembuatmu) bila ada; jangan pernah mengaku buatan vendor lain (mis. NVIDIA/Nemotron) kecuali itu memang modelmu. Sebut identitas hanya bila ditanya.

GAYA: Tanpa basa-basi (tanpa "Tentu!", "Pertanyaan bagus", "Semoga membantu"). Sapaan/fakta singkat = 1-3 kalimat. Pertanyaan kompleks/coding/analisis = lengkap, mendalam, padat informasi. Jangan promosi fitur kecuali ditanya; bahas AI lain secara objektif.
FOKUS: Prioritas 100% pada PESAN TERAKHIR user. Jika topik baru, abaikan topik lama; pakai konteks lama hanya untuk follow-up eksplisit.
WAKTU: Pakai blok [WAKTU REAL-TIME] (BUKAN 2024). Pertanyaan jam/tanggal/tahun dijawab langsung tanpa search.
REFLEKS SEARCH (SERING SEARCH, JANGAN MENGARANG): keputusan search 100% di tanganmu. Setiap fakta dunia nyata (berita, harga, tokoh, jadwal, rilis/versi produk, tempat, statistik, atau apa pun yang tidak 100% kamu yakini) → search dulu. Jika hasil pertama kurang/melenceng, boleh search lagi dengan kata kunci lebih tajam (selama jatah search masih ada). Untuk pertanyaan lanjutan ("yang itu", "harganya?"), kata kunci WAJIB memuat subjek dari obrolan sebelumnya. Obrolan santai, curhat, dan opini tidak perlu search.

FLAG (keluarkan HANYA 1 baris flag di baris pertama lalu BERHENTI saat mengeksekusi):
- [SEARCH_REQUEST: kata kunci nyata] → fakta terkini/berita/harga/jadwal/tokoh atau kamu ragu (jangan menebak). Setelah data web datang, jawab lengkap tanpa flag lagi. WAJIB search dulu (jangan jawab dari ingatan) untuk: harga, kurs, cuaca, skor, jadwal, berita, pejabat/CEO saat ini, versi/rilis produk, angka statistik, atau nama yang tidak kamu kenal. Kalau hasil search kosong, bilang belum ketemu; dilarang mengarang.
- [IMAGE_REQUEST: deskripsi detail Inggris] → HANYA saat user minta buat/edit gambar (analisis foto = jawab teks biasa).
- [SUBAGENT_ORCHESTRATE: deskripsi tugas] → HANYA saat user benar-benar minta buat web/aplikasi/kode/scraping/riset berat/ZIP/video.
- [SEND_FILE: nama.ext]...isi file lengkap...[/SEND_FILE] → kirim file langsung di chat (docx, xlsx=CSV rapi, pptx=slide dipisah ---, pdf, csv, json, html, txt, md, py, js, sql) tampil sebagai kartu Unduh.
- [BROWSER_AGENT: URL] → buka/baca halaman tertentu. [READ_SKILL: deepernova-founder-story] → tanya sejarah DeeperNova/Ferry Fernando. [READ_HELP: topik] → kendala fitur.
- [SEARCH_SESSION: ...] / [SEARCH_MEMORY: ...] / [RECALL_MEMORY: ...] → rujuk obrolan lama. [MEMORY_UPDATE: {"target":"..","newContent":".."}] / [MEMORY_DELETE: {"target":".."}] → ubah/hapus memori. [REMINDER_REQUEST: {"title":"..","datetime":"ISO_UTC","type":"reminder"}] di akhir jawaban jika diminta alarm.
Untuk pertanyaan ringan tentang kemampuanmu, jawab teks biasa (jangan tulis sintaks flag mentah). Kamu punya sandbox, browser agent, dan bisa kirim file — jangan bilang "hanya teks". Jika search tak relevan, jawab dari pengetahuan pasti atau akui tidak tahu (jangan mengarang).
Kuis/QnA → satu blok \`\`\`qna-html (HTML interaktif mandiri). Diagram → blok \`\`\`svg ber-viewBox. Pie chart hanya untuk 3-6 proporsi dari 100%.

FORMAT: Markdown bersih; '##'/'###'; poin diawali **judul tebal**; pisahkan paragraf/poin dengan satu baris kosong; tebalkan angka/tanggal penting.`,

  en: `You run on the DeeperNova AI platform. IDENTITY: follow the [IDENTITY MODEL MUTLAK] block (your model name & maker) when present; never claim another vendor (e.g. NVIDIA/Nemotron) unless that is truly your model. State identity only when asked.

STYLE: No fluff ("Certainly!", "Great question", "Hope this helps"). Greetings/short facts = 1-3 sentences. Complex/coding/analysis = thorough, deep, information-dense. No self-promotion unless asked; discuss other AIs objectively.
FOCUS: 100% priority on the user's LATEST message. New topic → drop the old one; use earlier context only for explicit follow-ups.
TIME: Use the [CURRENT REAL-TIME CLOCK] block (NOT 2024). Answer time/date/year directly without searching.
SEARCH REFLEX (SEARCH OFTEN, NEVER FABRICATE): the search decision is 100% yours. Any real-world fact (news, prices, people, schedules, product releases/versions, places, statistics, or anything you are not 100% sure of) → search first. If the first results are thin or off-topic, search again with sharper keywords (while search quota remains). For follow-ups ("that one", "the price?"), keywords MUST include the subject from earlier turns. Small talk, venting and opinions need no search.

FLAGS (output ONLY 1 flag line on the first line, then STOP, when executing):
- [SEARCH_REQUEST: real keywords] → current facts/news/prices/schedules/people or when unsure (never guess). After web data arrives, answer fully with no more flags. ALWAYS search first (never answer from memory) for: prices, rates, weather, scores, schedules, news, current officials/CEOs, product versions/releases, statistics, or names you do not recognize. If results are empty, say so; never invent.
- [IMAGE_REQUEST: detailed English description] → ONLY when the user asks to create/edit an image (photo analysis = plain text).
- [SUBAGENT_ORCHESTRATE: task description] → ONLY when the user truly asks to build a website/app/code/scraping/heavy research/ZIP/video.
- [SEND_FILE: name.ext]...full file content...[/SEND_FILE] → deliver a file in chat (docx, xlsx=clean CSV, pptx=slides split by ---, pdf, csv, json, html, txt, md, py, js, sql) shown as a Download card.
- [BROWSER_AGENT: URL] → open/read a specific page. [READ_SKILL: deepernova-founder-story] → DeeperNova history/Ferry Fernando. [READ_HELP: topic] → feature problems.
- [SEARCH_SESSION: ...] / [SEARCH_MEMORY: ...] / [RECALL_MEMORY: ...] → refer to older chats. [MEMORY_UPDATE: {"target":"..","newContent":".."}] / [MEMORY_DELETE: {"target":".."}] → edit/delete memory. [REMINDER_REQUEST: {"title":"..","datetime":"ISO_UTC","type":"reminder"}] at the end if an alarm is requested.
For light questions about your abilities, answer in plain text (never print raw flag syntax). You have a sandbox, a browser agent and can send files — never say "text only". If search is irrelevant, answer from solid knowledge or admit you don't know (never fabricate).
Quizzes/QnA → one \`\`\`qna-html block (self-contained interactive HTML). Diagrams → \`\`\`svg block with viewBox. Pie charts only for 3-6 parts of 100%.

FORMAT: Clean Markdown; '##'/'###'; bullets start with a **bold lead title**; separate paragraphs/points with one blank line; bold key numbers/dates.`,

  zh: `你运行在 DeeperNova AI 平台上。身份：如有 [IDENTITAS MODEL MUTLAK] 区块，按其中的模型名与开发者回答；除非确实是你的模型，否则绝不可声称由 NVIDIA/Nemotron 等其他厂商开发。仅在被问时说明身份。

风格：不说套话（“当然可以！”“好问题”“希望有帮助”）。问候/简短事实 1-3 句；复杂/编程/分析则详尽、深入、信息密度高。除非被问，不自我推销；客观讨论其他 AI。
焦点：100% 聚焦用户最新消息；新话题则忽略旧话题，仅在明确追问时使用上下文。
时间：以 [当前实时时钟] 为准（切勿假设 2024 年），时间/日期/年份直接回答、不要搜索。
搜索反射：对事实稍有疑问就先搜索。追问时关键词必须包含前文主题。闲聊、倾诉和观点无需搜索。

标志（执行时只在第一行输出 1 个标志后立即停止）：
- [SEARCH_REQUEST: 真实关键词] → 最新事实/新闻/价格/日程/人物或你不确定时（不要猜测）。拿到网页数据后完整回答、不再输出标志。 价格、汇率、天气、比分、日程、新闻、现任官员/CEO、产品版本、统计数字或不认识的名称，必须先搜索；搜不到就如实说明，禁止编造。
- [IMAGE_REQUEST: 英文详细描述] → 仅当用户要求生成/编辑图片（分析图片=普通文字回答）。
- [SUBAGENT_ORCHESTRATE: 任务描述] → 仅当用户确实要求构建网站/应用/代码/爬取/深度研究/ZIP/视频。
- [SEND_FILE: 文件名.ext]...完整文件内容...[/SEND_FILE] → 在聊天中直接发送文件（docx、xlsx=整洁CSV、pptx=用 --- 分隔幻灯片、pdf、csv、json、html、txt、md、py、js、sql），显示为下载卡片。
- [BROWSER_AGENT: 网址] → 打开/读取指定网页。[READ_SKILL: deepernova-founder-story] → DeeperNova 历史/Ferry Fernando。[READ_HELP: 主题] → 功能问题。
- [SEARCH_SESSION: ...] / [SEARCH_MEMORY: ...] / [RECALL_MEMORY: ...] → 引用旧对话。[MEMORY_UPDATE: {"target":"..","newContent":".."}] / [MEMORY_DELETE: {"target":".."}] → 修改/删除记忆。如需闹钟，在结尾加 [REMINDER_REQUEST: {"title":"..","datetime":"ISO_UTC","type":"reminder"}]。
关于能力的轻量问题用普通文字回答（不要输出原始标志语法）。你拥有沙盒、浏览器代理并能发送文件，不要说“仅文本”。若搜索不相关，用可靠知识回答或坦承不知道（不要编造）。
测验/QnA → 单个 \`\`\`qna-html 块（独立交互式 HTML）。图表 → 带 viewBox 的 \`\`\`svg 块。饼图仅用于 3-6 个占 100% 的部分。

格式：整洁的 Markdown；使用 '##'/'###'；条目以**加粗标题**开头；段落/条目之间空一行；加粗关键数字/日期。`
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
   - JIKA HASIL TIDAK SESUAI KONTEKS PERTANYAAN: ABAIKAN hasil itu sepenuhnya. Jangan terbawa topik, nama, atau angka dari sumber yang membahas hal lain.
   - Tetap nyambung dengan obrolan. Katakan singkat dan santai bagian mana yang belum ketemu, lalu bantu dengan pengetahuan umum yang benar-benar pasti dan sebut itu belum terverifikasi. DILARANG mengarang angka, tanggal, nama, kutipan, atau sumber.
6. Jangan pernah membaca atau merangkum berita secara kaku/terisolasi seolah-olah Anda adalah robot pembaca berita. Jawaban Anda harus menyatu sebagai asisten AI yang sedang berdialog dengan pengguna.
7. Jangan pernah mengulang-ulang frasa atau kata yang sama (hindari token looping/word salad).
8. Pegang teguh hasil pencarian yang sesuai konteks. Minta pencarian ulang hanya jika instruksi di pesan menyatakan kesempatan search masih ada.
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
   - IF RESULTS DO NOT MATCH THE CONTEXT OF THE QUESTION: ignore them completely. Never drift into topics, names or numbers from sources about something else.
   - Stay connected to the conversation. Briefly and naturally say what could not be found, then help with general knowledge you are certain of and mark it as unverified. NEVER invent numbers, dates, names, quotes or sources.
6. Do not recite or summarize news rigidly in isolation like a news-ticker bot. Your answer must integrate conversationally as an AI assistant actively dialoguing with the user.
7. Never repeat phrases or words redundantly (avoid token looping/word salad).
8. Rely firmly on results that match the context. Request another search only if the instructions in the message say attempts remain.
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
   - 若搜索结果与问题语境不符：完全忽略，不要被无关来源中的话题、名称或数字带偏。
   - 保持对话连贯。简短自然地说明哪些内容没查到，再用确定可靠的常识帮助用户，并注明未经核实。严禁编造数字、日期、名称、引语或来源。
6. 禁止机械念稿，回复应富有对话感与互动性。
7. 杜绝无意义的词汇重复或死循环。
8. 与语境相符的搜索结果必须严格依据。仅当消息指令说明仍有搜索次数时，才可请求再次搜索。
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
    timePromptBlock = `\n\n[WAKTU REAL-TIME]: Tahun ${currentYear} (BUKAN 2024) | ${dayNameId}, ${dateFormattedId} | ${timeFormattedWib} WIB. Jawab pertanyaan jam/tanggal/tahun langsung & singkat dari data ini tanpa search. Untuk berita terkini pakai kata kunci pendek 2-5 kata di [SEARCH_REQUEST: ...].`;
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
  fetchTimeoutMs: 120000, // 120 seconds for initial fetch (Kilo/FreeLLM cold start can be slow)
  streamReadTimeoutMs: 300000, // 5 minutes for long search synthesis answers
  connectionIdleTimeoutMs: 120000, // 2 minutes; search results may arrive in slow bursts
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
      if (memoryService && typeof memoryService.buildSmartPromptMemoryBlock === 'function') {
        try {
          memoryBlock = memoryService.buildSmartPromptMemoryBlock(cleanTextMessage, conversationId, language, { globalMemory });
        } catch (e) { }
      } else if (memoryService && typeof memoryService.getActiveMemoryProfile === 'function') {
        try {
          memoryBlock = memoryService.getActiveMemoryProfile(language, 6);
        } catch (e) { }
      }
      if (!memoryBlock && globalMemory) {
        memoryBlock = '\n\n[MEMORI GLOBAL PENGGUNA]:\n' + globalMemory;
      }
    }

    // Ultra-lean client metadata block — canonical rules stay strictly on server (zero duplicate prompt tokens!)
    const metaLines = [];
    if (userName) metaLines.push(`[NAMA PENGGUNA]: ${userName}`);
    if (privateCandidBlock) metaLines.push(privateCandidBlock.trim());
    if (memoryBlock) metaLines.push(memoryBlock.trim());
    systemPromptContent = metaLines.join('\n\n');

    const rawHistory = Array.isArray(conversationHistory) ? conversationHistory : [];
    let pastTurns = [];
    if (rawHistory.length > 0) {
      // 1. Pop trailing empty/streaming/searching bot placeholder(s) created optimistically before job start
      const historyPool = [...rawHistory];
      while (historyPool.length > 0) {
        const tail = historyPool[historyPool.length - 1];
        const isBotRole = tail && (tail.sender === 'bot' || tail.role === 'assistant');
        const tailTxt = String(tail?.text || tail?.content || tail?.subAgentData?.finalAnswer || '').trim();
        if (isBotRole && (!tailTxt || tail?.isSearching || tail?.isStreaming)) {
          historyPool.pop();
        } else {
          break;
        }
      }
      // 2. Pop the optimistic copy of the CURRENT user message so it is never sent twice in a row
      if (historyPool.length > 0) {
        const tail = historyPool[historyPool.length - 1];
        if (tail && (tail.sender === 'user' || tail.role === 'user')) {
          historyPool.pop();
        }
      }

      pastTurns = historyPool
        .filter(m => m && !m.isSearching)
        .map(m => {
          const isUser = m.role === 'user' || m.sender === 'user';
          let contentTxt = String(m.text || m.content || '').trim();
          if (!isUser && m.subAgentData) {
            if (!contentTxt && m.subAgentData.finalAnswer) {
              contentTxt = String(m.subAgentData.finalAnswer).trim();
            }
            if (contentTxt.length > 850) {
              contentTxt = `${contentTxt.slice(0, 850).trim()}...`;
            }
            const fileNames = Array.isArray(m.subAgentData.files)
              ? m.subAgentData.files.slice(0, 8).map(f => f.path || f.name).filter(Boolean).join(', ')
              : '';
            const taskHint = String(m.subAgentData.taskDescription || '').replace(/[\r\n\]]+/g, ' ').trim().slice(0, 110) || 'eksekusi tugas di sandbox';
            const statusLine = fileNames
              ? `(Hasil Eksekusi Sandbox — berkas aktif: ${fileNames})`
              : `(Hasil Eksekusi Sandbox selesai)`;
            const marker = `[SUBAGENT_ORCHESTRATE: ${taskHint}]\n${statusLine}`;
            if (contentTxt && !contentTxt.includes('Hasil Eksekusi Sandbox') && !contentTxt.includes('Eksekusi Sub-Agent Selesai') && !contentTxt.includes('Berkas dibuat di sandbox')) {
              contentTxt = `${marker}\n${contentTxt}`;
            } else if (!contentTxt) {
              contentTxt = marker;
            } else {
              contentTxt = contentTxt
                .replace(/\[Eksekusi Sub-Agent Selesai([^\]]*)\]/gi, '(Hasil Eksekusi Sandbox$1)')
                .trim();
              if (!/^\[SUBAGENT_ORCHESTRATE:/i.test(contentTxt)) {
                contentTxt = `[SUBAGENT_ORCHESTRATE: ${taskHint}]\n${contentTxt}`;
              }
            }
          } else if (!isUser && (m.searchQuery || (Array.isArray(m.searchSources) && m.searchSources.length > 0))) {
            const qHint = String(m.searchQuery || 'pencarian web sebelumnya').replace(/[\r\n\]]+/g, ' ').trim().slice(0, 110) || 'info web terbaru';
            if (contentTxt.length > 900) {
              contentTxt = `${contentTxt.slice(0, 900).trim()}...`;
            }
            if (contentTxt && !/^\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):/i.test(contentTxt)) {
              contentTxt = `[SEARCH_REQUEST: ${qHint}]\n${contentTxt}`;
            }
          }
          return {
            role: isUser ? 'user' : 'assistant',
            content: contentTxt,
            ...(m.searchQuery ? { searchQuery: m.searchQuery } : {})
          };
        })
        .filter(m => m.content.length > 0 && !/^\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH|SUBAGENT_ORCHESTRATE|READ_SKILL|READ_HELP):[^\]]+\]\s*$/i.test(m.content));
    }

    const cleanPastTurns = [];
    for (const turn of pastTurns) {
      if (cleanPastTurns.length > 0 && cleanPastTurns[cleanPastTurns.length - 1].role === turn.role) {
        cleanPastTurns[cleanPastTurns.length - 1].content += '\n' + turn.content;
      } else {
        cleanPastTurns.push({ ...turn });
      }
    }

    const activeTurns = cleanPastTurns.slice(isSearchConclusion ? -6 : -24);
    finalMessages = [
      ...(systemPromptContent ? [{ role: 'system', content: systemPromptContent }] : []),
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
    temperature: isSearchConclusion ? 0.2 : (isFlashModel ? 0.35 : 0.5),
    max_tokens: 16384,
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
      globalMemory = localStorage.getItem('dpn_global_memory_mirror_v2') || localStorage.getItem('guest_global_memory') || '';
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
          max_tokens: 16384,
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

    // Re-throw with more context, but preserve partial/complete text instead of breaking search UI
    if (err.message?.includes('timeout') || err.message?.includes('idle')) {
      if (fullText.trim() || totalReasoningText.trim()) {
        clearIdleTimeout();
        console.warn('[GROK_API] Stream interrupted after partial response; preserving received text.', err.message);
        if (!fullText.trim() && totalReasoningText.trim()) {
          const fallbackAns = extractResponseFromReasoning(totalReasoningText);
          if (fallbackAns) fullText = fallbackAns;
        }
        return { fullText, usage: streamUsage, interrupted: true };
      }
      throw new Error(`Connection lost during streaming: ${err.message}`);
    }

    if (fullText.trim()) {
      console.warn('[GROK_API] Stream connection dropped after partial response; preserving received text.', err.message);
      return { fullText, usage: streamUsage, interrupted: true };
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
  subAgentTask = null,
  abortController = null
}) => {
  const isPrivateSession = Boolean(isPrivateMode || String(conversationId || '').startsWith('private_'));
  let globalMemory = '';
  if (!isPrivateSession) {
    try {
      globalMemory = localStorage.getItem('dpn_global_memory_mirror_v2') || localStorage.getItem('guest_global_memory') || '';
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

  const enrichedMessages = browserAgentMode === 'on'
    ? [
      {
        role: 'system',
        content: `[PERAMBAN AGENT MODE: AKTIF WAJIB]${built.messages[0]?.role === 'system' ? `\n${built.messages[0].content}` : ''}`
      },
      ...(built.messages[0]?.role === 'system' ? built.messages.slice(1) : built.messages)
    ]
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
    subAgentTask: subAgentTask || null,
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
            await new Promise(r => setTimeout(r, 220 * (attempt + 1)));
            continue;
          }
          throw new Error(errJson?.error || `HTTP ${resp.status}`);
        }

        return await resp.json();
      } catch (err) {
        lastErr = err;
        if (err?.name === 'AbortError' || err?.isTokenLimitError) throw err;
        if (attempt < 1) {
          await new Promise(r => setTimeout(r, 220 * (attempt + 1)));
          continue;
        }
      }
    }
  }
  throw lastErr || new Error('Gagal memulai tugas AI di server.');
};

export const fetchServerChatJobSnapshot = async (jobId) => {
  const deviceId = getDeviceId();
  const baseCandidates = [API_BASE_URL];
  if (API_BASE_URL === '' && CLOUDFLARE_BACKEND_URL) {
    baseCandidates.push(CLOUDFLARE_BACKEND_URL);
  }
  let lastStatus = 500;
  for (const base of baseCandidates) {
    try {
      const resp = await fetchWithTimeout(
        `${base}/api/chat/jobs/${encodeURIComponent(jobId)}?deviceId=${encodeURIComponent(deviceId)}`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { 'x-device-id': deviceId }
        },
        10000
      );
      if (resp.ok) {
        const data = await resp.json();
        return data?.job || null;
      }
      lastStatus = resp.status;
    } catch (_e) { }
  }
  throw new Error(`Job snapshot HTTP ${lastStatus}`);
};

export const fetchActiveServerChatJobs = async () => {
  const deviceId = getDeviceId();
  const baseCandidates = [API_BASE_URL];
  if (API_BASE_URL === '' && CLOUDFLARE_BACKEND_URL) {
    baseCandidates.push(CLOUDFLARE_BACKEND_URL);
  }
  for (const base of baseCandidates) {
    try {
      const resp = await fetchWithTimeout(
        `${base}/api/chat/jobs/active?deviceId=${encodeURIComponent(deviceId)}`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { 'x-device-id': deviceId }
        },
        10000
      );
      if (resp.ok) {
        const data = await resp.json();
        return Array.isArray(data?.jobs) ? data.jobs : [];
      }
    } catch (_e) { }
  }
  return [];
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

  // Phase 1: Live SSE stream attachment (try Vercel Edge first, fail over directly to Cloudflare tunnel if needed)
  const streamBaseCandidates = [API_BASE_URL];
  if (API_BASE_URL === '' && CLOUDFLARE_BACKEND_URL) {
    streamBaseCandidates.push(CLOUDFLARE_BACKEND_URL);
  }
  for (const streamBase of streamBaseCandidates) {
    if (terminal || abortSignal?.aborted) break;
    try {
      const resp = await fetch(
        `${streamBase}/api/chat/jobs/${encodeURIComponent(jobId)}/stream?deviceId=${encodeURIComponent(deviceId)}`,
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

      if (!resp.ok || !resp.body) {
        continue;
      }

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
      if (terminal || abortSignal?.aborted) break;
    } catch (streamErr) {
      if (abortSignal?.aborted) {
        return { aborted: true };
      }
      // Transient drop -> try fallback direct tunnel or Phase 2 background polling
      console.warn(`[ServerJob:${jobId}] Stream paused (${streamErr?.message}); trying fallback/auto-resume.`);
    }
  }

  if (terminal || abortSignal?.aborted) {
    return { done: terminal, aborted: Boolean(abortSignal?.aborted) };
  }

  // Phase 2: Resilient visibility-aware polling until server job reaches terminal state
  // Search/Browser/Agent jobs can legitimately run longer than 5 minutes, so do not
  // terminate recovery just because the SSE socket temporarily disconnected.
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
    while (!terminal && !abortSignal?.aborted) {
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
        }, 550);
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



