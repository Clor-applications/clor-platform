// A bookmark can only *exclude* rows from a fresh review. It never supplies
// spreadsheet data, access, recipient IDs or permission to submit a row.
const key = 'clor.import.progress.v1';
const week = 7 * 24 * 60 * 60 * 1000;

export async function importKey(actor, org, kind, records) {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify([actor, org, kind, records]));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

function recent() {
  const entries = JSON.parse(localStorage.getItem(key) || '[]');
  if (!Array.isArray(entries)) return [];
  return entries.filter(entry => Number.isSafeInteger(entry?.at) && entry.at <= Date.now() &&
    Date.now() - entry.at < week && /^[a-f0-9]{64}$/.test(entry.id) &&
    Array.isArray(entry.done) && entry.done.length <= 500 &&
    entry.done.every(i => Number.isInteger(i) && i >= 0 && i < 500));
}

export function rememberProgress(id, rows) {
  if (!id) return false;
  try {
    const entries = recent().filter(entry => entry.id !== id);
    const done = rows.flatMap((row, i) => ['saved', 'skipped'].includes(row.state) ? [i] : []);
    if (done.length) entries.unshift({ id, done, at: Date.now() });
    localStorage.setItem(key, JSON.stringify(entries.slice(0, 10)));
    return true;
  } catch { return false; }
}

export function resumeProgress(id, rows) {
  if (!id) return null;
  try {
    const found = recent().find(entry => entry.id === id);
    if (!found || found.done.some(index => index >= rows.length)) return null;
    const done = new Set(found.done);
    return {
      at: found.at,
      count: done.size,
      rows: rows.map((row, i) => done.has(i) && row.state !== 'skipped'
        ? { number: row.number, values: row.values, state: 'skipped',
          reason: 'Left out after the earlier import. The original file is shown. Check the directory for any edits.' }
        : row),
    };
  } catch { return null; }
}
