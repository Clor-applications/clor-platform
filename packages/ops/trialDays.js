const DAY = 86_400_000;

/** Days left on a trial, as a sentence: "3 days left", "ended less than a day ago", "ended 2 days ago". */
export const daysLeft = (end, now = Date.now()) => {
  if (!end) return '';
  const d = Math.ceil((new Date(end).getTime() - now) / DAY);
  if (!Number.isFinite(d)) return '';
  if (d > 1) return `${d} days left`;
  if (d === 1) return '1 day left';
  if (d === 0) return 'ended less than a day ago';
  return d === -1 ? 'ended 1 day ago' : `ended ${-d} days ago`;
};
