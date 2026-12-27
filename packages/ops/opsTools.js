export { errorWords } from '@ui/utils/errorWords';
import { useRef, useState } from 'react';
import { enumWords } from '@ui/utils/errorWords';

/* A subscription's status in the console's words ("Overdue" for past_due, as on Accounts). */
const SUB_WORD = { active: 'Active', trialing: 'Trial', past_due: 'Overdue', overdue: 'Overdue', paused: 'Paused', cancelled: 'Cancelled', canceled: 'Cancelled' };

export const subWord = (status) => SUB_WORD[String(status || '').toLowerCase()] || enumWords(status);

/* Staff roles as the console names them; the codes are the server's (middleware/operator.ts). */
export const ROLE = { SUPER_ADMIN: 'Owner', SALES: 'Sales', SUPPORT: 'Support', BILLING: 'Finance', READ_ONLY: 'Read-only' };

export const ROLE_ORDER = ['SUPER_ADMIN', 'SALES', 'SUPPORT', 'BILLING', 'READ_ONLY'];

export const ROLE_CAN = {
  SUPER_ADMIN: 'Everything, and the only one who manages staff, email wording and addresses, and the app catalogue.',
  SALES: 'Demo requests, Explore links, extending trials and making an account from a demo request.',
  SUPPORT: 'A customer’s users (reset links, invitations, signing out), suspending and resuming, demo requests, Explore links, resending email.',
  BILLING: 'Plans and apps, trials, cancelling, suspending and resuming, pricing, payments and tax.',
  READ_ONLY: 'Sees what the others see. Changes nothing.',
};

/** May this role do something open to these roles? The owner may do everything. */
export const may = (role, ...roles) => role === 'SUPER_ADMIN' || roles.includes(role);

// Ops queues, payment dates and callback windows use the same India calendar.
const calendar = { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' };
export const day = d => d ? new Date(d).toLocaleDateString('en-IN', calendar) : '—';
export const when = d => d ? new Date(d).toLocaleString('en-IN', { ...calendar, hour: 'numeric', minute: '2-digit' }) : '—';

/* clor.in's names for the apps a plan carries. */
export const APP_NAMES = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance', projects: 'Projects' };

export const SELLABLE = ['accounting', 'people', 'attendance', 'payroll'];

/* Add-ons staff may put on a plan by hand (server: constants/pluginCatalog.ts, `grantable`). */
export const ADD_ONS = [
  { code: 'compliance', name: 'Compliance', blurb: 'GST returns with proof of filing, and period locks, in Admin center.', worksWith: ['accounting', 'payroll', 'people'] },
];
const addOn = (code) => ADD_ONS.find((a) => a.code === code);

/** An app's or add-on's name. */
export const appWord = (code) => APP_NAMES[code] || addOn(code)?.name || code;

/** False for an add-on with none of the apps it works with among `apps`; true for everything else. */
export const hostedIn = (code, apps) => !addOn(code) || addOn(code).worksWith.some((a) => [...apps].includes(a));

/** App names in words. People carries Attendance, so a plan with People reads "People (with Attendance)" and Attendance is not listed twice. */
export const appsText = (codes = []) => {
  if (!codes.length) return '—';
  const people = codes.includes('people');
  return codes
    .filter((c) => !(people && c === 'attendance'))
    .map((c) => (c === 'people' ? 'People (with Attendance)' : appWord(c)))
    .join(', ');
};

/* Each refusal reason in a few words, for tiles, filters and table cells (Access refused). */
export const REASON_SHORT = {
  APP_NOT_SUBSCRIBED: 'App not on their plan',
  SUBSCRIPTION_LAPSED: 'Subscription lapsed',
  NO_ROLE_GRANT: 'Role does not allow it',
  NO_MEMBERSHIP: 'Not a member of the company',
  MODULE_OFF: 'Feature switched off',
  TEAM_SCOPED: 'Own team only',
  APP_NOT_IN_ENGAGEMENT: 'Outside accountant, app not covered',
  SUPPORT_GRANT_CLOSED: 'CLOR support access ended',
  OPERATOR_ONLY: 'Not CLOR staff',
  COMPANY_ARCHIVED: 'Company archived',
  USER_LIMIT: 'User limit reached',
};

export const reasonShort = (code) => REASON_SHORT[code] || String(code || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

/** A count line that drops zero clauses: countLine([[3, 'open'], [0, 'urgent']]) → "3 open". `empty` when every clause is zero. */
export const countLine = (parts, empty = null, sep = ' · ') => {
  const kept = parts.filter(([n]) => Number(n) > 0).map(([n, words]) => (typeof words === 'function' ? words(n) : `${Number(n).toLocaleString('en-IN')} ${words}`));
  return kept.length ? kept.join(sep) : empty;
};

/* What each refusal reason code means (Access refused; server: services/ops/denials.ts). */
export const REASON = {
  APP_NOT_SUBSCRIBED: 'The app is not on the account’s subscription. An upsell signal.',
  SUBSCRIPTION_LAPSED: 'The account owns the app, but the subscription has lapsed.',
  NO_ROLE_GRANT: 'The person’s role in that company does not allow it.',
  NO_MEMBERSHIP: 'The person is not a member of that company or branch.',
  MODULE_OFF: 'The feature is switched off for the company or the account.',
  TEAM_SCOPED: 'The person sees only their own team.',
  APP_NOT_IN_ENGAGEMENT: 'An outside accountant whose engagement does not cover the app.',
  SUPPORT_GRANT_CLOSED: 'CLOR support access ended.',
  OPERATOR_ONLY: 'Someone who is not CLOR staff asked for the staff console.',
  COMPANY_ARCHIVED: 'The company is archived, so it is read-only.',
  USER_LIMIT: 'The account is at its user limit.',
};

/** Tell the console a change was made, so the menu counts (open tickets, approvals waiting) are read again. */
export const countsChanged = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('ops:changed'));
};

/** The props that tie a field to its error line: aria-invalid and aria-describedby. */
export const fieldErr = (errors, key, idBase = 'f') => (errors?.[key] ? { 'aria-invalid': true, 'aria-describedby': `${idBase}-${key}-err` } : {});

/**
 * A busy flag per row (Withdraw, Close, Take over): only the row being worked on is disabled,
 * and the same row cannot be sent twice. `run(id, fn)` returns fn's result; `busy(id)` is true while it runs.
 */
export function useRowBusy() {
  const [rows, setRows] = useState(() => new Set());
  const live = useRef(new Set());
  const run = async (id, fn) => {
    if (live.current.has(id)) return undefined;
    live.current.add(id);
    setRows(new Set(live.current));
    try {
      return await fn();
    } finally {
      live.current.delete(id);
      setRows(new Set(live.current));
    }
  };
  return { busy: (id) => rows.has(id), run };
}
