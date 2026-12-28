import { useLayoutEffect } from 'react';

// A sleeping tab may miss its timer. Listen for wake events from the first
// visible frame of a preview, including when a new deadline replaces one.
export function useHandoverExpiry(deadline, expire) {
  useLayoutEffect(() => {
    if (!deadline) return;
    let timer;
    let expired = false;
    const check = () => {
      if (expired) return;
      clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        timer = setTimeout(check, remaining);
        return;
      }
      expired = true;
      expire();
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
    };
  }, [deadline, expire]);
}

export function handoverTime(deadline) {
  return new Date(deadline).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', second: '2-digit',
  }) + ' IST';
}
