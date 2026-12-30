// Browser-only books have no server migration. Replace each legacy rule once
// when the saved book is normalized, retaining the cutoff on that day.
export function migratePeriodLocks(rows, today = new Date()) {
  return rows.map(row => {
    const modules = row.policy?.modules;
    if (!modules || !Object.values(modules).some(rule => rule?.mode || rule?.autoDays != null)) return row;
    const fixed = Object.fromEntries(Object.entries(modules).map(([key, rule]) => {
      const { mode, autoDays, ...saved } = rule;
      if (mode === 'AUTO') {
        const days = Math.max(0, Math.min(365, Number(autoDays) || 0));
        const cutoff = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - days));
        cutoff.setUTCDate(0);
        saved.manualThrough = saved.enabled ? cutoff.toISOString().slice(0, 10) : '';
      }
      return [key, saved];
    }));
    return { ...row, policy: { ...row.policy, modules: fixed } };
  });
}
