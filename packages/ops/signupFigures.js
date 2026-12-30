/**
 * Overview (operator console; R&D CLOR-05): the customer base as one figure
 * and a ledger, sign-ups over the month, the background services, the work that needs a staff member today
 * (the things themselves, not a count of them), and what staff did last. Each part loads on its own, so a role that cannot see one
 * still gets the rest.
 */
export const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/* --------------------------------------------------------------- figures */
const SHORT = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const shortDay = (iso) => SHORT.format(new Date(`${iso}T00:00:00Z`));

/**
 * New accounts over the last 30 days, two ways (style H): day by day, and in
 * complete weeks through yesterday. The newest column is drawn strong.
 */
export function signupViews(signups = []) {
  if (!signups.length) return [];
  const total = signups.reduce((s, d) => s + d.count, 0);
  const days = signups.map((d, i) => ({
    key: d.day,
    label: shortDay(d.day),
    /* A date under every seventh column, counted back from today: one number fits a column. */
    tick: (signups.length - 1 - i) % 7 === 0 ? String(Number(d.day.slice(8, 10))) : '',
    value: d.count,
    words: n(d.count, 'new account', 'new accounts'),
  }));
  const views = [
    { key: 'days', label: 'Last 30 days', value: n(total, 'new account', 'new accounts'), short: total.toLocaleString('en-IN'), note: `${days.at(-1).value} today so far · India time`, colsLabel: 'New accounts, day by day', points: days },
  ];
  // Leave today's unfinished bar and any short week out of the comparison.
  const weeks = [];
  for (let end = signups.length - 1; end >= 7; end -= 7) {
    const part = signups.slice(end - 7, end);
    const c = part.reduce((s, d) => s + d.count, 0);
    weeks.unshift({ key: part[0].day, label: `${shortDay(part[0].day)} to ${shortDay(part[6].day)}`, tick: shortDay(part[0].day), value: c, words: n(c, 'new account', 'new accounts') });
  }
  if (weeks.length >= 2) {
    const last = weeks.at(-1);
    const diff = last.value - weeks.at(-2).value;
    const change = diff ? Math.abs(diff) + (diff > 0 ? ' more' : ' fewer') + ' than the previous 7 days' : 'Same as the previous 7 days';
    views.push({ key: 'weeks', label: 'Last 7 full days', value: last.words, short: last.value.toLocaleString('en-IN'),
      note: `${last.label} · ${change} · India time`, colsLabel: 'New accounts, week by week', points: weeks });
  }
  return views;
}
