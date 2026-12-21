// Board animations (Theme > Animation). The setting lives on the board doc, so
// everyone who opens the board sees it. Auto-off is decided per device: when a
// device can't keep up, it remembers that here and stops animating until the
// person turns it back on in Theme > Animation.

import type { Board, BoardAnimationEffect, BoardAnimationIntensity } from '../types/kanban';

export interface AnimationOption {
  id: BoardAnimationEffect;
  name: string;
  description: string;
}

export const ANIMATION_OPTIONS: AnimationOption[] = [
  { id: 'none', name: 'None', description: 'A still board' },
  {
    id: 'fog',
    name: 'Billowing fog',
    description:
      'Soft billows of smoke roll in from both lower corners, swell, settle on the floor and melt away.',
  },
  {
    id: 'rain',
    name: 'Rain on glass',
    description: 'Rain falls behind the board while drops bead up on the glass and run down it.',
  },
  {
    id: 'neon',
    name: 'Neon flicker',
    description: 'Column edges glow like neon tubes and buzz and flicker now and then.',
  },
  {
    id: 'packets',
    name: 'Data packets',
    description: 'A faint network map behind the board, with packets hopping node to node.',
  },
  {
    id: 'files',
    name: 'Rising files',
    description:
      'Cadence background only: glass files float up the light shafts from the base, each shaft in one of the column colors.',
  },
];

export const INTENSITY_OPTIONS: Array<{ id: BoardAnimationIntensity; label: string }> = [
  { id: 'light', label: 'Light' },
  { id: 'medium', label: 'Medium' },
  { id: 'heavy', label: 'Heavy' },
];

export interface BoardAnimationSettings {
  effect: BoardAnimationEffect;
  intensity: BoardAnimationIntensity;
  autoOff: boolean;
  /** '#rrggbb', or '' to follow each person's Primary Accent. */
  color: string;
}

/**
 * Rising files follows the light shafts in one picture (the Cadence board art),
 * so it is only offered, and only plays, on boards using that background.
 */
export const FILES_BACKGROUND_STEM = 'cadence_card-lanes';
export function backgroundSupportsFiles(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.includes(FILES_BACKGROUND_STEM);
}

export function getBoardAnimation(board: Board | null | undefined): BoardAnimationSettings {
  return {
    effect:
      board?.animationEffect && ANIMATION_OPTIONS.some((o) => o.id === board.animationEffect)
        ? board.animationEffect
        : 'none',
    intensity:
      board?.animationIntensity === 'light' || board?.animationIntensity === 'heavy'
        ? board.animationIntensity
        : 'medium',
    autoOff: board?.animationAutoOff !== false,
    color:
      typeof board?.animationColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(board.animationColor)
        ? board.animationColor
        : '',
  };
}

const PAUSED_KEY = 'cadence.animation.pausedHere';

/** True when this device turned animations off because it was too slow. */
export function isAnimationPausedHere(): boolean {
  try {
    return window.localStorage.getItem(PAUSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAnimationPausedHere(paused: boolean): void {
  try {
    if (paused) window.localStorage.setItem(PAUSED_KEY, '1');
    else window.localStorage.removeItem(PAUSED_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Up-front check before starting: reduced motion, or very small hardware
 * (2 or fewer cores, or 2 GB of memory or less). Returns a reason or null.
 */
export function lowPowerReason(): string | null {
  if (typeof window === 'undefined') return null;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return 'This device asks apps to reduce motion.';
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 && nav.hardwareConcurrency <= 2) {
    return 'This device has a small processor.';
  }
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 && nav.deviceMemory <= 2) {
    return 'This device has little memory.';
  }
  return null;
}
