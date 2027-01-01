import React from 'react';
import ErrorState from './ErrorState';
import { errorKind } from './errorKind';
import { useOnlineHint } from './useRequest';

function describe(error, online, stale) {
  const kind = errorKind(error);
  if (kind === 'notFound') return ['Page not found', 'Check the address or return home to find the page.'];
  if (kind === 'forbidden') return ['You can’t open this page', 'Ask your company administrator for access.'];
  if (!online) return ['You’re offline', 'Reconnect to the internet, then try again.'];
  if (stale) return ['CLOR has been updated', 'Reload to open the latest version of this page.'];
  if (kind === 'offline') return ['Couldn’t connect to CLOR', 'Check your connection and try again.'];
  if (error?.status >= 500) return ['CLOR couldn’t load this page', 'The server couldn’t complete the request. Try again in a moment.'];
  return ['This screen could not be shown', 'Try opening the screen again or return home to continue working.'];
}

// Only the failing request can identify this incident. A previous error may belong to another company.
export default function PageRecovery({ error, stale = false, onRetry, title, text, action }) {
  const online = useOnlineHint();
  const [heading, message] = describe(error, online, stale);
  const retry = onRetry && !['notFound', 'forbidden'].includes(errorKind(error));
  const home = /^\/ops(\/|$)/.test(window.location.pathname) ? '/ops' : '/';
  return (
    <section className="ui-card mx-auto w-full max-w-lg text-center">
      <ErrorState page error={error} title={title || heading} body={text || message}>
        {retry && (
          <button className="ui-btn ui-btn-primary" type="button" disabled={!online}
            onClick={stale ? () => window.location.reload() : onRetry}>
            {stale && online ? 'Reload' : 'Try again'}
          </button>
        )}
        {window.history.length > 1 && (
          <button className="ui-btn ui-btn-secondary" type="button" onClick={() => window.history.back()}>Go back</button>
        )}
        {action ? (
          <button className="ui-btn ui-btn-secondary" type="button" onClick={action.run}>{action.label}</button>
        ) : (
          <a className="ui-btn ui-btn-secondary" href={home}>Return home</a>
        )}
      </ErrorState>
      {retry && <p className="pb-5 ui-caption">Need help? <a className="underline font-semibold" href="mailto:support@clor.in">support@clor.in</a></p>}
    </section>
  );
}
