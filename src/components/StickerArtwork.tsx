'use client';

import type { MemeStickerDef } from '@/lib/stickers';

export interface StickerArtworkProps {
  sticker: MemeStickerDef;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const INK = '#1b1233';

type Eyes = 'open' | 'happy' | 'wide' | 'closed' | 'shades' | 'wink';
type Mouth = 'smile' | 'grin' | 'o' | 'smirk' | 'flat';

function Face({ eyes, mouth, y = 50 }: { eyes: Eyes; mouth: Mouth; y?: number }) {
  const line = { fill: 'none', stroke: INK, strokeWidth: 3, strokeLinecap: 'round' as const };
  const eye = (x: number, side: 'l' | 'r') => {
    if (eyes === 'happy' || (eyes === 'wink' && side === 'r'))
      return <path d={`M${x - 5} ${y + 2} Q${x} ${y - 5} ${x + 5} ${y + 2}`} {...line} />;
    if (eyes === 'closed') return <path d={`M${x - 5} ${y} Q${x} ${y + 4} ${x + 5} ${y}`} {...line} />;
    const r = eyes === 'wide' ? 7 : 4.5;
    return (
      <>
        <circle cx={x} cy={y} r={r} fill={INK} />
        <circle cx={x + r / 3} cy={y - r / 3} r={r / 3} fill="#fff" />
      </>
    );
  };
  return (
    <g>
      {eyes === 'shades' ? (
        <path
          d={`M26 ${y - 6} H74 L71 ${y + 5} Q63 ${y + 9} 56 ${y + 3} L53 ${y - 2} H47 L44 ${y + 3} Q37 ${y + 9} 29 ${y + 5} Z`}
          fill={INK}
        />
      ) : (
        <>
          {eye(39, 'l')}
          {eye(61, 'r')}
        </>
      )}
      <ellipse cx="31" cy={y + 9} rx="4.5" ry="2.8" fill="#ff7aa8" opacity="0.65" />
      <ellipse cx="69" cy={y + 9} rx="4.5" ry="2.8" fill="#ff7aa8" opacity="0.65" />
      {mouth === 'smile' && <path d={`M43 ${y + 10} Q50 ${y + 17} 57 ${y + 10}`} {...line} />}
      {mouth === 'grin' && (
        <path d={`M41 ${y + 9} Q50 ${y + 24} 59 ${y + 9} Z`} fill="#ff5f7e" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      )}
      {mouth === 'o' && <ellipse cx="50" cy={y + 14} rx="4.5" ry="6" fill="#ff5f7e" stroke={INK} strokeWidth="2.5" />}
      {mouth === 'smirk' && <path d={`M43 ${y + 13} Q52 ${y + 17} 59 ${y + 9}`} {...line} />}
      {mouth === 'flat' && <path d={`M43 ${y + 13} H57`} {...line} />}
    </g>
  );
}

const outline = { stroke: INK, strokeWidth: 3.5, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

function Cat({ fur }: { fur: string }) {
  return (
    <>
      <path d="M22 54 L19 17 L39 29 Q50 25 61 29 L81 17 L78 54 Q80 80 50 80 Q20 80 22 54 Z" fill={fur} {...outline} />
      <path d="M25 27 L26 39 L34 32 Z M75 27 L74 39 L66 32 Z" fill="#ff9dbb" />
      <path d="M10 55 L23 57 M11 65 L23 63 M90 55 L77 57 M89 65 L77 63" stroke={INK} strokeWidth="2" strokeLinecap="round" />
    </>
  );
}

const sparkle = (x: number, y: number, fill: string) => (
  <path d={`M${x} ${y - 8} Q${x + 1} ${y - 1} ${x + 8} ${y} Q${x + 1} ${y + 1} ${x} ${y + 8} Q${x - 1} ${y + 1} ${x - 8} ${y} Q${x - 1} ${y - 1} ${x} ${y - 8} Z`} fill={fill} />
);

function renderSceneSvg(scene: MemeStickerDef['scene'], accentHex: string) {
  switch (scene) {
    case 'flex_cat':
      return (
        <g>
          <Cat fur="#ffb45e" />
          <path d="M24 38 Q50 30 76 38 L76 45 Q50 37 24 45 Z" fill="#ff4d6d" {...outline} strokeWidth="2.5" />
          <Face eyes="open" mouth="smirk" y={54} />
          <path d="M72 82 Q95 80 92 60 Q84 53 80 62 Q80 70 68 72 Z" fill="#ffb45e" {...outline} />
        </g>
      );
    case 'shocked_cat':
      return (
        <g>
          <Cat fur="#f4f1ff" />
          <Face eyes="wide" mouth="o" />
          <path d="M6 24 L15 31 M94 24 L85 31 M50 8 V18" stroke={accentHex} strokeWidth="4" strokeLinecap="round" />
        </g>
      );
    case 'thug_cat':
      return (
        <g>
          <Cat fur="#8f86b8" />
          <Face eyes="shades" mouth="smirk" />
          <path d="M34 76 Q50 90 66 76" fill="none" stroke="#ffc24b" strokeWidth="4" />
          {sparkle(87, 22, accentHex)}
        </g>
      );
    case 'detective_cat':
      return (
        <g>
          <Cat fur="#ffd9a0" />
          <Face eyes="open" mouth="flat" />
          <circle cx="62" cy="50" r="13" fill="#bfe9ff" fillOpacity="0.45" stroke={INK} strokeWidth="4" />
          <path d="M71 60 L86 78" stroke="#a5651f" strokeWidth="7" strokeLinecap="round" />
        </g>
      );
    case 'tea_cup':
      return (
        <g>
          <path d="M37 22 Q31 14 39 6 M51 22 Q45 14 53 6 M65 22 Q59 14 67 6" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M72 42 Q92 42 86 58 Q82 66 68 66" fill="none" stroke={INK} strokeWidth="5" />
          <path d="M26 28 H74 L68 78 Q50 86 32 78 Z" fill="#ffe9c2" {...outline} />
          <path d="M29 38 H71 L66 75 Q50 81 34 75 Z" fill="#d9822b" />
          <ellipse cx="46" cy="38" rx="9" ry="4" transform="rotate(-16 46 38)" fill="#39d98a" stroke={INK} strokeWidth="2" />
          <Face eyes="happy" mouth="smile" y={54} />
        </g>
      );
    case 'cool_frog':
      return (
        <g>
          <circle cx="33" cy="31" r="14" fill="#5ee08a" {...outline} />
          <circle cx="67" cy="31" r="14" fill="#5ee08a" {...outline} />
          <ellipse cx="50" cy="57" rx="35" ry="27" fill="#5ee08a" {...outline} />
          <Face eyes="shades" mouth="smile" y={45} />
        </g>
      );
    case 'brain_glow':
      return (
        <g>
          <circle cx="50" cy="48" r="40" fill={accentHex} opacity="0.28" />
          <path d="M30 74 Q12 72 17 56 Q8 40 25 34 Q27 17 46 22 Q56 11 68 22 Q85 20 82 39 Q96 50 83 61 Q86 76 69 74 Q52 85 30 74 Z" fill="#ff9dc4" {...outline} />
          <path d="M34 30 Q42 36 36 42 M62 27 Q56 34 66 38" fill="none" stroke="#d8578a" strokeWidth="3" strokeLinecap="round" />
          <Face eyes="wink" mouth="grin" />
          {sparkle(12, 20, '#fff')}
          {sparkle(89, 16, '#fff')}
        </g>
      );
    case 'cozy_king':
      return (
        <g>
          <circle cx="50" cy="54" r="28" fill="#ffd9a0" {...outline} />
          <path d="M27 33 L24 10 L39 21 L50 6 L61 21 L76 10 L73 33 Z" fill="#ffc24b" {...outline} />
          <Face eyes="closed" mouth="smile" />
          <path d="M16 70 Q50 92 84 70 L88 86 H12 Z" fill="#7c5cff" {...outline} />
        </g>
      );
    case 'chef_kiss':
      return (
        <g>
          <circle cx="50" cy="58" r="26" fill="#ffd9a0" {...outline} />
          <path d="M30 38 Q14 30 24 18 Q32 9 40 16 Q50 2 60 16 Q68 9 76 18 Q86 30 70 38 Z" fill="#fff" {...outline} />
          <Face eyes="happy" mouth="o" />
          <path d="M80 66 C76 58 66 64 80 76 C94 64 84 58 80 66 Z" fill="#ff4d6d" />
        </g>
      );
    case 'flame_rocket':
      return (
        <g>
          <path d="M37 68 Q50 96 63 68 Z" fill="#ff7a2f" {...outline} />
          <path d="M31 54 L16 74 L35 70 Z M69 54 L84 74 L65 70 Z" fill="#ff4d6d" {...outline} />
          <path d="M50 4 Q78 28 66 72 H34 Q22 28 50 4 Z" fill="#f4f1ff" {...outline} />
          <Face eyes="open" mouth="grin" y={36} />
          {sparkle(14, 24, accentHex)}
        </g>
      );
    case 'sigma_moai':
      return (
        <g>
          <path d="M28 10 H72 L78 78 Q50 90 22 78 Z" fill="#b9b4cc" {...outline} />
          <path d="M28 32 H72" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <path d="M34 43 H44 M56 43 H66 M50 36 L45 62 H55 Z M39 72 H61" fill="#a39dba" stroke={INK} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          {sparkle(87, 20, accentHex)}
        </g>
      );
    case 'trophy_crown':
    default:
      return (
        <g>
          <path d="M28 24 Q8 22 14 38 Q18 48 32 46 M72 24 Q92 22 86 38 Q82 48 68 46" fill="none" stroke={INK} strokeWidth="5" />
          <path d="M26 16 H74 Q74 58 50 62 Q26 58 26 16 Z" fill="#ffc24b" {...outline} />
          <path d="M44 62 H56 L60 76 H40 Z M30 76 H70 V86 H30 Z" fill="#e59a1f" {...outline} />
          <Face eyes="happy" mouth="grin" y={30} />
          {sparkle(88, 66, '#fff')}
          {sparkle(11, 64, accentHex)}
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
      className={`sticker-card relative select-none rounded-[22px] border-[3px] border-white shadow-[0_10px_22px_rgba(0,0,0,0.45)] flex flex-col items-center gap-1.5 text-center ${dims} ${className}`}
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
