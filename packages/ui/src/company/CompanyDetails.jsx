import React, { useEffect, useState } from 'react';
import { apiFetch } from '@platform/http';
import { me } from '@platform/auth';
import { orgId as platformOrgId } from '@platform/context';
import { PageHeader, SkeletonCard, Button } from '../components/ui/Primitives';
import { can } from '@ui/permissions/can';
import { usePermissions } from '@ui/permissions/usePermissions';
import { notify } from '../components/ui/notify';
import { errorWords } from '@ui/utils/errorWords.js';
import { SettingHelp } from '../picks/round64';
import { FROM_ACCOUNTING, LOGO, SECTIONS, bodyOf, isDirty, logoFromMe, usedOn } from './companyFields';
import './company.css';

/**
 * Settings → Company → Company details: who the employer is, as letters, Form 16 and e-invoices
 * quote it (server: routes/companyProfile.ts, the same record as Workspace → Company profile).
 *
 * Round 64 "companyprofile" A (owner, 19 Nov 2026): one page in four flat sections, Identity,
 * Address, Tax numbers and Logo, each a heading over a 2px rule (no cards), and each field saying
 * where it is used; companyFields.js says where each use was checked. The name, state, GSTIN and
 * logo come from Accounting, so they are shown, not edited.
 */
const url = () => `/orgs/${encodeURIComponent(platformOrgId())}/company-profile`;
const opts = { skipWarehouseHeader: true };

function Field({ k, label, o = {}, form, set, mayEdit }) {
  const note = usedOn(o.used);
  if (o.readOnly) {
    return (
      <div className={`ui-company-field${o.wide ? ' sm:col-span-2' : ''}`}>
        <span className="ui-label">{label}</span>
        <span className={`ui-company-value${o.mono ? ' ui-mono' : ''}`}>{form[k] || o.empty || '—'}</span>
        <span className="ui-caption block">{FROM_ACCOUNTING}</span>
        {note ? <span className="ui-caption block">{note}</span> : null}
      </div>
    );
  }
  return (
    <label className={`ui-company-field${o.wide ? ' sm:col-span-2' : ''}`}>
      <span className="ui-label">{label}{o.required ? <span aria-hidden="true" style={{ color: 'rgb(var(--neg))' }}> *</span> : null}</span>
      <input
        className={`ui-input w-full${o.mono ? ' ui-mono' : ''}`}
        value={form[k] || ''}
        readOnly={!mayEdit}
        onChange={set(k)}
        placeholder={o.placeholder || ''}
        required={Boolean(o.required)}
        spellCheck={o.mono ? false : undefined}
      />
      {note ? <span className="ui-caption mt-1 block">{note}</span> : null}
    </label>
  );
}

function Section({ id, title, help = null, lede, children }) {
  return (
    <section className="ui-company-sec" aria-labelledby={id}>
      <header>
        <h2 id={id} className="ui-t-sec inline-flex items-center gap-1">{title}{help}</h2>
      </header>
      {lede ? <p className="ui-caption">{lede}</p> : null}
      {children}
    </section>
  );
}

export default function CompanyDetails() {
  const mayEdit = can(usePermissions(), 'SETTINGS::Company Profile::EDIT');
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [logo, setLogo] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    apiFetch(url(), opts)
      .then((r) => {
        setForm(r.company);
        setSaved(r.company);
      })
      .catch((e) => setError(errorWords(e, 'load the company details')));
    /* The logo lives in Accounting's company settings; the page works without it. */
    me()
      .then((r) => setLogo(logoFromMe(r, platformOrgId())))
      .catch(() => {});
  }, []);
  const set = (k) => (e) => { if (mayEdit) setForm((f) => ({ ...f, [k]: e.target.value })); };
  const save = async (e) => {
    e.preventDefault();
    if (!mayEdit || saving || !isDirty(form, saved)) return;
    setSaving(true);
    try {
      const r = await apiFetch(url(), { ...opts, method: 'PUT', body: bodyOf(form) });
      setForm(r.company);
      setSaved(r.company);
      notify.success('Company details saved.');
    } catch (err) {
      notify.error(errorWords(err, 'save the company details'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Company details"
        introduction="Who the company is, on its letters, tax forms and invoices."
        actions={form ? <Button variant="primary" loading={saving} disabled={!mayEdit || !isDirty(form, saved)} type="submit" form="company-details">Save changes</Button> : null}
      />
      {error ? <p className="text-sm" role="alert" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
      {!form ? (
        error ? null : <SkeletonCard lines={8} />
      ) : (
        <form id="company-details" onSubmit={save} className="ui-company-page">
          {SECTIONS.map((sec) => (
            <Section
              key={sec.key}
              id={`company-${sec.key}`}
              title={sec.title}
              lede={sec.lede}
              help={sec.key === 'tax' ? <SettingHelp topic="company-branches" label="the tax numbers" /> : null}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                {sec.fields.map(([k, label, o]) => <Field key={k} k={k} label={label} o={o} form={form} set={set} mayEdit={mayEdit} />)}
              </div>
            </Section>
          ))}
          <Section id="company-logo" title={LOGO.title}>
            <div className="ui-company-logo">
              {logo ? (
                <span className="ui-company-logo-box"><img src={logo} alt={`${form.name || 'Company'} logo`} /></span>
              ) : (
                <span className="ui-company-value">No logo yet</span>
              )}
              <span>
                <span className="ui-caption block">{LOGO.where}</span>
                <span className="ui-caption block">{usedOn(LOGO.used)}</span>
              </span>
            </div>
          </Section>
        </form>
      )}
    </div>
  );
}
