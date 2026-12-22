import { useEffect, useState } from 'react';
import { errorWords } from './kit';

// Keep staff searches inside the current signed-in console, out of links and persistent storage.
export function useQueueView(views, page, entry, defaults) {
  const [view, setView] = useState(() => {
    const saved = views?.get(page);
    return saved && saved.entry === entry ? saved.view : defaults;
  });
  useEffect(() => { views?.set(page, { entry, view }); }, [views, page, entry, view]);
  return [view, setView];
}

// Hide the previous page immediately, including its actions and export, while the new one loads.
export function useQueue(load, task, delay = 0, refreshMs = 0) {
  const [revision, setRevision] = useState(0);
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    let live = true;
    let timer;
    let watching = false;
    const refresh = () => {
      if (!watching || document.hidden) return;
      clearTimeout(timer);
      read();
    };
    async function read() {
      watching = false;
      try {
        const data = await load();
        if (!live) return;
        setAnswer({ load, revision, data });
        // Only poll visible queues, one request at a time. Stop on errors until a manual retry.
        if (refreshMs) {
          watching = true;
          timer = setTimeout(refresh, refreshMs);
        }
      } catch (e) {
        if (live) setAnswer({ load, revision, error: errorWords(e, task) });
      }
    }
    timer = setTimeout(read, delay);
    if (refreshMs) document.addEventListener('visibilitychange', refresh);
    return () => {
      live = false;
      clearTimeout(timer);
      if (refreshMs) document.removeEventListener('visibilitychange', refresh);
    };
  }, [load, revision, task, delay, refreshMs]);
  const current = answer?.load === load && answer.revision === revision ? answer : null;
  return { data: current?.data, error: current?.error, reload: () => setRevision(n => n + 1) };
}
