import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  ANIMATION_OPTIONS,
  INTENSITY_OPTIONS,
  type BoardAnimationSettings,
} from '../lib/boardAnimation';

export interface BoardAnimationPanelProps {
  boardAnimation: BoardAnimationSettings | null;
  canEditBoardAnimation: boolean;
  onChangeBoardAnimation?: (next: BoardAnimationSettings) => Promise<void>;
  animationPausedHere?: boolean;
  animationLowPowerReason?: string | null;
  onResumeAnimationHere?: () => void;
  /** The viewer's Primary Accent, used when the board has no animation color. */
  primaryAccent?: string;
  /** Set when the board's background has a built-in easter egg animation. */
  easterEgg?: { title: string; onHere: boolean; onToggleHere: (on: boolean) => void } | null;
  /** True when the board's background is the Cadence art that Rising files is drawn for. */
  filesAvailable?: boolean;
}

/**
 * Board animation picker (fog, rain, neon, packets). Lives with the board
 * background because both are saved on the board; changes save as you pick them.
 */
export function BoardAnimationSettingsPanel({
  boardAnimation,
  canEditBoardAnimation,
  onChangeBoardAnimation,
  animationPausedHere = false,
  animationLowPowerReason = null,
  onResumeAnimationHere,
  primaryAccent = '#2563eb',
  easterEgg = null,
  filesAvailable = false,
}: BoardAnimationPanelProps) {
  const [animDraft, setAnimDraft] = useState<BoardAnimationSettings | null>(boardAnimation);
  const [animSaving, setAnimSaving] = useState(false);
  const [animError, setAnimError] = useState<string | null>(null);

  useEffect(() => {
    if (!animSaving) setAnimDraft(boardAnimation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardAnimation?.effect, boardAnimation?.intensity, boardAnimation?.autoOff, boardAnimation?.color]);

  // The color picker fires on every drag step, so save once it settles.
  const colorSaveTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (colorSaveTimer.current) window.clearTimeout(colorSaveTimer.current);
  }, []);

  const saveAnimation = async (next: BoardAnimationSettings) => {
    if (!canEditBoardAnimation || !onChangeBoardAnimation) return;
    setAnimDraft(next);
    setAnimSaving(true);
    setAnimError(null);
    try {
      await onChangeBoardAnimation(next);
    } catch (err) {
      setAnimError(err instanceof Error ? err.message : 'Unable to save the board animation.');
      setAnimDraft(boardAnimation);
    } finally {
      setAnimSaving(false);
    }
  };

  const pickAnimationColor = (color: string) => {
    if (!animDraft || !canEditBoardAnimation) return;
    const next = { ...animDraft, color };
    setAnimDraft(next);
    if (colorSaveTimer.current) window.clearTimeout(colorSaveTimer.current);
    colorSaveTimer.current = window.setTimeout(() => void saveAnimation(next), 450);
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">Board Animation</h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Plays over this board&rsquo;s background for everyone who opens it, color included. Saves as
          you pick it. Shows in Board view.
        </p>
      </div>

      {!animDraft ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Open a board first, then pick its animation here.
        </p>
      ) : (
        <>
          {!canEditBoardAnimation && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">
              Only the board owner or a Board Manager can change this board&rsquo;s animation.
            </p>
          )}
          <div role="radiogroup" aria-label="Board animation" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {ANIMATION_OPTIONS.filter(
              (option) => option.id !== 'files' || filesAvailable || animDraft.effect === 'files',
            ).map((option) => {
              const active = animDraft.effect === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!canEditBoardAnimation || animSaving}
                  onClick={() => void saveAnimation({ ...animDraft, effect: option.id })}
                  className={`p-3 rounded-xl border text-left transition-colors space-y-2 disabled:cursor-not-allowed ${
                    active
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/60 dark:bg-slate-950/40'
                  }`}
                >
                  <div
                    data-animation-swatch={option.id}
                    className="cadence-animation-swatch relative h-14 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900 overflow-hidden"
                  >
                    {option.id === 'fog' && (
                      <>
                        <span className="absolute -left-4 -bottom-5 w-24 h-14 rounded-full bg-blue-500/60 blur-lg" />
                        <span className="absolute -right-4 -bottom-5 w-24 h-14 rounded-full bg-blue-500/60 blur-lg" />
                        <span className="absolute left-0 bottom-0 w-2/5 h-3 rounded-full bg-blue-400/40 blur-md" />
                        <span className="absolute right-0 bottom-0 w-2/5 h-3 rounded-full bg-blue-400/40 blur-md" />
                      </>
                    )}
                    {option.id === 'rain' && (
                      <>
                        {[12, 30, 47, 63, 80].map((left, i) => (
                          <span
                            key={left}
                            style={{ left: `${left}%`, top: `${10 + ((i * 23) % 50)}%` }}
                            className="absolute w-px h-5 bg-blue-300/40 rotate-6"
                          />
                        ))}
                        {[20, 55, 72, 38].map((left, i) => (
                          <span
                            key={left}
                            style={{ left: `${left}%`, top: `${25 + ((i * 17) % 50)}%` }}
                            className="absolute w-2 h-2.5 rounded-full border border-blue-200/70 bg-blue-400/20"
                          />
                        ))}
                      </>
                    )}
                    {option.id === 'neon' && (
                      <>
                        <span className="absolute left-[12%] top-2 bottom-2 w-[34%] rounded-md border-2 border-blue-300 shadow-[0_0_10px_2px_rgba(96,165,250,0.7)]" />
                        <span className="absolute right-[12%] top-2 bottom-2 w-[34%] rounded-md border-2 border-blue-300/50 shadow-[0_0_6px_1px_rgba(96,165,250,0.35)]" />
                      </>
                    )}
                    {option.id === 'files' && (
                  <>
                    {[
                      [14, 62, '#00c0ff', -8],
                      [30, 30, '#6060ff', 6],
                      [50, 50, '#8b5cf6', -4],
                      [68, 18, '#8b5cf6', 10],
                      [84, 44, '#ff01ff', -6],
                    ].map(([left, top, c, r]) => (
                      <span
                        key={`${left}-${top}`}
                        style={{
                          left: `${left}%`,
                          top: `${top}%`,
                          borderColor: String(c),
                          boxShadow: `0 0 6px ${c}`,
                          transform: `rotate(${r}deg)`,
                        }}
                        className="absolute w-2.5 h-3 rounded-[2px] border bg-white/10"
                      />
                    ))}
                  </>
                )}
                {option.id === 'packets' && (
                      <svg viewBox="0 0 100 40" className="absolute inset-0 w-full h-full" aria-hidden="true">
                        <path d="M10 30 L35 12 L60 26 L88 10 M35 12 L52 4 M60 26 L78 34" stroke="rgba(96,165,250,0.4)" strokeWidth="1" fill="none" />
                        <path d="M35 12 L60 26" stroke="rgba(191,219,254,0.8)" strokeWidth="1.2" strokeDasharray="3 3" fill="none" />
                        {[[10, 30], [35, 12], [60, 26], [88, 10], [52, 4], [78, 34]].map(([cx, cy]) => (
                          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="2" fill="#0f172a" stroke="rgba(96,165,250,0.9)" strokeWidth="1" />
                        ))}
                        <circle cx="47" cy="19" r="2.2" fill="#bfdbfe" />
                      </svg>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{option.name}</div>
                  <div className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                    {option.description}
                  </div>
                </button>
              );
            })}
          </div>

          <div className={`space-y-3 ${animDraft.effect === 'none' ? 'opacity-50' : ''}`}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">Intensity</span>
              <div
                role="radiogroup"
                aria-label="Animation intensity"
                className="inline-flex items-center gap-0.5 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                {INTENSITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={animDraft.intensity === opt.id}
                    disabled={!canEditBoardAnimation || animSaving || animDraft.effect === 'none'}
                    onClick={() => void saveAnimation({ ...animDraft, intensity: opt.id })}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap disabled:cursor-not-allowed ${
                      animDraft.intensity === opt.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={animDraft.autoOff}
                disabled={!canEditBoardAnimation || animSaving || animDraft.effect === 'none'}
                onChange={(e) => void saveAnimation({ ...animDraft, autoOff: e.target.checked })}
                className="mt-0.5 accent-blue-600"
              />
              <span>
                <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Auto-off on slow devices
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Skips the animation on Chromebooks and laptops that can&rsquo;t keep up, and on
                  devices set to reduce motion. Each device decides for itself.
                </span>
              </span>
            </label>
          </div>

          <div className={`flex flex-wrap items-center gap-3 ${animDraft.effect === 'none' ? 'opacity-50' : ''}`}>
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">Color</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {animDraft.color
                  ? 'Everyone sees this color on this board.'
                  : 'Not set: follows each person\u2019s Primary Accent.'}
              </div>
            </div>
            <input
              type="color"
              value={animDraft.color || primaryAccent}
              disabled={!canEditBoardAnimation || animDraft.effect === 'none'}
              onChange={(e) => pickAnimationColor(e.target.value)}
              aria-label="Animation color for this board"
              className="w-8 h-8 rounded-md border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer p-0.5 disabled:cursor-not-allowed"
            />
            <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
              {animDraft.color || primaryAccent}
            </span>
            {animDraft.color && (
              <button
                type="button"
                disabled={!canEditBoardAnimation || animSaving}
                onClick={() => {
                  if (colorSaveTimer.current) window.clearTimeout(colorSaveTimer.current);
                  void saveAnimation({ ...animDraft, color: '' });
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Use Primary Accent</span>
              </button>
            )}
          </div>

          {animDraft.effect !== 'none' && animDraft.autoOff && (animationPausedHere || animationLowPowerReason) && (
            <div className="rounded-lg border border-amber-300/70 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-[11px] text-amber-800 dark:text-amber-200 space-y-1.5">
              <div className="font-semibold">Off on this device</div>
              <div>
                {animationPausedHere
                  ? 'This device was struggling to keep the animation smooth, so it turned it off to keep the board fast.'
                  : animationLowPowerReason}
              </div>
              {animationPausedHere && onResumeAnimationHere && (
                <button
                  type="button"
                  onClick={onResumeAnimationHere}
                  className="font-semibold underline"
                >
                  Try again on this device
                </button>
              )}
            </div>
          )}

          {animError && (
            <p className="text-[11px] text-red-600 dark:text-red-400">{animError}</p>
          )}
        </>
      )}
      {easterEgg && (
        <div className="mt-4 rounded-lg border border-fuchsia-300/60 dark:border-fuchsia-700/50 bg-fuchsia-50/60 dark:bg-fuchsia-950/20 p-3 text-xs space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-slate-800 dark:text-slate-100">Easter egg: {easterEgg.title}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                This background has its own built-in animation. It plays with any effect above, and stays off when a
                device asks apps to reduce motion.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 whitespace-nowrap text-[11px] font-medium text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={easterEgg.onHere}
                onChange={(e) => easterEgg.onToggleHere(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-fuchsia-500"
              />
              On this device
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
