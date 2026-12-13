import React, { useId, useState, useEffect, useRef } from 'react';

export const MASCOT_STYLES = [
  { id: 'chief', label: 'Cobalt' },
  { id: 'artist', label: 'Cyan' },
  { id: 'ops', label: 'Amber' },
  { id: 'catbot', label: 'Violet' },
  { id: 'panda', label: 'Obsidian' },
  { id: 'astro', label: 'Emerald' }
];

const GROKBOT_COLORS = {
  chief: { fill: '#0890ff', glow: '#38bdf8', eye: '#ffffff' },
  artist: { fill: '#06b6d4', glow: '#22d3ee', eye: '#ffffff' },
  ops: { fill: '#f97316', glow: '#fb923c', eye: '#ffffff' },
  catbot: { fill: '#8b5cf6', glow: '#a78bfa', eye: '#ffffff' },
  panda: { fill: '#18181b', glow: '#52525b', eye: '#ffffff' },
  astro: { fill: '#10b981', glow: '#34d399', eye: '#ffffff' }
};

export function resolveMascotKind(botOrAvatar) {
  if (!botOrAvatar) return 'chief';
  const raw = typeof botOrAvatar === 'string'
    ? botOrAvatar.toLowerCase()
    : `${botOrAvatar.avatar || ''} ${botOrAvatar.name || ''}`.toLowerCase();

  if (raw.includes('catbot') || raw.includes('neko') || raw.includes('violet')) return 'catbot';
  if (raw.includes('panda') || raw.includes('obsidian')) return 'panda';
  if (raw.includes('astro') || raw.includes('emerald')) return 'astro';
  if (raw.includes('artist') || raw.includes('palette') || raw.includes('canva') || raw.includes('design') || raw.includes('cyan')) return 'artist';
  if (raw.includes('ops') || raw.includes('megaphone') || raw.includes('social') || raw.includes('instagram') || raw.includes('amber')) return 'ops';
  if (raw.includes('chief') || raw.includes('crown') || raw.includes('cobalt')) return 'chief';
  return 'chief';
}

/**
 * Minimalist GrokBot-inspired Mascot:
 * - Clean solid circular orb with subtle satin depth (zero clutter: no ears, crowns, paws, or mouths)
 * - Iconic pair of expressive pill eyes that blink, track cursor on hero sizes, and react cleanly when working or tapped
 */
export default function OfficeMascot({
  kind = 'chief',
  color = '',
  size = 36,
  working = false,
  isPrimary = false,
  float = false
}) {
  const uid = useId().replace(/:/g, '');
  const resolved = resolveMascotKind(kind);
  const preset = GROKBOT_COLORS[resolved] || GROKBOT_COLORS.chief;
  const baseColor = color || preset.fill;
  const isHero = size >= 56;

  const wrapRef = useRef(null);
  const timerRef = useRef(null);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [happy, setHappy] = useState(false);

  // Smooth live cursor eye-tracking on hero sizes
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
      const maxOffset = 2.8;
      const scale = Math.min(1, dist / 240);
      setGaze({
        x: (dx / dist) * maxOffset * scale,
        y: (dy / dist) * (maxOffset * 0.72) * scale
      });
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [isHero]);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const handleTap = (e) => {
    if (!isHero) return;
    e.stopPropagation();
    setHappy(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setHappy(false), 900);
  };

  const gradId = `gb_orb_${uid}`;
  const eyeTx = working ? 0 : gaze.x;
  const eyeTy = working ? -1.6 : gaze.y;

  return (
    <span
      ref={wrapRef}
      className={[
        'gb-mascot-wrap',
        'is-grokbot-minimal',
        isHero ? 'is-interactive-hero' : '',
        working ? 'is-working' : '',
        float ? 'is-floating' : ''
      ].filter(Boolean).join(' ')}
      style={{ width: size, height: size, '--bot-accent': baseColor }}
      onClick={handleTap}
      role={isHero ? 'button' : undefined}
      tabIndex={isHero ? 0 : undefined}
      onKeyDown={(e) => { if (isHero && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); handleTap(e); } }}
    >
      <svg viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true">
        <defs>
          <radialGradient id={gradId} cx="32%" cy="24%" r="76%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.26" />
            <stop offset="45%" stopColor={baseColor} stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.18" />
          </radialGradient>
        </defs>

        {/* Subtle working pulse ring */}
        {working && (
          <circle
            cx="32"
            cy="32"
            r="29.5"
            stroke={baseColor}
            strokeWidth="2"
            strokeOpacity="0.45"
          />
        )}

        {/* Iconic Minimalist Circular Orb */}
        <circle cx="32" cy="32" r="27" fill={baseColor} />
        <circle cx="32" cy="32" r="27" fill={`url(#${gradId})`} />

        {/* Signature GrokBot Expressive Pill Eyes */}
        {happy ? (
          <g stroke={preset.eye} strokeWidth="3.6" strokeLinecap="round" fill="none">
            <path d="M19.5 32.5 Q24 27 28.5 32.5" />
            <path d="M35.5 32.5 Q40 27 44.5 32.5" />
          </g>
        ) : (
          <g className="gb-mascot-eyes" transform={`translate(${eyeTx}, ${eyeTy})`}>
            <rect
              x="20.5"
              y={working ? '26.5' : '25.5'}
              width="7"
              height={working ? '10.5' : '12.5'}
              rx="3.5"
              fill={preset.eye}
            />
            <rect
              x="36.5"
              y={working ? '26.5' : '25.5'}
              width="7"
              height={working ? '10.5' : '12.5'}
              rx="3.5"
              fill={preset.eye}
            />
          </g>
        )}

        {/* Clean minimal online indicator for primary coordinator */}
        {isPrimary && (
          <circle cx="51" cy="51" r="6" fill="#10b981" stroke="#ffffff" strokeWidth="2.4" />
        )}
      </svg>
    </span>
  );
}
