import { PEOPLE_SCREEN_ALIASES } from '@platform/includedApps';
import TimeRegisterTable from '@ui/components/list/TimeRegisterTable';
import React, { useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { ShieldCheck } from '@ui/components/ui/lineIcons';

import { EmptyState, PageHeader, SkeletonCard } from '@ui/components/ui/Primitives';
import { CountLine } from '@ui/components/ui/CountLine';
import { MoreButton } from '@ui/components/list/ListPageParts';
import { exportFormatFromKey, exportMenuItem, runListExport } from '@ui/components/list/exportMenu';
import { getPayrollReadiness, todayIst } from '../api/attendance';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { errorWords } from '@ui/utils/errorWords';

/**
 * Attendance → Period Closing → Payroll Readiness: the HR research's control
 * tower for one month. Every issue in the way of payroll — open days,
 * waiting approvals, unmatched punches, and the People / Payroll data that
 * would make a pay run fail — with who fixes it, the people blocking close,
 * and the money at stake (estimated from salaries, for those allowed to see
 * pay). Read-only: every fix opens the screen that makes it.
 */
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v) => (v == null ? '—' : inr.format(v));
const lastMonth = () => {
  const [y, m] = todayIst().slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};
const EXPORT_COLUMNS = [
  { key: 'name', label: 'Employee' },
  { key: 'code', label: 'Employee ID' },
  { key: 'problems', label: 'Issues to review', value: (r) => r.problems.join('; ') },
  { key: 'money', label: 'Pay at stake (estimate)', value: (r) => (r.money == null ? '' : r.money) },
];

const monthEnd = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

export default function PayrollReadiness({ peopleTimePage, openApp, openScreen, menuLabel, params = {}, updateParams }) {
  const [localMonth, setLocalMonth] = useState(lastMonth);
  const maxMonth = todayIst().slice(0, 7);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month || '') && params.month <= maxMonth ? params.month : localMonth;
  const selectMonth = (value) => {
    if (!value || value > maxMonth) return;
    if (updateParams) updateParams({ month: value });
    else setLocalMonth(value);
  };
  const readiness = useRequest(async () => ({ month, result: await getPayrollReadiness(month) }), [month]);
  const data = readiness.data?.month === month && !readiness.error ? readiness.data.result : null;
  const teamOnly = readiness.error?.data?.code === 'TEAM_SCOPED';
  const error = !teamOnly && readiness.error ? errorWords(readiness.error, 'check the month') : '';

  const issueAction = (issue) => {
    if (issue.app === 'payroll') return <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => openApp?.('payroll', issue.screen)}>Fix in Payroll</button>;
    const screen = (peopleTimePage && PEOPLE_SCREEN_ALIASES[issue.screen]) || issue.screen;
    const labels = { records: 'Review days', monthClose: 'Review month', confirmations: 'Review disputes', unmatched: 'Match punches' };
    let target;
    if (issue.screen === 'records') target = { from: month + '-01', to: monthEnd(month) };
    if (['register', 'monthClose', 'confirmations'].includes(issue.screen)) target = { month };
    return <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => openScreen?.(screen, target)}>{labels[issue.screen] || 'Review issue'}</button>;
  };
  const blockingIssues = data?.issues.filter((issue) => issue.blocks).length || 0;
  const figures = data && !teamOnly ? <CountLine
              label="Summary"
              items={[
                { key: 'affected', label: `of ${data.people.total} ${data.people.total === 1 ? 'employee' : 'employees'} with issues to review`, value: data.people.affected ?? data.blockers.length, tone: 'warn' },
                { key: 'blocking', label: blockingIssues === 1 ? 'payroll blocker' : 'payroll blockers', value: blockingIssues || 'No', tone: blockingIssues ? 'neg' : undefined },
                ...(data.payVisible && data.moneyAtRisk != null ? [{ key: 'pay', label: 'estimated pay at stake', value: money(data.moneyAtRisk), tone: 'neg' }] : []),
              ]}
            /> : null;
  return (
    <div className="space-y-3">
      <PageHeader
        entity="report"
        title={menuLabel || 'Payroll readiness'}
        summary={peopleTimePage ? figures : null}
        description={peopleTimePage ? undefined : "Review attendance issues and payroll blockers for the selected month."}
        actions={
          <span className="flex items-center gap-2">
            <input type="month" className="ui-input ui-ctl-compact !w-auto" value={month} max={maxMonth} onChange={(e) => selectMonth(e.target.value)} aria-label="Month" />
            {teamOnly ? null : <MoreButton
              items={[exportMenuItem('Export')]}
              onSelect={(k) => {
                const format = exportFormatFromKey(k);
                if (format && data) runListExport({ format, title: `Payroll readiness ${month}`, fileName: `Payroll readiness ${month}`, label: 'person/people', columns: data.payVisible ? EXPORT_COLUMNS : EXPORT_COLUMNS.filter(column => column.key !== 'money'), rows: data.blockers });
              }}
            />}
          </span>
        }
      />
      <div className="pb-8 space-y-4">
        <LoadFailed message={error} onRetry={readiness.reload} />
        {teamOnly ? (
          <div>
            {/* EmptyState shows no sentence under a heading, and here the reason is the point; it gets its own line. */}
            <EmptyState icon={ShieldCheck} title="Payroll readiness covers the whole company" />
            <div className="-mt-6 flex flex-col items-center gap-3 px-6 text-center">
              <p className="ui-caption">Your role sees your own team. Month close shows your team’s open days.</p>
              {openScreen ? <button type="button" className="ui-btn ui-btn-secondary" onClick={() => openScreen('monthClose', { month })}>Open month close</button> : null}
            </div>
          </div>
        ) : !data ? (
          error ? null : <SkeletonCard lines={8} />
        ) : (
          <>
            {!peopleTimePage && figures}
            {!data.payVisible ? <p className="ui-caption">Pay at stake is hidden: it needs permission to see salaries.</p> : null}

            {!data.issues.length ? (
              <EmptyState icon={ShieldCheck} title="Ready for payroll" description="No open days, nothing waiting for approval, and payroll has the details it needs for everyone." />
            ) : (
              <section className="space-y-3" aria-label="Issues">
                {data.issues.map((i) => (
                  <article key={i.key} className="ui-card p-4 space-y-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`ui-pill ui-pill-${i.blocks ? 'neg' : 'warn'}`}>{i.blocks ? 'Blocks payroll' : i.requiresConfirmation ? 'Confirm at month close' : 'Review'}</span>
                          <span className="ui-caption">{i.source}</span>
                        </div>
                        <h2 className="ui-t-sec">
                          {i.title} <span className="tabular-nums">· {i.count}</span>
                          {data.payVisible && i.money != null ? <span className="tabular-nums"> · {money(i.money)} at stake</span> : null}
                        </h2>
                      </div>
                      {issueAction(i)}
                    </div>
                    <p className="text-sm">{i.why}</p>
                    <p className="ui-caption">Who fixes it: {i.owner}</p>
                  </article>
                ))}
              </section>
            )}

            {data.blockers.length ? (
              <section className="ui-list-surface overflow-hidden" aria-labelledby="blockers-h">
                <div className="px-4 pt-4 pb-2">
                  <h2 id="blockers-h" className="ui-t-sec">Employees with unresolved issues</h2>
                  <p className="ui-caption">Open an employee to review their attendance for this month.</p>
                </div>
                <div className="ui-table-scroll">
                  <TimeRegisterTable enabled={peopleTimePage} register="PayrollReadiness" required={['Employee']} className="ui-table w-full">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Issues to review</th>
                        {data.payVisible ? <th className="ui-num">Pay at stake</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {data.blockers.map((p) => (
                        <tr key={p.employeeId}>
                          <td>
                            <button type="button" className="ui-link text-left" onClick={() => openScreen?.('records', { employeeId: p.employeeId, from: `${month}-01`, to: monthEnd(month) })}>
                              {p.name}{p.code ? ` · ${p.code}` : ''}
                            </button>
                          </td>
                          <td className="whitespace-normal">{p.problems.join(' · ')}</td>
                          {data.payVisible ? <td className="ui-num tabular-nums">{money(p.money)}</td> : null}
                        </tr>
                      ))}
                    </tbody>
                  </TimeRegisterTable>
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
