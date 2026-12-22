// Where a board background sits inside the board area, for the CSS background and for
// the effects drawn on top of it (easter eggs, rising files), so both always agree.
//
// Wide screens: background-size cover, centered. Upright phones show only about a third
// of a wide picture that way, so there each picture gets either a better focus point or
// a tall phone copy (src/assets/backgrounds-phone/, made by scripts/phone-backgrounds.py)
// that shows more of the art. The original pictures are never changed.

/** Must match the media query on .board-custom-bg in index.css. */
export const PHONE_BACKGROUND_QUERY = '(max-width: 639px) and (orientation: portrait)';

interface PhoneFrame {
  /** background-position, as fractions (0 = left/top, 1 = right/bottom). */
  posX: number;
  posY: number;
  /** Tall phone copy: its size, and where the original's top-left corner and scale land in it. */
  tall?: { width: number; height: number; x: number; y: number; scale: number };
}

const TALL = { width: 1080, height: 2160 };
const tall = (x: number, y: number, scale: number): PhoneFrame => ({ posX: 0.5, posY: 0.7, tall: { ...TALL, x, y, scale } });
const focus = (posX: number): PhoneFrame => ({ posX, posY: 0.5 });

/** By file name without extension. Pictures not listed look right centered. */
const PHONE_FRAMES: Record<string, PhoneFrame> = {
  // Numbers printed by scripts/phone-backgrounds.py
  'ap-net_lightning-title': tall(0, 1307, 0.5625),
  'ap-sec_neon-sign': tall(-22.5, 1296, 0.58568),
  gta_elcamino: tall(-502.6, 969, 0.96948),
  'ap-csp_cadence_bg': tall(-486, 1000, 0.9375),
  ecs_cadence_bg: tall(-498.7, 861, 1.08216),
  'cadence_card-lanes': tall(-55.9, 969, 0.72727),
  'ap-csp_coding-lab': focus(0.65),
  'ap-csp_server-racks': focus(0.97),
  'ap-net_glass-racks': focus(0.79),
  'ap-sec_lock-vault': focus(0.56),
  'ap-sec_soc-wall': focus(0.82),
  'ap-sec_rain-racks': focus(0.29),
};

const PHONE_URLS = import.meta.glob('/src/assets/backgrounds-phone/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

/** Only Cadence's own pictures: an outside image may share a file name by chance. */
function phoneFrame(url: string): { stem: string; frame: PhoneFrame } | null {
  const m = /\/src\/assets\/backgrounds\/([a-zA-Z0-9_\-.]+)\.webp(?:[?#].*)?$/.exec(url);
  const frame = m ? PHONE_FRAMES[m[1]] : undefined;
  return m && frame ? { stem: m[1], frame } : null;
}

/** CSS variables .board-custom-bg uses on phones; empty when centered is right. */
export function phoneBackgroundVars(url: string): Record<string, string> {
  const hit = phoneFrame(url);
  if (!hit) return {};
  const { stem, frame } = hit;
  const vars: Record<string, string> = { '--board-bg-phone-position': `${frame.posX * 100}% ${frame.posY * 100}%` };
  const tallUrl = frame.tall ? PHONE_URLS[`/src/assets/backgrounds-phone/${stem}.webp`] : undefined;
  if (tallUrl) vars['--board-bg-phone-image'] = `url("${tallUrl}")`;
  return vars;
}

export interface BackgroundPlacement {
  /** Board-area pixels per original picture pixel. */
  scale: number;
  /** Where the original picture's top-left corner lands. */
  ox: number;
  oy: number;
}

/** Where the original picture (imgW x imgH) lands in a boxW x boxH board area. */
export function placeBackground(url: string, imgW: number, imgH: number, boxW: number, boxH: number): BackgroundPlacement {
  const hit = window.matchMedia?.(PHONE_BACKGROUND_QUERY).matches ? phoneFrame(url) : null;
  const posX = hit?.frame.posX ?? 0.5;
  const posY = hit?.frame.posY ?? 0.5;
  const t = hit?.frame.tall;
  const w = t?.width ?? imgW;
  const h = t?.height ?? imgH;
  // Same math as background-size: cover with a percentage background-position.
  const s = Math.max(boxW / w, boxH / h);
  const left = (boxW - w * s) * posX;
  const top = (boxH - h * s) * posY;
  return t ? { scale: s * t.scale, ox: left + t.x * s, oy: top + t.y * s } : { scale: s, ox: left, oy: top };
}
