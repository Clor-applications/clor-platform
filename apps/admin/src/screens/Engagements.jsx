import React, { useCallback, useEffect, useState } from 'react';
import Drawer from '@ui/components/ui/Drawer';
import { notify, confirmDialog } from '@ui/components/ui/notify';
import { ExceptionTag } from '@ui/components/ui/ExceptionTag';
import { CountLine } from '@ui/components/ui/CountLine';
import { Button } from '@ui/components/ui/Primitives';
import { errorWords } from '@ui/utils/errorWords';
import {
  approveEngagement,
  declineEngagement,
  decideEngagementChange,
  endEngagement,
  listEngagements,
  removeEngagementPerson,
  shareEngagementDocument,
  downloadEngagementDocument,
} from '@platform/admin/engagements';
import { Empty, Loading, PageHead } from './wsKit';
import { appsWords, changeWords, dateOf, ordered, peopleWords, summaryLines, tagFor } from './engagementsModel';
import './workspace.css';
import './ws-access.css';

/**
 * Admin center → Outside access → Engagements: every CA firm that works in
 * this company, or asks to. The owner approves or declines a request in one
 * tap, removes a person, ends the work, decides a change the firm asked for,
 * and reads what the firm changed once it has ended.
 * Plan: docs/plans/2026-12-08-1500-feat-client-engagements-plan.md (U6).
 */

const STATUS_WORD = { REQUESTED: 'Waiting for you', ACTIVE: 'Working', DECLINED: 'Declined', ENDED: 'Ended', CANCELLED: 'Withdrawn' };

function Detail({ e, onChanged, onClose }) {
  const [busy, setBusy] = useState('');
  const run = async (key, fn, done) => {
    setBusy(key);
    try {
      await fn();
      notify.success(done);
      onChanged();
    } catch (err) {
      notify.error(errorWords(err, 'make the change'));
    } finally {
      setBusy('');
    }
  };
  const ask = async (title, message, confirmLabel) => confirmDialog({ title, message, confirmLabel, tone: 'danger' });
  const open = e.status === 'REQUESTED' || e.status === 'ACTIVE';
  const summary = summaryLines(e.summary);

  const actions =
    e.status === 'REQUESTED' ? (
      <>
        <Button variant="primary" loading={busy === 'approve'} onClick={() => run('approve', () => approveEngagement(e.id), 'Approved. The firm can start work.')}>Approve</Button>
        <Button variant="secondary" loading={busy === 'decline'} onClick={() => run('decline', () => declineEngagement(e.id), 'Declined.')}>Decline</Button>
      </>
    ) : null;

  return (
    <Drawer open onClose={onClose} title={e.firm?.name || 'CA firm'} description={STATUS_WORD[e.status] || e.status} footer={actions ? <div className="flex gap-2">{actions}</div> : null}>
      <dl className="eng-terms">
        <div><dt>Apps</dt><dd>{appsWords(e.apps)}</dd></div>
        <div><dt>Period of work</dt><dd>{e.periodFrom || e.periodTo ? `${dateOf(e.periodFrom) || 'Open'} to ${dateOf(e.periodTo) || 'open'}` : 'Not given'}</dd></div>
        <div><dt>Access ends</dt><dd>{e.endsAt ? dateOf(e.endsAt) : 'No end date'}</dd></div>
        {e.approvedAt ? <div><dt>Approved</dt><dd>{dateOf(e.approvedAt)}</dd></div> : null}
        {e.endedAt ? <div><dt>Ended</dt><dd>{dateOf(e.endedAt)}{e.endReason ? `, ${e.endReason}` : ''}</dd></div> : null}
      </dl>
      {e.note ? <p className="text-sm mt-3">{e.note}</p> : null}

      <h3 className="ws-h3 mt-6">People from the firm</h3>
      {e.people.length ? (
        <ul className="ws-list" aria-label="People from the firm">
          {e.people.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-2">
              <span>{p.name || 'Unnamed'}</span>
              {open ? (
                <button type="button" className="eng-link eng-link--danger" aria-label={`Remove ${p.name || 'this person'}`} disabled={Boolean(busy)}
                  onClick={async () => (await ask('Remove this person?', `${p.name || 'They'} lose access to this company at once.`, 'Remove')) && run(`rm-${p.id}`, () => removeEngagementPerson(e.id, p.id), 'Removed.')}>
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : <p className="ui-caption">Nobody from the firm has access.</p>}
      <p className="ui-caption">Each gets the Accountant role here: full books and reports, no say over users or roles.</p>

      {e.pendingChanges?.length ? (
        <>
          <h3 className="ws-h3 mt-6">Changes the firm asks for</h3>
          <ul className="ws-list">
            {e.pendingChanges.map((c) => (
              <li key={c.id} className="py-2">
                <p className="text-sm">{changeWords(c)}</p>
                <div className="flex gap-3 mt-1">
                  <button type="button" className="eng-link" disabled={Boolean(busy)} onClick={() => run(`ca-${c.id}`, () => decideEngagementChange(e.id, c.id, true), 'Change approved.')}>Approve change</button>
                  <button type="button" className="eng-link" disabled={Boolean(busy)} onClick={() => run(`cd-${c.id}`, () => decideEngagementChange(e.id, c.id, false), 'Change declined.')}>Decline change</button>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h3 className="ws-h3 mt-6">Documents asked for</h3>
      {e.documents.length ? (
        <ul className="ws-list" aria-label="Documents asked for">
          {e.documents.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block">{d.name}</span>
                <span className="ui-caption block">{d.uploaded ? `${d.fileName || 'File'}, shared ${dateOf(d.uploadedAt)}` : 'Not shared yet'}</span>
              </span>
              <span className="flex shrink-0 gap-3">
                {d.uploaded ? (
                  <button type="button" className="eng-link" aria-label={`Download ${d.name}`} onClick={() => downloadEngagementDocument(e.id, d.id, d.fileName).catch((err) => notify.error(errorWords(err, 'download it')))}>Download</button>
                ) : null}
                {open ? (
                  <label className={`eng-link${busy ? ' opacity-50' : ''}`} style={{ cursor: 'pointer' }}>
                    {busy === `up-${d.id}` ? 'Sharing…' : d.uploaded ? 'Replace' : 'Share file'}
                    <input type="file" className="sr-only" aria-label={`Share a file for ${d.name}`} disabled={Boolean(busy)}
                      accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.docx,.csv"
                      onChange={(ev) => {
                        const f = ev.target.files?.[0];
                        ev.target.value = '';
                        if (!f) return;
                        if (f.size > 5 * 1024 * 1024) return notify.error('Files up to 5 MB. Split a larger one, or share it as a PDF.');
                        run(`up-${d.id}`, () => shareEngagementDocument(e.id, d.id, f), `${d.name} shared with the firm.`);
                      }} />
                  </label>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="ui-caption">The firm asked for no documents.</p>}
      {e.documents.length ? <p className="ui-caption">PDF, photo, Excel, Word or CSV, up to 5 MB each. The firm can download them while the engagement runs; the files stay with you after it ends.</p> : null}

      {e.status === 'ENDED' ? (
        <>
          <h3 className="ws-h3 mt-6">What the firm changed</h3>
          <ul className="ws-list" aria-label="What the firm changed">{summary.map((l) => <li key={l} className="py-1 text-sm">{l}</li>)}</ul>
          <p className="ui-caption">From your audit log. Every change is listed there under the person who made it.</p>
        </>
      ) : null}

      {e.status === 'ACTIVE' ? (
        <div className="mt-6">
          <Button variant="secondary" loading={busy === 'end'}
            onClick={async () => (await ask('End this engagement?', 'Everyone from the firm loses access at once. You get a summary of what they changed.', 'End engagement')) && run('end', () => endEngagement(e.id), 'Ended.')}>
            End engagement
          </Button>
        </div>
      ) : null}
    </Drawer>
  );
}

export default function Engagements() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState('');
  const [openId, setOpenId] = useState(null);

  const load = useCallback(() => {
    listEngagements()
      .then((r) => {
        setData({ rows: ordered(r.engagements || []), readAt: Date.now() });
        setFailed('');
      })
      .catch((e) => setFailed(errorWords(e, 'load engagements')));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const rows = data?.rows || [];
  const open = rows.find((r) => r.id === openId) || null;
  const waiting = rows.filter((r) => r.status === 'REQUESTED').length;
  const working = rows.filter((r) => r.status === 'ACTIVE').length;

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead crumbs={['Users & access', 'Engagements']} title="Engagements" description="CA firms that work in this company, or ask to. You approve each one, see who works on it, and it ends on its date." />
        {data ? (
          <CountLine label="Engagement figures" items={[
            { key: 'working', label: 'working now', value: working },
            { key: 'waiting', label: 'waiting for you', value: waiting, tone: 'warn' },
          ]} />
        ) : null}

        {failed ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
            <span>{failed}</span>
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={load}>Try again</button>
          </div>
        ) : !data ? (
          <Loading shape="rows" rows={3} label="Loading engagements…" />
        ) : rows.length ? (
          <div className="ws-table-wrap">
            <table className="ws-table" aria-label="Engagements">
              <thead>
                <tr><th scope="col">Firm</th><th scope="col">People</th><th scope="col">Apps</th><th scope="col">Access ends</th><th scope="col"><span className="sr-only">State</span></th></tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const tag = tagFor(e, data.readAt);
                  return (
                    <tr key={e.id}>
                      <td><button type="button" className="ws-row-link" onClick={() => setOpenId(e.id)}>{e.firm?.name || 'CA firm'}</button></td>
                      <td>{peopleWords(e.people)}</td>
                      <td>{appsWords(e.apps)}</td>
                      <td>{e.endsAt ? dateOf(e.endsAt) : 'No end date'}</td>
                      <td>{tag ? <ExceptionTag label={tag.label} tone={tag.tone} /> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty compact>No CA firm works in this company yet. When your CA sends a request from CLOR, it shows here for you to approve.</Empty>
        )}
      </div>
      {open ? <Detail e={open} onClose={() => setOpenId(null)} onChanged={load} /> : null}
    </div>
  );
}
