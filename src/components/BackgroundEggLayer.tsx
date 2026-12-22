import { useEffect, useRef, type RefObject } from 'react';
import { backgroundStem, createEggScene, getBackgroundEgg } from '../lib/backgroundEggs';

// A background's built-in easter egg (see lib/backgroundEggs.ts): light layers drawn
// over the board background, pinned to the art with the same cover crop, behind the
// columns. The image itself is never changed.

interface BackgroundEggLayerProps {
  backgroundUrl: string;
  /** The element whose box shows the background (the board canvas). */
  targetRef: RefObject<HTMLElement | null>;
}

const FRAME_MS = 1000 / 30;

export function BackgroundEggLayer({ backgroundUrl, targetRef }: BackgroundEggLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const shadeRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const target = targetRef.current;
    const canvas = canvasRef.current;
    const spec = getBackgroundEgg(backgroundUrl);
    const stem = backgroundStem(backgroundUrl);
    if (!target || !canvas || !spec || !stem) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scene = createEggScene(backgroundUrl, stem, spec, 0);
    const shadeCanvas = scene.usesShade ? shadeRef.current : null;
    const shade = shadeCanvas?.getContext('2d') ?? null;
    let cssW = 0;
    let cssH = 0;
    const place = () => {
      const rect = target.getBoundingClientRect();
      for (const c of shadeCanvas ? [canvas, shadeCanvas] : [canvas]) {
        c.style.left = `${rect.left}px`;
        c.style.top = `${rect.top}px`;
        c.style.width = `${rect.width}px`;
        c.style.height = `${rect.height}px`;
      }
      // Sharp on high-DPI screens, but capped: these are soft lights.
      const pr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      if (w !== cssW || h !== cssH || canvas.width !== Math.round(w * pr)) {
        cssW = w;
        cssH = h;
        canvas.width = Math.round(w * pr);
        canvas.height = Math.round(h * pr);
        if (shadeCanvas) {
          shadeCanvas.width = canvas.width;
          shadeCanvas.height = canvas.height;
        }
        scene.resize(w, h, pr);
      }
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(target);
    window.addEventListener('resize', place);

    let raf = 0;
    let t = 0;
    let last = performance.now();
    let lastDraw = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) {
        last = now;
        return;
      }
      if (now - lastDraw < FRAME_MS - 2) return;
      t += Math.min(0.1, (now - last) / 1000);
      last = now;
      lastDraw = now;
      scene.draw(ctx, t, shade);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [backgroundUrl, targetRef]);

  return (
    <>
      <canvas ref={shadeRef} aria-hidden="true" className="cadence-egg-shade pointer-events-none fixed z-0" />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="cadence-egg pointer-events-none fixed z-0"
        style={{ mixBlendMode: 'screen' }}
      />
    </>
  );
}
