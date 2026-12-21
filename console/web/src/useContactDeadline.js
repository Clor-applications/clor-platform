import { useEffect, useReducer } from 'react';

// A visible deadline may pass before the next refresh. Never extend the
// freshness of the underlying service status to keep a deadline on screen.
export function useContactDeadline(rows) {
  const [tick, refresh] = useReducer(value => value + 1, 0);
  useEffect(() => {
    const now = Date.now();
    const deadlines = (rows || []).map(row => row.contact)
      .filter(contact => contact?.available && !contact.overdue && contact.nextAt > now)
      .map(contact => contact.nextAt);
    if (!deadlines.length) return;
    const timer = setTimeout(refresh, Math.min(...deadlines) - now + 1);
    return () => clearTimeout(timer);
  }, [rows, tick]);
}
