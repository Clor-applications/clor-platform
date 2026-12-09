import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { errorWords } from '@ui/utils/errorWords';
import { LoadError, Loading, PageHead, Panel, StatusPill, WsDrawer, askDiscard } from '../../../apps/admin/src/screens/wsKit';
import '../../../apps/admin/src/screens/workspace.css';
import { approveReopen, askReopen, listLocks, refuseReopen, withdrawReopen } from './api';

/**
 * Compliance → Period locks (server: routes/compliance.ts).
 *
 * What is closed in the company, payroll periods and attendance months, and
 * the requests to reopen them. With Compliance on, a closed period reopens
 * only when someone other than the person who asked approves, and every
 * request stays here with its reason and decision: the record an auditor
 * reads.
 */

const KIND_WORD = { PAYROLL_PERIOD: 'Payroll', ATTENDANCE_MONTH: 'Attendance' };
const STATUS = { APPROVED: ['ok', 'Reopened'], REJECTED: ['off', 'Refused'], CANCELLED: ['neutral', 'Withdrawn'] };
const when = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function NoteForm({ id, label, hint, min, value, onChange, error }) {
  return (
    <form id={id} className="grid gap-2" onSubmit={(e) => e.preventDefault()}>
      {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}
      <label htmlFor={`${id}-note`} className="text-sm">{label}</label>
      <textarea id={`${id}-note`} className="ui-input" rows={4} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} />
      <p className="ws-card-blurb">{hint}{min ? ` At least ${min} characters.` : ''}</p>
    </form>
  );
}

export function PeriodLocks() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [drawer, setDrawer] = useState(null); // { mode: 'ask' | 'refuse', subject?, request? }
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [formError, setFormError] = useState('');
  const [said, setSaid] = useState('');

  const load = useCallback(() => {
    listLocks().then((r) => (setD(r), setError(''))).catch((e) => setError(errorWords(e, 'load the period locks')));
  }, []);
  useEffect(load, [load]);

  const waiting = useMemo(() => (d?.requests || []).filter((r) => r.status === 'PENDING'), [d]);
  const decided = useMemo(() => (d?.requests || []).filter((r) => r.status !== 'PENDING'), [d]);
  const closed = useMemo(() => {
    if (!d) return [];
    const asked = new Set(waiting.map((r) => `${r.kind}:${r.subjectId}`));
    return [
      ...d.payroll.filter((p) => p.locked).map((p) => ({ kind: 'PAYROLL_PERIOD', id: p.id, label: p.label, closedNote: `${when(p.from)} to ${when(p.to)}` })),
      ...d.attendance.map((m) => ({ kind: 'ATTENDANCE_MONTH', id: m.id, label: m.label, closedNote: `Closed ${when(m.lockedAt)}${m.lockedBy ? ` by ${m.lockedBy.name}` : ''}` })),
    ].map((s) => ({ ...s, asked: asked.has(`${s.kind}:${s.id}`) }));
  }, [d, waiting]);

  const open = (next) => {
    setDrawer(next);
    setText('');
    setFormError('');
  };
  const close = () => setDrawer(null);
  const done = (msg) => {
    setSaid(msg);
    setDrawer(null);
    load();
  };
  const act = async (key, fn, msg) => {
    setBusy(key);
    setFormError('');
    try {
      await fn();
      done(msg);
    } catch (e) {
      const words = errorWords(e, 'save that');
      if (drawer) setFormError(words);
      else setError(words);
    } finally {
      setBusy('');
    }
  };

  const min = drawer?.mode === 'ask' ? 10 : 5;
  const ready = text.trim().length >= min;
  const submit = () => {
    if (!ready || busy) return;
    if (drawer.mode === 'ask') {
      act('form', () => askReopen({ kind: drawer.subject.kind, subjectId: drawer.subject.id, reason: text.trim() }), `Asked to reopen ${drawer.subject.label}. Someone else decides.`);
    } else {
      act('form', () => refuseReopen(drawer.request.id, text.trim()), `${drawer.request.subjectLabel} stays closed.`);
    }
  };

  return (
    <div className="ws">
      <PageHead
        title="Period locks"
        description="Closed payroll periods and attendance months. One reopens only when someone other than the person who asked approves, and each request stays here with its reason."
        counts={d ? [waiting.length ? `${waiting.length} waiting for a decision` : '', `${closed.length} closed`].filter(Boolean).join(' · ') : null}
      />
      {said ? <p className="ws-notice" role="status">{said}</p> : null}
      {error ? <LoadError onRetry={() => { setError(''); load(); }}>{error}</LoadError> : null}
      {!d ? (
        error ? null : <Loading />
      ) : (
        <div className="grid gap-10">
          <Panel title="Waiting for a decision">
            {waiting.length ? (
              <div className="ws-table-wrap">
                <table className="ws-table">
                  <caption className="sr-only">Requests waiting for a decision</caption>
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Why</th>
                      <th>Asked by</th>
                      <th><span className="sr-only">Decide</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {waiting.map((r) => {
                      const mine = r.requestedBy?.id === d.me;
                      const canDecide = d.can[r.kind]?.decide && !mine;
                      return (
                        <tr key={r.id}>
                          <td>
                            {r.subjectLabel}
                            <div className="ws-card-blurb">{KIND_WORD[r.kind]}</div>
                          </td>
                          <td style={{ whiteSpace: 'normal' }}>{r.reason}</td>
                          <td>
                            {r.requestedBy?.name || 'Someone'}
                            <div className="ws-card-blurb">{when(r.requestedAt)}</div>
                          </td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>
                            {canDecide ? (
                              <>
                                <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy)} onClick={() => open({ mode: 'refuse', request: r })}>Refuse</button>{' '}
                                <button type="button" className="ws-btn ws-btn--primary" disabled={Boolean(busy)} onClick={() => act(r.id, () => approveReopen(r.id), `${r.subjectLabel} is open again.`)}>
                                  {busy === r.id ? 'Reopening…' : 'Approve and reopen'}
                                </button>
                              </>
                            ) : mine ? (
                              <>
                                <span className="ws-card-blurb">Someone else decides</span>{' '}
                                <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy)} onClick={() => act(r.id, () => withdrawReopen(r.id), 'Request withdrawn.')}>Withdraw</button>
                              </>
                            ) : (
                              <span className="ws-card-blurb">Waiting for an approver</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="ws-card-blurb">No request is waiting.</p>
            )}
          </Panel>

          <Panel title="Closed">
            {closed.length ? (
              <div className="ws-table-wrap">
                <table className="ws-table">
                  <caption className="sr-only">Closed periods</caption>
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>App</th>
                      <th>Details</th>
                      <th><span className="sr-only">Reopen</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {closed.map((s) => (
                      <tr key={`${s.kind}:${s.id}`}>
                        <td>{s.label}</td>
                        <td>{KIND_WORD[s.kind]}</td>
                        <td className="ws-card-blurb">{s.closedNote}</td>
                        <td className="num">
                          {s.asked ? (
                            <span className="ws-card-blurb">Asked</span>
                          ) : d.can[s.kind]?.ask ? (
                            <button type="button" className="ws-btn ws-btn--quiet" onClick={() => open({ mode: 'ask', subject: s })}>Ask to reopen</button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="ws-card-blurb">Nothing is closed yet. Payroll periods lock in Payroll; months close in Attendance.</p>
            )}
          </Panel>

          {decided.length ? (
            <Panel title="Decided">
              <div className="ws-table-wrap">
                <table className="ws-table">
                  <caption className="sr-only">Decided requests</caption>
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Why</th>
                      <th>Asked</th>
                      <th>Decided</th>
                    </tr>
                  </thead>
                  <tbody>
                    {decided.map((r) => {
                      const [tone, word] = STATUS[r.status] || ['neutral', r.status];
                      return (
                        <tr key={r.id}>
                          <td>
                            {r.subjectLabel}
                            <div className="ws-card-blurb">{KIND_WORD[r.kind]}</div>
                          </td>
                          <td style={{ whiteSpace: 'normal' }}>{r.reason}</td>
                          <td>
                            {r.requestedBy?.name || 'Someone'}
                            <div className="ws-card-blurb">{when(r.requestedAt)}</div>
                          </td>
                          <td style={{ whiteSpace: 'normal' }}>
                            <StatusPill tone={tone}>{word}</StatusPill> {r.decidedBy?.name || ''}
                            <div className="ws-card-blurb">{when(r.decidedAt)}{r.decisionNote ? `: ${r.decisionNote}` : ''}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
        </div>
      )}

      <WsDrawer
        open={Boolean(drawer)}
        onClose={close}
        dirty={Boolean(text.trim()) && !busy}
        busy={busy === 'form'}
        title={drawer?.mode === 'ask' ? `Ask to reopen ${drawer.subject.label}` : drawer ? `Refuse reopening ${drawer.request.subjectLabel}` : ''}
        description={drawer?.mode === 'ask' ? 'Someone else who can reopen it decides. Your reason stays on the record.' : 'The period stays closed. The person who asked reads your note.'}
        actions={
          <>
            <button type="button" className="ws-btn ws-btn--quiet" disabled={busy === 'form'} onClick={async () => { if (await askDiscard(Boolean(text.trim()))) close(); }}>Cancel</button>
            <button type="button" className="ws-btn ws-btn--primary" disabled={!ready || busy === 'form'} onClick={submit}>
              {busy === 'form' ? 'Saving…' : drawer?.mode === 'ask' ? 'Ask to reopen' : 'Refuse'}
            </button>
          </>
        }
      >
        {drawer ? (
          <NoteForm
            id="cmp-note"
            label={drawer.mode === 'ask' ? 'Why must it reopen?' : 'Why does it stay closed?'}
            hint={drawer.mode === 'ask' ? 'Say what changed and what will be corrected.' : 'Say what to do instead, if anything.'}
            min={min}
            value={text}
            onChange={setText}
            error={formError}
          />
        ) : null}
      </WsDrawer>
    </div>
  );
}

export default PeriodLocks;
