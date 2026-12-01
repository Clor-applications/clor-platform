import React from 'react';
import { ArrowRight } from 'lucide-react';
import { rupees, securityOf } from './overviewFigures';
import { seatHolders } from './usageModel';
import { ICON } from './wsKit';

function Metric({ title, icon: Icon, tone, value, total, detail, children, action, open }) {
  return <section className="wsh-metric" aria-label={title} data-tone={tone}>
    <h2><span className="wsh-metric-icon"><Icon size={18} aria-hidden="true" /></span>{title}</h2>
    <div className="wsh-metric-body"><strong>{value}{total != null && <small> of {total}</small>}</strong>{children}</div>
    <p>{detail}</p>
    {open && <button type="button" className="ws-link" onClick={open}>{action}<ArrowRight size={15} aria-hidden="true" /></button>}
  </section>;
}

/* Each column counts active members by their most recent sign-in. A person occurs in only one column. */
function recentMembers(directory) {
  const midnights = Array.from({ length: 7 }, (_, i) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + i - 6);
    return date;
  });
  const byDay = new Map(midnights.map(day => [day.getTime(), 0]));
  for (const member of directory) {
    if (member.status !== 'ACTIVE' || !member.lastSignInAt) continue;
    const day = new Date(member.lastSignInAt).setHours(0, 0, 0, 0);
    if (byDay.has(day)) byDay.set(day, byDay.get(day) + 1);
  }
  return midnights.map(day => ({ label: day.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), count: byDay.get(day.getTime()) }));
}

export default function HomeKpis({ directory, bills, pending, seesPlan, go }) {
  const coverage = directory && securityOf(directory);
  const days = directory && recentMembers(directory);
  const holders = directory && seatHolders(directory);
  const peak = Math.max(1, ...(days || []).map(day => day.count));
  return <div className="wsh-metrics">
    {coverage && <>
      <Metric title="Seats in use" icon={ICON.people} tone="orange" value={holders} detail="People with access to at least one app" action="Plan & seats" open={go('billing')}>
        <span className="wsh-seat-meter" aria-hidden="true"><i style={{ width: `${coverage.active ? holders * 100 / coverage.active : 0}%` }} /></span>
      </Metric>
      <Metric title="Signed in this week" icon={ICON.history} tone="blue" value={days.reduce((sum, d) => sum + d.count, 0)} total={coverage.active} detail="Active members in the last 7 days" action="Usage" open={go('usage')}>
        <span className="wsh-week-bars" role="img" aria-label={'Members by latest sign-in: ' + days.map(d => d.label + ', ' + d.count).join('; ')}>
          {days.map(d => <i key={d.label} data-empty={!d.count || undefined} style={{ height: d.count ? `${100 * d.count / peak}%` : '2px' }} />)}
        </span>
      </Metric>
      <Metric title="Two-step sign-in" icon={ICON.secure} tone="green" value={coverage.withTotp} total={coverage.active} detail={coverage.active === 0 ? 'No active members yet' : coverage.privilegedNo2fa ? `${coverage.privilegedNo2fa} privileged ${coverage.privilegedNo2fa === 1 ? 'member needs' : 'members need'} an authenticator` : 'All administrators have an authenticator'} action="Sign-in rules" open={go('security')}>
        {coverage.active > 0 && <svg className="wsh-coverage" role="img" viewBox="0 0 50 50" aria-label={`${coverage.pct}% of active members have an authenticator`}>
          <circle cx="25" cy="25" r="21" fill="none" stroke="rgb(var(--border))" strokeWidth="5" />
          <circle cx="25" cy="25" r="21" fill="none" stroke="rgb(var(--pos))" strokeWidth="5" pathLength="100" strokeDasharray={`${coverage.pct} 100`} transform="rotate(-90 25 25)" />
          <text x="25" y="25" dy=".35em" textAnchor="middle">{coverage.pct}%</text>
        </svg>}
      </Metric>
    </>}
    {seesPlan && bills && <Metric title="Invoice balance" icon={ICON.plan} tone="plum" value={rupees(bills.due)} detail={bills.unpaid ? `${bills.unpaid} unpaid · ${bills.overdue} overdue` : 'No outstanding CLOR invoices'} action="Invoices" open={go('invoices') || go('billing')} />}
    {!seesPlan && pending != null && <Metric title="Pending invitations" icon={ICON.invite} tone="plum" value={pending} detail="Invitations waiting for a reply" action="Invitations" open={go('invitations')} />}
  </div>;
}
