import React, { useEffect, useState } from 'react';

import { acceptInvitationNew, acceptInvitationSignedIn, previewInvitation } from '@platform/admin/account';
import AuthLayout from './AuthLayout';
import SecondStep from './SecondStep';
import { useSession } from './session';
import { withOrgPath } from './orgUrl';
import { Button } from '@ui/components/ui/Primitives';

/**
 * The invited person's door (Workspace W-3): app.clor.in/invite?token=...
 *
 * Shows who invited them and to what, then one of three things:
 *  - no CLOR login for that address yet: their name and a password they
 *    choose, and they are in;
 *  - a login exists and they are signed in as that address: accept;
 *  - a login exists and they are not (or are someone else): sign in with
 *    that address first.
 * The token stays in this page; the server checks everything again.
 */
const ROLE = { ADMIN: 'an administrator', BILLING_ADMIN: 'a billing administrator', MEMBER: 'a member' };

function InvitationAccess({ access }) {
  if (!access?.length) return null;
  return (
    <section aria-label="Your access" className="mb-4 grid gap-2 text-sm" style={{ overflowWrap: 'anywhere' }}>
      {access.map((item, index) => (
        <div key={index}>
          <strong>{item.company}</strong>
          <p>{item.allBranches ? 'All branches' : item.branches.length ? `${item.branchRoles ? 'Work in' : 'Start in'} ${item.branches.join(', ')}` : 'Ask your administrator to assign a branch.'}</p>
          <p>{item.roles.length ? `Your role is ${item.roles.join(', ')}.` : 'Ask your administrator for an app role before you start work.'}</p>
          {item.branchRoles && <p>This role applies in the listed branches. The records you can see depend on the app and your role.</p>}
        </div>
      ))}
      <p className="ui-caption">If these details look wrong, check with the person who invited you before joining.</p>
    </section>
  );
}

export default function InviteAccept({ token, onHome, onSignIn }) {
  const { user, signIn, signOut } = useSession();
  const [invite, setInvite] = useState(null);
  const [failure, setFailure] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /* Their login has two-step sign-in on: the code is asked here, then the invitation is accepted. */
  const [challenge, setChallenge] = useState(null);

  useEffect(() => {
    previewInvitation(token)
      .then(setInvite)
      .catch((e) => setFailure(String(e?.message || 'This invitation link is not valid.')));
  }, [token]);

  // Start with the apps available to this member in the invited company.
  const done = result => window.location.replace(withOrgPath('/', result?.companyCode) + '?app=admin&open=apps');
  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(String(e?.message || 'That did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (failure) {
    return (
      <AuthLayout scene="invite" title="This invitation can’t be used" subtitle={failure} onHome={onHome}>
        <button type="button" className="ui-btn ui-btn-secondary w-full" onClick={onSignIn}>
          Go to sign in
        </button>
      </AuthLayout>
    );
  }
  if (!invite) {
    return (
      <AuthLayout scene="invite" title="Opening your invitation…" onHome={onHome}>
        <p className="ui-caption" role="status">
          Checking the link.
        </p>
      </AuthLayout>
    );
  }

  const where = invite.companies?.length ? ` (${invite.companies.join(', ')})` : '';
  const subtitle = invite.access?.length
    ? `${invite.invitedBy || 'Your administrator'} invited you to join as ${ROLE[invite.accountRole] || 'a member'}.`
    : `${invite.invitedBy || 'Someone'} invited ${invite.email} to join ${invite.accountName}${where} as ${ROLE[invite.accountRole] || 'a member'}.`;
  const signedInAsInvited = user && String(user.email || '').toLowerCase() === String(invite.email).toLowerCase();

  if (user && !signedInAsInvited) {
    return (
      <AuthLayout scene="invite" title="Accept your invitation" subtitle={subtitle} onHome={onHome}>
        <p className="text-sm">
          You are signed in as {user.email}. This invitation is for {invite.email}. Sign out, then open the link again.
        </p>
        <button type="button" className="ui-btn ui-btn-secondary w-full mt-4" onClick={() => signOut()}>
          Sign out
        </button>
      </AuthLayout>
    );
  }

  if (challenge && !user) {
    return (
      <SecondStep
        challenge={challenge.challenge}
        methods={challenge.methods}
        phone={challenge.phone}
        submitLabel="Sign in and join"
        frame={(p) => <AuthLayout scene="invite" onHome={onHome} {...p} />}
        onSignedIn={() => run(async () => { done(await acceptInvitationSignedIn(token)); })}
        onExpired={(message) => {
          setChallenge(null);
          setPassword('');
          setError(message || 'That took too long. Enter your password again.');
        }}
        onCancel={() => {
          setChallenge(null);
          setPassword('');
          setError('');
        }}
      />
    );
  }

  if (signedInAsInvited) {
    return (
      <AuthLayout scene="invite" title="Accept your invitation" subtitle={subtitle} onHome={onHome}>
        {invite.access?.length > 0 && <p className="mb-3 text-sm">Joining with {invite.email}</p>}
        <InvitationAccess access={invite.access} />
        <Button variant="primary" className="w-full" loading={busy} onClick={() => run(async () => { done(await acceptInvitationSignedIn(token)); })}>
          {`Join ${invite.accountName}`}
        </Button>
        {error ? <p role="alert" className="mt-3 text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
      </AuthLayout>
    );
  }

  /* Not signed in. */
  return (
    <AuthLayout scene="invite" title="Accept your invitation" subtitle={subtitle} onHome={onHome}>
      <InvitationAccess access={invite.access} />
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            if (invite.hasLogin) {
              const r = await signIn({ email: invite.email, password });
              if (r?.twoFactorRequired) return setChallenge(r);
              done(await acceptInvitationSignedIn(token));
            } else {
              const result = await acceptInvitationNew(token, name.trim(), password);
              await signIn({ email: invite.email, password });
              done(result);
            }
          });
        }}
      >
        <label className="grid gap-1">
          <span className="text-sm font-semibold">Email</span>
          <input className="ui-input" value={invite.email} readOnly autoComplete="username" />
        </label>
        {invite.hasLogin ? null : (
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Your name</span>
            <input className="ui-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required minLength={2} />
          </label>
        )}
        <div className="grid gap-1">
          <label htmlFor="invite-password" className="text-sm font-semibold">{invite.hasLogin ? 'Your password' : 'Choose a password'}</label>
          <input
            id="invite-password"
            aria-describedby={invite.hasLogin ? undefined : 'invite-password-help'}
            className="ui-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={invite.hasLogin ? 'current-password' : 'new-password'}
            required
            minLength={8}
          />
          {invite.hasLogin ? null : <span id="invite-password-help" className="ui-caption">At least 8 characters, and not a common one.</span>}
        </div>
        <Button variant="primary" className="w-full" loading={busy} type="submit">
          {invite.hasLogin ? 'Sign in and join' : 'Create my account and join'}
        </Button>
        {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
      </form>
    </AuthLayout>
  );
}
