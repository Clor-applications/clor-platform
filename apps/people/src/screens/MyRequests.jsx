import { errorWords, enumWords } from '@ui/utils/errorWords';
import React, { useState } from 'react';
import { ArrowRight, CalendarDays, Clock } from 'lucide-react';
import SearchField from '@ui/components/ui/SearchField';
import { Plus } from '@ui/components/ui/lineIcons';

import { EmptyState, PageHeader, Button } from '@ui/components/ui/Primitives';
import DataTable from '@ui/components/ui/DataTable';
import Drawer from '@ui/components/ui/Drawer';
import ErrorState from '@ui/components/ui/ErrorState';
import PopupSelect from '@ui/components/pickers/PopupSelect';
import useRequest from '@ui/components/ui/useRequest';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { formatDate } from '@ui/components/ui/DatePicker';
import FormFields from '@ui/requests/FormFields';
import { missingIn, openFile } from '@ui/requests/formFiles';
import { askForm, myFile, myForms, replyMine, withdrawMine } from '../api/requests';

/*
 * My requests (FEATURE-UI-AUDIT gap 25): the requests HR set up — an ID
 * card, a salary certificate, an asset — asked by someone who signs in to
 * CLOR, and followed here: waiting, asked for more (answer it), decided.
 * The same requests as in the employee app; opened from My profile.
 */
const REQUEST_STATUS = { WAITING: 'Waiting for approval', MORE_INFO: 'Needs your reply', APPROVED: 'Approved', REJECTED: 'Rejected', WITHDRAWN: 'Withdrawn' };
const REQUEST_TONE = { WAITING: 'warn', MORE_INFO: 'warn', APPROVED: 'pos', REJECTED: 'neg', WITHDRAWN: 'neutral' };
function RequestStatus({ status }) {
  return <span className={`ui-pill ui-pill-${REQUEST_TONE[status] || 'neutral'}`}>{REQUEST_STATUS[status] || enumWords(status)}</span>;
}

const day = (iso) => (iso ? formatDate(String(iso).slice(0, 10)) : '');
const newKey = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export default function MyRequests({ navItems = [], openScreen }) {
  const req = useRequest(() => myForms(), []);
  const forms = req.error ? [] : req.data?.forms || [];
  const requests = req.error ? [] : req.data?.requests || [];
  const [asking, setAsking] = useState(null);
  const [open, setOpen] = useState(null);

  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const clear = () => { setQuery(''); setStatus(''); };
  const needle = query.trim().toLowerCase();
  const visible = requests.filter((r) =>
    (!status || r.status === status) &&
    [r.formName, REQUEST_STATUS[r.status], ...r.lines.map((l) => l.value)].some((value) => String(value).toLowerCase().includes(needle))
  ).sort((a, b) => Number(b.status === 'MORE_INFO') - Number(a.status === 'MORE_INFO'));
  const shortcuts = [
    ['myLeave', 'My leave', 'Applications and balances', CalendarDays],
    ['myDays', 'My attendance', 'Punches and corrections', Clock],
  ].filter(([key]) => openScreen && navItems.some((item) => item.key === key) && req.error?.code !== 'NO_EMPLOYEE_LINK');

  const columns = [
    { key: 'form', label: 'Request', width: '28%', always: true, render: (r) => <span>{r.formName}</span> },
    { key: 'what', label: 'Details', width: '34%', render: (r) => <span className="block mx-auto max-w-sm whitespace-normal">{r.lines.map((l) => l.value).join(' · ')}</span> },
    { key: 'asked', label: 'Submitted', width: '19%', render: (r) => <span className="tabular-nums whitespace-nowrap">{day(r.askedAt)}</span> },
    { key: 'status', label: 'Status', width: '19%', render: (r) => <RequestStatus status={r.status} /> },
  ];

  return (
    <div className="space-y-6" data-column-sizing="content">
      <PageHeader
        title="My requests"
        actions={forms.length ? (
          <div className="w-full sm:w-64">
            <PopupSelect showValueSubtext={false} ariaLabel="New request" value="" placeholder="New request" onChange={(id) => { const f = forms.find((x) => x.id === id); if (f) setAsking(f); }} options={forms.map((f) => ({ value: f.id, label: f.name }))} />
          </div>
        ) : null}
      />
      {shortcuts.length > 0 && <nav className="people-self-links" aria-label="Employee self-service">
        {shortcuts.map(([key, title, detail, Icon]) => (
          <button key={key} className="people-row people-row-action" type="button" onClick={() => openScreen(key)}>
            <Icon size={19} aria-hidden="true" />
            <span className="flex-1 text-left"><span className="people-row-title">{title}</span><span className="block ui-caption">{detail}</span></span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        ))}
      </nav>}
      {requests.length > 0 && <div className="people-find">
        <SearchField value={query} onSearch={setQuery} label="Search HR requests" placeholder="Search HR requests" className="w-full sm:w-72" />
        <PopupSelect ariaLabel="Request status" placeholder="All statuses" value={status} onChange={setStatus} showValueSubtext={false}
          options={[{ value: '', label: 'All statuses' }, ...Object.entries(REQUEST_STATUS).map(([value, label]) => ({ value, label }))]} />
      </div>}
      {req.error?.code === 'NO_EMPLOYEE_LINK' ? (
        <EmptyState title="No employee file is linked to your sign-in" description="Ask HR to put your email on your employee file to see your requests here." />
      ) : req.error ? (
        <ErrorState error={req.error} onRetry={req.reload} />
      ) : !req.loading && !requests.length ? (
        <EmptyState describe title="No submitted requests"
          description={forms.length ? 'Choose a request above. HR sees it in their Inbox.' : 'HR has not set up any requests yet.'}
          action={forms.length ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => setAsking(forms[0])}><Plus size={14} aria-hidden="true" /> {forms[0].name}</button> : null}
        />
      ) : (
        <DataTable
          label="My requests"
          columns={columns}
          rows={visible}
          rowKey={(r) => r.id}
          total={visible.length}
          page={1}
          pageSize={100}
          noun="requests"
          loading={req.loading}
          refreshing={req.refreshing}
          onRowClick={(r) => setOpen(r)}
          card={(r) => (
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2"><span className="truncate">{r.formName}</span><RequestStatus status={r.status} /></span>
              <span className="block truncate ui-caption">{day(r.askedAt)} · {r.lines.map((l) => l.value).join(' · ')}</span>
            </span>
          )}
          empty={<EmptyState title="No matching requests" action={<button type="button" className="ui-link" onClick={clear}>Clear filters</button>} />}
        />
      )}
      {asking ? <AskDrawer form={asking} onClose={() => setAsking(null)} onSent={() => { setAsking(null); clear(); req.reload(); }} /> : null}
      {open ? <RequestDrawer request={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); req.reload(); }} /> : null}
    </div>
  );
}

function AskDrawer({ form, onClose, onSent }) {
  const [answers, setAnswers] = useState({});
  const [files, setFiles] = useState({});
  const [sending, setSending] = useState(false);
  const [key] = useState(newKey);
  const missing = missingIn(form.fields, answers, files);
  const dirty = Object.values(answers).some((v) => String(v || '').trim()) || Object.values(files).some(Boolean);
  const send = async (e) => {
    e.preventDefault();
    if (missing || sending) return;
    setSending(true);
    try {
      await askForm(form.id, { answers, files: Object.fromEntries(Object.entries(files).filter(([, v]) => v)) }, key);
      notify.success(`Sent. You will see the answer here; HR decides within ${form.slaDays} working days.`);
      onSent();
    } catch (err) {
      notify.error(errorWords(err, 'send it'));
    } finally {
      setSending(false);
    }
  };
  return (
    <Drawer open onClose={onClose} dirty={dirty} title={form.name} widthClass="w-[min(32rem,96vw)]"
      footer={(
        <>
          <button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Cancel</button>
          <Button variant="primary" loading={sending} disabled={Boolean(missing)} type="submit" form="ask-request" title={missing || undefined}>Send request</Button>
        </>
      )}
    >
      <form id="ask-request" onSubmit={send} className="space-y-4">
        {form.description ? <p className="text-sm ui-muted">{form.description}</p> : null}
        <FormFields fields={form.fields} answers={answers} files={files} onAnswer={(k, v) => setAnswers((a) => ({ ...a, [k]: v }))} onFile={(k, v) => setFiles((f) => ({ ...f, [k]: v }))} idPrefix="ask" />
      </form>
    </Drawer>
  );
}

function RequestDrawer({ request: r, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const act = async (what) => {
    if (what === 'withdraw' && !(await confirmDialog({ title: 'Withdraw this request?', message: 'Nobody will decide it. You can ask again later.', confirmLabel: 'Withdraw' }))) return;
    setBusy(what);
    try {
      if (what === 'reply') await replyMine(r.id, note.trim());
      else await withdrawMine(r.id);
      notify.success(what === 'reply' ? 'Answer sent.' : 'Request withdrawn.');
      onDone();
    } catch (e) {
      notify.error(errorWords(e, 'finish that'));
    } finally {
      setBusy('');
    }
  };
  const open = ['WAITING', 'MORE_INFO'].includes(r.status);
  return (
    <Drawer open onClose={onClose} dirty={Boolean(note.trim())} title={r.formName} widthClass="w-[min(32rem,96vw)]"
      actions={open ? (
        <>
          <button type="button" className="ui-btn ui-btn-secondary" disabled={Boolean(busy)} onClick={() => act('withdraw')}>Withdraw</button>
          {r.status === 'MORE_INFO' ? <Button variant="primary" loading={busy === 'reply'} disabled={Boolean(busy) || !note.trim()} onClick={() => act('reply')}>Send answer</Button> : null}
        </>
      ) : null}
    >
      <div className="space-y-4 text-sm">
        <dl className="grid gap-3 sm:grid-cols-2">
          <div><dt className="ui-t-label">Status</dt><dd><RequestStatus status={r.status} /></dd></div>
          <div><dt className="ui-t-label">Asked</dt><dd className="tabular-nums">{day(r.askedAt)}{r.dueAt && open ? ` · due ${day(r.dueAt)}` : ''}</dd></div>
          {r.lines.map((l) => <div key={l.label} className="sm:col-span-2"><dt className="ui-t-label">{l.label}</dt><dd>{l.value}</dd></div>)}
          {r.said ? <div className="sm:col-span-2"><dt className="ui-t-label">{r.status === 'MORE_INFO' ? 'HR asks' : 'Note'}</dt><dd>{r.said}</dd></div> : null}
          {r.replies.map((x) => <div key={x.at} className="sm:col-span-2"><dt className="ui-t-label">You answered, {day(x.at)}</dt><dd>{x.note}</dd></div>)}
        </dl>
        {r.files.length ? (
          <ul className="space-y-1">
            {r.files.map((f) => <li key={f.fileId}><button type="button" className="ui-link" onClick={() => myFile(f.fileId).then(openFile).catch((e) => notify.error(errorWords(e, 'open it')))}>{f.name}</button></li>)}
          </ul>
        ) : null}
        {r.status === 'MORE_INFO' ? (
          <label className="block">
            <span className="ui-label">Your answer</span>
            <textarea className="ui-input w-full" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        ) : null}
      </div>
    </Drawer>
  );
}
