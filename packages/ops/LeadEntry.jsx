import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@ui/components/ui/Primitives';
import { notify } from '@ui/components/ui/notify';
import { WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { opsAddLead, opsFindLeads } from './api';
import { Err, countsChanged, errorWords } from './kit';

const companyKey = value => value.trim().replace(/\s+/g, ' ').toLowerCase();

export function LeadEntry({ onClose, openRequest, products, statuses, today }) {
  const [contact, setContact] = useState({ email: '', phone: '' });
  const [result, setResult] = useState(null);
  const [different, setDifferent] = useState(false);
  const [company, setCompany] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const details = useRef(null);
  const firstField = useRef(null);
  const matches = result?.matches || [];
  const adding = result && (!matches.length || different);
  const duplicate = matches.some(row => companyKey(row.company) === companyKey(company));
  const ready = contact.email.trim() || contact.phone.trim();
  const editContact = e => {
    setContact({ ...contact, [e.target.name]: e.target.value });
    setError('');
    setResult(null);
    setDifferent(false);
  };
  useEffect(() => {
    if (different) firstField.current?.focus();
    else if (result) details.current?.focus();
  }, [result, different]);
  const submit = async e => {
    e.preventDefault();
    if (busy || !ready || (result && (!adding || duplicate))) return;
    const fields = new FormData(e.currentTarget);
    const lookup = { email: contact.email.trim() || undefined, phone: contact.phone.trim() || undefined };
    setBusy(true);
    setError('');
    try {
      if (!adding) {
        setResult(await opsFindLeads(lookup));
        return;
      }
      const row = await opsAddLead({
        ...lookup, name: fields.get('name').trim(), company: company.trim(), apps: fields.getAll('apps'),
        users: fields.get('users') || undefined, followUp: fields.get('followUp') || undefined,
        note: fields.get('note').trim() || undefined, reviewed: matches.map(m => m.id),
      });
      countsChanged();
      notify.success('Lead saved in My work. No message was sent.');
      openRequest(row.id);
    } catch (err) {
      if (err.data?.code === 'LEAD_MATCH') {
        setDifferent(false);
        setResult(err.data);
        setError('Another lead matches this contact. Review it before saving.');
      } else setError(errorWords(err, adding ? 'save this lead' : 'check existing leads'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <WsDrawer open title="Find or add a lead" onClose={() => { if (!busy) onClose(); }} dirty={Boolean(ready || company || busy)}
      description={adding
        ? 'Saving assigns this lead to you in My work. It sends no email, creates no account and starts no trial.'
        : 'Enter a work email, an Indian phone number or both. We’ll check all demo requests, including closed ones.'}
      actions={<>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={onClose}>Cancel</button>
        {(!result || adding) && <Button plain className="ws-btn ws-btn--primary" type="submit" form="ops-lead-entry"
          loading={busy} disabled={!ready || duplicate}>{adding ? 'Save lead' : 'Check for matches'}</Button>}
      </>}>
      <form id="ops-lead-entry" className="grid gap-4" onSubmit={submit} autoComplete="off">
        <fieldset className="grid gap-3 min-w-0" disabled={busy}>
          <label className="grid gap-1"><span className="text-sm font-semibold">Work email</span>
            <input className="ui-input" type="email" name="email" maxLength={200} value={contact.email} onChange={editContact} /></label>
          <label className="grid gap-1"><span className="text-sm font-semibold">Phone number</span>
            <input className="ui-input" type="tel" name="phone" maxLength={24} value={contact.phone} onChange={editContact} /></label>
        </fieldset>
        {!adding && <Err>{error}</Err>}
        {result && <div className="grid gap-2 min-w-0">
          <p tabIndex={-1} ref={details} role="status" className="text-sm font-semibold">
            {matches.length ? 'Open an existing lead to continue its history.' : 'No matching leads. Add the client’s details below.'}
          </p>
          {matches.length > 0 && <ul className="ws-list">
            {matches.map(m => <li key={m.id} className="ws-item">
              <div className="ws-item-text" style={{ overflowWrap: 'anywhere' }}>
                <div className="ws-item-title">{m.company} · {m.name}</div>
                <div className="ws-item-sub">{[m.email, m.phone].filter(Boolean).join(' · ')}</div>
                <div className="ws-item-sub">{statuses[m.status]} · {m.assignedToName ? 'Assigned to ' + m.assignedToName : 'Unassigned'}</div>
              </div>
              <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} aria-label={'Open ' + m.company} onClick={() => openRequest(m.id)}>Open</button>
            </li>)}
          </ul>}
          {result.more ? <p className="ws-card-blurb">More than 25 matches. Use a more specific contact before adding a lead.</p>
            : matches.length > 0 && <label className="flex gap-2 items-start text-sm"><input type="checkbox" disabled={busy} checked={different}
              onChange={e => setDifferent(e.target.checked)} /> This contact also represents a different company.</label>}
        </div>}
        <fieldset hidden={!adding} disabled={!adding || busy} className="min-w-0">
          <div className="grid gap-3">
            <label className="grid gap-1"><span className="text-sm font-semibold">Contact name</span>
              <input ref={firstField} name="name" className="ui-input" minLength={2} maxLength={120} required /></label>
            <label className="grid gap-1"><span className="text-sm font-semibold">Company name</span>
              <input name="company" className="ui-input" minLength={2} maxLength={160} required value={company}
                onChange={e => setCompany(e.target.value)} aria-invalid={duplicate} /></label>
            {duplicate && <p role="alert">This company already has a lead for that contact. Open it above.</p>}
            <fieldset>
              <legend className="text-sm font-semibold">Apps of interest (optional)</legend>
              <div className="grid grid-cols-2 gap-2 mt-2">{products.map(([code, label]) =>
                <label key={code} className="flex gap-2 items-center"><input type="checkbox" name="apps" value={code} /> {label}</label>)}</div>
            </fieldset>
            <label className="grid gap-1"><span className="text-sm font-semibold">People who will sign in (optional)</span>
              <input className="ui-input" name="users" type="number" min="1" max="100000" /></label>
            <label className="grid gap-1"><span className="text-sm font-semibold">Follow up on (India, optional)</span>
              <input className="ui-input" name="followUp" type="date" min={today} /></label>
            <label className="grid gap-1"><span className="text-sm font-semibold">Staff note (optional)</span>
              <textarea name="note" rows={2} className="ui-input" maxLength={1000} /></label>
          </div>
        </fieldset>
        {adding && <Err>{error}</Err>}
      </form>
    </WsDrawer>
  );
}
