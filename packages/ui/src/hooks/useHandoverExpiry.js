import { useEffect } from 'react';

// Both screens use the deadline read from the issued report. A background
// tab may not run its timer until it is visible again.
export function useHandoverExpiry(deadline, expire) {
  useEffect(() => {
    if (!deadline) return;
    let timer;
    const check = () => {
      clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) expire();
      else timer = setTimeout(check, remaining);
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
