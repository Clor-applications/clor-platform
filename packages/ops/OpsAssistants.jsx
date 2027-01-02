import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { Clock3, Settings2 } from 'lucide-react';
import { AiDiagnostics } from './AiDiagnostics';
import { AgentIcon } from './AiLayout';
import { Assignments } from './Assignments';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsAssistants, opsPreviewDraft, opsReviewDraft, opsSetSwitch } from './api';
import { Err, Loading, errorWords } from './kit';
import { inr } from './money';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const primary = 'ws-btn ws-btn--primary';
const clock = value => new Date(value).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
}) + ' IST';
const checks = [
  ['incidents', 'Critical alerts', 'alerts'],
  ['support', 'Urgent tickets', 'tickets'],
  ['reviews', 'Payment reviews', 'payments', { status: 'REVIEW' }],
  ['leads', 'Sales follow-ups', 'demos'],
  ['invoices', 'Overdue invoices', 'invoices'],
];
const provider = source => source === 'on-device' ? 'On-device AI'
  : source === 'reviewed-model' ? 'Saved AI wording'
  : source === 'server-model' ? 'Server AI'
  : source === 'local-model' ? 'Local model' : 'Template';

const outcomes = { paid: 'Renewals paid', active: 'Trials converted', setup: 'Companies set up', returned: 'Customers returned' };

function Brief({ brief, go, refresh, locked }) {
  const { current, morning, advice, work } = brief;
  const completed = work && Object.entries(outcomes).filter(([key]) => work.completed[key]);
  const urgent = current.incidents || current.support || current.reviews;
  const next = !urgent && work?.decisions ? 'Review pending approvals.' :
    !urgent && work?.due ? 'Check overdue agent follow-ups.' : advice.text;
  return <Panel title="Today’s priorities" action={refresh && <button type="button" className={quiet}
    disabled={locked} onClick={refresh}>Refresh briefing</button>}>
    <div className="grid gap-3">
      <div><strong>{next}</strong> {next === advice.text && advice.source && advice.source !== 'template' && <span className="ws-item-sub">· {provider(advice.source)}</span>}</div>
      {work && <>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={quiet} onClick={() => go('approvals')}>For your approval · {work.decisions}</button>
          <button type="button" className={quiet} onClick={() => go('agents')}>Follow-ups due · {work.due}</button>
          {work.nextExpiry && <span className="ws-item-sub">First approval expires {clock(work.nextExpiry)}</span>}
          {work.awaiting > 0 && <span className="ws-item-sub">Awaiting another reviewer · {work.awaiting}</span>}
        </div>
        <div>
          <h3 className="font-semibold">Completed today</h3>
          <p className="ws-item-sub">{[
            ...completed.map(([key, label]) => label + ' ' + work.completed[key]),
            work.cleared ? 'Queues cleared ' + work.cleared : '',
          ].filter(Boolean).join(' · ') || 'No verified completions yet.'}</p>
        </div>
      </>}
      <p className="ws-item-sub">Updated {clock(current.at)} · {morning ? 'Morning snapshot at ' + clock(morning.at) : 'Morning snapshot pending · scheduled from 8:30 am IST'}</p>
      <table className="w-full text-sm">
        <thead><tr><th className="text-left">Work queue</th><th className="text-right">Morning</th><th className="text-right">Now</th></tr></thead>
        <tbody>{checks.map(([key, label, page, params]) =>
          <tr key={key}>
            <th scope="row" className="py-1 text-left"><button type="button" className={quiet} onClick={() => go(page, params || {})}>{label}</button></th>
            <td className="text-right tabular-nums">{morning?.[key] ?? '—'}</td>
            <td className="text-right font-semibold tabular-nums">{current[key]}</td>
          </tr>)}</tbody>
      </table>
    </div>
  </Panel>;
}

function Queue({ kind, rows, disabled, preview, go }) {
  const sales = kind === 'sales';
  return <Panel title={sales ? 'Sales follow-ups' : 'Finance reminders'}>
    <div className="grid gap-3">
      <p className="ws-card-blurb">{sales ? 'New enquiries and due follow-ups without a scheduled demo or saved quote.' :
        'Overdue CLOR subscription invoices. Check payment records and reminder preferences before contacting a customer.'} Up to eight shown.</p>
      {!rows.length && <p className="ws-item-sub">Nothing waiting here.</p>}
      {rows.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <button type="button" className={quiet} onClick={() => go(sales ? 'demos' : 'invoices', {}, row.id)}>
            {sales ? row.company || 'Open enquiry' : row.number}
          </button>
          <div className="ws-item-sub">{sales
            ? (row.followUpAt ? 'Follow up ' + clock(row.followUpAt) : 'Received ' + clock(row.createdAt))
            : inr(row.total) + ' · Due ' + clock(row.dueDate)}</div>
          {sales && row.nextStep && <p className="ws-item-sub">{row.nextStep}</p>}
        </div>
        <button type="button" className={quiet} disabled={disabled || row.held} onClick={() => preview(kind, row)}>
          {sales ? 'Draft follow-up' : 'Draft reminder'}
        </button>
      </div>)}
    </div>
  </Panel>;
}

const ticketStatus = { follow_up: 'Follow-up due', unassigned: 'Unassigned', reply: 'Awaiting reply' };

function TeamInbox({ data, go, disabled, preview, onEnquiries }) {
  const { team, brief } = data;
  const { incidents, support, payments } = team.urgent;
  const attention = team.attention;
  const reviews = onEnquiries && attention && (attention.sales > 0 || attention.support > 0);
  const urgent = [
    ...incidents.map(r => ({ key: 'alert-' + r.id, desk: 'Operations', title: r.title,
      why: (r.signal === 'unacknowledged' ? 'Unacknowledged · Critical since ' : 'Critical alert since ') + clock(r.firstSeenAt), action: 'Check alerts', open: () => go('alerts', {}) })),
    ...support.map(r => ({ key: 'ticket-' + r.id, desk: 'Support', title: 'Urgent ticket T-' + r.number,
      why: (ticketStatus[r.signal] ? ticketStatus[r.signal] + ' · ' : '') + 'Last updated ' + clock(r.updatedAt), action: 'Review ticket', open: () => go('tickets', {}, r.id) })),
    ...payments.map(r => ({ key: 'review-' + r.id, desk: 'Finance', title: r.number || 'Invoice under review',
      why: r.signal === 'past_due' ? 'Past due · Verify payment before any reminder.' : 'Check the payment before any reminder.', action: 'Review payment', open: () => go('invoices', {}, r.id) })),
  ];
  const candidates = ['sales', 'finance'].flatMap(kind => data[kind].map(row => {
    const prepared = team.work.find(item => item.kind === kind && item.id === row.id && item.updatedAt === row.updatedAt);
    const sales = kind === 'sales';
    return { row, kind, prepared, title: sales ? row.company || 'Sales enquiry' : row.number,
      when: sales ? row.followUpAt || row.createdAt : row.dueDate,
      purpose: sales ? (row.nextStep || 'Review the enquiry before replying') : 'Confirm payment of ' + inr(row.total) };
  }));
  // Keep Finance in its chronological slots. Only Sales can be reordered.
  const chronological = [...candidates].sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  let salesIndex = 0;
  const drafts = team.salesRanked
    ? chronological.map(item => item.kind === 'sales' ? candidates[salesIndex++] : item)
    : chronological;
  const ready = drafts.filter(d => d.prepared && !d.prepared.held && !d.row.held);
  const held = drafts.filter(d => d.row.held || d.prepared?.held);
  const next = ready[0] || drafts.find(d => !d.prepared && !d.row.held);
  const more = brief.current.incidents + brief.current.support + brief.current.reviews > urgent.length;
  return <>
    <div className="ai-inbox">
      <Panel title="Today’s work" action={<span className="ai-time">
        <Clock3 size={14} aria-hidden="true" />{team.lastRun ? 'Last check ' + clock(team.lastRun) : 'First check pending'}
      </span>}>
        <dl className="ai-metrics">
          {[['Prepared', ready.length], ['To check', drafts.length - ready.length - held.length],
            ['On hold', held.length], ['Reviewed today', team.reviewed]].map(([label, n]) =>
            <div key={label}><dt className="ws-item-sub">{label}</dt><dd className="text-xl font-semibold tabular-nums">{n}</dd></div>)}
        </dl>
        {reviews && <div className="flex flex-wrap gap-2">
          {attention.sales > 0 && <button type="button" className={quiet} onClick={() => onEnquiries('salesReview')}>
            Review unscheduled leads ({attention.sales})
          </button>}
          {attention.support > 0 && <button type="button" className={quiet} onClick={() => onEnquiries('supportReview')}>
            Review overdue tickets ({attention.support})
          </button>}
        </div>}
        {urgent.length > 0 && <div>
          <h3 className="font-semibold">Needs your attention</h3>
          <ul className="ws-list ai-urgent">{urgent.map(item => <li className="ws-item flex-wrap justify-between" key={item.key}>
            <AgentIcon id={item.desk.toLowerCase()} />
            <div><strong>{item.desk} · {item.title}</strong><p className="ws-item-sub">{item.why}</p></div>
            <button type="button" className={quiet} onClick={item.open}>{item.action}</button>
          </li>)}</ul>
          {more && <p className="ws-item-sub">See the daily briefing for all totals.</p>}
        </div>}
        {next && <div className="flex flex-wrap gap-3 items-center justify-between">
          <div><strong>Next draft · {next.title}</strong><p className="ws-item-sub">{next.purpose}</p></div>
          <button type="button" className={primary} disabled={disabled} onClick={() => preview(next.kind, next.row)}>Review next draft</button>
        </div>}
        {!reviews && !urgent.length && !drafts.length && !brief.work?.decisions && !brief.work?.due && <p className="ws-card-blurb">No urgent decisions or new drafts waiting.</p>}
      </Panel>
    </div>
    <details>
      <summary className="cursor-pointer font-semibold">All follow-ups ({drafts.length})</summary>
      <Panel title="Sales and Finance">
      <p className="ws-item-sub">Up to eight per queue. Each preview checks the source again. Reviewed items return tomorrow or when the record changes.</p>
      {drafts.length ? <ul className="ws-list">{drafts.map(({ row, kind, title, when, purpose, prepared }) =>
        <li key={kind + row.id} className="ws-item flex-wrap justify-between">
          <div>
            <button className="ws-name-link" type="button" onClick={() => go(kind === 'sales' ? 'demos' : 'invoices', {}, row.id)}>{title}</button>
            <p className="ws-item-sub">{kind === 'sales' ? 'Sales' : 'Finance'} · {purpose} · {clock(when)}</p>
            {prepared?.held && <p className="ws-item-sub">On hold at the last check. Review the record and contact preferences first.</p>}
          </div>
          <button type="button" className={quiet} disabled={disabled || row.held} onClick={() => preview(kind, row)}>
            {row.held ? 'On hold' : prepared?.held ? 'Recheck eligibility' : prepared ? 'Review draft' : 'Prepare draft'}
          </button>
        </li>)}</ul> : <p className="ws-item-sub">No follow-ups waiting.</p>}
      </Panel>
    </details>
  </>;
}

export function FinanceDesk({ go }) {
  const { data, loading, refreshing, reload, error } = useRequest(opsAssistants, []);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load finance reminders')}</Err>;
  if (loading || !data) return <Loading />;
  return <DraftReview data={data} refreshing={refreshing} reload={reload}>
    {({ preview, disabled, panel }) => <>
      <Queue kind="finance" rows={data.finance} go={go} disabled={disabled} preview={preview} />
      {panel}
    </>}
  </DraftReview>;
}

function Assistants({ go, expand, onEnquiries }) {
  const briefing = useRef(null);
  const { data, loading, refreshing, reload, error } = useRequest(opsAssistants, []);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load the assistants')}</Err>;
  if (loading || !data) return <Loading />;
  function openBrief() {
    if (!briefing.current) return;
    briefing.current.open = true;
    briefing.current.querySelector('summary').focus();
  }
  return <DraftReview data={data} refreshing={refreshing} reload={reload}>
    {({ preview, disabled, panel }) => <>
      {expand && <Assignments go={go} expand={expand} inbox={{ data, preview, disabled, onEnquiries, openBrief, reload }} />}
      {data.team && <details ref={briefing}>
        <summary className="cursor-pointer font-semibold">Daily briefing
          {data.brief.work && <span className="ws-item-sub font-normal"> · For approval {data.brief.work.decisions} · Follow-ups due {data.brief.work.due}</span>}
        </summary>
        <Brief brief={data.brief} go={go} refresh={reload} locked={disabled || refreshing} />
      </details>}
      {data.team ? <TeamInbox data={data} go={go} onEnquiries={onEnquiries} disabled={disabled} preview={preview} />
        : data.brief && <Brief brief={data.brief} go={go} />}
      {panel}
      {!data.team && data.sales && <Queue kind="sales" rows={data.sales} go={go} disabled={disabled} preview={preview} />}
      {!data.team && data.finance && <Queue kind="finance" rows={data.finance} go={go} disabled={disabled} preview={preview} />}
    </>}
  </DraftReview>;
}

// Enquiries and the owner inbox share the same versioned preview, approval
// and clipboard path. Only a successful review makes text available to copy.
export function DraftReview({ data, refreshing, reload, children }) {
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [manual, setManual] = useState('');
  const [email, setEmail] = useState(null);
  const active = useRef(null);
  const reviewArea = useRef(null);
  const [lastPreview, setLastPreview] = useState(null);
  const [lastDraftAt, setLastDraftAt] = useState(null);
  const defaultSource = data.wordingSource ?? (data.modelConfigured ? 'local-model' : 'template');
  useLayoutEffect(() => {
    if (pending || problem || notice) reviewArea.current?.focus();
  }, [pending, problem, notice]);
  useEffect(() => {
    if (!data.team || busy || pending || refreshing) return;
    const timer = setInterval(reload, 15 * 60_000);
    return () => clearInterval(timer);
  }, [data, busy, pending, refreshing, reload]);
  const disabled = busy || refreshing || Boolean(pending) || data?.used >= data?.limit;
  async function preview(kind, row) {
    if (disabled) return;
    setBusy(true);
    setNotice('');
    setProblem('');
    setManual('');
    setEmail(null);
    try {
      const record = { kind, id: row.id, updatedAt: row.updatedAt };
      const draft = data.centralEnabled ? await opsPreviewDraft(record, true) : await opsPreviewDraft(record);
      if (kind === 'sales') {
        setLastPreview({ source: provider(draft.source), reason: data.centralEnabled && draft.source !== 'server-model' ? 'server' : draft.device?.reason });
        if (draft.source === 'on-device') setLastDraftAt(Date.now());
      }
      setPending({ ...draft, kind, title: row.company || row.number || 'Sales follow-up' });
    } catch (e) {
      setProblem(errorWords(e, 'prepare the draft'));
    } finally {
      setBusy(false);
    }
  }

  async function review(decision) {
    if (!pending || busy) return;
    setBusy(true);
    setProblem('');
    try {
      const result = await opsReviewDraft(pending.id, { decision, text: pending.text });
      if (!active.current || result.decision !== decision) return;
      if (decision === 'COPY') {
        if (pending.kind === 'sales') setEmail({ title: pending.title, text: pending.text });
        try {
          await navigator.clipboard.writeText(pending.text);
          setNotice('Copied for editing. No message was sent.');
        } catch {
          setManual(pending.text);
          setNotice('Clipboard unavailable. Select the approved draft below to copy it.');
        }
      } else setNotice('Draft discarded.');
    } catch (e) {
      setProblem(errorWords(e, 'review the draft'));
    } finally {
      if (active.current) {
        setPending(null);
        setBusy(false);
        reload();
      }
    }
  }

  const panel = data.limit == null && !busy && !pending && !problem && !notice && !manual ? null : (
    <Panel title="Draft review" action={<button type="button" className={quiet} disabled={busy || refreshing || Boolean(pending)} onClick={reload}>Refresh</button>}>
      <div ref={reviewArea} tabIndex={-1} role="group" aria-label="Preview and approval" className="grid gap-2">
        {data.limit != null && <p className="ws-item-sub">{data.used} of {data.limit} previews today · {provider(pending?.source ?? defaultSource)}</p>}
        {data.sales && <p className="ws-item-sub">{data.prices ? 'Price book v' + data.prices + ' is published. Review quotes in Sales.' : 'No published price book. Drafts omit prices.'}</p>}
        {problem && <Err>{problem}</Err>}
        {notice && <p role="status">{notice}</p>}
        {email && <div className="flex flex-wrap items-center gap-2">
          <a className="ws-name-link" href={'mailto:?subject=Your%20CLOR%20enquiry&body=' + encodeURIComponent(email.text)}>
            Open approved draft in email
          </a>
          <span className="ws-item-sub">Check the recipient for {email.title} in Sales. The address is blank.</span>
          <button type="button" className={quiet} onClick={() => setEmail(null)}>Dismiss email draft</button>
        </div>}
        {manual && <textarea aria-label="Approved draft" className="ui-input" readOnly rows={6} value={manual} onFocus={e => e.target.select()} />}
        {busy && <p role="status">Checking the latest record…</p>}
        {pending && <>
          <strong role="status">{pending.title} · {provider(pending.source)}</strong>
          <p className="whitespace-pre-wrap">{pending.text}</p>
          <p className="ws-item-sub">Check the wording and source. Approval expires in 15 minutes. This never sends a message.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={busy} onClick={() => review('COPY')}>Approve and copy</button>
            <button type="button" className={quiet} disabled={busy} onClick={() => review('DISCARD')}>Discard</button>
          </div>
        </>}
      </div>
      {(data.sales || (data.kind === 'sales' && lastPreview)) && <AiDiagnostics central={data.centralEnabled} defaultSource={provider(defaultSource)}
        preview={lastPreview} lastDraftAt={lastDraftAt} busy={busy} clock={clock} />}
    </Panel>
  );
  return <div ref={active} className="grid gap-3">{children({ preview, disabled, panel })}</div>;
}

export function OpsAssistants({ me, setting, go, onSaved, expand, onEnquiries, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!setting || !['SUPER_ADMIN', 'SALES', 'BILLING'].includes(me?.role)) return children || null;
  async function toggle() {
    setBusy(true);
    setError('');
    try {
      onSaved(await opsSetSwitch('opsCopilots', { open: !setting.open }));
    } catch (e) {
      setError(errorWords(e, 'change the internal assistants'));
    } finally {
      setBusy(false);
    }
  }
  const controls = <div className="ai-controls">
    <Panel title="Internal Ops assistants">
      <div className="grid gap-2">
        <p className="ws-card-blurb">Checks every 15 minutes while the server is awake. Drafts require your approval.</p>
        <div className="flex items-center gap-3">
          <span className={setting.open ? 'ws-pill ws-pill--ok' : 'ws-pill'}>{setting.open ? 'Enabled' : 'Off'}</span>
          {me.role === 'SUPER_ADMIN' && <button type="button" className={setting.open ? quiet : primary} disabled={busy} onClick={toggle}>
            {busy ? 'Saving…' : setting.open ? 'Pause internal assistants' : 'Enable internal assistants'}
          </button>}
        </div>
        <Err>{error}</Err>
      </div>
    </Panel>
    {children}
  </div>;
  return <>
    {setting.open && !busy && !error && <Assistants key={me.role + setting.updatedAt} go={go} onEnquiries={onEnquiries} expand={me.role === 'SUPER_ADMIN' ? expand : undefined} />}
    {setting.open && me.role === 'SUPER_ADMIN' ? <details className="ai-settings">
      <summary><Settings2 size={16} aria-hidden="true" />Team settings</summary>
      {controls}
    </details> : controls}
  </>;
}
