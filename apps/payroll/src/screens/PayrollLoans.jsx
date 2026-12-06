import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MoneyInput from '@ui/components/ui/MoneyInput';
import { Figures } from '../components/Figure';
import { FormPart } from '@ui/components/ui/FormPart';
import { ExceptionTag, exceptionsFirst } from '@ui/components/ui/ExceptionTag';
import { ArrowLeft, Ban, Check, HandCoins, Plus, RotateCcw, SkipForward, X } from '@ui/components/ui/lineIcons';

import { ColumnHeader, useColumnFilters } from '@ui/components/ColumnFilters';
import { useListSearch } from '@ui/components/ListToolbar';
import DocumentListShell from '@ui/components/list/DocumentListShell';
import { exportFormatFromKey, exportMenuItem, runListExport } from '@ui/components/list/exportMenu';
import { PageHeader, SkeletonCard, EmptyState, Button } from '@ui/components/ui/Primitives';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { listPayrollPeriods } from '../api/payrollCalendar';
import { listSalaryComponents } from '../api/payrollComponents';
import { listEmployees } from '../api/payrollPeople';
import { dateWords } from '@ui/utils/dates';
import {
  listPayrollLoans,
  getPayrollLoan,
  createPayrollLoan,
  previewLoanSchedule,
  approvePayrollLoan,
  setInstallmentAction,
  cancelPayrollLoan,
} from '../api/payrollLoans';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { rupees as money, moneyCell } from '@ui/utils/money';
import { errorWords } from '@ui/utils/errorWords';
import { countItems } from '../components/countItems';
import { SelectField } from '@ui/components/ui/SelectField';

/**
 * Money lent to somebody, and taken back out of their pay.
 *
 * The screen shows a loan as its schedule rather than as a balance, because the
 * schedule is what answers the questions people actually ask: when does this
 * finish, which month was missed, which payslip took that instalment. A balance
 * answers none of them.
 *
 * Approving is separated from creating and given its own weight, because it is
 * the moment a plan turns into a deduction from somebody's pay every month for
 * the next two years. The schedule is shown in full before that happens.
 */

const STATUS = {
  DRAFT: { label: 'Draft', tone: 'ui-pill-neutral' },
  APPROVED: { label: 'Approved', tone: 'ui-pill-pos' },
  ACTIVE: { label: 'Being recovered', tone: 'ui-pill-pos' },
  COMPLETED: { label: 'Repaid', tone: 'ui-pill-neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'ui-pill-neutral' },
};

/*
 * Tags only on exceptions (DESIGN.md "Status tags"): a draft waiting for approval, and a loan whose employee
 * asked to skip the next instalment. Approved, being recovered, repaid and cancelled are where a loan should
 * be, so they show no tag (the status is still read out, and the tabs and the export keep every status).
 * Exceptions sort first.
 */
const isLoanException = (l) => l.status === 'DRAFT' || Boolean(l.skipAsk);

const INSTALLMENT = {
  PENDING: { label: 'Due', tone: 'ui-pill-neutral' },
  RECOVERED: { label: 'Recovered', tone: 'ui-pill-pos' },
  SETTLED: { label: 'Settled at exit', tone: 'ui-pill-pos' },
  SKIPPED: { label: 'Skipped', tone: 'ui-pill-warn' },
  WAIVED: { label: 'Written off', tone: 'ui-pill-warn' },
};

const TYPES = [
  { id: 'LOAN', label: 'Loan' },
  { id: 'SALARY_ADVANCE', label: 'Salary advance' },
];


const TABS = [
  { value: '', label: 'All', tone: 'all' },
  { value: 'DRAFT', label: 'To approve', tone: 'outstanding' },
  { value: 'ACTIVE', label: 'Being recovered', tone: 'sent' },
  { value: 'COMPLETED', label: 'Repaid', tone: 'paid' },
  { value: 'CANCELLED', label: 'Cancelled', tone: 'cancelled' },
];
/* One written title per tab: a title built from the tab label read "No to approve loans". */
const EMPTY_TITLES = {
  DRAFT: 'No loans waiting for approval',
  ACTIVE: 'No loans being recovered',
  COMPLETED: 'No repaid loans yet',
  CANCELLED: 'No cancelled loans',
};
const COLUMNS = {
  employee: (l) => l.employeeName,
  kind: (l) => TYPES.find((t) => t.id === l.type)?.label || l.type,
};
const EXPORT_COLUMNS = [
  { key: 'number', label: 'Loan' },
  { key: 'employeeName', label: 'Employee' },
  { key: 'employeeCode', label: 'Code' },
  { key: 'type', label: 'Type', value: (l) => TYPES.find((t) => t.id === l.type)?.label || l.type },
  { key: 'principal', label: 'Lent', value: (l) => Number(l.principal || 0) },
  { key: 'installmentAmount', label: 'Instalment a month', value: (l) => Number(l.installmentAmount || 0) },
  { key: 'outstandingBalance', label: 'Still owed', value: (l) => Number(l.outstandingBalance || 0) },
  { key: 'status', label: 'Status', value: (l) => STATUS[l.status]?.label || l.status },
];

export default function PayrollLoans() {
  const [loans, setLoans] = useState(null);
  const [people, setPeople] = useState([]);
  const [components, setComponents] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const returnFocusToLoan = useRef(null);
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState('');

  const load = useCallback(() => {
    Promise.all([listPayrollLoans(), listEmployees({ status: 'ACTIVE' }), listSalaryComponents({ activeOnly: true }), listPayrollPeriods({ openOnly: true })])
      .then(([loanRows, employeeRows, componentRows, periodRows]) => {
        setLoans(loanRows);
        setPeople(employeeRows.employees);
        /* A recovery takes money off somebody's pay, so only a deduction can
           carry one. */
        setComponents(componentRows.filter((c) => c.type === 'DEDUCTION'));
        setPeriods(periodRows);
        setError('');
      })
      .catch((e) => setError(errorWords(e, 'load loans')));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => {
    const list = loans || [];
    const n = (st) => list.filter((l) => l.status === st || (st === 'ACTIVE' && l.status === 'APPROVED')).length;
    return { '': list.length, DRAFT: n('DRAFT'), ACTIVE: n('ACTIVE'), COMPLETED: n('COMPLETED'), CANCELLED: n('CANCELLED') };
  }, [loans]);
  const figures = useMemo(() => {
    const live = (loans || []).filter((l) => ['ACTIVE', 'APPROVED'].includes(l.status));
    return {
      lent: live.reduce((a, l) => a + Number(l.principal || 0), 0),
      owed: live.reduce((a, l) => a + Number(l.outstandingBalance || 0), 0),
      monthly: live.reduce((a, l) => a + Number(l.installmentAmount || 0), 0),
    };
  }, [loans]);
  const inTab = useMemo(
    () => (loans || []).filter((l) => !status || l.status === status || (status === 'ACTIVE' && l.status === 'APPROVED')),
    [loans, status]
  );
  const search = useListSearch(inTab, ['number', 'employeeName', 'employeeCode']);
  const filters = useColumnFilters();
  const rows = exceptionsFirst(filters.applyFilters(search.filtered, COLUMNS), isLoanException);

  if (openId) {
    return (
      <LoanDetail
        loanId={openId}
        onBack={() => {
          returnFocusToLoan.current = openId;
          setOpenId(null);
          load();
        }}
      />
    );
  }

  const canStart = people.length > 0 && components.length > 0 && periods.length > 0;
  const start = () => setStarting(true);

  return (
    <DocumentListShell
      entity="loan"
      title="Loans & advances"
      description="Money lent to staff, and the schedule it comes back out of their pay on."
      compact
      tight
      search={{ value: search.query, onChange: search.setQuery, placeholder: 'Search loans…', label: 'Search loans' }}
      moreItems={loans?.length ? [exportMenuItem('Export loans')] : null}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({ format, title: 'Loans & advances', fileName: 'Loans and advances', label: 'loan/loans', columns: EXPORT_COLUMNS, rows });
      }}
      primary={
        <button type="button" className="ui-btn ui-btn-primary" onClick={start} disabled={!canStart || starting}>
          <Plus size={16} aria-hidden="true" /> New loan
        </button>
      }
      countLine={countItems([
        { label: 'To approve', value: counts.DRAFT, count: true, tone: 'outstanding', onSelect: () => setStatus('DRAFT') },
        { label: 'Lent', value: figures.lent, tone: 'sent', onSelect: () => setStatus('ACTIVE') },
        { label: 'Still owed', value: figures.owed, tone: 'overdue' },
        { label: 'In instalments a month', value: figures.monthly, tone: 'partial' },
      ])}
      tabs={TABS}
      statusValue={status}
      statusCounts={counts}
      onStatusChange={setStatus}
      tabsLabel="Loan status"
      above={
        starting ? (
          <LoanForm
            people={people}
            components={components}
            periods={periods}
            onCancel={() => setStarting(false)}
            onCreated={(loan) => {
              setStarting(false);
              setOpenId(loan.id);
            }}
          />
        ) : null
      }
    >
      <LoadFailed message={error} onRetry={load} />
      {!loans ? (
        error ? null : <SkeletonCard lines={4} />
      ) : (
        <div className="ui-table-scroll">
          <table className="ui-table ui-table-sticky ui-table-phone w-full">
            <thead>
              <tr>
                <th scope="col">Loan</th>
                <ColumnHeader label="Employee" col="employee" state={filters} />
                <ColumnHeader label="Type" col="kind" state={filters} />
                <th scope="col" className="ui-num">Lent</th>
                <th scope="col" className="ui-num">Instalment a month</th>
                <th scope="col" className="ui-num">Still owed</th>
                <th scope="col" className="ui-col-h-center">Status</th>
              </tr>
            </thead>
            <tbody className="ui-rows">
              {!rows.length ? (
                <tr>
                  <td colSpan={7}>
                    {inTab.length ? (
                      <EmptyState kind="filtered" totalCount={inTab.length} title="No loans match" description="Nothing in this tab matches the search or the column filters." />
                    ) : !canStart && !loans.length ? (
                      <EmptyState
                        icon={HandCoins}
                        title="Nothing to lend against yet"
                        description="A loan needs somebody to lend to, a deduction for the recovery to appear as on a payslip, and an open month for recovery to start in."
                      />
                    ) : (
                      <EmptyState
                        icon={HandCoins}
                        title={EMPTY_TITLES[status] || 'No loans yet'}
                        description="Lend somebody money and payroll takes it back a month at a time, capped at what they actually earn."
                        routes={canStart && !status ? [{ label: 'New loan', description: 'The schedule shows before anything is approved.', onSelect: start }] : undefined}
                      />
                    )}
                  </td>
                </tr>
              ) : (
                rows.map((l) => (
                  <tr key={l.id} className="ui-row-click" onClick={() => setOpenId(l.id)}>
                    <td className="ui-col-id" data-phone="sub">
                      <button type="button" className="ui-link" aria-label={`Open loan ${l.number}`} onClick={(event) => {
                        event.stopPropagation();
                        setOpenId(l.id);
                      }} ref={(element) => {
                        if (element && returnFocusToLoan.current === l.id) {
                          returnFocusToLoan.current = null;
                          element.focus();
                        }
                      }}>{l.number}</button>
                    </td>
                    <td className="ui-col-entity" data-phone="name">
                      {l.employeeName}
                      {l.employeeCode ? <span className="ui-caption"> · {l.employeeCode}</span> : null}
                    </td>
                    <td className="ui-col-meta">{TYPES.find((t) => t.id === l.type)?.label || l.type}</td>
                    <td className="ui-num">{moneyCell(l.principal)}</td>
                    <td className="ui-num">{l.installmentAmount ? money(l.installmentAmount) : '—'}</td>
                    <td className="ui-num" data-phone="key">{moneyCell(l.outstandingBalance, { zero: true })}</td>
                    <td className="ui-col-h-center" data-phone="tag">
                      <ExceptionTag label={l.status === 'DRAFT' ? STATUS.DRAFT.label : ''} normal={STATUS[l.status]?.label || l.status} tone="warn" />
                      {/* The employee asked in the employee app to skip the next instalment (picks round 54). */}
                      {l.skipAsk ? <span className={l.status === 'DRAFT' ? 'ml-1' : ''}><ExceptionTag label="Asked to skip" tone="warn" /></span> : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </DocumentListShell>
  );
}

/**
 * The terms, with the schedule they produce shown as they are typed.
 *
 * The preview is the point of the form. "Six instalments of ₹10,000" is what
 * somebody is actually agreeing to, and seeing it before approving is what
 * stops a loan being approved on a number nobody worked out.
 */
const LoanForm = ({ people, components, periods, onCancel, onCreated }) => {
  const [form, setForm] = useState({
    employeeId: people[0]?.id || '',
    type: 'LOAN',
    principal: '',
    interestRate: 0,
    startDate: new Date().toISOString().slice(0, 10),
    recoveryStartPeriodId: periods[0]?.id || '',
    installmentCount: 6,
    recoveryComponentId: components[0]?.id || '',
    notes: '',
  });
  const [schedule, setSchedule] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((p) => ({ ...p, ...patch }));

  const principal = Number(form.principal);
  const count = Number(form.installmentCount);
  const rate = Number(form.interestRate);

  useEffect(() => {
    if (!(principal > 0) || !(count > 0)) {
      setSchedule(null);
      return undefined;
    }
    let alive = true;
    previewLoanSchedule({ principal, interestRate: rate || 0, installmentCount: count })
      .then((s) => {
        if (alive) setSchedule(s);
      })
      .catch(() => {
        if (alive) setSchedule(null);
      });
    return () => {
      alive = false;
    };
  }, [principal, count, rate]);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      onCreated(
        await createPayrollLoan({
          employeeId: form.employeeId,
          type: form.type,
          principal,
          interestRate: rate || 0,
          startDate: form.startDate,
          recoveryStartPeriodId: form.recoveryStartPeriodId,
          installmentCount: count,
          recoveryComponentId: form.recoveryComponentId,
          notes: form.notes.trim() || null,
        })
      );
    } catch (err) {
      notify.error(errorWords(err, 'create that loan'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="space-y-4" onSubmit={save}>
      <FormPart title="New loan" id="new-loan">
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="ui-label" htmlFor="loan-employee">Employee</label>
              <SelectField id="loan-employee" className="ui-select w-full" value={form.employeeId} onChange={(e) => set({ employeeId: e.target.value })} required>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.code ? ` · ${p.code}` : ''}
                  </option>
                ))}
              </SelectField>
            </div>
            <div>
              <label className="ui-label" htmlFor="loan-type">Type</label>
              <select id="loan-type" className="ui-select w-full" value={form.type} onChange={(e) => set({ type: e.target.value })}>
                {TYPES.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="ui-label" htmlFor="loan-principal">Amount lent</label>
              <MoneyInput
                id="loan-principal"
                type="text" inputMode="decimal"
                min="0"
                step="0.01"
                className="ui-input ui-num w-full"
                value={form.principal}
                onChange={(e) => set({ principal: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ui-label" htmlFor="loan-date">Lent on</label>
              <input id="loan-date" type="date" className="ui-input w-full" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} required />
            </div>

            <div>
              <label className="ui-label" htmlFor="loan-count">Instalments</label>
              <input
                id="loan-count"
                type="text" inputMode="decimal"
                min="1"
                max="600"
                className="ui-input ui-num w-full"
                value={form.installmentCount}
                onChange={(e) => set({ installmentCount: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="ui-label" htmlFor="loan-rate">Interest (% a year)</label>
              <input
                id="loan-rate"
                type="text" inputMode="decimal"
                min="0"
                max="100"
                step="0.01"
                className="ui-input ui-num w-full"
                value={form.interestRate}
                onChange={(e) => set({ interestRate: e.target.value })}
              />
              <span className="ui-caption">Flat, on the whole amount, over the term.</span>
            </div>
            <div>
              <label className="ui-label" htmlFor="loan-start-period">Recovery starts</label>
              <select
                id="loan-start-period"
                className="ui-select w-full"
                value={form.recoveryStartPeriodId}
                onChange={(e) => set({ recoveryStartPeriodId: e.target.value })}
                required
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="ui-label" htmlFor="loan-component">Shows on the payslip as</label>
              <select
                id="loan-component"
                className="ui-select w-full"
                value={form.recoveryComponentId}
                onChange={(e) => set({ recoveryComponentId: e.target.value })}
                required
              >
                {components.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="ui-label" htmlFor="loan-notes">Notes</label>
            <input id="loan-notes" className="ui-input w-full" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </div>

          {schedule ? (
            <p className="ui-caption">
              {count} {count === 1 ? 'instalment' : 'instalments'} of about {money(schedule.schedule[0]?.dueAmount)}, {money(schedule.total)} in all
              {schedule.interest > 0 ? `, ${money(schedule.interest)} of it interest` : ''}. Nothing comes out of anybody's pay until this is approved.
            </p>
          ) : null}
        </div>
      </FormPart>

      <div className="flex items-center justify-end gap-2">
        <button type="button" className="ui-btn ui-btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        <Button variant="primary" loading={saving} disabled={!schedule} type="submit">
          Create as draft
        </Button>
      </div>
    </form>
  );
};

const LoanDetail = ({ loanId, onBack }) => {
  const [loan, setLoan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      setLoan(await getPayrollLoan(loanId));
    } catch (e) {
      notify.error(errorWords(e, 'load that loan'));
    } finally {
      setLoading(false);
    }
  }, [loanId]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (fn, done, key) => {
    setBusy(key);
    try {
      await fn();
      notify.success(done);
      load();
    } catch (e) {
      notify.error(errorWords(e, 'update this loan'));
    } finally {
      setBusy('');
    }
  };

  const approve = async () => {
    const ok = await confirmDialog({
      title: 'Approve this loan?',
      message: `${money(loan.principal)} over ${loan.installmentCount} instalments. From the month recovery starts, this comes out of their pay every month until it is repaid.`,
      confirmLabel: 'Approve loan',
      tone: 'default',
    });
    if (!ok) return;
    act(() => approvePayrollLoan(loanId), 'Approved. The schedule is now running.', 'approve');
  };

  const waive = async (installment) => {
    const ok = await confirmDialog({
      title: 'Write this instalment off?',
      message: `${money(installment.dueAmount)} is forgiven and comes off what is owed. To move it rather than forgive it, skip it instead.`,
      confirmLabel: 'Write off instalment',
    });
    if (!ok) return;
    act(() => setInstallmentAction(loanId, installment.id, 'WAIVE'), 'Written off.', installment.id);
  };

  const cancel = async () => {
    const ok = await confirmDialog({
      title: 'Cancel this loan?',
      message: 'The schedule is removed and nothing will be recovered.',
      confirmLabel: 'Cancel loan',
      cancelLabel: 'Keep it',
    });
    if (!ok) return;
    act(() => cancelPayrollLoan(loanId), 'Cancelled.', 'cancel');
  };

  if (loading) return <SkeletonCard lines={6} />;
  if (!loan) return null;

  const running = loan.status === 'ACTIVE';

  return (
    <div className="space-y-3">
      <PageHeader
        entity="loan"
        title={loan.number}
        description={`${loan.employeeName} · ${TYPES.find((t) => t.id === loan.type)?.label || loan.type} · ${money(loan.principal)} lent${
          loan.recoveryComponentName ? ` · shows as ${loan.recoveryComponentName}` : ''
        }`}
        actions={
          <div className="flex items-center gap-2">
            <button type="button" className="ui-btn ui-btn-secondary" onClick={onBack} autoFocus>
              <ArrowLeft size={16} aria-hidden="true" /> Back
            </button>
            {loan.status === 'DRAFT' ? (
              <>
                <button type="button" className="ui-btn ui-btn-secondary" onClick={cancel} disabled={busy === 'cancel'}>
                  <Ban size={16} aria-hidden="true" /> Cancel loan
                </button>
                <button type="button" className="ui-btn ui-btn-primary" onClick={approve} disabled={busy === 'approve'}>
                  <Check size={16} aria-hidden="true" /> {busy === 'approve' ? 'Approving…' : 'Approve loan'}
                </button>
              </>
            ) : null}
          </div>
        }
      />

      <div className="px-5 lg:px-7 pb-8 space-y-4">
      <Figures
        label="Loan totals"
        items={[
          { label: 'Lent', value: moneyCell(loan.principal, { zero: true }), raw: loan.principal },
          { label: 'Recovered', value: moneyCell(loan.recovered ?? 0, { zero: true }), raw: loan.recovered ?? 0 },
          { label: 'Written off', value: moneyCell(loan.waived ?? 0, { zero: true }), raw: loan.waived ?? 0 },
          { label: 'Still owed', value: moneyCell(loan.outstanding ?? loan.outstandingBalance, { zero: true }), raw: loan.outstanding ?? loan.outstandingBalance },
        ]}
      />

      {loan.status === 'DRAFT' ? (
        <p className="ui-caption">
          Recovery starts after approval, using the selected pay calendar.
        </p>
      ) : null}

      {loan.installments?.length ? (
        <div className="ui-list-surface overflow-hidden">
          <div className="px-4 py-3 ui-sec-head" style={{ borderBottom: '1px solid rgb(var(--border))' }}>
            The schedule
          </div>
          <div className="ui-table-scroll">
            <table className="ui-table ui-table-sticky ui-table-phone w-full">
              <thead>
                <tr>
                  <th scope="col" className="ui-num">#</th>
                  <th scope="col">Month</th>
                  <th scope="col" className="ui-num">Due</th>
                  <th scope="col" className="ui-num">Of that, interest</th>
                  <th scope="col" className="ui-col-h-center">Status</th>
                  <th scope="col">Taken on</th>
                  {running ? (
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="ui-rows">
                {loan.installments.map((i) => (
                  <tr key={i.id}>
                    <td className="ui-num">{i.sequence}</td>
                    <td className="ui-col-meta" data-phone="name">
                      {i.carriedFromId ? `Next payroll, carried from ${i.carriedFromPeriodName || 'an earlier month'}` : i.periodDone ? `Next payroll: ${i.periodName || 'its month'}'s payroll is done, so the next one takes it` : i.periodName || 'A month not on the calendar yet'}
                      {i.dueDate && !i.carriedFromId && !i.periodDone ? <span className="ui-caption block">{dateWords(i.dueDate)}</span> : null}
                    </td>
                    <td className="ui-num" data-phone="key">{moneyCell(i.dueAmount)}</td>
                    <td className="ui-num">{i.interestAmount ? money(i.interestAmount) : '—'}</td>
                    <td className="ui-col-h-center" data-phone="tag">
                      <ExceptionTag label={i.status === 'RECOVERED' ? '' : INSTALLMENT[i.status]?.label || i.status} normal={INSTALLMENT[i.status]?.label} pill={INSTALLMENT[i.status]?.tone || 'ui-pill-neutral'} />
                      {i.skipAsk ? <span className="ui-caption block">Asked to skip: “{i.skipAsk.reason}”</span> : null}
                    </td>
                    <td className="ui-col-id" data-phone="sub">{i.slipNumber || '—'}</td>
                    {running ? (
                      <td data-phone="act">
                        <div className="flex items-center justify-center gap-1">
                          {i.status === 'PENDING' && i.skipAsk ? (
                            <>
                              <button
                                type="button"
                                className="ui-icon-btn"
                                aria-label={`Agree to skip instalment ${i.sequence}, still owed`}
                                disabled={busy === i.id}
                                onClick={() => act(() => setInstallmentAction(loanId, i.id, 'SKIP'), 'Skipped. It is still owed.', i.id)}
                              >
                                <Check size={16} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="ui-icon-btn"
                                aria-label={`Decline the ask to skip instalment ${i.sequence}`}
                                disabled={busy === i.id}
                                onClick={() => act(() => setInstallmentAction(loanId, i.id, 'DECLINE_SKIP'), 'Declined. It stays due.', i.id)}
                              >
                                <X size={16} aria-hidden="true" />
                              </button>
                            </>
                          ) : i.status === 'PENDING' ? (
                            <>
                              <button
                                type="button"
                                className="ui-icon-btn"
                                aria-label={`Skip instalment ${i.sequence}, still owed`}
                                disabled={busy === i.id}
                                onClick={() => act(() => setInstallmentAction(loanId, i.id, 'SKIP'), 'Skipped. It is still owed.', i.id)}
                              >
                                <SkipForward size={16} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="ui-icon-btn"
                                aria-label={`Write instalment ${i.sequence} off`}
                                disabled={busy === i.id}
                                onClick={() => waive(i)}
                              >
                                <Ban size={16} aria-hidden="true" />
                              </button>
                            </>
                          ) : null}
                          {['SKIPPED', 'WAIVED'].includes(i.status) ? (
                            <button
                              type="button"
                              className="ui-icon-btn"
                              aria-label={`Put instalment ${i.sequence} back`}
                              disabled={busy === i.id}
                              onClick={() => act(() => setInstallmentAction(loanId, i.id, 'RESTORE'), 'Put back.', i.id)}
                            >
                              <RotateCcw size={16} aria-hidden="true" />
                            </button>
                          ) : null}
                          {i.status === 'RECOVERED' ? <Check size={16} aria-hidden="true" style={{ color: 'rgb(var(--pos))' }} /> : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : loan.repaymentPreview ? (
        <section className="ui-list-surface overflow-hidden" aria-labelledby="repayment-preview">
          <div className="px-4 py-3">
            <h2 id="repayment-preview" className="ui-sec-head">Repayment schedule preview</h2>
            {loan.repaymentPreview.recoveryStartPeriodName ? <p className="ui-caption">Recovery starts in {loan.repaymentPreview.recoveryStartPeriodName}.</p> : null}
          </div>
          <div className="ui-table-scroll">
            <table className="ui-table w-full">
              <thead><tr><th scope="col">Instalment</th><th scope="col">Pay period</th><th scope="col">Scheduled pay date</th><th scope="col" className="ui-num">Due</th></tr></thead>
              <tbody className="ui-rows">
                {loan.repaymentPreview.installments.map((i) => (
                  <tr key={i.sequence}><td>{i.sequence}</td><td>{i.periodName || 'Awaiting pay calendar'}</td><td>{dateWords(i.dueDate)}</td><td className="ui-num">{moneyCell(i.dueAmount)}</td></tr>
                ))}
              </tbody>
              <tfoot><tr className="ui-table-total"><th scope="row" colSpan={3}>Total repayment</th><td className="ui-num">{moneyCell(loan.repaymentPreview.total)}</td></tr></tfoot>
            </table>
          </div>
        </section>
      ) : null}

      {loan.notes ? <p className="ui-caption">{loan.notes}</p> : null}
      </div>
    </div>
  );
};

