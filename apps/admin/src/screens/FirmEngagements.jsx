import React, { useCallback, useEffect, useState } from 'react';
import Drawer from '@ui/components/ui/Drawer';
import { notify } from '@ui/components/ui/notify';
import { ExceptionTag } from '@ui/components/ui/ExceptionTag';
import { CountLine } from '@ui/components/ui/CountLine';
import { Button } from '@ui/components/ui/Primitives';
import { errorWords } from '@ui/utils/errorWords';
import { Plus } from '@ui/components/ui/lineIcons';
import { accountPeople } from '@platform/admin/account';
import { downloadFirmDocument, listFirmEngagements, renewEngagement, requestEngagement } from '@platform/admin/engagements';
import { Empty, Loading, PageHead } from './wsKit';
import { APP_LABEL, appsWords, canRenew, dateOf, ordered, peopleWords, tagFor } from './engagementsModel';
import './workspace.css';
import './ws-access.css';

/**
 * Admin center → Outside access → Client work: a CA firm's engagements with
 * its clients, asked for from the firm's own company. A request goes to the
 * client company's owner, who approves it; nothing opens before that.
 * Plan: docs/plans/2026-12-08-1500-feat-client-engagements-plan.md (U7).
 */

const DAY = 86_400_000;
const isoDay = (v) => new Date(v).toISOString().slice(0, 10);
const endOfDay = (d) => (d ? new Date(`${d}T23:59:59`).toISOString() : null);
const STATUS_WORD = { REQUESTED: 'Waiting for the client', ACTIVE: 'Working', DECLINED: 'Declined', ENDED: 'Ended', CANCELLED: 'Withdrawn' };

function NewRequest({ apps, onClose, onDone }) {
  const [people, setPeople] = useState(null);
  const [form, setForm] = useState({ ownerEmail: '', companyName: '', userIds: [], apps: ['accounting'], periodFrom: '', periodTo: '', endsAt: isoDay(Date.now() + 90 * DAY), documents: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [askName, setAskName] = useState(false);
  const set = (k) => (ev) => setForm((f) => ({ ...f, [k]: ev.target.value }));
  const toggle = (k, v) => setForm((f) => ({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] }));

  useEffect(() => {
    accountPeople()
      .then((d) => setPeople((d.people || []).filter((p) => !p.outsideAccess)))
      .catch(() => setPeople([]));
  }, []);

  const submit = async (ev) => {
    ev.preventDefault();
    setBusy(true);
    try {
      await requestEngagement({
        ownerEmail: form.ownerEmail.trim(),
        companyName: form.companyName.trim() || undefined,
        userIds: form.userIds,
        apps: form.apps.length === apps.length ? null : form.apps,
        periodFrom: form.periodFrom || null,
        periodTo: form.periodTo || null,
        endsAt: endOfDay(form.endsAt),
        documents: form.documents.split('\n').map((s) => s.trim()).filter(Boolean),
        note: form.note.trim() || null,
      });
      onDone('Request sent. The client approves it from CLOR.');
    } catch (err) {
      if (err?.code === 'WHICH_COMPANY' || err?.body?.code === 'WHICH_COMPANY') setAskName(true);
      notify.error(errorWords(err, 'send the request'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open onClose={onClose} title="New engagement request" description="The client company's owner sees who, which apps and until when, and approves it."
      footer={<div className="flex gap-2"><Button variant="primary" type="submit" form="eng-new" loading={busy} disabled={!form.ownerEmail.trim() || !form.userIds.length || !form.apps.length}>Send request</Button><Button onClick={onClose}>Cancel</Button></div>}>
      <form id="eng-new" onSubmit={submit} className="space-y-4">
        <label className="block"><span className="ui-label">Client owner's email</span>
          <input className="ui-input w-full" type="email" required value={form.ownerEmail} onChange={set('ownerEmail')} autoComplete="off" />
          <span className="ui-caption block">A client new to CLOR? Start their company from Company setups instead.</span>
        </label>
        <label className="block"><span className="ui-label">Company name {askName ? '' : <span className="ui-caption">(if the owner has more than one)</span>}</span>
          <input className="ui-input w-full" value={form.companyName} onChange={set('companyName')} required={askName} />
        </label>
        <fieldset>
          <legend className="ui-label">People from your firm</legend>
          {people === null ? <p className="ui-caption">Loading your people…</p> : people.length ? people.map((p) => (
            <label key={p.userId} className="flex items-center gap-2 py-0.5 text-sm">
              <input type="checkbox" className="ui-checkbox" checked={form.userIds.includes(p.userId)} onChange={() => toggle('userIds', p.userId)} /> {p.name || p.email}
            </label>
          )) : <p className="ui-caption">No people found in your firm.</p>}
          <p className="ui-caption">Each gets the Accountant role in the client company. You can add or remove people later; the client is told.</p>
        </fieldset>
        <fieldset>
          <legend className="ui-label">Apps</legend>
          {apps.map((a) => (
            <label key={a} className="flex items-center gap-2 py-0.5 text-sm">
              <input type="checkbox" className="ui-checkbox" checked={form.apps.includes(a)} onChange={() => toggle('apps', a)} /> {APP_LABEL[a] || a}
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="ui-label">Work covers from</span><input type="date" className="ui-input w-full" value={form.periodFrom} onChange={set('periodFrom')} /></label>
          <label className="block"><span className="ui-label">to</span><input type="date" className="ui-input w-full" value={form.periodTo} onChange={set('periodTo')} /></label>
        </div>
        <label className="block"><span className="ui-label">Access ends</span>
          <input type="date" className="ui-input" min={isoDay(Date.now() + DAY)} value={form.endsAt} onChange={set('endsAt')} />
          <span className="ui-caption block">Blank: until the client ends it. Both of you get a reminder a week before.</span>
        </label>
        <label className="block"><span className="ui-label">Documents you need <span className="ui-caption">(one per line)</span></span>
          <textarea className="ui-input w-full" rows={3} value={form.documents} onChange={set('documents')} placeholder={'Bank statements, April to March\nSales register'} />
        </label>
        <label className="block"><span className="ui-label">Note to the client <span className="ui-caption">(optional)</span></span>
          <textarea className="ui-input w-full" rows={2} maxLength={1000} value={form.note} onChange={set('note')} />
        </label>
      </form>
    </Drawer>
  );
}

function Renew({ e, onClose, onDone }) {
  const from = e.endsAt && Date.parse(e.endsAt) > Date.now() ? Date.parse(e.endsAt) : Date.now();
  const [until, setUntil] = useState(isoDay(from + 90 * DAY));
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await renewEngagement(e.id, endOfDay(until));
      onDone('Renewal sent. The client approves it from CLOR.');
    } catch (err) {
      notify.error(errorWords(err, 'send the renewal'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer open onClose={onClose} title={`Renew with ${e.client?.name || 'the client'}`} description="Same people, apps and documents. The client approves the new end date."
      footer={<div className="flex gap-2"><Button variant="primary" loading={busy} disabled={!until} onClick={submit}>Send renewal</Button><Button onClick={onClose}>Cancel</Button></div>}>
      <label className="block"><span className="ui-label">New end date</span>
        <input type="date" className="ui-input" min={isoDay(from + DAY)} value={until} onChange={(ev) => setUntil(ev.target.value)} />
      </label>
    </Drawer>
  );
}

function Documents({ e, onClose }) {
  const running = e.status === 'ACTIVE';
  return (
    <Drawer open onClose={onClose} title={`Documents from ${e.client?.name || 'the client'}`} description={running ? 'What you asked for, and what the client has shared.' : 'The engagement is not running, so its files stay with the client.'}>
      <ul className="ws-list" aria-label="Documents">
        {e.documents.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block">{d.name}</span>
              <span className="ui-caption block">{d.uploaded ? `${d.fileName || 'File'}, shared ${dateOf(d.uploadedAt)}` : 'Not shared yet'}</span>
            </span>
            {d.uploaded && running ? (
              <button type="button" className="eng-link" aria-label={`Download ${d.name}`} onClick={() => downloadFirmDocument(e.id, d.id, d.fileName).catch((err) => notify.error(errorWords(err, 'download it')))}>Download</button>
            ) : null}
          </li>
        ))}
      </ul>
    </Drawer>
  );
}

export default function FirmEngagements() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState('');
  const [drawer, setDrawer] = useState(null);

  const load = useCallback(() => {
    listFirmEngagements()
      .then((r) => {
        setData({ rows: ordered(r.engagements || []), apps: r.apps || Object.keys(APP_LABEL), readAt: Date.now() });
        setFailed('');
      })
      .catch((e) => setFailed(errorWords(e, 'load your client work')));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const done = (msg) => {
    setDrawer(null);
    notify.success(msg);
    load();
  };
  const rows = data?.rows || [];
  const newRequest = () => setDrawer({ kind: 'new' });

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead crumbs={['Users & access', 'Client work']} title="Client work" description="Ask a client company to let your firm in. Its owner approves who, which apps and until when."
          actions={<Button variant="primary" icon={Plus} onClick={newRequest}>New request</Button>} />
        {data ? (
          <CountLine label="Client work figures" items={[
            { key: 'working', label: 'working now', value: rows.filter((r) => r.status === 'ACTIVE').length },
            { key: 'waiting', label: 'waiting for the client', value: rows.filter((r) => r.status === 'REQUESTED').length },
          ]} />
        ) : null}

        {failed ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
            <span>{failed}</span>
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={load}>Try again</button>
          </div>
        ) : !data ? (
          <Loading shape="rows" rows={3} label="Loading your client work…" />
        ) : rows.length ? (
          <div className="ws-table-wrap">
            <table className="ws-table" aria-label="Client work">
              <thead>
                <tr><th scope="col">Client</th><th scope="col">State</th><th scope="col">People</th><th scope="col">Apps</th><th scope="col">Access ends</th><th scope="col">Documents</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const tag = tagFor(e, data.readAt);
                  return (
                    <tr key={e.id}>
                      <td>{e.client?.name || 'Client company'}</td>
                      <td>{tag ? <ExceptionTag label={tag.label === 'Waiting' ? 'Waiting for the client' : tag.label} tone={tag.tone} /> : STATUS_WORD[e.status]}</td>
                      <td>{peopleWords(e.people)}</td>
                      <td>{appsWords(e.apps)}</td>
                      <td>{e.endsAt ? dateOf(e.endsAt) : 'No end date'}</td>
                      <td>{e.documents?.length ? <button type="button" className="ws-row-link" onClick={() => setDrawer({ kind: 'docs', e })}>{`${e.documents.filter((d) => d.uploaded).length} of ${e.documents.length} shared`}</button> : 'None asked'}</td>
                      <td>{canRenew(e, data.readAt) ? <button type="button" className="ws-row-link" onClick={() => setDrawer({ kind: 'renew', e })}>Renew</button> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty compact action={{ label: 'New request', onClick: newRequest }}>No client work yet. Send a request to a client who already uses CLOR.</Empty>
        )}
      </div>
      {drawer?.kind === 'new' ? <NewRequest apps={data?.apps || Object.keys(APP_LABEL)} onClose={() => setDrawer(null)} onDone={done} /> : null}
      {drawer?.kind === 'docs' ? <Documents e={drawer.e} onClose={() => setDrawer(null)} /> : null}
      {drawer?.kind === 'renew' ? <Renew e={drawer.e} onClose={() => setDrawer(null)} onDone={done} /> : null}
    </div>
  );
}
