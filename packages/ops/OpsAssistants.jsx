import React, { useLayoutEffect, useRef, useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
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
const provider = source => source === 'local-model' ? 'Local model' : 'Template';

function Brief({ brief, go }) {
  const { current, morning, advice } = brief;
  return <Panel title="Founder’s daily briefing">
    <div className="grid gap-3">
      <div><strong>{advice.text}</strong> <span className="ws-item-sub">· {provider(advice.source)}</span></div>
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
        </div>
        <button type="button" className={quiet} disabled={disabled} onClick={() => preview(kind, row)}>
          {sales ? 'Draft follow-up' : 'Draft reminder'}
        </button>
      </div>)}
    </div>
  </Panel>;
}

function Assistants({ go }) {
  const { data, loading, refreshing, reload, error } = useRequest(opsAssistants, []);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [manual, setManual] = useState('');
  const active = useRef(null);
  const reviewArea = useRef(null);
  useLayoutEffect(() => {
    if (pending || problem || notice) reviewArea.current?.focus();
  }, [pending, problem, notice]);
  const disabled = busy || refreshing || Boolean(pending) || data?.used >= data?.limit;
  async function preview(kind, row) {
    if (disabled) return;
    setBusy(true);
    setNotice('');
    setProblem('');
    setManual('');
    try {
      const draft = await opsPreviewDraft({ kind, id: row.id, updatedAt: row.updatedAt });
      setPending({ ...draft, title: row.company || row.number || 'Sales follow-up' });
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

  return <div ref={active} className="grid gap-3">
    {loading && <Loading />}
    {error && <Err onRetry={reload}>{errorWords(error, 'load the assistants')}</Err>}
    {data && !error && <>
      {data.brief && <Brief brief={data.brief} go={go} />}
      <Panel title="Draft review" action={<button type="button" className={quiet} disabled={busy || refreshing || Boolean(pending)} onClick={reload}>Refresh</button>}>
        <div ref={reviewArea} tabIndex={-1} role="group" aria-label="Preview and approval" className="grid gap-2">
          <p className="ws-item-sub">{data.used} of {data.limit} previews used today · Resets at midnight IST · {data.modelConfigured ? 'Local model configured with template fallback' : 'Templates only'}</p>
          {data.sales && <p className="ws-item-sub">{data.prices ? 'Price book v' + data.prices + ' is published. Review quotes in Sales.' : 'No published price book. Drafts omit prices.'}</p>}
          {problem && <Err>{problem}</Err>}
          {notice && <p role="status">{notice}</p>}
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
      </Panel>
      {data.sales && <Queue kind="sales" rows={data.sales} go={go} disabled={disabled} preview={preview} />}
      {data.finance && <Queue kind="finance" rows={data.finance} go={go} disabled={disabled} preview={preview} />}
    </>}
  </div>;
}

export function OpsAssistants({ me, setting, go, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!setting || !['SUPER_ADMIN', 'SALES', 'BILLING'].includes(me?.role)) return null;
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
  return <>
    <Panel title="Internal Ops assistants">
      <div className="grid gap-2">
        <p className="ws-card-blurb">Owners see the daily briefing. Owners, Sales and Support can review customer health. Sales and Finance can review drafts for their own queues. Only generic writing instructions go to the optional local model.</p>
        <div className="flex items-center gap-3">
          <span className={setting.open ? 'ws-pill ws-pill--ok' : 'ws-pill'}>{setting.open ? 'Enabled' : 'Off'}</span>
          {me.role === 'SUPER_ADMIN' && <button type="button" className={setting.open ? quiet : primary} disabled={busy} onClick={toggle}>
            {busy ? 'Saving…' : setting.open ? 'Pause internal assistants' : 'Enable internal assistants'}
          </button>}
        </div>
        <Err>{error}</Err>
      </div>
    </Panel>
    {setting.open && !busy && !error && <Assistants key={setting.updatedAt} go={go} />}
  </>;
}
