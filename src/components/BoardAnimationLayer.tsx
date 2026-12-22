import { useEffect, useRef, type RefObject } from 'react';
import type { BoardAnimationIntensity } from '../types/kanban';
import {
  createFilesScene,
  createFogScene,
  createPacketsScene,
  createRainScene,
  hexToRgb,
  type Scene,
} from '../lib/boardScenes';

// Canvas board animations (Theme > Animation): fog, rain on glass, data packets,
// rising files.
// Two canvases are pinned over the board area: `back` (z 0) sits behind the
// columns and `front` (z 2) over them; the board canvas gets .cadence-anim-on so
// its content sits between them. Neon flicker is pure CSS and doesn't use this.

export type CanvasAnimation = 'fog' | 'rain' | 'packets' | 'files';

interface BoardAnimationLayerProps {
  effect: CanvasAnimation;
  /** The element whose on-screen box the animation fills (the board canvas). */
  targetRef: RefObject<HTMLElement | null>;
  color: string;
  /** Column colors left to right ('#rrggbb'); used by Rising files. */
  columnColors?: string[];
  intensity: BoardAnimationIntensity;
  /** Watch frame times and call onTooSlow if the device can't keep up. */
  watchSpeed: boolean;
  onTooSlow: () => void;
}

const RENDER_SCALE = 0.5; // soft effects: half resolution looks the same and costs a quarter

/** Rising files are small sharp cards: on a phone, half resolution turns them into smudges. */
function renderScale(effect: string, width: number): number {
  return effect === 'files' && width < 640 ? Math.min(window.devicePixelRatio || 1, 2) : RENDER_SCALE;
}
const FRAME_MS = 1000 / 30; // 30 fps is plenty for slow ambient motion

function makeScene(
  effect: CanvasAnimation,
  color: string,
  columnColors: string[],
  intensity: BoardAnimationIntensity
): Scene {
  const rgb = hexToRgb(color);
  if (effect === 'files') {
    return createFilesScene(columnColors.length > 0 ? columnColors.map(hexToRgb) : [rgb], intensity);
  }
  if (effect === 'rain') return createRainScene(rgb, intensity);
  if (effect === 'packets') return createPacketsScene(rgb, intensity);
  return createFogScene(rgb, intensity);
}

export function BoardAnimationLayer({
  effect,
  targetRef,
  color,
  columnColors,
  intensity,
  watchSpeed,
  onTooSlow,
}: BoardAnimationLayerProps) {
  // A string key keeps the effect from restarting on every render.
  const columnColorKey = (columnColors ?? []).join(',');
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

    const scene = makeScene(effect, color, columnColorKey ? columnColorKey.split(',') : [], intensity);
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
      const res = renderScale(effect, rect.width);
      const w = Math.max(1, Math.round(rect.width * res));
      const h = Math.max(1, Math.round(rect.height * res));
      if (w !== W || h !== H) {
        W = w;
        H = h;
        back.width = W;
        back.height = H;
        front.width = scene.usesFront ? W : 1;
        front.height = scene.usesFront ? H : 1;
        scene.resize(W, H);
      }
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(target);
    window.addEventListener('resize', place);

    const draw = () => {
      bctx.clearRect(0, 0, W, H);
      if (scene.usesFront) fctx.clearRect(0, 0, W, H);
      scene.draw(bctx, fctx);
    };

    let simT = 0;
    for (let i = 0; i < scene.prewarm * 10; i += 1) {
      simT += 0.1;
      scene.step(0.1, simT);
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
      scene.step(dt, simT);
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
  }, [effect, targetRef, color, columnColorKey, intensity, watchSpeed]);

  return (
    <>
      <canvas ref={backRef} aria-hidden="true" className="cadence-anim-back pointer-events-none fixed z-0" />
      <canvas ref={frontRef} aria-hidden="true" className="cadence-anim-front pointer-events-none fixed z-[2]" />
    </>
  );
}
