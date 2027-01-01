import { addDays, istDate } from '../../utils/istDate.js';

// One public-product theme for the whole IST week. No contact list, messages
// or customer records are needed. Repeated worker ticks give the same plan.
const themes = [
  { product: 'Books', audience: 'Accounting firms' },
  { product: 'Payroll', audience: 'HR teams' },
  { product: 'Attendance', audience: 'Business owners' },
  { product: 'People', audience: 'HR teams' },
] as const;

export function weeklyMarketingPlan(at: Date) {
  const today = istDate(at);
  const monday = addDays(today, -((new Date(today).getUTCDay() + 6) % 7));
  const week = Math.round((Date.parse(monday) - Date.UTC(1970, 0, 5)) / (7 * 86400000));
  return { monday, ...themes[((week % themes.length) + themes.length) % themes.length] };
}
