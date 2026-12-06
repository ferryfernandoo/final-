import React, { useId, useState, useEffect, useRef } from 'react';

export const MASCOT_STYLES = [
  { id: 'chief', label: 'Mochi Chief' },
  { id: 'artist', label: 'Beret Mochi' },
  { id: 'ops', label: 'Sprout Ops' },
  { id: 'catbot', label: 'Neko Mochi' },
  { id: 'panda', label: 'Panda Mochi' },
  { id: 'astro', label: 'Star Mochi' }
];

const PALETTES = {
  chief:  { top: '#f0f9ff', mid: '#cfe9ff', bot: '#93c5fd', stroke: '#60a5fa', blush: '#fb7185' },
  artist: { top: '#fff1f5', mid: '#ffd6e7', bot: '#f9a8d4', stroke: '#f472b6', blush: '#f43f5e' },
  ops:    { top: '#fff7ed', mid: '#ffdfba', bot: '#fdba74', stroke: '#fb923c', blush: '#fb7185' },
  catbot: { top: '#f5f3ff', mid: '#e2d9ff', bot: '#c4b5fd', stroke: '#a78bfa', blush: '#f472b6' },
  panda:  { top: '#ffffff', mid: '#f8fafc', bot: '#e2e8f0', stroke: '#cbd5e1', blush: '#fda4af' },
  astro:  { top: '#ecfeff', mid: '#cffafe', bot: '#67e8f9', stroke: '#22d3ee', blush: '#fb7185' }
};

const POKE_REACTIONS = [
  { mood: 'happy',     say: 'Hehe! Siap bantu! ✨',   burst: '✨' },
  { mood: 'wink',      say: 'Jangan dicolek terus~ 😆', burst: '♡' },
  { mood: 'love',      say: 'Semangat 100%! 💛',      burst: '♥' },
  { mood: 'surprised', say: 'Eh?! Langsung gas! 🚀',  burst: '✦' }
];

export function resolveMascotKind(botOrAvatar) {
  if (!botOrAvatar) return 'chief';
  const raw = typeof botOrAvatar === 'string'
    ? botOrAvatar.toLowerCase()
    : `${botOrAvatar.avatar || ''} ${botOrAvatar.name || ''}`.toLowerCase();

  if (raw.includes('catbot') || raw.includes('neko')) return 'catbot';
  if (raw.includes('panda')) return 'panda';
  if (raw.includes('astro')) return 'astro';
  if (raw.includes('artist') || raw.includes('palette') || raw.includes('canva') || raw.includes('design')) return 'artist';
  if (raw.includes('ops') || raw.includes('megaphone') || raw.includes('social') || raw.includes('instagram')) return 'ops';
  if (raw.includes('chief') || raw.includes('crown')) return 'chief';
  return 'chief';
}

/**
 * Ultra-simple, super cute interactive Mochi Mascot:
 * - Clean soft pastel mochi silhouette (no bulky robot helmet/visor!)
 * - Live mouse-following glossy eyes on hero/large sizes
 * - Squishy jelly bounce, happy/wink/love/surprised expressions, floating sparkles & playful bubble on click/poke!
 */
export default function OfficeMascot({
  kind = 'chief',
  color = '#0890ff',
  size = 36,
  working = false,
  isPrimary = false,
  float = false
}) {
  const uid = useId().replace(/:/g, '');
  const resolved = resolveMascotKind(kind);
  const pal = PALETTES[resolved] || PALETTES.chief;
  const isHero = size >= 56;

  const wrapRef = useRef(null);
  const timerRef = useRef(null);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [mood, setMood] = useState('idle'); // idle | hover | happy | wink | love | surprised
  const [squishKey, setSquishKey] = useState(0);
  const [pokeIdx, setPokeIdx] = useState(0);
  const [bubbleText, setBubbleText] = useState('');
  const [burstIcon, setBurstIcon] = useState('');

  // Smooth live cursor eye-tracking for hero/larger mascots
  useEffect(() => {
    if (!isHero) return;
    const onMove = (e) => {
      const el = wrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const maxOffset = 2.4;
      const scale = Math.min(1, dist / 240);
      setGaze({
        x: (dx / dist) * maxOffset * scale,
        y: (dy / dist) * (maxOffset * 0.78) * scale
      });
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [isHero]);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const handlePoke = (e) => {
    if (!isHero) return; // Keep small sidebar/chat avatars clean without blocking parent button clicks
    e.stopPropagation();
    const rx = POKE_REACTIONS[pokeIdx % POKE_REACTIONS.length];
    setPokeIdx((n) => n + 1);
    setMood(rx.mood);
    setSquishKey((k) => k + 1);
    setBubbleText(rx.say);
    setBurstIcon(rx.burst);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setMood('idle');
      setBubbleText('');
      setBurstIcon('');
    }, 2300);
  };

  const bodyGradId = `mochi_b_${uid}`;
  const activeMood = working ? 'working' : mood;
  const eyeTx = working ? 0 : gaze.x;
  const eyeTy = working ? -1.4 : gaze.y;

  return (
    <span
      ref={wrapRef}
      className={[
        'gb-mascot-wrap',
        isHero ? 'is-interactive-hero' : '',
        working ? 'is-working' : '',
        float ? 'is-floating' : '',
        squishKey > 0 ? 'is-squishing' : ''
      ].filter(Boolean).join(' ')}
      style={{ width: size, height: size, '--bot-accent': color || pal.stroke }}
      onClick={handlePoke}
      onMouseEnter={() => { if (isHero && mood === 'idle') setMood('hover'); }}
      onMouseLeave={() => { if (isHero && mood === 'hover') setMood('idle'); }}
      title={isHero ? 'Klik aku! ✨' : undefined}
      role={isHero ? 'button' : undefined}
      tabIndex={isHero ? 0 : undefined}
      onKeyDown={(e) => { if (isHero && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); handlePoke(e); } }}
    >
      {/* Cute floating speech bubble when poked (hero only) */}
      {isHero && bubbleText && (
        <span key={`b_${squishKey}`} className="gb-mascot-bubble">
          {bubbleText}
        </span>
      )}

      {/* Floating kawaii sparkle/heart burst particles */}
      {isHero && burstIcon && (
        <span key={`p_${squishKey}`} className="gb-mascot-burst" aria-hidden="true">
          <span className="p1">{burstIcon}</span>
          <span className="p2">✦</span>
          <span className="p3">{burstIcon}</span>
        </span>
      )}

      <svg key={`s_${squishKey}`} className={squishKey > 0 ? 'gb-mochi-squish-anim' : ''} viewBox="0 0 80 80" width={size} height={size} fill="none">
        <defs>
          <radialGradient id={bodyGradId} cx="36%" cy="26%" r="72%">
            <stop offset="0%" stopColor={pal.top} />
            <stop offset="58%" stopColor={pal.mid} />
            <stop offset="100%" stopColor={pal.bot} />
          </radialGradient>
        </defs>

        {/* Soft airy shadow */}
        <ellipse cx="40" cy="72.5" rx="20" ry="3.8" fill="#0f172a" fillOpacity="0.11" />

        {/* === MINIMALIST CUTE EARS / TOP ACCENTS === */}
        {resolved === 'catbot' && (
          <g>
            <path d="M19 31 C16 17, 23 13, 32 22 Z" fill={pal.mid} stroke={pal.stroke} strokeWidth="2" strokeLinejoin="round" />
            <path d="M61 31 C64 17, 57 13, 48 22 Z" fill={pal.mid} stroke={pal.stroke} strokeWidth="2" strokeLinejoin="round" />
            <path d="M21.5 27 C20 20, 24 18, 29 23 Z" fill="#fbcfe8" />
            <path d="M58.5 27 C60 20, 56 18, 51 23 Z" fill="#fbcfe8" />
          </g>
        )}

        {resolved === 'panda' && (
          <g>
            <circle cx="22" cy="23" r="8.5" fill="#1e293b" />
            <circle cx="58" cy="23" r="8.5" fill="#1e293b" />
          </g>
        )}

        {resolved === 'ops' && (
          <g className="gb-mochi-sprout">
            <path d="M40 20 Q40 12 45 9" stroke="#22c55e" strokeWidth="2.4" strokeLinecap="round" fill="none" />
            <ellipse cx="47.5" cy="9.5" rx="5" ry="3" transform="rotate(-20 47.5 9.5)" fill="#4ade80" />
            <ellipse cx="36" cy="12" rx="4" ry="2.4" transform="rotate(24 36 12)" fill="#86efac" />
          </g>
        )}

        {resolved === 'chief' && (
          <g className="gb-mochi-crown">
            <path
              d="M32 17 L30.5 9.5 L36.5 13 L40 7.5 L43.5 13 L49.5 9.5 L48 17 Z"
              fill="#fbbf24"
              stroke="#f59e0b"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </g>
        )}

        {resolved === 'astro' && (
          <g className="gb-mochi-sprout">
            <path d="M40 19 L40 12" stroke="#38bdf8" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M40 4 L41.8 8 L46 8.5 L42.8 11.2 L43.6 15.2 L40 13.2 L36.4 15.2 L37.2 11.2 L34 8.5 L38.2 8 Z" fill="#fbbf24" />
          </g>
        )}

        {/* === PLUMP, ULTRA-SIMPLE SQUISHY MOCHI BODY === */}
        <path
          d="M14 48 C14 28, 23 19, 40 19 C57 19, 66 28, 66 48 C66 63, 56 69, 40 69 C24 69, 14 63, 14 48 Z"
          fill={`url(#${bodyGradId})`}
          stroke={pal.stroke}
          strokeWidth="1.9"
        />

        {/* Soft creamy top sheen */}
        <ellipse cx="31" cy="28" rx="10" ry="4" transform="rotate(-12 31 28)" fill="#ffffff" fillOpacity="0.72" />

        {/* Artist minimalist pastel beret */}
        {resolved === 'artist' && (
          <g transform="rotate(-8 40 18)">
            <ellipse cx="42" cy="18" rx="16" ry="6.2" fill="#f472b6" />
            <circle cx="42" cy="11.5" r="2.2" fill="#ec4899" />
          </g>
        )}

        {/* Tiny cute mochi paws */}
        <ellipse cx="16.5" cy="52" rx="4.2" ry="3.2" transform="rotate(-18 16.5 52)" fill={pal.mid} stroke={pal.stroke} strokeWidth="1.6" />
        <ellipse cx="63.5" cy="52" rx="4.2" ry="3.2" transform="rotate(18 63.5 52)" fill={pal.mid} stroke={pal.stroke} strokeWidth="1.6" />

        {/* === SUPER EXPRESSIVE KAWAII MINIMALIST FACE === */}
        {/* Soft rosy cheeks (glow brighter when poked or hovered!) */}
        <ellipse
          cx="23.5"
          cy="50.5"
          rx={activeMood === 'happy' || activeMood === 'love' ? 5.2 : 4.3}
          ry="2.6"
          fill={pal.blush}
          fillOpacity={activeMood === 'happy' || activeMood === 'love' ? 0.65 : 0.4}
        />
        <ellipse
          cx="56.5"
          cy="50.5"
          rx={activeMood === 'happy' || activeMood === 'love' ? 5.2 : 4.3}
          ry="2.6"
          fill={pal.blush}
          fillOpacity={activeMood === 'happy' || activeMood === 'love' ? 0.65 : 0.4}
        />

        {/* EYES BY MOOD */}
        {activeMood === 'happy' ? (
          <g stroke="#1e293b" strokeWidth="2.8" strokeLinecap="round" fill="none">
            <path d="M25.5 44 Q30 39 34.5 44" />
            <path d="M45.5 44 Q50 39 54.5 44" />
          </g>
        ) : activeMood === 'wink' ? (
          <g>
            <g transform={`translate(${eyeTx}, ${eyeTy})`}>
              <ellipse cx="30" cy="43.5" rx="4.1" ry="4.9" fill="#1e293b" />
              <circle cx="31.5" cy="41.6" r="1.6" fill="#ffffff" />
            </g>
            <path d="M45.5 44 Q50 39.2 54.5 44" stroke="#1e293b" strokeWidth="2.8" strokeLinecap="round" fill="none" />
          </g>
        ) : activeMood === 'love' ? (
          <g fill="#f43f5e">
            <path d="M30 46.8 C27 44.2 25.5 42.2 27.2 40.5 C28.5 39.2 30 40.5 30 41.4 C30 40.5 31.5 39.2 32.8 40.5 C34.5 42.2 33 44.2 30 46.8 Z" />
            <path d="M50 46.8 C47 44.2 45.5 42.2 47.2 40.5 C48.5 39.2 50 40.5 50 41.4 C50 40.5 51.5 39.2 52.8 40.5 C54.5 42.2 53 44.2 50 46.8 Z" />
          </g>
        ) : activeMood === 'surprised' ? (
          <g>
            <circle cx="30" cy="43" r="4.8" fill="#1e293b" />
            <circle cx="50" cy="43" r="4.8" fill="#1e293b" />
            <circle cx="31.6" cy="41.2" r="1.8" fill="#ffffff" />
            <circle cx="51.6" cy="41.2" r="1.8" fill="#ffffff" />
          </g>
        ) : (
          <g className="gb-mascot-eyes" transform={`translate(${eyeTx}, ${eyeTy})`}>
            <ellipse cx="30" cy="43.5" rx={activeMood === 'hover' ? 4.4 : 4} ry={activeMood === 'hover' ? 5.2 : 4.7} fill="#1e293b" />
            <ellipse cx="50" cy="43.5" rx={activeMood === 'hover' ? 4.4 : 4} ry={activeMood === 'hover' ? 5.2 : 4.7} fill="#1e293b" />
            {/* Crisp kawaii double catchlights */}
            <circle cx="31.4" cy="41.6" r="1.65" fill="#ffffff" />
            <circle cx="51.4" cy="41.6" r="1.65" fill="#ffffff" />
            <circle cx="28.7" cy="45.2" r="0.8" fill="#ffffff" fillOpacity="0.85" />
            <circle cx="48.7" cy="45.2" r="0.8" fill="#ffffff" fillOpacity="0.85" />
          </g>
        )}

        {/* MOUTH BY MOOD */}
        {activeMood === 'surprised' ? (
          <ellipse cx="40" cy="53" rx="3" ry="3.4" fill="#1e293b" />
        ) : activeMood === 'happy' || activeMood === 'love' ? (
          <path d="M35.5 50.5 Q40 56.5 44.5 50.5 Z" fill="#fb7185" stroke="#1e293b" strokeWidth="1.8" strokeLinejoin="round" />
        ) : resolved === 'catbot' ? (
          <path d="M35.5 51 Q37.8 53.8 40 51 Q42.2 53.8 44.5 51" stroke="#1e293b" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        ) : (
          <path d="M36.2 51 Q40 54.8 43.8 51" stroke="#1e293b" strokeWidth="2.2" strokeLinecap="round" fill="none" />
        )}

        {/* Minimal online emerald dot for primary bot */}
        {isPrimary && (
          <circle cx="66" cy="63" r="5.5" fill="#10b981" stroke="#ffffff" strokeWidth="2.2" />
        )}
      </svg>
    </span>
  );
}
