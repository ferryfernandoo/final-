import React, { useState, useMemo, useEffect } from 'react';
import { registerBackHandler } from '../services/mobileNavigationService';
import './HelpCenter.css';

const HELP_DATA = [
  // ==================== 1. MODEL AI & PENALARAN (FREELMM REAL MODELS) ====================
  {
    id: 'model-overview',
    category: 'models',
    title: 'Mengenal Pilihan Model AI: Qwen 2.5 VL 72B, Nemotron 3 Ultra 550B, Lightning, & North Code',
    summary: 'Panduan memilih model AI nyata berkecepatan tinggi melalui FreeLLM Gateway untuk coding, visi gambar, analisis dokumen besar, atau obrolan harian.',
    solution: [
      'Qwen 2.5 VL 72B (qwen2.5-vl-72b): Model multimodal teks dan analisis gambar (Vision) 72B berkecepatan tinggi (~1.2 detik) tanpa jeda berpikir internal.',
      'Nemotron 3 Ultra 550B (nemotron-3-ultra-550b): Model NVIDIA berskala 550B dengan konteks 800K token untuk penalaran kompleks dan analisis mendalam (~1.1 detik).',
      'Nemotron 3.5 Lightning (nemotron-3.5-lightning): Model cepat dengan jendela konteks ekstra luas hingga 838K token untuk file dan riwayat panjang (~1.4 detik).',
      'North Mini Code (north-mini-code): Model Cohere super responsif (~0.8 detik) yang dioptimalkan khusus untuk pemrograman, logika teknis, dan generasi struktur cepat.',
      'FreeRouter Auto (free-router): Router otomatis FreeLLM yang memilih model gratis tercepat dan paling sehat secara real-time (~1.0 detik).',
      'Nemotron 3.5 Super VL (nemotron-3.5-super-vl): Model NVIDIA 800K token untuk analisis teks mendalam dan sintesis terstruktur.',
      'Cara Mengganti Model: Di layar obrolan ChatBot, klik menu pilihan model di area input untuk beralih model secara instan tanpa kehilangan riwayat obrolan.'
    ],
    tips: 'Untuk kecepatan maksimal dan dukungan gambar, gunakan Qwen 2.5 VL 72B; untuk coding instan pilih North Mini Code; untuk dokumen sangat panjang pilih Nemotron 3 Ultra 550B.',
    keywords: 'pilihan model ai, qwen2.5-vl-72b, nemotron-3-ultra-550b, nemotron-3.5-lightning, north-mini-code, free-router, nemotron-3.5-super-vl, freellm, ganti model chat'
  },
  {
    id: 'model-context-1m',
    category: 'models',
    title: 'Kapasitas Memori Konteks Besar: Cara Kerja dan Manfaatnya',
    summary: 'Bagaimana platform mampu mengingat obrolan panjang, membaca dokumen besar, dan menganalisis kode puluhan ribu baris dalam satu sesi.',
    solution: [
      'Model seperti Nemotron 3 Ultra 550B dan Nemotron 3.5 Lightning mendukung konteks hingga 800K+ token yang mampu memproses dokumen dan kode panjang dalam satu sesi.',
      'Anda dapat melampirkan teks panjang, naskah makalah utuh, atau log error sistem tanpa takut AI lupa konteks awal.',
      'AI tetap merujuk konteks percakapan aktif dalam sesi yang sama secara konsisten.',
      'Jika ingin memulai topik baru sama sekali, tekan tombol "Obrolan Baru" (+) agar respons tetap sangat cepat.'
    ],
    tips: 'Jika ingin menganalisis dokumen besar, cukup salin atau lampirkan teksnya ke chat, lalu berikan instruksi spesifik seperti: "Buatkan ringkasan per bab dan daftar temuan penting".',
    keywords: '800k token, kapasitas konteks, memori panjang, analisa dokumen tebal, token context'
  },
  {
    id: 'model-reasoning-toggle',
    category: 'models',
    title: 'Cara Menggunakan Mode Penalaran Ringkas (Auto-Tutup 2 Detik & Scroll Bawah)',
    summary: 'Kapan mengaktifkan Deep Reasoning / Chain of Thought dan cara kerja kotak penalaran ringkas yang otomatis menutup setelah 2 detik.',
    solution: [
      'Auto-Tutup Ringkas 2 Detik: Saat AI mulai berpikir (baik penalaran model maupun proses Sub-Agent), kotak penalaran hanya mengintip selama 2 detik lalu otomatis menutup agar tampilan layar obrolan tetap bersih dan tidak sesak teks.',
      'Inspeksi Chain-of-Thought dari Bawah: Klik kapsul penalaran atau pil proses Sub-Agent kapan saja untuk membukanya. Kotak penalaran dibatasi tingginya dan otomatis menggulir ke baris paling bawah (terbaru), sehingga Anda cukup scroll ke atas (scroll up) untuk menelusuri langkah sebelumnya.',
      'Mode Penalaran Nonaktif: Jika ingin jawaban super cepat tanpa jeda berpikir, buka menu dropdown Pilih Model di area input lalu matikan toggle Penalaran.'
    ],
    tips: 'Gunakan Mode Penalaran saat membutuhkan verifikasi matematika rumit, audit kode, atau riset mendalam; matikan untuk obrolan ringan sehari-hari.',
    keywords: 'mode penalaran, deep reasoning, thinking button, chain of thought, cot, 2 detik, auto tutup, scroll bawah, log proses'
  },

  // ==================== 2. PENCARIAN WEB, BROWSER AGENT & SEARCH ENGINE ====================
  {
    id: 'search-autonomous-flag',
    category: 'search',
    title: 'Pencarian Web Real-Time, Browser Agent & Membaca Link/URL Langsung',
    summary: 'AI Deepernova secara otonom mencari berita terkini, membuka URL/website langsung dengan Headless Chromium, hingga crawling via Laptop Sandbox.',
    solution: [
      'Pencarian Web Otomatis: Setiap kali Anda menanyakan berita hari ini, harga emas/saham/kripto, rilis software, atau fakta terkini, AI otomatis melakukan pencarian multi-langkah dan membaca hingga beberapa halaman web sekaligus.',
      'Peramban Agent (Direct URL & SPA Reader): Cukup kirim tautan atau nama domain (misal "cek isi deepernova.com" atau "rangkum https://..."), Browser Agent akan langsung membuka halaman tersebut via Direct HTTP Reader maupun Headless Chromium.',
      'Crawling & Ekstraksi API Mendalam: Jika Anda meminta scraping data, memanggil endpoint JSON/XML, atau mengekspor hasil ke CSV/Excel, AI langsung menggunakan Laptop Sandbox (Python/curl) agar hasilnya utuh dan bisa diunduh.',
      'Sitasi Terverifikasi: Fakta dari web ditandai dengan pil sitasi ringkas [1], [2] yang bisa diklik untuk memverifikasi sumber aslinya.'
    ],
    tips: 'Jika Anda ingin AI memeriksa website tertentu secara langsung, sertakan alamat domain atau tautannya langsung di dalam pesan chat.',
    keywords: 'web search, pencarian web otomatis, browser agent, buka link, fetch url, crawling, scraping, berita hari ini, sitasi link'
  },
  {
    id: 'search-standalone-engine',
    category: 'search',
    title: 'Menggunakan DeeperNova Search Engine Mandiri & Tab Gambar (search.deepernova.com)',
    summary: 'Mesin pencari independen karya anak bangsa dengan tab Semua, tab Gambar ber-Lightbox, AI Overview, dan image proxy anti-blank.',
    solution: [
      'Akses Mesin Pencari: Klik kartu "DeeperNova Search Engine" di Beranda atau buka rute /search (search.deepernova.com).',
      'Tab Semua & AI Overview: Ketik kata kunci untuk menemukan portal berita, artikel riset, dokumentasi, lengkap dengan ringkasan intisari pintar di bagian atas.',
      'Tab Gambar & Lightbox: Beralih ke tab "Gambar" untuk melihat galeri visual yang didukung proxy gambar otomatis (/api/proxy-image) agar gambar bebas blokir hotlink. Klik foto mana saja untuk membuka Lightbox resolusi penuh.',
      'Solusi Jika Gambar Sempat Kosong/Putih: Tekan Ctrl + Shift + R (hard refresh) untuk membersihkan cache lama browser, lalu jalankan pencarian ulang.'
    ],
    tips: 'DeeperNova Search Engine tidak melacak profil pengguna untuk iklan pihak ketiga sehingga pencarian tetap cepat dan privat.',
    keywords: 'search engine mandiri, tab gambar, gambar blank, gambar putih, lightbox, image proxy, ai overview search, search deepernova'
  },
  {
    id: 'search-citations-guide',
    category: 'search',
    title: 'Cara Membaca dan Memverifikasi Sitasi Sumber Web di Dalam Chat',
    summary: 'Pastikan kebenaran data dengan mengklik link sumber rujukan resmi yang disertakan AI.',
    solution: [
      'Di setiap paragraf atau poin fakta yang bersumber dari web, AI mencantumkan tautan rujukan berupa pil sitasi atau link [Nama Sumber](URL).',
      'Klik nama sumber tersebut untuk langsung membuka halaman berita atau artikel asli di tab baru.',
      'Di bagian atas atau bawah jawaban, Anda juga dapat melihat daftar "Sumber Web Terverifikasi" beserta ikon favicon website rujukan.',
      'Jika suatu data terasa meragukan, Anda bisa meminta AI: "Tampilkan kutipan kalimat asli dari sumber berita tersebut".'
    ],
    tips: 'Gunakan fitur sitasi ini sebagai bahan rujukan daftar pustaka saat menyusun makalah atau laporan riset akademik.',
    keywords: 'sitasi link, sumber berita, cek fakta, verifikasi rujukan, link web pencarian'
  },

  // ==================== 3. DEVELOPER API PLATFORMS ====================
  {
    id: 'api-getting-started',
    category: 'api',
    title: 'Cara Mendapatkan API Key dan Memulai Integrasi (1.000.000 Token Gratis)',
    summary: 'Akses REST API inferensi AI Deepernova untuk bot WhatsApp, aplikasi web/mobile, sistem otomasi, atau skrip data.',
    solution: [
      'Akses Konsol API: Klik tombol "Developer API" di bilah navigasi atau buka halaman API Platforms (/api).',
      'Buat Kunci API: Di dashboard pengembang, klik "Generate New API Key". Salin dan simpan kunci rahasia Anda dengan aman.',
      'Kuota Gratis: Setiap pengguna berhak mendapatkan 1.000.000 Token gratis untuk menguji coba seluruh endpoint DeeperNova AI.',
      'Direct Cloudflare REST API: Format endpoint dan body request menggunakan REST API standar industri (/v1/chat/completions), sehingga Anda dapat langsung memanggilnya via Fetch, Requests, atau cURL tanpa ketergantungan library pihak ketiga.'
    ],
    tips: 'Jangan pernah membagikan API Key di repositori publik (GitHub). Selalu simpan kunci di berkas lingkungan (.env).',
    keywords: 'developer api, api key gratis, 1 juta token api, cloudflare api, rest api, integrasi bot deepernova'
  },
  {
    id: 'api-chat-endpoint',
    category: 'api',
    title: 'Panduan Memanggil Endpoint Chat API: POST /api/chat',
    summary: 'Contoh kode praktis pemanggilan inferensi AI Deepernova menggunakan cURL, Node.js (fetch), dan Python (requests).',
    solution: [
      'Endpoint URL: https://deepernova.com/api/chat',
      'Header Wajib: Content-Type: application/json dan Authorization: Bearer <API_KEY_ANDA>.',
      'Body JSON: {"model": "qwen2.5-vl-72b", "messages": [{"role": "user", "content": "Halo!"}], "stream": false}',
      'Contoh cURL:\ncurl -X POST https://deepernova.com/api/chat -H "Content-Type: application/json" -H "Authorization: Bearer dkn_xxx" -d \'{"model":"qwen2.5-vl-72b","messages":[{"role":"user","content":"Halo!"}]}\'',
      'Dukungan Streaming: Ubah "stream": true untuk menerima Server-Sent Events (SSE) teks mengalir secara real-time.'
    ],
    tips: 'Gunakan model "qwen2.5-vl-72b" untuk multimodal vision cepat, "north-mini-code" untuk coding instan, atau "nemotron-3-ultra-550b" untuk konteks panjang 800K.',
    keywords: 'post api chat, curl chat api, python deepernova api, streaming sse, endpoint llm'
  },
  {
    id: 'api-search-serp',
    category: 'api',
    title: 'Panduan Menggunakan Search Engine API: GET /api/v1/search',
    summary: 'Ambil hasil pencarian web real-time berformat JSON bersih untuk web scraper, bot analisis pasar, atau agen AI Anda.',
    solution: [
      'Endpoint URL: https://deepernova.com/api/v1/search?q=kata_kunci&limit=10',
      'Header: Authorization: Bearer <API_KEY_ANDA>',
      'Format Respon: Mengembalikan data JSON rapi berisi array "organic_results" (title, link, snippet, domain, thumbnail) dan "_ai_overview_text".',
      'Parameter Tambahan: "includeImages=true" untuk menyertakan URL gambar thumbnail, serta parameter "language=id" untuk memprioritaskan situs Indonesia.'
    ],
    tips: 'Search API ini sangat efisien untuk membangun sistem RAG (Retrieval-Augmented Generation) berbasis informasi berita harian Indonesia.',
    keywords: 'search api, serp api indonesia, json search result, crawler api, api v1 search'
  },

  {
    id: 'api-error-troubleshooting',
    category: 'api',
    title: 'Solusi Error Developer API: 401 Unauthorized, 429 Rate Limit & Kuota Token',
    summary: 'Langkah cepat memperbaiki kegagalan autentikasi header, batas permintaan paralel, atau kehabisan token API.',
    solution: [
      'Error 401 Unauthorized: Pastikan header ditulis persis "Authorization: Bearer <API_KEY_ANDA>" dengan satu spasi setelah Bearer, tanpa tanda kutip tambahan, dan pastikan API Key belum dihapus di dashboard.',
      'Error 429 Too Many Requests: Kurangi frekuensi permintaan serentak (tambahkan jeda/backoff 1–2 detik) atau periksa sisa kuota token di konsol Developer API (/api).',
      'Error 400 Bad Request: Pastikan body JSON valid, menyertakan array "messages" dengan properti "role" dan "content", serta nama model yang aktif (contoh: "qwen2.5-vl-72b" atau "north-mini-code").',
      'Timeout pada Prompt Sangat Panjang: Aktifkan "stream": true agar respons mengalir bertahap melalui Server-Sent Events (SSE) tanpa terputus batas waktu HTTP.'
    ],
    tips: 'Gunakan model "free-router" di API jika ingin failover otomatis ke model tercepat yang tersedia.',
    keywords: 'error 401, error 429, rate limit, unauthorized api, bad request 400, kuota token api, timeout api'
  },

  // ==================== 4. AI AGENT & PERSISTENT LAPTOP SANDBOX ====================
  {
    id: 'agent-laptop-sandbox',
    category: 'aiagent',
    title: 'Persistent Room Laptop Sandbox & Sub-Agent Otonom di Dalam Chat',
    summary: 'Setiap ruang obrolan dilengkapi Laptop Sandbox persisten (Python 3, Node.js, Terminal, pip/npm) yang mengingat file dan foto di seluruh sesi.',
    solution: [
      'Laptop Pribadi per Ruang Chat: Setiap sesi chat memiliki folder sandbox persisten sendiri. Paket yang dipasang (pip install / npm install), skrip, berkas proyek, dan foto lampiran tetap bertahan pada chat ke-2, ke-3, dan seterusnya.',
      'Aktivasi Otomatis via Flag Hemat Token: Saat Anda meminta pembuatan website/aplikasi, dokumen Word (.docx), Excel (.xlsx), PowerPoint (.pptx), PDF, ZIP, analisis data Python, atau crawling web, AI otomatis mengaktifkan Sub-Agent tanpa memboroskan token di obrolan biasa.',
      'Pertanyaan Klarifikasi Cerdas: Jika tugas Anda memiliki ambiguitas krusial di tengah eksekusi, Sub-Agent akan menampilkan kartu pertanyaan singkat dengan pilihan tombol klik agar arah pengerjaan tepat sesuai keinginan Anda — dibatasi maksimal 1 kali agar tidak mengganggu.',
      'Preview Web & Unduh Instan: Klik tombol "Preview Web" untuk menjalankan hasil HTML/CSS/JS secara langsung (mode Desktop, Tablet, Mobile) atau unduh per berkas / bundel ".ZIP".'
    ],
    tips: 'Di pesan berikutnya dalam ruang chat yang sama, cukup katakan "perbaiki tombol di file tadi" atau "ubah warna temanya" — agent langsung membaca berkas lama di sandbox sesi tersebut.',
    keywords: 'laptop sandbox, sandbox persisten, subagent, sub-agent, pip install, npm install, terminal ai, klarifikasi agent, preview web, download zip'
  },
  {
    id: 'agent-codex-claude-pro',
    category: 'aiagent',
    title: 'Fitur Pro AI Agent: Checkpoints & 1-Klik Rewind, Live Diff, Plan Mode & Auto Review',
    summary: 'Kumpulan kemampuan agentic tingkat lanjut: pulihkan file sebelum diedit (Rewind), lihat diff + / -, rencana kerja langsung, dan audit kode otomatis.',
    solution: [
      'Checkpoints & 1-Klik Rewind: Sebelum menyunting berkas di sandbox, agent otomatis menyimpan titik pemulihan (checkpoint). Buka drawer langkah Sub-Agent lalu klik tombol "Rewind" untuk mengembalikan file ke versi sebelumnya dalam satu klik.',
      'Live Diff Viewer: Klik tombol "Kode" pada kartu berkas hasil Sub-Agent, lalu pilih tab "Diff" untuk meninjau baris yang ditambahkan (+ hijau) dan dihapus (- merah) secara transparan.',
      'Living Execution Plan: Pada tugas multi-langkah, daftar rencana kerja (Execution Plan) otomatis diperbarui secara real-time di dalam drawer Sub-Agent.',
      'Read-Only Plan Mode: Minta AI dengan "buatkan rencana arsitektur dulu tanpa mengubah file" untuk mode perencanaan aman sebelum eksekusi perubahan.',
      'Automated Code Review: Setelah proyek selesai dibangun, sistem otomatis memindai sintaks dan potensi isu keamanan lalu menampilkan badge status Review.'
    ],
    tips: 'Kombinasikan Plan Mode untuk merancang proyek besar terlebih dahulu, lalu gunakan Rewind kapan saja jika hasil eksperimen kode kurang cocok.',
    keywords: 'checkpoint, rewind, undo file, rollback, live diff, plan mode, execution plan, code review, codex, claude code'
  },
  {
    id: 'cd-intro',
    category: 'aiagent',
    title: 'Apa itu Agentic Vibe Coding di AI Agent (/agent) dan bagaimana cara kerjanya?',
    summary: 'AI Agent adalah cloud sandbox Monaco Editor yang ditenagai Autonomous AI Coding Agent untuk membuat aplikasi web secara instan dari bahasa alami.',
    solution: [
      'Buka AI Agent dari menu navigasi Deepernova atau kunjungi rute /agent.',
      'Di panel percakapan AI di sisi kanan, ketik deskripsi aplikasi atau website yang ingin Anda buat (contoh: "Buatkan web dashboard analitik keuangan modern dengan grafik interaktif dan mode gelap").',
      'AI Agent akan secara otonom merancang arsitektur berkas, menulis kode HTML/CSS/JavaScript atau React, dan menerapkan perubahan berkas dengan sistem atomic patch & diff.',
      'Lihat hasil aplikasi secara langsung di tab Live Preview yang responsif di sisi tengah.',
      'Gunakan terminal sandbox terintegrasi untuk menjalankan perintah atau uji coba fungsionalitas.'
    ],
    tips: 'Gunakan instruksi yang spesifik dan sertakan referensi warna atau tata letak jika ingin tampilan tertentu. AI Deepernova memahami bahasa Indonesia dan Inggris secara fasih.',
    keywords: 'vibe coding, AI Agent, ai coding agent, monaco editor, live preview, bikin website otomatis'
  },
  {
    id: 'cd-blank-preview',
    category: 'aiagent',
    title: 'Solusi: Layar Live Preview kosong (blank) atau tidak merender di AI Agent',
    summary: 'Langkah cepat mengatasi kendala tampilan preview yang tidak muncul atau terjadi error sintaks pada proyek web.',
    solution: [
      'Periksa apakah berkas "index.html" ada di daftar berkas proyek (File Explorer atau daftar berkas Sub-Agent). Aplikasi web memerlukan index.html sebagai titik awal (entry point).',
      'Pastikan tag script di dalam index.html mengarah ke berkas JavaScript yang benar (contoh: <script src="script.js"></script>).',
      'Buka tab "Console" di bawah Live Preview untuk melihat apakah ada pesan kesalahan JavaScript (syntax error atau missing library).',
      'Ketik perintah ke AI Agent: "Perbaiki error yang ada di console preview dan pastikan aplikasi tampil normal". AI akan memindai error dan memperbaikinya secara otomatis.',
      'Jika masih terjadi cache beku di iframe, klik tombol "Refresh Preview" (ikon putar) atau tombol "Tab Baru" di pojok atas panel preview.'
    ],
    tips: 'Jika Anda menggunakan pustaka eksternal seperti Tailwind, FontAwesome, atau Chart.js, pastikan pustaka dimuat via CDN script/link di dalam tag <head> berkas index.html.',
    keywords: 'preview blank, layar putih preview, error AI Agent, syntax error, refresh preview, console error'
  },
  {
    id: 'cd-multi-file',
    category: 'aiagent',
    title: 'Cara mengelola proyek multi-berkas (HTML, CSS, JS, JSON) dan unduh ZIP di AI Agent',
    summary: 'Panduan membuat berkas baru, mengedit struktur folder, dan mengekspor proyek ke komputer lokal.',
    solution: [
      'Klik tombol "+" pada panel File Explorer di sebelah kiri untuk menambah berkas baru seperti style.css, app.js, atau data.json.',
      'Anda juga bisa meminta AI langsung: "Buatkan berkas data.json berisi 10 data tiruan produk dan hubungkan ke app.js".',
      'Semua berkas tersimpan secara otomatis di memori lokal browser Anda sehingga tidak akan hilang saat reload.',
      'Untuk mengunduh seluruh proyek ke laptop/PC Anda, klik tombol "Unduh ZIP" (ikon download) di bilah atas AI Agent.',
      'Ekstrak berkas ZIP yang diunduh dan buka "index.html" di browser mana saja untuk menjalankannya secara offline.'
    ],
    tips: 'Anda bisa mengunggah berkas kode lokal ke AI Agent dengan tombol "Import File" untuk diedit bersama AI.',
    keywords: 'multi file, tambah file baru, download zip, export project, import code, offline project'
  },

  // ==================== 6. AI GAMBAR, VISION & OCR ====================
  {
    id: 'img-create',
    category: 'image',
    title: 'Cara Membuat Gambar Berkualitas Ultra-HD (Text-to-Image) di Deepernova AI',
    summary: 'Panduan lengkap merangkai prompt deskriptif untuk menghasilkan lukisan, anime, 3D render, atau foto fotorealistik.',
    solution: [
      'Buka Chatbot Deepernova AI atau tab AI Image Studio.',
      'Ketik instruksi gambar yang diawali dengan kata kunci seperti "Gambarkan", "Buatkan gambar", atau "Draw".',
      'Sertakan detail gaya visual yang diinginkan: Fotorealistik (8k, hyper-detailed, soft lighting), Anime (Makoto Shinkai style, vibrant colors), Cyberpunk (neon lights, futuristic city), atau 3D Clay (cute 3D isometric).',
      'Tekan Enter atau klik tombol Kirim. Model neural generator Deepernova akan memproses dan menyajikan gambar resolusi tinggi dalam beberapa detik.',
      'Klik ikon Download pada sudut gambar untuk menyimpannya dalam resolusi asli tanpa kompresi.'
    ],
    tips: 'Contoh prompt juara: "Gambarkan pemandangan candi Borobudur saat fajar di atas awan, gaya fotografi National Geographic, pencahayaan keemasan lembut, ultra-detailed 8k, sinematik."',
    keywords: 'bikin gambar ai, generate image, text to image, ai art indonesia, foto realistis ai, anime generator'
  },
  {
    id: 'img-modding',
    category: 'image',
    title: 'Cara Mengedit Foto Referensi (Image-to-Image Modding) dengan Vision AI',
    summary: 'Ubah pakaian, latar belakang, atau gaya gambar foto Anda sendiri menjadi anime atau karakter futuristik.',
    solution: [
      'Klik ikon Lampirkan Gambar (klip kertas / kamera) di kolom chat Deepernova.',
      'Pilih foto dari galeri HP atau komputer Anda yang ingin diubah atau dianalisis.',
      'Tambahkan instruksi spesifik di kolom teks (contoh: "Ubah foto ini menjadi karakter anime cyberpunk dengan rambut menyala dan jaket neon, pertahankan bentuk wajah asli").',
      'Kirim pesan. Sistem Vision Deepernova akan menganalisis fitur wajah/objek dan merekonstruksinya sesuai instruksi gaya yang Anda minta.',
      'Jika ingin revisi, cukup balas obrolan: "Kurangi efek cahayanya dan tambahkan kacamata futuristik".'
    ],
    tips: 'Gunakan foto dengan pencahayaan jelas dan wajah menghadap depan untuk hasil rekognisi dan transformasi yang paling akurat.',
    keywords: 'edit foto ai, image to image, modifikasi gambar, ubah jadi anime, filter ai, ganti background ai'
  },
  {
    id: 'chat-ocr-vision',
    category: 'image',
    title: 'Cara Memindai Dokumen, Teks Gambar, dan Struk Belanja (Vision OCR)',
    summary: 'Ekstraksi teks otomatis dari foto struk, tulisan tangan, tabel berkas, atau tangkapan layar.',
    solution: [
      'Unggah foto yang memuat teks atau tabel dengan mengklik tombol kamera / ikon attachment.',
      'Tuliskan instruksi yang Anda butuhkan (contoh: "Tolong transkripsikan teks pada foto ini ke dalam format tabel rapi" atau "Hitung total pengeluaran dari foto struk belanja ini").',
      'Model Vision Deepernova akan membaca karakter secara optik (OCR) dengan tingkat akurasi tinggi dan menyajikan hasilnya seketika.',
      'Hasil transkripsi dapat langsung diekspor menjadi berkas Word (.docx) atau Excel (.xlsx) dengan satu klik tombol "Export".'
    ],
    tips: 'Pastikan sudut foto tidak terlalu miring dan teks memiliki kontras yang cukup jelas terhadap latar belakang.',
    keywords: 'ocr ai, scan foto jadi teks, baca struk ai, transkripsi gambar, vision ai ocr'
  },
  {
    id: 'img-upscale-hd',
    category: 'image',
    title: 'Menggunakan Fitur Upscale HD untuk Meningkatkan Ketajaman Gambar',
    summary: 'Tingkatkan resolusi gambar hasil AI menjadi kualitas super tajam bebas buram untuk dicetak atau wallpaper.',
    solution: [
      'Setiap kali gambar berhasil di-generate di Chatbot, perhatikan tombol "HD" di pojok atas kartu gambar.',
      'Klik tombol "HD" tersebut. Sistem neural upscaler Deepernova akan merekonstruksi detail pixel, menajamkan tekstur, dan melipatgandakan resolusi berkas.',
      'Setelah proses selesai dalam beberapa detik, tombol akan berubah menjadi centang hijau dan gambar akan diperbarui ke versi HD.',
      'Klik gambar untuk memperbesar ke layar penuh dan unduh versi resolusi tinggi.'
    ],
    tips: 'Gambar yang di-upscale ke HD sangat cocok untuk materi cetak banner, poster, thumbnail YouTube, atau wallpaper desktop 4K.',
    keywords: 'upscale hd, perbesar gambar ai, tajamkan foto, hd upscaler, wallpaper 4k'
  },

  {
    id: 'img-sandbox-persistence',
    category: 'image',
    title: 'Persistensi Foto di Sandbox & Solusi Jika AI Gagal Membaca Foto',
    summary: 'Foto yang Anda kirim otomatis tersimpan di Laptop Sandbox sesi tersebut sehingga bisa dipakai ulang di chat berikutnya tanpa unggah ulang.',
    solution: [
      'Simpan Otomatis di Sesi: Setiap foto yang Anda lampirkan pada chat otomatis masuk ke folder Laptop Sandbox ruang sesi saat ini. Pada pesan ke-2, ke-3, dan seterusnya, Anda bisa langsung bilang "crop foto tadi", "analisis ulang angka di foto sebelumnya", atau "ekstrak teks foto yang tadi kukirim".',
      'Solusi Jika Foto Tidak Terbaca: Pastikan file menggunakan format standar JPG, PNG, atau WebP (bukan HEIC rusak atau file > 10MB) dengan pencahayaan cukup terang.',
      'Pilih Model Vision Terbaik: Pastikan model aktif mendukung Vision seperti Qwen 2.5 VL 72B (qwen2.5-vl-72b) atau FreeRouter Auto agar pengenalan objek dan OCR teks berjalan optimal.',
      'Tempel Screenshot Instan: Anda juga dapat menekan Ctrl + V langsung di kotak input chat untuk melampirkan tangkapan layar tanpa perlu menyimpannya dulu.'
    ],
    tips: 'Jika foto terasa terlalu kecil atau buram, potong (crop) bagian teks yang penting terlebih dahulu agar OCR hampir 100% akurat.',
    keywords: 'foto tidak terbaca, persistensi foto, kirim foto, gambar tidak kebaca, sandbox foto, upload gagal, vision error, paste screenshot'
  },

  // ==================== 7. MEMORI OTONOM, RIWAYAT SESI & ALARM ====================
  {
    id: 'mem-session-recall',
    category: 'memory',
    title: 'Cara AI Mengingat Chat Awal di Sesi Panjang (Indeks #1..#N Session Recall)',
    summary: 'Mesin pengindeksan sesi otomatis memastikan AI tetap ingat pesan pertama meski percakapan sudah puluhan chat ke atas.',
    solution: [
      'Penomoran & Label Otomatis: Setiap giliran percakapan di ruang chat Anda diindeks dengan nomor urut (#1, #2, #3, dst.) beserta label topiknya tanpa membebani penggunaan token.',
      'Penelusuran Riwayat Sesi: Jika Anda merujuk topik lama di ruang yang sama (contoh: "kembali ke kode di chat pertama tadi", "apa poin nomor 2 di chat awal?"), AI otomatis menelusuri indeks sesi tersebut untuk mengambil konteks lengkapnya.',
      'Efisien & Anti-Lupa: Anda tetap dapat berdiskusi panjang puluhan pesan tanpa harus menyalin ulang konteks awal secara manual.'
    ],
    tips: 'Sebutkan kata kunci topik atau perkiraan nomor chat (misal "chat awal tentang database") agar AI langsung menemukan bagian persis yang Anda maksud.',
    keywords: 'lupa chat atas, chat awal tidak ingat, session recall, memori panjang, indeks sesi, konteks hilang'
  },
  {
    id: 'mem-how-it-works',
    category: 'memory',
    title: 'Bagaimana Cara Kerja Memori Otonom AI Deepernova (CRUD Otomatis)?',
    summary: 'Sistem memori canggih otonom yang dapat menyimpan, mengingat, memperbarui, dan menghapus preferensi Anda secara cerdas.',
    solution: [
      'Anda tidak perlu mengonfigurasi memori secara manual. Cukup mengobrol seperti biasa dengan AI.',
      'Setiap kali Anda menyebutkan informasi penting (seperti: "Panggil aku Nando", "Aku mahasiswa teknik informatika", "Gunakan selalu bahasa santai tapi sopan"), AI secara mandiri mengenali data tersebut.',
      'AI akan memicu aksi otonom: [MEMORY_SAVE] untuk menyimpan hal baru, atau [MEMORY_UPDATE] untuk memperbarui data yang berubah.',
      'Anda akan melihat kapsul animasi "Menyimpan preferensi ke memori..." di gelembung pesan chat saat AI melakukan tindakan memori.',
      'Pada percakapan berikutnya (bahkan di sesi berbeda), AI akan mengingat konteks Anda tanpa perlu diingatkan kembali.'
    ],
    tips: 'Untuk melihat apa saja yang telah diingat AI, cukup tanyakan di chat: "Apa saja memori yang kamu ingat tentang aku?". AI akan merinci seluruh poin memori aktif Anda.',
    keywords: 'memori ai, autonomous memory, crud memori, ingat profil, memory recall, cot memory'
  },
  {
    id: 'mem-delete-update',
    category: 'memory',
    title: 'Cara Menghapus atau Memperbarui Memori yang Sudah Tidak Relevan',
    summary: 'Hapus preferensi lama secara mudah lewat perintah chat atau tombol pembersih memori.',
    solution: [
      'Cukup katakan di chat: "Lupakan tentang proyek lamaku" atau "Hapus memori bahwa aku suka minum kopi".',
      'AI akan mengeksekusi tag otonom [MEMORY_DELETE] dan menampilkan konfirmasi bahwa memori tersebut telah dihapus secara permanen.',
      'Jika Anda ingin memperbarui preferensi (misal ganti kota domisili), katakan: "Sekarang aku sudah pindah ke Yogyakarta". AI otomatis memperbarui memori lokasi Anda.',
      'Untuk mereset total seluruh memori akun: Buka Pengaturan Chat -> klik "Reset Memori Percakapan".'
    ],
    tips: 'Sistem memori Deepernova memilah data secara terpisah antara Mode Tamu (disimpan di browser Anda) dan Akun Terdaftar (disinkronisasi ke cloud database aman).',
    keywords: 'hapus memori ai, update memori, reset memori, lupa konteks, delete memory'
  },
  {
    id: 'trouble-alarm-sync',
    category: 'memory',
    title: 'Cara Menggunakan Fitur Alarm Mandiri dan Sinkronisasi Pengingat',
    summary: 'Jadwalkan alarm dan pengingat aktivitas sehari-hari cukup dengan memberitahu asisten Deepernova.',
    solution: [
      'Ketik perintah waktu di chat (contoh: "Ingatkan aku untuk rapat kerja jam 14.30 hari ini" atau "Pasang alarm bangun tidur jam 05.00 besok pagi").',
      'AI Deepernova akan mendeteksi waktu dan membuat jadwal alarm di kalender in-app secara otonom.',
      'Jika Anda menggunakan aplikasi Deepernova AI di Android (APK), sistem akan meminta izin notifikasi & alarm, lalu meneruskan jadwal langsung ke aplikasi jam/alarm bawaan smartphone Anda.',
      'Anda dapat melihat seluruh jadwal aktif di menu "AI Calendar & Alarms".'
    ],
    tips: 'Pastikan izin "Alarms & Reminders" dan "Notifications" telah diaktifkan pada pengaturan aplikasi Deepernova di smartphone Android Anda.',
    keywords: 'alarm ai, sinkronisasi alarm hp, pengingat otomatis, pasang alarm chat, reminder android'
  },

  // ==================== 8. CLOUD VAULT 3GB & MANAJEMEN BERKAS ====================
  {
    id: 'drive-cloud-vault',
    category: 'drive',
    title: 'Apa itu Deepernova Cloud Vault 3GB dan Cara Menggunakannya?',
    summary: 'Ruang penyimpanan berkas cloud pribadi terenkripsi untuk menyimpan dokumen skripsi, laporan, dan hasil karya AI Anda.',
    solution: [
      'Kapasitas Gratis: Pengguna terdaftar mendapatkan ruang penyimpanan gratis sebesar 3 GB yang diamankan dengan enkripsi zero-trust SHA-256.',
      'Cara Membuka: Klik menu "Drive" atau "Cloud Vault" di bilah navigasi utama.',
      'Unggah Berkas: Seret dan lepas (drag-and-drop) dokumen Word (.docx), Excel (.xlsx), presentasi PPT (.pptx), PDF, atau gambar ke dalam Cloud Vault.',
      'Akses Terintegrasi: Semua dokumen yang dihasilkan dari AI Agent dan Chatbot dapat langsung disimpan ke Cloud Vault dengan satu klik.',
      'Unduh Kapan Saja: Buka dokumen Anda dari smartphone, tablet, atau komputer lain secara tersinkronisasi.'
    ],
    tips: 'Gunakan Cloud Vault sebagai brankas cadangan untuk berkas skripsi dan makalah Anda agar tidak hilang saat perangkat Anda bermasalah.',
    keywords: 'cloud vault, drive 3gb, penyimpanan berkas ai, simpan dokumen skripsi, brankas cloud'
  },
  {
    id: 'drive-security-protocol',
    category: 'drive',
    title: 'Protokol Keamanan Enkripsi SHA-256 dan Zero-Trust Shield',
    summary: 'Bagaimana Deepernova melindungi kerahasiaan dokumen dan aset riset Anda dari akses pihak luar.',
    solution: [
      'Enkripsi End-to-End: Seluruh data yang diunggah ke Cloud Vault dienkripsi saat transit (TLS 1.3) dan saat disimpan di server (at-rest) menggunakan standar AES/SHA-256.',
      'Isolasi Data Pengguna: Database Deepernova mengisolasi ruang berkas per user ID; pengguna lain tidak memiliki akses ke berkas Anda.',
      'Tanpa Pelatihan Model pada Dokumen Privat: Deepernova Corp tidak menggunakan dokumen pribadi yang diunggah ke Cloud Vault untuk melatih model publik.',
      'Penghapusan Permanen: Saat Anda menghapus berkas dari Cloud Vault, berkas tersebut dihapus secara permanen dari server tanpa jejak tersembunyi.'
    ],
    tips: 'Selalu gunakan kata sandi akun yang kuat dan jangan gunakan kata sandi yang sama dengan akun platform lain.',
    keywords: 'keamanan berkas, enkripsi sha-256, zero trust drive, privasi dokumen, keamanan cloud'
  },

  // ==================== 9. SHORTCUT & PRODUKTIVITAS CEPAT ====================
  {
    id: 'shortcut-keys-list',
    category: 'shortcuts',
    title: 'Daftar Shortcut Keyboard Lengkap untuk Akselerasi Produktivitas',
    summary: 'Kombinasi tombol keyboard cepat untuk mengirim pesan, membuat baris baru, membatalkan stream, dan navigasi cepat.',
    solution: [
      'Enter: Mengirim pesan langsung ke AI.',
      'Shift + Enter: Membuat baris baru (newline) di dalam kotak input teks tanpa mengirim.',
      'Escape (Esc): Menghentikan proses generasi respons AI secara seketika (Instant Stop Stream).',
      'Ctrl + K (atau Cmd + K): Membuka pencarian cepat atau navigasi menu.',
      'Ctrl + /: Menampilkan panduan bantuan cepat.',
      'Tombol Salin Kode: Klik tombol "Salin" di sudut kanan atas setiap blok kode pemrograman untuk menyalin kode utuh ke clipboard.'
    ],
    tips: 'Saat menulis prompt panjang dengan beberapa butir poin, gunakan Shift + Enter untuk merapikan paragraf sebelum mengirim dengan Enter.',
    keywords: 'shortcut keyboard, tombol cepat, enter shift enter, stop stream esc, salin kode cepat'
  },
  {
    id: 'qna-html-interactive',
    category: 'shortcuts',
    title: 'Membuat QnA & Kuis Interaktif Desain HTML Sendiri (Kartu QnA → HTML Viewer)',
    summary: 'Minta AI membuat kuis, latihan soal, atau flashcard yang tampil rapi sebagai Kartu QnA minimalis dan membuka Viewer HTML interaktif saat diklik.',
    solution: [
      'Cukup kirim permintaan seperti: "Buatkan QnA interaktif 8 soal tentang Tata Surya" atau "Bikinkan latihan soal UTBK Penalaran Matematika lengkap dengan pembahasan".',
      'Desain Khusus Mandiri: AI merancang tampilan HTML5/CSS/JS khusus bertema sesuai materi Anda — langsung muncul di chat sebagai Kartu QnA ringkas tanpa memenuhi layar dengan blok kode mentah.',
      'Klik Kartu untuk Membuka Viewer HTML: Klik Kartu QnA tersebut untuk membuka tampilan Viewer HTML interaktif (dilengkapi progress bar, feedback jawaban langsung, pembahasan, skor akhir, tombol ulangi, serta sakelar Desktop/Mobile).',
      'Buka Layar Penuh: Klik tombol "Tab Baru" di sudut kanan atas Viewer QnA untuk mengerjakannya di tab browser terpisah.'
    ],
    tips: 'Anda bebas menentukan tema visual QnA-nya, misalnya "buat kuis sejarah bergaya koran klasik" atau "kuis coding tema gelap neon".',
    keywords: 'qna, kuis interaktif, quiz html, kartu qna, latihan soal, flashcard, html viewer, tes pilihan ganda'
  },
  {
    id: 'charts-and-svg-guide',
    category: 'shortcuts',
    title: 'Panduan Grafik Data (Pie/Bar/Line Chart) & Diagram/Ilustrasi SVG Terpusat',
    summary: 'Aturan penampilan grafik agar selalu relevan dengan data serta cara membuat ilustrasi/diagram SVG berkualitas tinggi.',
    solution: [
      'Grafik Hanya Saat Relevan: AI tidak lagi memunculkan Pie Chart secara acak pada teks biasa. Grafik hanya dibuat jika Anda memintanya atau data numerik memang tepat divisualisasikan.',
      'Pemilihan Jenis Grafik yang Tepat: Pie Chart khusus untuk komposisi proporsi 3–6 kategori yang berjumlah 100%, Bar Chart untuk perbandingan kategori, dan Line Chart untuk tren deret waktu.',
      'Gambar & Diagram SVG Langsung di Chat: Minta AI membuat diagram arsitektur, flowchart, ikon, atau ilustrasi vektor ("Gambarkan SVG ...") — AI memakai kanvas viewBox terpusat rapi dan menampilkannya langsung secara interaktif di chat.'
    ],
    tips: 'Sebutkan jenis grafik yang diinginkan secara eksplisit (misal "Buatkan Bar Chart perbandingan...") agar tampilan langsung sesuai kebutuhan presentasi Anda.',
    keywords: 'pie chart, bar chart, line chart, grafik, chart, svg, ilustrasi svg, diagram vektor'
  },
  {
    id: 'format-markdown-katex',
    category: 'shortcuts',
    title: 'Format Teks Kaya: Markdown, KaTeX Formula Matematika, dan Tabel Rapi',
    summary: 'Cara menampilkan rumus matematika cantik, format cetak tebal/miring, dan tabel terstruktur rapi.',
    solution: [
      'Cetak Tebal & Miring: Gunakan **teks tebal** untuk penekanan penting dan *teks miring* untuk istilah asing.',
      'Rumus Matematika (KaTeX): Gunakan tanda dolar $ E = mc^2 $ untuk rumus sebaris (inline) atau $$ \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} $$ untuk rumus blok besar di tengah.',
      'Tabel Markdown: AI Deepernova otomatis merender tabel dengan garis pemisah yang rapi dan responsif di layar ponsel maupun desktop.',
      'Blok Kode Pemrograman: Ditampilkan dengan syntax highlighting sesuai bahasa (JavaScript, Python, HTML, CSS, SQL, C++, Java, dll).'
    ],
    tips: 'Jika ingin AI membuatkan rumus matematika untuk makalah, minta dengan instruksi: "Tuliskan rumus dalam format KaTeX / LaTeX standar agar rapi".',
    keywords: 'markdown format, katex matematika, rumus latex, tabel markdown, syntax highlighting'
  },

  // ==================== 10. PEMECAHAN KENDALA & TROUBLESHOOTING ====================
  {
    id: 'trouble-ask-ai-help',
    category: 'troubleshooting',
    title: 'Tanya Kendala Langsung ke AI (AI Membaca Buku Panduan Help Us Otomatis)',
    summary: 'Jika bingung atau mengalami kendala saat memakai DeeperNova, cukup tanyakan langsung di chat — AI otomatis membaca panduan resmi ini.',
    solution: [
      'Anda tidak harus selalu keluar dari ruang obrolan untuk mencari solusi kendala penggunaan DeeperNova AI.',
      'Cukup ketik kendala Anda langsung di chat, misalnya: "Kenapa preview webku blank?", "Cara rewind file di sandbox gimana?", atau "Kenapa foto yang kukirim tidak terbaca?".',
      'AI DeeperNova akan otomatis membaca Buku Panduan Help Us resmi di latar belakang (seperti membaca skill) dan memandu langkah penyelesaiannya satu per satu secara akurat.'
    ],
    tips: 'Ceritakan gejala singkat atau pesan error yang muncul agar AI langsung menarik artikel panduan yang paling tepat.',
    keywords: 'tanya bantuan ai, help us, baca panduan, kendala deepernova, butuh bantuan, error deepernova, cara pakai deepernova'
  },
  {
    id: 'trouble-clipboard-sidebar-ui',
    category: 'troubleshooting',
    title: 'Pratinjau Tempel Teks Salinan (Bisa Diedit) & Arti Ikon Putar di Sidebar',
    summary: 'Cara mengedit pratinjau teks panjang yang ditempel di kolom chat serta memahami indikator proses latar belakang di sidebar.',
    solution: [
      'Pratinjau & Edit Teks Salinan: Saat Anda menempel (paste) teks panjang ke kolom chat, muncul kartu pratinjau salinan minimalis agar kotak input tetap rapi. Klik kartu pratinjau tersebut untuk membuka jendela edit simpel jika ingin merevisi isi salinan sebelum dikirim.',
      'Ikon Putar Halus di Sidebar: Jika di sebelah judul sesi di sidebar muncul ikon lingkaran berputar halus, artinya AI sedang menyelesaikan jawaban di latar belakang server. Anda aman berpindah ke chat lain lalu kembali kapan saja tanpa membatalkan proses.',
      'Menu Upload di HP Android & iOS: Menu lampiran foto/dokumen otomatis menyesuaikan posisi layar baik saat tampilan sambutan awal (greeting) maupun saat percakapan berlangsung agar tidak terpotong (offside).'
    ],
    tips: 'Jika tampilan tombol terasa belum terbarui setelah update aplikasi, lakukan Hard Refresh (Ctrl + Shift + R di PC atau tutup & buka ulang tab browser di HP).',
    keywords: 'tempel teks, paste, salinan, pratinjau salinan, edit salinan, sidebar loading, ikon putar, menu upload hp, offside layar'
  },
  {
    id: 'trouble-mobile-keyboard',
    category: 'troubleshooting',
    title: 'Solusi: Tombol Kirim / Pilihan Model Terpotong di Layar HP Android & iOS',
    summary: 'Panduan tata letak responsif pada smartphone agar seluruh tombol navigasi dan keyboard pas di layar.',
    solution: [
      'Versi terbaru Deepernova telah dilengkapi Liquid Squircle Viewport Lock yang mencegah elemen keluar dari batas layar ponsel.',
      'Jika tombol kirim terasa terdorong oleh keyboard virtual: Cukup ketuk area pesan obrolan sekali untuk menutup keyboard virtual.',
      'Pastikan Anda tidak memperbesar (zoom) browser melampaui 100%. Gunakan zoom normal untuk tampilan yang pas.',
      'Pada aplikasi Android (APK): Pastikan aplikasi telah diperbarui ke versi rilis terbaru dengan tata letak adaptif penuh.',
      'Mode Lanskap vs Potret: Tampilan dioptimalkan untuk mode potret tegak agar kolom obrolan dan tombol aksi berada dalam jangkauan satu jempol.'
    ],
    tips: 'Gunakan browser Google Chrome atau Safari versi terbaru untuk pengalaman animasi CSS yang paling mulus di smartphone.',
    keywords: 'tombol terpotong di hp, keyboard nutupi tombol, responsive mobile, bug layar hp, tombol kirim hilang'
  },
  {
    id: 'trouble-offline-guest',
    category: 'troubleshooting',
    title: 'Solusi: Chatbot Lambat Merespons atau Muncul Pesan "Koneksi Terputus"',
    summary: 'Langkah pemulihan cepat saat jaringan mengalami gangguan atau terjadi hambatan respons server.',
    solution: [
      'Periksa koneksi internet perangkat Anda. Deepernova memerlukan koneksi aktif untuk terhubung ke mesin inferensi neural.',
      'Jika respons terhenti di tengah jalan (streaming macet), klik tombol "Regenerate / Coba Lagi" di bawah pesan terakhir.',
      'Cobalah muat ulang (reload) halaman browser. Jika menggunakan aplikasi Android, tutup aplikasi dari daftar recent apps lalu buka kembali.',
      'Bersihkan cache peramban dengan menekan kombinasi tombol Ctrl + Shift + R (di Windows) atau Cmd + Shift + R (di Mac).',
      'Pastikan Anda tidak menggunakan VPN yang memblokir request API atau memiliki latensi sangat tinggi.'
    ],
    tips: 'Mode Tamu (Guest Mode) tetap dapat menyimpan riwayat obrolan di penyimpanan lokal perangkat Anda tanpa risiko kehilangan pesan saat refresh.',
    keywords: 'koneksi terputus, chat macet, ai tidak merespons, reload cache, connection error'
  },
  {
    id: 'trouble-stream-stalled',
    category: 'troubleshooting',
    title: 'Solusi: Jawaban AI Terhenti di Tengah Jalan atau Teks Terpotong',
    summary: 'Cara melanjutkan pembuatan jawaban yang terpotong karena batas panjang respons atau gangguan sinyal.',
    solution: [
      'Jika AI terhenti di tengah kode pemrograman atau paragraf panjang, cukup ketik di chat: "Lanjutkan dari kalimat terakhir di atas".',
      'AI Deepernova dengan memori konteks 1 Juta Token akan membaca titik potong terakhir dan meneruskan kalimatnya secara mulus tanpa mengulang dari awal.',
      'Jika terjadi kesalahan server sekilas (500 atau 502), klik ikon panah melingkar (Regenerate) di pojok bawah gelembung AI untuk mencoba kembali secara otomatis.',
      'Periksa apakah kuota internet Anda stabil untuk menjaga koneksi Server-Sent Events (SSE) tetap terbuka.'
    ],
    tips: 'Untuk tugas coding yang sangat panjang, mintalah AI membaginya ke beberapa fungsi atau berkas terpisah agar proses streaming berjalan lebih cepat.',
    keywords: 'jawaban terpotong, teks macet, streaming terhenti, lanjutkan chat, regenerate response'
  },
  {
    id: 'trouble-localstorage-quota',
    category: 'troubleshooting',
    title: 'Solusi: Penyimpanan Lokal Browser Penuh (QuotaExceededError)',
    summary: 'Cara mengosongkan cache percakapan dan berkas sementara di browser agar aplikasi kembali gesit.',
    solution: [
      'Browser memiliki batas penyimpanan lokal (biasanya 5MB-10MB untuk localStorage per domain).',
      'Jika Anda menyimpan ratusan gambar hasil generate di Mode Tamu, kuota ini bisa mendekati batas.',
      'Solusi 1: Hapus sesi obrolan yang sudah tidak terpakai dengan mengklik ikon tempat sampah pada daftar riwayat chat di bilah samping.',
      'Solusi 2: Hubungkan akun Anda (Daftar / Masuk). Dengan akun terdaftar, riwayat dan berkas gambar Anda disimpan di cloud database aman, bukan di memori lokal browser.',
      'Solusi 3: Di Pengaturan Browser, bersihkan "Cookies and Site Data" khusus untuk deepernova.com jika ingin mereset total.'
    ],
    tips: 'Unduh berkas gambar atau dokumen penting ke laptop/HP Anda sebelum menghapus riwayat obrolan.',
    keywords: 'quota exceeded error, localstorage penuh, browser memory full, bersihkan cache chat'
  },

  // ==================== 11. AKUN, KEAMANAN & PRIVASI ====================
  {
    id: 'account-guest-vs-login',
    category: 'account',
    title: 'Perbedaan Mode Tamu (Guest Mode) dan Akun Terdaftar di Deepernova',
    summary: 'Nikmati akses langsung tanpa login atau buat akun gratis untuk sinkronisasi multi-perangkat.',
    solution: [
      'Mode Tamu (Guest Mode): Anda bisa langsung memakai seluruh fitur Deepernova (Chat, AI Agent, Bikin Gambar, Cloud Vault) tanpa perlu mendaftar atau login. Riwayat disimpan di browser lokal perangkat.',
      'Akun Terdaftar: 100% gratis selamanya. Keunggulannya: riwayat percakapan, proyek AI Agent, berkas Cloud Vault, dan memori otonom tersinkronisasi otomatis di semua laptop, PC, dan smartphone Anda.',
      'Cara Mendaftar: Klik tombol "Masuk / Daftar" di pojok kanan atas, masukkan nama pengguna, email, dan kata sandi baru.',
      'Jika Anda beralih dari Mode Tamu ke Akun Terdaftar, sistem CloudSync Deepernova akan secara otomatis menawarkan opsi penggabungan riwayat lokal ke akun Anda.'
    ],
    tips: 'Sangat disarankan membuat akun agar hasil karya gambar dan dokumen penting Anda dapat dibuka kembali kapan saja dari perangkat lain.',
    keywords: 'mode tamu, guest mode, daftar akun gratis, sync antar perangkat, login deepernova'
  },
  {
    id: 'trouble-security',
    category: 'account',
    title: 'Keamanan Data & Privasi: Apakah Percakapan dan Dokumen Saya Aman?',
    summary: 'Komitmen perlindungan data tingkat perbankan, enkripsi komunikasi, dan sistem proteksi anti-reverse engineering.',
    solution: [
      'Enkripsi Data: Semua transmisi antara browser/aplikasi Anda dan server Deepernova dilindungi protokol HTTPS/TLS 1.3 dengan header keamanan modern (Helmet, CORP, COOP, Anti-Clickjacking).',
      'Isolasi Sandboxing: Eksekusi kode di AI Agent berjalan di sandbox iframe yang terisolasi ketat sehingga aman dari skrip berbahaya.',
      'Perlindungan Anti-Reverse Engineering: Seluruh bundle aplikasi produksi diminifikasi secara agresif dengan penghapusan otomatis sourcemap dan console debug agar kode tidak dapat dibongkar oleh pihak luar.',
      'Hak Cipta Sepenuhnya Milik Anda: Seluruh kode yang dibuat di AI Agent, karya visual AI, serta dokumen Word/Excel/PPT yang dihasilkan adalah 100% hak milik Anda untuk keperluan komersial maupun akademis.',
      'Tidak Menjual Data: Deepernova Corp tidak pernah menjual data pribadi, riwayat percakapan, atau aset pengguna kepada pihak ketiga mana pun.'
    ],
    tips: 'Anda dapat menghapus seluruh riwayat percakapan Anda kapan saja melalui tombol "Hapus Riwayat" di bilah samping.',
    keywords: 'keamanan data, privasi ai deepernova, enkripsi ssl, anti reverse engineering, hak cipta karya ai'
  },
  {
    id: 'account-ceo-info',
    category: 'account',
    title: 'Sejarah Pendirian Organisasi Nirlaba DeeperNova & Kisah Perjuangan Ferry Fernando',
    summary: 'Kisah nyata pendirian DeeperNova di kamar kontrakan Tangerang oleh Ferry Fernando di usia 19 tahun sebagai organisasi nirlaba untuk menghadirkan AGI cerdas dan gratis bagi seluruh umat manusia.',
    solution: [
      'Organisasi Nirlaba yang Didirikan di Tangerang: DeeperNova didirikan di Tangerang oleh Ferry Fernando pada usia 19 tahun. DeeperNova bukan sebuah perusahaan komersial, melainkan sebuah organisasi nirlaba (non-profit) dengan misi membuat AGI (Artificial General Intelligence) yang cerdas agar dapat dirasakan oleh seluruh manusia secara gratis.',
      'Masa Kecil di Kalimantan, Laptop Pertama (2010), & Aplikasi "Heyyow Chat": Masa kecil Ferry Fernando dihabiskan di pinggiran hutan Kalimantan bersama kedua orang tuanya karena sang ayah, Muhammad Marwan, bekerja di pabrik kelapa sawit di sana. Berkat pengalaman kerja di pabrik sawit, ayahnya sangat mahir komputer dan Microsoft Excel. Sejak TK pada tahun 2010, Ferry sudah dibelikan laptop Intel Core i3 Generasi ke-3 yang sangat canggih pada zamannya. Dari sana Ferry mulai belajar mengetik perintah di CMD (Command Prompt) dan menulis program di Notepad, lalu mengunduh Sublime Text dan membangun aplikasi pertamanya bernama Heyyow Chat (aplikasi chat full HTML tanpa backend yang akhirnya ia tinggalkan karena terlalu kompleks bagi anak kecil saat itu dan seiring munculnya WhatsApp). Keluarganya kemudian pindah ke Kebumen, Jawa Tengah (tempat ayahnya sempat menjadi sales garam), lalu saat Ferry duduk di kelas 2 SD ayahnya merantau ke Cikarang untuk bekerja di kantor berkat kemahiran komputer dan Excel-nya.',
      'InaSkills Elektronika & Pukulan Hidup di Usia 17 Tahun: Sebagai anak biasa dari Kebumen, Jawa Tengah, Ferry mengikuti lomba Electronics Application (InaSkills) hingga tingkat Provinsi namun gagal lolos dari provinsi ke tingkat nasional. Di tahap lomba elektronika inilah Ferry memiliki pengalaman coding pertamanya melalui bahasa Assembly dan C sekaligus membentuk kemampuan elektronika tingkat hardware. Pada usia 17 tahun, perceraian orang tuanya memukul batinnya secara telak hingga ia harus berjualan tempe bersama ibunya di ruang tamu.',
      'Perjuangan Mencari Kerja — Dari Pencuci Piring di Malmilk hingga PT Gajah Tunggal Tbk: Sempat pusing mencari kerja ke mana-mana karena tidak ada yang menerima — bahkan gagal diterima saat melamar di Daihatsu karena ketatnya persaingan psikotes — Ferry rela bekerja sebagai pencuci piring di sebuah restoran bernama Malmilk dengan gaji Rp50.000 sehari demi bertahan hidup sampai bisa mendapat pekerjaan di kota. Lamarannya kemudian dipanggil oleh dua perusahaan sekaligus, yaitu pabrik motor Yamaha di Pulogadung dan PT Gajah Tunggal Tbk. Ia memilih PT Gajah Tunggal Tbk karena perusahaan tersebut membuka peluang bagi pekerja magang untuk diangkat menjadi karyawan tetap (kartap), sehingga ia berpeluang menjadi karyawan tetap sekaligus mengumpulkan modal untuk membangun DeeperNova.',
      'Merakit Komputer Pertama di Kamar Kontrakan (i7-3770K, RAM 8 GB, RTX 3080 Ti / 3090 Ti): Langkah pertama DeeperNova dimulai dari hasil kerja Ferry sendiri di PT Gajah Tunggal Tbk dengan membeli GPU RTX 3090 Ti / RTX 3080 Ti. Komputer pertama yang dirakitnya di kamar kontrakan bermodal prosesor Intel Core i7-3770K, RAM 8 GB, dan RTX 3080 Ti. Ia membayar sewa kontrakan Rp450.000 setiap bulan ditambah Rp150.000 lagi untuk biaya listrik karena komputernya menyala 24 jam penuh. Di kamar kontrakan itulah ia belajar machine learning dan membangun deepernova.com. Berkat optimasi siang dan malam tanpa henti di komputer sekecil itu (i7-3770K, RAM 8 GB, RTX 3080 Ti), seluruh sistem Search Engine, AI, dan Sandbox dapat berjalan bersamaan dan tetap melayani pengguna dengan baik.',
      'Peluncuran Model 2026 & Filosofi Kemanusiaan DeeperNova AI: Pada tahun 2026, DeeperNova meluncurkan model AI di bawah kendali Ferry Fernando. Apapun caranya, Ferry Fernando hanya ingin memberikan akses AI gratis kepada seluruh orang. Ia yakin bahwa di dunia ini banyak sekali orang yang sedang merasa sedih seperti saat dirinya dulu bersedih namun tidak ada satu pun yang mendengarkan — itulah alasan ia menciptakan DeeperNova AI agar dapat dinikmati semua orang, mendengarkan keluh kesah siapa saja, dan menemani obrolan panjang tanpa perlu berlangganan Pro.'
    ],
    tips: 'Klik kartu profil di bagian bawah halaman ini untuk membaca kisah lengkap pendirian organisasi nirlaba DeeperNova.',
    keywords: 'ferry fernando, sejarah deepernova, kisah deepernova, organisasi nirlaba, non profit, tangerang, kebumen, kalimantan, muhammad marwan, heyyow chat, inaskills, elektronika, assembly, malmilk, pencuci piring, daihatsu, yamaha pulogadung, pt gajah tunggal tbk, kontrakan, i7 3770k, rtx 3080ti, rtx 3090ti, jualan tempe, pendiri deepernova'
  }
];

const CATEGORIES = [
  { id: 'all', label: 'Semua Topik', icon: 'fa-layer-group' },
  { id: 'models', label: 'Model AI & Nalar', icon: 'fa-brain' },
  { id: 'search', label: 'Pencarian Web Real-Time', icon: 'fa-globe' },
  { id: 'api', label: 'Developer API Console', icon: 'fa-bolt' },
  { id: 'aiagent', label: 'AI Agent (Autonomous)', icon: 'fa-robot' },
  { id: 'image', label: 'AI Gambar, Vision & OCR', icon: 'fa-wand-magic-sparkles' },
  { id: 'memory', label: 'Memori Otonom & Alarm', icon: 'fa-clock' },
  { id: 'drive', label: 'Cloud Vault 3GB & File', icon: 'fa-cloud' },
  { id: 'shortcuts', label: 'Shortcut & Produktivitas', icon: 'fa-keyboard' },
  { id: 'troubleshooting', label: 'Solusi Error & Kendala', icon: 'fa-circle-question' },
  { id: 'account', label: 'Akun, Keamanan & Privasi', icon: 'fa-shield-halved' }
];

export default function HelpCenter({ onNavigate }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [expandedId, setExpandedId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [showCeoModal, setShowCeoModal] = useState(false);

  // Mobile Back Button / Gesture Integration for Help Center
  useEffect(() => {
    if (!showCeoModal) return;
    return registerBackHandler(() => {
      setShowCeoModal(false);
      return true;
    }, 25);
  }, [showCeoModal]);

  const filteredData = useMemo(() => {
    return HELP_DATA.filter(item => {
      const matchCategory = activeCategory === 'all' || item.category === activeCategory;
      if (!matchCategory) return false;

      if (!searchQuery.trim()) return true;
      const query = searchQuery.toLowerCase();
      return (
        item.title.toLowerCase().includes(query) ||
        item.summary.toLowerCase().includes(query) ||
        item.keywords.toLowerCase().includes(query) ||
        item.solution.some(s => s.toLowerCase().includes(query)) ||
        (item.tips && item.tips.toLowerCase().includes(query))
      );
    });
  }, [searchQuery, activeCategory]);

  const toggleExpand = (id) => {
    setExpandedId(prev => (prev === id ? null : id));
  };

  const copyTip = (text, id) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  return (
    <div className="help-center-wrapper">
      {/* Top Ambient Glow (Orange Glow) */}
      <div className="help-ambient-glow" />

      {/* Header Bar */}
      <header className="help-header">
        <div className="help-header-content">
          <h1 className="help-title">
            Pusat Bantuan &amp; <span className="gradient-text">Solusi Pintar</span>
          </h1>

          <p className="help-subtitle">
            Ensiklopedia panduan resmi Deepernova AI: panduan model AI, pencarian web real-time, developer API, AI Agent, Cloud Vault, AI gambar, dan solusi kendala teknis.
          </p>

          {/* Search Box */}
          <div className="help-search-container">
            <i className="fa-solid fa-magnifying-glass search-icon" />
            <input
              type="text"
              className="help-search-input"
              placeholder="Cari solusi kendala (contoh: sandbox, rewind, qna html, foto tidak terbaca, tab gambar, api key, koneksi terputus)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button className="clear-search-btn" onClick={() => setSearchQuery('')} title="Hapus pencarian">
                <i className="fa-solid fa-xmark" />
              </button>
            )}
          </div>

          {/* Quick Action Navigation Buttons */}
          <div className="help-quick-nav">
            <button className="quick-nav-pill" onClick={() => onNavigate?.('chat')}>
              <i className="fa-solid fa-comments" /> Masuk Chat
            </button>
            <button className="quick-nav-pill" onClick={() => onNavigate?.('api')}>
              <i className="fa-solid fa-bolt" /> Developer API
            </button>
            <button className="quick-nav-pill" onClick={() => onNavigate?.('agent')}>
              <i className="fa-solid fa-code" /> AI Agent
            </button>
            <button className="quick-nav-pill" onClick={() => onNavigate?.('office')}>
              <i className="fa-solid fa-cloud" /> Cloud Vault
            </button>
            <button className="quick-nav-pill highlight" onClick={() => setShowCeoModal(true)}>
              <i className="fa-solid fa-user-tie" /> Profil CEO &amp; Misi
            </button>
            <button className="quick-nav-pill" onClick={() => onNavigate?.('landing')}>
              <i className="fa-solid fa-house" /> Beranda
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="help-main-body">
        {/* Category Tabs */}
        <div className="help-category-bar">
          {CATEGORIES.map(cat => (
            <button
              key={cat.id}
              className={`category-tab ${activeCategory === cat.id ? 'active' : ''}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              <i className={`fa-solid ${cat.icon}`} />
              <span>{cat.label}</span>
            </button>
          ))}
        </div>

        {/* Results Counter */}
        <div className="help-results-info">
          <span>Menampilkan <strong>{filteredData.length}</strong> artikel panduan &amp; solusi terverifikasi</span>
          {searchQuery && (
            <span className="search-filter-tag">
              Kata kunci: "{searchQuery}"
            </span>
          )}
        </div>

        {/* Knowledge Articles Accordion List */}
        <div className="help-articles-list">
          {filteredData.length === 0 ? (
            <div className="help-empty-state">
              <i className="fa-solid fa-circle-exclamation empty-icon" />
              <h3>Tidak ada panduan yang cocok dengan pencarian</h3>
              <p>Coba gunakan kata kunci lain seperti "Model", "API", "Pencarian", "Word", atau "Kode".</p>
              <button className="reset-filter-btn" onClick={() => { setSearchQuery(''); setActiveCategory('all'); }}>
                Tampilkan Semua Panduan
              </button>
            </div>
          ) : (
            filteredData.map(item => {
              const isExpanded = expandedId === item.id;
              return (
                <article key={item.id} className={`help-card ${isExpanded ? 'expanded' : ''}`}>
                  <button
                    className="help-card-header"
                    onClick={() => toggleExpand(item.id)}
                    aria-expanded={isExpanded}
                  >
                    <div className="card-header-left">
                      <span className="card-category-tag">
                        {CATEGORIES.find(c => c.id === item.category)?.label || item.category}
                      </span>
                      <h2 className="card-title">{item.title}</h2>
                      <p className="card-summary">{item.summary}</p>
                    </div>
                    <div className="card-header-right">
                      <i className={`fa-solid fa-chevron-down expand-icon ${isExpanded ? 'rotated' : ''}`} />
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="help-card-content">
                      <div className="steps-wrapper">
                        <h4 className="steps-heading">
                          <i className="fa-solid fa-list-check" /> Langkah-Langkah Panduan &amp; Solusi:
                        </h4>
                        <ol className="steps-list">
                          {item.solution.map((step, idx) => (
                            <li key={idx} className="step-item">
                              <span className="step-number">{idx + 1}</span>
                              <span className="step-text">{step}</span>
                            </li>
                          ))}
                        </ol>
                      </div>

                      {item.tips && (
                        <div className="tips-box">
                          <div className="tips-header">
                            <span className="tips-title">
                              <i className="fa-solid fa-lightbulb" /> Tips Juara &amp; Rekomendasi Prompt:
                            </span>
                            <button
                              className="copy-tip-btn"
                              onClick={() => copyTip(item.tips, item.id)}
                              title="Salin Tips"
                            >
                              <i className={`fa-solid ${copiedId === item.id ? 'fa-check' : 'fa-copy'}`} />
                              <span>{copiedId === item.id ? 'Tersalin!' : 'Salin'}</span>
                            </button>
                          </div>
                          <p className="tips-text">{item.tips}</p>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>

        {/* Authority Organization Footer Card with Click Action */}
        <section className="help-authority-footer">
          <div className="authority-card clickable" onClick={() => setShowCeoModal(true)}>
            <div className="authority-avatar-container">
              <img src="/logo512.png" alt="Logo Resmi DeeperNova AI — Organisasi Nirlaba" className="authority-avatar-img" />
              <span className="verified-badge-mini" title="Terverifikasi">✓</span>
            </div>
            <div className="authority-text">
              <div className="authority-badge-row">
                <span className="auth-pill-badge">ORGANISASI NIRLABA • PENDIRI</span>
                <span className="auth-action-hint">Klik untuk membaca kisah pendirian &amp; misi ➔</span>
              </div>
              <h3>Ferry Fernando — DeeperNova (Non-Profit)</h3>
              <p className="authority-quote">
                "Membangun AGI yang cerdas agar dapat dirasakan seluruh manusia secara gratis, mendengarkan keluh kesah siapa saja, dan menemani obrolan panjang tanpa perlu berlangganan Pro."
              </p>
              <div className="authority-links">
                <span className="auth-link">
                  <i className="fa-brands fa-instagram" /> @ferryfernandoo_
                </span>
                <span className="auth-divider">•</span>
                <span className="auth-tag">Didirikan di Tangerang (Usia 19 Tahun)</span>
                <span className="auth-divider">•</span>
                <span className="auth-tag">Domain: deepernova.com</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Founder & Non-Profit Mission Modal */}
      {showCeoModal && (
        <div className="ceo-exec-overlay" onClick={() => setShowCeoModal(false)} role="dialog" aria-modal="true" aria-label="Kisah Pendirian DeeperNova">
          <div className="ceo-exec-card" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="ceo-exec-close" onClick={() => setShowCeoModal(false)} aria-label="Tutup">
              <i className="fa-solid fa-xmark" />
            </button>

            <div className="ceo-exec-banner">
              <div className="ceo-exec-banner-glow" aria-hidden="true" />
              <div className="ceo-exec-avatar-ring">
                <img src="/logo512.png" alt="Logo DeeperNova AI" className="ceo-exec-avatar" />
                <span className="ceo-exec-verified" title="Terverifikasi">
                  <i className="fa-solid fa-check" />
                </span>
              </div>
              <h2 className="ceo-exec-name">Ferry Fernando</h2>
              <p className="ceo-exec-role">Pendiri DeeperNova (Organisasi Nirlaba)</p>
              <span className="ceo-exec-loc">Didirikan di Tangerang · Asal Kebumen, Jawa Tengah</span>
            </div>

            <div className="ceo-exec-body">
              <blockquote className="ceo-exec-quote">
                “Di dunia ini banyak sekali orang yang sedang merasa sedih namun tidak ada yang mendengarkan. DeeperNova dibangun agar AI cerdas dapat dirasakan seluruh manusia secara gratis dan menemani obrolan panjang tanpa perlu berlangganan Pro.”
              </blockquote>

              <div className="ceo-exec-stats">
                <div className="ceo-exec-stat">
                  <strong>Nirlaba</strong>
                  <span>100% Gratis</span>
                </div>
                <div className="ceo-exec-stat">
                  <strong>i7-3770K</strong>
                  <span>3080 Ti / 3090 Ti</span>
                </div>
                <div className="ceo-exec-stat">
                  <strong>Tangerang</strong>
                  <span>Kamar Kontrakan</span>
                </div>
              </div>

              <p className="ceo-exec-bio">
                Didirikan oleh Ferry Fernando pada usia 19 tahun di kamar kontrakan Tangerang (sewa Rp450.000/bulan + listrik Rp150.000/bulan menyala 24 jam) dari hasil kerjanya di PT Gajah Tunggal Tbk setelah melewati perjalanan panjang dari pinggiran hutan Kalimantan, Kebumen, lomba elektronika InaSkills (Assembly &amp; C), berjualan tempe bersama ibunya di usia 17 tahun, hingga menjadi pencuci piring di restoran Malmilk dengan upah Rp50.000/hari.
              </p>

              <div className="ceo-exec-actions">
                <a
                  href="https://instagram.com/ferryfernandoo_"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ceo-exec-ig-btn"
                >
                  <i className="fa-brands fa-instagram" />
                  <span>@ferryfernandoo_</span>
                </a>
                <button type="button" className="ceo-exec-close-secondary" onClick={() => setShowCeoModal(false)}>
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
