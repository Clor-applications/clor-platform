/** Words and rules the two Engagements screens share. */
import { APP_LABEL } from './outsideAccessModel';

export { APP_LABEL };
const DAY = 86_400_000;
export const SOON_DAYS = 7;

export const dateOf = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '');
export const appsWords = (apps) => (apps ? apps.map((a) => APP_LABEL[a] || a).join(', ') : 'Everything the company has');
export const peopleWords = (people) => (people?.length ? people.map((p) => p.name || 'Unnamed').join(', ') : 'Nobody');

/**
 * The tag a row gets, or null. Tags only on rows that need a look (DESIGN.md:
 * status tags on exception rows only); a running engagement with time left has none.
 */
export function tagFor(e, now = Date.now()) {
  if (e.status === 'REQUESTED') return { label: 'Waiting', tone: 'warn' };
  if (e.status === 'ACTIVE' && e.pendingChanges?.length) return { label: 'Change asked', tone: 'warn' };
  if (e.status === 'ACTIVE' && e.endsAt && Date.parse(e.endsAt) - now < SOON_DAYS * DAY) return { label: 'Ending soon', tone: 'warn' };
  if (e.status === 'DECLINED') return { label: 'Declined', tone: 'neutral' };
  if (e.status === 'ENDED' || e.status === 'CANCELLED') return { label: 'Ended', tone: 'neutral' };
  return null;
}

/** Open first (waiting at the top), then the rest newest first. */
export function ordered(rows) {
  const rank = (e) => (e.status === 'REQUESTED' ? 0 : e.status === 'ACTIVE' ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** A firm may renew in the last week of a running engagement, or after it ended. */
export const canRenew = (e, now = Date.now()) => e.status === 'ENDED' || (e.status === 'ACTIVE' && e.endsAt && Date.parse(e.endsAt) - now < SOON_DAYS * DAY);

const NAMES = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance', other: 'Other' };
/** The end-of-work summary as lines a person reads. */
export function summaryLines(s) {
  if (!s) return [];
  const lines = Object.entries(s.apps || {}).map(([app, a]) => {
    const bits = [a.added && `${a.added} added`, a.edited && `${a.edited} edited`, a.deleted && `${a.deleted} deleted`, a.other && `${a.other} other`].filter(Boolean);
    return `${NAMES[app] || app}: ${bits.join(', ')}`;
  });
  if (s.quiet?.length) lines.push(`No changes recorded in ${s.quiet.map((a) => NAMES[a] || a).join(', ')}`);
  return lines.length ? lines : ['No changes by the firm were recorded'];
}

/** A pending change in words. */
export function changeWords(c) {
  const p = c.payload || {};
  const bits = [];
  if ('apps' in p) bits.push(`apps: ${appsWords(p.apps ? String(p.apps).split(',') : null)}`);
  if (p.endsAt) bits.push(`ends ${dateOf(p.endsAt)}`);
  if (p.userIds?.length) bits.push(`${p.userIds.length} ${p.userIds.length === 1 ? 'person' : 'people'} named`);
  if (p.documents?.length) bits.push(`documents: ${p.documents.join(', ')}`);
  return bits.join('; ') || 'A change to the terms';
}
