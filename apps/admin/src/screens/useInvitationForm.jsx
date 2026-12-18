import { ROLES, ROLE_LABEL } from './invitationRoles';
import React, { useEffect, useMemo, useState } from 'react';
import { Send } from '@ui/components/ui/lineIcons';
import { createInvitation } from '@platform/admin/account';
import { listRoles } from '@platform/admin/admin';
import { askDiscard } from './wsKit';
import { errorWords } from '@ui/utils/errorWords';

/** The sentence the inviter reads before sending — the spec's "access preview". */
export function accessPreview({ role, companyNames, companyRole = null }) {
  const where = companyNames.length ? companyNames.join(', ') : 'no company yet';
  const first = `Joins as ${String(ROLE_LABEL[role] || 'Member').toLowerCase()} in ${where}.`;
  /* With a role chosen the sentence says what they can do on day one; without, that somebody still has to give one. */
  return companyRole ? `${first} Works as ${companyRole.name} in ${companyRole.company} from the first sign-in.` : `${first} App access comes from roles.`;
}

export function useInvitationForm({ tenant, companies, open, close, onSent }) {
  const accountCompanies = useMemo(() => (companies.length ? companies : tenant ? [tenant] : []), [companies, tenant]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('MEMBER');
  const [picked, setPicked] = useState(() => new Set(tenant?.id ? [tenant.id] : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /*
   * The role they start with in the company being worked in. Without one the person joined able to
   * open nothing, and an administrator then had to find them in Members to give them a role.
   * Roles belong to a company and are read for the open one only, so the choice is offered for it;
   * a role in another company is given from that company. null: not read, or not this person's to give.
   */
  const [roles, setRoles] = useState(null);
  const [roleId, setRoleId] = useState('');
  useEffect(() => {
    if (!open || roles || !tenant?.id) return;
    listRoles(tenant.id)
      .then((r) => setRoles(Array.isArray(r?.roles) ? r.roles : []))
      .catch(() => setRoles([]));
  }, [open, roles, tenant?.id]);

  useEffect(() => {
    if (!open) {
      setEmail('');
      setRole('MEMBER');
      setRoleId('');
      setPicked(new Set(tenant?.id ? [tenant.id] : []));
      setError('');
    }
  }, [open, tenant?.id]);

  const companyNames = accountCompanies.filter((c) => picked.has(c.id)).map((c) => c.name);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const valid = emailOk && picked.size > 0;
  /* Why Send is off, said beside it rather than left to guess. */
  const sendRule = !emailOk ? 'Enter their email address to send the invitation.' : picked.size === 0 ? 'Pick at least one company to send the invitation.' : '';
  /* Typed into the form: closing it asks before the words are lost. */
  const inviteDirty = Boolean(email.trim()) || role !== 'MEMBER' || Boolean(roleId)
    || (tenant?.id ? picked.size !== 1 || !picked.has(tenant.id) : picked.size > 0);

  const send = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await createInvitation({ email: email.trim(), accountRole: role, grants: [...picked].map((orgId) => ({ orgId, ...(orgId === tenant?.id && roleId ? { roleIds: [roleId] } : {}) })) });
      onSent(r?.seatWarning ? `Invitation sent to ${email.trim()}. Note: ${r.seatWarning}` : `Invitation sent to ${email.trim()}.`);
    } catch (err) {
      setError(errorWords(err, 'send the invitation'));
    } finally {
      setBusy(false);
    }
  };

  return {
    dirty: inviteDirty && !busy,
    busy,
    actions: (
      <>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={async () => { if (await askDiscard(inviteDirty)) close(); }}>Cancel</button>
        <button type="submit" form="ws-invite" className="ws-btn ws-btn--primary" disabled={!valid || busy} aria-describedby={sendRule ? 'ws-invite-rule' : undefined}>
          <Send size={16} aria-hidden="true" /> {busy ? 'Sending…' : 'Send invitation'}
        </button>
      </>
    ),
    body: (
      <form id="ws-invite" className="grid gap-5" onSubmit={send}>
        {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}
        <label className="grid">
          <span>Email address</span>
          <input className="ui-input" type="email" autoComplete="off" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.in" required />
        </label>
        <div className="grid">
          <label htmlFor="ws-invite-role" className="text-sm">Account role</label>
          <select id="ws-invite-role" className="ui-select" value={role} onChange={(e) => setRole(e.target.value)} aria-describedby="ws-invite-role-help">
            {ROLES.map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <span id="ws-invite-role-help" className="ui-caption">{ROLES.find(([k]) => k === role)?.[2]}</span>
        </div>
        <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold" style={{ marginBottom: 6 }}>Companies</legend>
          {accountCompanies.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={picked.has(c.id)}
                onChange={() => setPicked((s) => {
                  const n = new Set(s);
                  if (n.has(c.id)) n.delete(c.id);
                  else n.add(c.id);
                  return n;
                })}
              />
              {c.name}
            </label>
          ))}
        </fieldset>
        {roles?.length && tenant?.id && picked.has(tenant.id) ? (
          <div className="grid">
            <label htmlFor="ws-invite-company-role" className="text-sm">Role in {tenant.name}</label>
            <select id="ws-invite-company-role" className="ui-select" value={roleId} onChange={(e) => setRoleId(e.target.value)} aria-describedby="ws-invite-company-role-help">
              <option value="">No role yet</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <span id="ws-invite-company-role-help" className="ui-caption">
              {roleId ? 'The role decides which apps and screens they can open.' : 'Without a role they can sign in but open no app until somebody gives one.'}
              {picked.size > 1 ? ' A role in another company is given from that company.' : ''}
            </span>
          </div>
        ) : null}
        {sendRule ? <p id="ws-invite-rule" className="ui-caption">{sendRule}</p> : null}
        <p className="ws-notice" aria-live="polite">{accessPreview({ role, companyNames, companyRole: roleId && picked.has(tenant?.id) ? { name: roles?.find((r) => r.id === roleId)?.name || 'the chosen role', company: tenant?.name || 'this company' } : null })}</p>
      </form>
    ),
  };
}
