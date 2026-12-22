import React, { useEffect, useRef, useState } from 'react';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { APP_NAMES, SELLABLE, errorWords } from './kit';
import { opsClientSetup } from './api';
import './clientSetup.css';

// A company may have People switched on without Attendance, even on a bundled plan.
const names = apps => apps.map(app => APP_NAMES[app]).join(', ');
const validApps = apps => Array.isArray(apps) && apps.every(app => SELLABLE.includes(app));

function instructions(apps, code) {
  const origin = window.location.hostname === 'ops.clor.in' ? 'https://app.clor.in' : window.location.origin;
  return [
    apps.length ? 'Company setup for ' + names(apps) : 'Company setup · Ask your account administrator to check which apps are enabled.',
    'Sign in to CLOR as the account owner or an account administrator. Check that the company code is ' + code + ', then follow the setup checklist. For help, open Support in Admin Centre.',
    origin + '/o/' + code + '/?app=admin&open=home&s.setup=' + code,
  ].join('\n');
}

export default function ClientSetup({ requestId, account }) {
  const [preview, setPreview] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const selected = preview?.companies.find(company => company.code === code);
  const note = selected ? instructions(selected.apps, code) : '';
  const unavailable = selected ? preview.apps.filter(app => !selected.apps.includes(app)) : [];

  async function check(copy) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await opsClientSetup(requestId);
      if (!mounted.current) return;
      if (data.accountId !== account.id || !['trialing', 'active'].includes(data.status) ||
          !validApps(data.apps) || !data.apps.length || !Array.isArray(data.companies) || !data.companies.length ||
          data.companies.some(c => !/^\d{10}$/.test(c.code) || !validApps(c.apps) || c.apps.some(app => !data.apps.includes(app)))) {
        setPreview(null);
        setError(data.accountId !== account.id ? 'The linked account changed. Reload this request before continuing.'
          : 'No setup link is available. Ask the owner to check the company code and subscription, then try again.');
        return;
      }
      const current = data.companies.find(company => company.code === code);
      setPreview(data);
      if (!copy) {
        setCode(data.companies.length === 1 ? data.companies[0].code : '');
      } else if (!current || current.name !== selected.name || data.status !== preview.status || names(data.apps) !== names(preview.apps) || instructions(current.apps, code) !== note) {
        setCode('');
        setNotice('Setup details changed. Nothing was copied. Choose the company again and review the new instructions.');
      } else {
        try {
          await navigator.clipboard.writeText(note);
          setNotice('Instructions copied. Check the recipient before sharing.');
        } catch {
          setNotice('Your browser blocked copying. Select the instructions above and copy them manually.');
        }
      }
    } catch (err) {
      setPreview(null);
      setError(errorWords(err, 'check company setup'));
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Client setup">
    <div className="ops-client-setup">
      <p>Confirm the company code with the account owner. The link opens a checklist after sign-in. It grants no access and sends nothing.</p>
      {preview && <>
        <strong>{preview.status === 'trialing' ? 'Current trial' : 'Active subscription'} · {names(preview.apps)}</strong>
        {preview.companies.length > 1 || !selected
          ? <label>Company
            <select className="ui-select" value={code} disabled={busy} onChange={e => { setCode(e.target.value); setNotice(''); }}>
              <option value="">Choose a company</option>
              {preview.companies.map(c => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
            </select>
          </label>
          : null}
        {selected && <span>{selected.name} · <span className="ui-mono">{code}</span></span>}
        {unavailable.length > 0 && <p role="status">
          On the plan but off for this company · <strong>{names(unavailable)}</strong>. Ask the account administrator to check Apps in Admin Centre. The link leaves those settings unchanged.
        </p>}
        {note && <p className="ops-client-note">{note}</p>}
      </>}
      {error && <p role="alert">{error}</p>}
      {(!preview || note) && <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => check(Boolean(note))}>
        {busy ? 'Checking access…' : note ? 'Copy setup instructions' : 'Prepare setup instructions'}
      </button>}
      <div role="status">{busy ? 'Checking the company and subscription…' : notice}</div>
    </div>
  </Panel>;
}
