import React, { useEffect, useRef, useState } from 'react';

import { api } from './api';
import CodePrompt from './CodePrompt';
import Gate from './Gate';
import { Loading, Notice } from './kit';

export default function Enrol({ me, onDone, onSignOut }) {
  const [setup, setSetup] = useState(null);
  const [error, setError] = useState(null);
  const [manual, setManual] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  // Creating another setup key invalidates the first QR code. Switching between
  // scanning and manual entry must keep the same key.
  const request = useRef(null);
  useEffect(() => {
    let live = true;
    request.current ??= api.setupAuthenticator();
    request.current.then(value => {
      if (!live) return;
      if (!value?.secret || !value?.qr) setError(new Error('Setup is unavailable. Check your connection and retry.'));
      else setSetup(value);
    }, e => live && setError(e));
    return () => { live = false; };
  }, []);
  const sessionChanged = error?.status === 409 || error?.code === 'SIGN_IN';

  return (
    <Gate title="Set up your authenticator" subtitle={`Signed in as ${me.name}. This phone app gives you a new sign-in code every 30 seconds.`}>
      <div className="space-y-4">
        {!setup && !error && <Loading />}
        {setup && <>
          <details className="con-access-help">
            <summary>What app do I need?</summary>
            <p>An authenticator app makes short codes on your phone. You will use these to confirm it’s you. If you don’t have one, ask a Console owner which app your team uses before you start.</p>
            <p>Use “Scan with phone” if you’re reading this on a computer. Choose “On this phone” if you’re setting up on the same phone.</p>
          </details>
          <div className="con-access-methods" role="group" aria-label="How to add your account">
            <button type="button" aria-pressed={!manual} disabled={imageFailed} onClick={() => setManual(false)}>Scan with phone</button>
            <button type="button" aria-pressed={manual} onClick={() => setManual(true)}>On this phone</button>
          </div>
          {manual ? <div className="con-setup-method">
            {imageFailed && <p role="status">The square could not load. Use the same setup key below.</p>}
            <p>Open your authenticator app and choose <b>Add account</b>, then <b>Enter a setup key</b>. Name it CLOR Console and choose <b>Time based</b> if asked.</p>
            <details className="con-access-help">
              <summary>Show private setup key</summary>
              <code className="con-key con-key--big">{setup.secret}</code>
            </details>
            <p>Enter the key in the app, save the account and come back here.</p>
          </div> : <div className="con-setup-method">
            <p>Open your authenticator app on a second device. Choose <b>Add account</b>, then <b>Scan QR code</b> and point the camera at this square.</p>
            <img className="con-qr" src={setup.qr} width="220" height="220" alt="QR code for your authenticator app"
              onError={() => { setImageFailed(true); setManual(true); }} />
          </div>}
          <p className="ui-caption">Keep the square and setup key private. If this is the wrong account, sign out before adding it.</p>
          <CodePrompt enrol onAccepted={onDone} onSignOut={onSignOut} />
        </>}
        {!setup && <>
          {error && <>
            <Notice tone="bad">{sessionChanged ? 'Your sign-in changed. Reload to continue from the current step.' : error.message}</Notice>
            <button type="button" className="ui-btn ui-btn-secondary w-full" onClick={() => window.location.reload()}>{sessionChanged ? 'Reload Console' : 'Retry setup'}</button>
            {!sessionChanged && <p className="ui-caption">Use the new setup key after retrying. Contact a Console owner if this continues.</p>}
          </>}
          <p className="text-center"><button type="button" className="ui-link" onClick={onSignOut}>Sign out</button></p>
        </>}
      </div>
    </Gate>
  );
}
