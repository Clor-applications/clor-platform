import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import React, { useState } from 'react';

import { api } from './api';
import { Dialog, Notice, PageHead, Pill, ReasonDialog, When, useGuard } from './kit';
import { useStatusCheck } from './useStatusCheck';

const ROLE = { OWNER: 'Owner', ENGINEER: 'Engineer', VIEWER: 'Viewer' };
const CAN = {
  VIEWER: 'Can read service updates and prepare a handover. Cannot change services or staff access.',
  ENGINEER: 'Can investigate incidents, run tests, prepare releases, close code reviews and roll back a live release. Cannot approve a new release or manage staff.',
  OWNER: 'Has engineer access and can also approve live releases, merge code and manage staff access.',
};

const unconfirmed = () => Object.assign(new Error(), { code: 'UNCONFIRMED' });
const sameSignIn = (received, submitted) => submitted
  ? typeof received === 'string' && received.toLowerCase() === submitted.toLowerCase()
  : received == null;

function checkAddition(result, request) {
  const member = result?.member;
  if (!member?.id || member.role !== request.role || member.active !== true ||
    !sameSignIn(member.email, request.email) || !sameSignIn(member.githubLogin, request.githubLogin) ||
    !sameSignIn(member.clorEmail, request.clorEmail) ||
    (request.email ? !member.setupWaiting || typeof result.setupCode !== 'string' || !result.setupCode : result.setupCode != null)) {
    throw unconfirmed();
  }
}

function AddMember({ onClose, onAdd, ways }) {
  const [form, setForm] = useState({ email: '', githubLogin: '', clorEmail: '', role: 'VIEWER', reason: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const githubLogin = form.githubLogin.trim().replace(/^@/, '');
      const clorEmail = form.clorEmail.trim();
      const email = form.email.trim();
      if (!email && !githubLogin && !clorEmail) throw new Error('Give at least one way for them to sign in.');
      await onAdd({ role: form.role, reason: form.reason.trim(), ...(email ? { email } : {}), ...(githubLogin ? { githubLogin } : {}), ...(clorEmail ? { clorEmail } : {}) });
      onClose();
    } catch (err) {
      if (!err.cancelled) setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Dialog title="Add a member" onClose={onClose}>
      <form onSubmit={submit} className="con-form">
        <p className="con-quiet">Choose at least one sign-in. If you enter more than one, check that they all belong to this person. Each one gives them the same access.</p>
        {ways.password ? (
          <>
            <label className="con-label" htmlFor="m-email">Email address</label>
            <input id="m-email" className="con-input" type="email" autoFocus autoComplete="off" spellCheck={false} value={form.email} onChange={set('email')} aria-describedby="m-email-help" />
            <p id="m-email-help" className="con-quiet">They sign in with this and a password. You get a one-time setup code to pass to them.</p>
          </>
        ) : null}
        {ways.github ? (
          <>
            <label className="con-label" htmlFor="m-login">GitHub username</label>
            <input id="m-login" className="con-input" autoComplete="off" autoCapitalize="none" spellCheck={false} value={form.githubLogin} onChange={set('githubLogin')} />
          </>
        ) : null}
        {ways.clor ? (
          <>
            <label className="con-label" htmlFor="m-clor">CLOR login address</label>
            <input id="m-clor" className="con-input" type="email" autoComplete="off" spellCheck={false} value={form.clorEmail} onChange={set('clorEmail')} aria-describedby="m-clor-help" />
            <p id="m-clor-help" className="con-quiet">They must be CLOR staff in Ops.</p>
          </>
        ) : null}
        <label className="con-label" htmlFor="m-role">Role</label>
        <select id="m-role" className="con-input" aria-describedby="m-role-help" value={form.role} onChange={set('role')}>
          {Object.keys(ROLE).reverse().map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
        </select>
        <p className="con-quiet" id="m-role-help" aria-live="polite">{CAN[form.role]}</p>
        <label className="con-label" htmlFor="m-reason">Reason</label>
        <input id="m-reason" className="con-input" required minLength={3} maxLength={500} value={form.reason} onChange={set('reason')} />
        {error ? <p className="con-error" role="alert">{error}</p> : null}
        <div className="con-dialog-foot">
          <button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="ui-btn con-btn-primary" disabled={busy || form.reason.trim().length < 3}>{busy ? 'Adding…' : 'Add member'}</button>
        </div>
      </form>
    </Dialog>
  );
}

async function memberList() {
  const data = await api.members();
  if (!Array.isArray(data?.members) || data.members.some(m => !m?.id || typeof m.name !== 'string' || !m.name ||
    !Object.hasOwn(ROLE, m.role) || typeof m.active !== 'boolean' ||
    [m.email, m.clorEmail, m.githubLogin].some(value => value != null && typeof value !== 'string'))) {
    throw new Error('The member list is incomplete. Ask a Console owner to check staff access.');
  }
  return data;
}

export default function Members({ me }) {
  const { data, error, loading, reload, validUntil, expired } = useStatusCheck(memberList);
  const guard = useGuard();
  const [receipt, setReceipt] = useState('');
  const [review, setReview] = useState('');
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = data?.members.filter(m => [m.name, m.email, m.clorEmail, m.githubLogin].some(value => value?.toLowerCase().includes(query)));
  const current = data?.members.every(m => Number.isSafeInteger(m.revision) && m.revision > 0);
  const ready = current && !error && !loading && !review && !saving;
  const [adding, setAdding] = useState(false);
  const [change, setChange] = useState(null);
  /* A setup code is shown once, here, and nowhere again. */
  const [code, setCode] = useState(null);
  const refresh = () => {
    setChange(null);
    setAdding(false);
    setReview('');
    setReceipt('');
    return reload();
  };

  const save = async (submit, done, lookup) => {
    if (!ready) return;
    setSaving(true);
    setReceipt('');
    try {
      await guard(submit, validUntil);
      setReceipt(done);
      setChange(null);
      setAdding(false);
      await reload();
    } catch (e) {
      if (e.code === 'MEMBER_EXISTS') {
        setSearch(lookup);
        setReview('This sign-in already belongs to a Console member. No new access or code was issued. Refresh members and check the existing role before doing anything else.');
      } else if (e.code === 'MEMBER_CHANGED') {
        setReview('This member changed since you checked. Your change was not applied. Refresh members, check the current role and confirm who needs access.');
      } else if (!e.cancelled && (e.status === 0 || e.status >= 500 || e.status === 408 || (e.status === 404 && lookup === undefined) || e.code === 'UNCONFIRMED')) {
        if (lookup !== undefined) setSearch(lookup);
        setReview('We could not confirm the result. Refresh members and check the audit log before trying again. If a setup code was lost, confirm the person’s identity before resetting the password.');
      } else throw e;
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHead title="Members">
        <button type="button" className="ui-btn con-btn-primary" disabled={!ready || !(data.password || data.github || data.clor)} onClick={() => setAdding(true)}>Add member</button>
      </PageHead>
      <p className="con-lede">Check the person’s identity and existing access first. Choose Viewer for daily checks. Record the reason for each change without including passwords or sign-in codes.</p>
      {data && <div className="con-member-search">
        <label htmlFor="member-find" className="con-label">Find a member</label>
        <input type="search" id="member-find" className="con-input" placeholder="Name, email or GitHub username" value={search} onChange={e => setSearch(e.target.value)} />
        <button type="button" className="ui-btn ui-btn-secondary" onClick={refresh} disabled={loading || saving}>{loading ? 'Refreshing…' : 'Refresh members'}</button>
      </div>}
      {saving && <p role="status">Checking the change. Wait for confirmation before doing anything else.</p>}
      {review && <Notice tone="bad">{review}</Notice>}
      {data && !current && !loading && <Notice tone="bad">Console cannot check for newer changes. Refresh members. If this continues, ask Engineering to check the Console version.</Notice>}
      {error && data && !loading && !review ? <Notice tone="bad">{expired
        ? 'This member list is out of date. Refresh members and review the account again before making changes.'
        : 'Showing the previous list. Refresh members before changing access. ' + error.message}</Notice> : null}
      {ready && !data.password && !data.github && !data.clor && <Notice>Ask the team responsible for Console access to enable a sign-in method before adding members.</Notice>}
      {error && !data && !loading ? <ListMessage error title="Couldn’t load members" onAction={reload}>{error.message}</ListMessage> : null}
      {ready && receipt ? <Notice tone="ok">{receipt}</Notice> : null}
      {!data && loading ? <ListSkeleton avatar label="Loading members…" /> : null}
      {data && !data.members.length ? <ListMessage empty title="No members yet." /> : null}
      {query && data?.members.length > 0 && <p role="status" className="con-quiet">{matches.length ? `Showing ${matches.length} of ${data.members.length} members` : 'No matching members. Try a different email or name.'}</p>}
      {matches?.length ? (
        <ul className="con-list">
          {matches.map((m) => (
            <li key={m.id} className="con-row con-row--split con-member">
              <span>
                <strong>{m.name}</strong>{m.id === me.id && ' (you)'} <Pill tone={m.active ? 'ok' : 'none'}>{m.active ? ROLE[m.role] : 'Switched off'}</Pill>
                {' '}<Pill tone={m.authenticator ? 'ok' : 'warn'}>{m.authenticator ? 'Authenticator ready' : 'Phone setup needed'}</Pill>
                {m.email && data.password && <span className="con-quiet"> {m.passwordSet ? 'Password set.' : m.setupWaiting ? 'Waiting for them to use their setup code.' : m.bootstrap ? 'No password set.' : 'No password. Use Reset password to issue a setup code.'}</span>}
                <span className="con-quiet"> {[m.email !== m.name && m.email, m.githubLogin && `GitHub ${m.githubLogin}`, m.clorEmail && `CLOR ${m.clorEmail}${m.clorSignedIn ? '' : ' (first sign-in pending)'}`].filter(Boolean).map(info => <React.Fragment key={info}>{info} · </React.Fragment>)}Member since <When at={m.since} />{m.bootstrap ? '. This owner is managed outside this screen. Contact the team responsible for Console access for help.' : ''}</span>
              </span>
              {ready && !m.bootstrap ? (
                <span className="con-row-actions" role="group" aria-label={`Actions for ${m.name}`}>
                  {m.active && m.id !== me.id ? Object.keys(ROLE).filter((r) => r !== m.role).map((r) => <button key={r} type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => setChange({ m, body: { role: r }, title: `Make ${m.name} ${ROLE[r] === 'Owner' || ROLE[r] === 'Engineer' ? 'an' : 'a'} ${ROLE[r]}`, confirm: 'Change role', lede: <><b>Current role ({ROLE[m.role]})</b><br />{CAN[m.role]}<br /><br /><b>New role ({ROLE[r]})</b><br />{CAN[r]}</> })}>Make {ROLE[r]}</button>) : null}
                  {m.email && data.password ? <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => setChange({ m, body: { resetPassword: true }, title: `Reset ${m.name}'s password`, confirm: 'Reset password', lede: 'First confirm their identity through a known staff contact. Their password stops working at once. Share the new setup code privately. They keep their existing authenticator.' })}>Reset password</button> : null}
                  {m.authenticator ? <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => setChange({ m, body: { resetAuthenticator: true }, title: `Reset ${m.name}'s authenticator`, confirm: 'Reset', lede: 'First confirm their identity through a known staff contact. The old phone codes stop working. They need to add CLOR Console to their authenticator app again when they sign in.' })}>Reset authenticator</button> : null}
                  {m.id !== me.id && <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => setChange({ m, body: { active: !m.active }, title: m.active ? `Switch off ${m.name}` : `Switch ${m.name} back on`, confirm: m.active ? 'Switch off' : 'Switch on', danger: m.active, lede: m.active ? 'They lose Console access at once. Hand over any open work first. An owner can switch access on again here.' : `They regain ${ROLE[m.role]} access. ${CAN[m.role]} Confirm that they still need this role.` })}>{m.active ? 'Switch off' : 'Switch on'}</button>}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {adding && !expired && !review ? <AddMember ways={{ password: Boolean(data?.password), github: Boolean(data?.github), clor: Boolean(data?.clor) }} onClose={() => setAdding(false)} onAdd={(m) => {
        const logins = [m.email, m.githubLogin, m.clorEmail].filter(Boolean);
        // A duplicate might be any of several sign-ins. Do not hide the matching account behind an unrelated filter.
        return save(async () => {
          const r = await api.addMember(m);
          checkAddition(r, m);
          setSearch(logins[0]);
          if (r.setupCode) setCode({ who: m.email, code: r.setupCode });
        }, `${logins[0]} was added as ${ROLE[m.role]}.`, logins.length === 1 ? logins[0] : '');
      }} /> : null}
      {change && !expired && !review ? <ReasonDialog title={change.title} lede={change.lede} confirm={change.confirm} danger={change.danger} onClose={() => setChange(null)} onConfirm={(reason) => save(async () => {
        const r = await api.changeMember(change.m.id, { ...change.body, reason, reviewedRevision: change.m.revision });
        if (r?.member?.id !== change.m.id || !Number.isSafeInteger(r.member.revision) || r.member.revision <= change.m.revision ||
          (change.body.resetPassword ? typeof r.setupCode !== 'string' || !r.setupCode || !r.member.setupWaiting || !sameSignIn(r.member.email, change.m.email) : r.setupCode != null)) {
          throw unconfirmed();
        }
        if (r.setupCode) setCode({ who: change.m.email, code: r.setupCode });
      }, 'Change saved for ' + change.m.name + '. Check the current access below.')} /> : null}
      {code ? (
        <Dialog title="Setup code" onClose={() => setCode(null)}>
          <p className="con-lede">Share this once with {code.who} through a private staff channel. It expires in three days. They choose “I have a setup code” in the Console, enter this email and code, then set a password.</p>
          <p><code className="con-key con-key--big">{code.code}</code></p>
          <p className="con-quiet">This is the only time you’ll see this code. If it gets lost, select Reset password to make another.</p>
          <div className="con-dialog-foot"><button type="button" className="ui-btn con-btn-primary" onClick={() => setCode(null)}>Done</button></div>
        </Dialog>
      ) : null}
    </>
  );
}
