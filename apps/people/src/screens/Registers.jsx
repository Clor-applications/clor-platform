import { errorWords } from '@ui/utils/errorWords';
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Printer } from '@ui/components/ui/lineIcons';

import { SkeletonCard } from '@ui/components/ui/Primitives';
import ListHeader, { ListEmpty as EmptyState } from '@ui/components/list/ListHeader';
import ErrorState from '@ui/components/ui/ErrorState';
import DatePicker, { formatDate } from '@ui/components/ui/DatePicker';
import PopupSelect from '@ui/components/pickers/PopupSelect';
import useRequest from '@ui/components/ui/useRequest';
import { notify } from '@ui/components/ui/notify';
import { runListExport } from '@ui/components/list/exportMenu';
import { employeeRegister, leaveRegister, leaveSummary, listEstablishments, musterRoll } from '../api/registers';
import { todayIst } from '@ui/utils/dates';

/**
 * Insights → Registers (HR view audit, gap 4): what a labour inspector asks
 * to see, ready to print or export for a work site and a period. The
 * register of employees, the leave register, the muster roll (from the day
 * record, so a People-only company has one too) and a leave summary; wages
 * are Payroll's register. These are the content of each register, not a
 * state's certified form.
 *
 * The printed page is a document, black on white whatever the theme, like
 * an invoice (DESIGN.md: printed documents are the exception to tokens).
 */
const REGISTERS = [
  { key: 'employees', label: 'Register of employees', period: 'none', hint: 'Everyone employed today, with the details an inspector reads.' },
  { key: 'leave', label: 'Leave register', period: 'range', hint: 'Approved leave in the period, by person.' },
  { key: 'muster', label: 'Muster roll', period: 'month', hint: 'Each person, each day of the month, from the day record.' },
  { key: 'leave-summary', label: 'Leave summary', period: 'range', hint: 'Leave taken by department and type, paid and unpaid.' },
];

const pad = (n) => String(n).padStart(2, '0');
const shiftMonth = (month, by) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
const lastOf = (month) => { const [y, m] = month.split('-').map(Number); return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
const monthTitle = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** Columns that hold figures or day marks: right-aligned (figures) or centred (marks), never left. */
const isFigure = (label) => ['Present', 'Absent', 'Leave', 'Holidays & offs', 'Days', 'People', 'Sl. no.'].includes(label);
const isDay = (label) => /^\d{1,2}$/.test(label);

/* The server sends the register as stored (MALE, 2023-12-31); the page says it as it is read (Female, 31 Dec 2023). The CSV keeps the stored form. */
const GENDER_WORD = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other', NON_BINARY: 'Non-binary', PREFER_NOT_TO_SAY: 'Not said' };
export const showRegisterValue = (v) => {
  const s = v == null ? '' : String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return formatDate(s);
  if (GENDER_WORD[s]) return GENDER_WORD[s];
  return s;
};

const PRINT_CSS = `
@media screen { .clor-register-print { display: none; } }
@media print {
  body:has(> .clor-register-print) > :not(.clor-register-print) { display: none !important; }
  body:has(> .clor-register-print) { height: auto !important; min-height: 0 !important; margin: 0; }
  .clor-register-print { width: 100%; background: #fff; color: #000; }
  .clor-register-print .ui-table-scroll { overflow: visible !important; max-height: none !important; }
  .clor-register-print table { table-layout: fixed; min-width: 0 !important; width: 100%; border-collapse: collapse; font-size: 9pt; }
  .clor-register-print thead { display: table-header-group; }
  .clor-register-print tr { break-inside: avoid; }
  .clor-register-print th, .clor-register-print td {
    position: static !important; min-width: 0 !important; white-space: normal !important; overflow-wrap: anywhere;
    border: 0.5pt solid #000; padding: 2pt 3pt; color: #000; background: #fff;
  }
  .clor-register-print[data-register="employees"] th:nth-child(1) { width: 4%; }
  .clor-register-print[data-register="employees"] th:nth-child(2) { width: 12%; }
  .clor-register-print[data-register="employees"] th:nth-child(3) { width: 14%; }
  .clor-register-print .register-noprint { display: none !important; }
  @page { size: A4 landscape; margin: 10mm; }
}`;

export default function Registers({ params = {}, updateParams, register: fixed }) {
  const today = todayIst();
  const p = params || {};
  const set = (patch) => updateParams?.(patch, { push: false });
  const kind = fixed || (REGISTERS.some((r) => r.key === p.register) ? p.register : 'employees');
  const reg = REGISTERS.find((r) => r.key === kind);
  const [month, setMonth] = useState(p.month && /^\d{4}-\d{2}$/.test(p.month) ? p.month : today.slice(0, 7));
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [est, setEst] = useState('');
  const places = useRequest(() => listEstablishments(), []);
  const rangeValid = reg.period !== 'range' || Boolean(from && to && from <= to);
  const filterKey = JSON.stringify([kind, month, from, to, est]);
  const data = useRequest(async () => {
    const value = kind === 'employees' ? await employeeRegister(est) : kind === 'muster' ? await musterRoll(month, est)
      : kind === 'leave' ? await leaveRegister(from, to, est) : await leaveSummary(from, to, est);
    return { filterKey, value };
  }, [filterKey], { enabled: rangeValid });
  const d = rangeValid && data.data?.filterKey === filterKey ? data.data.value : null;
  const period = reg.period === 'month' ? monthTitle(month) : reg.period === 'range' ? `${formatDate(from)} – ${formatDate(to)}` : `As on ${formatDate(d?.generatedOn || today)}`;
  const placeName = d?.establishment?.name || (est ? (places.data || []).find((x) => x.id === est)?.name : '') || '';
  const establishmentOptions = useMemo(() => [{ value: '', label: 'Whole company' }, ...(places.data || []).map((x) => ({ value: x.id, label: x.state ? `${x.name} (${x.state})` : x.name }))], [places.data]);

  const exportCsv = () => {
    if (!d?.rows?.length) return;
    try {
      const columns = d.columns.map((label, i) => ({ key: `c${i}`, label }));
      const rows = [...d.rows, ...(d.totals ? [d.totals] : [])].map((r) => Object.fromEntries(r.map((v, i) => [`c${i}`, v])));
      const slug = reg.label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      runListExport({ format: 'csv', fileName: `${slug}-${reg.period === 'month' ? month : reg.period === 'range' ? `${from}-to-${to}` : d.generatedOn || today}`, columns, rows, label: 'rows', title: reg.label });
      notify.success('Exported.');
    } catch (e) {
      notify.error(errorWords(e, 'export the register'));
    }
  };

  const registerContent = d ? (
    <section className="space-y-3" aria-label={reg.label}>
      <header className="space-y-0.5">
        <h2 className="ui-t-sec">{reg.label}</h2>
        <p className="text-sm">{[placeName, d.establishment?.state, period].filter(Boolean).join(' · ')}</p>
        {d.establishment?.address ? <p className="ui-caption">{d.establishment.address}</p> : null}
      </header>
      {!d.rows.length ? (
        <div className="register-noprint"><EmptyState title="Nothing in this register for the period" /></div>
      ) : (
        <div className="ui-table-scroll border-t" style={{ borderColor: 'rgb(var(--border))' }}>
          <table className={`ui-table w-full ${kind === 'muster' ? 'text-[0.8125rem]' : ''}`} aria-label={reg.label}>
            <thead>
              <tr>
                {d.columns.map((c, i) => <th key={i} scope="col" className={`p-2 font-semibold ${isDay(c) ? 'text-center p-0.5 min-w-5' : isFigure(c) ? 'text-right' : 'text-left'}`}>{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((v, i) => <td key={i} className={`p-2 align-top ${isDay(d.columns[i]) ? 'text-center p-0.5' : isFigure(d.columns[i]) ? 'text-right tabular-nums' : /^\d{4}-\d{2}-\d{2}$/.test(v) ? 'tabular-nums whitespace-nowrap' : ''}`}>{showRegisterValue(v)}</td>)}
                </tr>
              ))}
              {d.totals ? (
                <tr className="border-t font-semibold" style={{ borderColor: 'rgb(var(--border-strong))' }}>
                  {d.totals.map((v, i) => <td key={i} className={`p-2 ${isFigure(d.columns[i]) ? 'text-right tabular-nums' : ''}`}>{v}</td>)}
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
      {(d.notes || []).map((n) => <p key={n} className="ui-caption">{n}</p>)}
      <p className="ui-caption">Made on {formatDate(d.generatedOn || today)} from CLOR People. {d.rows.length} {d.rows.length === 1 ? 'row' : 'rows'}.</p>
    </section>
  ) : null;

  return (
    <div className="space-y-6">
      <ListHeader
        section="Reports"
        title={fixed ? reg.label : 'Statutory registers'}
        secondary={<button type="button" className="ui-btn ui-btn-secondary" disabled={!d?.rows?.length} onClick={exportCsv}><Download size={16} aria-hidden="true" /> Export CSV</button>}
        primary={{ label: 'Print', icon: Printer, disabled: !d?.rows?.length, onClick: () => window.print() }}
        toolbar={<>
        {!fixed ? (
          <div className="w-full sm:w-64">
            <PopupSelect showValueSubtext={false} label="Register" value={kind} onChange={(v) => v && set({ register: v === 'employees' ? null : v })} options={REGISTERS.map((r) => ({ value: r.key, label: r.label }))} />
          </div>
        ) : null}
        {(places.data || []).length ? (
          <div className="w-full sm:w-64"><PopupSelect showValueSubtext={false} label="Work site" value={est} onChange={(v) => setEst(v || '')} options={establishmentOptions} /></div>
        ) : null}
        {reg.period === 'month' ? (
          <div className="inline-flex items-center gap-1" role="group" aria-label="Month">
            <button type="button" className="ui-icon-btn" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={16} aria-hidden="true" /></button>
            <span className="min-w-36 text-center font-semibold" aria-live="polite">{monthTitle(month)}</span>
            <button type="button" className="ui-icon-btn" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={16} aria-hidden="true" /></button>
          </div>
        ) : null}
        {reg.period === 'range' ? (
          <>
            <div className="w-44"><span className="ui-label" id="reg-from">From</span><DatePicker label="From" describedBy="reg-from" value={from} max={to || undefined} onChange={(v) => setFrom(v || '')} /></div>
            <div className="w-44"><span className="ui-label" id="reg-to">To</span><DatePicker label="To" describedBy="reg-to" value={to} min={from || undefined} onChange={(v) => setTo(v || '')} /></div>
            <div className="inline-flex gap-1" role="group" aria-label="Quick periods">
              <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => { const m = shiftMonth(today.slice(0, 7), -1); setFrom(`${m}-01`); setTo(lastOf(m)); }}>Last month</button>
              <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => { setFrom(`${today.slice(0, 7)}-01`); setTo(today); }}>This month</button>
            </div>
          </>
        ) : null}
        </>}
      />
      <p className="ui-caption">{reg.hint}</p>

      {!rangeValid ? (
        <EmptyState title="Choose a period" description="The end has to be on or after the start." />
      ) : data.error && !d ? <ErrorState error={data.error} onRetry={data.reload} /> : !d ? <SkeletonCard lines={8} /> : (
        <>
          {registerContent}
          {d.rows.length ? createPortal(
            <div className="clor-register-print" data-register={kind} aria-hidden="true"><style>{PRINT_CSS}</style>{registerContent}</div>,
            document.body,
          ) : null}
        </>
      )}
    </div>
  );
}

/** Insights → Leave Summary: the same page, held on the leave summary. */
export function LeaveSummaryReport(props) {
  return <Registers {...props} register="leave-summary" />;
}
