import { errorKind } from './errorKind';
import { FeedbackArt } from './FeedbackArt';
import React from 'react';
import { AlertCircle, Clock, Lock, SearchX, WifiOff, RefreshCw } from '@ui/components/ui/lineIcons';

/** Outside Books the owner picked "Try again" (round 12); Books keeps "Retry". */
const defaultRetry = () => (typeof document !== 'undefined' && document.documentElement.dataset.palette === 'indigo' ? 'Retry' : 'Try again');

const COPY = {
  offline: { Icon: WifiOff, title: 'No connection', body: 'Check your connection and try again. Anything you entered is still here.' },
  unavailable: { Icon: AlertCircle, title: 'Something went wrong on our side', body: 'Nothing was changed. Try again in a moment.' },
  signedOut: { Icon: Lock, title: 'You were signed out', body: 'Sign in again to carry on. What you typed is kept on this page.' },
  forbidden: { Icon: Lock, title: 'You don’t have access to this', body: 'Ask an administrator of this company if you need it.' },
  notFound: { Icon: SearchX, title: 'This is no longer here', body: 'It may have been removed, or the link is out of date.' },
  conflict: { Icon: RefreshCw, title: 'Someone else changed this', body: 'Reload to see their changes, then make yours again. Nothing was overwritten.' },
  tooMany: { Icon: Clock, title: 'Too many tries', body: 'Wait a minute, then try again.' },
  failed: { Icon: AlertCircle, title: 'That didn’t work', body: 'Check the details and try again.' },
  slow: { Icon: Clock, title: 'Taking longer than usual', body: 'Still working on it. This can take a few more seconds.' },
};

export default function ErrorState({ kind, error = null, title, body, onRetry = null, retryLabel = null, onCancel = null, onBack = null, compact = false, page = false, children }) {
  const k = kind || errorKind(error) || 'failed';
  const c = COPY[k] || COPY.failed;
  const Icon = c.Icon;
  const message = body ?? c.body;
  const Heading = page ? 'h1' : 'p';
  const ref = error?.requestId;
  const showRef = typeof ref === 'string' && /^[A-Za-z0-9._:-]{1,80}$/.test(ref)
    && (page || k === 'unavailable' || k === 'failed');
  return (
    <div className={`ui-error-state ${compact ? 'is-compact' : ''}`} role={k === 'slow' ? 'status' : 'alert'}>
      {!compact && ['unavailable', 'failed', 'offline', 'notFound'].includes(k) ? (
        <FeedbackArt kind={k === 'notFound' ? 'filtered' : 'error'} />
      ) : (
        <span className="ui-error-state-pic" aria-hidden="true"><Icon size={compact ? 20 : 32} className="ui-error-state-icon" /></span>
      )}
      {page && Number.isInteger(error?.status) && error.status >= 400 && error.status < 600 && (
        <p className="ui-caption">Error {error.status}</p>
      )}
      <Heading className={page ? 'ui-t-page' : 'ui-error-state-title'}>{title || c.title}</Heading>
      {message ? <p className="ui-error-state-body">{message}</p> : null}
      {showRef && <p className="ui-caption max-w-full break-all">Request ID <code>{ref}</code></p>}
      <div className="ui-error-state-actions flex-wrap justify-center">
        {children}
        {onBack && k === 'notFound' ? <button type="button" className="ui-btn ui-btn-secondary" onClick={onBack}>Go back</button> : null}
        {onCancel && k === 'slow' ? <button type="button" className="ui-btn ui-btn-secondary" onClick={onCancel}>Cancel</button> : null}
        {onRetry && !['forbidden', 'notFound', 'slow'].includes(k) ? <button type="button" className="ui-btn ui-btn-primary" onClick={onRetry}>{k === 'conflict' ? 'Reload' : retryLabel || defaultRetry()}</button> : null}
      </div>
    </div>
  );
}
