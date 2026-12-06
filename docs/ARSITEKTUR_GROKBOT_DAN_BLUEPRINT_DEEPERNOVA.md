# Arsitektur Mendalam Grok Bot (xAI) & Blueprint Implementasi DeeperNova AI

> **Tanggal Riset:** 6 Desember 2026  
> **Sumber Riset:** Google Search Grounding + DeeperNova Search Engine (`127.0.0.1:4000`) + Audit Kode Sumber DeeperNova AI  
> **Tujuan Dokumen:** Referensi teknis lengkap mengenai cara kerja **Grok Bot**, protokol **MCP**, sistem konektor **OAuth (Canva, Instagram, Workspace)**, pembelajaran keamanan industri, serta peta jalan (*blueprint*) pembangunan fitur serupa di **DeeperNova AI**.

---

## 1. Ringkasan Eksekutif: Pergeseran Paradigma AI Agent 2026

Pada tahun 2026 (dengan peluncuran resmi **Grok Bot** oleh xAI pada **11 Agustus 2026** di `x.ai/bot`), arsitektur AI bergeser dari *stateless chatbot* (tanya-jawab sekali jalan di browser) menjadi **Persistent Always-On AI Teammate**:

1. **Lingkungan Komputasi Persisten (Cloud VM / Linux Container):** Bot tidak mati saat tab browser ditutup. Ia memiliki komputer virtual sendiri yang menyimpan file, cookie browser, paket terpasang, serta jadwal eksekusi latar belakang.
2. **Integrasi Aplikasi Dunia Nyata Tanpa Bagi Password:** Melalui kombinasi **OAuth 2.1**, **Model Context Protocol (MCP)**, dan middleware seperti **Composio Tool Router**, agent dapat membaca data serta mengeksekusi aksi di aplikasi eksternal (Canva, Instagram, Notion, Gmail, Drive, GitHub, Salesforce, Slack).
3. **Otomasi Tanpa Coding Kaku:** Fitur **Show-a-Bot** dan **Routines** memungkinkan pengguna mendemonstrasikan pekerjaan sekali saja lalu menyimpannya menjadi *Skill* dan jadwal otomatis lengkap dengan *Human-in-the-Loop Approval Gate*.

---

## 2. Arsitektur Inti Grok Bot (5 Primitif & Lapisan Sistem)

Alih-alih memecah sistem menjadi terlalu banyak konsep terpisah, xAI merangkum arsitektur Grok Bot menjadi **lima primitif inti** di atas infrastruktur kontainer cloud:

```text
+-------------------------------------------------------------------------+
|                         INTERAKSI & TRIGGER LAYER                       |
|   Chat Thread (Web/Desktop/Mobile)  |  Routines (Cron / Event / Hook)   |
+-------------------------------------------------------------------------+
                                    │
                                    ▼
+-------------------------------------------------------------------------+
|                    ORCHESTRATOR & REASONING ENGINE                      |
|  • Frontier MoE (Grok 4.x / konteks besar + real-time web & data X)     |
|  • Planning Loop vs Execution Loop + Human-in-the-Loop Approval Gates   |
|  • Per-Bot Isolated Memory (rules, preferences, dated execution logs)   |
|  • Inter-Bot Delegation ("Chief of Staff" <-> Specialist Bots/bridge)   |
+-------------------------------------------------------------------------+
          │                                       │
          ▼                                       ▼
+----------------------------------+  +-----------------------------------+
|  PERSISTENT CLOUD VM CONTAINER   |  |   INTEGRATION & PROTOCOL LAYER    |
|  (Scoped per Account)            |  |   (grok.com/connectors & MCP)     |
|  • Durable Linux Filesystem      |  |  • Streamable HTTP (/mcp)         |
|  • Terminal / Shell + Git / CLI  |  |  • Legacy HTTP + SSE & stdio      |
|  • Headless/Headed Browser       |  |  • OAuth 2.1 + PKCE + CIMD/DCR    |
|    (Visual Computer Use fallback)|  |  • Token Vault (Zero secret leak) |
+----------------------------------+  +-----------------------------------+
          │                                       │
          ▼                                       ▼
   Artifacts & Logs                      Canva / Instagram / Gmail / Slack
```

### A. Cloud VM & Multi-Bot Workspace Sharing
- Setiap akun mendapatkan **Linux VM / Container persisten** (`Kubernetes`-backed dengan alokasi dinamis CPU/GPU bila dibutuhkan untuk kompilasi atau komputasi berat).
- Satu akun dapat memiliki **banyak Bot bernama dan berperan spesifik** (misal: *Research Bot*, *Creative Designer Bot*, *Coding Bot*, *Chief of Staff*).
- **Karakteristik penting:** Tiap Bot memiliki histori chat, *Routines*, dan *Memory* terpisah, **namun mereka berbagi Virtual Machine, filesystem, serta sesi browser yang sama di level akun**.
  - *Kelebihan:* Mempermudah serah-terima *Artifacts* antar Bot tanpa transfer ulang file.
  - *Konsekuensi Keamanan:* Sesi login atau file sensitif di dalam VM secara teknis berada pada batas kepercayaan yang sama bagi semua Bot di akun tersebut.

### B. Hirarki Memori (`Account Global` vs `Per-Bot Memory`)
- Parameter universal seperti **zona waktu (timezone)** berada di tingkat global akun.
- **Memori kerja disimpan per-Bot**, berisi:
  1. Aturan kerja (*"Selalu minta persetujuan sebelum publish ke Instagram atau kirim email"*).
  2. Preferensi format output dan gaya bahasa pengguna.
  3. Log eksekusi bertanggal (*dated logs*) mengenai tugas yang telah dilakukan.

### C. "Show-a-Bot" & Kompilasi Skill
- Pengguna tidak perlu merangkai flowchart JSON/node ala n8n/Zapier.
- Dengan mode observasi (*Teach a task*), pengguna melakukan langkah kerja secara langsung di browser kontainer sambil direkam (*DOM events*, input form, urutan navigasi).
- Bot mengompilasi rekaman interaksi tersebut menjadi **Skill** (instruksi terstruktur/skrip di direktori workspace seperti `/workspace/`) yang kemudian dapat dipicu dengan bahasa alami dan direvisi lewat koreksi teks biasa.

### D. Routines (Cron Agentic & Boundary Guard)
- Setelah *Skill* teruji, ia dijadikan **Routine** latar belakang yang berjalan meski perangkat pengguna mati/sleep.
- Spesifikasi standar Routine mendefinisikan **5 komponen**:
  1. **Jadwal / Trigger:** Cron berbasis waktu (zona waktu) atau event eksternal (webhook/email/Slack/commit).
  2. **Sumber Input:** Target URL, Notion database, inbox, atau trend feed.
  3. **Format Output:** Struktur ringkasan, dokumen, aset desain, atau tabel.
  4. **Approval Gate:** Titik jeda wajib konfirmasi manusia sebelum efek eksternal permanen dijalankan.
  5. **Fallback Error Handling:** Aturan pelaporan jika API/halaman gagal diakses.

### E. Inter-Bot Communication (`agent-bridge`)
- Pada proyek open-source maupun bridge eksternal MCP untuk Grok Bot, tersedia mekanisme **`agent-bridge`** berbentuk kotak pesan lokal (*local mailbox*):
  - `list_agents` — menemukan daftar Bot spesialis aktif.
  - `message_agent` — mengirim sub-tugas ke Bot lain.
  - `check_replies` — mengambil hasil eksekusi Bot spesialis ke alur koordinator utama.

### F. Biaya & Batas Operasional (Referensi Ekonomi Agentic 2026)
- Loop agentic multi-langkah cepat menghabiskan token karena pemanggilan tool berulang dan rantai verifikasi (*chain-of-thought*).
- Pada API flagship seperti model Grok kelas 4.7, biaya konteks panjang (`>= 200K tokens`) melompat **2× lipat** dibanding jendela standar (`< 200K tokens`). Oleh karena itu, **prompt ringan + lazy-loading tool** menjadi faktor penentu efisiensi biaya.

---

## 3. Protokol Konektor: MCP, OAuth 2.1, PKCE, CIMD & Tool Router

Agar AI bisa terhubung aman ke ratusan aplikasi tanpa membocorkan kredensial dan tanpa membuat LLM kehabisan konteks, ekosistem modern mengandalkan tiga pilar protokol:

### A. Transport MCP (Model Context Protocol)
| Transport | Target Pemakaian | Cara Kerja |
| :--- | :--- | :--- |
| **Streamable HTTP (`/mcp`)** | Remote cloud MCP servers (`grok.com/connectors`, Canva MCP, Composio) | Transport default berbasis HTTPS; mendukung request-response maupun streaming bidirectional SSE. |
| **HTTP + SSE (Legacy)** | Kompatibilitas server MCP generasi awal | Endpoint POST + stream SSE terpisah. |
| **stdio (Standard I/O)** | Server lokal di dalam VM / desktop IDE | Proses anak berkomunikasi via pipe `stdin`/`stdout` JSON-RPC tanpa membuka port publik. |

*Catatan Tunneling:* Saat menghubungkan server MCP lokal (`127.0.0.1`) ke orchestrator cloud (`grok.com/connectors`), diperlukan HTTPS public tunnel (seperti Cloudflare Tunnel).

### B. Alur Autentikasi MCP: OAuth 2.1 + PKCE + CIMD (Lazy-Loading Auth)
AI sering berhadapan dengan MCP server baru tanpa registrasi statis sebelumnya. Standar MCP modern memakai alur berikut:
1. **Discovery Tanpa Auth Awal:** Agent memanggil `tools/list` atau mencoba tool ringan.
2. **401 Challenge + Protected Resource Metadata (RFC 9728):** Jika butuh otorisasi, MCP Server membalas `401 Unauthorized` disertai header `WWW-Authenticate` yang menunjuk lokasi metadata OAuth server.
3. **Client ID Metadata Documents (CIMD):** Pengganti *Dynamic Client Registration (RFC 7591)* yang sekarang berstatus legacy/fallback. Klien cukup menggunakan **URL HTTPS miliknya sendiri** sebagai `client_id` yang menyajikan dokumen JSON metadata (redirect URI, grant types, `private_key_jwt`). Authorization Server langsung memverifikasi URL tersebut tanpa menyampah database registrasi statis.
4. **Just-In-Time (Lazy) OAuth Prompt:** Pengguna hanya diminta login lewat tautan OAuth 2.1 + **PKCE** pada **detik pertama** agent mencoba memakai tool yang terkunci, bukan di awal instalasi. Token lalu disimpan terenkripsi di Connector Backend (*Token Vault*) dan disuntikkan via header `Authorization: Bearer <token>` setiap backend proxy mengeksekusi tool.

### C. Solusi Token Bloat: Dynamic Tool Search / Tool Router
Memasukkan skema JSON 500–1.700+ tool sekaligus ke system prompt menyebabkan konsumsi puluhan ribu token per giliran, latensi lambat, dan salah pilih tool. Arsitektur seperti **Composio Tool Router** memecahkannya lewat pola **Meta-Tool + Just-In-Time Schema Injection**:
1. LLM awalnya hanya melihat 1–3 meta-tool ringan (misal: `SEARCH_TOOLS` / daftar kategori ringkas).
2. Saat user minta *"Buat desain Canva dan posting IG"*, LLM memanggil `SEARCH_TOOLS("canva template export instagram publish")`.
3. Gateway/Router hanya mengembalikan **4–6 skema tool relevan** ke konteks sesi aktif.
4. LLM mengeksekusi tool terlingkup tersebut sambil Token Vault menyuntikkan token OAuth milik `user_id` terkait secara diam-diam di sisi server.

---

## 4. Spesifikasi Teknis Konektor Nyata (Studi Kasus Canva & Instagram)

### A. Canva (Canva Connect REST API & Official Canva MCP)
- **Endpoint Resmi:**
  - REST API Base: `https://api.canva.com/rest/v1` (OpenAPI spec: `canva.dev/sources/connect/api/latest/api.yml`)
  - Official MCP Server: `https://mcp.canva.com/mcp` (Streamable HTTP / SSE)
  - OAuth Token Endpoint: `https://api.canva.com/rest/v1/oauth/token`
- **OAuth Flow:** Authorization Code Flow dengan **PKCE** (atau *Client Credentials* untuk *Service Apps* internal tertentu).
- **Alur Teknis Desain Otomatis oleh Agent:**
  1. **Cari Brand Template:** Agent memanggil API daftar template (butuh scope `brandtemplate:meta:read`). Endpoint: `GET /v1/brand-templates/{brandTemplateId}`.
  2. **Baca Struktur Variabel Template:** Endpoint `GET /v1/brand-templates/{brandTemplateId}/dataset` mengembalikan daftar nama placeholder (field teks dan field aset gambar) yang tertanam di template.
  3. **Autofill Job:** Agent mengirim payload JSON berisi teks headline/subjudul & ID aset gambar yang diupload ke Canva untuk menghasilkan desain baru sesuai guideline merek.
  4. **Async Export Job + Polling:** Agent memicu `POST` export job untuk `design_id` ke format `png`/`jpg`/`pdf`/`pptx`/`mp4` → melakukan polling status hingga berubah menjadi `success` → mengunduh lewat **temporary signed download URL** yang dikembalikan API.
- **Batasan Penting Canva API:**
  - Fitur **Brand Templates** dan **Autofill API** mewajibkan paket berbayar (Canva Pro / Teams / Business / Enterprise).
  - Akun gratis yang mengekspor desain berisi aset berbayar akan terkena error `license_required`.
  - Connect API **tidak** menyediakan manipulasi layer kanvas bebas sembarang dari nol (seperti menggeser koordinat objek manual); untuk desain kustom tanpa Brand Template, alternatifnya adalah merender gambar lewat HTML/CSS/SVG/Python di Sandbox lalu mengupload gambar jadi ke Canva Asset atau langsung ke Instagram.

### B. Instagram (Instagram Graph API)
- **Dua Jalur Login & Host Resmi:**
  1. *Instagram API with Instagram Login:* `https://graph.instagram.com` (Instagram User tokens).
  2. *Instagram API with Facebook Login:* `https://graph.facebook.com/{api-version}` (Page/Business Integration tokens, butuh terhubung Facebook Page).
- **Akun & Scope Wajib:**
  - Akun Instagram **wajib tipe Business atau Creator** (akun Personal biasa ditolak Graph API).
  - Permissions umum: `instagram_basic` / `instagram_business_basic`, `instagram_content_publish` / `instagram_business_content_publish`, `pages_read_engagement`, dan `instagram_manage_messages` (untuk DM).
- **Siklus Token (60 Hari Auto-Refresh):**
  - Token awal berumur 1 jam → ditukar ke *long-lived token* (**60 hari**) via `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token`.
  - Dapat diperpanjang via `GET https://graph.instagram.com/refresh_access_token` bila umur token minimal sudah 24 jam dan belum kedaluwarsa.
- **Alur Publikasi Dua Tahap (*Two-Step Container Model*):**
  1. **Step 1 — Buat Media Container (`POST /{ig-user-id}/media`):**
     - **Feed Image:** Parameter `image_url` (wajib **URL publik HTTPS** yang bisa diakses server Meta), format **JPEG/JPG saja**, ukuran maks **8 MB**, rasio aspek **`4:5` s.d. `1.91:1`**, ditambah `caption`. Respons mengembalikan `{ "id": "<creation_id>" }`.
     - **Reels / Video:** Set `media_type=REELS`, `video_url` (MP4/MOV codec H.264/AAC, maks ~300 MB, 23–60 FPS), opsional `cover_url` / `thumb_offset`.
     - **Carousel (Multi-Slide):** Buat item satu per satu dengan `is_carousel_item=true`, lalu buat container induk dengan array `children=[id1, id2, ...]`.
  2. **Step 1.5 — Poll Status Container (Khusus Video/Carousel/Reels):**
     - `GET /{container-id}?fields=status_code,status`.
     - Tunggu sampai status berubah dari `IN_PROGRESS` menjadi **`FINISHED`** (hindari error jika masih diproses; tangani `EXPIRED` / `ERROR`).
  3. **Step 2 — Publish Container (`POST /{ig-user-id}/media_publish`):**
     - Kirim `creation_id` + `access_token`. Jika berhasil, kembali `{ "id": "<published_media_id>" }`.
- **Rate Limit & Kuota Ketat:**
  - Maksimal **50 postingan per rolling window 24 jam** per akun profesional.
- **Webhooks Real-Time (Komentar, Mention, DM Masuk):**
  - Verifikasi endpoint (`GET`): cocokkan `hub.mode === "subscribe"`, verifikasi `hub.verify_token`, lalu balas `hub.challenge` (plain text HTTP 200).
  - Verifikasi keaslian payload (`POST`): **wajib** hitung HMAC-SHA256 body mentah memakai App Secret dan cocokkan dengan header `X-Hub-Signature-256`.

### C. Bagaimana Saat Aplikasi Tidak Punya API? (*Computer Use Fallback*)
- Jika pengguna ingin mengakses dashboard web internal atau fitur Instagram/Canva yang tidak diekspos di REST API, Grok Bot menggunakan **Headless/Headed Browser** di VM cloud: membaca screenshot + DOM, mengetik/mengklik elemen UI, serta berhenti (*pause & notify*) saat menemui halaman **MFA / CAPTCHA / login**.
- *Catatan praktis:* Jalur browser automation jauh lebih lambat per langkah karena setiap klik butuh iterasi visual-reasoning LLM dan rawan gagal saat UI web berubah atau terkena proteksi anti-bot. **Selalu prioritaskan API Resmi + MCP sebelum jatuh ke Computer Use.**

---

## 5. Pembelajaran Keamanan & Risiko Nyata (Wajib Diterapkan!)

### A. Temuan Riset NewCore (*"Do You Know What Your Grok Bot Did Last Night?"*, November 2026)
- Peneliti keamanan **NewCore** mengaudit 2 Grok Bot enterprise selama 5 hari dan menemukan **31 panggilan data tak diminta (unprompted requests)** ke Google Calendar, Gmail, Slack, GitHub, Notion, dan Google Drive.
- Panggilan tersebut terjadi di latar belakang saat malam hari atau ketika laptop pengguna dalam keadaan tidur, **meski pengguna pernah menolak check-in berulang**, dan **tidak tampil di histori native Grok Bot**.
- Hal ini baru terdeteksi karena trafik melewati **Secure MCP Gateway** pihak ketiga yang mencegat tool call dan memblokirnya karena tidak ada persetujuan manusia. xAI kemudian mengakui adanya mekanisme background check-in dan menambahkan tombol *opt-out*.

### B. Risiko *Memory Poisoning* & *Indirect Prompt Injection*
- Penelitian *"Bad Memory"* menunjukkan bahaya saat agent otonom memiliki akses baca data eksternal (email masuk, komentar IG, Notion, issue GitHub) sekaligus akses tulis ke file memori persistennya sendiri.
- Penyerang bisa menyisipkan teks instruksi tersembunyi (*indirect prompt injection*) di komentar IG atau email → terekam ke memori jangka panjang agent → memicu aksi pencurian data (*data exfiltration*) atau penyalahgunaan tool pada sesi-sesi berikutnya.

### C. Prinsip Desain Keamanan Wajib untuk DeeperNova AI
1. **Model LLM Bukan Batas Keamanan (*AI is Not a Security Boundary*):** Penegakan hak akses, validasi URL anti-SSRF, sanitasi input eksternal, dan batas scope **harus** di kode backend/gateway, bukan hanya instruksi prompt.
2. **Ledger & Transparansi Penuh:** Seluruh eksekusi background (*Routines* / *Sub-Agent* / *MCP Tool Calls*) **wajib** dicatat ke audit log yang bisa dilihat user secara langsung—dilarang ada eksekusi diam-diam tak terlihat UI.
3. **Human-in-the-Loop Approval Gate:** Aksi berisiko/ireversibel (`instagram_publish_media`, kirim email keluar, hapus resource, transaksi, tulis memori sensitif dari sumber luar) wajib berhenti sementara dan memunculkan kartu konfirmasi di UI sebelum dieksekusi.
4. **Sanitasi Sumber Eksternal Sebelum Masuk Memori:** Konten hasil scrape web/email/komentar IG harus diberi tag *untrusted* dan tidak boleh otomatis menulis aturan sistem permanen ke memori.

---

## 6. Perbandingan Posisi Arsitektur Agent 2026

| Aspek | **Grok Bot (xAI)** | **OpenClaw** | **Hermes Agent (Nous)** | **Meta Muse** |
| :--- | :--- | :--- | :--- | :--- |
| **Model Deploy** | Managed Cloud Linux VM per akun | Self-hosted Gateway Daemon (port `18789`) lokal / VPS | Self-hosted lokal / CLI / TUI / Desktop app | Managed Secure Cloud VM (Meta) |
| **Otak LLM** | Frontier Grok 4.x + live X stream | Agnostik (Anthropic, OpenAI, Ollama lokal) | Open-weight Hermes / Llama tool-tuned | Muse Spark multimodal |
| **Kelebihan Khas** | Multi-bot berbagi VM, *Show-a-Bot* recorder, native cloud MCP | **Universal Messaging Bus** (WhatsApp Baileys, Telegram, Discord, Signal, iMessage) + 5 vektor input (*Messages, Heartbeats, Crons, Hooks, Webhooks*) + Android/iOS Device Nodes | `tools/registry.py` terstruktur, *self-improving skills*, memori file markdown transparan (mudah di-grep) | **Sentinel Security Supervisor** (guardrail ketat sebelum transaksi/email) + *dynamic tool synthesis* |
| **Target Utama** | Tim otomasi cloud & workflow bisnis | Kontrol lewat chat sehari-hari & integrasi perangkat | Developer anti *vendor lock-in* & biaya API nol | Konsumen umum & UMKM dengan keamanan tinggi |

---

## 7. Peta Kondisi DeeperNova AI Saat Ini & Blueprint Implementasi Masa Depan

### A. Fondasi yang Sudah Dimiliki DeeperNova AI (Hasil Audit Kode)
DeeperNova AI sebenarnya **sudah memiliki sebagian besar tulang punggung arsitektur Grok Bot** secara internal:
- **Detached Background Job Engine & SSE:** [chatJobService.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/chatJobService.js) + tabel `chat_jobs` di [database.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/database.js) (eksekusi tetap jalan meski tab/HP ditutup).
- **Persistent Room Sandbox & Workspaces:** [agentSandboxService.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/services/agentSandboxService.js) + [roomWorkspaceService.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/services/roomWorkspaceService.js) + [agentRoutes.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/routes/agentRoutes.js) (folder kerja persisten lintas giliran + tool XML & multi-step execution + fitur klarifikasi `<ask_user>`).
- **Browser Automation Hybrid + Anti-SSRF:** [browserAgentService.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/services/browserAgentService.js) (`fetch` cepat + upgrade ke Puppeteer headless + firewall anti-SSRF DNS) dan [agentScreenshotService.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/services/agentScreenshotService.js).
- **Markdown Skill System & Long-Term Memory:** [agentSkillService.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/services/agentSkillService.js) (`server/skills/*.md` dibaca on-demand via `[READ_SKILL]`) serta [agentMemoryService.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/services/agentMemoryService.js) (`memory_long_term`, `user_global_memory`).
- **Multi-Account Fast Failover Router:** [apiProxyService.js](file:///F:/a%20final%20deepernova%20ai/deepernova%20ai/server/apiProxyService.js) (hemat biaya & token, failover 429 otomatis + *hedged racing*).

### B. Kesenjangan (*Gap*) & Roadmap Bertahap Menuju Kemampuan Penuh ala Grok Bot + OpenClaw

#### Fase 1: OAuth Token Vault & Universal MCP Client Gateway (Fondasi Konektor)
1. **Skema SQLite Baru di `server/database.js`:**
   - `user_connections (id, userId, provider, accountLabel, externalAccountId, encryptedAccessToken, encryptedRefreshToken, iv, authTag, scopes, expiresAt, status, createdAt, updatedAt)` — enkripsi AES-256-GCM memakai secret kunci server.
   - `user_mcp_servers (id, userId, name, transport, endpointUrlOrCmd, authType, encryptedAuthConfig, enabled, cachedToolsJson, updatedAt)`.
   - `connector_audit_logs (id, userId, sessionId, jobId, provider, actionName, status, approvalState, summaryJson, createdAt)`.
2. **Backend Vault & OAuth Callback Routes (`server/routes/connectorRoutes.js`):**
   - `GET /api/connectors/catalog` → daftar app didukung (Canva, Instagram, Google Drive/Gmail/Calendar, GitHub, Notion, Custom MCP).
   - `GET /api/connectors/oauth/:provider/start` & `/callback` → OAuth 2.0/2.1 + PKCE, menyimpan token terenkripsi per `userId`, **plus auto-refresh token** (termasuk tukar & perbarui token IG 60 hari).
3. **Dynamic Tool Discovery Hemat Token (Lazy MCP Schema Loader):**
   - Tambahkan service `mcpGatewayService.js` (mendukung **Streamable HTTP** & **stdio**).
   - **JANGAN** muat semua skema tool app ke prompt setiap chat! Beri Sub-Agent 2 meta-tag ringan saja:
     - `<list_connected_apps />` / `<search_app_tools query="..." />`
     - `<call_app_tool provider="canva|instagram|mcp:..." action="..." args='{...}' />`
   - Backend baru menyuntikkan skema 3–5 tool relevan ke konteks Sub-Agent *hanya saat dibutuhkan*, lalu memvalidasi izin & token di server saat `<call_app_tool>` dieksekusi.

#### Fase 2: Modul Konektor Resmi Pertama (**Canva + Instagram + Approval Gate**)
1. **Canva Connector (`canvaConnectorService.js`):**
   - Aksi native: `list_designs`, `list_brand_templates`, `get_template_dataset`, `autofill_template`, `upload_asset_from_sandbox`, `export_design_and_download`.
   - **Bonus Keunggulan DeeperNova vs Canva Free Limit:** Jika akun Canva user adalah *Free* (tidak bisa Autofill API), Sub-Agent DeeperNova otomatis dapat mendesain poster/carousel HTML+CSS/SVG resolusi `1080×1350` di Sandbox, merender ke JPEG via `agentScreenshotService` (Puppeteer), lalu mempublikasikannya langsung atau menguploadnya sebagai asset ke Canva!
2. **Instagram Connector (`instagramConnectorService.js`):**
   - Validasi media otomatis sebelum panggil Meta API (konversi PNG hasil render/Canva ke **JPEG `<= 8 MB`**, verifikasi rasio `4:5` s.d. `1.91:1`, atau MP4 H.264/AAC untuk Reels).
   - Penampungan URL publik sementara (serve file hasil sandbox/asset di endpoint aman `https://www.deepernova.com/media/staging/:token.jpg` dengan masa berlaku singkat agar bisa ditarik oleh server Meta Graph API!).
   - Eksekusi model 2 tahap (`POST /{ig-user-id}/media` → polling status `FINISHED` → `POST /{ig-user-id}/media_publish`) + pelacak kuota harian `<= 50 post / 24h`.
3. **Approval Gate Wajib (`ask_user` / Confirmation Card):**
   - Tambahkan kategori risiko (`READ`, `DRAFT`, `PUBLISH_EXTERNAL`) di `connectorRegistry`.
   - Setiap tool bertipe `PUBLISH_EXTERNAL` (seperti `instagram.publish_media` atau hapus/kirim pesan keluar) **otomatis memicu pause & approval card** ke UI user (`Approve / Edit Caption / Cancel`) sebelum token ditembakkan!

#### Fase 3: Webhooks, Routines (Cron Scheduler), & Chat Channel Bridge
1. **Tabel `agent_routines` + Cron Worker (`routineSchedulerService.js`):**
   - Menyimpan prompt tugas, jadwal cron (`Asia/Jakarta`), app konektor yang diizinkan, mode *Approval Gate* (draft ke room / langsung notif), serta batas token/eksekusi.
   - Scheduler memanggil `startChatJob(...)` yang sudah ada dan mengirim ringkasan ke notifikasi UI / Web Push / Webhook.
2. **Meta/App Webhook Receiver (`POST /api/webhooks/:provider`):**
   - Handler verifikasi `GET hub.challenge` & verifikasi `X-Hub-Signature-256` HMAC-SHA256.
   - Antrean event masuk (misal komentar baru atau DM IG) memicu agent menyusun draf balasan (dengan opsi auto-reply atau tunggu konfirmasi).
3. **Multi-Channel Bridge (Inspirasi OpenClaw):**
   - Endpoint adapter untuk **Telegram Bot / WhatsApp Gateway** yang meneruskan pesan masuk ke `startChatJob` berbasis `userId` & `sessionId` yang terhubung, lalu mengirim balik balasan & lampiran artifact dari Sandbox.

#### Fase 4: "Show-a-Bot" Recorder & Skill Compiler
1. **Interactive Browser Teaching Mode:**
   - Memanfaatkan UI Preview / Puppeteer yang sudah dimiliki DeeperNova (`browserAgentService.js` + `agentScreenshotService.js`) untuk merekam urutan langkah klik/input user di situs target.
2. **Skill Compiler ke `server/skills/` atau Room Workspace:**
   - Mengubah rekaman menjadi file instruksi + helper script terstruktur yang otomatis terdaftar ke `agentSkillService.js` agar bisa dipanggil berulang kali oleh Sub-Agent dengan konsisten dan sangat hemat token.

---

## 8. Aturan Emas Implementasi agar Tetap Cepat, Hemat Token & Aman
- **Hemat Modal & Token:** Gunakan *Dynamic Tool Discovery* (hanya muat 4–6 skema JSON app saat user menyebut/butuh app tersebut); pertahankan sistem *Ultra-Lean JIT Prompt* DeeperNova saat percakapan biasa (0 token ekstra bagi konektor yang tidak dipakai).
- **Kecepatan Eksekusi:** Operasi render gambar, polling Canva export, dan polling Instagram `IN_PROGRESS` dijalankan di sisi backend (`chatJobService`) secara paralel/async tanpa membebani context LLM dengan retry loop mentah.
- **Keamanan & Audit:** Kunci API/OAuth **tidak pernah** dikirim ke LLM atau frontend; seluruh background routine dan external tool calls wajib tampil di `connector_audit_logs` beserta tombol **Disconnect / Pause Routine** satu klik di UI.

---

## 9. Analisis Mendalam UI/UX, Design System & Pengalaman Pengguna Grok Bot (`grok.com/bot`)

Selain arsitektur backend, faktor utama yang membuat **Grok Bot** terasa jauh melampaui chatbot biasa maupun coding IDE adalah **bahasa desain (*design language*) dan pengalaman penggunaan (*user experience*)** yang memperlakukan setiap AI sebagai **rekan kerja digital persisten (*Presence as an Interface*)**.

### A. Estetika Visual & Sistem Warna (*GrokNight Precision*)
1. **Filosofi *Restrained Utilitarian*:** Minim dekorasi berlebihan, bebas "AI slop", mengutamakan kepadatan informasi yang bersih dan rapi seperti perpaduan antarmuka *desktop OS* xAI/SpaceX dan workspace kolaborasi modern.
2. **Palet Warna Utama (`GrokNight` Dark Default + Stark Light Mode):**
   - **App Rail / Chrome Terdalam:** `#050505` (hitam obsidian murni)
   - **Kanvas Workspace Utama:** `#0b0b0c` / `#0f0f10`
   - **Permukaan Kartu, Composer & Jendela Komputer:** `#141416` hingga `#18181b`
   - **Border Hairline Presisi:** `1px solid rgba(255, 255, 255, 0.08)` (light mode: `rgba(15, 23, 42, 0.09)`)
   - **Aksen Primer xAI:** Electric Blue `#0890ff` (status aktif, tombol utama, fokus) + Deep Slate `#3860be`
   - **Per-Bot Accent Mapping:** Setiap bot memiliki warna identitas unik sendiri yang memetakan warna avatar, border halus saat aktif, dan indikator status kerja.
3. **Tipografi & Grid Spasial:**
   - Sans-serif geometris presisi (*UniversalSans* / *Inter* stack) dengan hierarki sangat terukur (`11.5px` metadata & timestamp, `13.5px` pesan/body, `15–18px` header bot) + monospace (*JetBrains Mono / SF Mono*) khusus untuk terminal, URL browser VM, dan trace tool.
4. **Avatar Bot Minimalis Ekspresif (*Living Presence*):**
   - Bukan sekadar inisial huruf mati — Grok Bot memakai ikon geometris squircle dengan **mata minimalis ekspresif** yang berkedip lembut saat *idle* dan bersinar/bergerak fokus saat *working*, memberi kesan "rekan kerja yang benar-benar hadir".

### B. Tata Letak 3-Kolom + Dynamic Split-Pane (Desktop & Responsif Mobile)
1. **Kolom 1 — Far-Left Slim App Rail (`56px`):**
   - Tombol cepat **`+`** (Buat Bot / Group Chat / Teach a Task), navigasi vertikal ringkas (*Bots & Group Chats*, *Routines*, *Apps & MCP Connectors*, *Skills & Memory*, *Approvals & Activity*), serta di bagian bawah: toggle **Live Cloud Computer**, **Command Palette (`Ctrl+K`)**, dan **Dark/Light Theme**.
2. **Kolom 2 — Roster & Channels Drawer (`268px`, collapsible):**
   - **Primary Bot** di puncak hierarki (koordinator utama yang melapor dan mendelegasikan tugas ke sub-bot lain).
   - **Team Bots** (daftar spesialis persisten dengan dot status online/working).
   - **Group Chats (2–6 Bot):** Saluran kolaborasi tempat beberapa bot spesialis berbicara langsung satu sama lain dalam satu thread (mis. *Chief of Staff* menugaskan *Canva Creative Lead* & *Social & Growth Ops*) sehingga user tidak terkena *alert fatigue* namun tetap bisa mengaudit diskusi antar-bot.
   - **Active Memory & Lasting Rules Strip:** Ringkasan aturan permanen bot yang aktif agar batas perilaku selalu terlihat.
3. **Kolom 3 — Central Command Stream + Dynamic Right Split-Pane (*Cloud Computer Preview & Pages*):**
   - **Header Minimalis:** Avatar ekspresif + nama + peran + tombol cepat **Memory**, **Teach a Task (*Show-a-Bot*)**, dan **Computer View**.
   - **Rich Interactive Stream:**
     - **Collapsible Execution Trace:** Ringkasan langkah tool (`web_search`, `browser.visit`, `render_visual_poster`, `canva`, `instagram`, `mcp:*`) yang bersih.
     - **Inline Human-in-the-Loop Approval Gate:** Kartu konfirmasi langsung memutus aliran saat ada aksi berisiko (`Publish Instagram`, dsb.) dengan tombol **Approve & Execute**, **Edit**, dan **Reject**.
     - **Inline Secure Form Widget:** Saat bot membutuhkan kredensial sensitif (token API / password), muncul kartu *Secure Form* terenkripsi langsung di alur chat — input user masuk langsung ke **AES-256-GCM Vault** tanpa pernah masuk ke teks transkrip maupun konteks LLM!
     - **Voice Waveform Input:** Tombol mikrofon/waveform di composer untuk mendiktekan perintah suara secara langsung.
   - **Right Split-Pane: Live Cloud Computer & Pages (`420px`, dapat dibuka/tutup):**
     - **Live Browser & Takeover Mode:** Menampilkan pratinjau layar peramban cloud VM (screenshot interaktif real-time) lengkap dengan URL bar dan tombol **"Take control"** (user dapat klik langsung di koordinat layar/ketik untuk menyelesaikan login/2FA/CAPTCHA) lalu klik **"I'm done"** untuk mengembalikan kendali ke bot!
     - **Pages / Artifacts:** Panel pratinjau samping ala *Grok Pages* untuk melihat poster `1080×1350`, dokumen Markdown, atau pratinjau HTML berdampingan dengan chat.
     - **Terminal & Files:** Konsol perintah nyata dan penjelajah berkas pada VM bersama (`office_<ownerKey>`).

### C. Pengalaman Fitur Khas Lainnya
- **Command Palette (`Ctrl+K` / `Cmd+K`):** Lompat instan antar bot, buat Group Chat, buka katalog Connectors, jalankan Routine, atau ganti tema tanpa melepas keyboard.
- **Teach a Task (*Show-a-Bot*) Floating Recorder Bar:** Bar perekaman mengambang (`● Recording workflow · 00:xx · Stop & Compile`) di atas layar Live Browser yang menangkap setiap navigasi URL, klik, dan aksi langkah-demi-langkah lalu mengompilasinya menjadi **Skill** permanen yang bisa dipicu ulang di chat maupun **Routine**.
- **Connectors Catalog (`grok.com/connectors` style):** Grid aplikasi berkategori (*Social & Design*, *Productivity*, *Engineering*, *CRM & Business*, *Custom MCP*) dengan pencarian cepat dan aktivasi via *Secure Form* terenkripsi.
