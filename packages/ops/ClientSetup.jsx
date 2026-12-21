import React, { useEffect, useRef, useState } from 'react';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { appsText, errorWords } from './kit';
import { opsClientSetup } from './api';
import './clientSetup.css';

function instructions(apps, code) {
  const origin = window.location.hostname === 'ops.clor.in' ? 'https://app.clor.in' : window.location.origin;
  return [
    'Company setup for ' + appsText(apps),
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
  const note = selected ? instructions(preview.apps, code) : '';

  async function check(copy) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await opsClientSetup(requestId);
      if (!mounted.current) return;
      if (data.accountId !== account.id || !data.apps?.length || !data.companies?.length) {
        setPreview(null);
        setError(data.accountId !== account.id ? 'The linked account changed. Reload this request before continuing.'
          : 'No setup link is available. Ask the owner to check the company code and subscription, then try again.');
        return;
      }
      const current = data.companies.find(company => company.code === code);
      setPreview(data);
      if (!copy) {
        setCode(data.companies.length === 1 ? data.companies[0].code : '');
      } else if (!current || current.name !== selected.name || data.status !== preview.status || instructions(data.apps, code) !== note) {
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
        <strong>{preview.status === 'trialing' ? 'Current trial' : 'Active subscription'} · {appsText(preview.apps)}</strong>
        {preview.companies.length > 1 || !selected
          ? <label>Company
            <select className="ui-select" value={code} disabled={busy} onChange={e => { setCode(e.target.value); setNotice(''); }}>
              <option value="">Choose a company</option>
              {preview.companies.map(c => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
            </select>
          </label>
          : null}
        {selected && <span>{selected.name} · <span className="ui-mono">{code}</span></span>}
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
