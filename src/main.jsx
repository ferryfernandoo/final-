import './services/securityShield.js'
import './services/clientSearchService.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import DownloadToastContainer from './components/DownloadToastContainer.jsx'

// Auto-recover from stale Vite chunk/preload errors after a new deployment (prevents blank white screen)
const recoverFromStaleChunk = () => {
  try {
    const key = 'dpn_chunk_reload_at';
    const last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last < 15000) return;
    sessionStorage.setItem(key, String(Date.now()));
    if ('caches' in window) {
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).finally(() => {
        window.location.reload();
      });
      return;
    }
    window.location.reload();
  } catch {
    window.location.reload();
  }
};

window.addEventListener('vite:preloadError', (event) => {
  event?.preventDefault?.();
  recoverFromStaleChunk();
});

window.addEventListener('unhandledrejection', (event) => {
  const msg = String(event?.reason?.message || event?.reason || '');
  if (/Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk .* failed|ChunkLoadError/i.test(msg)) {
    event?.preventDefault?.();
    recoverFromStaleChunk();
  }
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <DownloadToastContainer />
  </StrictMode>,
)

// Animasi Natal: serpihan saat mengetik, dan bubble "terbang" dari kolom ketik ke tempatnya.
// Hanya efek visual di atas halaman; tidak mengubah struktur komponen.
const ICONS = ['❄', '✦', '❅', '★', '🎄', '🎁'];
const COLORS = ['#ef4444', '#16a34a', '#eab308', '#38bdf8'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

function spark(x, y, spread = 30, size = 12) {
  const el = document.createElement('span');
  el.className = 'dpn-fx';
  el.textContent = pick(ICONS);
  Object.assign(el.style, { left: `${x}px`, top: `${y}px`, color: pick(COLORS), fontSize: `${size}px` });
  document.body.appendChild(el);
  const dx = (Math.random() - 0.5) * spread * 2;
  el.animate(
    [
      { transform: 'translate(0,0) scale(.4) rotate(0deg)', opacity: 1 },
      { transform: `translate(${dx}px,${-spread}px) scale(1.2) rotate(${dx * 4}deg)`, opacity: 0 },
    ],
    { duration: 700, easing: 'cubic-bezier(.2,.8,.3,1)' }
  ).onfinish = () => el.remove();
}

// Tetesan air melesat ke atas -> meledak melebar -> pesan muncul seirama ledakan
// Bubble dilempar dari kiri kotak ketik ke kanan atas
function flyIn(bubble, from) {
  const first = bubble.getBoundingClientRect();
  if (!first.width) return;
  const wrap = document.createElement('div');
  wrap.className = 'message user dpn-fx-ghost';
  wrap.style.width = `${first.width}px`;
  wrap.appendChild(bubble.cloneNode(true));
  document.body.appendChild(wrap);
  // Matikan animasi CSS bawaan supaya tidak goyang dobel saat mendarat
  const message = bubble.closest('.message');
  if (message) message.style.animation = 'none';
  bubble.style.visibility = 'hidden';

  const start = performance.now();
  const sx = from.left + 16;
  const sy = from.top + 8;
  const step = (now) => {
    const t = Math.min((now - start) / 950, 1);
    const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; // pelan di awal dan akhir
    const to = bubble.getBoundingClientRect(); // ikuti posisi walau chat sedang scroll
    const x = sx + (to.left - sx) * e;
    const y = sy + (to.top - sy) * e - Math.sin(Math.PI * t) * 14;
    wrap.style.opacity = `${Math.min(1, 0.35 + t * 2)}`;
    wrap.style.transform = `translate(${x}px,${y}px) scale(${0.82 + 0.18 * e})`;
    if (Math.random() < 0.12) spark(x + Math.random() * to.width, y + to.height / 2, 24);
    if (t < 1 && bubble.isConnected) return requestAnimationFrame(step);
    wrap.remove();
    bubble.style.visibility = '';
    for (let i = 0; i < 5; i++) spark(to.left + Math.random() * to.width, to.top + Math.random() * to.height, 28, 12);
    bubble.animate(
      [{ transform: 'scale(1.015)' }, { transform: 'none' }],
      { duration: 420, easing: 'ease-out' }
    );
  };
  requestAnimationFrame(step);
}

function startWinterEffects() {
  if (typeof window === 'undefined' || window.__dpnWinterFx) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  window.__dpnWinterFx = true;

  let sentAt = 0;
  let from = null;
  let lastSpark = 0;
  const composerOf = (el) => el?.closest?.('.input-container.claude-style');
  const markSend = (box) => {
    if (!box) return;
    from = box.getBoundingClientRect();
    sentAt = performance.now();
  };

  document.addEventListener('input', (ev) => {
    const box = composerOf(ev.target);
    const now = performance.now();
    if (!box || now - lastSpark < 70) return;
    lastSpark = now;
    const r = box.getBoundingClientRect();
    const typed = (ev.target.value || '').split('\n').pop().length;
    const x = r.left + 20 + ((typed * 8) % Math.max(r.width - 80, 40));
    spark(x, r.top + 10);
  }, true);

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) markSend(composerOf(ev.target));
  }, true);
  document.addEventListener('click', (ev) => {
    if (ev.target.closest?.('.claude-action-btn.send-mode')) markSend(composerOf(ev.target));
  }, true);

  new MutationObserver((list) => {
    if (!from || performance.now() - sentAt > 2000) return;
    for (const m of list) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1 || node.classList.contains('dpn-fx-ghost')) continue;
        const msg = node.matches('.message.user') ? node : node.querySelector('.message.user');
        if (!msg) continue;
        const all = node.matches('.message.user') ? [node] : [...node.querySelectorAll('.message.user')];
        const bubble = all[all.length - 1].querySelector('.message-content');
        if (!bubble) continue;
        const origin = from;
        from = null;
        flyIn(bubble, origin);
        return;
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}

startWinterEffects()
