import { useEffect, useState } from 'react';

// A visible deadline may pass before the next refresh. Never extend the
// freshness of the underlying service status to keep a deadline on screen.
export function useContactDeadline(rows) {
  const [tick, setTick] = useState(Date.now);
  useEffect(() => {
    const now = Date.now();
    const deadlines = (rows || []).map(row => row.contact)
      .filter(contact => contact?.available && !contact.overdue && contact.nextAt > now)
      .map(contact => contact.nextAt);
    const refresh = () => setTick(Date.now());
    const timer = deadlines.length ? setTimeout(refresh, Math.min(...deadlines) - now + 1) : null;
    window.addEventListener('focus', refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [rows, tick]);
  return tick;
}
