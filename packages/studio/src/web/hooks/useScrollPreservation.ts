import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Enforces the AGENTS.md scroll preservation invariant:
 * - Captures live `scrollTop` for outer and inner scrollable containers on scroll.
 * - Restores `scrollTop` synchronously (`useLayoutEffect`) and on `requestAnimationFrame`
 *   across state/WS re-renders.
 * - Resets `scrollTop` to 0 ONLY when `navigationKey` (e.g., active tab) explicitly changes.
 */
export function useScrollPreservation(
  containers: Array<RefObject<HTMLElement | null>>,
  renderDeps: readonly unknown[],
  navigationKey: string,
): void {
  const savedPositions = useRef<number[]>([]);
  const prevNavKey = useRef<string>(navigationKey);

  // Track user scroll positions continuously
  useEffect(() => {
    const cleanups: Array<() => void> = [];
    containers.forEach((ref, idx) => {
      const el = ref.current;
      if (!el) return;
      const onScroll = () => {
        savedPositions.current[idx] = el.scrollTop;
      };
      el.addEventListener('scroll', onScroll, { passive: true });
      cleanups.push(() => el.removeEventListener('scroll', onScroll));
    });
    return () => {
      for (const fn of cleanups) fn();
    };
  }, [containers, navigationKey]);

  // Restore scroll positions synchronously + rAF after re-renders, or reset on tab change
  useLayoutEffect(() => {
    const isNavChange = prevNavKey.current !== navigationKey;
    prevNavKey.current = navigationKey;

    if (isNavChange) {
      savedPositions.current = containers.map(() => 0);
      containers.forEach((ref) => {
        if (ref.current) ref.current.scrollTop = 0;
      });
      return;
    }

    const targets = containers.map((ref, idx) => ({
      el: ref.current,
      top: savedPositions.current[idx] ?? 0,
    }));

    for (const t of targets) {
      if (t.el && t.top > 0) {
        t.el.scrollTop = t.top;
      }
    }

    const rafId = requestAnimationFrame(() => {
      for (const t of targets) {
        if (t.el && t.top > 0) {
          t.el.scrollTop = t.top;
        }
      }
    });

    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigationKey, ...renderDeps]);
}
