// Background easter eggs: small built-in animations made for one board background
// (a neon sign that sputters, headlights that flash, a lamp that flickers).
//
// Rules (owner, 2026-12-20):
// - The background image is never edited. Every egg is a light layer drawn on top
//   with "screen" blending; the glitch is that layer turning off for a moment.
// - Layers live in the source image's pixel space and are mapped with the same
//   cover crop the CSS background uses (background-size: cover; center), so they
//   stay pinned to the art on any monitor size or shape.

import { EGG_DATA, type EggBehavior, type EggLayerData, type EggSpecData } from './backgroundEggData';

const eggImageModules = import.meta.glob<string>('/src/assets/eggs/*/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

function eggImageUrl(stem: string, file: string): string | null {
  return eggImageModules[`/src/assets/eggs/${stem}/${file}`] ?? null;
}

/** The background's file stem ("ap-sec_neon-sign") from a stored background URL. */
export function backgroundStem(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /([a-zA-Z0-9_\-.]+)\.(?:webp|png|jpe?g|avif)(?:[?#].*)?$/.exec(url);
  if (!m) return null;
  // Vite may add a content hash in production ("name-AbC123.webp"); the stored URL
  // is the canonical /src/assets/backgrounds/<file> path, so the stem is exact there.
  return m[1];
}

export function getBackgroundEgg(url: string | null | undefined): EggSpecData | null {
  const stem = backgroundStem(url);
  return stem ? (EGG_DATA[stem] ?? null) : null;
}

export function hasBackgroundEgg(url: string | null | undefined): boolean {
  return getBackgroundEgg(url) !== null;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// ---------- behaviors ----------

interface Driver {
  /** Light level 0..1 at time t (seconds). */
  level: (t: number) => number;
}

type Segment = [duration: number, level: number];

function sputterPattern(): Segment[] {
  // Holds, then sputters off, goes dark, stutters back and warms up.
  const p: Segment[] = [
    [0.08, 0],
    [rand(0.06, 0.14), 1],
    [0.06, 0],
    [0.07, 0.7],
    [rand(0.5, 1.2), 0],
    [0.07, 0.8],
    [0.13, 0],
    [0.08, 0.6],
    [0.08, 0.15],
  ];
  if (Math.random() < 0.35) p.splice(0, 4, [0.05, 0], [0.05, 1], [0.04, 0]); // a quicker blip
  return p;
}

function patternLevel(pattern: Segment[], tt: number, fade: number): number | null {
  for (const [d, v] of pattern) {
    if (tt < d) return v;
    tt -= d;
  }
  if (fade > 0 && tt < fade) return tt / fade; // warm back up
  return null;
}

function makeDriver(b: EggBehavior, start: number): Driver {
  const first = (every: [number, number]) => start + rand(every[0] * 0.25, every[0] * 0.6);
  switch (b.kind) {
    case 'flicker': {
      // On (bright) most of the time; now and then the layer sputters off.
      let next = first(b.every);
      let active: { at: number; p: Segment[]; end: number } | null = null;
      const hum = b.hum ?? 0.03;
      const warm = b.warm ?? 0.5;
      return {
        level: (t) => {
          if (!active && t >= next) {
            const p = sputterPattern();
            const len = p.reduce((s, [d]) => s + d, 0) + warm;
            active = { at: t, p, end: t + len };
          }
          if (active) {
            const v = patternLevel(active.p, t - active.at, warm);
            if (v !== null) return v * (1 - hum);
            next = active.end + rand(b.every[0], b.every[1]);
            active = null;
          }
          return 1 - hum + hum * Math.sin(t * Math.PI);
        },
      };
    }
    case 'flash': {
      // Off most of the time; now and then plays an on/off pattern (headlights, hazards).
      let next = first(b.every);
      let at = -1;
      const total = b.pattern.reduce((s, d) => s + d, 0);
      const edge = b.edge ?? 0.03;
      return {
        level: (t) => {
          if (at < 0 && t >= next) at = t;
          if (at >= 0) {
            let tt = t - at;
            if (tt >= total) {
              at = -1;
              next = t + rand(b.every[0], b.every[1]);
              return 0;
            }
            for (let i = 0; i < b.pattern.length; i += 1) {
              const d = b.pattern[i];
              if (tt < d) {
                if (i % 2 === 1) return 0;
                return Math.min(1, tt / edge, (d - tt) / edge) * (b.peak ?? 1);
              }
              tt -= d;
            }
          }
          return 0;
        },
      };
    }
    case 'pulse': {
      const ph = Math.random() * Math.PI * 2;
      return {
        level: (t) => b.min + (b.max - b.min) * (0.5 - 0.5 * Math.cos((t * 2 * Math.PI) / b.period + ph)),
      };
    }
    case 'twinkle':
    case 'switch':
      return { level: () => 1 }; // per-point timing lives in the layer itself
  }
}

// ---------- drawing ----------

interface LoadedLayer {
  data: EggLayerData;
  img: HTMLImageElement | null;
  driver: Driver;
  // twinkle state
  lit?: { i: number; at: number; dur: number }[];
  nextSpawn?: number;
  // switch state: per point, on/off and when it next flips
  sw?: { on: boolean; at: number; next: number }[];
}

const spriteCache = new Map<string, HTMLCanvasElement>();
function lightSprite(color: string): HTMLCanvasElement {
  const hit = spriteCache.get(color);
  if (hit) return hit;
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.12, color);
    grad.addColorStop(0.35, `${color}88`);
    grad.addColorStop(1, `${color}00`);
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
  }
  spriteCache.set(color, c);
  return c;
}

export interface EggScene {
  resize: (cssW: number, cssH: number, pixelRatio: number) => void;
  /** `ctx` is screen-blended (adds light); `shade` is a normal canvas under it, used
   *  only to cover lit windows while they are "off". */
  draw: (ctx: CanvasRenderingContext2D, t: number, shade?: CanvasRenderingContext2D | null) => void;
  /** True when some layer needs the shade canvas. */
  usesShade: boolean;
}

export function createEggScene(stem: string, spec: EggSpecData, startAt = 0): EggScene {
  const shared = new Map<string, Driver>();
  const layers: LoadedLayer[] = spec.layers.map((data) => {
    let img: HTMLImageElement | null = null;
    if (data.image) {
      const url = eggImageUrl(stem, data.image);
      if (url) {
        img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }
    // Layers with the same sync id share one driver, so they go off together.
    let driver = data.sync ? shared.get(data.sync) : undefined;
    if (!driver) {
      driver = makeDriver(data.behavior, startAt);
      if (data.sync) shared.set(data.sync, driver);
    }
    return { data, img, driver, lit: [], nextSpawn: startAt };
  });

  let W = 1;
  let H = 1;
  let scale = 1;
  let ox = 0;
  let oy = 0;
  let px = 1;

  return {
    resize: (cssW, cssH, pixelRatio) => {
      px = pixelRatio;
      W = Math.max(1, cssW);
      H = Math.max(1, cssH);
      // Same math as background-size: cover + background-position: center.
      scale = Math.max(W / spec.width, H / spec.height);
      ox = (W - spec.width * scale) / 2;
      oy = (H - spec.height * scale) / 2;
    },
    usesShade: spec.layers.some((l) => l.behavior.kind === 'switch' && (l.behavior.dim ?? 0) > 0),
    draw: (ctx, t, shade) => {
      if (shade) {
        shade.setTransform(px, 0, 0, px, 0, 0);
        shade.clearRect(0, 0, W, H);
      }
      ctx.save();
      ctx.setTransform(px, 0, 0, px, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // Layers add up here; the canvas itself is screen-blended onto the background (CSS
      // mix-blend-mode), so black in a layer means "no light" and never darkens the art.
      ctx.globalCompositeOperation = 'lighter';
      for (const L of layers) {
        const d = L.data;
        if (d.behavior.kind === 'switch' && d.points) {
          const b = d.behavior;
          const fade = b.fade ?? 0.12;
          if (!L.sw) {
            L.sw = d.points.map(() => {
              const on = Math.random() < (b.startOn ?? 0.5);
              const span = on ? b.on : b.off;
              return { on, at: -10, next: t + rand(0, span[1]) };
            });
          }
          for (let i = 0; i < d.points.length; i += 1) {
            const s = L.sw[i];
            if (t >= s.next) {
              s.on = !s.on;
              s.at = t;
              const span = s.on ? b.on : b.off;
              s.next = t + rand(span[0], span[1]);
            }
            const k = Math.min(1, (t - s.at) / fade);
            const a = s.on ? k : 1 - k;
            const pt = d.points[i];
            if (shade && b.dim && pt.length === 7 && a < 0.99) {
              // Window "off": cover it with the wall color around it.
              const [wx, wy, , , ww, wh, wall] = pt;
              shade.globalAlpha = (1 - a) * b.dim;
              shade.fillStyle = wall;
              shade.fillRect(ox + (wx - ww / 2) * scale, oy + (wy - wh / 2) * scale, ww * scale, wh * scale);
            }
            if (a <= 0.01) continue;
            const [pxl, pyl, r, col] = pt;
            const R = r * (b.size ?? 3) * scale;
            ctx.globalAlpha = a * (b.peak ?? 1);
            ctx.drawImage(lightSprite(col), ox + pxl * scale - R, oy + pyl * scale - R, R * 2, R * 2);
          }
          continue;
        }
        if (d.behavior.kind === 'twinkle' && d.points) {
          const b = d.behavior;
          const lit = L.lit ?? [];
          if (t >= (L.nextSpawn ?? 0) && lit.length < b.active) {
            const i = Math.floor(Math.random() * d.points.length);
            if (!lit.some((x) => x.i === i)) lit.push({ i, at: t, dur: rand(b.dur[0], b.dur[1]) });
            L.nextSpawn = t + rand(0.05, (b.dur[0] + b.dur[1]) / Math.max(1, b.active));
          }
          L.lit = lit.filter((x) => t - x.at < x.dur);
          for (const x of L.lit) {
            const u = (t - x.at) / x.dur;
            const a = b.blinky ? (u < 0.5 ? 1 : 0) : Math.sin(Math.PI * u) ** 2;
            const [pxl, pyl, r, col] = d.points[x.i];
            const R = r * (b.size ?? 4) * scale;
            ctx.globalAlpha = a * (b.peak ?? 1);
            ctx.drawImage(lightSprite(col), ox + pxl * scale - R, oy + pyl * scale - R, R * 2, R * 2);
          }
          continue;
        }
        if (!L.img || !L.img.complete || !d.box) continue;
        const v = L.driver.level(t) * (d.strength ?? 1);
        if (v <= 0.002) continue;
        const [bx, by, bw, bh] = d.box;
        ctx.globalAlpha = Math.min(1, v);
        ctx.drawImage(L.img, ox + bx * scale, oy + by * scale, bw * scale, bh * scale);
      }
      ctx.restore();
    },
  };
}

const EGGS_OFF_KEY = 'cadence.eggs.offHere';

export function eggsOnHere(): boolean {
  try {
    return window.localStorage.getItem(EGGS_OFF_KEY) !== '1';
  } catch {
    return true;
  }
}

export function setEggsOnHere(on: boolean): void {
  try {
    if (on) window.localStorage.removeItem(EGGS_OFF_KEY);
    else window.localStorage.setItem(EGGS_OFF_KEY, '1');
  } catch {
    // private mode: the choice just won't stick
  }
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}
