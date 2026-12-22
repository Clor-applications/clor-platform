import { useEffect, useState } from 'react';

const WAIT = 30_000;
const MAX_AGE = 5 * 60_000;

// Read-only connection snapshots. A retry replaces the read, never a customer's action.
export function useConnectionCheck(load, scope) {
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    const start = Date.now();
    let active = true;
    let received = false;
    let timer;
    const finish = result => {
      active = false;
      clearTimeout(timer);
      setSnapshot({ load, scope, attempt, ...result });
    };
    function expire() {
      if (!active) return;
      finish({ error: new Error(received
        ? 'These results are out of date. Check again before updating anyone.'
        : 'The connection check took too long. Try again.') });
    }
    function checkAge() {
      const age = Date.now() - start;
      if (age < 0 || age >= (received ? MAX_AGE : WAIT)) expire();
    }
    async function read() {
      try {
        const data = await load(scope);
        checkAge();
        if (!active) return;
        if (data == null) throw new Error('No result came back. Try again.');
        received = true;
        clearTimeout(timer);
        setSnapshot({ load, scope, attempt, data });
        timer = setTimeout(expire, MAX_AGE - (Date.now() - start));
      } catch (error) {
        if (active) finish({ error: error || new Error('Could not check this connection. Try again.') });
      }
    }
    timer = setTimeout(expire, WAIT);
    window.addEventListener('focus', checkAge);
    window.addEventListener('pageshow', checkAge);
    document.addEventListener('visibilitychange', checkAge);
    read();
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('focus', checkAge);
      window.removeEventListener('pageshow', checkAge);
      document.removeEventListener('visibilitychange', checkAge);
    };
  }, [load, scope, attempt]);

  const current = snapshot?.load === load && snapshot.scope === scope && snapshot.attempt === attempt ? snapshot : null;
  return { data: current?.data, error: current?.error, loading: !current, refresh: () => setAttempt(n => n + 1) };
}
