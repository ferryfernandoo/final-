import React, { useId } from 'react';

export const MASCOT_STYLES = [
  { id: 'chief', label: 'Chief Buddy' },
  { id: 'artist', label: 'Artist Beret' },
  { id: 'ops', label: 'Headphone Ops' },
  { id: 'catbot', label: 'Neko Bot' },
  { id: 'panda', label: 'Cloud Panda' },
  { id: 'astro', label: 'Star Astro' }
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
  return 'catbot';
}

/**
 * Adorable 3D-style glossy animated Office Agent character mascot.
 * Scales crisply from 24px avatars up to 88px Hero Welcome mascots.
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
  const accent = color || '#0890ff';

  const bodyGradId = `mb_${uid}`;
  const visorGradId = `mv_${uid}`;
  const shineGradId = `ms_${uid}`;

  const isPanda = resolved === 'panda';

  return (
    <span
      className={`gb-mascot-wrap ${working ? 'is-working' : ''} ${float ? 'is-floating' : ''}`}
      style={{ width: size, height: size, '--bot-accent': accent }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 80 80" width={size} height={size} fill="none">
        <defs>
          <radialGradient id={bodyGradId} cx="35%" cy="25%" r="75%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.45" />
            <stop offset="42%" stopColor={isPanda ? '#f8fafc' : accent} stopOpacity="1" />
            <stop offset="100%" stopColor={isPanda ? '#cbd5e1' : accent} stopOpacity="1" />
          </radialGradient>
          <linearGradient id={visorGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0b1120" />
          </linearGradient>
          <linearGradient id={shineGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Ground soft drop shadow */}
        <ellipse cx="40" cy="73" rx="22" ry="4.5" fill="#0f172a" fillOpacity="0.16" />

        {/* === CHARACTER-SPECIFIC TOP ACCESSORIES & EARS === */}
        {resolved === 'catbot' && (
          <g>
            <path d="M18 30 L15 10 L32 20 Z" fill={accent} stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" />
            <path d="M62 30 L65 10 L48 20 Z" fill={accent} stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" />
            <path d="M20 26 L18.5 15 L28 21 Z" fill="#fda4af" />
            <path d="M60 26 L61.5 15 L52 21 Z" fill="#fda4af" />
          </g>
        )}

        {resolved === 'panda' && (
          <g>
            <circle cx="20" cy="20" r="10.5" fill="#1e293b" />
            <circle cx="60" cy="20" r="10.5" fill="#1e293b" />
            <circle cx="20" cy="20" r="5" fill="#475569" fillOpacity="0.45" />
            <circle cx="60" cy="20" r="5" fill="#475569" fillOpacity="0.45" />
          </g>
        )}

        {resolved === 'ops' && (
          <g>
            {/* Headphones band & cushioned earcups */}
            <path d="M14 44 C14 14, 66 14, 66 44" stroke="#1e293b" strokeWidth="5.5" strokeLinecap="round" fill="none" />
            <rect x="6" y="34" width="11" height="20" rx="5.5" fill="#1e293b" />
            <rect x="63" y="34" width="11" height="20" rx="5.5" fill="#1e293b" />
            <rect x="8.5" y="37" width="4" height="14" rx="2" fill={accent} />
            <rect x="67.5" y="37" width="4" height="14" rx="2" fill={accent} />
            {/* Spark antenna */}
            <line x1="40" y1="18" x2="40" y2="9" stroke="#f59e0b" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="40" cy="7.5" r="3.6" fill="#fbbf24" />
          </g>
        )}

        {resolved === 'chief' && (
          <g>
            {/* Cute side ear pods */}
            <rect x="8" y="35" width="9" height="17" rx="4.5" fill={accent} />
            <rect x="63" y="35" width="9" height="17" rx="4.5" fill={accent} />
            {/* Adorable golden crown floating on top */}
            <g transform="translate(26, 4) rotate(-4 14 10)">
              <path d="M3 16 L1 5 L9 10 L14 2 L19 10 L27 5 L25 16 Z" fill="#fbbf24" stroke="#d97706" strokeWidth="1.5" strokeLinejoin="round" />
              <circle cx="14" cy="2.5" r="2.1" fill="#fef08a" />
            </g>
          </g>
        )}

        {resolved === 'astro' && (
          <g>
            <line x1="40" y1="18" x2="40" y2="8" stroke="#94a3b8" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M40 3 L42 7.5 L47 8 L43.2 11 L44.3 15.5 L40 13 L35.7 15.5 L36.8 11 L33 8 L38 7.5 Z" fill="#fbbf24" />
            <rect x="8" y="36" width="8" height="15" rx="4" fill="#cbd5e1" />
            <rect x="64" y="36" width="8" height="15" rx="4" fill="#cbd5e1" />
          </g>
        )}

        {/* === PLUMP CHUBBY MAIN HEAD / BODY === */}
        <rect
          x="13"
          y="19"
          width="54"
          height="50"
          rx="23"
          fill={isPanda ? '#ffffff' : accent}
          stroke={isPanda ? '#cbd5e1' : 'rgba(255,255,255,0.45)'}
          strokeWidth="1.8"
        />
        <rect
          x="13"
          y="19"
          width="54"
          height="50"
          rx="23"
          fill={`url(#${bodyGradId})`}
        />

        {/* Glossy 3D forehead highlight */}
        <ellipse cx="32" cy="26" rx="14" ry="5" fill={`url(#${shineGradId})`} />

        {/* Artist Beret sits snugly over top of head */}
        {resolved === 'artist' && (
          <g>
            <path d="M16 27 C14 14, 34 8, 53 12 C65 14, 68 23, 62 28 C48 23, 28 23, 16 27 Z" fill="#ec4899" stroke="#be185d" strokeWidth="1.4" />
            <ellipse cx="39" cy="10" rx="3.2" ry="2.2" fill="#be185d" />
            <path d="M25 18 C32 14, 44 14, 52 16" stroke="#fbcfe8" strokeWidth="2" strokeLinecap="round" opacity="0.65" />
          </g>
        )}

        {/* === FACE SCREEN / EXPRESSIVE FEATURES === */}
        {isPanda ? (
          <g>
            {/* Cute Panda dark eye patches */}
            <ellipse cx="29" cy="43" rx="8.5" ry="7.2" transform="rotate(-14 29 43)" fill="#1e293b" />
            <ellipse cx="51" cy="43" rx="8.5" ry="7.2" transform="rotate(14 51 43)" fill="#1e293b" />
            <g className="gb-mascot-eyes">
              <circle cx="30" cy="42.5" r="3.4" fill="#ffffff" />
              <circle cx="50" cy="42.5" r="3.4" fill="#ffffff" />
              <circle cx="31.2" cy="41.4" r="1.4" fill="#0f172a" />
              <circle cx="51.2" cy="41.4" r="1.4" fill="#0f172a" />
            </g>
            {/* Rosy blush cheeks */}
            <ellipse cx="21" cy="51.5" rx="4.4" ry="2.6" fill="#fda4af" fillOpacity="0.85" />
            <ellipse cx="59" cy="51.5" rx="4.4" ry="2.6" fill="#fda4af" fillOpacity="0.85" />
            {/* Tiny panda nose & sweet smile */}
            <ellipse cx="40" cy="48.5" rx="3" ry="2" fill="#1e293b" />
            <path d="M35.5 52.5 Q40 56.8 44.5 52.5" stroke="#1e293b" strokeWidth="2.2" strokeLinecap="round" fill="none" />
          </g>
        ) : (
          <g>
            {/* Sleek dark glossy visor screen */}
            <rect x="20" y="31" width="40" height="28" rx="14" fill={`url(#${visorGradId})`} stroke="rgba(255,255,255,0.22)" strokeWidth="1.2" />
            {/* Subtle glass glare on visor */}
            <path d="M25 35 Q40 32.5 55 35" stroke="#ffffff" strokeOpacity="0.16" strokeWidth="2" strokeLinecap="round" />

            {/* Big sparkling cute animated eyes */}
            <g className="gb-mascot-eyes">
              <circle cx="31.5" cy="43.5" r="5" fill="#ffffff" />
              <circle cx="48.5" cy="43.5" r="5" fill="#ffffff" />
              {/* Sparkling pupil & starlight catchlights */}
              <circle cx="32.2" cy="44" r="2.7" fill="#0f172a" />
              <circle cx="49.2" cy="44" r="2.7" fill="#0f172a" />
              <circle cx="33.4" cy="42" r="1.5" fill="#ffffff" />
              <circle cx="50.4" cy="42" r="1.5" fill="#ffffff" />
              <circle cx="30.6" cy="45.6" r="0.85" fill="#38bdf8" />
              <circle cx="47.6" cy="45.6" r="0.85" fill="#38bdf8" />
            </g>

            {/* Rosy cute blushing cheeks */}
            <ellipse cx="25.5" cy="50.2" rx="3.4" ry="1.9" fill="#fb7185" fillOpacity="0.72" />
            <ellipse cx="54.5" cy="50.2" rx="3.4" ry="1.9" fill="#fb7185" fillOpacity="0.72" />

            {/* Charming character smile */}
            {resolved === 'catbot' ? (
              <path d="M35 51.5 Q37.5 54.5 40 51.5 Q42.5 54.5 45 51.5" stroke="#f8fafc" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            ) : (
              <path d="M35.5 51 Q40 55.6 44.5 51" stroke="#f8fafc" strokeWidth="2.2" strokeLinecap="round" fill="none" />
            )}
          </g>
        )}

        {/* Active primary online emerald sparkle badge */}
        {isPrimary && (
          <circle cx="67" cy="64" r="6" fill="#10b981" stroke="#ffffff" strokeWidth="2.2" />
        )}
      </svg>
    </span>
  );
}
