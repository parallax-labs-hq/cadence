import { useEffect, useRef } from 'react';

/**
 * On a phone, the Back button or gesture closes what is open (a card, a list, the
 * boards menu) instead of leaving Cadence. While `open` is true there is one extra
 * history entry; going back removes it and calls `onBack`.
 */
export function usePhoneBack(open: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const pushed = useRef(false);
  const ignoreNext = useRef(false);

  useEffect(() => {
    const onPop = () => {
      if (ignoreNext.current) {
        ignoreNext.current = false;
        return;
      }
      if (!pushed.current) return;
      pushed.current = false;
      onBackRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (open && !pushed.current && window.matchMedia('(max-width: 639px)').matches) {
      window.history.pushState({ cadenceOverlay: true }, '');
      pushed.current = true;
    } else if (!open && pushed.current) {
      // Closed with its own button: drop the extra entry.
      pushed.current = false;
      ignoreNext.current = true;
      window.history.back();
    }
  }, [open]);
}
