import { can } from '@ui/permissions/can';
import { usePermissions } from '@ui/permissions/usePermissions';
import React, { useCallback, useEffect, useId, useState } from 'react';
import { ChevronDown, Copy, LockKeyhole, Plus, Trash2 } from '@ui/components/ui/lineIcons';

import { confirmDialog, notify } from '@ui/components/ui/notify';
import { orgId as platformOrgId, requestOpenApp } from '@platform/context';
import { STATUS as CREDENTIAL_STATUS } from './credentialsModel';
import { createProvider, createScimToken, deleteProvider, getProviders, getScim, revokeScimToken, updateProvider, verifyProviderDomains } from '@platform/admin/security';
import { listRoles } from '@platform/admin/admin';

import { LoadError, Loading, PageHead, StatusPill, WsDrawer, askDiscard } from './wsKit';
import { exceptionsFirst } from '@ui/components/ui/ExceptionTag';
import './workspace.css';
import './ws-security.css';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';

/**
 * Workspace → Security → Single sign-on (redesign W-R7; R&D WS-11).
 *
 * An OpenID Connect provider (Google Workspace, Microsoft Entra, Okta,
 * Keycloak…) is configured here; from then on an e-mail at one of the domains
 * named is offered "Continue with <provider>" on the sign-in screen, and the
 * API runs the code flow (server/src/routes/sso.ts). The provider says who
 * somebody is; roles and company access stay here. SAML 2.0 providers go the
 * same way: CLOR is the service provider, with its reply URL and identifier
 * shown on the row for the administrator to enter at the provider. Directory
 * sync (SCIM) tokens are made here and managed with every other credential.
 */
const EMPTY = { kind: 'OIDC', name: '', discoveryUrl: '', issuer: '', clientId: '', clientSecret: '', scopes: 'openid email profile', emailDomains: '', autoProvision: true, defaultRoleId: '', enabled: false };

/* A provider's state in words; "Stored" is configured but never switched on. */
const STATUS = {
  ACTIVE: ['Connected', 'ok'],
  DISABLED: ['Switched off', 'neutral'],
  CONFIGURED_NOT_ACTIVE: ['Not switched on', 'warn'],
};
const CRED_TONE = { 'ui-pill-pos': 'ok', 'ui-pill-neutral': 'neutral', 'ui-pill-warn': 'warn' };
/* Shortcuts for two common providers. */
const SUGGESTED = [
  { match: /google/i, preset: { kind: 'OIDC', name: 'Google Workspace', discoveryUrl: 'https://accounts.google.com/.well-known/openid-configuration' } },
  { match: /microsoft|entra|azure/i, preset: { kind: 'OIDC', name: 'Microsoft Entra ID', discoveryUrl: '' } },
];
const day = (d) => new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium' });
const stamp = (d) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

function Field({ label, hint, wide, children }) {
  return (
    <label className={`grid gap-1 ${wide ? 'md:col-span-2' : ''}`}>
      <span className="text-sm font-semibold">{label}</span>
      {children}
      {hint ? <span className="ui-caption">{hint}</span> : null}
    </label>
  );
}

/** A section on the page under one hairline: a title, then its body. */
function Section({ title, id, action, lede, children }) {
  return (
    <section className="ws-sec-section" aria-labelledby={id}>
      <div className="ws-sec-section-head">
        <h2 id={id} className="ws-h2">{title}</h2>
        {action || null}
      </div>
      {lede ? <p className="ws-sec-lede">{lede}</p> : null}
      <div className="ws-sec-body">{children}</div>
    </section>
  );
}

function Address({ label, value }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      notify.success('Copied.');
    } catch {
      notify.error('Could not copy. Select it and copy by hand.');
    }
  };
  return (
    <div className="grid gap-1">
      <span className="ui-label">{label}</span>
      <div className="ws-sso-copy">
        <code className="ui-mono">{value}</code>
        <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}><Copy size={14} aria-hidden="true" /> Copy</button>
      </div>
    </div>
  );
}

export default function SsoSettings() {
  const mayEdit = can(usePermissions(), 'SETTINGS::Users::EDIT');
  const formId = useId();
  const [data, setData] = useState(null);
  const [roles, setRoles] = useState([]);
  const [form, setFormState] = useState(null);
  /* The form as it was opened: closing it with anything changed asks first. */
  const [formStart, setFormStart] = useState('');
  const setForm = (f) => {
    setFormState(f);
    setFormStart(f ? JSON.stringify(f) : '');
  };
  const [busy, setBusy] = useState(false);
  /* A read that failed says so with a retry, rather than a skeleton that never ends. */
  const [loadError, setLoadError] = useState('');
  /* The card action that is out, as `${id}:switch` or `${id}:verify`; one at a time. */
  const [rowBusy, setRowBusy] = useState('');
  const [tokenBusy, setTokenBusy] = useState(false);
  const [scim, setScim] = useState(null);
  const [scimError, setScimError] = useState(false);
  const [scimRole, setScimRole] = useState('');
  const [newToken, setNewToken] = useState('');

  const load = useCallback(() => getProviders()
    .then((d) => {
      if (!Array.isArray(d?.providers) || !d.local) throw new Error('Sign-in methods are unavailable.');
      setData(d);
      setLoadError('');
    })
    .catch((e) => setLoadError(errorWords(e, 'load the sign-in methods'))), []);
  const loadScim = useCallback(() => {
    setScimError(false);
    return getScim()
      .then((d) => {
        if (!Array.isArray(d?.tokens)) throw new Error('Directory sync is unavailable.');
        setScim(d);
      })
      .catch(() => setScimError(true));
  }, []);
  useEffect(() => {
    load();
    loadScim();
    listRoles(platformOrgId()).then((r) => setRoles(r?.roles || r || [])).catch(() => {});
  }, [load, loadScim]);

  const makeToken = async () => {
    if (!mayEdit || tokenBusy) return;
    setTokenBusy(true);
    try {
      const r = await createScimToken(scimRole || null);
      setNewToken(r.token);
      loadScim();
    } catch (err) {
      notify.error(errorWords(err, 'make the token'));
    } finally {
      setTokenBusy(false);
    }
  };
  const revoke = async (t) => {
    if (!(await confirmDialog({ title: 'Revoke this directory sync token?', message: 'Directory sync stops at once. People already added stay, and you can make a new token later.', confirmLabel: 'Revoke token', tone: 'danger' }))) return;
    await revokeScimToken(t.id).catch((err) => notify.error(errorWords(err, 'revoke the token')));
    loadScim();
  };
  const copyToken = async () => {
    try {
      await navigator.clipboard.writeText(newToken);
      notify.success('Copied.');
    } catch {
      notify.error('Could not copy. Select it and copy by hand.');
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { ...form, defaultRoleId: form.defaultRoleId || null, clientSecret: form.clientSecret === '' && form.id ? undefined : form.clientSecret };
      if (form.id) await updateProvider(form.id, body);
      else await createProvider(body);
      notify.success(form.id ? 'Saved.' : 'Added. Verify its domains, then switch it on.');
      setForm(null);
      load();
    } catch (err) {
      notify.error(errorWords(err, 'save the provider'));
    } finally {
      setBusy(false);
    }
  };
  const toggle = async (p) => {
    if (rowBusy) return;
    if (p.enabled && !(await confirmDialog({
      title: `Switch off ${p.name} single sign-on?`,
      message: `People at ${p.emailDomains || 'its domains'} are no longer offered “Continue with ${p.name}”. They sign in with their CLOR password until it is switched on again.`,
      confirmLabel: 'Switch off',
      tone: 'danger',
    }))) return;
    setRowBusy(`${p.id}:switch`);
    try {
      await updateProvider(p.id, { kind: p.kind, name: p.name, discoveryUrl: p.discoveryUrl, issuer: p.issuer, clientId: p.clientId, scopes: p.scopes, emailDomains: p.emailDomains, autoProvision: p.autoProvision, defaultRoleId: p.defaultRoleId, entryPoint: p.entryPoint, entityId: p.entityId, enabled: !p.enabled });
      load();
    } catch (err) {
      notify.error(errorWords(err, 'switch it'));
    } finally {
      setRowBusy('');
    }
  };
  const verify = async (p) => {
    if (rowBusy) return;
    setRowBusy(`${p.id}:verify`);
    try {
      const r = await verifyProviderDomains(p.id);
      const missing = (r.results || []).filter((x) => !x.verified);
      if (missing.length) notify.error(`Not verified yet: ${missing.map((x) => `${x.domain} (${x.reason})`).join(', ')}. DNS changes can take a while to appear.`);
      else notify.success('All domains verified. You can switch it on.');
      load();
    } catch (err) {
      notify.error(errorWords(err, 'check the domains'));
    } finally {
      setRowBusy('');
    }
  };
  const remove = async (p) => {
    if (!(await confirmDialog({ title: `Remove ${p.name} single sign-on?`, message: 'People who signed in with it go back to signing in with their CLOR password.', confirmLabel: 'Remove provider', tone: 'danger' }))) return;
    await deleteProvider(p.id).catch((err) => notify.error(errorWords(err, 'remove the provider')));
    load();
  };
  const edit = (p) => setForm({ ...EMPTY, ...p, clientSecret: '', defaultRoleId: p.defaultRoleId || '', emailDomains: p.emailDomains || '', discoveryUrl: p.discoveryUrl || '', issuer: p.issuer || '', scopes: p.scopes || EMPTY.scopes });
  const set = (k) => (e) => setFormState({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const formDirty = Boolean(form) && !busy && JSON.stringify(form) !== formStart;

  const suggested = data ? SUGGESTED.filter((x) => !data.providers.some((p) => x.match.test(`${p.name} ${p.discoveryUrl || ''} ${p.issuer || ''} ${p.entryPoint || ''}`))) : [];

  return (
    <div className="ws ws-sso-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Security', 'Single sign-on']}
          title="Single sign-on"
          description="One sign-in for every CLOR app. People at your email domains are offered “Continue with” their provider; roles and company access stay here."
          actions={
            data ? (
              <button type="button" className="ws-btn ws-btn--primary" disabled={!mayEdit} onClick={() => setForm({ ...EMPTY })}>
                <Plus size={16} aria-hidden="true" /> Add a provider
              </button>
            ) : null
          }
        />

        {!data && loadError ? (
          <LoadError onRetry={() => { setLoadError(''); load(); }}>{loadError}</LoadError>
        ) : !data ? (
          <Loading shape="rows" rows={3} label="Loading sign-in methods…" />
        ) : (
          <>
            <Section title="Sign-in methods" id="ws-sso-methods">
              <ul className="ws-sso-list" aria-label="Sign-in methods">
                {exceptionsFirst(data.providers, (p) => p.status !== 'ACTIVE').map((p) => {
                  const [label, tone] = STATUS[p.status] || [p.status, 'neutral'];
                  const domains = p.domainVerification?.domains || [];
                  const unverified = domains.some((domain) => !domain.verified);
                  return (
                    <li key={p.id} className="ws-sso-method">
                      <div className="ws-sso-method-head">
                        <h3>{p.name}</h3>
                        {p.status === 'ACTIVE' ? <span className="sr-only">{label}</span> : <StatusPill tone={tone}>{label}</StatusPill>}
                        <span className="ws-sso-note">{p.kind === 'SAML' ? 'SAML 2.0' : 'OpenID Connect'}</span>
                      </div>
                      <div className="ws-sso-method-body">
                        {domains.length ? (
                          <ul className="ws-sso-domains" aria-label={`Email domains for ${p.name}`}>
                            {domains.map((d) => <li key={d.domain}>{`${d.domain} — ${d.verified ? 'verified' : 'not verified'}`}</li>)}
                          </ul>
                        ) : (
                          <p className="ws-sso-note">{p.emailDomains || 'No email domains configured.'}</p>
                        )}
                        {p.autoProvision || p.lastUsedAt ? (
                          <p className="ws-sso-note">
                            {[p.autoProvision ? 'Adds new people on first sign-in' : null, p.lastUsedAt ? `Last used ${stamp(p.lastUsedAt)}` : null].filter(Boolean).join(' · ')}
                          </p>
                        ) : null}
                        {p.lastError ? <p className="ws-sso-problem">Last problem · {p.lastError}</p> : null}
                        {unverified ? (
                          <>
                            <p className="ws-sso-note">{p.domainVerification.record ? 'Add this TXT record to each domain, then select Verify domains.' : 'Verify every email domain before switching on.'}</p>
                            {p.domainVerification.record ? <Address label="DNS TXT record value" value={p.domainVerification.record} /> : null}
                          </>
                        ) : null}
                        {p.saml ? (
                          <details className="ws-sso-details">
                            <summary><ChevronDown size={16} aria-hidden="true" /> SAML setup details</summary>
                            <div className="ws-sso-setup">
                              <Address label="Reply URL (ACS)" value={p.saml.acsUrl} />
                              <Address label="Identifier (Audience)" value={p.saml.spEntityId} />
                              <p className="ws-sso-note">The identifier also provides metadata. Set NameID to the email address.</p>
                            </div>
                          </details>
                        ) : null}
                      </div>
                      <div className="ws-sso-actions">
                        {unverified ? (
                          <Button plain className="ws-btn ws-btn--quiet" loading={rowBusy === `${p.id}:verify`} disabled={!mayEdit || Boolean(rowBusy)} onClick={() => verify(p)}>
                            Verify domains
                          </Button>
                        ) : null}
                        <button type="button" className="ws-btn ws-btn--quiet" disabled={!mayEdit || Boolean(rowBusy) || (!p.enabled && unverified)} aria-busy={rowBusy === `${p.id}:switch` || undefined} onClick={() => toggle(p)}>
                          {rowBusy === `${p.id}:switch` ? (p.enabled ? 'Switching off…' : 'Switching on…') : p.enabled ? 'Switch off' : 'Switch on'}
                        </button>
                        <button type="button" className="ws-btn ws-btn--quiet" disabled={!mayEdit || Boolean(rowBusy)} onClick={() => edit(p)}>Edit</button>
                        <button type="button" className="ws-btn ws-btn--danger-quiet" disabled={!mayEdit || Boolean(rowBusy)} aria-label={`Remove ${p.name}`} onClick={() => remove(p)}><Trash2 size={16} aria-hidden="true" /> Remove</button>
                      </div>
                    </li>
                  );
                })}
                <li className="ws-sso-method">
                  <div className="ws-sso-method-head">
                    <LockKeyhole size={16} aria-hidden="true" />
                    <h3>{data.local.name}</h3>
                    <span className="ws-sso-note">Always on</span>
                  </div>
                  <p className="ws-sso-note">Fallback for people outside the configured email domains.</p>
                </li>
              </ul>
              {suggested.length ? (
                <div className="ws-sso-actions">
                  {suggested.map(({ preset }) => (
                    <button key={preset.name} type="button" className="ws-btn ws-btn--quiet" disabled={!mayEdit} onClick={() => setForm({ ...EMPTY, ...preset })}>Set up {preset.name}</button>
                  ))}
                </div>
              ) : null}
            </Section>
            <Section title="Set-up steps" id="ws-sso-checklist">
              <ol className="ws-provider-steps">
                {[
                  ['Add a provider', data.providers.length > 0],
                  ['Verify a sign-in domain', data.providers.some(p => p.domainVerification?.domains?.some(d => d.verified))],
                  ['Enable single sign-on', data.providers.some(p => p.status === 'ACTIVE')],
                ].map(([step, done]) => <li key={step}><span>{step}</span><span className="ws-state" data-tone={done ? 'ok' : 'off'}>{done ? 'Done' : 'Pending'}</span></li>)}
              </ol>
            </Section>


            <Section
              title="Directory sync (SCIM 2.0)"
              id="ws-sso-scim"
              action={<a className="ws-link" href="/docs/scim.html" target="_blank" rel="noreferrer">Guide</a>}
              lede="Sync people from your identity provider automatically. Manage roles in CLOR."
            >
              {scimError ? <LoadError onRetry={loadScim}>Directory sync could not be loaded.</LoadError> : null}
              {!scim && !scimError ? <Loading shape="rows" rows={1} label="Loading directory sync…" /> : null}
              {scim?.baseUrl ? <Address label="Tenant URL to give the provider" value={scim.baseUrl} /> : null}
              {newToken ? (
                <div className="ws-sso-secret" role="status">
                  <span className="ui-label">Secret token shown once</span>
                  <div className="ws-sso-copy">
                    <code className="ui-mono">{newToken}</code>
                    <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={copyToken} aria-label="Copy directory sync token"><Copy size={14} aria-hidden="true" /> Copy</button>
                  </div>
                  <span className="ui-caption">Paste it into your provider with the tenant URL.</span>
                </div>
              ) : null}
              {scim?.tokens.length ? (
                <ul className="ws-list ws-sso-tokens">
                  {exceptionsFirst(scim.tokens, (t) => t.status !== 'ACTIVE').map((t) => {
                    const [word, tone, why] = CREDENTIAL_STATUS[t.status] || CREDENTIAL_STATUS.OWNER_OFF;
                    return (
                      <li key={t.id}>
                        <div className="ws-item ws-item--wrap">
                          <span className="ws-item-text">
                            <span className="ws-item-title"><code className="ui-mono">{t.tokenPrefix}…</code>{t.agent ? ` · for connector ${t.agent.name}` : ''}</span>
                            <span className="ws-item-sub">
                              Made {day(t.createdAt)}{t.lastUsedAt ? ` · last used ${stamp(t.lastUsedAt)}` : ' · not used yet'} · {t.expiresAt ? `expires ${day(t.expiresAt)}` : 'does not expire'}{t.defaultRoleId ? ` · role: ${roles.find((r) => r.id === t.defaultRoleId)?.name || 'set'}` : ''}
                              {why ? ` · ${why}` : ''}
                            </span>
                          </span>
                          {t.status === 'ACTIVE' ? <span className="sr-only">{word}</span> : <StatusPill tone={CRED_TONE[tone] || 'neutral'}>{word}</StatusPill>}
                          <button type="button" className="ws-btn ws-btn--danger-quiet ws-btn--small" disabled={!mayEdit} onClick={() => revoke(t)}>Revoke</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : scim && !scimError ? <p className="ws-sso-note">No directory sync tokens yet.</p> : null}
              {scim ? (
                <div className="ws-sso-actions ws-sso-token-tools">
                  <Field label="Role for new people">
                    <select className="ui-select w-full" value={scimRole} disabled={!mayEdit} onChange={(e) => setScimRole(e.target.value)}>
                      <option value="">No role until assigned</option>
                      {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  </Field>
                  <Button plain className="ws-btn ws-btn--quiet" loading={tokenBusy} disabled={!mayEdit || scimError} onClick={makeToken}>Make a token</Button>
                  {scim.tokens.length ? <button type="button" className="ws-link" onClick={() => requestOpenApp('admin', 'credentials')}>Manage in Keys &amp; tokens</button> : null}
                </div>
              ) : null}
            </Section>

            <Section
              title="OpenID Connect setup"
              id="ws-sso-provider"
              action={<a className="ws-link" href="/docs/sso.html" target="_blank" rel="noreferrer">Set-up guide</a>}
              lede="Register the redirect address with your provider and include the openid, email and profile scopes."
            >
              <Address label="Redirect address to register" value={data.redirectUri} />
            </Section>
          </>
        )}
        {data && loadError ? <LoadError onRetry={load}>{loadError}</LoadError> : null}
      </div>

      <WsDrawer
        open={Boolean(form)}
        onClose={() => setForm(null)}
        dirty={formDirty}
        widthClass="w-[min(36rem,100vw)]"
        title={form?.id ? `Edit ${form.name || 'provider'}` : 'Add a provider'}
        actions={mayEdit && form ? (
          <>
            <button type="button" className="ws-btn ws-btn--quiet" onClick={async () => { if (await askDiscard(formDirty)) setForm(null); }}>Cancel</button>
            <Button plain className="ws-btn ws-btn--primary" loading={busy} type="submit" form={formId}>{form.id ? 'Save' : 'Add provider'}</Button>
          </>
        ) : null}
      >
        {mayEdit && form ? (
          <form id={formId} onSubmit={save} className="ws-sso-form grid gap-4" aria-label={form.id ? 'Edit provider' : 'New provider'}>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Kind" wide>
                <select className="ui-select w-full" value={form.kind} onChange={set('kind')} disabled={Boolean(form.id)}>
                  <option value="OIDC">OpenID Connect (Google, Microsoft, Okta, Keycloak)</option>
                  <option value="SAML">SAML 2.0 (Entra enterprise app, Okta, ADFS, Google)</option>
                </select>
              </Field>
              <Field label="Name shown on the sign-in button" wide>
                <input className="ui-input w-full" required maxLength={60} value={form.name} onChange={set('name')} placeholder="e.g. Google Workspace" />
              </Field>
              {form.kind === 'OIDC' ? (
                <>
                  <Field label="Discovery URL (or issuer)" wide hint="Google: accounts.google.com · Microsoft: login.microsoftonline.com/<tenant>/v2.0 · Okta: your-org.okta.com">
                    <input className="ui-input w-full" value={form.discoveryUrl} onChange={set('discoveryUrl')} placeholder="https://accounts.google.com/.well-known/openid-configuration" />
                  </Field>
                  <Field label="Client ID">
                    <input className="ui-input w-full" required value={form.clientId} onChange={set('clientId')} />
                  </Field>
                  <Field label="Client secret">
                    <input type="password" className="ui-input w-full" value={form.clientSecret} onChange={set('clientSecret')} placeholder={form.id ? 'Leave blank to keep the stored one' : ''} autoComplete="new-password" />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="IdP sign-in URL (entry point)" wide hint="The provider’s sign-on URL.">
                    <input className="ui-input w-full" value={form.entryPoint || ''} onChange={set('entryPoint')} placeholder="https://login.microsoftonline.com/<tenant>/saml2" />
                  </Field>
                  <Field label="Entity ID" wide>
                    <input className="ui-input w-full" value={form.entityId || ''} onChange={set('entityId')} />
                  </Field>
                  <Field label="IdP certificate (PEM)" wide>
                    <textarea className="ui-input w-full" rows={3} value={form.certificate || ''} onChange={set('certificate')} />
                  </Field>
                </>
              )}
              <Field label="Email domains this provider owns" wide>
                <input className="ui-input w-full" required value={form.emailDomains} onChange={set('emailDomains')} placeholder="yourcompany.com, yourcompany.in" />
              </Field>
              <Field label="Role for people added automatically" wide>
                <select className="ui-select w-full" value={form.defaultRoleId} onChange={set('defaultRoleId')}>
                  <option value="">No role (view nothing until assigned)</option>
                  {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </Field>
            </div>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="ui-checkbox mt-0.5" checked={form.autoProvision} onChange={set('autoProvision')} /> Add new people automatically on first sign-in</label>
            {form.id ? (
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="ui-checkbox mt-0.5" checked={form.enabled} onChange={set('enabled')} /> Switched on (needs every domain verified)</label>
            ) : (
              <p className="ui-caption">Added switched off until its domains are verified.</p>
            )}
          </form>
        ) : null}
      </WsDrawer>
    </div>
  );
}
