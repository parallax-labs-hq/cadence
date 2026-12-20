import { useEffect, useRef, type RefObject } from 'react';
import type { BoardAnimationIntensity } from '../types/kanban';

// Billowing fog (Theme > Animation). Fog pours in from an unseen source just past
// both lower corners: dense at the corner, swelling and curling as it comes in,
// then sinking and thinning out. Two canvases, both pinned to the board area:
//  - back: the tall billows, drawn behind the columns
//  - front: a thin ground layer that drifts over the bottom of the columns
// The two sides never meet: tall billows are gone well before mid-screen and the
// ground layer stops at about 40 to 45% from each side.

interface BoardFogLayerProps {
  /** The element whose on-screen box the fog fills (the board canvas). */
  targetRef: RefObject<HTMLElement | null>;
  color: string;
  intensity: BoardAnimationIntensity;
  /** Watch frame times and call onTooSlow if the device can't keep up. */
  watchSpeed: boolean;
  onTooSlow: () => void;
}

type Layer = 'back' | 'front';

interface Puff {
  layer: Layer;
  /** 1 = comes from the left corner, -1 = from the right. */
  dir: 1 | -1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  grow: number;
  age: number;
  life: number;
  alpha: number;
  rot: number;
  spin: number;
  sprite: number;
  wobble: number;
  /** How far in (share of width) this puff may get before it's gone. */
  reach: number;
}

const INTENSITY = {
  light: { rate: 2.2, wisps: 0.9, alpha: 0.6, max: 90 },
  medium: { rate: 3.4, wisps: 1.4, alpha: 0.85, max: 130 },
  heavy: { rate: 5, wisps: 2, alpha: 1.1, max: 180 },
} as const;

const RENDER_SCALE = 0.5; // fog is soft, so half resolution looks the same and costs a quarter
const FRAME_MS = 1000 / 30; // 30 fps is plenty for slow fog

function hexToRgb(hex: string): [number, number, number] {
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

/** Soft, lumpy puff sprites in the fog color (a few variants so puffs don't look stamped). */
function makeSprites(rgb: [number, number, number]): HTMLCanvasElement[] {
  const [r, g, b] = rgb;
  // Lift the color toward white a little so it reads as fog, not paint.
  const lr = Math.round(r + (255 - r) * 0.25);
  const lg = Math.round(g + (255 - g) * 0.25);
  const lb = Math.round(b + (255 - b) * 0.25);
  const sprites: HTMLCanvasElement[] = [];
  for (let v = 0; v < 4; v += 1) {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) continue;
    const lumps = 7;
    for (let i = 0; i < lumps; i += 1) {
      const ang = (i / lumps) * Math.PI * 2 + v * 0.9 + rand(-0.3, 0.3);
      const dist = i === 0 ? 0 : rand(10, 26);
      const cx = size / 2 + Math.cos(ang) * dist;
      const cy = size / 2 + Math.sin(ang) * dist;
      const rad = i === 0 ? 46 : rand(22, 36);
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grad.addColorStop(0, `rgba(${lr},${lg},${lb},0.55)`);
      grad.addColorStop(0.45, `rgba(${r},${g},${b},0.28)`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    sprites.push(c);
  }
  return sprites;
}

export function BoardFogLayer({ targetRef, color, intensity, watchSpeed, onTooSlow }: BoardFogLayerProps) {
  const backRef = useRef<HTMLCanvasElement | null>(null);
  const frontRef = useRef<HTMLCanvasElement | null>(null);
  const onTooSlowRef = useRef(onTooSlow);
  onTooSlowRef.current = onTooSlow;

  useEffect(() => {
    const target = targetRef.current;
    const back = backRef.current;
    const front = frontRef.current;
    if (!target || !back || !front) return;
    const bctx = back.getContext('2d');
    const fctx = front.getContext('2d');
    if (!bctx || !fctx) return;

    const cfg = INTENSITY[intensity];
    const rgb = hexToRgb(color);
    const sprites = makeSprites(rgb);
    let W = 0;
    let H = 0;

    const place = () => {
      const rect = target.getBoundingClientRect();
      for (const c of [back, front]) {
        c.style.left = `${rect.left}px`;
        c.style.top = `${rect.top}px`;
        c.style.width = `${rect.width}px`;
        c.style.height = `${rect.height}px`;
      }
      const w = Math.max(1, Math.round(rect.width * RENDER_SCALE));
      const h = Math.max(1, Math.round(rect.height * RENDER_SCALE));
      if (w !== W || h !== H) {
        W = w;
        H = h;
        back.width = W;
        back.height = H;
        front.width = W;
        front.height = H;
      }
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(target);
    window.addEventListener('resize', place);

    const puffs: Puff[] = [];
    const spawnDebt = { back: [0, 0], front: [0, 0] };

    const spawn = (layer: Layer, side: 0 | 1) => {
      const dir: 1 | -1 = side === 0 ? 1 : -1;
      const startX = side === 0 ? -W * rand(0.03, 0.09) : W * (1 + rand(0.03, 0.09));
      if (layer === 'back') {
        // Billows: pushed in from the corner, rising a little as they swell, then sinking.
        const lift = Math.random(); // 0 = low, 1 = the taller billows
        puffs.push({
          layer,
          dir,
          x: startX,
          y: H * (1.02 - lift * 0.3) + rand(-0.02, 0.02) * H,
          vx: dir * W * rand(0.045, 0.085),
          vy: -H * rand(0.01, 0.045) * (0.5 + lift),
          r: H * rand(0.07, 0.13),
          grow: H * rand(0.025, 0.05),
          age: 0,
          life: rand(9, 15),
          alpha: rand(0.55, 0.9) * cfg.alpha,
          rot: rand(0, Math.PI * 2),
          spin: rand(-0.25, 0.25),
          sprite: Math.floor(rand(0, sprites.length)),
          wobble: rand(0, Math.PI * 2),
          // Higher billows give out sooner; the low ones get furthest.
          reach: 0.36 - lift * 0.14 + rand(-0.03, 0.02),
        });
      } else {
        // Ground layer: long, flat wisps that hug the floor and slide over the column bottoms.
        puffs.push({
          layer,
          dir,
          x: startX,
          y: H * rand(0.95, 1.03),
          vx: dir * W * rand(0.035, 0.06),
          vy: rand(-0.004, 0.004) * H,
          r: H * rand(0.07, 0.12),
          grow: H * rand(0.008, 0.018),
          age: 0,
          life: rand(12, 18),
          alpha: rand(0.16, 0.26) * cfg.alpha,
          rot: 0,
          spin: 0,
          sprite: Math.floor(rand(0, sprites.length)),
          wobble: rand(0, Math.PI * 2),
          reach: rand(0.4, 0.45),
        });
      }
    };

    const step = (dt: number, t: number) => {
      // Spawning comes in surges so it billows instead of flowing evenly.
      for (const side of [0, 1] as const) {
        const surge = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.42 + side * 2.3 + Math.sin(t * 0.13 + side) * 1.5));
        spawnDebt.back[side] += cfg.rate * surge * dt;
        spawnDebt.front[side] += cfg.wisps * dt;
        while (spawnDebt.back[side] >= 1) {
          spawnDebt.back[side] -= 1;
          if (puffs.length < cfg.max) spawn('back', side);
        }
        while (spawnDebt.front[side] >= 1) {
          spawnDebt.front[side] -= 1;
          if (puffs.length < cfg.max) spawn('front', side);
        }
      }

      for (let i = puffs.length - 1; i >= 0; i -= 1) {
        const p = puffs[i];
        p.age += dt;
        // Drag: the push from the source fades, so puffs slow down and spread out.
        p.vx *= Math.exp(-0.16 * dt);
        if (p.layer === 'back') {
          p.vy += H * 0.012 * dt; // fog is heavy: it sinks once the push is gone
          p.vy *= Math.exp(-0.3 * dt);
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt + Math.sin(t * 0.7 + p.wobble) * H * 0.004 * dt;
        if (p.layer === 'back' && p.y > H * 1.05) p.y = H * 1.05;
        p.r += p.grow * dt;
        p.rot += p.spin * dt;
        const inward = p.dir === 1 ? p.x / W : (W - p.x) / W;
        if (p.age > p.life || inward > p.reach + 0.02) puffs.splice(i, 1);
      }
    };

    const draw = () => {
      bctx.clearRect(0, 0, W, H);
      fctx.clearRect(0, 0, W, H);
      const [r, g, b] = rgb;

      // The unseen source: a dense glow just past each lower corner.
      for (const cx of [-W * 0.02, W * 1.02]) {
        const rad = Math.max(W, H) * 0.32;
        const grad = bctx.createRadialGradient(cx, H * 1.02, 0, cx, H * 1.02, rad);
        grad.addColorStop(0, `rgba(${r},${g},${b},${0.5 * cfg.alpha})`);
        grad.addColorStop(0.5, `rgba(${r},${g},${b},${0.16 * cfg.alpha})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
        bctx.fillStyle = grad;
        bctx.fillRect(0, 0, W, H);
      }

      for (const p of puffs) {
        const inward = p.dir === 1 ? p.x / W : (W - p.x) / W;
        const fadeIn = smoothstep(0, 1.2, p.age);
        const fadeOut = 1 - smoothstep(p.life * 0.65, p.life, p.age);
        // Thins out as it travels in; fully gone at its reach.
        const travel = 1 - smoothstep(p.reach * 0.45, p.reach, inward);
        const a = p.alpha * fadeIn * fadeOut * travel;
        if (a <= 0.004) continue;
        const ctx = p.layer === 'back' ? bctx : fctx;
        const sprite = sprites[p.sprite];
        ctx.globalAlpha = Math.min(1, a);
        ctx.save();
        ctx.translate(p.x, p.y);
        if (p.layer === 'front') {
          ctx.scale(2.6, 0.34);
        } else {
          ctx.rotate(p.rot);
        }
        const d = p.r * 2;
        ctx.drawImage(sprite, -p.r, -p.r, d, d);
        ctx.restore();
      }
      bctx.globalAlpha = 1;
      fctx.globalAlpha = 1;
    };

    // Start with fog already on screen instead of an empty board.
    let simT = 0;
    for (let i = 0; i < 160; i += 1) {
      simT += 0.1;
      step(0.1, simT);
    }
    draw();

    let raf = 0;
    let last = performance.now();
    let lastDraw = 0;
    const startedAt = last;
    // Speed watch: after a 3 s warm-up, if frames keep arriving slower than ~20 fps
    // or drawing alone eats more than 14 ms a frame, the device is struggling.
    const gaps: number[] = [];
    const costs: number[] = [];
    let stopped = false;

    const loop = (now: number) => {
      if (stopped) return;
      raf = requestAnimationFrame(loop);
      if (document.hidden) {
        last = now;
        return;
      }
      if (now - lastDraw < FRAME_MS - 2) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      const gap = now - lastDraw;
      last = now;
      lastDraw = now;
      simT += dt;
      const t0 = performance.now();
      step(dt, simT);
      draw();
      const cost = performance.now() - t0;

      // Skip gaps from a hidden or backgrounded tab: they say nothing about speed.
      if (watchSpeed && now - startedAt > 3000 && gap < 400) {
        gaps.push(gap);
        costs.push(cost);
        if (gaps.length > 90) {
          gaps.shift();
          costs.shift();
        }
        if (gaps.length >= 90) {
          const avgGap = gaps.reduce((s, v) => s + v, 0) / gaps.length;
          const avgCost = costs.reduce((s, v) => s + v, 0) / costs.length;
          if (avgGap > 50 || avgCost > 14) {
            stopped = true;
            cancelAnimationFrame(raf);
            onTooSlowRef.current();
          }
        }
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [targetRef, color, intensity, watchSpeed]);

  return (
    <>
      <canvas
        ref={backRef}
        aria-hidden="true"
        className="cadence-fog-back pointer-events-none fixed z-0"
      />
      <canvas
        ref={frontRef}
        aria-hidden="true"
        className="cadence-fog-front pointer-events-none fixed z-[2]"
      />
    </>
  );
}
