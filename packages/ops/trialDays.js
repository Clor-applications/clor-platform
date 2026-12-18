const DAY = 86_400_000;

/** Days left on a trial, as a sentence: "3 days left", "ends today", "ended 2 days ago". */
export const daysLeft = (end, now = Date.now()) => {
  if (!end) return '';
  const d = Math.ceil((new Date(end).getTime() - now) / DAY);
  if (d > 1) return `${d} days left`;
  if (d === 1) return '1 day left';
  if (d === 0) return 'ends today';
  return d === -1 ? 'ended yesterday' : `ended ${-d} days ago`;
};
