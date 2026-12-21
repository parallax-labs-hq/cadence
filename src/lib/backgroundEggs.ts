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
  /** Light level 0..1 at time t (seconds). `real` is the scene time when t is a
   *  delayed time (a layer with `delay` reads its group's clock a little late). */
  level: (t: number, real?: number) => number;
}

/** When the runs of a timed layer (flash, sweep, arc) start. Layers with the same sync
 *  id share one clock, so a lightning strike and the crawl it sets off stay together,
 *  and a layer's `delay` shifts its run later without changing the clock. */
interface Clock {
  advance: (t: number) => void;
  /** Seconds since the run covering time t started, or null between runs. */
  since: (t: number, len: number) => number | null;
}

function makeClock(every: [number, number], len: number, start: number): Clock {
  let next = start + rand(every[0] * 0.25, every[0] * 0.6);
  let seen = -Infinity;
  const starts: number[] = [];
  return {
    advance: (t) => {
      if (t <= seen) return;
      seen = t;
      while (t >= next) {
        starts.push(next);
        if (starts.length > 6) starts.shift();
        next += len + rand(every[0], every[1]);
      }
    },
    since: (t, l) => {
      for (let i = starts.length - 1; i >= 0; i -= 1) {
        const tt = t - starts[i];
        if (tt >= 0 && tt < l) return tt;
      }
      return null;
    },
  };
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

function makeDriver(b: EggBehavior, start: number, clock?: Clock): Driver {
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
      const total = b.pattern.reduce((s, d) => s + d, 0);
      const edge = b.edge ?? 0.03;
      const sched = clock ?? makeClock(b.every, total, start);
      return {
        level: (t, real = t) => {
          sched.advance(real);
          let tt = sched.since(t, total);
          if (tt === null) return 0;
          for (let i = 0; i < b.pattern.length; i += 1) {
            const d = b.pattern[i];
            if (tt < d) {
              if (i % 2 === 1) return 0;
              return Math.min(1, tt / edge, (d - tt) / edge) * (b.peak ?? 1);
            }
            tt -= d;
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
    case 'sweep':
    case 'arc': {
      // Something travels along the layer now and then (energy up wires, lightning
      // crawling over letters). The level is the run's progress 0..1, or -1 between runs.
      const sched = clock ?? makeClock(b.every, b.dur, start);
      return {
        level: (t, real = t) => {
          sched.advance(real);
          const tt = sched.since(t, b.dur);
          return tt === null ? -1 : tt / b.dur;
        },
      };
    }
    case 'twinkle':
    case 'switch':
    case 'dull':
    case 'smoke':
    case 'cutout':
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
  // sweep: scratch canvas for the masked band
  buf?: HTMLCanvasElement;
  // smoke: live puffs (image coords) and timing
  puffs?: { x: number; y: number; vx: number; vy: number; born: number; life: number; r0: number; r1: number }[];
  lastT?: number;
  carry?: number;
  revAt?: number;
  revNext?: number;
  // arc: path length so far at each point, and the current jagged bolt
  cum?: number[];
  bolt?: { at: number; main: [number, number][]; forks: [number, number][][]; flick: number };
}

type ArcBehavior = Extract<EggBehavior, { kind: 'arc' }>;

/** Point at distance s along a polyline (image coords) and the unit normal there. */
function along(path: [number, number][], cum: number[], s: number): [number, number, number, number] {
  let i = 1;
  while (i < path.length - 1 && cum[i] < s) i += 1;
  const [x0, y0] = path[i - 1];
  const [x1, y1] = path[i];
  const seg = cum[i] - cum[i - 1] || 1;
  const k = Math.max(0, Math.min(1, (s - cum[i - 1]) / seg));
  const nx = -(y1 - y0) / seg;
  const ny = (x1 - x0) / seg;
  return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, nx, ny];
}

function buildBolt(b: ArcBehavior, cum: number[], from: number, to: number) {
  const step = b.step ?? 7;
  const amp = b.amp ?? 6;
  const main: [number, number][] = [];
  let off = 0;
  const n = Math.max(2, Math.ceil((to - from) / step));
  for (let i = 0; i <= n; i += 1) {
    const s = from + ((to - from) * i) / n;
    const [x, y, nx, ny] = along(b.path, cum, s);
    // Pinned near both ends, jagged in between.
    const taper = Math.min(1, i / 3, (n - i) / 2);
    off = off * 0.45 + rand(-amp, amp);
    main.push([x + nx * off * taper, y + ny * off * taper]);
  }
  const forks: [number, number][][] = [];
  const nf = Math.floor(rand(0, (b.forks ?? 2) + 1));
  for (let f = 0; f < nf && main.length > 4; f += 1) {
    const k = Math.floor(rand(1, main.length - 2));
    let [x, y] = main[k];
    const [, , nx, ny] = along(b.path, cum, from + ((to - from) * k) / n);
    const side = Math.random() < 0.6 ? -1 : 1; // mostly up, off the tops of the letters
    const pts: [number, number][] = [[x, y]];
    const segs = Math.floor(rand(2, 5));
    for (let j = 0; j < segs; j += 1) {
      const len = rand(6, 16);
      x += nx * side * len + rand(-len, len) * 0.7;
      y += ny * side * len + rand(-len, len) * 0.7;
      pts.push([x, y]);
    }
    forks.push(pts);
  }
  return { main, forks, flick: rand(0.6, 1) };
}

function drawArc(
  ctx: CanvasRenderingContext2D,
  L: LoadedLayer,
  b: ArcBehavior,
  u: number,
  t: number,
  scale: number,
  ox: number,
  oy: number,
) {
  if (u < 0) {
    L.bolt = undefined;
    return;
  }
  if (!L.cum) {
    const cum = [0];
    for (let i = 1; i < b.path.length; i += 1) {
      cum.push(cum[i - 1] + Math.hypot(b.path[i][0] - b.path[i - 1][0], b.path[i][1] - b.path[i - 1][1]));
    }
    L.cum = cum;
  }
  const cum = L.cum;
  const total = cum[cum.length - 1];
  // The head runs from the start to past the end, so the tail leaves cleanly.
  const head = u * (total + b.reach);
  const from = Math.max(0, head - b.reach);
  const to = Math.min(total, head);
  if (to - from < 2) return;
  if (!L.bolt || t - L.bolt.at >= (b.jitter ?? 0.06) || t < L.bolt.at) {
    L.bolt = { at: t, ...buildBolt(b, cum, from, to) };
  }
  const bolt = L.bolt;
  const fade = (b.peak ?? 1) * Math.min(1, u / 0.04, (1 - u) / 0.06) * bolt.flick;
  if (fade <= 0.01) return;
  const w = b.width ?? 1.6;
  const stroke = (pts: [number, number][], lw: number, color: string, alpha: number) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(0.5, lw * scale);
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      const X = ox + x * scale;
      const Y = oy + y * scale;
      if (i === 0) ctx.moveTo(X, Y);
      else ctx.lineTo(X, Y);
    });
    ctx.stroke();
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const pts of [bolt.main, ...bolt.forks]) {
    const thin = pts === bolt.main ? 1 : 0.55;
    stroke(pts, w * 5 * thin, b.color, 0.16 * fade);
    stroke(pts, w * 2 * thin, b.color, 0.55 * fade);
    stroke(pts, w * 0.7 * thin, '#ffffff', 0.9 * fade);
  }
  // A hot spot where the crawl is.
  const [hx, hy] = bolt.main[bolt.main.length - 1];
  const R = w * 14 * scale;
  ctx.globalAlpha = 0.9 * fade;
  ctx.drawImage(lightSprite(b.color), ox + hx * scale - R, oy + hy * scale - R, R * 2, R * 2);
}

const puffCache = new Map<string, HTMLCanvasElement>();
function puffSprite(color: string): HTMLCanvasElement {
  let c = puffCache.get(color);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const x = c.getContext('2d');
  if (x) {
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, color);
    g.addColorStop(0.45, color + 'aa');
    g.addColorStop(1, color + '00');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
  }
  puffCache.set(color, c);
  return c;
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
  // Timed layers (flash, sweep, arc) in a sync group share a clock; its run length
  // covers the longest layer in the group, delay included.
  const clocks = new Map<string, Clock>();
  const runLen = (l: EggLayerData): number => {
    const b = l.behavior;
    const len = b.kind === 'flash' ? b.pattern.reduce((s, d) => s + d, 0) : b.kind === 'sweep' || b.kind === 'arc' ? b.dur : 0;
    return len + (l.delay ?? 0);
  };
  const isTimed = (l: EggLayerData) => l.behavior.kind === 'flash' || l.behavior.kind === 'sweep' || l.behavior.kind === 'arc';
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
    let driver = data.sync && !isTimed(data) ? shared.get(data.sync) : undefined;
    if (!driver && data.sync && isTimed(data) && 'every' in data.behavior) {
      const sync = data.sync;
      let clock = clocks.get(sync);
      if (!clock) {
        const group = spec.layers.filter((l) => l.sync === sync && isTimed(l));
        clock = makeClock(data.behavior.every, Math.max(...group.map(runLen)), startAt);
        clocks.set(sync, clock);
      }
      driver = makeDriver(data.behavior, startAt, clock);
    }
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
    usesShade: spec.layers.some(
      (l) =>
        l.behavior.kind === 'dull' ||
        l.behavior.kind === 'smoke' ||
        l.behavior.kind === 'cutout' ||
        (l.behavior.kind === 'switch' && (l.behavior.dim ?? 0) > 0),
    ),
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
        if (d.behavior.kind === 'smoke') {
          const b = d.behavior;
          const puffs = (L.puffs ??= []);
          const dt = Math.min(0.25, Math.max(0, t - (L.lastT ?? t)));
          L.lastT = t;
          if (L.revNext === undefined) L.revNext = t + (b.rev ? rand(b.rev.every[0] * 0.3, b.rev.every[0]) : 1e9);
          if (b.rev && t >= L.revNext) {
            L.revAt = t;
            L.revNext = t + rand(b.rev.every[0], b.rev.every[1]);
          }
          const revving = b.rev && L.revAt !== undefined && t - L.revAt < b.rev.dur;
          let n = (L.carry ?? 0) + b.rate * (revving && b.rev ? b.rev.mult : 1) * dt;
          while (n >= 1) {
            n -= 1;
            let pick = Math.random();
            let src = b.sources[0];
            for (const s2 of b.sources) {
              src = s2;
              pick -= s2.share;
              if (pick <= 0) break;
            }
            puffs.push({
              x: src.x + rand(-src.spread, src.spread),
              y: src.y + rand(-3, 3),
              vx: rand(src.vx[0], src.vx[1]),
              vy: rand(src.vy[0], src.vy[1]),
              born: t,
              life: rand(b.life[0], b.life[1]),
              r0: b.size[0] * rand(0.7, 1.2),
              r1: b.size[1] * rand(0.6, 1.25),
            });
          }
          L.carry = n;
          L.puffs = puffs.filter((p) => t - p.born < p.life && t >= p.born);
          if (!shade) continue;
          const spr = puffSprite(b.color);
          for (const p of L.puffs) {
            const age = t - p.born;
            const u = age / p.life;
            // Slows down as it spreads; the wind pushes it gently back.
            const k = (1 - Math.exp(-age * 0.8)) / 0.8;
            const x = p.x + p.vx * k + (b.wind ?? 0) * age;
            const y = p.y + p.vy * k - 4 * age;
            const r = (p.r0 + (p.r1 - p.r0) * Math.sqrt(u)) * scale;
            shade.globalAlpha = b.alpha * Math.min(1, u / 0.12) * (1 - u) ** 1.6;
            shade.drawImage(spr, ox + x * scale - r, oy + y * scale - r, r * 2, r * 2);
          }
          continue;
        }
        if (d.behavior.kind === 'cutout') {
          if (shade && L.img && L.img.complete && d.box) {
            const [bx, by, bw, bh] = d.box;
            shade.globalAlpha = 1;
            shade.drawImage(L.img, ox + bx * scale, oy + by * scale, bw * scale, bh * scale);
          }
          continue;
        }
        if (d.behavior.kind === 'dull') {
          // Tone the art's own neon down (never edits the image: a soft dark veil on the
          // shade canvas), so the light layer going off makes a bigger difference.
          if (shade && L.img && L.img.complete && d.box) {
            const [bx, by, bw, bh] = d.box;
            shade.globalAlpha = d.behavior.amount;
            shade.drawImage(L.img, ox + bx * scale, oy + by * scale, bw * scale, bh * scale);
          }
          continue;
        }
        if (d.behavior.kind === 'arc') {
          drawArc(ctx, L, d.behavior, L.driver.level(t - (d.delay ?? 0), t), t, scale, ox, oy);
          continue;
        }
        if (d.behavior.kind === 'sweep') {
          const b = d.behavior;
          const u = L.driver.level(t - (d.delay ?? 0), t);
          if (u < 0 || !L.img || !L.img.complete || !d.box) continue;
          const [bx, by, bw, bh] = d.box;
          // Band position in layer pixels, from `from` to `to` (image coords), padded so
          // the band starts and ends fully outside the wires.
          const fx = b.from[0] - bx;
          const fy = b.from[1] - by;
          const dx = b.to[0] - b.from[0];
          const dy = b.to[1] - b.from[1];
          const len = Math.hypot(dx, dy) || 1;
          const nx = dx / len;
          const ny = dy / len;
          const pos = -b.band + u * (len + 2 * b.band);
          const cx = fx + nx * pos;
          const cy = fy + ny * pos;
          if (!L.buf) L.buf = document.createElement('canvas');
          const buf = L.buf;
          const nw = L.img.naturalWidth || bw;
          const nh = L.img.naturalHeight || bh;
          if (buf.width !== nw || buf.height !== nh) {
            buf.width = nw;
            buf.height = nh;
          }
          const bctx = buf.getContext('2d');
          if (!bctx) continue;
          const k = nw / bw; // layer file pixels per image pixel
          bctx.globalCompositeOperation = 'source-over';
          bctx.clearRect(0, 0, nw, nh);
          bctx.drawImage(L.img, 0, 0);
          bctx.globalCompositeOperation = 'destination-in';
          const g = bctx.createLinearGradient(
            (cx - nx * b.band) * k, (cy - ny * b.band) * k, (cx + nx * b.band) * k, (cy + ny * b.band) * k,
          );
          g.addColorStop(0, 'rgba(0,0,0,0)');
          g.addColorStop(0.5, 'rgba(0,0,0,1)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          bctx.fillStyle = g;
          bctx.fillRect(0, 0, nw, nh);
          // Fade in at the start and out at the end of the run.
          ctx.globalAlpha = (b.peak ?? 1) * Math.min(1, u / 0.12, (1 - u) / 0.15);
          ctx.drawImage(buf, ox + bx * scale, oy + by * scale, bw * scale, bh * scale);
          continue;
        }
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
        const v = L.driver.level(t - (d.delay ?? 0), t) * (d.strength ?? 1);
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
