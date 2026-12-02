'use client';

import type { MemeStickerDef } from '@/lib/stickers';

export interface StickerArtworkProps {
  sticker: MemeStickerDef;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

function renderSceneSvg(scene: MemeStickerDef['scene'], accentHex: string) {
  switch (scene) {
    case 'shocked_cat':
      return (
        <g>
          {/* Cat head & ears */}
          <path
            d="M28 52 L22 24 L42 36 Q50 33 58 36 L78 24 L72 52 Q76 72 50 76 Q24 72 28 52 Z"
            fill="#f8fafc"
            stroke="#0f172a"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          {/* Inner ears */}
          <polygon points="27,32 30,42 38,38" fill="#fda4af" />
          <polygon points="73,32 70,42 62,38" fill="#fda4af" />
          {/* Huge shocked anime eyes */}
          <circle cx="39" cy="52" r="8.5" fill="#0f172a" />
          <circle cx="61" cy="52" r="8.5" fill="#0f172a" />
          <circle cx="41" cy="49" r="3" fill="#ffffff" />
          <circle cx="63" cy="49" r="3" fill="#ffffff" />
          <circle cx="36" cy="55" r="1.5" fill="#ffffff" />
          <circle cx="58" cy="55" r="1.5" fill="#ffffff" />
          {/* Open O mouth */}
          <ellipse cx="50" cy="64" rx="4.5" ry="6" fill="#fb7185" stroke="#0f172a" strokeWidth="2.5" />
          {/* Shock lightning lines */}
          <path d="M12 34 L19 40 M10 48 L18 48 M88 34 L81 40 M90 48 L82 48" stroke={accentHex} strokeWidth="3.5" strokeLinecap="round" />
        </g>
      );

    case 'thug_cat':
      return (
        <g>
          <path
            d="M28 52 L22 24 L42 36 Q50 33 58 36 L78 24 L72 52 Q76 72 50 76 Q24 72 28 52 Z"
            fill="#fde68a"
            stroke="#0f172a"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          {/* Pixel Deal-With-It Shades */}
          <path d="M27 45 H73 V55 H54 V50 H46 V55 H27 Z" fill="#0f172a" />
          <rect x="31" y="48" width="5" height="3" fill="#ffffff" />
          <rect x="58" y="48" width="5" height="3" fill="#ffffff" />
          {/* Confident smirk */}
          <path d="M43 63 Q52 67 59 61" fill="none" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
          {/* Sparkle */}
          <path d="M82 26 L84 32 L90 34 L84 36 L82 42 L80 36 L74 34 L80 32 Z" fill={accentHex} />
        </g>
      );

    case 'tea_cup':
      return (
        <g>
          {/* Steam waves */}
          <path d="M38 22 Q34 15 40 10" fill="none" stroke={accentHex} strokeWidth="3" strokeLinecap="round" />
          <path d="M50 20 Q46 13 52 8" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" />
          <path d="M62 22 Q58 15 64 10" fill="none" stroke={accentHex} strokeWidth="3" strokeLinecap="round" />
          {/* Glass body */}
          <path
            d="M30 28 H70 L64 74 Q50 78 36 74 Z"
            fill="#fef3c7"
            stroke="#0f172a"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          {/* Amber tea liquid */}
          <path d="M33 40 H67 L63 71 Q50 75 37 71 Z" fill="#b45309" />
          {/* Fresh mint leaf */}
          <ellipse cx="48" cy="40" rx="8" ry="4" transform="rotate(-18 48 40)" fill="#22c55e" stroke="#0f172a" strokeWidth="2" />
          {/* Cool face on mug */}
          <circle cx="43" cy="54" r="2.5" fill="#ffffff" />
          <circle cx="57" cy="54" r="2.5" fill="#ffffff" />
          <path d="M45 60 Q50 64 55 60" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      );

    case 'cool_frog':
      return (
        <g>
          {/* Frog face */}
          <ellipse cx="50" cy="55" rx="28" ry="21" fill="#4ade80" stroke="#0f172a" strokeWidth="3.5" />
          <circle cx="36" cy="36" r="10" fill="#4ade80" stroke="#0f172a" strokeWidth="3.5" />
          <circle cx="64" cy="36" r="10" fill="#4ade80" stroke="#0f172a" strokeWidth="3.5" />
          {/* Cool half-lidded eyes */}
          <circle cx="36" cy="37" r="5" fill="#ffffff" />
          <circle cx="64" cy="37" r="5" fill="#ffffff" />
          <circle cx="37" cy="38" r="2.5" fill="#0f172a" />
          <circle cx="65" cy="38" r="2.5" fill="#0f172a" />
          <path d="M27 34 H45 M55 34 H73" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
          {/* Big happy chill smile */}
          <path d="M36 58 Q50 68 64 58" fill="none" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
          {/* Peace hand */}
          <circle cx="80" cy="60" r="8" fill="#86efac" stroke="#0f172a" strokeWidth="2.5" />
          <path d="M78 52 L75 43 M82 52 L85 43" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
        </g>
      );

    case 'sigma_moai':
      return (
        <g>
          {/* Chiseled stone face */}
          <path
            d="M32 20 L66 18 L72 44 L76 58 L64 76 L34 76 L28 52 Z"
            fill="#94a3b8"
            stroke="#0f172a"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          {/* Strong brow & nose */}
          <path d="M32 36 H66 L62 42 H36 Z" fill="#475569" stroke="#0f172a" strokeWidth="2.5" />
          <path d="M50 40 L58 58 H44 Z" fill="#64748b" stroke="#0f172a" strokeWidth="2.5" strokeLinejoin="round" />
          {/* Sharp sigma smirk */}
          <path d="M38 66 H58" stroke="#0f172a" strokeWidth="3.5" strokeLinecap="round" />
          {/* Glowing sigma aura */}
          <path d="M18 28 L20 34 L26 36 L20 38 L18 44 L16 38 L10 36 L16 34 Z" fill={accentHex} />
          <path d="M84 22 L86 27 L91 29 L86 31 L84 36 L82 31 L77 29 L82 27 Z" fill="#fde047" />
        </g>
      );

    case 'trophy_crown':
      return (
        <g>
          {/* Radiant Crown */}
          <path
            d="M22 66 L18 32 L38 46 L50 22 L62 46 L82 32 L78 66 Z"
            fill="#facc15"
            stroke="#0f172a"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <rect x="22" y="64" width="56" height="10" rx="4" fill="#eab308" stroke="#0f172a" strokeWidth="3" />
          <circle cx="50" cy="22" r="5" fill="#ffffff" stroke="#0f172a" strokeWidth="2.5" />
          <circle cx="18" cy="31" r="4.5" fill={accentHex} stroke="#0f172a" strokeWidth="2.5" />
          <circle cx="82" cy="31" r="4.5" fill={accentHex} stroke="#0f172a" strokeWidth="2.5" />
          {/* Jewels */}
          <circle cx="50" cy="52" r="5" fill="#ef4444" stroke="#0f172a" strokeWidth="2" />
          <circle cx="34" cy="55" r="3.5" fill="#3b82f6" stroke="#0f172a" strokeWidth="2" />
          <circle cx="66" cy="55" r="3.5" fill="#10b981" stroke="#0f172a" strokeWidth="2" />
        </g>
      );

    case 'brain_glow':
      return (
        <g>
          {/* Lightning sparkles */}
          <path d="M18 26 L26 16 L24 28 L32 28 L22 40 L24 30 Z" fill={accentHex} />
          <path d="M78 24 L86 16 L84 27 L90 27 L80 38 L82 29 Z" fill="#fde047" />
          {/* Galaxy glowing brain */}
          <path
            d="M34 62 Q22 60 24 46 Q20 32 34 28 Q42 18 54 24 Q68 20 74 34 Q82 44 72 58 Q66 66 52 64 Q42 68 34 62 Z"
            fill="#f472b6"
            stroke="#0f172a"
            strokeWidth="3.5"
          />
          <path d="M40 36 Q48 44 42 52 M56 32 Q50 42 60 50 M48 26 V62" fill="none" stroke="#831843" strokeWidth="2.5" strokeLinecap="round" />
          {/* Glowing bulb aura */}
          <circle cx="50" cy="45" r="8" fill="#fef08a" opacity="0.65" />
        </g>
      );

    case 'flame_rocket':
      return (
        <g>
          {/* Exhaust flames */}
          <path d="M32 62 L18 78 L36 70 L32 82 L46 68 Z" fill="#f97316" stroke="#0f172a" strokeWidth="2.5" />
          {/* Tilted rocket */}
          <g transform="rotate(35 52 48)">
            <path d="M50 14 Q68 32 64 62 H36 Q32 32 50 14 Z" fill="#f8fafc" stroke="#0f172a" strokeWidth="3.5" />
            <path d="M50 14 Q59 24 61 32 H39 Q41 24 50 14 Z" fill="#ef4444" stroke="#0f172a" strokeWidth="2.5" />
            <circle cx="50" cy="44" r="7" fill={accentHex} stroke="#0f172a" strokeWidth="2.5" />
          </g>
        </g>
      );

    case 'detective_cat':
      return (
        <g>
          <path
            d="M26 52 L20 26 L40 36 Q50 34 60 36 L80 26 L74 52 Q76 72 50 75 Q24 72 26 52 Z"
            fill="#e2e8f0"
            stroke="#0f172a"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          {/* Squinting eyes */}
          <path d="M33 49 L44 47 M56 47 L67 49" stroke="#0f172a" strokeWidth="3.5" strokeLinecap="round" />
          {/* Magnifier glass */}
          <circle cx="67" cy="58" r="11" fill={accentHex} fillOpacity="0.45" stroke="#0f172a" strokeWidth="3.5" />
          <line x1="75" y1="66" x2="86" y2="78" stroke="#0f172a" strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="63" cy="54" r="3" fill="#ffffff" />
        </g>
      );

    case 'chef_kiss':
      return (
        <g>
          <circle cx="48" cy="48" r="24" fill="#fde047" stroke="#0f172a" strokeWidth="3.5" />
          {/* Closed happy eyes */}
          <path d="M36 44 Q40 39 44 44" fill="none" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
          <path d="M52 44 Q56 39 60 44" fill="none" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
          {/* Kiss mouth + hand */}
          <circle cx="51" cy="56" r="3" fill="#e11d48" />
          <path d="M64 60 Q74 52 78 62 Q74 74 62 72 Z" fill="#fef08a" stroke="#0f172a" strokeWidth="3" />
          {/* Floating stars/heart */}
          <path d="M78 30 L80 35 L85 37 L80 39 L78 44 L76 39 L71 37 L76 35 Z" fill={accentHex} />
        </g>
      );

    case 'flex_cat':
      return (
        <g>
          {/* Headband */}
          <path
            d="M30 50 L24 24 L42 36 Q50 34 58 36 L76 24 L70 50 Q74 68 50 72 Q26 68 30 50 Z"
            fill="#fed7aa"
            stroke="#0f172a"
            strokeWidth="3.5"
          />
          <rect x="29" y="34" width="42" height="7" rx="3" fill="#ef4444" stroke="#0f172a" strokeWidth="2.5" />
          {/* Determined eyes */}
          <circle cx="41" cy="49" r="3.5" fill="#0f172a" />
          <circle cx="59" cy="49" r="3.5" fill="#0f172a" />
          <path d="M44 59 L50 56 L56 59" fill="none" stroke="#0f172a" strokeWidth="2.8" strokeLinecap="round" />
          {/* Flexed bicep arm */}
          <path
            d="M72 60 Q88 58 84 42 Q78 38 74 44 Q70 50 66 56 Z"
            fill="#fdba74"
            stroke="#0f172a"
            strokeWidth="3"
          />
        </g>
      );

    case 'cozy_king':
    default:
      return (
        <g>
          {/* Cozy aura circle + star sunglasses */}
          <circle cx="50" cy="50" r="24" fill="#bae6fd" stroke="#0f172a" strokeWidth="3.5" />
          <path d="M32 45 H68" stroke="#0f172a" strokeWidth="3" />
          <rect x="33" y="42" width="14" height="10" rx="3" fill="#0f172a" />
          <rect x="53" y="42" width="14" height="10" rx="3" fill="#0f172a" />
          <path d="M42 60 Q50 66 58 60" fill="none" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
          {/* Mini star badge */}
          <path d="M50 14 L53 22 L61 23 L55 28 L57 36 L50 32 L43 36 L45 28 L39 23 L47 22 Z" fill={accentHex} stroke="#0f172a" strokeWidth="2" />
        </g>
      );
  }
}

/**
 * Renders a TikTok/WhatsApp-style die-cut meme sticker card with crisp white
 * sticker outline, tilted character art, and bold caption ribbon.
 */
export function StickerArtwork({ sticker, size = 'md', className = '' }: StickerArtworkProps) {
  const dims =
    size === 'sm'
      ? 'w-28 px-2 py-2'
      : size === 'lg'
        ? 'w-48 px-3.5 py-3.5'
        : 'w-36 px-2.5 py-2.5';
  const svgSize = size === 'sm' ? 'h-14 w-14' : size === 'lg' ? 'h-24 w-24' : 'h-18 w-18';
  const titleText =
    size === 'sm' ? 'text-[11px]' : size === 'lg' ? 'text-sm' : 'text-xs';

  const isLegendary = sticker.rarity === 'legendary';
  const isTrending = sticker.rarity === 'trending';

  return (
    <div
      style={{
        transform: `rotate(${sticker.tiltDeg}deg)`,
        background: isLegendary
          ? `linear-gradient(145deg, ${sticker.bgHex}, #ca8a04)`
          : isTrending
            ? `linear-gradient(145deg, ${sticker.bgHex}, #0f172a)`
            : sticker.bgHex,
      }}
      className={`relative select-none rounded-[22px] border-[3px] border-white shadow-[0_10px_22px_rgba(0,0,0,0.45)] flex flex-col items-center gap-1.5 text-center ${dims} ${className}`}
    >
      {isLegendary && (
        <span className="absolute -top-2.5 -end-2 rounded-full border-2 border-white bg-amber-400 px-2 py-0.5 text-[9px] font-black text-slate-950 shadow-sm">
          100% أسطوري
        </span>
      )}
      {isTrending && (
        <span className="absolute -top-2 -end-2 rounded-full border-2 border-white bg-rose-500 px-1.5 py-0.5 text-[9px] font-black text-white shadow-sm">
          🔥 تريند
        </span>
      )}

      <svg
        viewBox="0 0 100 90"
        className={`${svgSize} drop-shadow-[0_3px_4px_rgba(0,0,0,0.35)] shrink-0`}
        aria-hidden="true"
      >
        {renderSceneSvg(sticker.scene, sticker.accentHex)}
      </svg>

      <div className="w-full rounded-xl border-2 border-white bg-slate-950/95 px-2 py-1 text-white shadow-sm">
        <div className={`${titleText} font-black leading-snug`}>{sticker.title}</div>
        {size !== 'sm' && (
          <div className="text-[10px] font-semibold text-amber-200/90 mt-0.5 leading-tight">
            {sticker.subtitle}
          </div>
        )}
      </div>
    </div>
  );
}
