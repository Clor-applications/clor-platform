import React, { useMemo, useState } from 'react';
import { Trash2 } from '@ui/components/ui/lineIcons';

import { useListSearch } from '@ui/components/ListToolbar';
import { usePaged, useResetPage } from '@ui/components/list/ListPageParts';
import { SkeletonCard, Button } from '@ui/components/ui/Primitives';
import ListHeader, { ListEmpty as EmptyState } from '@ui/components/list/ListHeader';
import DataTable from '@ui/components/ui/DataTable';
import ReviewTable from '@ui/components/ui/ReviewTable';
import SearchField from '@ui/components/ui/SearchField';
import Drawer from '@ui/components/ui/Drawer';
import ErrorState from '@ui/components/ui/ErrorState';
import DatePicker, { formatDate } from '@ui/components/ui/DatePicker';
import SuggestInput from '@ui/components/ui/SuggestInput';
import PopupSelect from '@ui/components/pickers/PopupSelect';
import useRequest from '@ui/components/ui/useRequest';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { usePermissions } from '@ui/permissions/usePermissions';

import { can, homeCrumbs } from './shared';
import { useSuggestions } from './suggestions';
import BulkGrant from './BulkGrant';
import { BarList, ChartPanel, CountLine, TILE_ICON } from './Figures';
import { Avatar } from '@ui/personnel/Employees';
import { addLeaveAdjustment, deleteLeaveAdjustment, getLeaveBalances, getLeaveLedger, getLeaveSettings, grantCompOff, periodChoices, setAllocation, swatchOf, thisYear, todayIst } from './api';
import { errorWords } from '@ui/utils/errorWords.js';

/**
 * Time & Leave → Balances. Everyone's days for the leave period; open a
 * person for the ledger behind each number ("Why this number?") — earned,
 * carried, added or taken away by HR, paid out, taken, waiting — and change
 * it with a reason that stays on the record.
 */
const KIND = { CARRIED: 'Carried in', EARNED: 'Earned', CREDIT: 'Credited', UPCOMING: 'To be credited', ALLOCATED: 'Set for this person', ADJUST: 'Changed by HR', ENCASH: 'Reserved for payout', TAKEN: 'Approved', PENDING: 'Waiting' };
/* Running low: 15% of the year's days or one day, whichever is more (the rule the cells colour by). */
const isLow = (b) => !b?.locked && b?.allocated > 0 && b.available >= 0 && b.available <= Math.max(1, b.allocated * 0.15);
const sum = (xs) => Math.round(xs.reduce((a, x) => a + (Number(x) || 0), 0) * 10) / 10;
const fmt = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 1 });
const signed = (n) => `${n > 0 ? '+' : ''}${n}`;

export default function LeaveBalances({ openScreen, peopleTimePage, params }) {
  const perms = usePermissions();
  const canChange = can(perms, 'ATTENDANCE::Leave Requests::EDIT');
  const setUpTypes = can(perms, 'ATTENDANCE::Leave Types::EDIT') && openScreen ? () => openScreen('leaveTypes') : null;
  const settings = useRequest(() => getLeaveSettings(), []);
  const [picked, setPicked] = useState(null);
  const requested = settings.data && periodChoices(settings.data).find((period) => period.year === Number(params?.year));
  const year = picked ?? requested?.year ?? settings.data?.current?.year ?? (settings.loading || settings.error ? null : thisYear());
  const req = useRequest(async () => year ? { year, result: await getLeaveBalances(year) } : undefined, [year]);
  const data = req.data?.year === year ? req.data?.result : undefined;
  const [open, setOpen] = useState(null);
  const [compOff, setCompOff] = useState(null);
  const [granting, setGranting] = useState(false);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);

  const types = useMemo(() => (data?.types || []).filter((t) => t.isPaid), [data]);
  const search = useListSearch(data?.rows || [], ['name', 'code', 'department']);
  useResetPage(setPage, [search.query, size, year]);
  const { pageRows: rows, safePage } = usePaged(search.filtered, size, page);
  const choices = settings.data ? periodChoices(settings.data) : [thisYear() + 1, thisYear(), thisYear() - 1].map((y) => ({ year: y, label: String(y) }));
  const label = choices.find((c) => c.year === year)?.label || year;

  /* The figures over the list (R&D PEOPLE-13): days taken and unused in the period, who is running low, and how
     much of each type is used, all from the same balances the table shows. */
  const figures = useMemo(() => {
    if (!data || !types.length) return null;
    const all = data.rows || [];
    const cells = all.flatMap((r) => types.map((t) => r.balances[t.id]).filter(Boolean));
    const taken = sum(cells.map((b) => b.used));
    const unused = sum(cells.map((b) => (b.available > 0 ? b.available : 0)));
    const low = all.filter((r) => types.some((t) => isLow(r.balances[t.id]))).length;
    const byType = types.map((t) => {
      const bs = all.map((r) => r.balances[t.id]).filter(Boolean);
      const given = sum(bs.map((b) => b.allocated));
      const used = sum(bs.map((b) => b.used));
      return { key: t.id, type: t, label: t.name, value: given > 0 ? Math.round((used / given) * 100) : 0, given };
    }).filter((x) => x.given > 0);
    const most = all.map((r) => ({ r, used: sum(types.map((t) => r.balances[t.id]?.used)) })).filter((x) => x.used > 0).sort((a, b) => b.used - a.used).slice(0, 5);
    return { taken, unused, low, byType, most, people: all.length };
  }, [data, types]);

  const columns = [
    { key: 'name', label: 'Employee', always: true, render: (r) => (
      <span className="flex items-center gap-2.5 min-w-0">
        <Avatar person={{ name: r.name }} size={32} />
        <span className="min-w-0"><span className="block truncate">{r.name}</span><span className="block truncate ui-caption">{[r.code, r.department].filter(Boolean).join(' · ')}</span></span>
      </span>
    ) },
    ...types.map((t) => ({
      key: t.id,
      /* The type's own name, not its code; wide enough that "10 of 12" never wraps. */
      label: t.name,
      align: 'right',
      width: '8.5rem',
      render: (r) => {
        const b = r.balances[t.id] || {};
        /* One line a cell, so a screen holds twice the people (owner, 28 Oct 2026 audit). Running low (the side panel's rule:
           15% or one day) reads in the warm colour, below zero in red; a locked balance keeps its reason on a second line. */
        const low = isLow(b);
        return (
          <span className={`tabular-nums whitespace-nowrap ${b.available < 0 ? 'ui-text-neg' : low ? 'ui-balance-low' : ''}`}>
            <span>{b.available ?? '—'}</span>
            {b.locked ? <span className="ui-caption block">{`locked until ${b.lockedUntil ? formatDate(b.lockedUntil) : 'confirmed'}`}</span> : <span className="pt-of"> of {b.allocated ?? '—'}</span>}
            {!b.locked && b.allocated > 0 ? <span className="ui-bal-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, ((b.available ?? 0) / b.allocated) * 100))}%` }} /></span> : null}
          </span>
        );
      },
    })),
  ];

  const ListTable = peopleTimePage ? ReviewTable : DataTable;
  const searchField = <SearchField value={search.query} onSearch={search.setQuery}
    placeholder={peopleTimePage ? 'Search balances' : 'Search name, employee ID or department'} label="Search balances" className="w-full sm:w-64" />;
  const insights = figures && (figures.byType.length || figures.most.length) ? (
        <div className="pt-charts">
          <ChartPanel title={peopleTimePage ? "Leave used by type" : "How much of each leave is used"}>
            {figures.byType.length ? <BarList label="Share of each leave type used" suffix="%" max={100} rows={figures.byType.map((x) => ({ key: x.key, label: x.label, value: x.value, color: swatchOf(x.type) }))} /> : <p className="pt-foot">No days given yet this period.</p>}
          </ChartPanel>
          <ChartPanel title="Most leave taken">
            {figures.most.length ? (
              <ul className="pt-facts" aria-label="Most leave taken">
                {figures.most.slice(0, 3).map(({ r, used }) => (
                  <li key={r.employeeId}>
                    <button type="button" className="flex min-w-0 items-center gap-2.5 text-left" onClick={() => setOpen(r)}>
                      <Avatar person={{ name: r.name }} size={28} />
                      <span className="min-w-0"><span className="block truncate">{r.name}</span>{r.department ? <span className="block truncate ui-caption">{r.department}</span> : null}</span>
                    </button>
                    <span>{fmt(used)} day{used === 1 ? '' : 's'}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="pt-foot">Nobody has taken leave yet this period.</p>}
          </ChartPanel>
        </div>
      ) : null;
  return (
    <div className="space-y-6">
      <ListHeader
        breadcrumb={homeCrumbs()}
        title="Leave balances"
        description={peopleTimePage ? undefined : "Everyone's days for the leave period, and the ledger behind each number."}
        primary={data && !types.length ? (setUpTypes ? { label: 'Set up leave types', onClick: setUpTypes } : null)
          : canChange && types.length ? { label: 'Grant leave to many', onClick: () => setGranting(true) } : null}
        toolbar={settings.data || (data && types.length) ? <>
          {data && types.length > 0 ? searchField : null}
          {choices.length > 1 ? (
            <div className="w-full sm:w-48">
              <PopupSelect showValueSubtext={false} ariaLabel="Leave period" value={String(year || '')} onChange={(v) => v && setPicked(Number(v))} options={choices.map((c) => ({ value: String(c.year), label: c.label }))} />
            </div>
          ) : null}
        </> : null}
        strip={figures ? <CountLine label="Leave balance figures" items={[
          { key: 'taken', label: `${figures.taken === 1 ? 'Day' : 'Days'} taken, ${label}`, value: fmt(figures.taken), accent: 1, Icon: TILE_ICON.away, sub: figures.people ? `${fmt(figures.taken / figures.people)} per person` : null },
          { key: 'unused', label: figures.unused === 1 ? 'Day still unused' : 'Days still unused', value: fmt(figures.unused), accent: 2, Icon: TILE_ICON.gift, sub: `Across ${types.length} paid type${types.length === 1 ? '' : 's'}` },
          { key: 'low', label: 'With low balances', value: fmt(figures.low), accent: 'warn', tone: figures.low ? 'warn' : null, Icon: TILE_ICON.low, sub: '15% or less left' },
          { key: 'people', label: figures.people === 1 ? 'Person' : 'People', value: fmt(figures.people), accent: 4, Icon: TILE_ICON.team, sub: 'With a balance this period' },
        ]} /> : null}
      />
      {!peopleTimePage && insights}
      <div className={peopleTimePage ? 'leave-balance-layout' : undefined}>
        <div className="min-w-0">
          {settings.error ? <ErrorState error={settings.error} onRetry={settings.reload} /> : req.error && !data ? <ErrorState error={req.error} onRetry={req.reload} /> : !data ? <SkeletonCard lines={6} /> : !types.length ? (
            <EmptyState title="No paid leave types yet" description={<>Leave balances need at least one paid leave type. Set them up under {setUpTypes ? <button type="button" className="ui-link" onClick={setUpTypes}>Settings › Leave policy</button> : 'Settings › Leave policy'}.</>} />
          ) : (
            <ListTable key={JSON.stringify([year, search.query])} mobileSelectAll={peopleTimePage}
              label="Leave balances"
              columns={columns}
              rows={rows}
              rowKey={(r) => r.employeeId}
              total={search.filtered.length}
              page={safePage}
              pageSize={size}
              noun="people"
              onPage={setPage}
              onPageSize={setSize}
              onRowClick={(r) => setOpen(r)}
              rowActions={(r) => [{ key: 'why', label: 'Why this number?', onSelect: () => setOpen(r) }, canChange ? { key: 'compoff', label: 'Grant comp-off', onSelect: () => setCompOff(r) } : null]}
              refreshing={req.refreshing}
              card={(r) => (
                <span className="min-w-0">
                  <span className="block truncate">{r.name}</span>
                  <span className="block ui-caption tabular-nums">{types.map((t) => `${t.code || t.name} ${r.balances[t.id]?.available ?? '—'}`).join(' · ')}</span>
                </span>
              )}
              empty={search.query ? <EmptyState kind="filtered" title="Nobody matches" onClearFilters={() => search.setQuery('')} /> : <EmptyState title="Nobody employed in this period" />}
            />
          )}
        </div>
        {peopleTimePage && insights}
      </div>
      {!peopleTimePage && data && types.length ? <p className="pt-foot">Red means 15% or less is left. Click a person for the ledger behind each number.</p> : null}
      {open ? <Ledger person={open} year={year} label={label} onClose={() => setOpen(null)} onChanged={req.reload} /> : null}
      {granting ? <BulkGrant types={types} year={year} label={label} onClose={() => setGranting(false)} onDone={() => { setGranting(false); req.reload(); }} /> : null}
      {compOff ? <CompOff person={compOff} onClose={() => setCompOff(null)} onDone={() => { setCompOff(null); req.reload(); }} /> : null}
    </div>
  );
}

const COMP_OFF = { workedOn: '', days: '1', reason: '' };

/**
 * Comp-off granted for a day worked (a holiday, a weekly off), for a company
 * where nobody punches: a dated credit of the comp-off leave type. The type
 * is chosen in Attendance's overtime rules; without one the server says so.
 */
function CompOff({ person, onClose, onDone }) {
  const [form, setForm] = useState(COMP_OFF);
  const [saving, setSaving] = useState(false);
  const reasons = useSuggestions('leaveReason');
  const ready = Boolean(form.workedOn) && form.reason.trim().length >= 3;
  const dirty = Boolean(form.workedOn || form.reason);
  const save = async (e) => {
    e?.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    try {
      await grantCompOff({ employeeId: person.employeeId, workedOn: form.workedOn, days: Number(form.days), reason: form.reason.trim() });
      notify.success(`Comp-off granted to ${person.name} for ${formatDate(form.workedOn)}.`);
      onDone();
    } catch (err) {
      notify.error(errorWords(err, 'grant the leave'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={dirty}
      widthClass="w-[min(36rem,96vw)]"
      title={`Comp-off for ${person.name}`}
      footer={<>
        <button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Cancel</button>
        <Button variant="primary" loading={saving} disabled={!ready} type="submit" form="comp-off">Grant</Button>
      </>}
    >
      <form id="comp-off" onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div><span className="ui-label" id="co-on">Day worked *</span><DatePicker label="Day worked" describedBy="co-on" value={form.workedOn} max={todayIst()} onChange={(v) => setForm({ ...form, workedOn: v || '' })} /></div>
          <div><PopupSelect showValueSubtext={false} label="Earns" value={form.days} onChange={(v) => setForm({ ...form, days: v || '1' })} options={[{ value: '1', label: 'One day' }, { value: '0.5', label: 'Half a day' }]} /></div>
        </div>
        <label className="block">
          <span className="ui-label">What was worked *</span>
          <SuggestInput maxLength={300} value={form.reason} onChange={(v) => setForm({ ...form, reason: v })} suggestions={reasons} />
        </label>
      </form>
    </Drawer>
  );
}

const BLANK = { leaveTypeId: '', how: 'ADD', days: '', reason: '' };

function Ledger({ person, year, label, onClose, onChanged }) {
  /* As of a date: the balance as it stands that day, credits landed by then. */
  const [asOf, setAsOf] = useState('');
  const req = useRequest(async () => {
    const ledger = await getLeaveLedger(person.employeeId, year, asOf || undefined);
    if (!Array.isArray(ledger?.types) || ledger.types.some((line) => !line?.type || !line.balance || !Array.isArray(line.entries))) {
      throw new Error('Could not load the leave balance breakdown.');
    }
    return ledger;
  }, [person.employeeId, year, asOf]);
  const data = req.data;
  const [form, setForm] = useState(BLANK);
  const [saving, setSaving] = useState(false);
  const reasons = useSuggestions('leaveReason');
  const paid = (data?.types || []).filter((t) => t.type.isPaid);
  const chosen = paid.find((t) => t.type.id === form.leaveTypeId);
  const days = Number(form.days);
  /* Setting a person's days may set them to nothing (a type they are not given this period). */
  const ready = Boolean(form.leaveTypeId) && (form.how === 'SET' ? form.days !== '' && days >= 0 : days > 0) && days <= 366 && Math.round(days * 2) === days * 2 && form.reason.trim().length >= 3;
  const dirty = Boolean(form.days || form.reason);

  const save = async (e) => {
    e?.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    try {
      if (form.how === 'SET') {
        await setAllocation({ employeeId: person.employeeId, leaveTypeId: form.leaveTypeId, year, days, note: form.reason.trim() });
        notify.success(`${chosen?.type.name || 'Leave'} set to ${days} days for ${label}.`);
        setForm({ ...BLANK, leaveTypeId: form.leaveTypeId });
        req.reload();
        onChanged();
        return;
      }
      const out = await addLeaveAdjustment({
        employeeId: person.employeeId,
        leaveTypeId: form.leaveTypeId,
        year,
        kind: form.how === 'ENCASH' ? 'ENCASH' : 'ADJUST',
        days: form.how === 'TAKE' ? -days : days,
        reason: form.reason.trim(),
      });
      const p = out?.payout;
      const money = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
      notify.success(form.how !== 'ENCASH' ? 'Balance changed.'
        : p?.sent ? `Paid out: ${money(p.amount)} sent to Payroll for ${p.periodName}, to be approved there.`
          : `Days reserved${p?.amount ? ` (${money(p.amount)})` : ''}. ${p?.why || 'Payroll adds the earning.'}`);
      setForm({ ...BLANK, leaveTypeId: form.leaveTypeId });
      req.reload();
      onChanged();
    } catch (err) {
      notify.error(errorWords(err, 'change the balance'));
    } finally {
      setSaving(false);
    }
  };
  const backOnPolicy = async (type) => {
    const ok = await confirmDialog({ title: `Back on the policy's days?`, message: `${person.name}'s ${type.name} for ${label} goes back to what the policy gives.`, confirmLabel: 'Use the policy days', cancelLabel: 'Keep these days' });
    if (!ok) return;
    try {
      await setAllocation({ employeeId: person.employeeId, leaveTypeId: type.id, year, days: null });
      req.reload();
      onChanged();
    } catch (err) {
      notify.error(errorWords(err, 'put the policy days back'));
    }
  };
  const remove = async (entry) => {
    const ok = await confirmDialog({ title: 'Remove this line?', message: `${signed(entry.days)} days: ${entry.note}. It goes to the recycle bin for 30 days.`, confirmLabel: 'Remove line', cancelLabel: 'Keep line' });
    if (!ok) return;
    try {
      await deleteLeaveAdjustment(entry.id);
      req.reload();
      onChanged();
    } catch (err) {
      notify.error(errorWords(err, 'remove the line'));
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      dirty={dirty}
      widthClass="w-[min(36rem,96vw)]"
      title={`${person.name}, ${label}`}
      footer={paid.length ? <>
        <button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Close</button>
        <Button variant="primary" loading={saving} disabled={!ready} type="submit" form="leave-adjust">Save change</Button>
      </> : null}
    >
      {req.error && !data ? <ErrorState error={req.error} onRetry={req.reload} compact /> : !data ? <SkeletonCard lines={6} /> : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="sm:w-48">
              <span className="ui-label" id="ledger-as-of">As of</span>
              <DatePicker label="As of" describedBy="ledger-as-of" value={asOf} placeholder="Today" min={data.period?.from} max={data.period?.to} onChange={(v) => setAsOf(v || '')} />
            </div>
            {asOf ? <button type="button" className="ui-link text-sm" onClick={() => setAsOf('')}>Today</button> : null}
          </div>
          {data.types.map(({ type, balance, projected, entries, explain }) => (
            <section key={type.id} aria-label={type.name} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="ui-t-sec inline-flex items-center gap-2"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: swatchOf(type) }} aria-hidden="true" />{type.name}</h3>
                {type.isPaid ? (
                  <span className="text-sm text-right">
                    <span className="block"><span className="tabular-nums">{balance.available}</span> available{asOf ? <span className="ui-muted tabular-nums"> on {formatDate(asOf)}</span> : null}</span>
                    {balance.locked ? <span className="block ui-caption ui-text-warn">Locked until confirmed{balance.lockedUntil ? ` (${formatDate(balance.lockedUntil)})` : ''}</span> : null}
                    {projected && data.period?.to ? <span className="block ui-caption tabular-nums">Projected to {formatDate(data.period.to)}: {projected.available}</span> : null}
                  </span>
                ) : <span className="ui-caption">Unpaid: <span className="tabular-nums">{balance.used || 0}</span> taken</span>}
              </div>
              {entries.length ? (
                <table className="ui-table ui-table-phone w-full text-sm">
                  <tbody>
                    {entries.map((e, i) => (
                      <tr key={`${e.kind}-${e.id || i}`} className={e.kind === 'UPCOMING' ? 'ui-muted' : ''}>
                        <td className="ui-col-meta whitespace-nowrap w-28 tabular-nums" data-phone="sub">{formatDate(e.date) || e.date}</td>
                        <td data-phone="name">{KIND[e.kind] || e.kind}{e.note ? <span className="ui-caption block">{e.note}</span> : null}</td>
                        <td className="ui-num w-20 tabular-nums" data-phone="key">{signed(e.days)}</td>
                        <td className="w-10" data-phone="act">
                          {['ADJUST', 'ENCASH'].includes(e.kind) ? <button type="button" className="ui-icon-btn" aria-label="Remove this line" onClick={() => remove(e)}><Trash2 size={14} aria-hidden="true" /></button> : null}
                          {e.kind === 'ALLOCATED' ? <button type="button" className="ui-icon-btn" aria-label={`Put ${type.name} back on the policy's days`} title="Back on the policy's days" onClick={() => backOnPolicy(type)}><Trash2 size={14} aria-hidden="true" /></button> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="ui-caption">Nothing in this period.</p>}
              {explain?.length ? (
                <details className="text-sm">
                  <summary className="ui-link cursor-pointer">How is this worked out?</summary>
                  <ul className="mt-1 space-y-1 ui-caption">{explain.map((line) => <li key={line}>{line}</li>)}</ul>
                </details>
              ) : null}
            </section>
          ))}

          {paid.length ? (
            <form id="leave-adjust" onSubmit={save} className="grid gap-4 border-t pt-4 sm:grid-cols-2" style={{ borderColor: 'rgb(var(--border))' }} aria-labelledby="leave-adjust-h">
              <h3 id="leave-adjust-h" className="ui-t-sec sm:col-span-2">Change the balance</h3>
              <div>
                <PopupSelect showValueSubtext={false} label="Leave type *" value={form.leaveTypeId} placeholder="Choose…"
                  onChange={(v) => setForm({ ...form, leaveTypeId: v || '', how: form.how === 'ENCASH' && !paid.find((t) => t.type.id === v)?.type.encashable ? 'ADD' : form.how })}
                  options={paid.map((t) => ({ value: t.type.id, label: t.type.name }))} />
              </div>
              <div>
                <PopupSelect showValueSubtext={false} label="What" value={form.how} onChange={(v) => setForm({ ...form, how: v || 'ADD' })}
                  options={[{ value: 'ADD', label: 'Add days' }, { value: 'TAKE', label: 'Take days away' }, { value: 'SET', label: 'Set their days for the period' }, ...(chosen?.type.encashable ? [{ value: 'ENCASH', label: 'Pay out days' }] : [])]} />
              </div>
              <label className="block">
                <span className="ui-label">{form.how === 'SET' ? 'Days for the period *' : 'Days *'}</span>
                <input type="number" inputMode="decimal" min={0.5} max={366} step={0.5} className="ui-input w-full tabular-nums" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} />
              </label>
              <label className="block">
                <span className="ui-label">Reason *</span>
                <SuggestInput minLength={3} maxLength={form.how === 'SET' ? 200 : 300} value={form.reason} onChange={(v) => setForm({ ...form, reason: v })} suggestions={reasons} />
              </label>
              {form.how === 'SET' ? <p className="ui-caption sm:col-span-2">In place of what the policy gives{chosen ? ` (${chosen.balance.allocated} now)` : ''}: this period only. Remove the “Set for this person” line to put them back on the policy.</p> : null}
            </form>
          ) : null}
        </div>
      )}
    </Drawer>
  );
}
