import React from 'react';

import CodePrompt from './CodePrompt';
import Gate from './Gate';

export default function SignInCode({ me, onDone, onSignOut }) {
  return (
    <Gate title="Enter your code" subtitle={`Signed in as ${me.name}. Open the authenticator app on your phone to finish signing in.`}>
      <CodePrompt onAccepted={onDone} onSignOut={onSignOut} />
    </Gate>
  );
}
