// Canvas scenes for board animations (Theme > Animation). Each scene draws on two
// canvases pinned to the board area: `back` sits behind the columns and `front`
// sits over them (only the fog uses it, for a thin ground layer). Canvases run at
// half resolution; W and H are in canvas pixels.

import { placeBackground } from './backgroundPlacement';
import type { BoardAnimationIntensity } from '../types/kanban';

export type Rgb = [number, number, number];

export interface Scene {
  resize: (w: number, h: number) => void;
  step: (dt: number, t: number) => void;
  draw: (back: CanvasRenderingContext2D, front: CanvasRenderingContext2D) => void;
  /** Seconds to simulate before the first frame, so the board doesn't start empty. */
  prewarm: number;
  usesFront: boolean;
}

export function hexToRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [236, 72, 153];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rand(a: number, b: number) {
  return a + Math.random() * (b - a);
}

function smoothstep(e0: number, e1: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function lighten([r, g, b]: Rgb, k: number): Rgb {
  return [Math.round(r + (255 - r) * k), Math.round(g + (255 - g) * k), Math.round(b + (255 - b) * k)];
}

function rgba([r, g, b]: Rgb, a: number) {
  return `rgba(${r},${g},${b},${a})`;
}

function glowSprite(rgb: Rgb, size = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const hi = lighten(rgb, 0.6);
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, rgba(hi, 1));
    g.addColorStop(0.18, rgba(rgb, 0.85));
    g.addColorStop(0.5, rgba(rgb, 0.22));
    g.addColorStop(1, rgba(rgb, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return c;
}

// ---------------------------------------------------------------------------
// Billowing fog, modelled on filmed theatrical smoke (milo 2026-12-20):
// - Smoke is clumps of small round lobes (cauliflower), bright on top and darker
//   underneath, not soft round blobs.
// - It surges out of an unseen source well past each lower side (20% off
//   screen), so only the end of the push shows; lobes slow down hard, keep
//   swelling as they slow, and roll the way they travel.
// - It hugs the floor: lobes settle onto it and pile up as they grow.
// - It dissolves by losing its lumps: lobes melt into wide, faint haze while
//   thin wisps peel off their tops and drift away.
// - Now and then a billow blooms up near the edge, mushrooms, and melts fast.
// Tall parts are gone well before mid-screen; the low haze stops at about 40 to
// 45% from each side, so the two sides never meet.
// ---------------------------------------------------------------------------

const FOG = {
  light: { rate: 2.4, sheets: 0.8, alpha: 0.6, max: 150, poof: [9, 14] },
  medium: { rate: 3.6, sheets: 1.2, alpha: 0.85, max: 210, poof: [7, 11] },
  heavy: { rate: 5.2, sheets: 1.7, alpha: 1.05, max: 280, poof: [5, 8] },
} as const;

/** How far past each side (share of width) the unseen source sits. */
const FOG_SOURCE_OFFSET = 0.2;

type FogKind = 'lobe' | 'haze' | 'sheet' | 'wisp';

interface Puff {
  kind: FogKind;
  front: boolean;
  dir: 1 | -1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Horizontal drag per second: big for the surge, small for haze. */
  drag: number;
  r0: number;
  rMax: number;
  /** Seconds for the swell to slow (r eases from r0 toward rMax). */
  swell: number;
  r: number;
  age: number;
  life: number;
  alpha: number;
  rot: number;
  spin: number;
  sprite: number;
  wobble: number;
  /** Seconds until this lobe may shed its next wisp. */
  shed: number;
}

function darken([r, g, b]: Rgb, k: number): Rgb {
  return [Math.round(r * (1 - k)), Math.round(g * (1 - k)), Math.round(b * (1 - k))];
}

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return [c, c.getContext('2d')];
}

/** Soften a sprite by shrinking and re-growing it (a blur that works everywhere). */
function soften(src: HTMLCanvasElement, factor: number): HTMLCanvasElement {
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(src.width / factor));
  small.height = Math.max(1, Math.round(src.height / factor));
  const sctx = small.getContext('2d');
  const [out, octx] = canvas(src.width);
  if (!sctx || !octx) return src;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(src, 0, 0, small.width, small.height);
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(small, 0, 0, out.width, out.height);
  return out;
}

/** Lumpy clumps: many small lobes, lit from above, shadowed underneath. */
function lobeSprites(rgb: Rgb): HTMLCanvasElement[] {
  const hi = lighten(rgb, 0.6);
  const lo = darken(rgb, 0.55);
  const out: HTMLCanvasElement[] = [];
  for (let v = 0; v < 6; v += 1) {
    const size = 128;
    const [c, ctx] = canvas(size);
    if (!ctx) continue;
    const lobes: [number, number, number][] = [];
    const n = 7 + v;
    for (let i = 0; i < n; i += 1) {
      // A mound: wide at the bottom, a few lobes stacked on top.
      const u = Math.random();
      const cy = size * (0.72 - u * 0.42);
      const spread = size * (0.36 - u * 0.2);
      const cx = size / 2 + rand(-spread, spread);
      const rad = size * rand(0.17, 0.27) * (1 - u * 0.25);
      lobes.push([cx, cy, rad]);
    }
    // Lower lobes first, so the upper ones overlap them and show lumpy edges.
    lobes.sort((a, b) => b[1] - a[1]);
    for (const [cx, cy, rad] of lobes) {
      const g = ctx.createRadialGradient(cx - rad * 0.15, cy - rad * 0.45, rad * 0.05, cx, cy, rad);
      g.addColorStop(0, rgba(hi, 0.5));
      g.addColorStop(0.45, rgba(rgb, 0.42));
      g.addColorStop(0.78, rgba(lo, 0.22));
      g.addColorStop(1, rgba(lo, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    // Shade the underside of the whole clump.
    ctx.globalCompositeOperation = 'source-atop';
    const shade = ctx.createLinearGradient(0, size * 0.35, 0, size * 0.9);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
    out.push(soften(c, 2.5));
  }
  return out;
}

/** Wide, faint haze: what a lobe melts into. */
function hazeSprites(rgb: Rgb): HTMLCanvasElement[] {
  const out: HTMLCanvasElement[] = [];
  for (let v = 0; v < 3; v += 1) {
    const size = 128;
    const [c, ctx] = canvas(size);
    if (!ctx) continue;
    for (let i = 0; i < 5; i += 1) {
      const cx = size / 2 + rand(-18, 18);
      const cy = size / 2 + rand(-10, 10);
      const rad = rand(34, 60);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, rgba(rgb, 0.2));
      g.addColorStop(0.6, rgba(rgb, 0.07));
      g.addColorStop(1, rgba(rgb, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    out.push(c);
  }
  return out;
}

export function createFogScene(
  rgb: Rgb,
  intensity: BoardAnimationIntensity,
  sourceOffset: number = FOG_SOURCE_OFFSET,
): Scene {
  const cfg = FOG[intensity];
  const lobeImgs = lobeSprites(rgb);
  const hazeImgs = hazeSprites(rgb);
  let W = 1;
  let H = 1;
  const puffs: Puff[] = [];
  const debt = { lobe: [0, 0], sheet: [0, 0] };
  const nextPoof = [rand(2, 5), rand(4, 8)];

  const edgeX = (side: 0 | 1, inward: number) => (side === 0 ? W * inward : W * (1 - inward));

  const add = (p: Omit<Puff, 'r' | 'age' | 'rot' | 'wobble' | 'shed'> & Partial<Puff>) => {
    if (puffs.length >= cfg.max) return;
    puffs.push({ r: p.r0, age: 0, rot: rand(0, Math.PI * 2), wobble: rand(0, Math.PI * 2), shed: rand(0.5, 2), ...p });
  };

  /** The main bank: lobes surge in from the far source, slow, swell and settle. */
  const spawnLobe = (side: 0 | 1) => {
    const dir: 1 | -1 = side === 0 ? 1 : -1;
    const r0 = H * rand(0.05, 0.09);
    const high = Math.random() ** 2; // most lobes ride low
    add({
      kind: 'lobe',
      front: false,
      dir,
      x: edgeX(side, -(sourceOffset + rand(0, 0.06))),
      y: H * (0.99 - high * 0.2),
      vx: dir * W * rand(0.15, 0.24),
      vy: 0,
      drag: rand(0.3, 0.42),
      r0,
      rMax: r0 * rand(2.2, 3.3),
      swell: rand(2, 3.5),
      life: rand(9, 14),
      alpha: rand(0.55, 0.85) * cfg.alpha,
      spin: 0,
      sprite: Math.floor(rand(0, lobeImgs.length)),
    });
  };

  /** Low, flat haze that spreads along the floor ahead of the bank. */
  const spawnSheet = (side: 0 | 1, front: boolean) => {
    const dir: 1 | -1 = side === 0 ? 1 : -1;
    add({
      kind: 'sheet',
      front,
      dir,
      x: edgeX(side, -rand(0.02, 0.1)),
      y: H * rand(0.96, 1.02),
      vx: dir * W * rand(0.05, 0.085),
      vy: 0,
      drag: 0.08,
      r0: H * rand(0.08, 0.13),
      rMax: H * rand(0.16, 0.22),
      swell: 6,
      life: rand(12, 17),
      alpha: (front ? rand(0.14, 0.22) : rand(0.3, 0.45)) * cfg.alpha,
      spin: 0,
      sprite: Math.floor(rand(0, hazeImgs.length)),
    });
  };

  /** A billow that blooms up near the edge, mushrooms, and melts fast. */
  const spawnPoof = (side: 0 | 1) => {
    const dir: 1 | -1 = side === 0 ? 1 : -1;
    const x0 = edgeX(side, rand(0.0, 0.08));
    const count = Math.floor(rand(7, 11));
    for (let i = 0; i < count; i += 1) {
      const r0 = H * rand(0.03, 0.05);
      add({
        kind: 'lobe',
        front: false,
        dir,
        x: x0 + rand(-0.04, 0.04) * W,
        y: H * rand(0.94, 1.0),
        vx: dir * W * rand(0.01, 0.05),
        vy: -H * rand(0.05, 0.13) * (i < 3 ? 1.4 : 1),
        drag: rand(0.5, 0.8),
        r0,
        rMax: r0 * rand(3, 4.5),
        swell: rand(1, 1.6),
        life: rand(3.5, 5.5),
        alpha: rand(0.6, 0.9) * cfg.alpha,
        spin: 0,
        sprite: Math.floor(rand(0, lobeImgs.length)),
      });
    }
  };

  return {
    prewarm: 16,
    usesFront: true,
    resize(w, h) {
      W = w;
      H = h;
    },
    step(dt, t) {
      for (const side of [0, 1] as const) {
        // Surges: the source pushes harder, then eases, at its own rhythm per side.
        const surge = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 0.37 + side * 2.3 + Math.sin(t * 0.11 + side) * 1.7));
        debt.lobe[side] += cfg.rate * surge * dt;
        debt.sheet[side] += cfg.sheets * dt;
        while (debt.lobe[side] >= 1) {
          debt.lobe[side] -= 1;
          spawnLobe(side);
        }
        while (debt.sheet[side] >= 1) {
          debt.sheet[side] -= 1;
          spawnSheet(side, Math.random() < 0.35);
        }
        nextPoof[side] -= dt;
        if (nextPoof[side] <= 0) {
          nextPoof[side] = rand(cfg.poof[0], cfg.poof[1]);
          spawnPoof(side);
        }
      }

      const floor = H * 1.0;
      for (let i = puffs.length - 1; i >= 0; i -= 1) {
        const p = puffs[i];
        p.age += dt;
        // A slow swirl field nudges everything a little, so no two paths match.
        const sx = p.x / W;
        const sy = p.y / H;
        const swirl =
          Math.sin(sx * 5.1 + t * 0.31 + p.wobble) * 0.6 +
          Math.sin(sy * 7.3 - t * 0.27 + p.wobble * 1.7) * 0.5 +
          Math.sin((sx + sy) * 3.7 + t * 0.19) * 0.4;
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy *= Math.exp(-(p.kind === 'lobe' ? 0.9 : 0.5) * dt);
        // Swell fast while the push is fresh, then slower and slower.
        p.r = p.r0 + (p.rMax - p.r0) * (1 - Math.exp(-p.age / p.swell));
        if (p.kind === 'lobe') {
          // Heavy smoke settles so its base rests on the floor; growing lobes pile up.
          const rest = floor - p.r * 0.5;
          if (p.vy >= 0 || p.y > rest) p.y += (rest - p.y) * (1 - Math.exp(-0.9 * dt));
          // Rolls the way it travels: the top turns forward.
          p.rot += (p.vx / Math.max(1, p.r)) * 0.6 * dt;
          // Wisps peel off the top while the lobe is still dense.
          p.shed -= dt;
          if (p.shed <= 0 && p.age < p.life * 0.7 && Math.random() < 0.5) {
            p.shed = rand(1.2, 3);
            add({
              kind: 'wisp',
              front: false,
              dir: p.dir,
              x: p.x + rand(-0.3, 0.3) * p.r,
              y: p.y - p.r * 0.7,
              vx: p.vx * 0.5 + p.dir * W * rand(0.005, 0.02),
              vy: -H * rand(0.01, 0.03),
              drag: 0.2,
              r0: p.r * 0.7,
              rMax: p.r * 1.2,
              swell: 2,
              life: rand(2.5, 4),
              alpha: rand(0.5, 0.8) * cfg.alpha,
              spin: rand(-0.4, 0.4),
              sprite: Math.floor(rand(0, hazeImgs.length)),
            });
          } else if (p.shed <= 0) {
            p.shed = rand(1.2, 3);
          }
        } else {
          p.rot += p.spin * dt;
        }
        p.x += (p.vx + Math.cos(swirl * 2.2) * W * 0.004) * dt;
        p.y += (p.vy + Math.sin(swirl * 2.2) * H * 0.006) * dt;
        const inward = p.dir === 1 ? p.x / W : (W - p.x) / W;
        if (p.age > p.life || inward > 0.5) puffs.splice(i, 1);
      }
    },
    draw(bctx, fctx) {
      // The unseen source: a dim glow just past each lower side.
      for (const cx of [-W * (0.04 + sourceOffset * 0.4), W * (1.04 + sourceOffset * 0.4)]) {
        const rad = Math.max(W, H) * 0.3;
        const grad = bctx.createRadialGradient(cx, H * 1.02, 0, cx, H * 1.02, rad);
        grad.addColorStop(0, rgba(rgb, 0.35 * cfg.alpha));
        grad.addColorStop(0.5, rgba(rgb, 0.1 * cfg.alpha));
        grad.addColorStop(1, rgba(rgb, 0));
        bctx.fillStyle = grad;
        bctx.fillRect(0, 0, W, H);
      }
      // Higher puffs first, so the low, dense ones sit in front.
      const order = puffs.slice().sort((a, b) => a.y - b.y);
      for (const p of order) {
        const inward = p.dir === 1 ? p.x / W : (W - p.x) / W;
        // Tall parts give out well before mid-screen; low haze may reach ~42%.
        const height = (H - p.y) / H;
        const reach = 0.43 - 0.2 * smoothstep(0.08, 0.3, height);
        const travel = 1 - smoothstep(reach * 0.5, reach, inward);
        const fadeIn = smoothstep(0, p.kind === 'wisp' ? 0.4 : 1, p.age);
        const life = p.age / p.life;
        const ctx = p.front ? fctx : bctx;
        if (p.kind === 'lobe') {
          // Dissolve: the lumps fade out while the same smoke spreads as haze.
          const melt = smoothstep(0.35, 0.9, life);
          const gone = 1 - smoothstep(0.75, 1, life);
          const a = p.alpha * fadeIn * travel * gone;
          if (a <= 0.004) continue;
          ctx.save();
          ctx.translate(p.x, p.y);
          const lump = a * (1 - melt);
          if (lump > 0.004) {
            ctx.globalAlpha = Math.min(1, lump);
            ctx.save();
            if (p.dir === -1) ctx.scale(-1, 1);
            ctx.rotate(Math.sin(p.rot) * 0.25);
            ctx.drawImage(lobeImgs[p.sprite], -p.r, -p.r * 1.1, p.r * 2, p.r * 2);
            ctx.restore();
          }
          const haze = a * melt * 0.7;
          if (haze > 0.004) {
            const hr = p.r * (1.3 + melt * 0.8);
            ctx.globalAlpha = Math.min(1, haze);
            ctx.scale(1.4, 0.8);
            ctx.drawImage(hazeImgs[p.sprite % hazeImgs.length], -hr, -hr, hr * 2, hr * 2);
          }
          ctx.restore();
        } else if (p.kind === 'sheet') {
          const a = p.alpha * fadeIn * travel * (1 - smoothstep(0.6, 1, life));
          if (a <= 0.004) continue;
          ctx.globalAlpha = Math.min(1, a);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.scale(2.8, 0.36);
          ctx.drawImage(hazeImgs[p.sprite], -p.r, -p.r, p.r * 2, p.r * 2);
          ctx.restore();
        } else {
          const a = p.alpha * fadeIn * travel * (1 - smoothstep(0.3, 1, life));
          if (a <= 0.004) continue;
          ctx.globalAlpha = Math.min(1, a);
          ctx.save();
          ctx.translate(p.x, p.y);
          // A thin curl of haze, leaning the way it drifts and stretching as it rises.
          ctx.rotate(p.dir * (0.35 + Math.sin(p.rot) * 0.3));
          ctx.scale(0.45, 1.2 + life * 0.6);
          ctx.drawImage(hazeImgs[p.sprite], -p.r, -p.r, p.r * 2, p.r * 2);
          ctx.restore();
        }
      }
      bctx.globalAlpha = 1;
      fctx.globalAlpha = 1;
    },
  };
}

// ---------------------------------------------------------------------------
// Rain on glass: faint rain falls far behind; drops bead up on the glass, grow,
// and now and then run down it, leaving a trail of little beads that dry off.
// ---------------------------------------------------------------------------

const RAIN = {
  light: { streaks: 60, beads: 9, maxDrops: 180, alpha: 0.75 },
  medium: { streaks: 110, beads: 15, maxDrops: 280, alpha: 0.9 },
  heavy: { streaks: 180, beads: 24, maxDrops: 420, alpha: 1 },
} as const;

interface Streak {
  x: number;
  y: number;
  len: number;
  speed: number;
  a: number;
}

interface Drop {
  x: number;
  y: number;
  r: number;
  vy: number;
  sliding: boolean;
  /** Seconds left before a still drop may start to run. */
  wait: number;
  age: number;
  life: number;
  trailT: number;
  wiggle: number;
}

function dropSprite(rgb: Rgb): HTMLCanvasElement {
  // A bead of water: clear body with a soft accent rim, a dark lower edge and a
  // bright highlight, like a lens catching the light behind it.
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const hi = lighten(rgb, 0.7);
  const mid = size / 2;
  const body = ctx.createRadialGradient(mid, mid - 6, 2, mid, mid, mid - 2);
  body.addColorStop(0, rgba(hi, 0.3));
  body.addColorStop(0.65, rgba(rgb, 0.35));
  body.addColorStop(0.9, rgba(hi, 0.9));
  body.addColorStop(1, rgba(rgb, 0));
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(mid, mid, mid - 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.arc(mid, mid + 4, mid - 8, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.stroke();
  const shine = ctx.createRadialGradient(mid - 8, mid - 9, 0, mid - 8, mid - 9, 9);
  shine.addColorStop(0, 'rgba(255,255,255,0.95)');
  shine.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = shine;
  ctx.beginPath();
  ctx.arc(mid - 8, mid - 9, 9, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

export function createRainScene(rgb: Rgb, intensity: BoardAnimationIntensity): Scene {
  const cfg = RAIN[intensity];
  const sprite = dropSprite(rgb);
  const streakColor = lighten(rgb, 0.55);
  let W = 1;
  let H = 1;
  const streaks: Streak[] = [];
  const drops: Drop[] = [];
  let beadDebt = 0;

  const newStreak = (anywhere: boolean): Streak => ({
    x: rand(-0.1, 1.05) * W,
    y: anywhere ? rand(-0.2, 1) * H : rand(-0.3, -0.05) * H,
    len: H * rand(0.05, 0.12),
    speed: H * rand(0.9, 1.5),
    a: rand(0.12, 0.3) * cfg.alpha,
  });

  const addDrop = (x: number, y: number, r: number, sliding = false): Drop => {
    const d: Drop = {
      x,
      y,
      r,
      vy: 0,
      sliding,
      wait: rand(2, 14),
      age: 0,
      life: rand(10, 30),
      trailT: 0,
      wiggle: rand(0, Math.PI * 2),
    };
    drops.push(d);
    return d;
  };

  return {
    prewarm: 12,
    usesFront: false,
    resize(w, h) {
      W = w;
      H = h;
      streaks.length = 0;
      for (let i = 0; i < cfg.streaks; i += 1) streaks.push(newStreak(true));
    },
    step(dt, t) {
      for (let i = 0; i < streaks.length; i += 1) {
        const s = streaks[i];
        s.y += s.speed * dt;
        s.x += s.speed * 0.12 * dt;
        if (s.y > H * 1.05) streaks[i] = newStreak(false);
      }

      beadDebt += cfg.beads * dt;
      while (beadDebt >= 1) {
        beadDebt -= 1;
        if (drops.length < cfg.maxDrops) {
          const r = Math.random() < 0.8 ? rand(1.6, 3.4) : rand(4, 7);
          addDrop(rand(0, W), rand(-0.02, 0.95) * H, r);
        }
      }

      for (let i = drops.length - 1; i >= 0; i -= 1) {
        const d = drops[i];
        d.age += dt;
        if (!d.sliding) {
          d.r = Math.min(8, d.r + dt * 0.08); // beads slowly gather water
          d.wait -= dt;
          if (d.r > 3.5 && d.wait <= 0 && Math.random() < dt * 0.4) {
            d.sliding = true;
            d.vy = H * rand(0.02, 0.05);
          }
          if (d.age > d.life) {
            drops.splice(i, 1);
            continue;
          }
        } else {
          // A running drop speeds up, stalls now and then, and wanders a little.
          d.vy += H * 0.06 * dt * (Math.sin(t * 3 + d.wiggle) > 0.7 ? -1.2 : 1);
          d.vy = Math.max(H * 0.01, Math.min(H * 0.35, d.vy));
          d.y += d.vy * dt;
          d.x += Math.sin(t * 2.2 + d.wiggle) * 6 * dt;
          d.r = Math.max(2.2, d.r - dt * 0.15);
          d.trailT += dt;
          if (d.trailT > 0.07 && drops.length < cfg.maxDrops + 60) {
            d.trailT = 0;
            const bead = addDrop(d.x + rand(-1, 1), d.y - d.r * 1.2, rand(0.6, 1.3));
            bead.life = rand(2, 5);
            bead.wait = 999;
          }
          // Running drops swallow the beads in their path.
          for (let j = drops.length - 1; j >= 0; j -= 1) {
            const o = drops[j];
            if (o === d || o.sliding) continue;
            if (o.y > d.y && o.y - d.y < d.r * 2 && Math.abs(o.x - d.x) < d.r + o.r && o.r > 1.4) {
              d.r = Math.min(7, d.r + o.r * 0.3);
              drops.splice(j, 1);
              if (j < i) i -= 1;
            }
          }
          if (d.y - d.r > H) {
            drops.splice(i, 1);
          }
        }
      }
    },
    draw(bctx) {
      bctx.lineCap = 'round';
      bctx.lineWidth = 1;
      for (const s of streaks) {
        bctx.strokeStyle = rgba(streakColor, s.a);
        bctx.beginPath();
        bctx.moveTo(s.x, s.y);
        bctx.lineTo(s.x - s.len * 0.12, s.y - s.len);
        bctx.stroke();
      }
      for (const d of drops) {
        const fadeIn = smoothstep(0, 0.6, d.age);
        const fadeOut = d.sliding ? 1 : 1 - smoothstep(d.life - 2, d.life, d.age);
        const a = fadeIn * fadeOut * cfg.alpha;
        if (a <= 0.01) continue;
        bctx.globalAlpha = a;
        const w = d.r * 2;
        const h = d.sliding ? d.r * 2.5 : d.r * 2;
        bctx.drawImage(sprite, d.x - d.r, d.y - h / 2, w, h);
      }
      bctx.globalAlpha = 1;
    },
  };
}

// ---------------------------------------------------------------------------
// Data packets: a faint network map behind the board. Packets (glowing dots
// with a short tail) hop from node to node, nodes ping when one arrives, and a
// few links carry marching dashes like the map on parallax-labs.org.
// ---------------------------------------------------------------------------

const PACKETS = {
  light: { packets: 9, flows: 3, alpha: 0.75 },
  medium: { packets: 16, flows: 5, alpha: 0.9 },
  heavy: { packets: 28, flows: 8, alpha: 1 },
} as const;

interface NetNode {
  x: number;
  y: number;
  links: number[];
  ping: number;
}

interface Packet {
  from: number;
  to: number;
  p: number;
  speed: number;
  hops: number;
}

export function createPacketsScene(rgb: Rgb, intensity: BoardAnimationIntensity): Scene {
  const cfg = PACKETS[intensity];
  const glow = glowSprite(rgb);
  const hi = lighten(rgb, 0.5);
  let W = 1;
  let H = 1;
  let nodes: NetNode[] = [];
  let edges: Array<[number, number]> = [];
  let flows: number[] = [];
  let staticLayer: HTMLCanvasElement | null = null;
  const packets: Packet[] = [];
  let dashOffset = 0;

  const build = () => {
    nodes = [];
    edges = [];
    const spacing = Math.max(90, Math.min(W, H) / 3.2);
    const cols = Math.max(3, Math.round(W / spacing));
    const rows = Math.max(2, Math.round(H / spacing));
    for (let r = 0; r <= rows; r += 1) {
      for (let c = 0; c <= cols; c += 1) {
        if (Math.random() < 0.18) continue; // gaps keep it from looking like a grid
        nodes.push({
          x: ((c + rand(-0.32, 0.32)) / cols) * W,
          y: ((r + rand(-0.32, 0.32)) / rows) * H,
          links: [],
          ping: 0,
        });
      }
    }
    const seen = new Set<string>();
    nodes.forEach((n, i) => {
      const near = nodes
        .map((o, j) => ({ j, d: (o.x - n.x) ** 2 + (o.y - n.y) ** 2 }))
        .filter((o) => o.j !== i)
        .sort((a, b) => a.d - b.d)
        .slice(0, Math.random() < 0.4 ? 3 : 2);
      for (const { j } of near) {
        const key = i < j ? `${i}-${j}` : `${j}-${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push([i, j]);
        n.links.push(j);
        nodes[j].links.push(i);
      }
    });
    flows = [];
    for (let k = 0; k < cfg.flows && edges.length > 0; k += 1) {
      flows.push(Math.floor(rand(0, edges.length)));
    }

    // Links and nodes don't move, so draw them once.
    staticLayer = document.createElement('canvas');
    staticLayer.width = W;
    staticLayer.height = H;
    const s = staticLayer.getContext('2d');
    if (s) {
      s.strokeStyle = rgba(rgb, 0.32 * cfg.alpha);
      s.lineWidth = 1.2;
      s.beginPath();
      for (const [a, b] of edges) {
        s.moveTo(nodes[a].x, nodes[a].y);
        s.lineTo(nodes[b].x, nodes[b].y);
      }
      s.stroke();
      for (const n of nodes) {
        s.fillStyle = rgba([8, 10, 20], 0.55);
        s.strokeStyle = rgba(hi, 0.8 * cfg.alpha);
        s.lineWidth = 1.4;
        s.beginPath();
        s.arc(n.x, n.y, 4, 0, Math.PI * 2);
        s.fill();
        s.stroke();
      }
    }
    packets.length = 0;
  };

  const launch = (from?: number) => {
    if (nodes.length < 2) return;
    const start = from ?? Math.floor(rand(0, nodes.length));
    const links = nodes[start].links;
    if (links.length === 0) return;
    const to = links[Math.floor(rand(0, links.length))];
    packets.push({ from: start, to, p: 0, speed: rand(110, 190), hops: Math.floor(rand(3, 9)) });
  };

  return {
    prewarm: 4,
    usesFront: false,
    resize(w, h) {
      W = w;
      H = h;
      build();
    },
    step(dt) {
      dashOffset -= dt * 10;
      for (const n of nodes) n.ping = Math.max(0, n.ping - dt * 1.4);
      while (packets.length < cfg.packets) launch();
      for (let i = packets.length - 1; i >= 0; i -= 1) {
        const k = packets[i];
        const a = nodes[k.from];
        const b = nodes[k.to];
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        k.p += (k.speed * dt) / len;
        if (k.p >= 1) {
          b.ping = 1;
          k.hops -= 1;
          const onward = b.links.filter((j) => j !== k.from);
          if (k.hops <= 0 || onward.length === 0) {
            packets.splice(i, 1);
          } else {
            k.from = k.to;
            k.to = onward[Math.floor(rand(0, onward.length))];
            k.p = 0;
          }
        }
      }
    },
    draw(bctx) {
      if (staticLayer) bctx.drawImage(staticLayer, 0, 0);

      // Marching dashes on a few links.
      bctx.save();
      bctx.setLineDash([6, 6]);
      bctx.lineDashOffset = dashOffset;
      bctx.strokeStyle = rgba(hi, 0.75 * cfg.alpha);
      bctx.lineWidth = 1.8;
      bctx.beginPath();
      for (const e of flows) {
        const [a, b] = edges[e] ?? [];
        if (a === undefined || b === undefined) continue;
        bctx.moveTo(nodes[a].x, nodes[a].y);
        bctx.lineTo(nodes[b].x, nodes[b].y);
      }
      bctx.stroke();
      bctx.restore();

      // Node pings.
      for (const n of nodes) {
        if (n.ping <= 0.01) continue;
        bctx.strokeStyle = rgba(hi, 0.55 * n.ping * cfg.alpha);
        bctx.lineWidth = 1.2;
        bctx.beginPath();
        bctx.arc(n.x, n.y, 3 + (1 - n.ping) * 12, 0, Math.PI * 2);
        bctx.stroke();
        bctx.globalAlpha = n.ping * cfg.alpha;
        bctx.drawImage(glow, n.x - 14, n.y - 14, 28, 28);
        bctx.globalAlpha = 1;
      }

      // Packets with a short fading tail.
      for (const k of packets) {
        const a = nodes[k.from];
        const b = nodes[k.to];
        const x = a.x + (b.x - a.x) * k.p;
        const y = a.y + (b.y - a.y) * k.p;
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const tail = Math.min(k.p, 40 / len);
        const tx = a.x + (b.x - a.x) * (k.p - tail);
        const ty = a.y + (b.y - a.y) * (k.p - tail);
        const g = bctx.createLinearGradient(tx, ty, x, y);
        g.addColorStop(0, rgba(rgb, 0));
        g.addColorStop(1, rgba(hi, 0.95 * cfg.alpha));
        bctx.strokeStyle = g;
        bctx.lineWidth = 2.4;
        bctx.beginPath();
        bctx.moveTo(tx, ty);
        bctx.lineTo(x, y);
        bctx.stroke();
        bctx.globalAlpha = cfg.alpha;
        bctx.drawImage(glow, x - 12, y - 12, 24, 24);
        bctx.globalAlpha = 1;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Rising files: glass file cards leave the consoles at the base and float up the
// light shafts toward the ceiling, shrinking with distance. Each shaft takes one
// column color (left to right, To do first). Shaft paths are fractions of the
// board background, placed on the same box by lib/backgroundPlacement.ts, so they
// line up with the Cadence card-lanes art.
// ---------------------------------------------------------------------------

const FILES = {
  light: { count: 22, alpha: 0.7 },
  medium: { count: 38, alpha: 0.85 },
  heavy: { count: 60, alpha: 1 },
} as const;

/**
 * Light shafts in background-image fractions, measured on the 2560 x 1280 art:
 * base (x0, y0) to ceiling (x1, y1) along each shaft's center line, plus the
 * shaft's half width at the base and at the ceiling. Shafts hidden behind the
 * hooded figure or cut by the frame edge are left out.
 */
const FILE_LANES: Array<[number, number, number, number, number, number]> = [
  [0.3, 0.6, 0.355, 0.04, 0.014, 0.01],
  [0.43, 0.84, 0.445, 0.08, 0.017, 0.014],
  [0.574, 0.84, 0.556, 0.08, 0.017, 0.014],
  [0.705, 0.72, 0.655, 0.04, 0.016, 0.012],
  [0.88, 0.66, 0.785, 0.05, 0.02, 0.014],
];
const FILE_ART = { url: '/src/assets/backgrounds/cadence_card-lanes.webp', width: 2560, height: 1280 };
const FILE_SPRITE_SCALE = 2; // drawn at 2x so the cards stay crisp on phones

function fileSprite(rgb: Rgb): HTMLCanvasElement {
  const w = 30;
  const h = 38;
  const pad = 8;
  const c = document.createElement('canvas');
  c.width = (w + pad * 2) * FILE_SPRITE_SCALE;
  c.height = (h + pad * 2) * FILE_SPRITE_SCALE;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.scale(FILE_SPRITE_SCALE, FILE_SPRITE_SCALE);
  const hi = lighten(rgb, 0.55);
  const fold = 9;
  const x = pad;
  const y = pad;
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(x + 3, y);
    ctx.lineTo(x + w - fold, y);
    ctx.lineTo(x + w, y + fold);
    ctx.lineTo(x + w, y + h - 3);
    ctx.quadraticCurveTo(x + w, y + h, x + w - 3, y + h);
    ctx.lineTo(x + 3, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - 3);
    ctx.lineTo(x, y + 3);
    ctx.quadraticCurveTo(x, y, x + 3, y);
    ctx.closePath();
  };
  // Colored glow, like the art's lit glass cards
  ctx.shadowColor = rgba(rgb, 1);
  ctx.shadowBlur = 10 * FILE_SPRITE_SCALE; // shadows ignore ctx.scale
  outline();
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, rgba(hi, 0.55));
  g.addColorStop(0.45, rgba(rgb, 0.28));
  g.addColorStop(1, rgba(rgb, 0.45));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = rgba(lighten(rgb, 0.75), 1);
  ctx.stroke();
  // Folded corner
  ctx.beginPath();
  ctx.moveTo(x + w - fold, y);
  ctx.lineTo(x + w - fold, y + fold);
  ctx.lineTo(x + w, y + fold);
  ctx.strokeStyle = rgba(lighten(rgb, 0.75), 0.9);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  // Text lines, bright like the art's screens
  ctx.fillStyle = rgba(lighten(rgb, 0.85), 0.9);
  for (let i = 0; i < 4; i += 1) {
    const lw = i === 3 ? w * 0.4 : w * (i === 0 ? 0.45 : 0.68);
    ctx.fillRect(x + 5, y + 8 + i * 6.5, lw, 1.8);
  }
  return c;
}

interface FileFlake {
  lane: number;
  p: number;
  speed: number;
  off: number;
  wob: number;
  wobSpeed: number;
  tilt: number;
  spin: number;
  size: number;
}

export function createFilesScene(colors: Rgb[], intensity: BoardAnimationIntensity): Scene {
  const cfg = FILES[intensity];
  const palette = colors.length > 0 ? colors : [[236, 72, 153] as Rgb];
  const sprites = palette.map((rgb) => fileSprite(rgb));
  let W = 1;
  let H = 1;
  let unit = 1;
  let lanes: Array<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    hw0: number;
    hw1: number;
    sprite: HTMLCanvasElement;
  }> = [];
  const flakes: FileFlake[] = [];
  let visible: number[] = [];

  const spawn = (f: FileFlake, fresh: boolean) => {
    f.lane = visible[Math.floor(Math.random() * visible.length)];
    f.p = fresh ? Math.random() : rand(-0.08, 0);
    f.speed = rand(0.035, 0.07);
    f.off = rand(-1, 1);
    f.wob = rand(0, Math.PI * 2);
    f.wobSpeed = rand(0.6, 1.4);
    f.tilt = rand(-0.35, 0.35);
    f.spin = rand(-0.25, 0.25);
    f.size = rand(0.75, 1.15);
  };

  return {
    prewarm: 0,
    usesFront: false,
    resize(w, h) {
      W = w;
      H = h;
      // Map art fractions onto the box, exactly where the CSS background puts them.
      const { scale, ox, oy } = placeBackground(FILE_ART.url, FILE_ART.width, FILE_ART.height, W, H);
      const artW = FILE_ART.width * scale;
      const artH = FILE_ART.height * scale;
      unit = artW / 960; // art pixels measured on a 960-wide copy
      lanes = FILE_LANES.map(([x0, y0, x1, y1, hw0, hw1], i) => ({
        x0: ox + x0 * artW,
        y0: oy + y0 * artH,
        x1: ox + x1 * artW,
        y1: oy + y1 * artH,
        hw0: hw0 * artW,
        hw1: hw1 * artW,
        // Spread the column colors across the shafts, left to right.
        sprite: sprites[Math.min(sprites.length - 1, Math.floor((i * sprites.length) / FILE_LANES.length))],
      }));
      // Phones show only some of the shafts: no files in the hidden ones.
      visible = lanes.flatMap((l, i) => (Math.max(l.x0, l.x1) > 0 && Math.min(l.x0, l.x1) < W ? [i] : []));
      const count = Math.round((cfg.count * visible.length) / FILE_LANES.length);
      flakes.length = Math.min(flakes.length, count);
      for (const f of flakes) if (!visible.includes(f.lane)) spawn(f, true);
      while (flakes.length < count) {
        const f = {} as FileFlake;
        spawn(f, true);
        flakes.push(f);
      }
    },
    step(dt) {
      for (const f of flakes) {
        // Slower near the ceiling, like it's farther away.
        f.p += f.speed * dt * (1 - 0.45 * Math.max(0, f.p));
        f.wob += f.wobSpeed * dt;
        f.tilt += f.spin * dt * 0.3;
        if (f.p > 1) spawn(f, false);
      }
    },
    draw(back) {
      for (const f of flakes) {
        const lane = lanes[f.lane];
        if (!lane || f.p < 0) continue;
        const p = f.p;
        const depth = 1 - 0.62 * p; // shrink toward the ceiling
        // Stay inside the shaft: offset within its half width, minus the card's own half width.
        const halfW = lane.hw0 + (lane.hw1 - lane.hw0) * p;
        const spread = Math.max(0, halfW - 7 * unit * depth);
        const x =
          lane.x0 + (lane.x1 - lane.x0) * p + f.off * spread * 0.85 + Math.sin(f.wob) * spread * 0.15;
        const y = lane.y0 + (lane.y1 - lane.y0) * p;
        const a = cfg.alpha * smoothstep(0, 0.08, p) * (1 - smoothstep(0.72, 1, p));
        if (a <= 0.01) continue;
        const s = (f.size * depth * 26 * unit) / (46 * FILE_SPRITE_SCALE); // sprite is 46 px tall before scaling
        back.save();
        back.globalAlpha = a;
        back.translate(x, y);
        back.rotate(f.tilt + Math.sin(f.wob * 0.7) * 0.12);
        back.scale(s, s);
        back.drawImage(lane.sprite, -lane.sprite.width / 2, -lane.sprite.height / 2);
        back.restore();
      }
    },
  };
}
