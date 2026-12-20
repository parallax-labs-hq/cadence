// Canvas scenes for board animations (Theme > Animation). Each scene draws on two
// canvases pinned to the board area: `back` sits behind the columns and `front`
// sits over them (only the fog uses it, for a thin ground layer). Canvases run at
// half resolution; W and H are in canvas pixels.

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
// Billowing fog: pours in from an unseen source just past both lower corners,
// dense at the corner, swelling and curling, then sinking and thinning out.
// Tall billows are gone well before mid-screen; the ground layer (front canvas)
// stops at about 40 to 45% from each side, so the two sides never meet.
// ---------------------------------------------------------------------------

const FOG = {
  light: { rate: 2.2, wisps: 0.9, alpha: 0.6, max: 90 },
  medium: { rate: 3.4, wisps: 1.4, alpha: 0.85, max: 130 },
  heavy: { rate: 5, wisps: 2, alpha: 1.1, max: 180 },
} as const;

interface Puff {
  layer: 'back' | 'front';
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
  reach: number;
  /** 0 while falling, rising to 1 as the puff settles and spreads on the floor. */
  pool: number;
}

function fogSprites(rgb: Rgb): HTMLCanvasElement[] {
  const [r, g, b] = rgb;
  const [lr, lg, lb] = lighten(rgb, 0.25);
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

export function createFogScene(rgb: Rgb, intensity: BoardAnimationIntensity): Scene {
  const cfg = FOG[intensity];
  const sprites = fogSprites(rgb);
  let W = 1;
  let H = 1;
  const puffs: Puff[] = [];
  const debt = { back: [0, 0], front: [0, 0] };

  const spawn = (layer: 'back' | 'front', side: 0 | 1) => {
    const dir: 1 | -1 = side === 0 ? 1 : -1;
    const startX = side === 0 ? -W * rand(0.03, 0.09) : W * (1 + rand(0.03, 0.09));
    if (layer === 'back') {
      const lift = Math.random(); // 0 = low, 1 = the taller billows
      puffs.push({
        layer,
        dir,
        x: startX,
        // Pours over an unseen ledge just off screen, then falls to the floor.
        y: H * (0.88 - lift * 0.5) + rand(-0.03, 0.03) * H,
        vx: dir * W * rand(0.035, 0.07),
        vy: -H * rand(0, 0.02),
        r: H * rand(0.06, 0.11),
        grow: H * rand(0.018, 0.035),
        age: 0,
        life: rand(11, 17),
        alpha: rand(0.55, 0.9) * cfg.alpha,
        rot: rand(0, Math.PI * 2),
        spin: rand(-0.25, 0.25),
        sprite: Math.floor(rand(0, sprites.length)),
        wobble: rand(0, Math.PI * 2),
        reach: rand(0.36, 0.42),
        pool: 0,
      });
    } else {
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
        pool: 1,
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
        const surge = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.42 + side * 2.3 + Math.sin(t * 0.13 + side) * 1.5));
        debt.back[side] += cfg.rate * surge * dt;
        debt.front[side] += cfg.wisps * dt;
        while (debt.back[side] >= 1) {
          debt.back[side] -= 1;
          if (puffs.length < cfg.max) spawn('back', side);
        }
        while (debt.front[side] >= 1) {
          debt.front[side] -= 1;
          if (puffs.length < cfg.max) spawn('front', side);
        }
      }
      for (let i = puffs.length - 1; i >= 0; i -= 1) {
        const p = puffs[i];
        p.age += dt;
        p.vx *= Math.exp(-0.16 * dt);
        if (p.layer === 'back') {
          const floor = H * 0.97;
          if (p.y < floor) {
            // Fog is heavier than air: it falls, slowed by drag to a lazy drop.
            p.vy += H * 0.06 * dt;
            p.vy = Math.min(p.vy, H * 0.11);
          } else {
            // On the floor it stops falling, flattens and spreads sideways.
            p.y = floor;
            p.vy = 0;
            p.pool = Math.min(1, p.pool + dt * 0.8);
            p.vx += p.dir * W * 0.01 * dt * (1 - p.pool * 0.5);
          }
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt + Math.sin(t * 0.7 + p.wobble) * H * 0.003 * dt;
        p.r += p.grow * dt * (p.layer === 'back' ? 1 + p.pool * 0.8 : 1);
        p.rot += p.spin * dt;
        const inward = p.dir === 1 ? p.x / W : (W - p.x) / W;
        if (p.age > p.life || inward > p.reach + 0.02) puffs.splice(i, 1);
      }
    },
    draw(bctx, fctx) {
      // The unseen source: a dense glow just past each lower side, where the fog pours in.
      for (const cx of [-W * 0.02, W * 1.02]) {
        const rad = Math.max(W, H) * 0.32;
        const grad = bctx.createRadialGradient(cx, H * 0.78, 0, cx, H * 0.85, rad);
        grad.addColorStop(0, rgba(rgb, 0.5 * cfg.alpha));
        grad.addColorStop(0.5, rgba(rgb, 0.16 * cfg.alpha));
        grad.addColorStop(1, rgba(rgb, 0));
        bctx.fillStyle = grad;
        bctx.fillRect(0, 0, W, H);
      }
      for (const p of puffs) {
        const inward = p.dir === 1 ? p.x / W : (W - p.x) / W;
        const fadeIn = smoothstep(0, 1.2, p.age);
        const fadeOut = 1 - smoothstep(p.life * 0.65, p.life, p.age);
        // Still-falling fog gives out sooner, so the tall parts never near the middle.
        const reach = p.layer === 'back' ? p.reach * (0.72 + 0.28 * p.pool) : p.reach;
        const travel = 1 - smoothstep(reach * 0.45, reach, inward);
        const a = p.alpha * fadeIn * fadeOut * travel;
        if (a <= 0.004) continue;
        const ctx = p.layer === 'back' ? bctx : fctx;
        ctx.globalAlpha = Math.min(1, a);
        ctx.save();
        ctx.translate(p.x, p.y);
        if (p.layer === 'front') {
          ctx.scale(2.6, 0.34);
        } else {
          // Falling puffs stretch a little downward; pooled ones flatten out.
          const fall = Math.min(1, Math.max(0, p.vy) / (H * 0.11));
          ctx.scale(1 + p.pool * 0.9 - fall * 0.1, 1 - p.pool * 0.5 + fall * 0.25);
          ctx.rotate(p.rot * (1 - p.pool));
        }
        ctx.drawImage(sprites[p.sprite], -p.r, -p.r, p.r * 2, p.r * 2);
        ctx.restore();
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
// board background, which is drawn `cover` + centered on the same box, so they
// line up with the Cadence card-lanes art; on other backgrounds they read as a
// fan of beams rising to the top center.
// ---------------------------------------------------------------------------

const FILES = {
  light: { count: 22, alpha: 0.7 },
  medium: { count: 38, alpha: 0.85 },
  heavy: { count: 60, alpha: 1 },
} as const;

/** Shafts in background-image fractions: base (x0, y0) to ceiling (x1, y1). */
const FILE_LANES: Array<[number, number, number, number]> = [
  [0.1, 0.44, 0.22, 0.0],
  [0.25, 0.64, 0.35, 0.02],
  [0.42, 0.82, 0.44, 0.1],
  [0.56, 0.82, 0.55, 0.1],
  [0.68, 0.76, 0.65, 0.05],
  [0.86, 0.7, 0.75, 0.02],
  [0.98, 0.56, 0.92, 0.0],
];
const FILE_ART_ASPECT = 2; // cadence_card-lanes.webp is 2560 x 1280

function fileSprite(rgb: Rgb): HTMLCanvasElement {
  const w = 30;
  const h = 38;
  const pad = 8;
  const c = document.createElement('canvas');
  c.width = w + pad * 2;
  c.height = h + pad * 2;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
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
  // Soft glow behind the glass
  ctx.shadowColor = rgba(rgb, 0.9);
  ctx.shadowBlur = 9;
  outline();
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, rgba(hi, 0.42));
  g.addColorStop(0.5, rgba(rgb, 0.16));
  g.addColorStop(1, rgba(rgb, 0.3));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = rgba(hi, 0.95);
  ctx.stroke();
  // Folded corner
  ctx.beginPath();
  ctx.moveTo(x + w - fold, y);
  ctx.lineTo(x + w - fold, y + fold);
  ctx.lineTo(x + w, y + fold);
  ctx.strokeStyle = rgba(hi, 0.8);
  ctx.lineWidth = 1;
  ctx.stroke();
  // Text lines
  ctx.fillStyle = rgba(hi, 0.7);
  for (let i = 0; i < 4; i += 1) {
    const lw = i === 3 ? w * 0.4 : w * (i === 0 ? 0.45 : 0.68);
    ctx.fillRect(x + 5, y + 8 + i * 6.5, lw, 1.6);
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
  let lanes: Array<{ x0: number; y0: number; x1: number; y1: number; sprite: HTMLCanvasElement }> = [];
  const flakes: FileFlake[] = [];

  const spawn = (f: FileFlake, fresh: boolean) => {
    f.lane = Math.floor(Math.random() * FILE_LANES.length);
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
      // Map art fractions onto the box: background-size cover, centered.
      const artW = Math.max(W, H * FILE_ART_ASPECT);
      const artH = artW / FILE_ART_ASPECT;
      const ox = (W - artW) / 2;
      const oy = (H - artH) / 2;
      unit = artW / 960; // art pixels measured on a 960-wide copy
      lanes = FILE_LANES.map(([x0, y0, x1, y1], i) => ({
        x0: ox + x0 * artW,
        y0: oy + y0 * artH,
        x1: ox + x1 * artW,
        y1: oy + y1 * artH,
        // Spread the column colors across the shafts, left to right.
        sprite: sprites[Math.min(sprites.length - 1, Math.floor((i * sprites.length) / FILE_LANES.length))],
      }));
      while (flakes.length < cfg.count) {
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
        const spread = 10 * unit * depth;
        const x = lane.x0 + (lane.x1 - lane.x0) * p + f.off * spread + Math.sin(f.wob) * 3 * unit * depth;
        const y = lane.y0 + (lane.y1 - lane.y0) * p;
        const a = cfg.alpha * smoothstep(0, 0.08, p) * (1 - smoothstep(0.72, 1, p));
        if (a <= 0.01) continue;
        const s = (f.size * depth * 24 * unit) / 46; // sprite is 46 px tall incl. padding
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
