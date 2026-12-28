import React, { useEffect, useMemo, useState } from 'react';

import { ChevronDown } from '@ui/components/ui/lineIcons';
import { emoji } from '@ui/components/ui/emoji';
import { getAccountMe, memberDirectory, renameAccount } from '@platform/admin/account';
import { formatMoney } from '@ui/utils/money';
import { formatDateIn, localDateIso } from '@ui/utils/dates';
import NotConnected from '@ui/components/ui/NotConnected';
import { getAccountOverview } from '@platform/admin/admin';
import { requestOpenScreen } from '@platform/context';
import { Avatar, Empty, ICON, LoadError, Loading, PageHead, Panel, Stat, appName } from './wsKit';
import { inr } from './InvoiceDocument';
import './workspace.css';
import './ws-plan.css';
import { planWord } from './planWords';
import { accountPlanStatus, trialEndLabel } from './adminHomeData';
import { errorWords } from '@ui/utils/errorWords';
import { Button, FieldError } from '@ui/components/ui/Primitives';

/* The colour icons the empty lists show. */
const SYNC_ICON = emoji('link');
const COMPANY_ICON = emoji('classical-building');
const PEOPLE_ICON = emoji('busts-in-silhouette');

/**
 * How much of a limit is used, as words and a bar. The words carry the
 * warning ("nearly full", "at the limit") so running out of seats is visible
 * before somebody is refused.
 */
const LimitMeter = ({ label, used, limit }) => {
  if (limit === null || limit === undefined) {
    return (
      <div className="ws-meter">
        <div className="ws-meter-row">
          <span>{label}</span>
          <strong>{used} · no limit on this plan</strong>
        </div>
      </div>
    );
  }
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const words = `${used} of ${limit}${pct >= 100 ? ', at the limit' : pct >= 80 ? ', nearly full' : ''}`;
  return (
    <div className="ws-meter">
      <div className="ws-meter-row">
        <span>{label}</span>
        <strong>{words}</strong>
      </div>
      <div className="ws-meter-bar" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} aria-label={label}>
        <span
          style={{ width: `${pct}%`, ...(pct >= 100 ? { background: 'rgb(var(--ws-danger))' } : null) }}
          data-tight={pct >= 80 ? '' : undefined}
        />
      </div>
    </div>
  );
};

function AccountName({ name, canRename, onRenamed }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const nextName = value.trim();

  async function save(event) {
    event.preventDefault();
    if (!canRename || nextName === name || saving) return;
    if (nextName.length < 2 || nextName.length > 120) {
      setInvalid(true);
      setError(nextName.length < 2
        ? 'Enter at least 2 characters for the account name.'
        : 'Use 120 characters or fewer for the account name.');
      event.currentTarget.elements.namedItem('accountName').focus();
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await renameAccount(nextName);
      const confirmed = result?.account?.name || nextName;
      setValue(confirmed);
      onRenamed(confirmed);
      setSaved(true);
    } catch (err) {
      setError(errorWords(err, 'rename the account'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form id="ws-settings-form" className="ws-account-name-form" onSubmit={save} noValidate>
      <div className="ws-field">
        <label htmlFor="ws-account-name">Account name</label>
        <input
          id="ws-account-name"
          name="accountName"
          className="ui-input"
          value={value}
          readOnly={!canRename || saving}
          onChange={(event) => {
            setValue(event.target.value);
            setError('');
            setInvalid(false);
            setSaved(false);
          }}
          maxLength={120}
          required
          aria-invalid={invalid || undefined}
          aria-describedby={error ? 'ws-name-help ws-account-name-error' : 'ws-name-help'}
        />
        <p id="ws-name-help" className="ws-field-help">
          {canRename
            ? 'The account’s name on invoices, invitations and the company switcher.'
            : 'Only the account owner and administrators can edit the name.'}
        </p>
        <div role="alert"><FieldError id="ws-account-name-error" error={error} /></div>
      </div>
      {canRename ? (
        <div className="ws-account-name-actions">
          <Button plain className="ws-btn ws-btn--primary" loading={saving} disabled={nextName === name} type="submit">
            Save changes
          </Button>
          <p role="status" className="ws-field-help">{saved ? 'Account name updated.' : ''}</p>
        </div>
      ) : null}
    </form>
  );
}

function AccountOwners({ owners }) {
  return (
    <div className="ws-account-owners" role="group" aria-labelledby="ws-account-owner-label">
      <span id="ws-account-owner-label" className="ws-account-owner-label">{owners?.length > 1 ? 'Account owners' : 'Account owner'}</span>
      {owners == null ? (
        <p className="ws-field-help" role="status">Loading account owners…</p>
      ) : owners === false ? (
        <p className="ws-field-help">Could not load account owners.</p>
      ) : owners.length ? (
        <ul className="ws-account-owner-list">
          {owners.map(({ id, name }) => (
            <li key={id} className="ws-who-cell"><Avatar name={name} /><span>{name}</span></li>
          ))}
        </ul>
      ) : <p className="ws-field-help">No owner on record.</p>}
      {owners != null ? (
        <p className="ws-field-help">
          Manage account ownership in{' '}
          <button type="button" className="ws-link" onClick={() => requestOpenScreen('members')}>Members</button>.
        </p>
      ) : null}
    </div>
  );
}

/**
 * What the account pays a month. Never a figure that looks like an answer when
 * it is not one: if any line has no price, this says so and names the app.
 */
function RunRate({ rate, trial }) {
  if (trial && !rate?.monthly) return <p className="ws-card-blurb">Ask Billing for the price after the trial.</p>;
  if (!rate) return null;
  if (rate.monthly == null) {
    const apps = (rate.unpriced || []).map((a) => appName(a)).join(', ');
    return (
      <p className="ws-card-blurb">
        Cost each month: not priced yet{apps ? ` (${apps})` : ''}.
      </p>
    );
  }
  const label = trial ? 'Monthly estimate after trial'
    : rate.interval === 'year' ? 'Monthly equivalent before GST'
    : rate.periodAmount != null ? 'Per month before GST' : 'Cost each month';
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="ws-stat-note">{label}</span>
      <span className="ws-stat-value num">{inr(rate.monthly)}</span>
    </div>
  );
}

/**
 * Whether what feeds the suite from outside is flowing. The reader-check job
 * has already judged each alert, so this repeats its answer rather than
 * forming a second opinion. An account with no such source is told plainly
 * that there is nothing to sync, not shown a reassuring tick. Company then
 * Integrations has the detail; this is the one line that says whether to go.
 */
function DataHealth({ health }) {
  if (!health) return null;
  if (health.status === 'none') {
    return (
      <Panel title="Data health">
        <Empty icon={SYNC_ICON} compact>Nothing to sync: no readers, connectors or mail on this account yet.</Empty>
      </Panel>
    );
  }
  return (
    <Panel title="Data health">
      <div className="flex items-center justify-between gap-2">
        <span className="ws-stat-note">{health.issues ? 'Needs a look' : 'Flowing'}</span>
        <span className={`ws-pill ${health.issues ? 'ws-pill--warn' : 'ws-pill--ok'}`}>
          {health.issues ? `${health.issues} to fix` : 'All sources working'}
        </span>
      </div>
      <dl className="ws-kv">
        {(health.sources || []).map((src) => (
          <div key={src.key}>
            <dt>{src.label}</dt>
            {/* Not "2 of 1": one reader can raise two alerts, and that read as nonsense live. */}
            <dd className="num">{src.issues ? `${src.total}, ${src.issues} to fix` : src.total}</dd>
          </div>
        ))}
      </dl>
      {(health.alerts || []).length ? (
        <ul className="ws-card-blurb" style={{ display: 'grid', gap: 4 }}>
          {health.alerts.map((a) => (
            <li key={`${a.title}-${a.since}`}>{a.title}</li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

/** How much of the account signs in with an authenticator. */
function Security({ security }) {
  if (!security || !security.activeUsers) return null;
  const { withAuthenticator: on, activeUsers: all } = security;
  const share = Math.round((on / all) * 100);
  const everyone = on === all;
  return (
    <Panel title="Security">
      <div className="flex items-center justify-between gap-2">
        <span className="ws-stat-note">Sign in with an authenticator</span>
        <span className="ws-state" data-tone={everyone ? 'ok' : share >= 50 ? 'info' : 'warn'}>{share}%</span>
      </div>
      <p className="ws-card-blurb">
        {everyone
          ? all === 1
            ? 'The one active person on the account.'
            : `All ${all} active people.`
          : all === 1
            ? 'The only active person has no authenticator set up.'
            : `${on} of ${all} active people. The rest have no authenticator set up.`}
      </p>
    </Panel>
  );
}

export default function AccountOverview({ currentCompany, onOpenCompany = null, openBilling }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState('');
  const [loading, setLoading] = useState(true);
  const [canRename, setCanRename] = useState(false);
  const [owners, setOwners] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getAccountOverview(), getAccountMe()])
      .then(([overview, me]) => {
        if (cancelled) return;
        const admin = me?.role === 'OWNER' || me?.role === 'ADMIN';
        setCanRename(admin);
        setData(overview);
        if (admin) {
          memberDirectory()
            .then((directory) => {
              if (cancelled) return;
              const rows = directory?.members;
              setOwners(Array.isArray(rows) ? rows
                .filter((member) => member.accountRole === 'OWNER' && member.status !== 'SUSPENDED')
                .map((member) => ({ id: member.userId, name: member.name || member.email || 'Unnamed owner' })) : false);
            })
            .catch(() => { if (!cancelled) setOwners(false); });
        }
      })
      .catch((error) => {
        if (!cancelled) setFailed(errorWords(error, 'load Account settings'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const totals = useMemo(() => {
    const companies = data?.companies || [];
    return {
      billed: companies.reduce((s, c) => s + Number(c.billed || 0), 0),
      outstanding: companies.reduce((s, c) => s + Number(c.outstanding || 0), 0),
      invoices: companies.reduce((s, c) => s + Number(c.invoices || 0), 0),
    };
  }, [data]);

  const money = (v) => formatMoney(Number(v || 0), currentCompany);
  const companies = data?.companies || [];
  const users = data?.users || [];
  const active = users.filter((u) => u.active).length;
  const limits = data?.plan?.limits || {};
  const plan = data?.plan;
  const trial = data?.renewal?.status === 'trialing';
  const planStatus = accountPlanStatus(plan, data?.renewal);
  const entities = data?.entities || null;
  const health = data?.dataHealth || null;
  const runRate = data?.runRate || null;
  const security = data?.security || null;

  const name = data?.account?.name || '';
  const since = data?.account?.since ? new Date(data.account.since).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : null;

  return (
    <div className="ws ws-account-settings-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Settings', 'Account settings']} scope="account"
          title="Account settings"
          description={
            data ? (
              <>
                {name ? <span>{name}</span> : null}
                {name ? ' · ' : ''}
                {companies.length} {companies.length === 1 ? 'company' : 'companies'}
                {since ? ` · created ${since}` : ''}
              </>
            ) : null
          }
        />

        {loading ? <Loading shape="card" rows={3} label="Loading Account settings…" /> : null}
        {failed ? <LoadError onRetry={() => { setFailed(''); setLoading(true); setAttempt((n) => n + 1); }}>{failed}</LoadError> : null}

        {data ? (
          <>
            <div className="ws-account-board">
              <section className="ws-account-general" aria-labelledby="ws-general">
                <h2 id="ws-general" className="ws-h2">General</h2>
                <AccountName
                  name={name}
                  canRename={canRename}
                  onRenamed={(next) => setData((previous) => ({ ...previous, account: { ...previous.account, name: next } }))}
                />
              </section>
              {canRename ? <aside className="ws-account-owner-card"><AccountOwners owners={owners} /></aside> : null}
            </div>

            <details className="ws-account-overview">
              <summary><span>Account overview</span><ChevronDown size={18} aria-hidden="true" /></summary>
              <div className="ws-settings">
                <div>
                  <div className="ws-stats">
                    <Stat icon={ICON.people} label="People" value={active} note="Active sign-ins" />
                    <Stat icon={ICON.plan} label="Billed across all companies" value={money(totals.billed)} note={totals.invoices === 1 ? '1 invoice' : `${totals.invoices} invoices`} />
                    <Stat icon={ICON.warning} label="Outstanding" value={money(totals.outstanding)} note="Still owed by customers" />
                  </div>

                  <section className="ws-section" aria-labelledby="ws-companies">
                    <div className="ws-section-head">
                      <h2 id="ws-companies" className="ws-h2">Companies</h2>
                      <span className="ws-head-meta">{companies.length}</span>
                    </div>
                    {companies.length === 0 ? (
                      <Empty icon={COMPANY_ICON} compact action={{ label: 'Add company', onClick: () => requestOpenScreen('companies') }}>Every business in this account will be listed here.</Empty>
                    ) : (
                      <div className="ws-table-wrap" role="region" aria-label="Company details" tabIndex={0}>
                        <table className="ws-table ws-acct-co">
                          <caption className="sr-only">Companies in this account</caption>
                          <thead>
                            <tr>
                              <th>Company</th>
                              <th>State</th>
                              <th>GSTIN</th>
                              <th className="num">People</th>
                              <th className="num">Invoices</th>
                              <th className="num">Billed</th>
                              <th className="num">Due</th>
                            </tr>
                          </thead>
                          <tbody>
                            {companies.map((c) => (
                              <tr key={c.orgId}>
                                <td>
                                  {onOpenCompany ? (
                                    <button type="button" onClick={() => onOpenCompany(c)} className="ws-name-link">
                                      {c.name}
                                    </button>
                                  ) : (
                                    <span className="ws-cell-main">{c.name}</span>
                                  )}
                                  {c.slug ? <span className="ws-cell-sub">{c.slug}.clor.in</span> : null}
                                </td>
                                <td>{c.state || '—'}</td>
                                <td style={{ fontVariantNumeric: 'tabular-nums' }}>{c.gstin || '—'}</td>
                                <td className="num">{c.people}</td>
                                <td className="num">{c.invoices}</td>
                                <td className="num">{money(c.billed)}</td>
                                <td className="num">{money(c.outstanding)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {/*
                      The address each company would answer on (shown under its name above).
                      The handle is real — stored on the company and unique — so these are
                      the addresses that will exist. What does not exist yet is the routing
                      that makes them resolve, and saying so is cheaper than somebody
                      sending one to a client.
                    */}
                    {companies.some((c) => c.slug) ? (
                      <NotConnected what="company subdomains">
                        The addresses under each company are reserved but do not open yet.
                      </NotConnected>
                    ) : null}
                  </section>

                  <section className="ws-section" aria-labelledby="ws-people">
                    <div className="ws-section-head">
                      <h2 id="ws-people" className="ws-h2">People</h2>
                      <span className="ws-head-meta">{users.length}</span>
                    </div>
                    {users.length === 0 ? (
                      <Empty icon={PEOPLE_ICON} compact>Nobody else yet.</Empty>
                    ) : (
                      <ul className="ws-list ws-flat-list">
                        {users.map((u) => (
                          <li key={u.id}>
                            <div className="ws-item">
                              <Avatar name={u.name || u.email} />
                              <span className="ws-item-text">
                                <span className="ws-item-title">{u.name || u.email}</span>
                                <span className="ws-item-sub truncate">{u.email}</span>
                              </span>
                              <span className="ws-item-end">
                                {!u.active ? (
                                  <span className="ws-state" data-tone="off">Inactive</span>
                                ) : u.lastLoginAt ? (
                                  `Last signed in ${formatDateIn(localDateIso(u.lastLoginAt))}`
                                ) : (
                                  <span className="ws-state" data-tone="warn">Never signed in</span>
                                )}
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="ws-section" aria-labelledby="ws-danger-zone">
                    <h2 id="ws-danger-zone" className="ws-h2">Danger zone</h2>
                    <div className="ws-danger">
                      <div className="ws-danger-row" style={{ borderTop: 0, paddingTop: 0 }}>
                        <div>
                          <strong>Close {currentCompany?.name || 'this company'}</strong>
                          <span>Stops its apps. Every record is deleted after a notice period; export first.</span>
                        </div>
                        <button type="button" className="ws-btn ws-btn--danger-quiet" onClick={() => requestOpenScreen('close')}>
                          Close company
                        </button>
                      </div>
                    </div>
                  </section>
                </div>

                <aside>
                  <Panel title="Plan">
                    <div className="flex items-center justify-between gap-2">
                      <span className="ws-stat-value">{plan?.name || 'Plan not loaded'}</span>
                      <span className={`ws-pill ${planStatus?.toLowerCase() === 'active' && plan?.inGoodStanding ? 'ws-pill--ok' : 'ws-pill--neutral'}`}>
                        {planStatus ? planWord(planStatus) : plan ? 'Needs attention' : 'Not loaded yet'}
                      </span>
                    </div>
                    {trial && data.renewal.endsAt && <p className="ws-card-blurb">Your {trialEndLabel(data.renewal)}.</p>}
                    <LimitMeter label="Companies" used={companies.length} limit={limits.maxCompanies ?? null} />
                    <LimitMeter label="Users" used={active} limit={limits.maxUsers ?? null} />
                    <RunRate rate={runRate} trial={trial} />
                    {openBilling && (
                      <button type="button" className="ws-link" onClick={openBilling}>
                        {trial ? 'Review plan & seats' : 'Check renewal price'}
                      </button>
                    )}
                  </Panel>

                  <section className="ws-section" aria-labelledby="ws-data">
                    <h2 id="ws-data" className="ws-h2">Data</h2>
                    <dl className="ws-kv">
                      <div>
                        <dt>Export everything</dt>
                        <dd>
                          <button type="button" className="ws-link" onClick={() => requestOpenScreen('export')}>Export</button>
                        </dd>
                      </div>
                      <div>
                        <dt>Where it is kept, for how long</dt>
                        <dd>
                          <button type="button" className="ws-link" onClick={() => requestOpenScreen('export')}>Data</button>
                        </dd>
                      </div>
                    </dl>
                  </section>

                  {entities ? (
                    <section className="ws-section" aria-labelledby="ws-made-of">
                      <h2 id="ws-made-of" className="ws-h2">What the account is made of</h2>
                      <dl className="ws-kv">
                        <div><dt>Branches</dt><dd className="num">{entities.branches}</dd></div>
                        <div><dt>GST registrations</dt><dd className="num">{entities.taxProfiles}</dd></div>
                        <div><dt>Cost centres</dt><dd className="num">{entities.costCentres}</dd></div>
                      </dl>
                      {entities.companiesWithoutGstin > 0 ? (
                        <p className="ws-card-blurb">
                          {entities.companiesWithoutGstin === 1
                            ? 'One company has no GSTIN on record.'
                            : `${entities.companiesWithoutGstin} companies have no GSTIN on record.`}
                        </p>
                      ) : null}
                    </section>
                  ) : null}

                  <DataHealth health={health} />
                  <Security security={security} />
                </aside>
              </div>
            </details>
          </>
        ) : null}
      </div>
    </div>
  );
}
