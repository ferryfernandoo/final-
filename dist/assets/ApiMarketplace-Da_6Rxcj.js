import{A as e,E as t,S as n,V,h}from"./index-Cx2l9Gww.js";var a=V(t()),o=n(),s=[{id:`deepernova-altern`,name:`DeeperNova Altern (27B MoE)`,provider:`DeeperNova`,category:`flagship`,tags:[`Flagship`,`Multimodal`,`Vision`,`Reasoning`],context:`256K`,latency:`~0.9s`,vision:!0,reasoning:!0,streaming:!0,hardwareSpec:`27B MoE · Min. RTX 3080 Ti`,summary:`Model flagship DeeperNova berarsitektur 27B Mixture-of-Experts (MoE) yang ringan, responsif, mendukung analisis gambar (Vision), Bahasa Indonesia alami, dan orkestrasi tugas kompleks.`,samplePrompt:`Halo DeeperNova Altern! Jelaskan singkat keunggulan arsitektur 27B MoE.`,recommendedParams:{temperature:.6,max_tokens:2048}},{id:`free-router`,name:`FreeRouter Auto (Multi-Pool)`,provider:`FreeLLM`,category:`router`,tags:[`Auto Failover`,`Zero Downtime`,`Cepat`],context:`256K+`,latency:`~0.8s`,vision:!0,reasoning:!1,streaming:!0,hardwareSpec:`Multi-Account Load Balancer`,summary:`Smart router yang otomatis memilih akun & node tercepat yang bebas rate limit (failover instan jika ada akun terkena 429).`,samplePrompt:`Pilih node tercepat dan rangkum 3 tren AI terbaru hari ini.`,recommendedParams:{temperature:.6,max_tokens:2048}},{id:`llm7-turbo`,name:`Turbo Peak Flash`,provider:`DeeperNova Router`,category:`fast`,tags:[`Ultra-Cepat`,`Peak Bypass`],context:`128K`,latency:`~0.5s`,vision:!1,reasoning:!1,streaming:!0,hardwareSpec:`Multi-Cloud Keyless Express`,summary:`Mesin flash ultra-ringan yang memprioritaskan node tercepat saat jam sibuk untuk latensi di bawah 1 detik.`,samplePrompt:`Buatkan 5 ide judul artikel teknologi yang menarik dalam bahasa Indonesia.`,recommendedParams:{temperature:.7,max_tokens:1024}},{id:`nemotron-3.5-lightning`,name:`NVIDIA Nemotron 3.5 Lightning`,provider:`NVIDIA`,category:`fast`,tags:[`Long Context 838K`,`Ultra-Cepat`],context:`838K`,latency:`~0.8s`,vision:!1,reasoning:!0,streaming:!0,hardwareSpec:`838K Ultra-Long Context`,summary:`Model NVIDIA super cepat dengan jendela konteks raksasa 838K token untuk ringkasan dokumen panjang, RAG, dan chat real-time.`,samplePrompt:`Ringkas poin utama dokumen panjang dalam format bullet yang rapi.`,recommendedParams:{temperature:.4,max_tokens:4096}},{id:`llama-3.3-70b`,name:`Meta Llama 3.3 70B Turbo`,provider:`Meta`,category:`general`,tags:[`70B Turbo`,`Umum`,`Ultra-Cepat`],context:`128K`,latency:`~0.5s`,vision:!1,reasoning:!1,streaming:!0,hardwareSpec:`Llama 3.3 Dense 70B`,summary:`Model open-weight 70B populer dengan keseimbangan kualitas penulisan, instruksi terstruktur, dan kecepatan tinggi.`,samplePrompt:`Tulis email profesional dalam Bahasa Indonesia untuk menawarkan kerja sama SaaS.`,recommendedParams:{temperature:.6,max_tokens:2048}},{id:`mistral-small-3.2-24b`,name:`Mistral Small 3.2 24B`,provider:`Mistral`,category:`multimodal`,tags:[`Multimodal`,`Vision`,`JSON Rapi`],context:`128K`,latency:`~0.6s`,vision:!0,reasoning:!1,streaming:!0,hardwareSpec:`24B Fast Multimodal`,summary:`Model 24B gesit dengan dukungan input gambar (image_url) dan output terstruktur JSON untuk klasifikasi serta ekstraksi data.`,samplePrompt:`Ekstrak entitas nama, tanggal, dan nominal dari teks transaksi berikut ke format JSON.`,recommendedParams:{temperature:.3,max_tokens:2048}},{id:`nemotron-3-ultra-550b`,name:`NVIDIA Nemotron 3 Ultra 550B`,provider:`NVIDIA`,category:`reasoning`,tags:[`550B`,`800K Konteks`,`Analitik Berat`],context:`800K`,latency:`~1.1s`,vision:!1,reasoning:!0,streaming:!0,hardwareSpec:`550B High-Capacity`,summary:`Model berkapasitas 550B parameter dengan konteks 800K untuk analisis riset kompleks, arsitektur data, dan penalaran mendalam.`,samplePrompt:`Bandingkan arsitektur microservices vs modular monolith untuk trafik 100rb RPM.`,recommendedParams:{temperature:.5,max_tokens:4096}},{id:`nemotron-3.5-super-vl`,name:`NVIDIA Nemotron 3.5 Super VL`,provider:`NVIDIA`,category:`multimodal`,tags:[`Multimodal`,`Vision`,`OCR & Dokumen`],context:`256K`,latency:`~1.3s`,vision:!0,reasoning:!0,streaming:!0,hardwareSpec:`Super Vision-Language`,summary:`Varian Super Vision-Language yang unggul membaca screenshot UI, diagram teknis, struk/invoice, serta dokumen visual panjang.`,samplePrompt:`Analisis screenshot antarmuka ini dan sebutkan elemen UX yang perlu diperbaiki.`,recommendedParams:{temperature:.4,max_tokens:3072}},{id:`nemotron-3-nano-omni-reasoning`,name:`NVIDIA Nemotron 3 Nano Omni 30B`,provider:`NVIDIA`,category:`reasoning`,tags:[`Reasoning`,`Sparse MoE 30B`],context:`256K`,latency:`~1.2s`,vision:!1,reasoning:!0,streaming:!0,hardwareSpec:`30B Sparse MoE Reasoning`,summary:`Model MoE 30B teroptimasi untuk logika bertahap, matematika, analisis kausal, dan verifikasi argumen tanpa latensi lambat.`,samplePrompt:`Selesaikan soal optimasi penjadwalan ini langkah demi langkah.`,recommendedParams:{temperature:.3,max_tokens:4096}},{id:`qwen3.8-27b`,name:`Qwen 3.8 27B`,provider:`Qwen`,category:`general`,tags:[`Bahasa ID Alami`,`Analitik`],context:`128K`,latency:`~1.4s`,vision:!1,reasoning:!0,streaming:!0,hardwareSpec:`Qwen 3.8 Generation 27B`,summary:`Generasi terbaru Qwen 3.8 27B dengan kefasihan tinggi untuk Bahasa Indonesia, Inggris, dan Mandarin serta terjemahan akurat.`,samplePrompt:`Jelaskan konsep retrieval-augmented generation secara sederhana untuk tim non-teknis.`,recommendedParams:{temperature:.6,max_tokens:2048}},{id:`qwen2.5-vl-72b`,name:`Qwen 2.5 VL 72B`,provider:`Qwen`,category:`multimodal`,tags:[`Multimodal`,`Vision 72B`],context:`128K`,latency:`~1.2s`,vision:!0,reasoning:!1,streaming:!0,hardwareSpec:`72B Vision-Language`,summary:`Model multimodal Qwen 2.5 VL 72B untuk percakapan teks umum dan pengenalan gambar beresolusi tinggi.`,samplePrompt:`Jelaskan isi gambar dan rangkum informasi pentingnya.`,recommendedParams:{temperature:.5,max_tokens:2048}},{id:`north-mini-code`,name:`Cohere North Mini Code`,provider:`Cohere`,category:`coding`,tags:[`Coding Instan`,`Debug & Refactor`],context:`204K`,latency:`~0.8s`,vision:!1,reasoning:!1,streaming:!0,hardwareSpec:`204K Code Specialist`,summary:`Model spesialis pemrograman berkecepatan tinggi (~0.8s) untuk menulis fungsi, unit test, SQL, dan debugging cepat.`,samplePrompt:`Buatkan fungsi Python async dengan retry eksponensial untuk memanggil REST API.`,recommendedParams:{temperature:.2,max_tokens:4096}},{id:`gpt-oss-120b`,name:`OpenAI GPT-OSS 120B`,provider:`OpenAI OSS`,category:`coding`,tags:[`120B Open-Weight`,`Coding & Arsitektur`],context:`128K`,latency:`~1.8s`,vision:!1,reasoning:!0,streaming:!0,hardwareSpec:`120B High-Capacity Open Weight`,summary:`Model open-weight berkapasitas besar (120B) untuk perancangan sistem kompleks, refactoring multi-file, dan penalaran teknis berat.`,samplePrompt:`Rancang skema database PostgreSQL multi-tenant lengkap dengan index optimalnya.`,recommendedParams:{temperature:.3,max_tokens:4096}}],ee=({onLogout:t,onNavigate:d,user:n,isAuthenticated:V,onLoginRequest:te})=>{let[c,l]=a.useState(`landing`),[u,ne]=a.useState([]),[ee,re]=a.useState(1e6),[ie,ae]=a.useState(0),[oe,se]=a.useState(1e6),[f,p]=a.useState(!1),[m,i]=a.useState(!1),[ce,g]=a.useState(!1),[_,v]=a.useState(!1),[y,b]=a.useState(``),[x,S]=a.useState(`ai`),[C,w]=a.useState(`models`),[le,ue]=a.useState(`deepernova-altern`),[T,de]=a.useState(``),[E,et]=a.useState(`all`),[D,tt]=a.useState(!0),[O,nt]=a.useState(!1),[k,rt]=a.useState(null),[A,j]=a.useState(`javascript`),[M,N]=a.useState(`javascript`),[P,F]=a.useState(`no-key`),it=a.useMemo(()=>{let e=T.trim().toLowerCase();return s.filter(t=>E===`all`||t.category===E||E===`multimodal`&&t.vision||E===`reasoning`&&t.reasoning?!e||t.id.toLowerCase().includes(e)||t.name.toLowerCase().includes(e)||t.provider.toLowerCase().includes(e)||t.summary.toLowerCase().includes(e)||t.tags.some(t=>t.toLowerCase().includes(e)):!1)},[T,E]),at=a.useMemo(()=>s.find(e=>e.id===le)||s[0],[le]),[I,L]=a.useState(!1),[R,z]=a.useState(``),[B,ot]=a.useState(``),[r,st]=a.useState(null),[H,U]=a.useState(``),[ct,lt]=a.useState(``);a.useEffect(()=>h(()=>_?(v(!1),!0):ce?(g(!1),!0):m?(i(!1),!0):I?(L(!1),!0):c!==`landing`&&(l(`landing`),!0),22),[_,ce,m,I,c]);let[W,ut]=a.useState(`__ANON__`),[G,K]=a.useState(`deepernova-altern`),[dt,en]=a.useState(`Halo DeeperNova Altern! Jelaskan singkat keunggulan arsitektur MoE.`),[tn,nn]=a.useState(!1),[q,J]=a.useState(null),[rn,an]=a.useState(!1),[on,sn]=a.useState([]),[cn,ln]=a.useState([]),[un,dn]=a.useState({totalRequests:0,totalTokens:0,avgLatency:0}),Y=e,X=`https://poly-payday-number-arise.trycloudflare.com`.replace(/\/+$/,``);a.useEffect(()=>{Z(),fetch(`${Y}/api/freellm/pool`).then(e=>e.ok?e.json():null).then(e=>{e?.success&&rt(e)}).catch(()=>{})},[]),a.useEffect(()=>{c===`usage`&&er()},[c,u]);let Z=async()=>{try{p(!0);let e=await(await fetch(`${Y}/api/apikeys`,{credentials:`include`})).json();if(e.success&&(ne(e.keys||[]),e.tokenQuota!==void 0&&re(e.tokenQuota),e.tokensUsed!==void 0&&ae(e.tokensUsed),e.remainingTokens!==void 0&&se(e.remainingTokens),e.keys&&e.keys.length>0&&!W)){let t=e.keys.find(e=>e.isActive)||e.keys[0];ut(t.id)}}catch(e){console.warn(`API keys fetch:`,e.message)}finally{p(!1)}},er=async()=>{try{an(!0);let e=``;if(u.length>0){let t=await fetch(`${Y}/api/apikeys/${u[0].id}/full`,{credentials:`include`}).catch(()=>null);if(t&&t.ok){let n=await t.json();n.fullKey&&(e=n.fullKey)}}let t={"Content-Type":`application/json`};e&&(t.Authorization=`Bearer ${e}`);let n=await fetch(`${Y}/api/v1/usage`,{headers:t,credentials:`include`});if(n.ok){let e=await n.json();if(e.success){sn(e.history||[]),ln(e.recent_logs||[]),e.token_quota!==void 0&&re(e.token_quota),e.tokens_used!==void 0&&ae(e.tokens_used),e.remaining_tokens!==void 0&&se(e.remaining_tokens);let t=(e.history||[]).reduce((e,t)=>e+(t.requestCount||0),0),n=(e.history||[]).length>0?Math.round((e.history||[]).reduce((e,t)=>e+(t.avgLatency||0),0)/(e.history.length||1)):0;dn({totalRequests:t||+(e.tokens_used>0),totalTokens:e.tokens_used||0,avgLatency:n||120})}}}catch(e){console.warn(`Usage analytics fetch error:`,e.message)}finally{an(!1)}},tr=async()=>{if(!R.trim())U(`Masukkan nama untuk API Key`);else try{p(!0);let e=await(await fetch(`${Y}/api/apikeys`,{method:`POST`,headers:{"Content-Type":`application/json`},credentials:`include`,body:JSON.stringify({name:R.trim()})})).json();e.success?(st(e.key),i(!0),g(!1),z(``),U(``),await Z()):U(e.error||`Gagal membuat API Key`)}catch(e){console.error(`Error creating API key:`,e),U(`Gagal membuat API key`)}finally{p(!1)}},nr=async e=>{try{let t=await(await fetch(`${Y}/api/apikeys/${e}/full`,{credentials:`include`})).json();t.success&&(ot(t.fullKey),v(!0))}catch{U(`Gagal memuat API key lengkap`)}},rr=async e=>{try{let t=await(await fetch(`${Y}/api/apikeys/${e}/full`,{credentials:`include`})).json();t.success&&(navigator.clipboard.writeText(t.fullKey),b(`key-${e}`),lt(`API Key berhasil disalin!`),setTimeout(()=>{b(``),lt(``)},3e3))}catch{U(`Gagal menyalin key`)}},ir=async(e,t)=>{try{(await(await fetch(`${Y}/api/apikeys/${e}`,{method:`PUT`,headers:{"Content-Type":`application/json`},credentials:`include`,body:JSON.stringify(t)})).json()).success&&await Z()}catch{U(`Gagal mengubah status key`)}},ar=async e=>{if(window.confirm(`Hapus API key ini? Aplikasi yang menggunakannya tidak dapat mengakses API lagi.`))try{(await(await fetch(`${Y}/api/apikeys/${e}`,{method:`DELETE`,credentials:`include`})).json()).success&&await Z()}catch{U(`Gagal menghapus API key`)}},Q=(e,t)=>{navigator.clipboard.writeText(e),b(t),setTimeout(()=>b(``),2500)},or=async()=>{nn(!0),J(null),U(``);let e=Date.now();try{let t={"Content-Type":`application/json`},n=!!(W&&W!==`__ANON__`);if(n){let e=await(await fetch(`${Y}/api/apikeys/${W}/full`,{credentials:`include`})).json();if(!e.success||!e.fullKey)throw Error(`Gagal mengambil secret key untuk pengetesan.`);t.Authorization=`Bearer ${e.fullKey}`}let V=await fetch(`${Y}/v1/chat/completions`,{method:`POST`,headers:t,body:JSON.stringify({model:G,messages:[{role:`user`,content:dt.trim()||`Halo!`}],max_tokens:n?1024:512,stream:!1})}),h=await V.json(),a=Date.now()-e;if(V.ok&&h?.choices?.[0]?.message?.content){let e=h.usage||{},t=e.prompt_tokens||Math.ceil((dt||``).length/4),o=e.completion_tokens||Math.ceil((h.choices[0].message.content||``).length/4),s=e.total_tokens||t+o;J({success:!0,status:V.status,latencyMs:a,model:h.model||G,reply:h.choices[0].message.content,tokensConsumed:s,promptTokens:t,completionTokens:o,remainingTokens:n?`UNLIMITED`:V.headers.get(`X-Token-Quota-Remaining`)||`Terbatas`,tokenQuota:n?`UNLIMITED`:15e3}),n&&await Z()}else J({success:!1,status:V.status,latencyMs:a,error:h?.error?.message||h?.message||`Hit test gagal dieksekusi.`})}catch(t){J({success:!1,status:500,latencyMs:Date.now()-e,error:t.message||`Koneksi ke backend API gagal.`})}finally{nn(!1)}},$=(()=>{let e=[];for(let t=6;t>=0;t--){let n=new Date;n.setDate(n.getDate()-t);let V=n.toISOString().slice(0,10),h=on.find(e=>e.date===V);e.push({date:V,label:n.toLocaleDateString(`id-ID`,{weekday:`short`,day:`numeric`,month:`short`}),tokens:h&&h.totalTokens||0,requests:h&&h.requestCount||0})}return e})(),sr=Math.max(100,...$.map(e=>e.tokens)),cr=Math.max(5,...$.map(e=>e.requests));return o.jsxs(`div`,{className:`api-marketplace`,children:[o.jsx(`nav`,{className:`api-nav`,children:o.jsxs(`div`,{className:`nav-container`,children:[o.jsxs(`div`,{className:`logo`,onClick:()=>{l(`landing`),L(!1)},style:{cursor:`pointer`},children:[o.jsx(`h1`,{children:`⚡ DeeperNova API`}),o.jsx(`span`,{className:`tagline`,children:`Enterprise AI Gateway & Sub-20ms Search`})]}),o.jsxs(`div`,{className:`nav-right-cluster`,children:[o.jsxs(`div`,{className:`api-nav-actions`,children:[o.jsx(`button`,{className:`btn-back-home`,onClick:()=>d?.(`chat`),title:`Kembali ke DeeperNova AI Chat`,children:`← Chat AI`}),o.jsx(`button`,{className:`btn-back-home desktop-only-btn`,onClick:()=>d?.(`landing`),title:`Kembali ke Beranda Utama`,children:`Beranda`}),u.length>0?o.jsxs(`button`,{className:`btn-get-started`,onClick:()=>{g(!0),L(!1)},children:[o.jsx(`span`,{className:`btn-text-full`,children:`+ Buat API Key`}),o.jsx(`span`,{className:`btn-text-mobile`,children:`+ Key`})]}):V?o.jsxs(`button`,{className:`btn-get-started`,onClick:()=>{g(!0),L(!1)},children:[o.jsx(`span`,{className:`btn-text-full`,children:`Dapatkan Kunci API`}),o.jsx(`span`,{className:`btn-text-mobile`,children:`Kunci API`})]}):o.jsxs(`button`,{className:`btn-get-started`,onClick:()=>{te?te():d?.(`landing`),L(!1)},children:[o.jsx(`span`,{className:`btn-text-full`,children:`Login / Daftar`}),o.jsx(`span`,{className:`btn-text-mobile`,children:`Login`})]})]}),o.jsx(`button`,{className:`nav-toggle`,onClick:()=>L(e=>!e),"aria-label":`Toggle navigation menu`,children:I?`✕`:`☰`})]}),o.jsxs(`div`,{className:`api-nav-menu ${I?`open`:`collapsed`}`,children:[o.jsx(`button`,{className:`api-nav-btn ${c===`landing`?`active`:``}`,onClick:()=>{l(`landing`),L(!1)},children:`🏠 Beranda Portal API`}),o.jsx(`button`,{className:`api-nav-btn ${c===`docs`?`active`:``}`,onClick:()=>{l(`docs`),L(!1)},children:`📖 Dokumentasi API`}),o.jsx(`button`,{className:`api-nav-btn ${c===`dashboard`?`active`:``}`,onClick:()=>{l(`dashboard`),L(!1)},children:`🔑 Dashboard & Keys`}),o.jsx(`button`,{className:`api-nav-btn ${c===`usage`?`active`:``}`,onClick:()=>{l(`usage`),L(!1)},children:`📊 Laporan Usage & Grafik`}),o.jsx(`div`,{className:`mobile-menu-divider`}),o.jsx(`button`,{className:`api-nav-btn mobile-back-home-btn`,onClick:()=>{d?.(`chat`),L(!1)},children:`← Kembali ke DeeperNova AI Chat`}),o.jsx(`button`,{className:`api-nav-btn mobile-back-home-btn`,onClick:()=>{d?.(`landing`),L(!1)},children:`Beranda Utama`}),n&&o.jsx(`div`,{className:`mobile-user-status`,children:o.jsxs(`span`,{children:[`Login sebagai: `,o.jsx(`strong`,{children:n.username||n.email||`Developer`})]})})]})]})}),o.jsxs(`div`,{className:`token-welcome-ribbon`,children:[o.jsx(`div`,{className:`token-welcome-left`,children:o.jsxs(`span`,{children:[o.jsx(`strong`,{children:`Akses Publik Tanpa Key:`}),` 8 req/menit · 15K token/hari \xA0|\xA0 `,o.jsx(`strong`,{children:`Dengan Akun & API Key:`}),` 60 req/menit · `,o.jsx(`strong`,{children:`Kuota Unlimited`})]})}),o.jsx(`div`,{className:`token-welcome-right`,children:o.jsxs(`span`,{children:[`Status Akun: `,o.jsx(`strong`,{children:u.length>0?`Unlimited Token`:`Public Tier`})]})})]}),ct&&o.jsxs(`div`,{className:`alert-toast success`,children:[`✓ `,ct]}),H&&o.jsxs(`div`,{className:`alert-toast error`,children:[`⚠️ `,H]}),o.jsxs(`div`,{className:`api-container`,children:[c===`landing`&&o.jsxs(`div`,{className:`api-landing-page`,children:[o.jsxs(`header`,{className:`hero-section`,children:[o.jsxs(`h1`,{className:`hero-title`,children:[`DeeperNova API Platform & `,o.jsx(`br`,{}),o.jsx(`span`,{className:`gradient-text`,children:`Search Engine Gateway`})]}),o.jsxs(`p`,{className:`hero-subtitle`,children:[`Endpoint REST kompatibel OpenAI (`,o.jsx(`code`,{children:`/v1/chat/completions`}),`) dengan pilihan model termasuk `,o.jsx(`strong`,{children:`DeeperNova Altern (27B MoE)`}),`, `,o.jsx(`strong`,{children:`Qwen 2.5 VL 72B`}),`, dan `,o.jsx(`strong`,{children:`Nemotron 550B`}),`. Bisa langsung di-hit tanpa API Key (terbatas), atau buat akun untuk `,o.jsx(`strong`,{children:`rate limit tinggi & kuota unlimited`}),`.`]}),o.jsxs(`div`,{className:`hero-cta-group`,children:[o.jsx(`button`,{className:`btn-primary-large`,onClick:()=>l(`dashboard`),children:`Buka Console & Uji API`}),o.jsx(`button`,{className:`btn-secondary-large`,onClick:()=>l(`docs`),children:`Dokumentasi API`}),o.jsx(`button`,{className:`btn-secondary-large`,onClick:()=>l(`usage`),children:`Laporan Usage`})]}),o.jsxs(`div`,{className:`platform-pillars-grid`,children:[o.jsxs(`div`,{className:`pillar-card ai-pillar`,children:[o.jsx(`div`,{className:`pillar-icon`,children:`🌟`}),o.jsxs(`h3`,{children:[`Unified Model Router & FreeLLM API (`,s.length,` Model)`]}),o.jsxs(`p`,{children:[`Satu endpoint OpenAI-compatible untuk akses `,o.jsx(`strong`,{children:`DeeperNova Altern (27B MoE)`}),`, NVIDIA Nemotron 3 Ultra 550B / Lightning 838K, Meta Llama 3.3 70B, Qwen 3.8 / 2.5 VL, Mistral Small 3.2, GPT-OSS 120B & Cohere North Code.`]}),o.jsxs(`ul`,{className:`pillar-list`,children:[o.jsxs(`li`,{children:[`✓ Gaya OpenRouter: Ganti model cukup ubah 1 field `,o.jsx(`code`,{children:`model`})]}),o.jsx(`li`,{children:`✓ Auto-Failover Multi-Akun (Bebas rate limit 429 saat trafik padat)`}),o.jsx(`li`,{children:`✓ Jendela Konteks hingga 838.000 Token & Vision Multimodal`}),o.jsx(`li`,{children:`✓ Streaming SSE Real-Time & kompatibel OpenAI SDK`})]}),o.jsx(`button`,{className:`btn-pillar`,onClick:()=>{S(`ai`),w(`models`),l(`docs`)},children:`Jelajahi Katalog Model & Docs ➔`})]}),o.jsxs(`div`,{className:`pillar-card search-pillar`,children:[o.jsx(`div`,{className:`pillar-icon`,children:`🔍`}),o.jsx(`h3`,{children:`DeeperNova Search Engine API`}),o.jsx(`p`,{children:`Mesin pencari mandiri berkecepatan tinggi dengan latensi sub-20ms dan indeks web real-time.`}),o.jsxs(`ul`,{className:`pillar-list`,children:[o.jsxs(`li`,{children:[`✓ Endpoint: `,o.jsx(`code`,{children:`/api/v1/search`}),`, `,o.jsx(`code`,{children:`/images`}),`, `,o.jsx(`code`,{children:`/news`})]}),o.jsx(`li`,{children:`✓ Latensi pencarian rata-rata 12ms - 18ms`}),o.jsx(`li`,{children:`✓ Anti-typo cerdas & pembobotan BM25 presisi`}),o.jsx(`li`,{children:`✓ Web grounding siap diintegrasikan ke RAG / Agent`})]}),o.jsx(`button`,{className:`btn-pillar`,onClick:()=>{S(`search`),l(`docs`)},children:`Dokumentasi Search Engine API ➔`})]})]})]}),o.jsxs(`section`,{className:`preview-section`,children:[o.jsxs(`div`,{className:`preview-header`,children:[o.jsx(`h3`,{children:`Integrasi Instan (Copy-Paste Siap Jalan)`}),o.jsxs(`p`,{children:[`Pilih bahasa, model, dan mode akses — langsung jalankan ke `,o.jsxs(`code`,{children:[X,`/v1/chat/completions`]}),` tanpa konfigurasi rumit.`]})]}),(()=>{let e=P===`with-key`,t=`${X}/v1/chat/completions`,n={curl:e?`curl -X POST "${t}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -d '{"model":"${G}","messages":[{"role":"user","content":"Halo!"}]}'`:`curl -X POST "${t}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${G}","messages":[{"role":"user","content":"Halo!"}]}'`,javascript:e?`const res = await fetch("${t}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer YOUR_API_KEY"
  },
  body: JSON.stringify({
    model: "${G}",
    messages: [{ role: "user", content: "Halo!" }]
  })
});
const data = await res.json();
console.log(data.choices[0].message.content);`:`const res = await fetch("${t}", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    model: "${G}",
    messages: [{ role: "user", content: "Halo!" }]
  })
});
const data = await res.json();
console.log(data.choices[0].message.content);`,python:e?`import requests

res = requests.post(
    "${t}",
    headers={"Authorization": "Bearer YOUR_API_KEY"},
    json={"model": "${G}", "messages": [{"role": "user", "content": "Halo!"}]}
)
print(res.json()["choices"][0]["message"]["content"])`:`import requests

res = requests.post(
    "${t}",
    json={"model": "${G}", "messages": [{"role": "user", "content": "Halo!"}]}
)
print(res.json()["choices"][0]["message"]["content"])`,openai:`import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${X}/v1",
  apiKey: ${e?`"YOUR_API_KEY"`:`"public"`} // ${e?`Unlimited token + 60 req/m`:`Bisa langsung jalan tanpa key`}
});

const out = await client.chat.completions.create({
  model: "${G}",
  messages: [{ role: "user", content: "Halo!" }]
});
console.log(out.choices[0].message.content);`},V=n[A]?A:`javascript`,h=n[V];return o.jsxs(`div`,{className:`dev-quickstart-box`,children:[o.jsxs(`div`,{className:`dev-quickstart-controls`,children:[o.jsx(`div`,{className:`dev-qs-tabs`,children:[{id:`javascript`,label:`JavaScript`},{id:`curl`,label:`cURL`},{id:`python`,label:`Python`},{id:`openai`,label:`OpenAI SDK`}].map(e=>o.jsx(`button`,{type:`button`,className:`lang-tab-btn ${V===e.id?`active`:``}`,onClick:()=>j(e.id),children:e.label},e.id))}),o.jsxs(`div`,{className:`dev-qs-selectors`,children:[o.jsx(`select`,{className:`form-select dev-qs-select`,value:G,onChange:e=>{K(e.target.value),ue(e.target.value)},"aria-label":`Model`,children:s.map(e=>o.jsxs(`option`,{value:e.id,children:[e.id,` — `,e.provider,` (`,e.context,e.vision?` · Vision`:``,`)`]},e.id))}),o.jsx(`button`,{type:`button`,className:`lang-tab-btn ${e?``:`active`}`,onClick:()=>F(`no-key`),children:`Tanpa Key`}),o.jsx(`button`,{type:`button`,className:`lang-tab-btn ${e?`active`:``}`,onClick:()=>F(`with-key`),children:`Dengan Key`})]})]}),o.jsxs(`div`,{className:`code-box-wrapper`,children:[o.jsxs(`div`,{className:`code-box-header`,children:[o.jsxs(`span`,{className:`code-box-title`,children:[`POST `,t]}),o.jsx(`button`,{type:`button`,className:`copy-btn-snippet`,onClick:()=>Q(h,`quick-snippet`),children:y===`quick-snippet`?`✓ Tersalin`:`Salin Kode`})]}),o.jsx(`pre`,{className:`code-snippet-pre`,children:o.jsx(`code`,{children:h})})]})]})})()]})]}),c===`usage`&&o.jsxs(`div`,{className:`usage-page`,children:[o.jsxs(`div`,{className:`page-header-row`,children:[o.jsxs(`div`,{children:[o.jsx(`h2`,{children:`📊 Laporan Penggunaan & Grafik Usage`}),o.jsx(`p`,{children:`Pantau konsumsi token, volume request harian, dan metrik latensi API Anda secara transparan.`})]}),o.jsx(`button`,{className:`btn-secondary`,onClick:er,disabled:rn,children:rn?`Memperbarui...`:`🔄 Refresh Data Usage`})]}),o.jsxs(`div`,{className:`metrics-cards-grid`,children:[o.jsxs(`div`,{className:`metric-box`,children:[o.jsx(`div`,{className:`metric-icon`,children:`🔥`}),o.jsxs(`div`,{className:`metric-info`,children:[o.jsx(`span`,{className:`metric-label`,children:`Total Token Terpakai`}),o.jsx(`span`,{className:`metric-val`,children:(ie||un.totalTokens).toLocaleString()}),o.jsx(`span`,{className:`metric-sub`,children:`Token diproses`})]})]}),o.jsxs(`div`,{className:`metric-box`,children:[o.jsx(`div`,{className:`metric-icon`,children:`🎁`}),o.jsxs(`div`,{className:`metric-info`,children:[o.jsx(`span`,{className:`metric-label`,children:`Sisa Kuota Gratis`}),o.jsx(`span`,{className:`metric-val`,children:oe.toLocaleString()}),o.jsx(`span`,{className:`metric-sub`,children:`dari 1.000.000 token`})]})]}),o.jsxs(`div`,{className:`metric-box`,children:[o.jsx(`div`,{className:`metric-icon`,children:`🚀`}),o.jsxs(`div`,{className:`metric-info`,children:[o.jsx(`span`,{className:`metric-label`,children:`Total Request`}),o.jsx(`span`,{className:`metric-val`,children:un.totalRequests}),o.jsx(`span`,{className:`metric-sub`,children:`Panggilan API`})]})]}),o.jsxs(`div`,{className:`metric-box`,children:[o.jsx(`div`,{className:`metric-icon`,children:`⚡`}),o.jsxs(`div`,{className:`metric-info`,children:[o.jsx(`span`,{className:`metric-label`,children:`Rata-Rata Latensi`}),o.jsxs(`span`,{className:`metric-val`,children:[un.avgLatency||120,` ms`]}),o.jsx(`span`,{className:`metric-sub`,children:`Super responsif`})]})]})]}),o.jsxs(`div`,{className:`chart-card-wrapper`,children:[o.jsx(`div`,{className:`chart-header`,children:o.jsxs(`div`,{children:[o.jsx(`h3`,{children:`📈 Grafik Tren Penggunaan Token Harian (7 Hari Terakhir)`}),o.jsx(`p`,{className:`chart-subtitle`,children:`Akumulasi input dan output token per hari yang tercatat di server.`})]})}),o.jsx(`div`,{className:`chart-canvas-container`,children:o.jsx(`div`,{className:`chart-bars-row`,children:$.map((e,t)=>{let n=sr>0?Math.max(8,Math.round(e.tokens/sr*100)):8;return o.jsxs(`div`,{className:`chart-bar-col`,children:[o.jsxs(`div`,{className:`chart-bar-tooltip`,children:[o.jsx(`strong`,{children:e.date}),o.jsx(`br`,{}),e.tokens.toLocaleString(),` Token`,o.jsx(`br`,{}),e.requests,` Request`]}),o.jsx(`div`,{className:`chart-bar-track`,children:o.jsx(`div`,{className:`chart-bar-fill`,style:{height:`${n}%`}})}),o.jsx(`span`,{className:`chart-bar-label`,children:e.label}),o.jsx(`span`,{className:`chart-bar-val`,children:e.tokens>0?`${e.tokens}t`:`0`})]},t)})})})]}),o.jsxs(`div`,{className:`chart-card-wrapper`,style:{marginTop:`20px`},children:[o.jsx(`div`,{className:`chart-header`,children:o.jsxs(`div`,{children:[o.jsx(`h3`,{children:`📊 Grafik Volume Panggilan Request Harian`}),o.jsx(`p`,{className:`chart-subtitle`,children:`Frekuensi pemanggilan endpoint API DeeperNova per hari.`})]})}),o.jsx(`div`,{className:`chart-canvas-container`,children:o.jsx(`div`,{className:`chart-bars-row`,children:$.map((e,t)=>{let n=cr>0?Math.max(8,Math.round(e.requests/cr*100)):8;return o.jsxs(`div`,{className:`chart-bar-col`,children:[o.jsxs(`div`,{className:`chart-bar-tooltip`,children:[o.jsx(`strong`,{children:e.date}),o.jsx(`br`,{}),e.requests,` Request Berhasil`]}),o.jsx(`div`,{className:`chart-bar-track`,children:o.jsx(`div`,{className:`chart-bar-fill requests-fill`,style:{height:`${n}%`}})}),o.jsx(`span`,{className:`chart-bar-label`,children:e.label}),o.jsxs(`span`,{className:`chart-bar-val`,children:[e.requests,` req`]})]},t)})})})]}),o.jsxs(`div`,{className:`logs-table-card`,style:{marginTop:`24px`},children:[o.jsx(`div`,{className:`chart-header`,children:o.jsxs(`div`,{children:[o.jsx(`h3`,{children:`📋 Riwayat Pemanggilan API Terkini (Server Database Logs)`}),o.jsx(`p`,{className:`chart-subtitle`,children:`Catatan historis setiap panggilan API yang tercatat di database server.`})]})}),cn.length===0?o.jsxs(`div`,{className:`empty-logs-box`,children:[o.jsx(`p`,{children:`Belum ada rekaman pemanggilan API untuk akun ini.`}),o.jsx(`button`,{className:`btn-primary`,onClick:()=>l(`dashboard`),children:`Coba Hit API Sekarang di Dashboard`})]}):o.jsx(`div`,{className:`table-responsive`,children:o.jsxs(`table`,{className:`logs-table`,children:[o.jsx(`thead`,{children:o.jsxs(`tr`,{children:[o.jsx(`th`,{children:`Waktu (WIB)`}),o.jsx(`th`,{children:`Endpoint`}),o.jsx(`th`,{children:`Model`}),o.jsx(`th`,{children:`Token In/Out`}),o.jsx(`th`,{children:`Total Token`}),o.jsx(`th`,{children:`Status`}),o.jsx(`th`,{children:`Latensi`})]})}),o.jsx(`tbody`,{children:cn.map(e=>o.jsxs(`tr`,{children:[o.jsx(`td`,{style:{fontSize:`12px`,color:`#64748b`},children:new Date(e.createdAt).toLocaleString(`id-ID`)}),o.jsx(`td`,{children:o.jsx(`code`,{children:e.endpoint})}),o.jsx(`td`,{children:o.jsx(`span`,{className:`model-chip`,children:e.model})}),o.jsxs(`td`,{children:[e.promptTokens||0,` / `,e.completionTokens||0]}),o.jsx(`td`,{children:o.jsx(`strong`,{children:(e.totalTokens||0).toLocaleString()})}),o.jsx(`td`,{children:o.jsxs(`span`,{className:`status-pill ${e.statusCode<400?`ok`:`err`}`,children:[`HTTP `,e.statusCode]})}),o.jsxs(`td`,{children:[e.latencyMs,` ms`]})]},e.id))})]})})]})]}),c===`docs`&&o.jsxs(`div`,{className:`docs-page`,children:[o.jsxs(`div`,{className:`docs-header`,children:[o.jsx(`h2`,{children:`Dokumentasi Lengkap DeeperNova API`}),o.jsx(`p`,{children:`Pilih platform API yang ingin Anda integrasikan dengan panduan langkah demi langkah.`}),o.jsxs(`div`,{className:`docs-platform-selector`,children:[o.jsx(`button`,{className:`docs-platform-btn ${x===`ai`?`active`:``}`,onClick:()=>S(`ai`),children:`🌟 FreeLLM Cloud AI API`}),o.jsx(`button`,{className:`docs-platform-btn ${x===`search`?`active`:``}`,onClick:()=>S(`search`),children:`🔍 DeeperNova Search Engine API`})]})]}),x===`ai`&&(()=>{let e=at,t=`${X}/v1/chat/completions`,n=(n=>{let V=e.vision&&O===!1?{model:e.id,messages:[{role:`system`,content:`Kamu adalah asisten AI yang akurat.`},{role:`user`,content:[{type:`text`,text:e.samplePrompt},{type:`image_url`,image_url:{url:`https://example.com/diagram.png`}}]}],temperature:e.recommendedParams.temperature,max_tokens:e.recommendedParams.max_tokens,stream:O}:{model:e.id,messages:[{role:`system`,content:`Kamu adalah asisten AI yang cepat dan tepat.`},{role:`user`,content:e.samplePrompt}],temperature:e.recommendedParams.temperature,max_tokens:e.recommendedParams.max_tokens,stream:O},h=JSON.stringify(V,null,2);return n===`javascript`?`// Menggunakan ${e.name} via Fetch API (OpenAI-Compatible)
const response = await fetch("${t}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",${D?`
    "Authorization": "Bearer YOUR_DEEPERNOVA_API_KEY"`:``}
  },
  body: JSON.stringify(${h.replace(/\n/g,`
  `)})
});

${O?`const reader = response.body.getReader();
const decoder = new TextDecoder();
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  console.log(decoder.decode(value));
}`:`const data = await response.json();
console.log(data.choices[0].message.content);`}`:n===`openai`?`import OpenAI from "openai";

// Drop-in replacement gaya OpenRouter — cukup ganti baseURL & model!
const client = new OpenAI({
  baseURL: "${X}/v1",
  apiKey: ${D?`process.env.DEEPERNOVA_API_KEY || "YOUR_API_KEY"`:`"public"`}
});

const completion = await client.chat.completions.create(${h});

console.log(${O?`completion // iterate async chunks`:`completion.choices[0].message.content`});`:n===`python`?`# Menggunakan ${e.name} dengan Python requests
import requests

url = "${t}"
headers = {
    "Content-Type": "application/json",${D?`
    "Authorization": "Bearer YOUR_DEEPERNOVA_API_KEY"`:``}
}
payload = ${h.replace(/true/g,`True`).replace(/false/g,`False`)}

res = requests.post(url, headers=headers, json=payload${O?`, stream=True`:``})
${O?`for line in res.iter_lines():
    if line:
        print(line.decode("utf-8"))`:`print(res.json()["choices"][0]["message"]["content"])`}`:`curl -X POST "${t}" \\
  -H "Content-Type: application/json" \\${D?`
  -H "Authorization: Bearer YOUR_DEEPERNOVA_API_KEY" \\`:``}
  -d '${JSON.stringify({model:e.id,messages:[{role:`user`,content:e.samplePrompt}],stream:O})}'`})(A);return o.jsxs(`div`,{className:`docs-content-wrapper`,children:[o.jsxs(`div`,{className:`docs-or-topbar`,children:[o.jsxs(`div`,{className:`docs-subnav`,children:[o.jsxs(`button`,{className:`docs-subnav-btn ${C===`models`?`active`:``}`,onClick:()=>w(`models`),children:[`Model Catalog (`,s.length,`)`]}),o.jsxs(`button`,{className:`docs-subnav-btn ${C===`getting-started`?`active`:``}`,onClick:()=>w(`getting-started`),children:[`Quickstart (`,e.id,`)`]}),o.jsx(`button`,{className:`docs-subnav-btn ${C===`chat`?`active`:``}`,onClick:()=>w(`chat`),children:`Chat Completions & Parameter`}),o.jsx(`button`,{className:`docs-subnav-btn ${C===`balance`?`active`:``}`,onClick:()=>w(`balance`),children:`Cek Kuota & Endpoints`})]}),k&&o.jsxs(`div`,{className:`or-pool-pill`,title:`Multi-akun upstream otomatis failover saat rate limit`,children:[o.jsx(`span`,{className:`or-pool-dot`}),o.jsxs(`span`,{children:[k.healthyCount,`/`,k.totalAccounts,` Akun Upstream Sehat · Auto Failover`]})]})]}),o.jsxs(`div`,{className:`docs-body`,children:[C===`models`&&o.jsxs(`section`,{className:`docs-section`,children:[o.jsxs(`div`,{className:`or-catalog-head`,children:[o.jsxs(`div`,{children:[o.jsxs(`h3`,{children:[`Katalog Model AI DeeperNova (`,s.length,` Model Aktif)`]}),o.jsxs(`p`,{children:[`Pilih model mana saja seperti OpenRouter — semua kompatibel OpenAI SDK lewat 1 URL (`,o.jsxs(`code`,{children:[X,`/v1`]}),`), lengkap dengan failover multi-akun otomatis.`]})]}),o.jsxs(`button`,{type:`button`,className:`btn-primary-small`,onClick:()=>{K(e.id),en(e.samplePrompt),l(`dashboard`)},children:[`Uji `,e.id,` di Playground ➔`]})]}),o.jsxs(`div`,{className:`or-filter-toolbar`,children:[o.jsx(`input`,{type:`text`,className:`form-input or-search-input`,placeholder:`Cari model (mis. altern, nemotron, llama, qwen, coding, vision)...`,value:T,onChange:e=>de(e.target.value)}),o.jsx(`div`,{className:`or-filter-chips`,children:[{id:`all`,label:`Semua (${s.length})`},{id:`flagship`,label:`Flagship (Altern)`},{id:`multimodal`,label:`Vision`},{id:`reasoning`,label:`Reasoning`},{id:`coding`,label:`Coding`},{id:`fast`,label:`Ultra-Cepat`},{id:`router`,label:`Auto Router`}].map(e=>o.jsx(`button`,{type:`button`,className:`or-filter-chip ${E===e.id?`active`:``}`,onClick:()=>et(e.id),children:e.label},e.id))})]}),o.jsxs(`div`,{className:`or-split-layout`,children:[o.jsx(`div`,{className:`or-model-list`,children:it.length===0?o.jsxs(`div`,{className:`or-empty-filter`,children:[`Tidak ada model yang cocok dengan "`,T,`".`]}):it.map(t=>o.jsxs(`button`,{type:`button`,className:`or-model-row ${e.id===t.id?`active`:``}`,onClick:()=>ue(t.id),children:[o.jsxs(`div`,{className:`or-row-top`,children:[o.jsx(`span`,{className:`or-provider-tag`,children:t.provider}),o.jsx(`span`,{className:`or-row-title`,children:t.name}),o.jsx(`span`,{className:`or-price-pill`,children:`$0 Gratis`})]}),o.jsxs(`div`,{className:`or-row-id-line`,children:[o.jsx(`code`,{children:t.id}),o.jsx(`span`,{className:`or-meta-sep`,children:`•`}),o.jsxs(`span`,{children:[`Konteks `,t.context]}),o.jsx(`span`,{className:`or-meta-sep`,children:`•`}),o.jsx(`span`,{children:t.latency})]}),o.jsx(`p`,{className:`or-row-desc`,children:t.summary}),o.jsx(`div`,{className:`or-row-tags`,children:t.tags.map(e=>o.jsx(`span`,{className:`or-mini-tag`,children:e},e))})]},t.id))}),o.jsxs(`aside`,{className:`or-detail-panel`,children:[o.jsx(`div`,{className:`or-detail-header`,children:o.jsxs(`div`,{children:[o.jsxs(`div`,{className:`or-detail-provider`,children:[e.provider,` · `,e.hardwareSpec]}),o.jsx(`h4`,{className:`or-detail-title`,children:e.name}),o.jsxs(`div`,{className:`or-id-copy-row`,children:[o.jsx(`code`,{children:e.id}),o.jsx(`button`,{type:`button`,className:`btn-copy-small`,onClick:()=>Q(e.id,`copy-model-id`),children:y===`copy-model-id`?`✓ Tersalin`:`Salin ID`})]})]})}),o.jsxs(`div`,{className:`or-specs-grid`,children:[o.jsxs(`div`,{className:`or-spec-cell`,children:[o.jsx(`span`,{children:`Context Window`}),o.jsx(`strong`,{children:e.context})]}),o.jsxs(`div`,{className:`or-spec-cell`,children:[o.jsx(`span`,{children:`Latensi Rata-rata`}),o.jsx(`strong`,{children:e.latency})]}),o.jsxs(`div`,{className:`or-spec-cell`,children:[o.jsx(`span`,{children:`Input Gambar`}),o.jsx(`strong`,{children:e.vision?`Ya (image_url)`:`Teks`})]}),o.jsxs(`div`,{className:`or-spec-cell`,children:[o.jsx(`span`,{children:`Tarif Token`}),o.jsx(`strong`,{children:`Gratis ($0)`})]})]}),o.jsx(`p`,{className:`or-detail-summary`,children:e.summary}),o.jsxs(`div`,{className:`or-detail-toggles`,children:[o.jsx(`button`,{type:`button`,className:`lang-btn ${D?`active`:``}`,onClick:()=>tt(!0),children:`Dengan API Key`}),o.jsx(`button`,{type:`button`,className:`lang-btn ${D?``:`active`}`,onClick:()=>tt(!1),children:`Tanpa Key (Publik)`}),o.jsx(`button`,{type:`button`,className:`lang-btn ${O?`active`:``}`,onClick:()=>nt(e=>!e),children:O?`✓ Stream SSE: ON`:`Stream SSE: OFF`})]}),o.jsxs(`div`,{className:`lang-selector-row`,children:[o.jsx(`button`,{className:`lang-btn ${A===`javascript`?`active`:``}`,onClick:()=>j(`javascript`),children:`JavaScript`}),o.jsx(`button`,{className:`lang-btn ${A===`openai`?`active`:``}`,onClick:()=>j(`openai`),children:`OpenAI SDK`}),o.jsx(`button`,{className:`lang-btn ${A===`python`?`active`:``}`,onClick:()=>j(`python`),children:`Python`}),o.jsx(`button`,{className:`lang-btn ${A===`curl`?`active`:``}`,onClick:()=>j(`curl`),children:`cURL`})]}),o.jsxs(`div`,{className:`code-box-wrapper`,children:[o.jsxs(`div`,{className:`code-box-header`,children:[o.jsxs(`span`,{className:`code-box-title`,children:[`Integrasi `,e.id]}),o.jsx(`button`,{type:`button`,className:`copy-btn-snippet`,onClick:()=>Q(n,`detail-snippet`),children:y===`detail-snippet`?`✓ Tersalin`:`Salin Kode`})]}),o.jsx(`pre`,{className:`code-snippet-pre`,children:o.jsx(`code`,{children:n})})]}),o.jsx(`div`,{className:`or-detail-actions`,children:o.jsxs(`button`,{type:`button`,className:`btn-primary-large`,style:{width:`100%`},onClick:()=>{K(e.id),en(e.samplePrompt),l(`dashboard`)},children:[`Uji `,e.id,` Sekarang di Console ➔`]})})]})]})]}),C===`getting-started`&&o.jsxs(`section`,{className:`docs-section`,children:[o.jsxs(`h3`,{children:[`1. Quickstart Multi-Model (`,e.name,`)`]}),o.jsxs(`p`,{children:[`Gunakan arsitektur `,o.jsx(`strong`,{children:`OpenAI-Compatible Unified Gateway`}),` bergaya OpenRouter. Cukup arahkan `,o.jsx(`code`,{children:`baseURL`}),` ke endpoint DeeperNova dan ganti parameter `,o.jsx(`code`,{children:`model`}),` sesuai kebutuhan (`,s.length,` model tersedia, default rekomendasi: `,o.jsx(`code`,{children:`deepernova-altern`}),`).`]}),o.jsxs(`div`,{className:`or-quick-model-strip`,children:[o.jsx(`label`,{htmlFor:`docs-quickstart-model`,children:o.jsx(`strong`,{children:`Pilih Model Dokumentasi:`})}),o.jsx(`select`,{id:`docs-quickstart-model`,className:`form-select dev-qs-select`,value:le,onChange:e=>ue(e.target.value),children:s.map(e=>o.jsxs(`option`,{value:e.id,children:[e.id,` — `,e.name]},e.id))}),o.jsx(`button`,{type:`button`,className:`btn-copy-small`,onClick:()=>w(`models`),children:`Lihat Semua Spek Model ➔`})]}),o.jsxs(`div`,{className:`base-url-card`,children:[o.jsx(`span`,{className:`base-url-label`,children:`Endpoint Base URL Resmi:`}),o.jsxs(`code`,{className:`base-url-val`,children:[X,`/v1`]}),o.jsx(`button`,{className:`btn-copy-small`,onClick:()=>Q(`${X}/v1`,`base-url-ai`),children:y===`base-url-ai`?`✓ Tersalin`:`Copy`})]}),o.jsxs(`div`,{className:`lang-selector-row`,children:[o.jsx(`button`,{className:`lang-btn ${A===`javascript`?`active`:``}`,onClick:()=>j(`javascript`),children:`JavaScript (Fetch)`}),o.jsx(`button`,{className:`lang-btn ${A===`openai`?`active`:``}`,onClick:()=>j(`openai`),children:`OpenAI SDK`}),o.jsx(`button`,{className:`lang-btn ${A===`python`?`active`:``}`,onClick:()=>j(`python`),children:`Python (Requests)`}),o.jsx(`button`,{className:`lang-btn ${A===`curl`?`active`:``}`,onClick:()=>j(`curl`),children:`cURL`})]}),o.jsxs(`div`,{className:`code-box-wrapper`,children:[o.jsxs(`div`,{className:`code-box-header`,children:[o.jsxs(`span`,{className:`code-box-title`,children:[`POST `,t,` (`,e.id,`)`]}),o.jsx(`button`,{type:`button`,className:`copy-btn-snippet`,onClick:()=>Q(n,`qs-snippet`),children:y===`qs-snippet`?`✓ Tersalin`:`Salin Kode`})]}),o.jsx(`pre`,{className:`code-snippet-pre`,children:o.jsx(`code`,{children:n})})]})]}),C===`chat`&&o.jsxs(`section`,{className:`docs-section`,children:[o.jsxs(`h3`,{children:[`2. Endpoint Chat Completions (`,o.jsx(`code`,{children:`POST /v1/chat/completions`}),`)`]}),o.jsxs(`p`,{children:[`Mendukung percakapan teks, Multimodal Vision (`,o.jsx(`code`,{children:`image_url`}),` untuk `,o.jsx(`code`,{children:`deepernova-altern`}),`, `,o.jsx(`code`,{children:`qwen2.5-vl-72b`}),`, `,o.jsx(`code`,{children:`nemotron-3.5-super-vl`}),`, `,o.jsx(`code`,{children:`mistral-small-3.2-24b`}),`), streaming SSE, serta auto-failover multi-akun upstream.`]}),o.jsxs(`div`,{className:`param-table-card`,children:[o.jsx(`h4`,{children:`Parameter Request & Model Tersedia:`}),o.jsx(`div`,{className:`table-responsive`,children:o.jsxs(`table`,{className:`param-table`,children:[o.jsx(`thead`,{children:o.jsxs(`tr`,{children:[o.jsx(`th`,{children:`Parameter`}),o.jsx(`th`,{children:`Tipe`}),o.jsx(`th`,{children:`Deskripsi`})]})}),o.jsxs(`tbody`,{children:[o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`model`})}),o.jsx(`td`,{children:`string`}),o.jsxs(`td`,{children:[o.jsx(`code`,{children:`deepernova-altern`}),`, `,o.jsx(`code`,{children:`free-router`}),`, `,o.jsx(`code`,{children:`llm7-turbo`}),`, `,o.jsx(`code`,{children:`nemotron-3.5-lightning`}),`, `,o.jsx(`code`,{children:`llama-3.3-70b`}),`, `,o.jsx(`code`,{children:`mistral-small-3.2-24b`}),`, `,o.jsx(`code`,{children:`nemotron-3-ultra-550b`}),`, `,o.jsx(`code`,{children:`nemotron-3.5-super-vl`}),`, `,o.jsx(`code`,{children:`nemotron-3-nano-omni-reasoning`}),`, `,o.jsx(`code`,{children:`qwen3.8-27b`}),`, `,o.jsx(`code`,{children:`qwen2.5-vl-72b`}),`, `,o.jsx(`code`,{children:`north-mini-code`}),`, `,o.jsx(`code`,{children:`gpt-oss-120b`})]})]}),o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`messages`})}),o.jsx(`td`,{children:`array`}),o.jsxs(`td`,{children:[`Daftar pesan role (`,o.jsx(`code`,{children:`system`}),`, `,o.jsx(`code`,{children:`user`}),`, `,o.jsx(`code`,{children:`assistant`}),`). Konten `,o.jsx(`code`,{children:`user`}),` bisa berupa string maupun array multimodal (`,o.jsx(`code`,{children:`text`}),` + `,o.jsx(`code`,{children:`image_url`}),`).`]})]}),o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`stream`})}),o.jsx(`td`,{children:`boolean`}),o.jsxs(`td`,{children:[o.jsx(`code`,{children:`true`}),` untuk Server-Sent Events (SSE) real-time token streaming`]})]}),o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`temperature`})}),o.jsx(`td`,{children:`number`}),o.jsx(`td`,{children:`Tingkat kreativitas (0.0 - 1.0, default 0.7)`})]}),o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`max_tokens`})}),o.jsx(`td`,{children:`integer`}),o.jsx(`td`,{children:`Maksimal token balasan (default 2048–4096)`})]}),o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`reasoning_effort`})}),o.jsx(`td`,{children:`string`}),o.jsxs(`td`,{children:[`Opsional: `,o.jsx(`code`,{children:`none`}),` (latensi minimum) atau `,o.jsx(`code`,{children:`medium`}),` / `,o.jsx(`code`,{children:`high`}),` pada model reasoning`]})]})]})]})})]}),o.jsxs(`div`,{className:`param-table-card`,style:{marginTop:`18px`},children:[o.jsx(`h4`,{children:`Daftar Endpoint Gateway & Multi-Akun Failover:`}),o.jsx(`div`,{className:`table-responsive`,children:o.jsxs(`table`,{className:`param-table`,children:[o.jsx(`thead`,{children:o.jsxs(`tr`,{children:[o.jsx(`th`,{children:`Endpoint`}),o.jsx(`th`,{children:`Method`}),o.jsx(`th`,{children:`Fungsi`})]})}),o.jsxs(`tbody`,{children:[o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`/v1/chat/completions`})}),o.jsx(`td`,{children:`POST`}),o.jsxs(`td`,{children:[`Inferensi teks, vision & streaming SSE semua `,s.length,` model`]})]}),o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`/v1/models`})}),o.jsx(`td`,{children:`GET`}),o.jsx(`td`,{children:`Daftar live seluruh model beserta metadata arsitektur & kemampuan vision`})]}),o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`/v1/balance`})}),o.jsx(`td`,{children:`GET`}),o.jsx(`td`,{children:`Cek kuota token & statistik pemakaian API Key`})]}),o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`code`,{children:`/api/freellm/pool`})}),o.jsx(`td`,{children:`GET`}),o.jsx(`td`,{children:`Pantau status kesehatan node upstream & auto-failover FreeLLM`})]})]})]})})]})]}),C===`balance`&&o.jsxs(`section`,{className:`docs-section`,children:[o.jsxs(`h3`,{children:[`4. Endpoint Cek Saldo Token (`,o.jsx(`code`,{children:`GET /v1/balance`}),`)`]}),o.jsx(`p`,{children:`Gunakan endpoint ini untuk memantau sisa token akun Anda dari dalam aplikasi Anda secara terprogram.`}),o.jsx(`pre`,{children:o.jsx(`code`,{children:`curl -X GET "${Y}/v1/balance" \\
  -H "Authorization: Bearer YOUR_DEEPERNOVA_API_KEY"`})}),o.jsx(`h4`,{children:`Contoh Respons:`}),o.jsx(`pre`,{children:o.jsx(`code`,{children:`{
  "success": true,
  "token_quota": 1000000,
  "tokens_used": 1420,
  "remaining_tokens": 998580
}`})})]})]})]})})(),x===`search`&&o.jsx(`div`,{className:`docs-content-wrapper`,children:o.jsx(`div`,{className:`docs-body`,style:{width:`100%`},children:o.jsxs(`section`,{className:`docs-section`,children:[o.jsx(`h3`,{children:`DeeperNova Search Engine API (Mandiri & Terdistribusi)`}),o.jsxs(`p`,{children:[`Akses indeks web mandiri DeeperNova dengan pencarian berbasis algoritma `,o.jsx(`strong`,{children:`BM25 & PageRank`}),`, latensi sub-20ms, dan ringkasan `,o.jsx(`strong`,{children:`AI Context`}),` yang siap diintegrasikan ke sistem `,o.jsx(`strong`,{children:`RAG (Retrieval-Augmented Generation)`}),`, agen AI otonom, peramban web, atau bot.`]}),o.jsxs(`div`,{className:`cors-banner-box`,children:[o.jsx(`span`,{className:`cors-banner-icon`,children:`🟢`}),o.jsxs(`div`,{children:[o.jsx(`strong`,{children:`Dukungan Frontend CORS 100% Aktif & Akses Bebas Tanpa API Key:`}),o.jsxs(`p`,{style:{margin:`4px 0 0`,fontSize:`13px`},children:[`Anda dapat langsung memanggil API ini dari peramban web mana saja (React, Next.js, Vue, Svelte, vanilla JS, skrip HTML) tanpa terhalang error CORS dan tanpa perlu backend proxy! Anda bisa menggunakannya `,o.jsx(`strong`,{children:`secara bebas tanpa API Key`}),` (Anonymous Free Access) atau menyertakan API Key untuk prioritas antrean QoS Governor.`]})]})]}),o.jsx(`div`,{className:`base-url-card`,children:o.jsxs(`div`,{children:[o.jsx(`span`,{className:`base-url-label`,children:`Endpoint Base URL Resmi (Cloudflare & Server):`}),o.jsxs(`div`,{style:{display:`flex`,alignItems:`center`,gap:`8px`,marginTop:`4px`},children:[o.jsxs(`code`,{className:`base-url-val`,children:[X,`/api/v1`]}),o.jsx(`button`,{className:`btn-copy-small`,onClick:()=>Q(`${X}/api/v1`,`base-url-search`),children:y===`base-url-search`?`✓ Tersalin`:`Copy`})]})]})}),o.jsxs(`div`,{style:{margin:`22px 0 10px`},children:[o.jsx(`span`,{style:{fontSize:`12.5px`,fontWeight:800,color:`var(--text-title)`,display:`block`,marginBottom:`8px`},children:`Pilih Mode Autentikasi Contoh Kode:`}),o.jsxs(`div`,{className:`search-auth-switcher`,children:[o.jsx(`button`,{className:`search-auth-btn ${P===`no-key`?`active`:``}`,onClick:()=>F(`no-key`),children:`🟢 Mode Bebas (Tanpa API Key - Anonymous)`}),o.jsx(`button`,{className:`search-auth-btn with-key ${P===`with-key`?`active with-key`:``}`,onClick:()=>F(`with-key`),children:`🔑 Mode API Key (Dedicated Developer Key)`})]}),o.jsx(`p`,{style:{fontSize:`12px`,color:`var(--text-muted)`,margin:`4px 0 14px`},children:P===`no-key`?`⚡ Mode Bebas: Panggil endpoint langsung tanpa header Authorization atau query key. Otomatis dilayani sebagai Anonymous Free User.`:`🚀 Mode API Key: Gunakan header Authorization: Bearer <KEY> atau demo key 'dn_live_free_public_demo' untuk alokasi bandwidth prioritas QoS.`})]}),o.jsx(`h4`,{children:`Referensi Endpoint DeeperNova Search API:`}),o.jsx(`div`,{className:`table-responsive`,children:o.jsxs(`table`,{className:`param-table`,children:[o.jsx(`thead`,{children:o.jsxs(`tr`,{children:[o.jsx(`th`,{children:`Endpoint & Metode`}),o.jsx(`th`,{children:`Autentikasi`}),o.jsx(`th`,{children:`Deskripsi Fungsi`}),o.jsx(`th`,{children:`Parameter Utama`})]})}),o.jsxs(`tbody`,{children:[o.jsxs(`tr`,{children:[o.jsxs(`td`,{children:[o.jsx(`code`,{children:`/api/v1/search`}),o.jsx(`br`,{}),o.jsx(`span`,{className:`search-method-badge`,children:`GET / POST`})]}),o.jsx(`td`,{children:o.jsx(`span`,{className:`auth-badge-free`,children:`Bebas (Tanpa Key)`})}),o.jsx(`td`,{children:`Pencarian web berkecepatan tinggi dengan BM25, PageRank, dan ringkasan context AI RAG.`}),o.jsxs(`td`,{children:[o.jsx(`code`,{children:`q`}),` (wajib), `,o.jsx(`code`,{children:`limit`}),` (1-50), `,o.jsx(`code`,{children:`page`}),`, `,o.jsx(`code`,{children:`timeFilter`}),` ('all','24h','7d')`]})]}),o.jsxs(`tr`,{children:[o.jsxs(`td`,{children:[o.jsx(`code`,{children:`/api/v1/news`}),o.jsx(`br`,{}),o.jsx(`span`,{className:`search-method-badge`,children:`GET`})]}),o.jsx(`td`,{children:o.jsx(`span`,{className:`auth-badge-free`,children:`Bebas (Tanpa Key)`})}),o.jsx(`td`,{children:`Pencarian berita terkini langsung dari 50+ media nasional terpercaya & RSS feeds real-time.`}),o.jsxs(`td`,{children:[o.jsx(`code`,{children:`q`}),`, `,o.jsx(`code`,{children:`limit`}),` (1-50), `,o.jsx(`code`,{children:`sort`}),` ('latest' | 'relevance')`]})]}),o.jsxs(`tr`,{children:[o.jsxs(`td`,{children:[o.jsx(`code`,{children:`/api/v1/images`}),o.jsx(`br`,{}),o.jsx(`span`,{className:`search-method-badge`,children:`GET`})]}),o.jsx(`td`,{children:o.jsx(`span`,{className:`auth-badge-free`,children:`Bebas (Tanpa Key)`})}),o.jsx(`td`,{children:`Pencarian gambar, ilustrasi, media visual, dan logo website terindeks.`}),o.jsxs(`td`,{children:[o.jsx(`code`,{children:`q`}),` (wajib), `,o.jsx(`code`,{children:`limit`}),` (1-50), `,o.jsx(`code`,{children:`page`})]})]}),o.jsxs(`tr`,{children:[o.jsxs(`td`,{children:[o.jsx(`code`,{children:`/api/v1/health`}),o.jsx(`br`,{}),o.jsx(`span`,{className:`search-method-badge`,children:`GET`})]}),o.jsx(`td`,{children:o.jsx(`span`,{className:`auth-badge-free`,children:`Bebas (Tanpa Key)`})}),o.jsx(`td`,{children:`Cek status operasional node pencari, antrean crawler, metrik indeks, dan QoS Governor.`}),o.jsx(`td`,{children:o.jsx(`em`,{children:`Tidak memerlukan parameter`})})]}),o.jsxs(`tr`,{children:[o.jsxs(`td`,{children:[o.jsx(`code`,{children:`/api/v1/suggest`}),o.jsx(`br`,{}),o.jsx(`span`,{className:`search-method-badge`,children:`GET`})]}),o.jsx(`td`,{children:o.jsx(`span`,{className:`auth-badge-free`,children:`Bebas (Tanpa Key)`})}),o.jsx(`td`,{children:`Autocomplete & saran pelengkap frasa kueri pencarian sub-10ms.`}),o.jsxs(`td`,{children:[o.jsx(`code`,{children:`q`}),` (kata kunci pencarian)`]})]}),o.jsxs(`tr`,{children:[o.jsxs(`td`,{children:[o.jsx(`code`,{children:`/api/v1/search-fast`}),o.jsx(`br`,{}),o.jsx(`span`,{className:`search-method-badge`,children:`GET`})]}),o.jsx(`td`,{children:o.jsx(`span`,{className:`auth-badge-free`,children:`Bebas (Tanpa Key)`})}),o.jsx(`td`,{children:`Pencarian instan sub-10ms indeks lokal SQLite database.`}),o.jsxs(`td`,{children:[o.jsx(`code`,{children:`q`}),` (kata kunci), `,o.jsx(`code`,{children:`limit`}),` (1-50)`]})]})]})]})}),o.jsx(`h4`,{style:{marginTop:`24px`},children:`Contoh Implementasi Kode:`}),o.jsxs(`div`,{className:`lang-selector-row`,children:[o.jsx(`button`,{className:`lang-btn ${M===`javascript`?`active`:``}`,onClick:()=>N(`javascript`),children:`🌐 JavaScript (Browser Fetch)`}),o.jsx(`button`,{className:`lang-btn ${M===`react`?`active`:``}`,onClick:()=>N(`react`),children:`⚛️ React / Next.js`}),o.jsx(`button`,{className:`lang-btn ${M===`html`?`active`:``}`,onClick:()=>N(`html`),children:`📄 HTML Standalone Widget`}),o.jsx(`button`,{className:`lang-btn ${M===`python`?`active`:``}`,onClick:()=>N(`python`),children:`🐍 Python (Requests & RAG)`}),o.jsx(`button`,{className:`lang-btn ${M===`curl`?`active`:``}`,onClick:()=>N(`curl`),children:`💻 cURL (Terminal)`})]}),o.jsxs(`div`,{className:`code-display-box`,children:[M===`javascript`&&(P===`no-key`?o.jsx(`pre`,{children:o.jsx(`code`,{children:`// 🌐 Pencarian Web Bebas Tanpa API Key (100% Dukungan CORS dari Browser)
async function searchWeb(query) {
  const url = "${X}/api/v1/search?q=" + encodeURIComponent(query) + "&limit=5";

  // Panggil langsung dari peramban web (React, Vue, Vanilla JS) tanpa perlu backend proxy
  const response = await fetch(url);
  const data = await response.json();

  console.log("⚡ Status:", data.status, "| Latensi:", data.duration_ms + "ms");
  console.log("Total Hasil:", data.total_results);

  (data.results || []).forEach((res, i) => {
    console.log(\`[\${i + 1}] \${res.title} (\${res.url})\`);
    console.log(\`    \${res.snippet}\\n\`);
  });

  return data;
}

// Uji coba pencarian langsung:
searchWeb("indonesia");`})}):o.jsx(`pre`,{children:o.jsx(`code`,{children:`// 🔑 Pencarian Web dengan API Key (Prioritas QoS Governor)
async function searchWeb(query) {
  const url = "${X}/api/v1/search?q=" + encodeURIComponent(query) + "&limit=5";

  const response = await fetch(url, {
    headers: {
      "Authorization": "Bearer YOUR_DEEPERNOVA_API_KEY",
      "X-API-Key": "YOUR_DEEPERNOVA_API_KEY" // atau gunakan demo key: dn_live_free_public_demo
    }
  });

  const data = await response.json();
  console.log("⚡ Selesai dalam", data.duration_ms, "ms (Total:", data.total_results, "hasil)");
  return data.results;
}

searchWeb("indonesia");`})})),M===`react`&&(P===`no-key`?o.jsx(`pre`,{children:o.jsx(`code`,{children:`// ⚛️ React / Next.js Component: Client-Side Web Search (Bebas Tanpa API Key)
import React, { useState } from 'react';

const SEARCH_ENDPOINT = "${X}/api/v1/search";

export default function DeeperNovaSearchWidget() {
  const [query, setQuery] = useState('teknologi ai');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [latency, setLatency] = useState(null);

  const handleSearch = async (e) => {
    if (e) e.preventDefault();
    if (!query.trim()) return;

    setLoading(true);
    try {
      // Direct browser fetch tanpa API Key & bebas CORS!
      const res = await fetch(\`\${SEARCH_ENDPOINT}?q=\${encodeURIComponent(query)}&limit=5\`);
      const data = await res.json();
      setResults(data.results || []);
      setLatency(data.duration_ms);
    } catch (err) {
      console.error("Search error:", err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ maxWidth: 640, margin: '20px auto', fontFamily: 'sans-serif' }}>
      <form onSubmit={handleSearch} style={{ display: 'flex', gap: 8 }}>
        <input 
          value={query} 
          onChange={e => setQuery(e.target.value)}
          placeholder="Cari web..."
          style={{ flex: 1, padding: 10, borderRadius: 8, border: '1px solid #cbd5e1' }}
        />
        <button type="submit" disabled={loading} style={{ padding: '10px 18px', background: '#059669', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700 }}>
          {loading ? 'Mencari...' : 'Cari'}
        </button>
      </form>

      {latency != null && <p style={{ fontSize: 13, color: '#64748b', marginTop: 8 }}>⚡ Latensi: <strong>{latency} ms</strong></p>}

      <div style={{ marginTop: 16 }}>
        {results.map((r, i) => (
          <div key={i} style={{ padding: 12, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 12, color: '#059669', fontWeight: 700 }}>{r.domain}</span>
            <h4 style={{ margin: '4px 0' }}><a href={r.url} target="_blank" rel="noreferrer" style={{ color: '#0f172a' }}>{r.title}</a></h4>
            <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>{r.snippet}</p>
          </div>
        ))}
      </div>
    </div>
  );
}`})}):o.jsx(`pre`,{children:o.jsx(`code`,{children:`// ⚛️ React / Next.js Component: Client-Side Web Search (Dengan API Key)
import React, { useState } from 'react';

const SEARCH_ENDPOINT = "${X}/api/v1/search";
const API_KEY = "YOUR_DEEPERNOVA_API_KEY"; // atau gunakan "dn_live_free_public_demo"

export default function DeeperNovaSearchWidget() {
  const [query, setQuery] = useState('teknologi ai');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);

  const handleSearch = async (e) => {
    if (e) e.preventDefault();
    if (!query.trim()) return;

    setLoading(true);
    try {
      const res = await fetch(\`\${SEARCH_ENDPOINT}?q=\${encodeURIComponent(query)}&limit=5\`, {
        headers: { "Authorization": \`Bearer \${API_KEY}\` }
      });
      const data = await res.json();
      setResults(data.results || []);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ maxWidth: 640, margin: '20px auto' }}>
      <form onSubmit={handleSearch} style={{ display: 'flex', gap: 8 }}>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari..." style={{ flex: 1, padding: 10, borderRadius: 8 }} />
        <button type="submit" disabled={loading} style={{ background: '#059669', color: '#fff', padding: '10px 18px', border: 'none', borderRadius: 8 }}>Cari</button>
      </form>
    </div>
  );
}`})})),M===`html`&&o.jsx(`pre`,{children:o.jsx(`code`,{children:`<!-- 📄 Simpan sebagai 'search.html' dan buka langsung di Browser (Chrome / Edge / Firefox) -->
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DeeperNova Live Search Widget</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 680px; margin: 2.5rem auto; padding: 0 1rem; color: #0f172a; }
    .box { display: flex; gap: 8px; margin-bottom: 12px; }
    input { flex: 1; padding: 12px 16px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 16px; outline: none; }
    button { background: #059669; color: white; border: none; padding: 12px 20px; border-radius: 8px; cursor: pointer; font-weight: bold; }
    .stat { font-size: 13px; color: #64748b; margin-bottom: 16px; }
    .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; margin-bottom: 10px; }
    .card a { color: #059669; text-decoration: none; font-size: 17px; font-weight: bold; }
  </style>
</head>
<body>
  <h2>DeeperNova Search (Frontend Standalone Demo)</h2>
  <div class="box">
    <input type="text" id="qInput" value="indonesia" placeholder="Ketik kata kunci..." />
    <button onclick="cari()">Cari Web</button>
  </div>
  <div id="stat" class="stat">Siap melakukan pencarian...</div>
  <div id="results"></div>

  <script>
    async function cari() {
      const q = document.getElementById('qInput').value;
      const stat = document.getElementById('stat');
      const list = document.getElementById('results');
      stat.innerText = '⚡ Mengambil hasil pencarian...';
      list.innerHTML = '';

      try {
        // Panggilan langsung tanpa API Key & 100% bebas CORS:
        const response = await fetch(\`${X}/api/v1/search?q=\${encodeURIComponent(q)}&limit=5\`${P===`with-key`?`, { headers: { 'Authorization': 'Bearer YOUR_DEEPERNOVA_API_KEY' } }`:``});
        const data = await response.json();
        stat.innerHTML = \`⚡ Selesai dalam <strong>\${data.duration_ms}ms</strong> (Total: \${data.total_results} hasil)\`;

        (data.results || []).forEach(r => {
          const div = document.createElement('div');
          div.className = 'card';
          div.innerHTML = \`
            <small style="color:#059669; font-weight:bold;">\${r.domain}</small>
            <div><a href="\${r.url}" target="_blank">\${r.title}</a></div>
            <p style="margin:4px 0 0; color:#475569; font-size:14px;">\${r.snippet}</p>
          \`;
          list.appendChild(div);
        });
      } catch (err) {
        stat.innerText = 'Error: ' + err.message;
      }
    }
    cari();
  <\/script>
</body>
</html>`})}),M===`python`&&(P===`no-key`?o.jsx(`pre`,{children:o.jsx(`code`,{children:`import requests

# 🐍 Panggilan Search Engine DeeperNova Bebas Tanpa API Key
url = "${X}/api/v1/search"
params = {
    "q": "perkembangan ai indonesia",
    "limit": 5
}

response = requests.get(url, params=params)
data = response.json()

print(f"⚡ Status: {data.get('status')} | Latensi: {data.get('duration_ms')}ms")
print(f"Total Ditemukan: {data.get('total_results')} hasil\\n")

for idx, item in enumerate(data.get("results", []), 1):
    print(f"[{idx}] {item.get('title')}")
    print(f"    URL: {item.get('url')}")
    print(f"    Snippet: {item.get('snippet')[:120]}...\\n")

# ai_context siap langsung dimasukkan ke prompt LLM / sistem RAG:
if "ai_context" in data:
    print("--- CONTEXT RAG SIAP PAKAI ---")
    print(data["ai_context"])`})}):o.jsx(`pre`,{children:o.jsx(`code`,{children:`import requests

# 🔑 Panggilan Search Engine DeeperNova dengan API Key
API_KEY = "YOUR_DEEPERNOVA_API_KEY"
url = "${X}/api/v1/search"
headers = {
    "Authorization": f"Bearer {API_KEY}",
    "X-API-Key": API_KEY # atau gunakan "dn_live_free_public_demo"
}
params = {
    "q": "perkembangan ai indonesia",
    "limit": 5
}

response = requests.get(url, headers=headers, params=params)
data = response.json()

print(f"⚡ Status: {data.get('status')} | Latensi: {data.get('duration_ms')}ms")
for item in data.get("results", []):
    print(f"• {item.get('title')} -> {item.get('url')}")`})})),M===`curl`&&(P===`no-key`?o.jsx(`pre`,{children:o.jsx(`code`,{children:`# 1. Web Search Organik (Tanpa API Key - Anonymous Free Access)
curl -X GET "${X}/api/v1/search?q=indonesia&limit=5"

# 2. Berita Nasional Terkini (Tanpa API Key)
curl -X GET "${X}/api/v1/news?q=teknologi+ai&limit=5"

# 3. Pencarian Gambar & Visual Media (Tanpa API Key)
curl -X GET "${X}/api/v1/images?q=ai+indonesia&limit=8"

# 4. Cek Status Kesehatan Mesin & QoS Governor
curl -X GET "${X}/api/v1/health"

# 5. POST Request Body (Tanpa API Key)
curl -X POST "${X}/api/v1/search" \\
  -H "Content-Type: application/json" \\
  -d '{"query": "mobil listrik indonesia", "limit": 5}'`})}):o.jsx(`pre`,{children:o.jsx(`code`,{children:`# 1. Web Search dengan Dedicated API Key (Prioritas QoS Governor)
curl -X GET "${X}/api/v1/search?q=indonesia&limit=5" \\
  -H "Authorization: Bearer YOUR_DEEPERNOVA_API_KEY"

# 2. Atau menggunakan Demo Key Bawaan:
curl -X GET "${X}/api/v1/search?q=indonesia&limit=5" \\
  -H "X-API-Key: dn_live_free_public_demo"

# 3. Pencarian Berita Nasional Terkini
curl -X GET "${X}/api/v1/news?q=teknologi+ai&limit=5" \\
  -H "Authorization: Bearer YOUR_DEEPERNOVA_API_KEY"

# 4. Pencarian Gambar
curl -X GET "${X}/api/v1/images?q=ai+indonesia&limit=8" \\
  -H "Authorization: Bearer YOUR_DEEPERNOVA_API_KEY"`})}))]}),o.jsx(`h4`,{children:`Contoh Format Respons JSON Realistis (/api/v1/search):`}),o.jsx(`pre`,{children:o.jsx(`code`,{children:`{
  "status": "success",
  "query": "indonesia",
  "duration_ms": 14.8,
  "total_results": 142,
  "results": [
    {
      "title": "Portal Informasi Indonesia - Berita & Layanan Publik",
      "url": "https://indonesia.go.id",
      "domain": "indonesia.go.id",
      "snippet": "Portal resmi informasi pemerintah Republik Indonesia. Berita terkini, regulasi, pariwisata, dan layanan digital nasional.",
      "score": 98.4,
      "crawled_at": "2026-10-11T12:00:00Z"
    },
    {
      "title": "Kementerian Komunikasi dan Digital RI",
      "url": "https://komdigi.go.id",
      "domain": "komdigi.go.id",
      "snippet": "Perkembangan ekosistem teknologi informasi, kecerdasan buatan, dan kedaulatan data digital nasional Indonesia.",
      "score": 95.1
    }
  ],
  "ai_context": "Indonesia adalah negara kepulauan yang sedang mengakselerasi transformasi digital dan adopsi kecerdasan buatan nasional...",
  "auth_mode": "${P===`no-key`?`Anonymous Free User (Tanpa API Key)`:`Dedicated Developer Key`}"
}`})})]})})})]}),c===`dashboard`&&o.jsxs(`div`,{className:`dashboard-page`,children:[o.jsxs(`div`,{className:`dashboard-hero`,children:[o.jsxs(`div`,{className:`dashboard-hero-copy`,children:[o.jsx(`h2`,{children:`Dashboard & Live API Management`}),o.jsx(`p`,{children:`Kelola API Key, pantau saldo 1.000.000 token gratis, dan uji coba langsung respons API secara live.`})]}),o.jsxs(`div`,{className:`dashboard-hero-actions`,children:[o.jsx(`button`,{className:`btn-primary`,onClick:()=>g(!0),disabled:f,children:`+ Buat API Key Baru`}),o.jsx(`button`,{className:`btn-secondary`,onClick:Z,disabled:f,children:`🔄 Refresh Saldo`})]})]}),o.jsxs(`div`,{className:`live-tester-card`,children:[o.jsx(`div`,{className:`live-tester-header`,children:o.jsx(`div`,{style:{display:`flex`,alignItems:`center`,gap:`8px`},children:o.jsx(`h3`,{children:`Live Interactive API Hit Tester`})})}),o.jsx(`p`,{className:`live-tester-subtitle`,children:`Uji coba panggilan API secara langsung ke endpoint backend DeeperNova tanpa perlu membuka Postman atau terminal.`}),o.jsxs(`div`,{className:`tester-form-row`,children:[o.jsxs(`div`,{className:`form-group flex-1`,children:[o.jsx(`label`,{htmlFor:`test-key-select`,children:`Mode Akses / Kunci API:`}),o.jsxs(`select`,{id:`test-key-select`,value:W||`__ANON__`,onChange:e=>ut(e.target.value),className:`form-select`,children:[o.jsx(`option`,{value:`__ANON__`,children:`Tanpa API Key — Publik (8 req/mnt · 15K token/hari)`}),u.map(e=>o.jsxs(`option`,{value:e.id,children:[e.name,` (`,e.key,`) — 60 req/mnt · Unlimited`]},e.id))]})]}),o.jsxs(`div`,{className:`form-group flex-1`,children:[o.jsx(`label`,{htmlFor:`test-model-select`,children:`Pilih Model:`}),o.jsx(`select`,{id:`test-model-select`,value:G,onChange:e=>K(e.target.value),className:`form-select`,children:s.map(e=>o.jsxs(`option`,{value:e.id,children:[e.name,` (`,e.id,`) · `,e.context,e.vision?` · Vision`:``]},e.id))})]})]}),o.jsxs(`div`,{className:`form-group`,style:{marginBottom:`16px`},children:[o.jsx(`label`,{htmlFor:`test-prompt-input`,children:`Prompt Uji Coba:`}),o.jsx(`textarea`,{id:`test-prompt-input`,value:dt,onChange:e=>en(e.target.value),rows:2,className:`form-textarea`,placeholder:`Tulis prompt untuk uji coba API...`,spellCheck:`false`})]}),o.jsxs(`div`,{className:`tester-action-row`,children:[o.jsx(`button`,{onClick:or,disabled:tn,className:`btn-hit-test`,children:tn?`Menghubungi /v1/chat/completions...`:`Kirim Request Nyata (/v1/chat/completions)`}),o.jsx(`span`,{className:`tester-note`,children:W&&W!==`__ANON__`?`Mode Akun API Key: Rate limit 60 req/menit & kuota token unlimited.`:`Mode Publik Tanpa API Key: Rate limit 8 req/menit & batas 15.000 token/hari.`})]}),q&&o.jsxs(`div`,{className:`test-result-box ${q.success?`success`:`error`}`,children:[o.jsxs(`div`,{className:`test-result-meta-row`,children:[o.jsxs(`div`,{style:{display:`flex`,alignItems:`center`,gap:`8px`},children:[o.jsxs(`span`,{className:`status-pill ${q.success?`ok`:`err`}`,children:[`HTTP `,q.status]}),o.jsxs(`span`,{children:[`Latensi: `,o.jsxs(`strong`,{children:[q.latencyMs,` ms`]})]}),q.success&&o.jsxs(`span`,{children:[`Model: `,o.jsx(`strong`,{children:q.model})]})]}),q.success&&o.jsxs(`div`,{className:`tokens-consumed-label`,children:[`Terpakai: `,q.tokensConsumed,` Token (`,typeof q.remainingTokens==`number`?`Sisa: ${q.remainingTokens.toLocaleString()}`:`Kuota: ${q.remainingTokens}`,`)`]})]}),q.success?o.jsxs(`div`,{children:[o.jsx(`div`,{className:`result-label`,children:`RESPONS MODEL AI:`}),o.jsx(`div`,{className:`result-content-body`,children:q.reply}),o.jsxs(`div`,{className:`result-tokens-breakdown`,children:[o.jsxs(`span`,{children:[`Input: `,o.jsx(`strong`,{children:q.promptTokens}),` token`]}),o.jsxs(`span`,{children:[`Output: `,o.jsx(`strong`,{children:q.completionTokens}),` token`]}),o.jsxs(`span`,{children:[`Total: `,o.jsx(`strong`,{children:q.tokensConsumed}),` token`]})]})]}):o.jsxs(`div`,{className:`result-error-msg`,children:[o.jsx(`strong`,{children:`Gagal:`}),` `,q.error]})]})]}),o.jsxs(`div`,{className:`keys-section-card`,children:[o.jsxs(`div`,{className:`section-header`,children:[o.jsxs(`div`,{children:[o.jsx(`h3`,{children:`Daftar API Keys Anda`}),o.jsxs(`p`,{className:`section-subtitle`,children:[`Gunakan kunci ini pada header `,o.jsx(`code`,{children:`Authorization: Bearer <KEY>`}),` di aplikasi Anda.`]})]}),o.jsx(`button`,{className:`btn-primary`,onClick:()=>g(!0),disabled:f,children:`+ Buat Kunci Baru`})]}),f?o.jsx(`p`,{children:`Memuat data API Keys...`}):u.length===0?o.jsxs(`div`,{className:`empty-state-card`,children:[o.jsx(`h4`,{children:`Belum ada API Key`}),o.jsx(`p`,{children:`Klik tombol di bawah untuk membuat kunci pertama Anda dan mulai menggunakan API model AI gratis berkecepatan tinggi.`}),o.jsx(`button`,{className:`btn-primary`,onClick:()=>g(!0),children:`Buat Kunci Sekarang`})]}):o.jsx(`div`,{className:`table-responsive`,children:o.jsxs(`table`,{className:`api-keys-table`,children:[o.jsx(`thead`,{children:o.jsxs(`tr`,{children:[o.jsx(`th`,{children:`Nama Kunci`}),o.jsx(`th`,{children:`Secret Key`}),o.jsx(`th`,{children:`Token Terpakai`}),o.jsx(`th`,{children:`Status`}),o.jsx(`th`,{children:`Aksi`})]})}),o.jsx(`tbody`,{children:u.map(e=>o.jsxs(`tr`,{children:[o.jsx(`td`,{children:o.jsx(`strong`,{children:e.name})}),o.jsx(`td`,{children:o.jsx(`code`,{className:`masked-key`,children:e.key})}),o.jsxs(`td`,{children:[(e.tokensUsed||0).toLocaleString(),` token`]}),o.jsx(`td`,{children:o.jsx(`span`,{className:`status-badge ${e.isActive?`active`:`inactive`}`,children:e.isActive?`Aktif`:`Nonaktif`})}),o.jsxs(`td`,{className:`key-actions-cell`,children:[o.jsx(`button`,{className:`btn-action-copy`,onClick:()=>rr(e.id),title:`Salin Secret Key Lengkap`,children:y===`key-${e.id}`?`✓ Tersalin!`:`Copy`}),o.jsx(`button`,{className:`btn-action-view`,onClick:()=>nr(e.id),children:`Lihat`}),o.jsx(`button`,{className:`btn-action-toggle`,onClick:()=>ir(e.id,{isActive:!e.isActive}),children:e.isActive?`Nonaktifkan`:`Aktifkan`}),o.jsx(`button`,{className:`btn-action-delete`,onClick:()=>ar(e.id),children:`Hapus`})]})]},e.id))})]})})]})]})]}),ce&&o.jsx(`div`,{className:`modal-overlay`,onClick:()=>g(!1),children:o.jsxs(`div`,{className:`modal-content`,onClick:e=>e.stopPropagation(),children:[o.jsx(`h3`,{children:`Buat API Key Baru`}),o.jsx(`p`,{className:`modal-sub`,children:`Beri nama label yang mudah diingat untuk proyek atau aplikasi Anda.`}),o.jsxs(`div`,{className:`form-group`,children:[o.jsx(`label`,{htmlFor:`key-name-modal`,children:`Nama Kunci (Label)`}),o.jsx(`input`,{id:`key-name-modal`,type:`text`,value:R,onChange:e=>z(e.target.value),placeholder:`Contoh: Aplikasi Mobile`,className:`form-input`,autoComplete:`off`,spellCheck:`false`,autoFocus:!0})]}),H&&o.jsxs(`div`,{className:`error-message`,children:[`⚠️ `,H]}),o.jsxs(`div`,{className:`modal-actions`,children:[o.jsx(`button`,{className:`btn-secondary`,onClick:()=>{g(!1),z(``),U(``)},children:`Batal`}),o.jsx(`button`,{className:`btn-primary`,onClick:tr,disabled:f||!R.trim(),children:f?`Membuat...`:`Buat API Key`})]})]})}),m&&r&&o.jsx(`div`,{className:`modal-overlay`,onClick:()=>i(!1),children:o.jsxs(`div`,{className:`modal-content`,onClick:e=>e.stopPropagation(),children:[o.jsx(`h3`,{children:`🎉 API Key Berhasil Dibuat!`}),o.jsx(`p`,{className:`modal-sub`,children:`Simpan kunci ini di tempat yang aman. Kunci ini terhubung dengan kuota 1.000.000 Token gratis Anda.`}),o.jsxs(`div`,{className:`modal-key-display`,children:[o.jsx(`code`,{children:r.key}),o.jsx(`button`,{onClick:()=>Q(r.key,`modal-key`),children:y===`modal-key`?`✓ Tersalin`:`Copy`})]}),o.jsx(`button`,{className:`btn-primary modal-btn`,onClick:()=>{i(!1),st(null),l(`dashboard`)},children:`Buka Dashboard`})]})}),_&&B&&o.jsx(`div`,{className:`modal-overlay`,onClick:()=>v(!1),children:o.jsxs(`div`,{className:`modal-content`,onClick:e=>e.stopPropagation(),children:[o.jsx(`h3`,{children:`Secret API Key Lengkap`}),o.jsxs(`div`,{className:`modal-key-display`,children:[o.jsx(`code`,{children:B}),o.jsx(`button`,{onClick:()=>Q(B,`full-key`),children:y===`full-key`?`✓ Tersalin`:`Copy`})]}),o.jsx(`p`,{style:{fontSize:`12px`,color:`#ef4444`,marginTop:`10px`},children:`⚠️ Jangan bagikan kunci rahasia ini ke publik atau simpan di repository terbuka.`}),o.jsx(`button`,{className:`btn-primary modal-btn`,onClick:()=>v(!1),children:`Tutup`})]})})]})};export{ee as default};