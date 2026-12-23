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

function flyIn(bubble, from) {
  const first = bubble.getBoundingClientRect();
  if (!first.width) return;
  const radius = parseFloat(getComputedStyle(bubble).borderTopLeftRadius) || 22;
  const make = (cls) => {
    const el = document.createElement('div');
    el.className = cls;
    document.body.appendChild(el);
    return el;
  };
  const drops = [make('dpn-liquid-drop'), make('dpn-liquid-drop')];
  const blob = make('dpn-liquid-blob');
  const text = document.createElement('div');
  text.className = 'message user dpn-liquid-text';
  text.appendChild(bubble.cloneNode(true));
  text.style.width = `${first.width}px`;
  blob.appendChild(text);
  bubble.style.visibility = 'hidden';

  // Pegas: melewati sedikit lalu kembali, seperti cairan
  const spring = (t, damp, freq) => (t >= 1 ? 1 : 1 - Math.exp(-damp * t) * Math.cos(freq * t));
  const mix = (a, b, k) => a + (b - a) * k;
  const start = performance.now();
  const sx = from.left + from.width / 2;
  const sy = from.top + from.height / 2;
  const sw = Math.min(from.width * 0.8, Math.max(first.width * 1.3, 180));
  const sh = Math.min(from.height, 64);

  const at = (t) => {
    const to = bubble.getBoundingClientRect(); // ikuti posisi walau chat sedang scroll
    return {
      to,
      x: mix(sx, to.left + to.width / 2, spring(t, 6, 6.5)),
      y: mix(sy, to.top + to.height / 2, spring(t, 6.5, 7.5))
    };
  };

  const step = (now) => {
    const t = Math.min((now - start) / 900, 1);
    const { to, x, y } = at(t);
    const wobble = Math.sin(t * Math.PI * 3) * (1 - t) * 0.16;
    const w = mix(sw, to.width, spring(t, 7, 9)) * (1 - wobble);
    const h = mix(sh, to.height, spring(t, 6, 11)) * (1 + wobble * 1.6);
    const r = mix(32, radius, t);
    Object.assign(blob.style, {
      width: `${w}px`,
      height: `${h}px`,
      transform: `translate(${x - w / 2}px, ${y - h / 2}px)`,
      borderRadius: `${r + wobble * 60}px ${r - wobble * 40}px ${r + wobble * 30}px ${r - wobble * 50}px`
    });
    text.style.opacity = `${Math.min(1, Math.max(0, (t - 0.12) * 2.4))}`;
    drops.forEach((drop, i) => {
      const lag = at(Math.max(0, t - 0.09 * (i + 1)));
      const size = (i ? 14 : 24) * Math.sin(Math.PI * Math.min(1, t * 1.5));
      Object.assign(drop.style, {
        width: `${Math.max(0, size)}px`,
        height: `${Math.max(0, size)}px`,
        transform: `translate(${lag.x - size / 2}px, ${lag.y - size / 2}px)`
      });
    });
    if (t < 1 && bubble.isConnected) return requestAnimationFrame(step);
    blob.remove();
    drops.forEach((d) => d.remove());
    bubble.style.visibility = '';
    bubble.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.05, .93)' },
        { transform: 'scale(.975, 1.035)' },
        { transform: 'scale(1.01, .99)' },
        { transform: 'scale(1)' }
      ],
      { duration: 520, easing: 'ease-out' }
    );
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
