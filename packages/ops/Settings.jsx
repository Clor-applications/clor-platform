import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { taxChangeWords } from './taxSettingsText';
import React, { useEffect, useState } from 'react';

import { PageFeedback, ErrorSummary, errorWords } from './kit';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { GST_STATE_BY_CODE } from '@ui/utils/gst';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { opsSaveTax, opsTax } from './api';
import { Button } from '@ui/components/ui/Primitives';
import { SelectField } from '@ui/components/ui/SelectField';

/**
 * Settings, Tax (server: routes/pricing.ts, PUT /ops/settings/tax): CLOR's
 * own GST registration as a seller. Off, no quote or invoice carries a tax
 * line. On, it needs the GSTIN, the legal name and the SAC code first; the
 * state comes from the GSTIN. A change asks for an authenticator code and
 * goes in the Staff audit log.
 */
const STATES = Object.entries(GST_STATE_BY_CODE)
  .filter(([, n]) => !/\(Old\)/.test(n))
  .sort((a, b) => a[1].localeCompare(b[1]));
const may = (role, ...roles) => role === 'SUPER_ADMIN' || roles.includes(role);

const formValues = tax => ({
  registered: tax.registered, gstin: tax.gstin || '', legalName: tax.legalName || '',
  state: tax.stateCode || '', sac: tax.sac || '', ratePercent: tax.ratePercent,
});

export function Settings({ role }) {
  const [tax, setTax] = useState(null);
  const [rates, setRates] = useState([0, 5, 12, 18, 28]);
  const [f, setF] = useState(null);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const load = () =>
    opsTax()
      .then((r) => {
        setTax(r.tax);
        setRates(r.rates || rates);
        setF(formValues(r.tax));
      })
      .catch((e) => setError(errorWords(e, 'load the tax settings')));
  const saved = tax && formValues(tax);
  const change = saved && f && taxChangeWords(saved, f);
  useUnsavedChanges(Boolean(change));
  useEffect(() => {
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!f) return <PageFeedback title="Tax" error={error ? `${error} If it keeps failing, tell engineering.` : ''} onRetry={() => { setError(''); load(); }} />;
  const mayChange = may(role, 'BILLING');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  /* The state follows the GSTIN's first two digits as it is typed. */
  const onGstin = (e) => {
    const v = e.target.value.toUpperCase();
    setF((x) => ({ ...x, gstin: v, state: /^\d{2}/.test(v) && GST_STATE_BY_CODE[v.slice(0, 2)] ? v.slice(0, 2) : x.state }));
  };
  const save = async (e) => {
    e.preventDefault();
    if (busy || !mayChange) return;
    if (!change) {
      notify.info('Nothing changed.');
      return;
    }
    const ok = await confirmDialog({
      title: 'Change CLOR’s GST settings?',
      message: change.message,
      confirmLabel: 'Save tax settings',
      tone: 'primary',
    });
    if (!ok) return;
    setBusy(true);
    setProblems([]);
    try {
      const result = await opsSaveTax({ registered: f.registered, gstin: f.gstin || null, legalName: f.legalName || null, state: f.state || null, sac: f.sac || null, ratePercent: Number(f.ratePercent) });
      notify.success(f.registered ? `Saved. Quotes now add GST at ${f.ratePercent}%.` : 'Saved. No GST is charged.');
      setTax(result.tax);
      setF(formValues(result.tax));
    } catch (err) {
      setProblems(err?.data?.problems || [errorWords(err, 'save the tax settings')]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead
        crumbs={['Billing and setup']}
        title="Tax"
        counts={tax.registered ? `GST registered · ${tax.gstin}` : 'Not GST registered'}
        actions={
          mayChange ? (
            <Button plain className="ws-btn ws-btn--primary" loading={busy} disabled={!change} type="submit" form="ops-tax">
              Save tax settings
            </Button>
          ) : null
        }
      />
      <Panel title="GST registration">
        <p className="ws-card-blurb">{tax.note}</p>
        <form id="ops-tax" className="grid gap-5" onSubmit={save} style={{ maxWidth: 560 }}>
          {change && <div className="ops-change-preview">
            <strong>Unsaved changes</strong>
            <ul>{change.changes.map(line => <li key={line}>{line}</li>)}</ul>
            <button type="button" className="ws-name-link" disabled={busy} onClick={() => { setF(saved); setProblems([]); }}>Discard changes</button>
          </div>}
          <label className="flex gap-2 items-start">
            <input type="checkbox" checked={f.registered} disabled={!mayChange || busy} onChange={set('registered')} />
            <span>
              <span className="font-semibold">CLOR is GST registered</span>
              <span className="ws-card-blurb" style={{ display: 'block' }}>
                Off: prices are what customers pay, with no tax line. On: GST is added to every quote, CGST and SGST in CLOR’s state and IGST elsewhere.
              </span>
            </span>
          </label>
          <div className="grid gap-1">
            <label htmlFor="ops-tax-gstin" className="text-sm font-semibold">
              GSTIN
            </label>
            <input id="ops-tax-gstin" className="ui-input ui-mono" maxLength={15} value={f.gstin} disabled={!mayChange || busy} onChange={onGstin} placeholder="29AAAAA0000A1Z5" />
            <span className="ws-card-blurb">The 15 characters on CLOR’s GST registration certificate (form GST REG-06).</span>
          </div>
          <div className="grid gap-1">
            <label htmlFor="ops-tax-name" className="text-sm font-semibold">
              Legal name
            </label>
            <input id="ops-tax-name" className="ui-input" maxLength={160} value={f.legalName} disabled={!mayChange || busy} onChange={set('legalName')} placeholder="CLOR Applications Private Limited" />
            <span className="ws-card-blurb">Exactly as it is on the registration certificate. It is printed on CLOR’s invoices.</span>
          </div>
          <div className="grid gap-1">
            <label htmlFor="ops-tax-state" className="text-sm font-semibold">
              State
            </label>
            <SelectField id="ops-tax-state" className="ui-select" value={f.state} disabled={!mayChange || busy} onChange={set('state')}>
              <option value="">Choose</option>
              {STATES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </SelectField>
            <span className="ws-card-blurb">Filled in from the GSTIN’s first two digits. It decides CGST and SGST or IGST.</span>
          </div>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <div className="grid gap-1">
              <label htmlFor="ops-tax-sac" className="text-sm font-semibold">
                SAC code
              </label>
              <input id="ops-tax-sac" className="ui-input tabular-nums" maxLength={8} inputMode="numeric" value={f.sac} disabled={!mayChange || busy} onChange={set('sac')} placeholder="998314" />
              <span className="ws-card-blurb">The service code your accountant chose for CLOR’s subscriptions.</span>
            </div>
            <div className="grid gap-1">
              <label htmlFor="ops-tax-rate" className="text-sm font-semibold">
                Rate
              </label>
              <select id="ops-tax-rate" className="ui-select" value={f.ratePercent} disabled={!mayChange || busy} onChange={set('ratePercent')}>
                {rates.map((r) => (
                  <option key={r} value={r}>
                    {r}%
                  </option>
                ))}
              </select>

            </div>
          </div>
          <ErrorSummary errors={Object.fromEntries(problems.map((p, i) => [`p${i}`, p]))} />
          {!mayChange ? <p className="ws-card-blurb">Only Finance can change this.</p> : <p className="ws-card-blurb">Saving asks for a code from your authenticator app.</p>}
        </form>
      </Panel>
    </>
  );
}
