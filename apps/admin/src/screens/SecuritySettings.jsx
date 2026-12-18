import React, { useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, KeyRound, LogOut, Save } from '@ui/components/ui/lineIcons';
import { confirmDialog } from '@ui/components/ui/notify';

import {
  changePassword,
  getAuthEvents,
  getMySessions,
  getPolicy,
  getProviders,
  revokeMySessions,
  savePolicy,
} from '@platform/admin/security';
import { getAccountMe, memberDirectory } from '@platform/admin/account';
import { securityOf } from './overviewFigures';
import CoverageRing from './CoverageRing';
import AuthenticatorCard from '@ui/profile/AuthenticatorCard';
import { exceptionsFirst } from '@ui/components/ui/ExceptionTag';
import useRequest from '@ui/components/ui/useRequest';
import { usePermissions } from '@ui/permissions/usePermissions';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { Avatar, DeviceMark, Empty, ICON, LoadError, Loading, PageHead, StatusPill, ago, device, ipText } from './wsKit';
import './workspace.css';
import './ws-security.css';
import { enumWords, errorWords } from '@ui/utils/errorWords';

const NUMBERS = [
  { key: 'maxFailedLogins', label: 'Failed attempts before lockout', min: 3, max: 50 },
  { key: 'lockoutMinutes', label: 'Lockout duration (minutes)', min: 1, max: 1440 },
  { key: 'sessionDays', label: 'Stay signed in for (days)', min: 1, max: 30 },
  { key: 'accessTokenMinutes', label: 'Apply access changes within (minutes)', min: 5, max: 1440 },
];
const MINIMUM_PASSWORD = { key: 'passwordMinLength', label: 'Minimum length', min: 8, max: 64 };
const PASSWORD_RULES = [
  { key: 'passwordRequireMixedCase', label: 'Mix upper and lower case' },
  { key: 'passwordRequireNumber', label: 'Contain a number' },
  { key: 'passwordRequireSymbol', label: 'Contain a symbol' },
];
const GATES = [
  { key: 'requireVerifiedEmail', label: 'Require a confirmed email address' },
  { key: 'requireAdminTwoFactor', label: 'Owners and administrators must use an authenticator app' },
  { key: 'requirePayrollStepUp', label: 'Ask for an authenticator code before approving payments and pay runs' },
];
const EMPTY_PW = { current: '', next: '', confirm: '' };
const people = (n) => (n === 1 ? '1 person' : `${n} people`);
/* Who the saved rules now keep out (#4), said once rather than discovered by them. */
const savedNote = (keptOut) => {
  const parts = ['Sign-in rules saved.'];
  if (keptOut?.unconfirmed) parts.push(`${people(keptOut.unconfirmed)} must confirm their email before they can open this company.`);
  if (keptOut?.outsideDomains) parts.push(`${people(keptOut.outsideDomains)} with an address outside the allowed domains can no longer open it.`);
  return parts.join(' ');
};
const stamp = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const eventTone = (t) => (/FAILED|LOCKED|DENIED/.test(t) ? 'danger' : /SUCCESS|VERIFIED|CHANGED|ENABLED/.test(t) ? 'ok' : /REFRESH/.test(t) ? 'info' : /DISABLED|LOGOUT|REVOKED/.test(t) ? 'warn' : 'neutral');
const EVENT_WORDS = {
  LOGIN_SUCCESS: 'Signed in', LOGIN_FAILED: 'Wrong password', LOGIN_REFUSED: 'Sign-in refused', LOCKED_OUT: 'Account locked', LOGOUT: 'Signed out',
  SESSION_REVOKED: 'Signed out by an administrator', TOKEN_REFRESHED: 'Stayed signed in', REFRESH_REFUSED: 'Sign-in ended',
  PASSWORD_CHANGED: 'Password changed', PASSWORD_CHANGE_FAILED: 'Password not changed', PASSWORD_RESET: 'Password reset', PASSWORD_RESET_REQUESTED: 'Password reset asked for',
  EMAIL_VERIFIED: 'Email confirmed', VERIFICATION_RESENT: 'Confirmation email sent again', POLICY_CHANGED: 'Sign-in rules changed',
  TWO_FACTOR_ENABLED: 'Authenticator switched on', TWO_FACTOR_DISABLED: 'Authenticator switched off', TWO_FACTOR_SETUP_REFUSED: 'Authenticator not set up',
  STEP_UP: 'Authenticator code accepted', STEP_UP_FAILED: 'Wrong authenticator code', PROVIDER_ADDED: 'Single sign-on added', PROVIDER_UPDATED: 'Single sign-on changed', PROVIDER_REMOVED: 'Single sign-on removed',
  USER_PROVISIONED: 'Added by directory sync', USER_DEPROVISIONED: 'Removed by directory sync', USER_MARKED_LEFT: 'Marked as left', USER_REACTIVATED: 'Reactivated',
};
const eventWords = (t) => EVENT_WORDS[t] || enumWords(t).replace(/\blogin\b/gi, 'sign-in').replace(/\btoken\b/gi, 'session');

/** A section on the page under one hairline (no card): a title, then its body. */
function Section({ title, id, action, children }) {
  return (
    <section className="ws-sec-section" aria-labelledby={id}>
      <div className="ws-sec-section-head">
        <h2 id={id} className="ws-h2">{title}</h2>
        {action || null}
      </div>
      <div className="ws-sec-body">{children}</div>
    </section>
  );
}

const validNumber = (value, { min, max }) => Number.isInteger(value) && value >= min && value <= max;

function NumberRule({ rule, value, onChange }) {
  const invalid = !validNumber(value, rule);
  const id = `ws-rule-${rule.key}`;
  const errorId = `${id}-error`;
  return (
    <div className="ws-signin-field">
      <label htmlFor={id}>{rule.label}</label>
      <input
        id={id} type="number" className="ui-input" required min={rule.min} max={rule.max} value={value ?? ''}
        onChange={(event) => onChange(event.target.value === '' ? '' : Number(event.target.value))}
        aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
      />
      {invalid ? <span id={errorId} className="ws-signin-error">Enter a whole number from {rule.min} to {rule.max}.</span> : null}
    </div>
  );
}

function Check({ checked, onChange, children }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer text-sm" style={{ lineHeight: 1.45 }}>
      <input type="checkbox" className="ui-checkbox mt-0.5" checked={checked} onChange={onChange} />
      <span>{children}</span>
    </label>
  );
}

function AccountCoverage() {
  const coverage = useRequest(async () => {
    const me = await getAccountMe();
    if (!['OWNER', 'ADMIN'].includes(me?.role)) return null;
    const directory = await memberDirectory();
    return Array.isArray(directory?.members) ? securityOf(directory.members) : null;
  }, []);
  if (!coverage.data) return null;
  const { active, pct, withTotp } = coverage.data;
  return <Section title="Two-step coverage" id="ws-security-coverage">
    <div className="ws-security-coverage">
      {pct != null && <CoverageRing percent={pct} />}
      <p>{withTotp} of {active} active members have an authenticator.</p>
    </div>
  </Section>;
}

export const SecuritySettings = ({ openScreen }) => {
  const [draft, setDraft] = useState(null);
  const rules = useRequest(getPolicy, []);
  const baseline = rules.data?.policy;
  const policy = draft || baseline;
  const permissions = usePermissions();
  const canEdit = permissions.can('SETTINGS::Users::EDIT');
  const devices = useRequest(getMySessions, []);
  const providers = useRequest(getProviders, []);
  const activity = useRequest(getAuthEvents, []);
  const sessions = devices.data?.sessions || [];
  const methods = providers.data;
  const events = activity.data?.events || [];
  const [pw, setPw] = useState(EMPTY_PW);
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [revoking, setRevoking] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  /* The two new passwords differ: said under the confirm field, which takes the focus. */
  const [pwMismatch, setPwMismatch] = useState(false);
  const confirmRef = useRef(null);
  const dirty = Boolean(draft) && JSON.stringify(draft) !== JSON.stringify(baseline);
  /* Unsaved rules: leaving by the menu, another app or closing the tab asks first. */
  useUnsavedChanges(dirty);
  const setField = (patch) => {
    setDraft((current) => ({ ...(current || baseline), ...patch }));
    setFeedback((f) => f?.key === 'policy' ? null : f);
  };
  const validPolicy = policy && [...NUMBERS, MINIMUM_PASSWORD].every((rule) => validNumber(policy[rule.key], rule));

  const run = async (key, fn) => {
    setBusy(key);
    setFeedback(null);
    try {
      setFeedback({ key, message: await fn() });
    } catch (e) {
      setFeedback({ key, message: errorWords(e, key === 'policy' ? 'save the sign-in rules' : 'change your password'), error: true });
    } finally {
      setBusy('');
    }
  };

  const save = (e) => {
    e.preventDefault();
    if (!canEdit || !dirty || !validPolicy || busy) return;
    run('policy', async () => {
      const r = await savePolicy(policy);
      const saved = r?.policy || policy;
      rules.setData({ policy: saved });
      setDraft(null);
      return savedNote(r?.keptOut);
    });
  };

  const changePw = () => {
    if (pw.next !== pw.confirm) {
      setPwMismatch(true);
      confirmRef.current?.focus();
      return;
    }
    setPwMismatch(false);
    run('pw', async () => {
      await changePassword(pw.current, pw.next);
      setPw(EMPTY_PW);
      devices.reload();
      return 'Password changed. Other devices were signed out.';
    });
  };

  /* Put recent lockouts beside the activity list. */
  const lockouts = events.filter((e) => /LOCKED/.test(String(e.eventType || '')));
  const signOutOthers = async () => {
    setRevoking(true);
    setSignedOut(false);
    try {
      const done = await confirmDialog({
        title: 'Sign out your other devices?',
        message: 'This device stays signed in. You can sign in again on your other devices.',
        confirmLabel: 'Sign out other devices',
        action: revokeMySessions,
      });
      if (done) {
        setSignedOut(true);
        devices.reload();
        activity.reload();
      }
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="ws ws-signin">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Security', 'Sign-in rules']}
          title="Sign-in rules"
          description="Where you are signed in, and the sign-in rules. Sign out anything you do not recognise."
          meta={dirty ? 'Unsaved changes' : null}
          actions={policy && canEdit ? (
            <button type="submit" form="security-policy" className="ws-btn ws-btn--primary" disabled={!dirty || !validPolicy || Boolean(busy)}>
              <Save size={16} aria-hidden="true" /> {busy === 'policy' ? 'Saving…' : 'Save rules'}
            </button>
          ) : null}
        />

        <div className="ws-layout">
          {rules.loading ? (
            <div className="ws-main"><Loading shape="rows" rows={3} label="Loading sign-in rules…" /></div>
          ) : rules.error || !policy ? (
            <div className="ws-main">
              <LoadError onRetry={rules.reload}>{errorWords(rules.error, 'load the sign-in rules')}</LoadError>
            </div>
          ) : (
            <form id="security-policy" onSubmit={save} className="ws-main">
              {!permissions.loading && !canEdit ? <p className="ws-head-meta">View only</p> : null}
              {feedback?.key === 'policy' ? (
                <p className={feedback.error ? 'ws-signin-error' : 'ws-head-meta'} role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>
              ) : null}
              <fieldset className="ws-signin-rules" disabled={!canEdit || busy === 'policy'}>
                <Section title="Lockout and sessions" id="ws-rules-lockout">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {NUMBERS.map((rule) => (
                      <NumberRule key={rule.key} rule={rule} value={policy[rule.key]} onChange={(value) => setField({ [rule.key]: value })} />
                    ))}
                  </div>
                </Section>

                <Section title="Passwords" id="ws-rules-passwords">
                  <div className="ws-signin-short-field">
                    <NumberRule rule={MINIMUM_PASSWORD} value={policy.passwordMinLength} onChange={(value) => setField({ passwordMinLength: value })} />
                  </div>
                  <fieldset className="grid gap-2">
                    <legend className="text-sm font-semibold mb-1">A password must</legend>
                    {PASSWORD_RULES.map((f) => (
                      <Check key={f.key} checked={Boolean(policy[f.key])} onChange={(e) => setField({ [f.key]: e.target.checked })}>{f.label}</Check>
                    ))}
                  </fieldset>
                </Section>

                <Section title="Who may sign in" id="ws-rules-who">
                  <label className="grid gap-1">
                    <span className="text-sm font-semibold">Allowed email domains</span>
                    <input className="ui-input" value={policy.allowedEmailDomains || ''} onChange={(e) => setField({ allowedEmailDomains: e.target.value })} maxLength={500} aria-describedby="ws-domains-help" />
                    <span id="ws-domains-help" className="ui-caption">Only addresses at these domains can be invited, added or open this company. Blank: any address.</span>
                  </label>
                  <div className="grid gap-2">
                    {GATES.map((f) => (
                      <Check key={f.key} checked={Boolean(policy[f.key])} onChange={(e) => setField({ [f.key]: e.target.checked })}>{f.label}</Check>
                    ))}
                  </div>
                </Section>

                {/* A-13: separation of duties. Approving something about yourself is never allowed, whatever this says. */}
                <Section title="Approving your own work" id="ws-rules-maker">
                  <div className="ws-signin-field">
                    <label htmlFor="ws-rule-approver">Who may approve their own work</label>
                    <select
                      id="ws-rule-approver" className="ui-select w-full min-w-0"
                      value={policy.makerChecker || 'AUTO'} aria-describedby="ws-approval-help"
                      onChange={(event) => setField({ makerChecker: event.target.value })}
                    >
                      <option value="AUTO">Another person when possible</option>
                      <option value="STRICT">Always a second person</option>
                      <option value="ALLOW">The same person may prepare and approve</option>
                    </select>
                  </div>
                  <p className="ws-card-blurb" id="ws-approval-help">
                    Pay runs, salary revisions, adjustments, tax declarations, bank changes and leave. With the first choice a company with one administrator can still run payroll;
                    every approval of one&rsquo;s own work is written to the audit trail. Nobody ever approves their own salary, bank account or tax declaration.
                  </p>
                </Section>
              </fieldset>
            </form>
          )}

          <aside className="ws-side">
            <AccountCoverage />
            <Section title="Your devices" id="ws-sessions-title">
              {devices.loading ? (
                <Loading shape="rows" rows={2} label="Loading your devices…" />
              ) : devices.error ? (
                <LoadError onRetry={devices.reload}>{errorWords(devices.error, 'load your devices')}</LoadError>
              ) : sessions.length ? (
                <>
                  <ul className="ws-list" aria-label="Your signed-in devices" aria-busy={devices.refreshing}>
                    {sessions.map((session) => (
                      <li key={session.id} className="ws-signin-device">
                        <div className="ws-device">
                          <DeviceMark ua={session.userAgent} />
                          <span>{device(session.userAgent)}</span>
                          {session.current ? <span className="ws-tag ws-tag--workspace">This device</span> : null}
                        </div>
                        <dl className="ws-signin-device-facts">
                          <div><dt>Last active</dt><dd>{ago(session.lastSeenAt || session.createdAt)}</dd></div>
                          <div><dt>Signed in</dt><dd>{stamp(session.createdAt)}</dd></div>
                          <div><dt>Address</dt><dd className="ws-sec-addr">{ipText(session.ip) || 'No address'}</dd></div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                  {sessions.some((session) => !session.current) ? (
                    <button type="button" className="ws-btn ws-btn--danger-quiet ws-signin-device-action" disabled={revoking || devices.refreshing} onClick={signOutOthers}>
                      <LogOut size={16} aria-hidden="true" /> Sign out other devices
                    </button>
                  ) : null}
                </>
              ) : (
                <Empty compact>No active sessions to show.</Empty>
              )}
              {signedOut ? <p className="ws-head-meta" role="status">Signed out your other devices.</p> : null}
            </Section>

            <Section
              title="Sign-in methods"
              id="ws-signin-methods"
              action={openScreen ? <button type="button" className="ws-link" onClick={() => openScreen('sso')}>Single sign-on <ChevronRight size={16} aria-hidden="true" /></button> : null}
            >
              {providers.loading ? <Loading shape="rows" rows={2} label="Loading sign-in methods…" /> : providers.error ? (
                <LoadError onRetry={providers.reload}>{errorWords(providers.error, 'load sign-in methods')}</LoadError>
              ) : (
                <ul className="ws-list">
                  <li>
                    <div className="ws-item">
                      <span className="ws-tile ws-tile--sm" aria-hidden="true"><KeyRound size={14} /></span>
                      <span className="ws-item-text">
                        <span className="ws-item-title">{methods?.local?.name || 'Email and password'}</span>
                        <span className="ws-item-sub">Always available</span>
                      </span>
                      <span className="sr-only">Active</span>
                    </div>
                  </li>
                  {/* A method that is on wears no tag; one switched off says so and comes first. */}
                  {exceptionsFirst(methods?.providers || [], (p) => !p.enabled).map((p) => (
                    <li key={p.id}>
                      <div className="ws-item">
                        <span className="ws-tile ws-tile--sm" aria-hidden="true"><ICON.secure size={14} /></span>
                        <span className="ws-item-text">
                          <span className="ws-item-title">{p.name}</span>
                          <span className="ws-item-sub">{p.kind}{p.emailDomains ? ` · ${p.emailDomains}` : ''}</span>
                        </span>
                        {p.enabled ? <span className="sr-only">On</span> : <StatusPill tone="neutral">Off</StatusPill>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Your password" id="ws-signin-password">
              <div className="grid gap-3">
                <label className="ws-signin-field">
                  <span>Current password</span>
                  <input type="password" className="ui-input" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" />
                </label>
                <label className="ws-signin-field">
                  <span>New password</span>
                  <input type="password" className="ui-input" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" />
                </label>
                <label className="ws-signin-field">
                  <span>Confirm new password</span>
                  <input
                    ref={confirmRef}
                    type="password"
                    className="ui-input"
                    value={pw.confirm}
                    onChange={(e) => { setPw({ ...pw, confirm: e.target.value }); setPwMismatch(false); }}
                    autoComplete="new-password"
                    aria-invalid={pwMismatch || undefined}
                    aria-describedby={pwMismatch ? 'ws-pw-mismatch' : undefined}
                  />
                </label>
                {pwMismatch ? <p id="ws-pw-mismatch" role="alert" className="ws-signin-error">The new passwords do not match.</p> : null}
              </div>
              {feedback?.key === 'pw' ? (
                <p className={feedback.error ? 'ws-signin-error' : 'ws-head-meta'} role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>
              ) : null}
              <div>
                <button type="button" className="ws-btn ws-btn--quiet" disabled={!pw.current || !pw.next || Boolean(busy)} onClick={changePw}>
                  <KeyRound size={16} aria-hidden="true" /> {busy === 'pw' ? 'Changing…' : 'Change password'}
                </button>
              </div>
            </Section>

            {/* Its own card: the authenticator set-up carries its own surface. */}
            <AuthenticatorCard />
          </aside>
        </div>

        {lockouts.length ? (
          <div className="ws-band" data-tone="warn" role="note">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>
              <strong>{lockouts.length === 1 ? 'An account was locked' : `${lockouts.length} accounts were locked`}</strong> after failed sign-ins recently
              {lockouts[0].userEmail || lockouts[0].userName ? ` (${lockouts[0].userName || lockouts[0].userEmail}${lockouts.length > 1 ? ' and others' : ''})` : ''}. If that was not them, reset the password and sign them out in Members.
            </span>
          </div>
        ) : null}

        <section className="ws-sec-section" aria-labelledby="ws-signin-log">
          <div className="ws-sec-section-head">
            <h2 id="ws-signin-log" className="ws-h2">Sign-in activity</h2>
            {events?.length ? <span className="ws-head-meta">{events.length} recent</span> : null}
          </div>
          {activity.loading ? (
            <Loading shape="rows" rows={3} label="Loading sign-in activity…" />
          ) : activity.error ? (
            <LoadError onRetry={activity.reload}>{errorWords(activity.error, 'load sign-in activity')}</LoadError>
          ) : events.length ? (
            <div className="ws-table-wrap ws-signin-log" role="region" aria-label="Recent sign-in activity table" tabIndex={0}>
              <table className="ws-table ws-sec-table">
                <caption className="sr-only">Recent sign-in activity</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Event</th>
                    <th scope="col">Who</th>
                    <th scope="col">Address</th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id}>
                      <td data-caption="When" className="ws-sec-when">{stamp(e.createdAt)}</td>
                      {/* The event is the row's content, so its word always shows; only a failure wears a tag (DESIGN.md "Status tags"). */}
                      <td data-caption="Event">{eventTone(e.eventType) === 'danger' ? <StatusPill tone="danger">{eventWords(e.eventType)}</StatusPill> : eventWords(e.eventType)}</td>
                      <td data-caption="Who">
                        {e.userName || e.userEmail ? (
                          <span className="ws-who-cell"><Avatar name={e.userName || e.userEmail} />{e.userName || e.userEmail}</span>
                        ) : '—'}
                      </td>
                      <td data-caption="Address" className="ws-sec-addr">{ipText(e.ip) || '—'}</td>
                      <td data-caption="Detail" className="ws-sec-wrap ws-head-meta">{e.detail || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty compact>No sign-ins yet.</Empty>
          )}
        </section>

      </div>
    </div>
  );
};

export default SecuritySettings;
