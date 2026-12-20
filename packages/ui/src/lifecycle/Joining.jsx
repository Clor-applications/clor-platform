import React, { useEffect, useRef, useState } from 'react';
import { ListChecks, UserPlus } from '@ui/components/ui/lineIcons';

import ListHeader, { ListEmpty as EmptyState } from '@ui/components/list/ListHeader';
import ReviewTable from '@ui/components/ui/ReviewTable';
import SearchField from '@ui/components/ui/SearchField';
import ErrorState from '@ui/components/ui/ErrorState';
import useRequest from '@ui/components/ui/useRequest';
import { formatDate } from '@ui/components/ui/DatePicker';
import { usePermissions } from '@ui/permissions/usePermissions';
import Alert from '@ui/components/ui/Alert';
import { notify } from '@ui/components/ui/notify';
import { hasApp } from '@platform/context';
import { listInvites, sendHeldToPayroll } from '@ui/personnel/api';

import { CountLine } from '@ui/timeOff/Figures';

import { pageJoiners, pageTasks } from './api';
import { NextTask, PersonCell, can, crumbs } from './shared';
import PlanDrawer from './Plan';
import { LateNotice, StepsMeter } from './StepsMeter';
import { istDay } from '@ui/utils/dates';
import { errorWords } from '@ui/utils/errorWords.js';
import { Button } from '../components/ui/Primitives';

/**
 * Joining & Leaving → Joining: everyone joining or recently joined. Before
 * day one: details to check, preparing, ready for day one (every step due by
 * the joining day done). After it: joined with steps open, then done. A
 * plan that never started says so. View, search and page live in the address.
 * New joiners come in through the one Add employee form.
 */
const VIEWS = [['preparing', 'Before day one'], ['week', 'This week'], ['joined', 'Joined, steps open'], ['forms', 'Pending forms'], ['done', 'Done'], ['all', 'All']];
/* A joining form sent and not sent back (FEATURE-UI-AUDIT gap 22): not opened, opened, or the link ran out. */
const formState = (i) => (i.status === 'EXPIRED' || ((i.status === 'SENT' || i.status === 'STARTED') && new Date(i.expiresAt) < new Date()) ? ['Link ran out', 'ui-pill-neg']
  : i.status === 'STARTED' ? ['Opened, not sent back', 'ui-pill-warn'] : ['Not opened yet', 'ui-pill-neutral']);
const notBack = (invites) => {
  /* One line per person: their latest form, while it is still not back. */
  const latest = new Map();
  for (const i of invites) if (!latest.has(i.employeeId)) latest.set(i.employeeId, i);
  return [...latest.values()].filter((i) => ['SENT', 'STARTED', 'EXPIRED'].includes(i.status)).map((i) => ({ ...i, name: i.employeeName }));
};
export const STAGE_PILL = { CHECK: 'ui-pill-warn', PREPARING: 'ui-pill-neutral', READY: 'ui-pill-pos', JOINED: 'ui-pill-info', DONE: 'ui-pill-pos', NO_PLAN: 'ui-pill-neg', NOTICE: 'ui-pill-warn', LAST_DAY: 'ui-pill-warn', CLEARING: 'ui-pill-info' };

export default function Joining({ params = {}, updateParams, openScreen }) {
  const perms = usePermissions();
  const p = params || {};
  const canForms = can(perms, 'PEOPLE::Lifecycle::VIEW');
  const views = VIEWS.filter(([key]) => key !== 'forms' || canForms);
  const view = views.some(([k]) => k === p.view) ? p.view : 'preparing';
  const page = Math.max(1, Number(p.page || 1));
  const size = [25, 50, 100].includes(Number(p.size)) ? Number(p.size) : 25;
  const set = (patch, push = false) => updateParams?.(patch, { push });
  const query = { view, q: p.q, limit: size, offset: (page - 1) * size };
  const queryKey = JSON.stringify(query);
  const list = useRequest(async () => ({ key: queryKey, page: await pageJoiners(query) }), [queryKey], { enabled: view !== 'forms' });
  const current = list.data?.key === queryKey ? list.data.page : null;
  /* Joining forms: for the Forms not back view, and for the details held for Payroll (gap 15). */
  const invites = useRequest(() => (canForms ? listInvites() : Promise.resolve([])), [canForms]);
  const forms = notBack(invites.data || []);
  const formQuery = String(p.q || '').trim().toLowerCase();
  const matchingForms = forms.filter((form) => [form.employeeName, form.employeeCode]
    .some((value) => String(value || '').toLowerCase().includes(formQuery)));
  const held = (invites.data || []).filter((i) => i.statutory?.status === 'HELD');
  const canSendHeld = held.length > 0 && hasApp('payroll') && can(perms, 'PEOPLE::Statutory Details::EDIT');
  const [sending, setSending] = useState(false);
  const sendHeld = async () => {
    setSending(true);
    try {
      const r = await sendHeldToPayroll();
      notify.success(r?.sent ? `${r.sent === 1 ? 'One joiner’s' : `${r.sent} joiners’`} details sent to Payroll.` : 'Nothing was waiting to go to Payroll.');
      invites.reload();
    } catch (e) {
      notify.error(errorWords(e, 'send the details to Payroll'));
    } finally {
      setSending(false);
    }
  };
  const [open, setOpen] = useState(null);
  const counts = { ...(list.data?.page?.counts || {}), forms: forms.length };
  const canAdd = can(perms, 'PEOPLE::Employees::CREATE');
  /* Joining steps past their date, across every joiner (the task queue's own count); a refusal leaves the tile out. */
  const lateSteps = useRequest(() => pageTasks({ view: 'late', kind: 'JOINING', limit: 1 }).catch(() => null), []);
  const lateTotal = lateSteps.data ? Number(lateSteps.data.total || 0) : null;
  const overdue = { key: 'late', label: lateTotal === 1 ? 'overdue step' : 'overdue steps', value: lateTotal, tone: 'warn',
    onClick: openScreen ? () => openScreen('checklists', { view: 'late', kind: 'JOINING' }) : undefined };
  /* Opened without a view: the first tab that has rows, not an empty "Before day one" beside a tab with forty (People plan 8 Nov 2026, step 2). Once. */
  const steered = useRef(false);
  useEffect(() => {
    if (steered.current || p.view || !current?.counts) return;
    steered.current = true;
    if (Number(counts.preparing) > 0) return;
    const first = views.find(([k]) => k !== 'done' && k !== 'all' && Number(counts[k]) > 0);
    if (first) set({ view: first[0] });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first answer only
  }, [list.data]);

  const columns = [
    { key: 'person', label: 'Person', always: true, render: (r) => <PersonCell person={r} line={[r.code, r.designation, r.department].filter(Boolean).join(' · ')} /> },
    { key: 'joins', label: 'Joins on', render: (r) => <span className="tabular-nums whitespace-nowrap">{formatDate(r.dateOfJoining)}</span> },
    { key: 'stage', label: 'Stage', render: (r) => <span className={`ui-pill ${STAGE_PILL[r.stage] || 'ui-pill-neutral'}`}>{r.stageLabel}</span> },
    { key: 'steps', label: 'Steps', render: (r) => <StepsMeter done={r.done} total={r.total} late={r.late} /> },
    { key: 'next', label: 'Next step', render: (r) => <NextTask next={r.next} /> },
  ];

  return (
    <div className="people-register people-joining" data-column-sizing="content">
      <ListHeader
        breadcrumb={crumbs()}
        title="Joining"
        secondary={openScreen && can(perms, 'PEOPLE::Employees::EDIT') ? <button type="button" className="ui-btn ui-btn-secondary" onClick={() => openScreen('journeySteps')}><ListChecks size={16} aria-hidden="true" /> Joining steps</button> : null}
        primary={canAdd ? { label: 'Add employee', icon: UserPlus, onClick: () => openScreen?.('employeeNew') } : null}
        strip={<CountLine label="Joining figures" items={[overdue]} />}
        toolbar={<SearchField value={p.q || ''} onSearch={(q) => set({ q: q || null, page: null })} placeholder={view === 'forms' ? 'Search name or ID' : 'Search joiners'} label="Search joiners" className="w-full sm:w-72" />}
        tabs={views.map(([k, l]) => ({ key: k, label: l, count: k !== 'all' && k !== 'done' ? counts[k] : 0 }))}
        tab={view}
        onTab={(k) => { steered.current = true; set({ view: k, page: null }, true); }}
      />
      {view === 'forms' ? null : <LateNotice rows={current?.rows} />}
      {canSendHeld ? (
        <Alert tone="info" title={`${held.length === 1 ? 'One joiner’s' : `${held.length} joiners’`} PAN, PF, ESI and bank details are kept in People`} action={<Button variant="secondary" size="sm" loading={sending} onClick={sendHeld}>Send to Payroll</Button>}>
          They were approved before Payroll was switched on.
        </Alert>
      ) : null}
      {view === 'forms' ? <FormsNotBack rows={matchingForms} query={formQuery} clear={() => set({ q: null, page: null })} loading={invites.loading} error={invites.error} reload={invites.reload} openScreen={openScreen} /> : (
      <ReviewTable key={JSON.stringify([view, p.q, page, size])} compactActions
        label="Joining"
        columns={columns}
        rows={current?.rows || []}
        total={Number(current?.total || 0)}
        page={page}
        pageSize={size}
        noun="people"
        onPage={(n) => set({ page: n > 1 ? n : null }, true)}
        onPageSize={(n) => set({ size: n === 25 ? null : n, page: null })}
        onRowClick={(r) => setOpen(r)}
        loading={list.loading || (!current && list.refreshing)}
        refreshing={!!current && list.refreshing}
        rowActions={(r) => [{ key: 'plan', label: 'Open plan', onSelect: () => setOpen(r) }, { key: 'record', label: 'Open their record', onSelect: () => openScreen?.('employee', { id: r.id }) }]}
        card={(r) => (
          <span className="people-joining-card">
            <strong>{r.name}</strong>
            <span className="ui-caption">{[r.code, r.designation].filter(Boolean).join(' · ')}</span>
            <span className={`ui-pill ${STAGE_PILL[r.stage] || 'ui-pill-neutral'}`}>{r.stageLabel}</span>
            <span className="ui-caption tabular-nums">{['JOINED', 'DONE'].includes(r.stage) ? 'Joined' : 'Joins'} {formatDate(r.dateOfJoining)} · {r.total ? `${r.done} of ${r.total} steps` : 'No plan'}{r.late ? `, ${r.late} late` : ''}</span>
            {r.next && <span className="people-joining-next"><span>Next step</span><NextTask next={r.next} /></span>}
          </span>
        )}
        empty={list.error ? <ErrorState error={list.error} onRetry={list.reload} />
          : p.q ? <EmptyState kind="filtered" title="Nobody matches" onClearFilters={() => set({ q: null, page: null })} />
            : <EmptyState icon={UserPlus} title={view === 'week' ? 'Nobody starts this week' : view === 'preparing' ? 'No upcoming joiners' : view === 'joined' ? 'No joiners with open steps' : view === 'done' ? 'No completed joining plans' : 'No joiners yet'} />}
      />
      )}
      {open ? <PlanDrawer row={open} kind="JOINING" canEdit={can(perms, 'PEOPLE::Employees::EDIT')} canAssign={can(perms, 'PEOPLE::Employees::EDIT')} openScreen={openScreen} onClose={() => setOpen(null)} onChanged={list.reload} /> : null}
    </div>
  );
}

/** Joining forms sent and not back: whose, when and how they went, and where each stands. Sending again is on the person's record. */
function FormsNotBack({ rows, query, clear, loading, error, reload, openScreen }) {
  const columns = [
    { key: 'person', label: 'Person', always: true, render: (i) => <PersonCell person={{ name: i.employeeName }} line={[i.employeeCode, i.dateOfJoining ? `joins ${formatDate(String(i.dateOfJoining).slice(0, 10))}` : null].filter(Boolean).join(' · ')} /> },
    { key: 'sent', label: 'Sent', render: (i) => <span className="whitespace-nowrap"><span className="tabular-nums">{formatDate(istDay(i.createdAt))}</span><span className="block ui-caption">{i.channel === 'SMS' ? 'Link by phone' : `To ${i.sentTo}`}</span></span> },
    { key: 'state', label: 'Where it is', render: (i) => { const [label, pill] = formState(i); return <span className={`ui-pill ${pill}`}>{label}</span>; } },
    { key: 'until', label: 'Link works until', render: (i) => <span className="tabular-nums whitespace-nowrap">{formatDate(istDay(i.expiresAt))}</span> },
  ];
  return (
    <ReviewTable key={query} compactActions
      label="Pending forms"
      columns={columns}
      rows={rows}
      total={rows.length}
      page={1}
      pageSize={Math.max(25, rows.length)}
      noun="forms"
      loading={loading}
      onRowClick={(i) => openScreen?.('employee', { id: i.employeeId })}
      rowActions={(i) => [{ key: 'record', label: 'Open their record to send again', onSelect: () => openScreen?.('employee', { id: i.employeeId }) }]}
      card={(i) => {
        const [label, pill] = formState(i);
        return (
          <span className="people-joining-card">
            <strong>{i.employeeName}</strong>
            <span className={`ui-pill ${pill}`}>{label}</span>
            <span className="ui-caption tabular-nums">Sent {formatDate(istDay(i.createdAt))} · works until {formatDate(istDay(i.expiresAt))}</span>
          </span>
        );
      }}
      empty={error ? <ErrorState error={error} onRetry={reload} /> : query ? <EmptyState kind="filtered" title="No matching forms" onClearFilters={clear} /> : <EmptyState icon={UserPlus} title="No forms awaiting a response" />}
    />
  );
}
