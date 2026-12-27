import React, { useState } from 'react';

import { api, connectGithubUrl, linkClorUrl } from './api';
import { Notice, PageHead, Pill, useAskCode } from './kit';

/* After connecting or linking, the API sends the browser back with one of these. */
const LINK_NOTE = {
  'code-first': 'Enter an authenticator code first, then try again. Adding a way to sign in needs a fresh code.',
  'other-github': 'That is a different GitHub account from the one linked to you. Sign in to GitHub as your own account and try again.',
  'github-taken': 'That GitHub account already belongs to another member.',
  'other-clor': 'That is a different CLOR login from the one linked to you.',
  'clor-taken': 'That CLOR login already belongs to another member.',
  failed: 'The sign-in was not linked. Start again from this page; if it keeps failing, tell engineering.',
};

const signInMethods = { clor: 'your CLOR staff account', github: 'GitHub', password: 'your Console password' };

function confirmedOptions(me) {
  return Object.hasOwn(signInMethods, me.via)
    && [me.password, me.github, me.clor].every(option => typeof option?.available === 'boolean')
    && (!me.password.available || typeof me.password.set === 'boolean')
    && (!me.github.available || (typeof me.github.connected === 'boolean' && typeof me.github.linked === 'boolean'))
    && (!me.clor.available || typeof me.clor.linked === 'boolean');
}

/*
 * The ways into the Console that are switched on, for the person signed in.
 * Any of them gets you in to read. A change on GitHub (release, roll back, merge) is always made with
 * your own GitHub account, so a CLOR sign-in connects GitHub before it can
 * change anything. Adding a way to sign in asks for a fresh code first.
 */
export default function YourSignIn({ me }) {
  const askCode = useAskCode();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [changed, setChanged] = useState(false);
  const key = new URLSearchParams(window.location.search).get('signin');
  const note = Object.hasOwn(LINK_NOTE, key) ? LINK_NOTE[key] : '';

  if (changed || !confirmedOptions(me)) return <>
    <PageHead title="Your sign-in" />
    <Notice tone="bad">{changed
      ? 'Your sign-in options may have changed. Reload Console and check the linked accounts before trying again.'
      : 'Console could not confirm your sign-in options. Reload before linking an account. If this continues, ask a Console owner to check your access. Keep your codes private.'}</Notice>
    <button type="button" className="ui-btn ui-btn-secondary" onClick={() => window.location.reload()}>Reload sign-in options</button>
  </>;

  /* Ask for a code unless one was entered in the last few minutes, then leave for GitHub or Ops. */
  const leaveFor = (url) => async () => {
    setChecking(true);
    setError('');
    try {
      const fresh = me.steppedUpUntil && me.steppedUpUntil - Date.now() > 30_000;
      if (!fresh) await askCode();
      // A redirect cannot carry the tab's account header. Check again before leaving.
      const current = await api.me();
      const linkingGitHub = url === connectGithubUrl;
      if (!current?.id || current.id !== me.id || current.role !== me.role || !current.authenticator || current.needsCode !== false
        || !confirmedOptions(current) || current.via !== me.via || (linkingGitHub
          ? !current.github.available || current.github.connected || current.github.linked !== me.github.linked || current.github.login !== me.github.login
          : !current.clor.available || current.clor.linked)) {
        setChanged(true);
        return;
      }
      window.location.assign(url);
    } catch (e) {
      setChecking(false);
      if (!e.cancelled) setError(e.message);
    }
  };

  return (
    <>
      <PageHead title="Your sign-in" />
      {note ? <Notice tone="bad">{note}</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {checking && <p role="status">Checking your sign-in before continuing…</p>}
      <p className="con-lede">You signed in with {signInMethods[me.via]}. Only link accounts that belong to you. Linking keeps your current role.</p>
      <ul className="con-list">
        {me.password.available ? (
          <li className="con-row con-row--split">
            <span>
              <strong>Email and password</strong>{' '}
              {me.password.set ? <Pill tone="ok">Set</Pill> : <Pill>Not set</Pill>}
              <span className="con-quiet"> {me.password.email ? `${me.password.email}. ` : ''}{me.password.set ? 'An owner can reset it from Members.' : 'An owner adds your email address in Members and gives you a setup code.'}</span>
            </span>
          </li>
        ) : null}
        {me.github.available ? (
          <li className="con-row con-row--split">
            <span>
              <strong>GitHub</strong>{' '}
              {me.github.connected ? <Pill tone="ok">Connected now</Pill> : me.github.linked ? <Pill tone="warn">Linked, not connected</Pill> : <Pill>Not linked</Pill>}
              <span className="con-quiet"> {me.github.login ? `${me.github.login}. ` : ''}{me.role === 'VIEWER' ? 'Your Viewer access stays read-only when you connect. You can read updates without connecting.' : me.github.connected ? 'Actions you are allowed to take on GitHub are recorded under your name.' : 'Connect your own account to make permitted changes on GitHub. You can read updates without connecting.'}</span>
            </span>
            {!me.github.connected ? <button type="button" className="ui-btn con-btn-primary ui-btn-sm" disabled={checking} onClick={leaveFor(connectGithubUrl)}>Connect GitHub</button> : null}
          </li>
        ) : null}
        {me.clor.available ? (
          <li className="con-row con-row--split">
            <span>
              <strong>CLOR login</strong>{' '}
              {me.clor.linked ? <Pill tone="ok">Linked</Pill> : <Pill>Not linked</Pill>}
              <span className="con-quiet"> {me.clor.email ? `${me.clor.email}. ` : ''}{me.clor.linked ? 'You can sign in with CLOR.' : 'Link it to sign in with your CLOR staff login.'}</span>
            </span>
            {!me.clor.linked ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={checking} onClick={leaveFor(linkClorUrl)}>Link CLOR login</button> : null}
          </li>
        ) : null}
      </ul>
      {!me.github.available ? <p className="con-quiet" style={{ marginTop: 12 }}>GitHub is not connected to the Console yet, so releases and pull requests cannot be read or changed from here.</p> : null}
    </>
  );
}
