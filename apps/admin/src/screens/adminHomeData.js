import { dayTimeText } from '@ui/utils/errorWords';
import { hostForApp } from '@platform/appHosts';

/** What an app is to this company and this person right now (spec §18): never one universal "switched on". */
export function appState(app, tenant, myApps = null) {
  if (!app.available) return { key: 'soon', label: 'Coming soon', pill: 'ws-pill' };
  if ((tenant?.subscriptions || []).includes(app.id)) {
    /* Switched on for the company is not the same as open to this person: that takes a role. */
    if (Array.isArray(myApps) && !myApps.includes(app.id)) return { key: 'noaccess', label: 'Access not assigned', pill: 'ws-pill' };
    return { key: 'open', label: 'Active', pill: 'ws-pill ws-pill--ok' };
  }
  /* Unrestricted billing (no plan assigned) owns everything sellable; a plan names what it includes. */
  const onPlan = !tenant?.billing?.restricted || (tenant.billing.ownedApps || []).includes(app.id);
  return onPlan ? { key: 'off', label: 'Not switched on', pill: 'ws-pill ws-pill--off' } : { key: 'plan', label: 'Not in plan', pill: 'ws-pill' };
}

export const hostLabel = (id) => hostForApp(id, 'app.clor.in') || `${id}.clor.in`;

/* Whole rupees in the Indian grouping; payroll totals arrive in rupees. */
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** Today's lines, one per app that answered: a figure, what it counts, and one line of detail. Pure, for the tests. */
export function todayLines(today = {}) {
  const lines = [];
  const att = today.attendance;
  if (att && att.headcount != null) {
    const out = [att.onLeave ? `${att.onLeave} on leave` : null, att.absent ? `${att.absent} absent` : null, att.notMarked ? `${att.notMarked} not marked` : null].filter(Boolean);
    lines.push({
      app: 'attendance',
      screen: 'overview',
      value: att.holiday ? 'Holiday' : `${(att.present || 0) + (att.halfDay || 0)}`,
      note: att.holiday ? null : `of ${att.headcount}`,
      label: att.holiday ? att.holiday : 'In today',
      sub: att.holiday ? null : out.length ? out.join(' · ') : att.headcount ? 'Everyone is accounted for' : 'No one is tracked yet',
    });
  }
  const ppl = today.people;
  if (ppl && ppl.headcount != null) {
    const joined = (ppl.joinedThisMonth || []).length;
    const bday = (ppl.upcomingBirthdays || [])[0];
    lines.push({
      app: 'people',
      screen: 'home',
      value: `${ppl.headcount}`,
      label: ppl.headcount === 1 ? 'Person' : 'People',
      sub: [joined ? `${joined} joined this month` : null, bday ? `${bday.name}’s birthday ${bday.days === 0 ? 'today' : bday.days === 1 ? 'tomorrow' : `in ${bday.days} days`}` : null].filter(Boolean).join(' · ') || 'No one joined this month',
    });
  }
  const pay = today.payroll?.overview;
  if (pay) {
    const run = pay.currentRun;
    lines.push({
      app: 'payroll',
      screen: 'overview',
      value: run ? inr(run.net) : '—',
      label: pay.currentPeriod ? `${pay.currentPeriod.name} payroll` : 'Payroll',
      sub: run ? `${run.stage} · ${run.employeeCount} ${run.employeeCount === 1 ? 'person' : 'people'}` : pay.currentPeriod ? 'Pay run not started' : 'No open pay period',
    });
  }
  return lines;
}

export const dateWords = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

const inDays = (n) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

// The server rounds remaining time up. Zero already means the trial ended.
const trialEnded = renewal => renewal.daysLeft != null && renewal.daysLeft <= 0;
const trialTime = renewal => dayTimeText(renewal.endsAt) + ' IST';
export function trialTiming(renewal) {
  return (trialEnded(renewal) ? 'ended ' : 'ends ') + trialTime(renewal);
}
export const trialEndLabel = renewal => 'trial ' + trialTiming(renewal);

// The app access tier can stay ACTIVE on a trial or overdue plan.
export function accountPlanStatus(plan, renewal) {
  if (renewal?.status === 'trialing' && trialEnded(renewal)) return 'expired';
  return renewal?.status || plan?.status || (plan?.inGoodStanding ? 'active' : null);
}

/** What the subscription itself needs said (server: subscriptionWatch). Lapsed is the plan line's, said once. */
export function renewalNotice(renewal, planBad = false) {
  if (!renewal) return null;
  if (renewal.warn === 'trial-ending') {
    if (trialEnded(renewal)) return { tone: 'danger', title: 'Your trial has ended', sub: 'Ended on ' + trialTime(renewal) + '. Open Billing to review your plan options.' };
    const left = renewal.daysLeft === 1 ? 'within 24 hours' : inDays(renewal.daysLeft);
    return { tone: 'warn', title: 'Your trial ends ' + left, sub: 'On ' + trialTime(renewal) + '. Choose a plan to keep your apps open.' };
  }
  if (renewal.warn === 'ending') return { tone: 'warn', title: `Your plan stops ${inDays(renewal.daysLeft)}`, sub: `It is set to end on ${dateWords(renewal.endsAt)} and not renew.` };
  if (renewal.warn === 'lapsed' && !planBad) return { tone: 'danger', title: 'Your plan has lapsed', sub: 'Your data is safe; renew to keep working in your apps.' };
  return null;
}

/* The categories used to filter the queue. */
const AREA = { plan: 'Billing', overdue: 'Billing', renewal: 'Billing', unpaid: 'Billing', seats: 'Billing', outside: 'Members', inv: 'Members', na: 'Members', '2fa': 'Security', gstin: 'Companies', waiting: 'Apps', sync: 'Apps', tickets: 'Support', setup: 'Setup' };

export const areaOf = (key) => AREA[key] || AREA[String(key).split('-')[0]] || 'Other';

/** A seat row's second line: what is left, or that it is full. */
export function seatWords({ used, bought }) {
  if (bought == null) return 'No seat limit';
  if (used > bought) return `${used - bought} over the seats bought`;
  if (used === bought) return 'Every seat in use';
  const left = bought - used;
  return `${left} ${left === 1 ? 'seat' : 'seats'} free`;
}
