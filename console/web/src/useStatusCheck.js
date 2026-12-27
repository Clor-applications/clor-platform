import { useEffect, useState } from 'react';
import { useLoad } from './kit';

// Limit the age of a page left open. Source check times and incident start
// times are separate and can legitimately be older than the last page read.
const MAX_AGE = 5 * 60_000;
const WAIT = 30_000;
const expiredError = new Error('These results are at least five minutes old. Check again before you update anyone.');

export async function readStatus(load) {
  const started = Date.now();
  const tooSlow = new Error('The check took too long. Try again. If it still fails, ask the engineer on duty.');
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(tooSlow), WAIT);
    });
    const value = await Promise.race([load(), timeout]);
    if (Date.now() - started >= WAIT) throw tooSlow;
    if (!value) throw new Error('No result came back. Check again before you update anyone.');
    return { value, started };
  } finally {
    clearTimeout(timer);
  }
}

/** Read-only status pages only. Never time out or repeat a submitted change. */
export function useStatusCheck(load) {
  const { data, loading, error, reload } = useLoad(() => readStatus(load), [load]);
  const [expiredRead, setExpiredRead] = useState(null);
  useEffect(() => {
    if (!data) return;
    const remaining = () => data.started + MAX_AGE - Date.now();
    const check = () => {
      if (remaining() <= 0 || remaining() > MAX_AGE) setExpiredRead(data);
    };
    const timer = setTimeout(() => setExpiredRead(data), Math.max(0, remaining()));
    // Background tabs can pause timers, including during laptop sleep.
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
    };
  }, [data]);
  const expired = !error && Boolean(data && expiredRead === data);
  return { data: data?.value, started: data?.started, validUntil: data && data.started + MAX_AGE, expired, error: expired ? expiredError : error, loading, reload };
}
