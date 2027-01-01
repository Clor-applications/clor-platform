/*
 * Local calendar date, not UTC.
 *
 * `toISOString()` converts to UTC first, so in IST midnight on the 1st is
 * 18:30 on the 31st and every period on this page came out shifted a day —
 * "This Month" read 31 Aug to 29 Sep, and an invoice dated the 1st could fall
 * outside the month it was raised in.
 */
export const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const parseIso = (v) => {
  const d = new Date(`${String(v || '').slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * The periods this page can be read over.
 *
 * Anchored on a timestamp the caller pins once, so "this month" cannot change
 * under a render. Each returns the range and the range immediately before it,
 * because every figure on this page is stated against what it was last time.
 */
export const buildPeriods = (nowTs) => {
  const now = new Date(nowTs);
  const y = now.getFullYear();
  const m = now.getMonth();
  const startOfMonth = (yy, mm) => new Date(yy, mm, 1);
  const endOfMonth = (yy, mm) => new Date(yy, mm + 1, 0);

  const span = (from, to) => ({ from: iso(from), to: iso(to) });
  const daysBack = (n) => {
    const to = new Date(y, m, now.getDate());
    const from = new Date(to);
    from.setDate(from.getDate() - (n - 1));
    const prevTo = new Date(from);
    prevTo.setDate(prevTo.getDate() - 1);
    const prevFrom = new Date(prevTo);
    prevFrom.setDate(prevFrom.getDate() - (n - 1));
    return { ...span(from, to), prev: span(prevFrom, prevTo) };
  };

  return [
    {
      key: 'thisMonth',
      label: 'This Month',
      ...span(startOfMonth(y, m), endOfMonth(y, m)),
      prev: span(startOfMonth(y, m - 1), endOfMonth(y, m - 1)),
    },
    {
      key: 'lastMonth',
      label: 'Last Month',
      ...span(startOfMonth(y, m - 1), endOfMonth(y, m - 1)),
      prev: span(startOfMonth(y, m - 2), endOfMonth(y, m - 2)),
    },
    { key: 'last30', label: 'Last 30 Days', ...daysBack(30) },
    { key: 'last90', label: 'Last 90 Days', ...daysBack(90) },
    {
      key: 'thisYear',
      label: 'This Year',
      ...span(new Date(y, 0, 1), new Date(y, 11, 31)),
      prev: span(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)),
    },
  ];
};

export const prettyDate = (v) => {
  const d = parseIso(v);
  if (!d) return '';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/*
 * The same date without the year, for the two narrow panels at the foot.
 *
 * Five columns in a third of the page do not fit a four-part date, and the
 * table was squeezing the status column off its own right edge. The year is
 * the least useful part of a date on a list called "recent" — every row is
 * within weeks — so it is the part that goes. The full date stays in the
 * title, and on the invoice itself.
 */
export const shortDate = (v) => {
  const d = parseIso(v);
  if (!d) return '';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};
