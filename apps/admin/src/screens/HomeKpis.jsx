import React from 'react';
import { ArrowRight } from '@ui/components/ui/lineIcons';
import { rupees, securityOf } from './overviewFigures';
import { addDaysIso, istDay, todayIst } from '@ui/utils/dates';
import { IDLE_DAYS, idleMembers, seatHolders } from './usageModel';
import CoverageRing from './CoverageRing';
import { BooksGlyph } from '@ui/components/ui/product-icons/ProductIcons';

function Metric({ title, icon, tone, value, total, detail, children, action, open }) {
  return <section className="wsh-metric" aria-label={title} data-tone={tone}>
    <h2><span className="wsh-metric-icon"><BooksGlyph name={icon} size={20} /></span>{title}</h2>
    <div className="wsh-metric-body"><strong>{value}{total != null && <small> of {total}</small>}</strong>{children}</div>
    <p>{detail}</p>
    {open && <button type="button" className="ws-link" onClick={open}>{action}<ArrowRight size={15} aria-hidden="true" /></button>}
  </section>;
}

/* Each column counts active members by their most recent sign-in. A person occurs in only one column. */
function recentMembers(directory) {
  const today = todayIst();
  const dates = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i - 6));
  const byDay = new Map(dates.map(day => [day, 0]));
  for (const member of directory) {
    if (member.status !== 'ACTIVE' || !member.lastSignInAt) continue;
    const day = istDay(member.lastSignInAt);
    if (byDay.has(day)) byDay.set(day, byDay.get(day) + 1);
  }
  return dates.map(day => ({
    label: new Date(day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    count: byDay.get(day),
  }));
}

function accessSummary(directory) {
  const idle = idleMembers(directory);
  const never = idle.filter(m => m.days == null).length;
  const away = idle.length - never;
  return [
    never && `${never} never signed in`,
    away && `${away} away for ${IDLE_DAYS}+ days`,
  ].filter(Boolean).join(' · ');
}

export default function HomeKpis({ directory, bills, pending, seesPlan, go }) {
  const coverage = directory && securityOf(directory);
  const days = directory && recentMembers(directory);
  const holders = directory && seatHolders(directory);
  const summary = directory && accessSummary(directory);
  const review = summary && go('usage', { review: 'access' });
  const peak = Math.max(1, ...(days || []).map(day => day.count));
  return <div className="wsh-metrics">
    {coverage && <>
      <Metric title="Seats in use" icon="customers" tone="orange" value={holders} detail={summary || 'People with access to at least one app'}
        action={review ? 'Review access' : 'Plan & seats'} open={review || go('billing')}>
        <span className="wsh-seat-meter" aria-hidden="true"><i style={{ width: `${coverage.active ? holders * 100 / coverage.active : 0}%` }} /></span>
      </Metric>
      <Metric title="Signed in · last 7 days" icon="activity" tone="blue" value={days.reduce((sum, d) => sum + d.count, 0)} total={coverage.active} detail="Latest sign-in per active member, India time" action="View usage" open={go('usage')}>
        <span className="wsh-week-bars" role="img" aria-label={'Members by latest sign-in: ' + days.map(d => d.label + ', ' + d.count).join('; ')}>
          {days.map(d => <i key={d.label} data-empty={!d.count || undefined} style={{ height: d.count ? `${100 * d.count / peak}%` : '2px' }} />)}
        </span>
      </Metric>
      <Metric title="Two-step sign-in" icon="audit" tone="green" value={coverage.withTotp} total={coverage.active} detail={coverage.active === 0 ? 'No active members yet' : coverage.privilegedNo2fa ? `${coverage.privilegedNo2fa} privileged ${coverage.privilegedNo2fa === 1 ? 'member needs' : 'members need'} an authenticator` : 'All administrators have an authenticator'} action="Sign-in rules" open={go('security')}>
        {coverage.active > 0 && <CoverageRing percent={coverage.pct} />}
      </Metric>
    </>}
    {seesPlan && bills && <Metric title="Invoice balance" icon="invoice" tone="plum" value={rupees(bills.due)} detail={[
      bills.unpaid && `${bills.unpaid} unpaid · ${bills.overdue} overdue`,
      bills.underReview && `${bills.underReview} under review`,
      bills.paymentStarted && 'Check payment first',
    ].filter(Boolean).join(' · ') || 'No outstanding CLOR invoices'} action="Invoices" open={go('invoices') || go('billing')} />}
    {!seesPlan && pending != null && <Metric title="Pending invitations" icon="contacts" tone="plum" value={pending} detail="Invitations waiting for a reply" action="Invitations" open={go('invitations')} />}
  </div>;
}
