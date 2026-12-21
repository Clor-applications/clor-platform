import { ROLES, ROLE_LABEL } from './invitationRoles';
import React, { useEffect, useMemo, useState } from 'react';
import { Send } from '@ui/components/ui/lineIcons';
import { createInvitation } from '@platform/admin/account';
import { useFeatures } from '@ui/permissions/useFeatures';
import { listBranches, listRoles } from '@platform/admin/admin';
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
  const { isEnabled } = useFeatures();
  const chooseBranches = isEnabled('branches') && Boolean(tenant?.id) && picked.has(tenant.id);
  const [custom, setCustom] = useState(false);
  const [branches, setBranches] = useState(null);
  const [branchIds, setBranchIds] = useState([]);
  const [retry, setRetry] = useState(0);
  const customBranches = chooseBranches && custom;
  useEffect(() => {
    if (!open || !customBranches) return undefined;
    let live = true;
    setBranches(null);
    setBranchIds([]);
    listBranches(tenant.id).then(result => {
      if (live) setBranches(result.branches.filter(branch => branch.isActive !== false));
    }).catch(() => { if (live) setBranches(false); });
    return () => { live = false; };
  }, [open, customBranches, tenant?.id, retry]);

  const [roles, setRoles] = useState(null);
  const [roleId, setRoleId] = useState('');
  const [roleRetry, setRoleRetry] = useState(0);
  useEffect(() => {
    setRoles(null);
    setRoleId('');
    if (!open || !tenant?.id) return undefined;
    let live = true;
    listRoles(tenant.id)
      .then((r) => live && setRoles(Array.isArray(r?.roles) ? r.roles : []))
      .catch(() => live && setRoles(false));
    return () => { live = false; };
  }, [open, tenant?.id, roleRetry]);

  useEffect(() => {
    if (!open) {
      setCustom(false);
      setEmail('');
      setRole('MEMBER');
      setRoleId('');
      setPicked(new Set(tenant?.id ? [tenant.id] : []));
      setError('');
    }
  }, [open, tenant?.id]);

  const companyNames = accountCompanies.filter((c) => picked.has(c.id)).map((c) => c.name);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const selected = (branches || []).filter(branch => branchIds.includes(branch.id));
  const branchName = branch => branch.branchName || branch.name || branch.branchCode || branch.id;
  const needsBranch = customBranches && !selected.length;
  const chosenRole = picked.has(tenant?.id) && roleId && roles && roles.find(r => r.id === roleId);
  const adminRole = chosenRole?.roleType === 'ADMIN';
  const conflict = customBranches && adminRole;
  const peopleRole = chosenRole?.permissions?.some(p => p.allowed && p.permission?.module === 'PEOPLE');
  const valid = emailOk && picked.size > 0 && !needsBranch && !conflict;
  /* Why Send is off, said beside it rather than left to guess. */
  const sendRule = !emailOk ? 'Enter their email address to send the invitation.' : picked.size === 0 ? 'Pick at least one company to send the invitation.' : conflict ? 'Company administrators can use every branch. Choose another role or clear “Choose specific branches”.' : needsBranch ? 'Select an active branch or use the default.' : '';
  /* Typed into the form: closing it asks before the words are lost. */
  const inviteDirty = Boolean(email.trim()) || role !== 'MEMBER' || Boolean(roleId) || customBranches
    || (tenant?.id ? picked.size !== 1 || !picked.has(tenant.id) : picked.size > 0);

  const send = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      const grants = [...picked].map(orgId => ({
        orgId,
        ...(orgId === tenant?.id && roleId ? { roleIds: [roleId] } : {}),
        ...(orgId === tenant?.id && customBranches ? { branchIds: selected.map(branch => branch.id) } : {}),
      }));
      const r = await createInvitation({ email: email.trim(), accountRole: role, grants });
      if (r?.alreadyPending) {
        onSent(`An invitation for ${email.trim()} is already pending. The original link still works. Use Resend in Invitations if needed.`);
        return;
      }
      if (r?.invitation?.delivery && r.invitation.delivery !== 'sent') {
        onSent('Invitation created for ' + email.trim() + '. Check the email status in Invitations before sending another link.');
        return;
      }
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
        {chooseBranches && (
          <fieldset className="grid gap-2">
            <legend className="text-sm font-semibold">Branch access in {tenant.name}</legend>
            <label>
              <input type="checkbox" checked={custom} onChange={event => setCustom(event.target.checked)} /> Choose specific branches
            </label>
            {!custom ? <span className="ui-caption">The default is the head office or the first active branch.</span>
              : branches === null ? <span role="status">Checking active branches…</span>
              : branches === false ? <div role="alert">Could not check branches. <button type="button" className="ws-link" onClick={() => setRetry(n => n + 1)}>Try again</button></div>
              : !branches.length ? <span role="status">No active branches found.</span>
              : branches.map(branch => <label key={branch.id}>
                <input type="checkbox" checked={branchIds.includes(branch.id)} onChange={() => setBranchIds(ids =>
                  ids.includes(branch.id) ? ids.filter(id => id !== branch.id) : [...ids, branch.id])} /> {branchName(branch)}
                {branch.branchCode && <span className="ui-caption"> · {branch.branchCode}</span>}
              </label>)}
            {picked.size > 1 && <span className="ui-caption">Other companies use their default branch.</span>}
          </fieldset>
        )}
        {roles === false && picked.has(tenant?.id) && <p role="alert" className="text-sm">
          Could not check company roles. Sending now gives no starting app role.{' '}
          <button type="button" className="ws-link" onClick={() => setRoleRetry(n => n + 1)}>Retry roles</button>
        </p>}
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
              {adminRole ? 'This person can administer the entire company, including every branch.' : roleId ? customBranches ? 'This role only applies when working in the selected branches.' : 'This role applies in any branch they can open, including branches added to their access later.' : 'Without a role they can sign in but open no app until somebody gives one.'}
              {picked.size > 1 ? ' A role in another company is given from that company.' : ''}
            </span>
          </div>
        ) : null}
        {peopleRole && !adminRole && <p className="text-sm">
          {chosenRole.ownDocumentsOnly
            ? 'In People, this role covers their own employee record and their reporting team, which may span branches.'
            : 'In People, this role can cover employees across the company. Choosing a branch limits where they work, but does not filter employee records.'}
        </p>}
        {customBranches && role !== 'MEMBER' && <p className="text-sm">The account role applies across the account, even with specific branches selected.</p>}
        {sendRule ? <p id="ws-invite-rule" className="ui-caption">{sendRule}</p> : null}
        <p className="ws-notice" aria-live="polite">{accessPreview({ role, companyNames, companyRole: chosenRole ? { name: chosenRole.name, company: tenant?.name || 'this company' } : null })}
          {customBranches && selected.length > 0 ? ` Branches in ${tenant.name}: ${selected.map(branchName).join(', ')}.` : null}
        </p>
      </form>
    ),
  };
}
