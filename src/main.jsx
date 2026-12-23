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
function flyIn(bubble, from) {
  if (!bubble.getBoundingClientRect().width) return;
  // Matikan animasi CSS bawaan supaya posisi tujuan diam (penyebab goyangan yang dobel)
  const message = bubble.closest('.message');
  if (message) message.style.animation = 'none';
  bubble.style.visibility = 'hidden';

  const make = (cls) => {
    const el = document.createElement('div');
    el.className = cls;
    document.body.appendChild(el);
    return el;
  };
  const place = (el, x, y, w, h, extra = '') => Object.assign(el.style, {
    width: `${w}px`,
    height: `${h}px`,
    transform: `translate(${x - w / 2}px, ${y - h / 2}px) ${extra}`
  });

  const size = 30;
  const drop = make('dpn-liquid-drop');
  const tails = [make('dpn-liquid-drop'), make('dpn-liquid-drop')];
  const start = performance.now();
  const sx = from.right - 34;
  const sy = from.top + from.height / 2;
  const ease = (t) => t * t * (3 - 2 * t);

  const burst = () => {
    drop.remove();
    tails.forEach((el) => el.remove());
    if (!bubble.isConnected) return;
    const r = bubble.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const timing = { duration: 560, easing: 'linear' };
    const round = getComputedStyle(bubble).borderRadius;

    // Bubble asli yang mengembang dari ukuran tetesan, jadi tidak ada lompatan posisi
    bubble.style.visibility = '';
    bubble.animate(
      [
        { transform: `scale(${size / r.width}, ${size / r.height})`, borderRadius: '50%', offset: 0 },
        { transform: 'scale(1.14, 1.1)', borderRadius: round, offset: 0.34 },
        { transform: 'scale(.95, .96)', offset: 0.56 },
        { transform: 'scale(1.03, 1.025)', offset: 0.76 },
        { transform: 'scale(1)', borderRadius: round, offset: 1 }
      ],
      timing
    );
    [...bubble.children].forEach((child) => child.animate(
      [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 1, offset: 0.4 }, { opacity: 1, offset: 1 }],
      timing
    ));

    // Gelombang kejut
    const ring = make('dpn-liquid-ring');
    Object.assign(ring.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: round });
    ring.animate(
      [{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.35, 1.7)', opacity: 0 }],
      { duration: 480, easing: 'cubic-bezier(.15,.8,.3,1)', fill: 'forwards' }
    ).onfinish = () => ring.remove();

    // Cipratan
    for (let i = 0; i < 12; i++) {
      const dot = make('dpn-liquid-drop');
      const angle = (Math.PI * 2 * i) / 12 + Math.random() * 0.4;
      const d = 5 + Math.random() * 9;
      const dx = Math.cos(angle) * (r.width / 2 + 18 + Math.random() * 26);
      const dy = Math.sin(angle) * (r.height / 2 + 18 + Math.random() * 26);
      Object.assign(dot.style, { width: `${d}px`, height: `${d}px` });
      dot.animate(
        [
          { transform: `translate(${cx - d / 2}px, ${cy - d / 2}px) scale(1.3)`, opacity: 1 },
          { transform: `translate(${cx + dx - d / 2}px, ${cy + dy - d / 2}px) scale(.2)`, opacity: 0 }
        ],
        { duration: 380 + Math.random() * 180, easing: 'cubic-bezier(.1,.75,.3,1)', fill: 'forwards' }
      ).onfinish = () => dot.remove();
    }
  };

  const step = (now) => {
    const t = Math.min((now - start) / 330, 1);
    if (!bubble.isConnected) return burst();
    const to = bubble.getBoundingClientRect(); // ikuti posisi walau chat sedang scroll
    const tx = to.left + to.width / 2;
    const ty = to.top + to.height / 2;
    const point = (k) => ({ x: sx + (tx - sx) * ease(k), y: sy + (ty - sy) * ease(k) });
    const p = point(t);
    const before = point(Math.max(0, t - 0.05));
    // Makin cepat, makin lonjong searah gerak
    const stretch = 1 + Math.min(1.1, Math.hypot(p.x - before.x, p.y - before.y) / 26);
    const angle = Math.atan2(p.y - before.y, p.x - before.x) * (180 / Math.PI) + 90;
    place(drop, p.x, p.y, size, size, `rotate(${angle || 0}deg) scale(${1 / Math.sqrt(stretch)}, ${stretch})`);
    tails.forEach((el, i) => {
      const lag = point(Math.max(0, t - 0.12 * (i + 1)));
      const d = (i ? 9 : 16) * Math.sin(Math.PI * t);
      place(el, lag.x, lag.y, d, d);
    });
    if (t < 1) return requestAnimationFrame(step);
    burst();
  };
  step(start);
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
