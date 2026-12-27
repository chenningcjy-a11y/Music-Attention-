import React from 'react';

interface OrnamentProps {
  className?: string;
}

/**
 * Plush velvet crimson Santa hat with warm ivory faux-fur cuff and pom-pom.
 */
export const SantaHatOrnament: React.FC<OrnamentProps> = ({ className = '' }) => (
  <svg
    viewBox="0 0 64 52"
    fill="none"
    aria-hidden="true"
    className={`pointer-events-none select-none drop-shadow-[0_4px_8px_rgba(0,0,0,0.48)] ${className}`}
  >
    <defs>
      <linearGradient id="xmasHatVelvet" x1="12" y1="8" x2="48" y2="38" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#e84f5c" />
        <stop offset="52%" stopColor="#c42f3c" />
        <stop offset="100%" stopColor="#7a1822" />
      </linearGradient>
      <linearGradient id="xmasHatFur" x1="8" y1="32" x2="50" y2="46" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#fffaf0" />
        <stop offset="58%" stopColor="#f2e6cf" />
        <stop offset="100%" stopColor="#d7c2a0" />
      </linearGradient>
      <radialGradient id="xmasHatPom" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stopColor="#fffdf8" />
        <stop offset="65%" stopColor="#f3e7d1" />
        <stop offset="100%" stopColor="#cbb592" />
      </radialGradient>
    </defs>
    {/* Tail drooping gracefully */}
    <path
      d="M12 36 C11 19, 25 6, 40 9 C49 11, 55 18, 56 26 C50 22, 43 22, 39 27 C42 29, 44 33, 44 37 Z"
      fill="url(#xmasHatVelvet)"
    />
    {/* Subtle velvet specular fold */}
    <path
      d="M18 32 C19 20, 29 12, 40 13 C33 17, 27 24, 26 32 Z"
      fill="#ff9ea5"
      opacity="0.28"
    />
    {/* Curved plush fur brim */}
    <path
      d="M8 38 C8 32.5, 13.5 31, 20 31.5 C26 30.2, 34 30.6, 40 32.5 C46 33, 48.5 36.5, 47.5 40.5 C46.5 44, 41 44.5, 36 43.2 C29 44.8, 19 44.5, 12.5 42.8 C9 41.8, 8 40.2, 8 38 Z"
      fill="url(#xmasHatFur)"
    />
    <path
      d="M11 39.8 C19 41.8, 33 41.8, 44.5 39.6"
      stroke="#c8b08c"
      strokeWidth="0.9"
      strokeLinecap="round"
      opacity="0.55"
    />
    {/* Soft pom-pom */}
    <circle cx="55.5" cy="26.5" r="6.2" fill="url(#xmasHatPom)" />
  </svg>
);

/**
 * Twin brushed-gold sleigh bells tied with a velvet crimson bow and holly berries.
 */
export const GoldenBellBow: React.FC<OrnamentProps> = ({ className = '' }) => (
  <svg
    viewBox="0 0 76 62"
    fill="none"
    aria-hidden="true"
    className={`pointer-events-none select-none drop-shadow-[0_5px_12px_rgba(0,0,0,0.45)] ${className}`}
  >
    <defs>
      <linearGradient id="xmasBellGold" x1="16" y1="18" x2="42" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#fff0c4" />
        <stop offset="32%" stopColor="#f1c874" />
        <stop offset="70%" stopColor="#c98e33" />
        <stop offset="100%" stopColor="#7a5116" />
      </linearGradient>
      <linearGradient id="xmasRibbonRed" x1="20" y1="4" x2="56" y2="28" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#eb5461" />
        <stop offset="55%" stopColor="#c22e3b" />
        <stop offset="100%" stopColor="#7c1722" />
      </linearGradient>
      <linearGradient id="xmasHollyLeaf" x1="8" y1="10" x2="36" y2="28" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#4c9466" />
        <stop offset="55%" stopColor="#265a3a" />
        <stop offset="100%" stopColor="#143321" />
      </linearGradient>
    </defs>

    {/* Holly leaves framing the bow */}
    <path
      d="M36 16 C27 11, 17 10, 9 14 C12 18, 12 22, 10 25 C18 27, 27 25, 35 20 Z"
      fill="url(#xmasHollyLeaf)"
    />
    <path
      d="M40 16 C49 11, 59 10, 67 14 C64 18, 64 22, 66 25 C58 27, 49 25, 41 20 Z"
      fill="url(#xmasHollyLeaf)"
    />

    {/* Left bell */}
    <g transform="rotate(-18 27 36)">
      <path
        d="M17 42 C18.5 34, 20 24, 27 23 C34 24, 35.5 34, 37 42 C38.5 45, 40 46, 39 48 C34 50, 20 50, 15 48 C14 46, 15.5 45, 17 42 Z"
        fill="url(#xmasBellGold)"
      />
      <ellipse cx="27" cy="48.5" rx="9" ry="2.6" fill="#6f4712" />
      <circle cx="27" cy="50.5" r="3.4" fill="#ffe6a8" />
      <path d="M22 28 C21 33, 20.5 38, 20 42" stroke="#fff7df" strokeWidth="1.6" strokeLinecap="round" opacity="0.65" />
    </g>

    {/* Right bell */}
    <g transform="rotate(18 49 36)">
      <path
        d="M39 42 C40.5 34, 42 24, 49 23 C56 24, 57.5 34, 59 42 C60.5 45, 62 46, 61 48 C56 50, 42 50, 37 48 C36 46, 37.5 45, 39 42 Z"
        fill="url(#xmasBellGold)"
      />
      <ellipse cx="49" cy="48.5" rx="9" ry="2.6" fill="#6f4712" />
      <circle cx="49" cy="50.5" r="3.4" fill="#ffe6a8" />
      <path d="M44 28 C43 33, 42.5 38, 42 42" stroke="#fff7df" strokeWidth="1.6" strokeLinecap="round" opacity="0.65" />
    </g>

    {/* Velvet crimson bow loops */}
    <path
      d="M38 17 C31 6, 16 7, 17 16 C18 24, 30 22, 38 19 Z"
      fill="url(#xmasRibbonRed)"
    />
    <path
      d="M38 17 C45 6, 60 7, 59 16 C58 24, 46 22, 38 19 Z"
      fill="url(#xmasRibbonRed)"
    />
    {/* Ribbon tails */}
    <path d="M35 20 L27 32 L32 30 L34 34 L38 22 Z" fill="url(#xmasRibbonRed)" />
    <path d="M41 20 L49 32 L44 30 L42 34 L38 22 Z" fill="url(#xmasRibbonRed)" />
    {/* Center knot & glossy berries */}
    <circle cx="38" cy="18" r="4.6" fill="#d93846" />
    <circle cx="36.6" cy="16.6" r="1.4" fill="#ffb8be" opacity="0.7" />
    <circle cx="33" cy="21.5" r="2.2" fill="#e53e4d" />
    <circle cx="43" cy="21.5" r="2.2" fill="#e53e4d" />
    <circle cx="38" cy="22.8" r="2.1" fill="#f05a67" />
  </svg>
);

/**
 * Layered frosted evergreen Christmas tree with glowing golden star topper and lights.
 */
export const MiniChristmasTree: React.FC<OrnamentProps & { twinkle?: boolean }> = ({
  className = '',
  twinkle = true,
}) => (
  <svg
    viewBox="0 0 88 112"
    fill="none"
    aria-hidden="true"
    className={`pointer-events-none select-none ${className}`}
  >
    <defs>
      <linearGradient id="xmasTreeTier1" x1="44" y1="14" x2="44" y2="48" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#468b60" />
        <stop offset="100%" stopColor="#1b432b" />
      </linearGradient>
      <linearGradient id="xmasTreeTier2" x1="44" y1="34" x2="44" y2="70" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#3c7e55" />
        <stop offset="100%" stopColor="#153522" />
      </linearGradient>
      <linearGradient id="xmasTreeTier3" x1="44" y1="56" x2="44" y2="96" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#316b47" />
        <stop offset="100%" stopColor="#102719" />
      </linearGradient>
      <radialGradient id="xmasStarGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#fff2c2" stopOpacity="0.95" />
        <stop offset="45%" stopColor="#f0bd63" stopOpacity="0.45" />
        <stop offset="100%" stopColor="#e6b562" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="xmasTrunk" x1="39" y1="90" x2="49" y2="108" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#6c4228" />
        <stop offset="100%" stopColor="#361f12" />
      </linearGradient>
    </defs>

    {/* Warm star halo */}
    <circle cx="44" cy="14" r="14" fill="url(#xmasStarGlow)" />

    {/* Trunk */}
    <rect x="38.5" y="88" width="11" height="17" rx="2.5" fill="url(#xmasTrunk)" />
    {/* Soft snowy base mound */}
    <ellipse cx="44" cy="104" rx="26" ry="5.5" fill="#f7efe1" opacity="0.22" />

    {/* Bottom tier */}
    <path
      d="M44 48 L14 89 C23 93, 33 94, 44 94 C55 94, 65 93, 74 89 Z"
      fill="url(#xmasTreeTier3)"
    />
    {/* Snow edge highlights on bottom tier */}
    <path
      d="M17 86 C26 90, 35 90.5, 44 90.5 C53 90.5, 62 90, 71 86"
      stroke="#f9f0e2"
      strokeWidth="2.4"
      strokeLinecap="round"
      opacity="0.34"
    />

    {/* Middle tier */}
    <path
      d="M44 30 L20 67 C28 70, 36 71.5, 44 71.5 C52 71.5, 60 70, 68 67 Z"
      fill="url(#xmasTreeTier2)"
    />
    <path
      d="M23 64 C30 67, 37 68, 44 68 C51 68, 58 67, 65 64"
      stroke="#f9f0e2"
      strokeWidth="2.1"
      strokeLinecap="round"
      opacity="0.36"
    />

    {/* Top tier */}
    <path
      d="M44 16 L27 46 C33 48, 38.5 49, 44 49 C49.5 49, 55 48, 61 46 Z"
      fill="url(#xmasTreeTier1)"
    />

    {/* Delicate gold tinsel garland swags */}
    <path
      d="M32 39 C38 44, 47 45, 55 40"
      stroke="#f3cf85"
      strokeWidth="1.2"
      strokeDasharray="2.5 2.5"
      strokeLinecap="round"
      opacity="0.72"
    />
    <path
      d="M25 60 C35 66, 51 67, 63 59"
      stroke="#f3cf85"
      strokeWidth="1.3"
      strokeDasharray="2.5 2.5"
      strokeLinecap="round"
      opacity="0.72"
    />
    <path
      d="M19 82 C34 89, 53 89, 69 80"
      stroke="#f3cf85"
      strokeWidth="1.4"
      strokeDasharray="3 2.5"
      strokeLinecap="round"
      opacity="0.7"
    />

    {/* Ornaments & twinkling fairy lights */}
    <circle cx="44" cy="31" r="2.2" fill="#f7da95" className={twinkle ? 'lumina-xmas-twinkle' : ''} />
    <circle cx="36" cy="43" r="2.8" fill="#dc4855" />
    <circle cx="52" cy="42" r="2.4" fill="#f4cf80" className={twinkle ? 'lumina-xmas-twinkle-delay' : ''} />
    <circle cx="32" cy="60" r="3" fill="#f4cf80" />
    <circle cx="46" cy="57" r="2.9" fill="#e04f5c" />
    <circle cx="57" cy="62" r="2.4" fill="#fff0c4" className={twinkle ? 'lumina-xmas-twinkle' : ''} />
    <circle cx="27" cy="80" r="3.2" fill="#dc4855" />
    <circle cx="40" cy="83" r="2.8" fill="#ffe6a8" className={twinkle ? 'lumina-xmas-twinkle-delay' : ''} />
    <circle cx="54" cy="79" r="3.1" fill="#e04f5c" />
    <circle cx="64" cy="83" r="2.5" fill="#f6d58e" className={twinkle ? 'lumina-xmas-twinkle' : ''} />

    {/* Glowing 8-point champagne-gold star topper */}
    <path
      d="M44 5 L46.1 11.2 L52.5 11.2 L47.3 15 L49.3 21.2 L44 17.5 L38.7 21.2 L40.7 15 L35.5 11.2 L41.9 11.2 Z"
      fill="#ffe8a8"
      stroke="#e09e38"
      strokeWidth="0.6"
    />
  </svg>
);

/**
 * Corner holly sprig with frosted leaves and trio of glossy ruby berries.
 */
export const HollyCornerSprig: React.FC<OrnamentProps> = ({ className = '' }) => (
  <svg
    viewBox="0 0 56 44"
    fill="none"
    aria-hidden="true"
    className={`pointer-events-none select-none drop-shadow-[0_3px_6px_rgba(0,0,0,0.42)] ${className}`}
  >
    <defs>
      <linearGradient id="xmasCornerLeafA" x1="6" y1="6" x2="36" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#4f9968" />
        <stop offset="58%" stopColor="#26593a" />
        <stop offset="100%" stopColor="#133120" />
      </linearGradient>
      <linearGradient id="xmasCornerLeafB" x1="20" y1="4" x2="52" y2="28" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#3f8557" />
        <stop offset="65%" stopColor="#1d492f" />
        <stop offset="100%" stopColor="#0f281a" />
      </linearGradient>
    </defs>
    {/* Left holly leaf */}
    <path
      d="M27 18 C21 10, 11 7, 4 9 C7 14, 7 18, 4 22 C11 26, 20 26, 27 21 Z"
      fill="url(#xmasCornerLeafA)"
    />
    <path d="M24 19 L10 15" stroke="#8fd0a3" strokeWidth="0.9" strokeLinecap="round" opacity="0.45" />
    {/* Right holly leaf */}
    <path
      d="M29 18 C36 10, 45 8, 52 12 C48 16, 48 21, 50 26 C42 29, 34 27, 29 21 Z"
      fill="url(#xmasCornerLeafB)"
    />
    <path d="M32 19 L46 16" stroke="#8fd0a3" strokeWidth="0.9" strokeLinecap="round" opacity="0.4" />
    {/* Small lower pine accent */}
    <path
      d="M28 22 C24 29, 20 35, 16 39 M28 22 C31 30, 35 35, 39 39"
      stroke="#366f4b"
      strokeWidth="1.6"
      strokeLinecap="round"
      opacity="0.72"
    />
    {/* Glossy ruby berry trio */}
    <circle cx="24.5" cy="18.5" r="3.4" fill="#d93847" />
    <circle cx="31.5" cy="18.5" r="3.4" fill="#c62e3c" />
    <circle cx="28" cy="23.5" r="3.5" fill="#e84a58" />
    <circle cx="23.5" cy="17.4" r="1.05" fill="#ffc7cd" opacity="0.82" />
    <circle cx="30.5" cy="17.4" r="1.05" fill="#ffc7cd" opacity="0.76" />
    <circle cx="27" cy="22.3" r="1.1" fill="#ffd2d6" opacity="0.84" />
  </svg>
);

/**
 * Glass hanging Christmas bauble on a delicate gold thread.
 */
export const HangingBauble: React.FC<{
  variant: 'crimson' | 'gold' | 'emerald';
  stringLength?: number;
  className?: string;
  delay?: string;
}> = ({ variant, stringLength = 26, className = '', delay = '0s' }) => {
  const palette =
    variant === 'gold'
      ? { hi: '#fff4cf', mid: '#e8ba62', deep: '#875818', glow: 'rgba(240,194,104,0.45)' }
      : variant === 'emerald'
      ? { hi: '#9de0b6', mid: '#2f7a4e', deep: '#123821', glow: 'rgba(72,168,110,0.4)' }
      : { hi: '#ffb3ba', mid: '#cf3443', deep: '#6c131d', glow: 'rgba(218,62,76,0.46)' };

  const gradId = `xmasBauble_${variant}`;
  const totalH = stringLength + 34;

  return (
    <svg
      viewBox={`0 0 32 ${totalH}`}
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none select-none lumina-xmas-sway ${className}`}
      style={{ transformOrigin: '50% 0%', animationDelay: delay }}
    >
      <defs>
        <radialGradient id={gradId} cx="35%" cy="30%" r="72%">
          <stop offset="0%" stopColor={palette.hi} />
          <stop offset="48%" stopColor={palette.mid} />
          <stop offset="100%" stopColor={palette.deep} />
        </radialGradient>
      </defs>
      {/* Hanging gold wire */}
      <line x1="16" y1="0" x2="16" y2={stringLength + 4} stroke="#e6c077" strokeWidth="1.05" opacity="0.82" />
      {/* Gold crown cap */}
      <rect x="12.5" y={stringLength + 4} width="7" height="4.5" rx="1.2" fill="#e5b864" />
      {/* Outer soft halo */}
      <circle cx="16" cy={stringLength + 19.5} r="12.5" fill={palette.glow} opacity="0.35" />
      {/* Main glass sphere */}
      <circle cx="16" cy={stringLength + 19.5} r="11" fill={`url(#${gradId})`} />
      {/* Decorative gold snowflake band */}
      <path
        d={`M6.5 ${stringLength + 20} C11 ${stringLength + 24}, 21 ${stringLength + 24}, 25.5 ${stringLength + 20}`}
        stroke="#ffe9b5"
        strokeWidth="1.15"
        strokeDasharray="2 2"
        opacity="0.72"
      />
      {/* Specular glass glint */}
      <ellipse
        cx="11.8"
        cy={stringLength + 15.2}
        rx="2.8"
        ry="1.7"
        transform={`rotate(-32 11.8 ${stringLength + 15.2})`}
        fill="#ffffff"
        opacity="0.65"
      />
    </svg>
  );
};
