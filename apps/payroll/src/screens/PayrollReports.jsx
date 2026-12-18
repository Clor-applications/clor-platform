import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PartsRing } from '@ui/components/ui/FigureViews';
import { topParts } from '@ui/components/ui/topParts';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { AlertTriangle, Download } from '@ui/components/ui/lineIcons';

import { PageHeader, SkeletonCard, EmptyState } from '@ui/components/ui/Primitives';
import { SlowNote } from '@ui/picks/round60';
import { notify } from '@ui/components/ui/notify';
import { downloadCsv } from '@ui/utils/csv';
import { requestOpenScreen } from '@platform/context';
import { ESIC_COLUMNS, checklistLine, esicRow } from '../components/filingChecks';
import { getSalaryRegister, getStatutoryReport, getVarianceReport, getCostReport, getFilings, listReportPeriods } from '../api/payrollReports';
import { formatMoneyCompact, rupees as money, moneyCell } from '@ui/utils/money';
import { errorWords } from '@ui/utils/errorWords';
import { dateWords } from '@ui/utils/dates';

/**
 * Payroll reports.
 *
 * Four reports rather than sixteen, chosen because they answer the four
 * questions somebody actually has: what did we pay, what do we owe the
 * government, what looks wrong, and where did the money go. A list of sixteen
 * report names is a menu nobody reads; these are the ones that get opened.
 *
 * Every figure is read from payslips, which do not change — so a month nobody
 * has run is empty here rather than estimated, and the screen says so.
 */

const REPORTS = [
  { id: 'register', label: 'Salary register', hint: 'Everybody, every component. The one an auditor asks for.' },
  { id: 'statutory', label: 'Statutory', hint: 'What is owed to provident fund, ESI, professional tax and income tax.' },
  { id: 'filings', label: 'Returns to file', hint: 'The PF ECR, the ESIC upload, and professional tax and Labour Welfare Fund by state.' },
  { id: 'variance', label: 'What changed', hint: 'Who moved since last month, and every new joiner.' },
  { id: 'cost', label: 'Cost by department', hint: 'Where the money went.' },
];

const SCHEME_NAMES = {
  PF: 'Provident fund (PF)',
  ESI: 'Employees’ State Insurance (ESI)',
  PT: 'Professional tax (PT)',
  TDS: 'Income tax withheld (TDS)',
  LWF: 'Labour welfare fund (LWF)',
};


/* The sign belongs outside the currency symbol: "−₹6,360", never "₹-6,360". */
const signedMoney = (n) => {
  if (n == null) return '—';
  const v = Number(n);
  return `${v < 0 ? '−' : v > 0 ? '+' : ''}${money(Math.abs(v))}`;
};

const signedPercent = (n) => {
  if (n == null) return '—';
  const v = Number(n);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}%`;
};

export default function PayrollReports({ menuLabel, params } = {}) {
  const [report, setReport] = useState(() => REPORTS.some(({ id }) => id === params?.report) ? params.report : 'register');
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params?.month || '') ? params.month : '';
  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = useState('');
  const [threshold, setThreshold] = useState(5);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    listReportPeriods()
      .then(({ periods: rows, defaultPeriodId }) => {
        setPeriods(rows);
        const monthPeriod = month && rows.find((p) => p.startDate?.startsWith(month) && p.endDate?.startsWith(month) && !['WEEKLY', 'FORTNIGHTLY'].includes(p.frequency));
        setPeriodId(month ? monthPeriod?.id || '' : defaultPeriodId);
      })
      .catch((e) => setError(errorWords(e, 'load payroll periods')));
  }, [month]);

  /* Round 60 slowload A: Cancel stops waiting; a run that answers after Cancel is not shown. */
  const run = useRef(0);
  const cancel = () => {
    run.current += 1;
    setLoading(false);
    setError('Stopped. Choose the report or month again to run it.');
  };
  const load = useCallback(async () => {
    if (!periodId) {
      setLoading(false);
      return;
    }
    const mine = (run.current += 1);
    setLoading(true);
    try {
      const filters = { periodId, ...(report === 'variance' ? { threshold } : {}) };
      const fetcher =
        report === 'statutory'
          ? getStatutoryReport
          : report === 'filings'
            ? getFilings
            : report === 'variance'
            ? getVarianceReport
            : report === 'cost'
              ? getCostReport
              : getSalaryRegister;
      /*
       * Tagged with the report it answers.
       *
       * Choosing a different report re-renders immediately, while this is
       * still in flight — so without the tag the new report's table renders
       * against the previous one's payload and reads a field that is not
       * there. Tagging rather than clearing keeps the old table on screen
       * until the new one is ready, instead of flashing empty.
       */
      const payload = await fetcher(filters);
      if (mine !== run.current) return;
      setData({ report, payload });
      setError('');
    } catch (e) {
      if (mine !== run.current) return;
      setError(errorWords(e, 'run that report'));
      setData(null);
    } finally {
      if (mine === run.current) setLoading(false);
    }
  }, [report, periodId, threshold]);

  useEffect(() => {
    load();
  }, [load]);

  const periodName = useMemo(() => periods.find((p) => p.id === periodId)?.name || 'payroll', [periods, periodId]);

  /* Only ever the payload for the report currently chosen. */
  const shown = data?.report === report ? data.payload : null;
  const hasRows = shown && (report === 'statutory' ? shown.schemes?.length > 0 : report === 'filings' ? shown.slips > 0 : shown.rows?.length > 0);

  const exportCsv = () => {
    try {
      if (report === 'register') {
        downloadCsv({
          fileName: `Salary register ${periodName}`,
          columns: [
            { key: 'employeeCode', label: 'Code' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'runNumber', label: 'Pay run' },
            { key: 'runStatus', label: 'Run status' },
            { key: 'paymentStatus', label: 'Payment status' },
            ...shown.columns.map((c) => ({ key: c.code, label: c.name, value: (r) => Number(r.amounts[c.code] || 0).toFixed(2) })),
            { key: 'grossEarnings', label: 'Gross', value: (r) => r.grossEarnings.toFixed(2) },
            { key: 'totalDeductions', label: 'Deductions', value: (r) => r.totalDeductions.toFixed(2) },
            { key: 'netPay', label: 'Net pay', value: (r) => r.netPay.toFixed(2) },
            { key: 'employerCost', label: 'Company pays', value: (r) => r.employerCost.toFixed(2) },
          ],
          rows: shown.rows,
        });
      } else if (report === 'statutory') {
        downloadCsv({
          fileName: `Statutory ${periodName}`,
          columns: [
            { key: 'scheme', label: 'Scheme' },
            { key: 'employeeCode', label: 'Code' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'uan', label: 'UAN' },
            { key: 'pan', label: 'PAN' },
            { key: 'wage', label: 'Wages', value: (r) => Number(r.wage).toFixed(2) },
            { key: 'employee', label: 'Employee share', value: (r) => Number(r.employee).toFixed(2) },
            { key: 'employer', label: 'Employer share', value: (r) => Number(r.employer).toFixed(2) },
          ],
          rows: shown.schemes.flatMap((s) => s.rows.map((r) => ({ ...r, scheme: SCHEME_NAMES[s.scheme] || s.scheme }))),
        });
      } else if (report === 'variance') {
        downloadCsv({
          fileName: `What changed ${periodName}`,
          columns: [
            { key: 'employeeCode', label: 'Code' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'previousPeriodName', label: 'Comparison period' },
            { key: 'previousNetPay', label: 'Previous net pay', value: (r) => (r.previousNetPay == null ? '' : Number(r.previousNetPay).toFixed(2)) },
            { key: 'periodName', label: 'Report period' },
            { key: 'netPay', label: 'Net pay', value: (r) => Number(r.netPay).toFixed(2) },
            { key: 'change', label: 'Change', value: (r) => (r.change == null ? '' : Number(r.change).toFixed(2)) },
            { key: 'percent', label: 'Percent', value: (r) => (r.percent == null ? '' : String(r.percent)) },
            { key: 'isNew', label: 'First payslip', value: (r) => (r.isNew ? 'Yes' : '') },
          ],
          rows: shown.rows,
        });
      } else {
        downloadCsv({
          fileName: `Cost by department ${periodName}`,
          columns: [
            { key: 'department', label: 'Department' },
            { key: 'headcount', label: 'People' },
            { key: 'gross', label: 'Gross', value: (r) => Number(r.gross).toFixed(2) },
            { key: 'deductions', label: 'Deductions', value: (r) => Number(r.deductions).toFixed(2) },
            { key: 'net', label: 'Net pay', value: (r) => Number(r.net).toFixed(2) },
            { key: 'employerCost', label: 'Company pays', value: (r) => Number(r.employerCost).toFixed(2) },
          ],
          rows: shown.rows,
        });
      }
      notify.success('Downloaded.');
    } catch (e) {
      notify.error(errorWords(e, 'build that file'));
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader
        entity="report"
        title={menuLabel || 'Reports'}
        description="Reports use approved payroll, including pay that is still owed."
        actions={
          report === 'filings' ? null : (
            <button type="button" className="ui-btn ui-btn-secondary" onClick={exportCsv} disabled={!hasRows}>
              <Download size={16} aria-hidden="true" /> Download
            </button>
          )
        }
      />
      <div className="px-5 lg:px-7 pb-8 space-y-4">

      <LoadFailed message={error} onRetry={load} />

      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[14rem] max-w-sm">
          <label className="ui-label" htmlFor="report-kind">Report</label>
          <select id="report-kind" className="ui-select w-full" value={report} onChange={(e) => setReport(e.target.value)}>
            {REPORTS.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
          <span className="ui-caption">{REPORTS.find((r) => r.id === report)?.hint}</span>
        </div>
        <div className="min-w-[12rem]">
          <label className="ui-label" htmlFor="report-period">Month</label>
          <select id="report-period" className="ui-select w-full" value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
            {month && !periodId && periods.length ? <option value="" disabled>Choose a period</option> : null}
            {periods.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        {report === 'variance' ? (
          <div className="w-32">
            <label className="ui-label" htmlFor="report-threshold">Bigger than</label>
            <input
              id="report-threshold"
              type="text" inputMode="decimal"
              min="0"
              max="100"
              className="ui-input ui-num w-full"
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value) || 0)}
            />
            <span className="ui-caption">percent</span>
          </div>
        ) : null}
      </div>

      {loading ? (
        <>
          <SlowNote busy onCancel={cancel} />
          <SkeletonCard lines={6} />
        </>
      ) : !periods.length ? (
        <EmptyState
          title="No periods in the pay calendar yet"
          description="A report covers a month. Add one under Settings → Pay calendar."
          describe
          action={
            <button type="button" className="ui-btn ui-btn-primary" onClick={() => requestOpenScreen('periods')}>
              Open Pay calendar
            </button>
          }
        />
      ) : month && !periodId ? (
        <EmptyState title="No pay period for this month" description={`Payroll has no monthly period for ${month}. Choose another period to see its report.`} describe />
      ) : report === 'filings' && !hasRows && shown?.waiting > 0 ? (
        <EmptyState
          title="This month's payroll is not approved yet"
          description={`${shown.waiting} ${shown.waiting === 1 ? 'payslip is' : 'payslips are'} still being worked on. The files to upload are made from approved payslips only, so the figures filed are the figures signed off. Approve the payroll and they fill in.`}
        />
      ) : report === 'variance' && !hasRows && shown?.totalSlips > 0 ? (
        <EmptyState title="No changes meet the threshold" description={`Approved payroll exists for this period. Lower the ${shown.threshold}% threshold to see smaller changes.`} />
      ) : !hasRows ? (
        <EmptyState
          title="No results for this period"
          description="Only approved payroll is included in reports."
        />
      ) : report === 'register' ? (
        <Register data={shown} />
      ) : report === 'statutory' ? (
        <Statutory data={shown} />
      ) : report === 'filings' ? (
        <Filings data={shown} periodName={periodName} />
      ) : report === 'variance' ? (
        <Variance data={shown} />
      ) : (
        <Cost data={shown} />
      )}
      </div>
    </div>
  );
}

/**
 * The salary register. It opens short: each person's gross, deductions and
 * take-home. A row opens into that person's parts; "Show every part" lays out
 * the full table an auditor asks for. Both read the same payslip figures.
 */
function Register({ data }) {
  const [full, setFull] = useState(false);
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id) => setOpen((was) => {
    const next = new Set(was);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const switcher = (
    <div className="flex justify-end px-4 py-2" style={{ borderBottom: '1px solid rgb(var(--border))' }}>
      <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" aria-pressed={full} onClick={() => setFull((f) => !f)}>
        {full ? 'Show the short register' : 'Show every part'}
      </button>
    </div>
  );
  if (full) return <FullRegister data={data} switcher={switcher} />;
  const parts = (r, type) => data.columns.filter((c) => c.type === type && r.amounts[c.code]);
  return (
    <div className="ui-list-surface overflow-hidden">
      {switcher}
      <div className="ui-table-scroll">
        <table className="ui-table w-full">
          <thead>
            <tr>
              <th scope="col">Employee</th>
              <th scope="col" className="ui-col-h-right">Gross</th>
              <th scope="col" className="ui-col-h-right">Deductions</th>
              <th scope="col" className="ui-col-h-right">Net pay</th>
            </tr>
          </thead>
          <tbody className="ui-rows">
            {data.rows.map((r) => {
              const isOpen = open.has(r.slipId);
              return (
                <React.Fragment key={r.slipId}>
                  <tr>
                    <td className="ui-col-entity">
                      <button type="button" className="text-left" aria-expanded={isOpen} onClick={() => toggle(r.slipId)}>
                        <span aria-hidden="true" className="ui-caption mr-1">{isOpen ? '▾' : '▸'}</span>
                        {r.employeeName}
                        {r.employeeCode ? <span className="ui-caption"> · {r.employeeCode}</span> : null}
                      </button>
                      {r.runNumber ? <span className="ui-caption block">{r.runNumber} · {r.runStatus.toLowerCase()} · {r.paymentStatus === 'PAID' ? 'Paid' : 'Unpaid'}</span> : null}
                    </td>
                    <td className="ui-col-amount">{moneyCell(r.grossEarnings)}</td>
                    <td className="ui-col-amount">{moneyCell(r.totalDeductions)}</td>
                    <td className="ui-col-amount">{moneyCell(r.netPay)}</td>
                  </tr>
                  {isOpen ? (
                    <tr>
                      <td colSpan={4}>
                        <div className="grid gap-4 py-1 sm:grid-cols-2">
                          {[['EARNING', 'Earnings'], ['DEDUCTION', 'Deductions']].map(([type, label]) => (
                            <div key={type}>
                              <p className="ui-label">{label}</p>
                              {parts(r, type).length ? (
                                <dl aria-label={`${r.employeeName} ${label.toLowerCase()}`}>
                                  {parts(r, type).map((c) => (
                                    <div key={c.code} className="flex items-baseline justify-between gap-3 py-1 text-sm">
                                      <dt>{c.name}</dt>
                                      <dd className="text-right tabular-nums">{money(r.amounts[c.code])}</dd>
                                    </div>
                                  ))}
                                </dl>
                              ) : <p className="ui-caption py-1">None</p>}
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td className="ui-col-entity">{data.totals.headcount} {data.totals.headcount === 1 ? 'person' : 'people'}</td>
              <td className="ui-col-amount">{moneyCell(data.totals.grossEarnings, { zero: true })}</td>
              <td className="ui-col-amount">{moneyCell(data.totals.totalDeductions, { zero: true })}</td>
              <td className="ui-col-amount">{moneyCell(data.totals.netPay, { zero: true })}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

const FullRegister = ({ data, switcher }) => (
  <div className="ui-list-surface overflow-hidden">
    {switcher}
    <div className="ui-table-scroll">
      <table className="ui-table ui-table-sticky w-full">
        <thead>
          <tr>
            <th scope="col">Employee</th>
            {data.columns.map((c) => (
              <th key={c.code} scope="col" className="ui-col-h-right">{c.name}</th>
            ))}
            <th scope="col" className="ui-col-h-right">Gross</th>
            <th scope="col" className="ui-col-h-right">Deductions</th>
            <th scope="col" className="ui-col-h-right">Net pay</th>
          </tr>
        </thead>
        <tbody className="ui-rows">
          {data.rows.map((r) => (
            <tr key={r.slipId}>
              <td className="ui-col-entity">
                {r.employeeName}
                {r.employeeCode ? <span className="ui-caption"> · {r.employeeCode}</span> : null}
                {r.runNumber ? <span className="ui-caption block">{r.runNumber} · {r.runStatus.toLowerCase()} · {r.paymentStatus === 'PAID' ? 'Paid' : 'Unpaid'}</span> : null}
              </td>
              {data.columns.map((c) => (
                <td key={c.code} className="ui-col-amount">{r.amounts[c.code] ? money(r.amounts[c.code]) : '—'}</td>
              ))}
              <td className="ui-col-amount">{moneyCell(r.grossEarnings)}</td>
              <td className="ui-col-amount">{moneyCell(r.totalDeductions)}</td>
              <td className="ui-col-amount">{moneyCell(r.netPay)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="ui-col-entity">{data.totals.headcount} {data.totals.headcount === 1 ? 'person' : 'people'}</td>
            {data.columns.map((c) => (
              <td key={c.code} className="ui-col-amount">{data.totals.amounts[c.code] ? money(data.totals.amounts[c.code]) : '—'}</td>
            ))}
            <td className="ui-col-amount">{moneyCell(data.totals.grossEarnings, { zero: true })}</td>
            <td className="ui-col-amount">{moneyCell(data.totals.totalDeductions, { zero: true })}</td>
            <td className="ui-col-amount">{moneyCell(data.totals.netPay, { zero: true })}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
);

const Statutory = ({ data }) => (
  <div className="space-y-4">
    {data.schemes.map((s) => (
      <section key={s.scheme} className="ui-list-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3" style={{ borderBottom: '1px solid rgb(var(--border))' }}>
          <div className="ui-sec-head">{SCHEME_NAMES[s.scheme] || s.scheme}</div>
          <div className="ui-caption">
            {s.count} {s.count === 1 ? 'person' : 'people'} · {money(s.employee)} withheld
            {s.employer ? ` · ${money(s.employer)} from the company` : ''} · {money(s.total)} owed
          </div>
        </div>
        <div className="ui-table-scroll">
          <table className="ui-table ui-table-sticky w-full">
            <thead>
              <tr>
                <th scope="col">Employee</th>
                <th scope="col">{s.scheme === 'PF' ? 'UAN' : s.scheme === 'ESI' ? 'ESI number' : 'PAN'}</th>
                <th scope="col" className="ui-col-h-right">Wages</th>
                <th scope="col" className="ui-col-h-right">Employee share</th>
                <th scope="col" className="ui-col-h-right">Employer share</th>
              </tr>
            </thead>
            <tbody className="ui-rows">
              {s.rows.map((r) => (
                <tr key={r.employeeId}>
                  <td className="ui-col-entity">
                    {r.employeeName}
                    {r.employeeCode ? <span className="ui-caption"> · {r.employeeCode}</span> : null}
                  </td>
                  <td className="ui-col-meta">
                    {(s.scheme === 'PF' ? r.uan : s.scheme === 'ESI' ? r.esiNumber : r.pan) || (
                      <span className="inline-flex items-center gap-1">
                        <AlertTriangle size={13} aria-hidden="true" style={{ color: 'rgb(var(--warn-ink))' }} /> not on file
                      </span>
                    )}
                  </td>
                  <td className="ui-col-amount">{moneyCell(r.wage)}</td>
                  <td className="ui-col-amount">{moneyCell(r.employee)}</td>
                  <td className="ui-col-amount">{r.employer ? money(r.employer) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    ))}
  </div>
);

const Variance = ({ data }) => (
  <div className="ui-list-surface overflow-hidden">
    <div className="px-4 py-3" style={{ borderBottom: '1px solid rgb(var(--border))' }}>
      <div className="ui-sec-head">
        {data.count} of {data.totalSlips} employee pay totals worth a second look
      </div>
      <p className="ui-caption">
        People whose approved net pay changed by {data.threshold}% or more since their previous period, and people with their first approved pay.
      </p>
    </div>
    <div className="ui-table-scroll">
      <table className="ui-table ui-table-sticky w-full">
        <thead>
          <tr>
            <th scope="col">Employee</th>
            <th scope="col">Comparison period</th>
            <th scope="col" className="ui-col-h-right">Previous net pay</th>
            <th scope="col" className="ui-col-h-right">Net pay</th>
            <th scope="col" className="ui-col-h-right">Change</th>
            <th scope="col" className="ui-col-h-right">Percent</th>
            <th scope="col">Why it is here</th>
          </tr>
        </thead>
        <tbody className="ui-rows">
          {data.rows.map((r) => (
            <tr key={r.slipId}>
              <td className="ui-col-entity">
                {r.employeeName}
                {r.employeeCode ? <span className="ui-caption"> · {r.employeeCode}</span> : null}
              </td>
              <td className="ui-col-meta">{r.previousPeriodName || '—'}</td>
              <td className="ui-col-amount">{r.previousNetPay == null ? '—' : money(r.previousNetPay)}</td>
              <td className="ui-col-amount">{moneyCell(r.netPay)}</td>
              <td className="ui-col-amount">{signedMoney(r.change)}</td>
              <td className="ui-col-amount">{signedPercent(r.percent)}</td>
              <td className="ui-col-meta">{r.isNew ? 'First payslip' : 'Moved more than the threshold'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);

function Cost({ data }) {
  const parts = topParts(data.rows.map(({ department, employerCost }) => ({
    key: `department:${department}`, label: department, value: employerCost,
  })), 'Other departments');
  const canChart = parts.length > 0 && data.rows.every((row) => Number.isFinite(row.employerCost) && row.employerCost >= 0);
  return (
    <>
      {canChart ? (
        <section className="ui-list-surface p-4" aria-labelledby="payroll-cost-share">
          <h2 id="payroll-cost-share" className="ui-t-sec">Employer cost share</h2>
          <PartsRing
            label="Employer cost by department"
            parts={parts}
            middle={formatMoneyCompact(data.totals.employerCost)}
            middleWords="total cost"
            formatValue={(value) => moneyCell(value, { zero: true })}
            showShares
          />
        </section>
      ) : null}
      <div className="ui-list-surface overflow-hidden">
        <div className="ui-table-scroll">
          <table className="ui-table ui-table-sticky w-full">
            <thead>
              <tr>
                <th scope="col">Department</th>
                <th scope="col" className="ui-col-h-right">People</th>
                <th scope="col" className="ui-col-h-right">Gross</th>
                <th scope="col" className="ui-col-h-right">Deductions</th>
                <th scope="col" className="ui-col-h-right">Net pay</th>
                <th scope="col" className="ui-col-h-right">Company pays</th>
              </tr>
            </thead>
            <tbody className="ui-rows">
              {data.rows.map((r) => (
                <tr key={r.department}>
                  <td className="ui-col-entity">{r.department}</td>
                  <td className="ui-col-amount">{r.headcount}</td>
                  <td className="ui-col-amount">{moneyCell(r.gross)}</td>
                  <td className="ui-col-amount">{moneyCell(r.deductions)}</td>
                  <td className="ui-col-amount">{moneyCell(r.net)}</td>
                  <td className="ui-col-amount">{moneyCell(r.employerCost)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="ui-col-entity">Everybody</td>
                <td className="ui-col-amount">{data.totals.headcount}</td>
                <td className="ui-col-amount">{moneyCell(data.totals.gross, { zero: true })}</td>
                <td className="ui-col-amount">{moneyCell(data.totals.deductions, { zero: true })}</td>
                <td className="ui-col-amount">{moneyCell(data.totals.net, { zero: true })}</td>
                <td className="ui-col-amount">{moneyCell(data.totals.employerCost, { zero: true })}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </>
  );
}

/** The ESIC monthly contribution upload: a sheet with the template's header row and one row per person, nothing above it. */
async function downloadEsic(fileName, rows) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const header = ESIC_COLUMNS.map((value) => ({ value, type: String, fontWeight: 'bold' }));
  const body = rows.map((r) =>
    esicRow(r).map((value, i) => (i === 2 || i === 3 || i === 4 ? { value, type: Number } : { value, type: String }))
  );
  await writeXlsxFile([header, ...body], { sheet: 'Sheet1' }).toFile(`${fileName}.xlsx`);
}

/** A plain-text file, as the EPFO portal takes the ECR. */
function downloadText(fileName, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* "Fix" opens the person's payroll details, where the UAN or IP number is typed (round 26 pick). */
const fixPerson = (employeeId) => requestOpenScreen('assignments', { employeeId, tab: 'details' });

const Problems = ({ rows, fixable = false }) =>
  rows.length ? (
    <ul className="space-y-1 px-4 pb-3 text-sm" aria-label="Left out">
      {rows.map((p) => (
        <li key={p.employeeId} className="flex items-start gap-2">
          <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" style={{ color: 'rgb(var(--warn-ink))' }} />
          <span className="min-w-0 flex-1">
            <span>{p.name}</span>: {p.message}
          </span>
          {fixable && p.kind ? (
            <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm shrink-0" onClick={() => fixPerson(p.employeeId)} aria-label={`Fix ${p.name}`}>
              Fix
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  ) : null;

function FilingCard({ title, summary, note, problems, checklist, onDownload, disabled, label, children }) {
  return (
    <section className="ui-list-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="ui-sec-head">{title}</div>
          <div className="ui-caption">{summary}</div>
        </div>
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={onDownload} disabled={disabled}>
          <Download size={14} aria-hidden="true" /> {label}
        </button>
      </div>
      {checklist ? (
        <p className="px-4 pb-2 text-sm" aria-label="Check before you download">
          {checklistLine(checklist)}
        </p>
      ) : null}
      {children}
      <Problems rows={problems} fixable={Boolean(checklist)} />
      {note ? <p className="ui-caption px-4 pb-3">{note}</p> : null}
    </section>
  );
}


/** One row per state (and collection): the return, when it is due, and what it carries. */
function StateReturns({ rows, periodLabel, showEmployer = false }) {
  if (!rows.length) return null;
  return (
    <div className="ui-table-scroll" style={{ borderTop: '1px solid rgb(var(--border))' }}>
      <table className="ui-table w-full">
        <thead>
          <tr>
            <th scope="col">State</th>
            <th scope="col">{periodLabel}</th>
            <th scope="col">Return</th>
            <th scope="col" className="ui-col-h-center">Due</th>
            <th scope="col" className="ui-col-h-right">People</th>
            <th scope="col" className="ui-col-h-right">Employee share</th>
            {showEmployer ? <th scope="col" className="ui-col-h-right">Employer share</th> : null}
            <th scope="col" className="ui-col-h-right">Total</th>
          </tr>
        </thead>
        <tbody className="ui-rows">
          {rows.map((r) => (
            <tr key={`${r.state}|${r.fund || ''}|${r.period || r.collection}`}>
              <td className="ui-col-meta">{r.state}</td>
              <td className="ui-col-meta">{r.period || r.collection || '—'}</td>
              <td className="ui-col-meta" style={{ whiteSpace: 'normal', minWidth: '14rem', maxWidth: '22rem' }}>
                {r.form}
                <span className="ui-caption block" style={{ whiteSpace: 'normal' }}>{r.how}</span>
              </td>
              <td className="ui-col-date ui-col-h-center">
                {dateWords(r.dueDate)}
                {r.dueKnown ? null : <span className="ui-caption block">Confirm with the state</span>}
              </td>
              <td className="ui-col-amount">{r.people}</td>
              <td className="ui-col-amount">{moneyCell(r.employee)}</td>
              {showEmployer ? (
                <td className="ui-col-amount">
                  {money(r.employer)}
                  {r.employerTopUp ? <span className="ui-caption block">+ {money(r.employerTopUp)} to reach the {money(r.employerMinimum)} minimum</span> : null}
                </td>
              ) : null}
              <td className="ui-col-amount">{moneyCell(r.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function Filings({ data, periodName }) {
  const { ecr, esic, pt, lwf } = data;
  const done = (fn) => {
    try {
      fn();
      notify.success('Downloaded.');
    } catch (e) {
      notify.error(errorWords(e, 'build that file'));
    }
  };
  const doneAsync = async (fn) => {
    try {
      await fn();
      notify.success('Downloaded.');
    } catch (e) {
      notify.error(errorWords(e, 'build that file'));
    }
  };
  return (
    <div className="space-y-4">
      <FilingCard
        title="Provident fund: ECR (electronic challan cum return)"
        label="Download PF ECR"
        checklist={ecr.checklist}
        summary={
          ecr.rows.length
            ? `${plural(ecr.totals.members, 'member', 'members')} · PF wages ${money(ecr.totals.epfWages)} · employees ${money(ecr.totals.employee)} · pension ${money(ecr.totals.eps)} · company PF ${money(ecr.totals.epf)}`
            : 'Nobody had PF deducted this month.'
        }
        problems={ecr.problems}
        disabled={!ecr.rows.length}
        onDownload={() => done(() => downloadText(`ECR ${periodName}.txt`, ecr.text))}
        note="Upload on the EPFO employer portal under ECR Upload. Admin and EDLI charges are added by the portal on the challan."
      />
      <FilingCard
        title="ESI: monthly contribution"
        label="Download ESIC file"
        checklist={esic.checklist}
        summary={
          esic.rows.length
            ? `${plural(esic.totals.people, 'person', 'people')} · wages ${money(esic.totals.wages)} · employees ${money(esic.totals.employee)} · company ${money(esic.totals.employer)}`
            : 'Nobody had ESI deducted this month.'
        }
        problems={esic.problems}
        disabled={!esic.rows.length}
        onDownload={() => doneAsync(() => downloadEsic(`ESIC ${periodName}`, esic.rows))}
        note="An Excel file in the ESIC monthly contribution template's columns and order. Upload it on the ESIC employer portal under Monthly Contribution; if the portal asks for the older Excel format, open the file and save it as Excel 97-2003 first."
      />
      <FilingCard
        title="Professional tax"
        label="Download PT by state"
        summary={
          pt.states.length
            ? pt.states.map((s) => `${s.state}: ${plural(s.people, 'person', 'people')}, ${money(s.total)}`).join(' · ')
            : 'Nobody had professional tax deducted this month.'
        }
        problems={pt.problems}
        disabled={!pt.rows.length}
        onDownload={() =>
          done(() =>
            downloadCsv({
              fileName: `Professional tax ${periodName}`,
              columns: [
                { key: 'state', label: 'State' },
                { key: 'collection', label: 'Return period' },
                { key: 'code', label: 'Employee code' },
                { key: 'name', label: 'Name' },
                { key: 'wages', label: 'Gross pay', value: (r) => Number(r.wages).toFixed(2) },
                { key: 'employee', label: 'Professional tax', value: (r) => Number(r.employee).toFixed(2) },
              ],
              rows: pt.rows,
            })
          )
        }
        note={`Per state, for the whole return period this month is in. ${pt.note || 'File it on the state portal.'}`}
      >
        <StateReturns rows={pt.states} periodLabel="Return period" />
      </FilingCard>
      <FilingCard
        title="Labour Welfare Fund"
        label="Download LWF by state"
        summary={
          lwf?.states?.length
            ? lwf.states.map((s) => `${s.state} (${s.collection}): ${plural(s.people, 'person', 'people')}, ${money(s.total)}`).join(' · ')
            : 'No Labour Welfare Fund was collected in this period. Most states collect it in June and December.'
        }
        problems={lwf?.problems || []}
        disabled={!lwf?.rows?.length}
        onDownload={() =>
          done(() =>
            downloadCsv({
              fileName: `Labour Welfare Fund ${periodName}`,
              columns: [
                { key: 'state', label: 'State' },
                { key: 'collection', label: 'Collection' },
                { key: 'code', label: 'Employee code' },
                { key: 'name', label: 'Name' },
                { key: 'wages', label: 'Gross pay', value: (r) => Number(r.wages).toFixed(2) },
                { key: 'employee', label: 'Employee', value: (r) => Number(r.employee).toFixed(2) },
                { key: 'employer', label: 'Employer', value: (r) => Number(r.employer).toFixed(2) },
              ],
              rows: lwf.rows,
            })
          )
        }
        note={`Per state, per collection. ${lwf?.note || 'File it on the state portal.'}`}
      >
        <StateReturns rows={lwf?.states || []} periodLabel="Collection" showEmployer />
      </FilingCard>
    </div>
  );
}
