import { useLayoutEffect, useRef } from 'react';

// Fade just the page on navigation. Do not remount forms or animate data refreshes.
export function usePageTransition(route) {
  const main = useRef(null);
  const previous = useRef(route);
  useLayoutEffect(() => {
    if (previous.current === route) return;
    previous.current = route;
    if (!window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return;
    const fade = main.current?.animate?.([{ opacity: 0.85 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
    return () => fade?.cancel();
  }, [route]);
  return main;
}
