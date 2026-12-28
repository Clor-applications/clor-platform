import { useEffect, useState } from 'react';

// Scheduled every ten minutes. Allow one missed cycle before prompting a manual check.
// The owner's waiting time determines which records qualify, not how often this runs.
const grace = 20 * 60_000;
const titles = { lead: 'First contact', sync: 'Delayed attendance' };
const names = { SALES: 'Sales', SUPPORT: 'Support' };

function checkState(row, now) {
  const { key, current, runs } = row;
  if (!current.enabled) return null;
  const scheduled = runs.find(r => r.version === current.version && !r.retry);
  const latest = runs[0]?.version === current.version ? runs[0] : null;
  const at = Date.parse(scheduled ? scheduled.at : current.at);
  const failed = latest?.failed;
  const name = titles[key];
  const team = names[current.team];
  if (failed) return { key, team, title: name + ' check failed', reason: 'failed' };
  if (!Number.isFinite(at) || at > now + 60000) {
    return { key, team, title: name + ' check time is unclear', reason: 'unknown' };
  }
  if (now >= at + grace) return { key, team, title: name + ' check is overdue', reason: 'late' };
  return { deadline: at + grace };
}

export function useStaffAttention(rows) {
  const [now, setNow] = useState(Date.now);
  const states = (rows || []).map(r => checkState(r, now)).filter(Boolean);
  const next = Math.min(...states.map(s => s.deadline ?? Infinity));
  useEffect(() => {
    if (!rows?.length) return;
    const update = () => setNow(Date.now());
    update();
    const timer = Number.isFinite(next) ? setTimeout(update, Math.max(0, next - Date.now())) : undefined;
    window.addEventListener('pageshow', update);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', update);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [rows, next]);
  return states.filter(s => s.reason);
}
