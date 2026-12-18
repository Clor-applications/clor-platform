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
 * weeks counted back from today. The newest column is drawn strong.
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
  const weeks = [];
  for (let end = signups.length; end > 0; end -= 7) {
    const part = signups.slice(Math.max(0, end - 7), end);
    const c = part.reduce((s, d) => s + d.count, 0);
    weeks.unshift({ key: part[0].day, label: `${shortDay(part[0].day)} to ${shortDay(part[part.length - 1].day)}`, tick: shortDay(part[0].day), value: c, words: n(c, 'new account', 'new accounts') });
  }
  const week = weeks[weeks.length - 1].value;
  return [
    { key: 'days', label: 'Last 30 days', value: n(total, 'new account', 'new accounts'), short: total.toLocaleString('en-IN'), note: 'Sign-ups day by day', colsLabel: 'New accounts, day by day', points: days },
    { key: 'weeks', label: 'Week by week', value: n(week, 'new account', 'new accounts'), short: `${week} this week`, note: 'The last seven days, against the weeks before', colsLabel: 'New accounts, week by week', points: weeks },
  ];
}
