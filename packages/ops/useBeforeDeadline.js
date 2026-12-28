import { useCallback, useSyncExternalStore } from 'react';

// A tab can stay open overnight. Recheck on wake as well as at the
// server's cut-off, which can be earlier than the next report cycle.
export function useBeforeDeadline(until) {
  const subscribe = useCallback(update => {
    if (!Number.isFinite(until) || until <= Date.now()) return () => {};
    const timer = setTimeout(update, until - Date.now());
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
    };
  }, [until]);
  return useSyncExternalStore(subscribe, () => until > Date.now());
}
