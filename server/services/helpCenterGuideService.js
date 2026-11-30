// ============================================================================
// DeeperNova AI — Official Help Center ("Help Us") & Founder Skill Service
// Zero-token-waste knowledge base read by AI ONLY when users ask about
// DeeperNova / Ferry Fernando / organization story or encounter feature issues.
// ============================================================================
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FOUNDER_SKILL_MD_PATH = path.resolve(__dirname, '..', 'skills', 'deepernova-founder-story.md');

export function readFounderStorySkillMarkdown() {
  try {
    if (fs.existsSync(FOUNDER_SKILL_MD_PATH)) {
      return fs.readFileSync(FOUNDER_SKILL_MD_PATH, 'utf-8');
    }
  } catch (_e) { }
  return '';
}

export const HELP_CENTER_ARTICLES = [
  // ==================== 1. MODEL AI, PENALARAN & KONTROL ====================
  {
    id: 'model-overview',
    category: 'models',
    title: 'Mengenal Pilihan Model AI DeeperNova & Cara Ganti Model',
    summary: 'Daftar model AI aktif via FreeLLM Gateway (Vision, Konteks Panjang 800K, Coding Cepat, dan Auto Router).',
    solution: [
      'Qwen 2.5 VL 72B (qwen2.5-vl-72b): Model multimodal cepat (~1.2 detik) yang mendukung baca & analisis gambar/foto (Vision) sekaligus teks umum.',
      'Nemotron 3 Ultra 550B (nemotron-3-ultra-550b): Model NVIDIA 550B dengan konteks hingga 800K token untuk penalaran kompleks dan dokumen besar.',
      'Nemotron 3.5 Lightning (nemotron-3.5-lightning): Cepat dengan konteks hingga 838K token untuk riwayat panjang.',
      'North Mini Code (north-mini-code): Model super responsif (~0.8 detik) yang dioptimalkan untuk pemrograman, debugging, dan agentic coding.',
      'FreeRouter Auto (free-router): Router otomatis yang memilih model paling sehat dan cepat secara real-time.',
      'Cara mengganti model: Klik menu dropdown pilihan model di area kolom input chat untuk berpindah model kapan saja tanpa kehilangan riwayat sesi.'
    ],
    tips: 'Gunakan Qwen 2.5 VL 72B untuk analisis foto/OCR, North Mini Code untuk coding cepat, dan Nemotron 3 Ultra 550B untuk naskah/analisis berat.',
    keywords: 'model ai, ganti model, qwen, nemotron, north mini code, free router, lambat, model error, pilih model'
  },
  {
    id: 'model-reasoning-cot',
    category: 'models',
    title: 'Mode Penalaran (Deep Reasoning / Chain of Thought) Ringkas 2 Detik',
    summary: 'Cara kerja kotak penalaran ringkas yang tampil sebentar lalu menutup otomatis serta cara membuka riwayat berpikirnya.',
    solution: [
      'Saat AI sedang melakukan penalaran (Deep Reasoning atau Agentic Chain-of-Thought), kotak penalaran hanya mengintip sekilas (~2 detik) lalu otomatis menutup agar layar obrolan tetap bersih dan tidak penuh teks.',
      'Untuk melihat detail proses berpikir, klik kapsul/tombol penalaran (atau pil proses Sub-Agent).',
      'Saat dibuka, daftar langkah/penalaran dibatasi tingginya dan otomatis menampilkan baris paling bawah (terbaru); Anda cukup menggulir ke atas (scroll up) jika ingin membaca langkah sebelumnya.',
      'Untuk mematikan penalaran sama sekali demi jawaban lebih instan, buka menu Pilih Model di kolom input lalu matikan toggle Penalaran.'
    ],
    tips: 'Aktifkan Mode Penalaran untuk matematika rumit, audit kode, atau riset teknis; matikan untuk obrolan harian cepat.',
    keywords: 'penalaran, reasoning, chain of thought, cot, nutup otomatis, 2 detik, scroll, log proses, terlalu banyak teks'
  },

  // ==================== 2. PERSISTENT LAPTOP SANDBOX & AI AGENT ====================
  {
    id: 'agent-laptop-sandbox',
    category: 'aiagent',
    title: 'Cara Kerja Persistent Room Laptop Sandbox & Sub-Agent Otonom',
    summary: 'Setiap ruang obrolan memiliki Laptop Sandbox pribadi yang persisten untuk coding, instal paket, scraping, dan bikin file.',
    solution: [
      'Setiap ruang obrolan di Chatbot memiliki satu folder Laptop Sandbox persisten (Python 3, Node.js, Terminal, curl, dan akses internet penuh).',
      'Paket yang dipasang lewat pip install atau npm install, berkas hasil generate, maupun foto yang Anda kirim tetap tersimpan di ruang yang sama pada chat ke-2, ke-3, dan seterusnya.',
      'AI otomatis mengaktifkan Sub-Agent saat Anda meminta buat website/aplikasi, dokumen Word (.docx), Excel (.xlsx), PowerPoint (.pptx), PDF, ZIP, crawling/scraping web, atau menjalankan skrip.',
      'Jika Sub-Agent mengalami ambiguitas krusial (misalnya arah proyek bercabang), agent akan menampilkan kartu pertanyaan klarifikasi singkat dengan tombol pilihan agar Anda tidak terganggu namun hasilnya tepat sasaran.'
    ],
    tips: 'Anda bisa melanjutkan proyek di ruang chat yang sama cukup dengan bilang "ubah warna tombolnya di file tadi" tanpa perlu unggah ulang kode atau foto.',
    keywords: 'sandbox, laptop sandbox, subagent, sub-agent, persisten, install paket, pip install, npm install, terminal, python, node, klarifikasi, agent bingung'
  },
  {
    id: 'agent-checkpoints-rewind-diff',
    category: 'aiagent',
    title: 'Fitur Pro AI Agent: Checkpoints, 1-Klik Rewind, Live Diff, Plan Mode & Auto Review',
    summary: 'Arsitektur gabungan Codex + Claude Code di DeeperNova AI: kembalikan file ke kondisi sebelumnya, inspeksi diff, dan review otomatis.',
    solution: [
      'Checkpoints & Rewind: Sebelum AI mengubah berkas sandbox, sistem otomatis mengambil snapshot checkpoint. Buka pil langkah Sub-Agent lalu klik tombol "Rewind" untuk memulihkan berkas ke kondisi sebelumnya jika hasil edit tidak cocok.',
      'Live Diff Viewer: Klik tombol "Kode" pada berkas hasil Sub-Agent, lalu beralih ke tab "Diff" untuk melihat penambahan (+ hijau) dan penghapusan (- merah) secara jelas.',
      'Living Execution Plan: Tugas kompleks otomatis memunculkan daftar rencana kerja yang statusnya ter-update real-time di dalam drawer langkah Sub-Agent.',
      'Plan Mode (Read-Only): Mulai perintah dengan "buatkan rencana dulu tanpa edit kode" agar agent menganalisis struktur proyek dengan aman sebelum menyentuh file.',
      'Automated Code Review: Setelah proyek selesai dibuat, agent otomatis memeriksa potensi bug sintaks/keamanan dan menampilkan badge status Review.'
    ],
    tips: 'Jika ada editan agent yang merusak tampilan web, cukup klik tombol "Rewind" di drawer Sub-Agent atau ketik "kembalikan ke versi sebelumnya".',
    keywords: 'rewind, checkpoint, undo edit, diff, live diff, plan mode, code review, codex, claude code, kembalikan file, rollback'
  },
  {
    id: 'agent-blank-preview',
    category: 'aiagent',
    title: 'Solusi: Live Preview Web Kosong (Blank) atau Error di AI Agent / Sub-Agent',
    summary: 'Langkah cepat memperbaiki preview HTML/web yang putih polos atau mengalami syntax error.',
    solution: [
      'Pastikan ada berkas utama index.html pada daftar berkas hasil Sub-Agent atau File Explorer AI Agent (/agent).',
      'Jika tampilan Preview Web kosong, klik tombol Refresh (ikon panah melingkar) di bilah atas modal Preview atau coba buka di "Tab Baru".',
      'Periksa apakah ada error sintaks JavaScript di panel Console (pada halaman /agent), lalu kirim perintah: "Perbaiki error di preview agar tampil normal".',
      'Untuk proyek yang memerlukan pustaka CDN (Tailwind, Chart.js, FontAwesome), pastikan koneksi internet aktif karena browser memuat CDN saat preview berjalan.'
    ],
    tips: 'Anda juga dapat menekan tombol ".ZIP" untuk mengunduh seluruh proyek lalu membuka index.html secara langsung di browser lokal.',
    keywords: 'preview blank, layar putih preview, preview kosong, error ai agent, syntax error, refresh preview, download zip, berkas hasil'
  },

  // ==================== 3. QnA INTERAKTIF HTML, SVG & GRAFIK ====================
  {
    id: 'qna-interactive-card',
    category: 'shortcuts',
    title: 'Cara Membuat QnA / Kuis Interaktif Desain HTML Sendiri (Kartu QnA)',
    summary: 'Membuat kuis, latihan soal, atau flashcard interaktif yang tampil rapi sebagai Kartu QnA dan membuka HTML Viewer saat diklik.',
    solution: [
      'Cukup ketik perintah seperti: "Buatkan QnA interaktif 10 soal tentang Biologi Sel" atau "Bikinkan kuis pilihan ganda sejarah Indonesia".',
      'AI akan merancang halaman QnA HTML5/CSS/JS khusus bertema sesuai topik Anda — tampil di gelembung chat sebagai Kartu QnA minimalis (tidak membanjiri layar dengan kode panjang).',
      'Klik Kartu QnA tersebut untuk membuka Viewer HTML Interaktif lengkap dengan skor otomatis, penjelasan jawaban, tombol ulangi, serta opsi tampilan Desktop/Mobile.',
      'Anda juga dapat meminta tema spesifik, misal: "Buat kuis matematika SMA gaya minimalis gelap dengan timer dan pembahasan".'
    ],
    tips: 'Klik tombol "Tab Baru" di sudut kanan atas Viewer QnA jika ingin mengerjakan kuis secara layar penuh di tab browser terpisah.',
    keywords: 'qna, kuis, quiz, latihan soal, flashcard, kartu qna, html viewer, tes interaktif, soal pilihan ganda'
  },
  {
    id: 'charts-svg-rules',
    category: 'shortcuts',
    title: 'Panduan Grafik (Pie/Bar/Line Chart) dan Gambar Diagram SVG',
    summary: 'Kapan AI menampilkan grafik data secara tepat serta cara meminta ilustrasi/diagram SVG yang rapi.',
    solution: [
      'Grafik hanya ditampilkan jika Anda memintanya secara eksplisit atau ketika data angka benar-benar membutuhkan visualisasi agar mudah dipahami.',
      'Pie Chart hanya dipakai untuk komposisi bagian-dari-keseluruhan (3–6 kategori yang berjumlah 100%), sedangkan Bar/Line Chart dipakai untuk perbandingan angka atau tren waktu.',
      'Untuk membuat ilustrasi atau diagram vektor (arsitektur sistem, flowchart, ikon, ilustrasi objek), minta AI dengan: "Buatkan gambar SVG ..." — hasil SVG akan terpusat rapi dan langsung tampil interaktif di chat.'
    ],
    tips: 'Jika Anda ingin grafik tertentu, sebutkan jenisnya secara langsung, misalnya "Tampilkan dalam Bar Chart perbandingan penjualan 2024 vs 2025".',
    keywords: 'pie chart, grafik, bar chart, line chart, chart ngawur, svg, diagram, ilustrasi vektor'
  },

  // ==================== 4. PENCARIAN WEB, BROWSER AGENT & SEARCH ENGINE ====================
  {
    id: 'search-browser-agent',
    category: 'search',
    title: 'Pencarian Web Real-Time, Browser Agent & Direct URL/API Fetching',
    summary: 'Cara AI mencari info terkini, membuka URL tertentu, membaca halaman SPA/JS, hingga crawling via Laptop Sandbox.',
    solution: [
      'Pencarian Otomatis: Tanyakan berita terbaru, kurs, harga, skor, atau rilis software terkini — AI otomatis mencari ke web dan menyertakan sitasi angka [1], [2].',
      'Membaca Link/Website Tertentu: Cukup tempel URL atau nama domain (misal "cek isi deepernova.com" atau "rangkum artikel https://...") — Browser Agent otomatis membuka halaman langsung menggunakan Direct Reader & Headless Chromium.',
      'Crawling / Ekstraksi API Mendalam: Jika butuh mengambil data JSON/XML/API, scraping banyak elemen, atau menyimpan ke CSV/Excel, tambahkan instruksi "ekstrak ke CSV/JSON" agar Laptop Sandbox mengeksekusinya via Python/curl.',
      'Klik tombol sitasi [1], [2] atau daftar Sumber Web untuk memverifikasi artikel asli di tab baru.'
    ],
    tips: 'Jika suatu situs memblokir pembaca cepat, AI otomatis beralih ke Headless Chromium atau Laptop Sandbox untuk mengambil datanya.',
    keywords: 'web search, pencarian web, browser agent, buka link, fetch url, crawling, scraping, sitasi, berita terbaru, tidak bisa buka url'
  },
  {
    id: 'search-engine-images',
    category: 'search',
    title: 'DeeperNova Search Engine & Solusi Tab Gambar Tidak Tampil',
    summary: 'Menggunakan mesin pencari mandiri DeeperNova untuk web, berita, dan galeri gambar lengkap dengan Lightbox.',
    solution: [
      'Buka DeeperNova Search Engine dari menu navigasi atau rute /search (search.deepernova.com).',
      'Gunakan tab Semua untuk hasil web + AI Overview, atau tab Gambar untuk galeri foto beresolusi tinggi dengan klik-untuk-zoom (Lightbox).',
      'Jika gambar terasa lambat atau kosong karena diblokir hotlink situs asal, sistem otomatis menggunakan image proxy internal (/api/proxy-image).',
      'Bila tab Gambar sempat terlihat putih akibat cache lama browser, tekan Ctrl + Shift + R (Windows) atau muat ulang halaman lalu ketik ulang kata kunci.'
    ],
    tips: 'Di tab Gambar Anda juga bisa langsung mengklik gambar untuk melihat resolusi penuh dan tautan sumber aslinya.',
    keywords: 'search engine, gambar blank, gambar putih, tab gambar, pencarian gambar, image proxy, lightbox, search.deepernova.com'
  },

  // ==================== 5. GAMBAR, VISION, OCR & PERSISTENSI FOTO ====================
  {
    id: 'vision-photo-persistence',
    category: 'image',
    title: 'Kirim Foto, Vision OCR, Edit Gambar & Persistensi Foto di Sandbox',
    summary: 'Cara membaca teks/foto secara akurat, membuat gambar HD, dan mengapa AI masih ingat foto Anda di chat berikutnya.',
    solution: [
      'Klik ikon lampiran/kamera di kolom input untuk mengunggah foto (JPG, PNG, WebP) atau tempel screenshot langsung (Ctrl+V).',
      'Persistensi Foto Otomatis: Setiap foto yang dikirim ke chat otomatis tersimpan di Laptop Sandbox ruang sesi tersebut. Di pesan ke-2, ke-3, dst. Anda cukup bilang "ubah ukuran foto tadi" atau "analisis ulang tabel di foto sebelumnya" tanpa perlu unggah ulang.',
      'Jika AI gagal membaca foto: (1) pastikan foto berformat JPG/PNG/WebP standar dan tidak buram; (2) pastikan model aktif mendukung Vision (disarankan Qwen 2.5 VL 72B atau FreeRouter Auto); (3) hindari unggah foto melebihi batas ukuran 10MB.',
      'Untuk membuat gambar baru dari teks, awali prompt dengan "Buatkan gambar ..." lalu klik tombol "HD" di pojok gambar untuk Upscale resolusi tinggi.'
    ],
    tips: 'Untuk hasil OCR struk/dokumen paling tajam, foto secara tegak lurus dengan pencahayaan rata dan teks kontras.',
    keywords: 'kirim foto, foto tidak terbaca, gambar tidak terbaca, vision, ocr, edit foto, bikin gambar, upscale hd, persistensi foto, upload gambar gagal'
  },

  // ==================== 6. MEMORI OTONOM, RIWAYAT SESI & ALARM ====================
  {
    id: 'memory-session-recall',
    category: 'memory',
    title: 'Memori Lintas Sesi & Mengingat Chat Awal di Sesi Panjang (#1..#N)',
    summary: 'Bagaimana AI tetap ingat percakapan puluhan pesan ke atas dalam satu ruangan sekaligus mengingat preferensi antar sesi.',
    solution: [
      'Ingatan Sesi Saat Ini (#1..#N): Setiap pesan di ruang chat diberi nomor indeks dan label topik. Meski percakapan sudah 20–50 chat ke atas, AI bisa menelusuri ulang isi "chat #1", "chat awal tadi", atau kata kunci lama di sesi yang sama tanpa boros token.',
      'Memori Lintas Sesi: Preferensi permanen Anda (nama panggilan, pekerjaan, gaya bahasa, proyek jangka panjang) diingat lintas sesi. Cukup katakan "Ingat bahwa aku developer Flutter" atau "Apa yang kamu ingat tentang aku?".',
      'Menghapus / Mengubah Memori: Katakan "Lupakan tentang proyek X" atau "Perbarui domisiliku ke Bandung", atau gunakan Reset Memori di Pengaturan Chat.',
      'Alarm & Pengingat: Ketik "Ingatkan aku rapat jam 14.00" untuk mencatat pengingat otomatis (tersinkronisasi ke alarm bawaan di aplikasi Android DeeperNova).'
    ],
    tips: 'Jika Anda ingin merujuk diskusi lama di sesi yang sangat panjang, sebutkan topiknya atau nomor urutnya (misal "cek lagi rencana di chat awal tadi").',
    keywords: 'memori, lupa konteks, chat lama tidak ingat, session recall, ingat sesi awal, hapus memori, alarm, pengingat'
  },

  // ==================== 7. CLOUD VAULT 3GB & PRIVASI AKUN ====================
  {
    id: 'drive-account-privacy',
    category: 'drive',
    title: 'Cloud Vault 3GB, Mode Tamu vs Akun Terdaftar & Keamanan Data',
    summary: 'Perbedaan Mode Tamu dan Akun Gratis, penyimpanan Cloud Vault 3GB, serta jaminan privasi & hak cipta.',
    solution: [
      'Mode Tamu (Guest Mode): Bisa langsung pakai seluruh fitur tanpa login; riwayat tersimpan di browser lokal perangkat Anda.',
      'Akun Terdaftar (Gratis Selamanya): Sinkronisasi riwayat obrolan, memori otonom, proyek AI Agent, dan Cloud Vault 3GB di semua perangkat (HP, laptop, PC).',
      'Keamanan & Enkripsi: Komunikasi terenkripsi HTTPS/TLS 1.3, dokumen Cloud Vault dilindungi SHA-256, dan eksekusi kode terisolasi di sandbox.',
      'Hak Cipta 100% Milik Anda: Semua kode, dokumen, gambar, dan QnA yang Anda buat adalah hak milik Anda sepenuhnya untuk keperluan pribadi, akademik, maupun komersial.'
    ],
    tips: 'Jika muncul error penyimpanan lokal penuh (QuotaExceededError) di Mode Tamu, hapus chat lama yang tidak dipakai atau login ke akun gratis agar riwayat berpindah ke cloud.',
    keywords: 'cloud vault, drive 3gb, mode tamu, guest mode, login, daftar akun, privasi, keamanan, hak cipta, sinkronisasi'
  },

  // ==================== 8. DEVELOPER API CONSOLE ====================
  {
    id: 'api-developer-troubleshooting',
    category: 'api',
    title: 'Developer API Console: API Key 1 Juta Token Gratis & Solusi Error 401/429',
    summary: 'Panduan cepat integrasi REST API (/api/chat & /api/v1/search) serta mengatasi kendala autentikasi atau limit.',
    solution: [
      'Dapatkan API Key gratis (kuota 1.000.000 token) di halaman Developer API (/api) -> klik "Generate New API Key".',
      'Chat Endpoint: POST https://deepernova.com/api/chat dengan header Authorization: Bearer <API_KEY> dan Content-Type: application/json.',
      'Search Endpoint: GET https://deepernova.com/api/v1/search?q=kata_kunci&limit=10 dengan header Authorization: Bearer <API_KEY>.',
      'Error 401 Unauthorized: Pastikan awalan "Bearer " ditulis benar, tidak ada spasi ekstra di API Key, dan key belum dicabut/dihapus.',
      'Error 429 Rate Limit / Kuota Habis: Kurangi frekuensi request paralel atau cek sisa kuota token Anda di dashboard Developer API.'
    ],
    tips: 'Simpan API Key di file .env server Anda dan jangan pernah menaruhnya di kode frontend publik atau repositori GitHub.',
    keywords: 'api key, developer api, 1 juta token, error 401, error 429, rate limit, curl, endpoint, rest api, api/chat, api/v1/search'
  },

  // ==================== 9. TROUBLESHOOTING UI, HP, JARINGAN & CLIPBOARD ====================
  {
    id: 'trouble-mobile-ui-clipboard',
    category: 'troubleshooting',
    title: 'Solusi Kendala Tampilan HP, Menu Upload Terpotong, Tempel Teks & Sidebar Loading',
    summary: 'Atasi menu upload offside di HP, cara edit pratinjau teks salinan, serta arti ikon putar di sidebar.',
    solution: [
      'Menu Upload / Tombol Terpotong di HP: Pastikan zoom browser HP berada di 100%, lalu muat ulang halaman (hard refresh). Menu lampiran kini otomatis menyesuaikan posisi layar agar tidak keluar batas (offside) saat mode greeting maupun saat mengetik.',
      'Tempel Teks Panjang (Clipboard Preview): Saat Anda menempel teks panjang ke kolom chat, muncul kartu pratinjau teks salinan minimalis. Klik kartu pratinjau tersebut untuk melihat atau mengedit isi teks salinan sebelum dikirim.',
      'Ikon Putar di Sidebar Sesi: Lingkaran berputar halus di samping judul chat di sidebar berarti AI sedang memproses jawaban di server secara latar belakang — Anda aman berpindah ke sesi chat lain lalu kembali tanpa memutus proses.',
      'Layar Blank / Tampilan Rusak Setelah Update: Tekan Ctrl + Shift + R (Windows) atau Cmd + Shift + R (Mac), atau hapus cache situs deepernova.com di pengaturan browser.'
    ],
    tips: 'Untuk pengalaman terbaik di HP, gunakan Chrome/Safari versi terbaru atau aplikasi Android DeeperNova versi rilis terakhir.',
    keywords: 'hp, mobile, offside, terpotong, menu upload, tempel teks, paste, salinan, pratinjau, sidebar, loading muter, petir, blank screen, layar putih'
  },
  {
    id: 'trouble-connection-stream-quota',
    category: 'troubleshooting',
    title: 'Solusi: Koneksi Terputus, Jawaban Macet, Error 500/502, atau QuotaExceededError',
    summary: 'Pemulihan instan ketika respons AI berhenti di tengah jalan, lambat, atau memori browser penuh.',
    solution: [
      'Koneksi Terputus / Streaming Macet: Periksa koneksi internet & nonaktifkan VPN berlatensi tinggi. Klik tombol "Regenerate / Coba Lagi" di bawah pesan terakhir.',
      'Jawaban Terpotong di Tengah Jalan: Cukup ketik "Lanjutkan dari bagian terakhir di atas" — AI otomatis menyambung tanpa mengulang dari awal.',
      'Error 500 / 502 / Model Sibuk: Tunggu 3–5 detik lalu klik Coba Lagi, atau ganti model ke FreeRouter Auto (free-router) agar sistem memilih server tercepat secara otomatis.',
      'QuotaExceededError (Memori Browser Penuh): Hapus beberapa sesi chat lama di sidebar (terutama yang memuat banyak gambar di Mode Tamu), atau masuk dengan akun terdaftar agar riwayat tersimpan di cloud.'
    ],
    tips: 'Tekan tombol Esc di keyboard kapan saja jika ingin menghentikan streaming jawaban AI secara instan.',
    keywords: 'koneksi terputus, macet, lemot, lambat, error 500, error 502, terpotong, regenerate, quota exceeded, localstorage penuh, stop stream, esc'
  },
  {
    id: 'about-deepernova-support',
    category: 'account',
    title: 'Sejarah Resmi DeeperNova AI (Organisasi Nirlaba) & Kisah Perjuangan Pendirinya, Ferry Fernando',
    summary: 'Kisah nyata pendirian DeeperNova di kamar kontrakan Tangerang oleh Ferry Fernando di usia 19 tahun sebagai organisasi nirlaba demi menghadirkan AGI cerdas dan gratis bagi seluruh umat manusia.',
    solution: [
      'Pendirian & Status Organisasi Nirlaba: DeeperNova didirikan di Tangerang oleh Ferry Fernando pada usia 19 tahun. DeeperNova bukan sebuah perusahaan komersial, melainkan sebuah organisasi nirlaba (non-profit organization) dengan misi membangun AGI (Artificial General Intelligence) yang cerdas agar dapat dirasakan oleh seluruh manusia secara gratis.',
      'Masa Kecil di Kalimantan, Laptop Pertama (2010), & Aplikasi "Heyyow Chat": Masa kecil Ferry Fernando dihabiskan di pinggiran hutan Kalimantan bersama kedua orang tuanya karena sang ayah, Muhammad Marwan, bekerja di pabrik kelapa sawit di sana. Berkat pengalaman kerja di pabrik sawit, ayahnya sangat mahir komputer dan Microsoft Excel. Sejak TK pada tahun 2010, Ferry sudah dibelikan laptop Intel Core i3 Generasi ke-3 yang sangat canggih pada zamannya. Dari laptop itu Ferry kecil mulai belajar mengetik perintah di CMD (Command Prompt), menulis program di Notepad, hingga mengunduh Sublime Text dan membangun aplikasi pertamanya bernama Heyyow Chat (aplikasi chat full HTML tanpa backend yang akhirnya ia tinggalkan karena terlalu kompleks bagi anak kecil saat itu dan seiring munculnya WhatsApp). Keluarganya kemudian pindah ke Kebumen, Jawa Tengah (tempat ayahnya sempat menjadi sales garam), lalu saat Ferry duduk di kelas 2 SD ayahnya merantau ke Cikarang untuk bekerja di kantor berkat kemahiran komputer dan Excel-nya.',
      'Pukulan Hidup di Usia 17 Tahun & Pengalaman Coding Hardware Pertama (InaSkills): Sebagai anak biasa dari Kebumen, Jawa Tengah, Ferry mengikuti lomba Electronics Application (InaSkills) hingga tingkat Provinsi, namun gagal lolos dari provinsi ke tingkat nasional. Di tahap inilah Ferry memperoleh pengalaman coding pertamanya melalui bahasa Assembly dan C sekaligus membentuk kemampuan elektronika tingkat hardware. Pada usia 17 tahun, perceraian kedua orang tuanya memukul batinnya secara telak hingga ia harus bertahan hidup dan berjualan tempe bersama ibunya di ruang tamu.',
      'Perjuangan Mencari Kerja — Dari Pencuci Piring di Malmilk hingga PT Gajah Tunggal Tbk: Setelah lulus, Ferry sempat pusing dan kebingungan mencari pekerjaan ke mana-mana karena tidak ada yang menerima, bahkan sempat melamar ke Daihatsu namun gagal diterima karena ketatnya persaingan psikotes. Demi bertahan hidup sampai bisa mendapat pekerjaan di kota, ia rela bekerja sebagai pencuci piring di sebuah restoran bernama Malmilk dengan gaji Rp50.000 sehari. Perjuangannya berbuah manis ketika lamarannya dipanggil oleh dua perusahaan sekaligus: pabrik motor Yamaha di Pulogadung dan PT Gajah Tunggal Tbk. Ferry memilih PT Gajah Tunggal Tbk karena perusahaan tersebut memberi peluang bagi pekerja magang untuk diangkat menjadi karyawan tetap (kartap), sehingga ia bisa berpeluang menjadi karyawan tetap sekaligus mengumpulkan modal untuk membangun DeeperNova.',
      'Merakit Komputer Pertama di Kamar Kontrakan Tangerang (i7-3770K, RAM 8 GB, RTX 3080 Ti / 3090 Ti): Langkah pertama DeeperNova dimulai dari hasil jerih payah kerja Ferry sendiri di PT Gajah Tunggal Tbk dengan membeli GPU RTX 3090 Ti / RTX 3080 Ti. Komputer pertama yang dirakit olehnya di kamar kontrakan bermodal prosesor Intel Core i7-3770K, RAM 8 GB, dan RTX 3080 Ti. Ferry membayar sewa kontrakan Rp450.000 per bulan ditambah Rp150.000 lagi untuk biaya listrik karena komputernya menyala 24 jam penuh. Di kamar kontrakan itulah ia belajar machine learning dan membangun deepernova.com. Berkat optimasi siang dan malam tanpa henti yang dilakukan Ferry di komputer sekecil itu (i7-3770K, RAM 8 GB, RTX 3080 Ti), seluruh sistem Search Engine, AI, dan Sandbox mampu berjalan bersamaan dan tetap melayani pengguna dengan baik.',
      'Peluncuran Model 2026 & Alasan Kemanusiaan DeeperNova AI: Pada tahun 2026, DeeperNova resmi meluncurkan model AI di bawah kendali Ferry Fernando. Apapun caranya, Ferry Fernando hanya ingin memberikan akses AI gratis kepada seluruh orang. Ia yakin bahwa di dunia ini ada begitu banyak orang yang sedang bersedih — sama seperti saat dirinya dulu bersedih namun tidak ada satu pun yang mendengarkan. Itulah alasan ia membangun DeeperNova AI: agar dapat dinikmati semua orang, mendengarkan keluh kesah siapa saja, dan menemani obrolan panjang tanpa perlu membayar biaya berlangganan Pro.'
    ],
    tips: 'Saat pengguna bertanya tentang DeeperNova, sejarahnya, misinya, atau siapa pendirinya (Ferry Fernando), ceritakan kisah ini dengan hangat, jujur, rapi, dan penuh empati sesuai seluruh fakta di atas tanpa mengubah satu fakta pun.',
    keywords: 'siapa pendiri, ferry fernando, sejarah deepernova, cerita deepernova, kisah deepernova, organisasi nirlaba, non profit, tangerang, kebumen, kalimantan, muhammad marwan, heyyow chat, inaskills, elektronika, assembly, malmilk, pencuci piring, daihatsu, yamaha pulogadung, pt gajah tunggal tbk, gajah tunggal, kontrakan, i7 3770k, rtx 3080ti, rtx 3090ti, jualan tempe, tentang deepernova, siapa yang buat deepernova, pemilik deepernova, ceo deepernova'
  }
];

const STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'pada', 'untuk', 'dengan', 'atau', 'ini', 'itu', 'adalah',
  'apa', 'siapa', 'kapan', 'dimana', 'bagaimana', 'gimana', 'kenapa', 'mengapa', 'kok', 'tolong',
  'coba', 'bisa', 'carikan', 'cari', 'saya', 'aku', 'kamu', 'kita', 'nya', 'dong', 'bro', 'ya',
  'the', 'is', 'are', 'was', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'about', 'what', 'how',
  'why', 'can', 'you', 'help', 'me', 'my', 'i', 'do', 'does', 'not', 'cant', 'cannot'
]);

function tokenize(text = '') {
  return Array.from(
    new Set(
      String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\u00c0-\u024f\s_-]/gi, ' ')
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
    )
  );
}

/**
 * Search the official DeeperNova Help Center manual on-demand.
 * Returns compact, high-signal official troubleshooting steps (token-efficient).
 */
export function searchHelpGuide(rawTopic = '', { maxResults = 3 } = {}) {
  const query = String(rawTopic || '').trim();
  const queryLower = query.toLowerCase();
  const tokens = tokenize(query);

  if (!query || tokens.length === 0) {
    const overview = HELP_CENTER_ARTICLES.slice(0, 4);
    return {
      query: query || 'overview',
      totalMatches: overview.length,
      articles: overview,
      contextBlock: formatArticlesForLlm(overview, query || 'Panduan Umum DeeperNova AI')
    };
  }

  const scored = HELP_CENTER_ARTICLES.map((art) => {
    const titleLow = art.title.toLowerCase();
    const summaryLow = art.summary.toLowerCase();
    const keywordsLow = art.keywords.toLowerCase();
    const bodyLow = `${art.solution.join(' ')} ${art.tips || ''}`.toLowerCase();
    let score = 0;

    if (keywordsLow.includes(queryLower)) score += 10;
    if (titleLow.includes(queryLower)) score += 8;

    for (const tok of tokens) {
      if (keywordsLow.includes(tok)) score += 4.5;
      if (titleLow.includes(tok)) score += 3.5;
      if (summaryLow.includes(tok)) score += 2.0;
      if (bodyLow.includes(tok)) score += 1.2;
    }

    return { art, score };
  })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  const picked = scored.length > 0
    ? scored.slice(0, maxResults).map((x) => x.art)
    : HELP_CENTER_ARTICLES.filter((a) => a.category === 'troubleshooting').slice(0, 2);

  return {
    query,
    totalMatches: scored.length,
    articles: picked,
    contextBlock: formatArticlesForLlm(picked, query)
  };
}

function formatArticlesForLlm(articles = [], query = '') {
  const hasFounderArticle = articles.some((a) => a.id === 'about-deepernova-support') || isDeepernovaFounderOrStoryQuery(query);
  const founderSkillMd = hasFounderArticle ? readFounderStorySkillMarkdown() : '';
  const sections = articles.map((art, idx) => {
    const steps = art.solution.map((s, i) => `  ${i + 1}. ${s}`).join('\n');
    return `[Panduan #${idx + 1}: ${art.title}]\nRingkasan: ${art.summary}\nLangkah Resmi:\n${steps}${art.tips ? `\nTips: ${art.tips}` : ''}`;
  });
  return `=== BUKU SKILL & PANDUAN RESMI DEEPERNOVA AI (Topik: "${query}") ===\n${founderSkillMd ? `${founderSkillMd}\n\n---\n\n` : ''}${sections.join('\n\n')}`;
}

export function getHelpTopicsSummary() {
  return HELP_CENTER_ARTICLES.map((a) => `- [${a.id}] ${a.title}`).join('\n');
}

/**
 * Zero-token-waste detector: returns true whenever the user's message (or an AI
 * search query) asks about DeeperNova AI itself, what DeeperNova is, the
 * company/non-profit organization, its founder Ferry Fernando, or its origin story.
 */
export function isDeepernovaFounderOrStoryQuery(rawPrompt = '', recentContext = '') {
  const p = String(rawPrompt || '').toLowerCase().trim();
  const ctx = String(recentContext || '').toLowerCase();
  if (!p) return false;

  // 1. Direct mention of founder or signature story entities
  if (/\b(ferry\s*fernando|muhammad\s*marwan|heyyow\s*chat|malmilk|gajah\s*tunggal|inaskills)\b/i.test(p)) {
    return true;
  }

  // 2. Any question asking what DeeperNova is or about DeeperNova's story/founder/organization
  const mentionsDeepernova = /\b(deeper\s*nova|dpn\s*ai|deepernova\.com)\b/i.test(p);
  if (mentionsDeepernova) {
    // Exclude only technical troubleshooting like "kenapa preview deepernova blank" so those still get troubleshooting articles
    const isPureTechBug = /\b(preview\s+blank|error\s+401|error\s+429|error\s+500|quotaexceeded|koneksi\s+terputus|foto\s+tidak\s+terbaca|tab\s+gambar\s+blank)\b/i.test(p);
    if (!isPureTechBug) {
      return true;
    }
  }

  // 3. Questions about "this non-profit organization / this company / your founder / how was this founded"
  const asksAboutOrgOrStory = /\b(kisah(?:nya)?|sejarah(?:nya)?|cerita(?:nya)?|asal[\s-]usul(?:nya)?|latar\s+belakang(?:nya)?|ko(?:k)?\s+bisa\s+didirikan|bagaimana\s+didirikan|gimana\s+didirikan|awal\s+mula(?:nya)?|pendirian(?:nya)?|organisasi\s+nirlaba(?:\s+ini)?|perusahaan\s+ini|organisasi\s+ini|siapa\s+pendiri(?:nya|mu)?|siapa\s+founder(?:nya|mu)?|siapa\s+ceo(?:nya|mu)?|siapa\s+(?:yang\s+)?(?:mendirikan|membuat|menciptakan|membangun)(?:\s+kamu|\s+ai\s+ini|\s+organisasi\s+ini|\s+perusahaan\s+ini)?|komputer\s+pertama(?:nya)?|modal\s+awal(?:nya)?|kontrakan(?:nya)?)\b/i.test(p);
  if (asksAboutOrgOrStory) {
    if (
      mentionsDeepernova ||
      /\b(ini|kamu|anda|mu|nya|nirlaba)\b/i.test(p) ||
      /\b(deeper\s*nova|ferry\s*fernando|organisasi\s+nirlaba|model\s+altern)\b/i.test(ctx)
    ) {
      return true;
    }
  }

  return false;
}

export default {
  HELP_CENTER_ARTICLES,
  searchHelpGuide,
  getHelpTopicsSummary,
  isDeepernovaFounderOrStoryQuery,
  readFounderStorySkillMarkdown
};

