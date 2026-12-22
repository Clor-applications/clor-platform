import React, { useLayoutEffect, useRef } from 'react';
import Gate from './Gate';
import { Notice } from './kit';

const messages = {
  SIGN_IN: ['Your sign-in ended', 'The session expired or someone signed out. Sign in again with your own account.', 'Go to sign-in'],
  NOT_A_MEMBER: ['Console access is unavailable', 'Ask a Console owner to check that your staff account is active. Ops access is separate. If you used the wrong account, open your own browser profile and sign in there.', 'Check access again'],
  SIGN_IN_CODE: ['Finish signing in', 'Your account needs a fresh check. Open Console again and enter the code from your own authenticator app.', 'Continue to sign-in'],
  ENROL: ['Check your authenticator', 'Your phone setup changed. Confirm the reset with a Console owner before setting it up again.', 'Open Console again'],
  ROLE_CHANGED: ['Your Console role changed', 'Reload to see what you can do now. If the change was unexpected, contact a Console owner before continuing.', 'Reload Console'],
  ACCOUNT_CHANGED: ['Another account is signed in', 'Close this tab. Do not enter a code or sign out the other person. Open Console on your own device or switch to your own browser profile. If you did not expect this, tell your shift lead immediately.'],
};

export default function AccessNotice({ reason, signOut }) {
  const [title, message, action] = messages[reason];
  const panel = useRef(null);
  useLayoutEffect(() => {
    document.querySelector('title')?.replaceChildren(title + ' · CLOR Console');
    panel.current?.focus();
  }, [title]);
  return <Gate title={title}>
    <div className="con-access-notice" tabIndex={-1} ref={panel} role="group" aria-label={title}>
      <Notice tone="bad">{message}</Notice>
      <p>This tab has stopped. If you just sent a request, check its status with your team before trying again. Keep passwords and phone codes private.</p>
      {action && <button type="button" className="ui-btn ui-btn-brand" onClick={() => window.location.reload()}>{action}</button>}
      {signOut && ['NOT_A_MEMBER', 'SIGN_IN_CODE', 'ENROL', 'ROLE_CHANGED'].includes(reason) &&
        <button type="button" className="ui-btn ui-btn-secondary" onClick={signOut}>Sign out</button>}
    </div>
  </Gate>;
}
