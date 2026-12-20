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
export function useQueue(load, task, delay = 0) {
  const [revision, setRevision] = useState(0);
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      load()
        .then(data => { if (live) setAnswer({ load, revision, data }); })
        .catch(e => { if (live) setAnswer({ load, revision, error: errorWords(e, task) }); });
    }, delay);
    return () => { live = false; clearTimeout(timer); };
  }, [load, revision, task, delay]);
  const current = answer?.load === load && answer.revision === revision ? answer : null;
  return { data: current?.data, error: current?.error, reload: () => setRevision(n => n + 1) };
}
