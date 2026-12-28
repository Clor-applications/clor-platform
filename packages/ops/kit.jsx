import { countsChanged } from './opsTools';
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { PageHead, tabKeys, WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { ListMessage, ListSkeleton } from '@ui/components/ui/ListFeedback';
import Modal from '@ui/components/ui/Modal';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';


/**
 * Small pieces every operator screen shares: dates in Indian English, the
 * role names staff read, a plain error line, tabs, and the one way any change
 * is confirmed — a dialog (a side panel when it carries fields) that says what will happen and asks why.
 */

/** An error line. With `onRetry` (a load that failed) it carries a Try again button, so a failure never looks like an empty list. */
export const Err = ({ children, onRetry = null }) => {
  if (!children) return null;
  if (!onRetry) return <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{children}</p>;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3">
      <p className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{children}</p>
      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={onRetry}>Try again</button>
    </div>
  );
};
export const Loading = ({ label = 'Loading…' }) => <ListSkeleton rows={2} label={label} />;

/** Keep the page identity visible while its first request is pending or needs a retry. */
export function PageFeedback({ title, error, onRetry }) {
  return (
    <>
      <PageHead title={title} />
      {error ? <ListMessage error onAction={onRetry}>{error}</ListMessage>
        : <ListSkeleton label={`Loading ${title.toLowerCase()}…`} />}
    </>
  );
}

/**
 * While a request runs, its dialog stays open: Escape and the close button do nothing until it answers,
 * so nobody closes a confirm believing they stopped a change that is still going through.
 * Render it inside the dialog: a child's effect runs before its parent's, so this listener is in place
 * before the dialog's own and can stop the key first.
 */
export function HoldOpen({ active }) {
  const on = useRef(active);
  const mark = useRef(null);
  useEffect(() => { on.current = active; }, [active]);
  useEffect(() => {
    const stop = (e) => { e.stopImmediatePropagation(); e.stopPropagation(); e.preventDefault(); };
    /* Only this dialog's own keys and close button: the authenticator code prompt raised on top
       of it during the request keeps its Escape. */
    const mine = (target) => {
      const box = mark.current?.closest?.('[role="dialog"]');
      return Boolean(box) && (box.contains(target) || target === document.body || target === document.documentElement);
    };
    const key = (e) => { if (on.current && e.key === 'Escape' && mine(e.target)) stop(e); };
    const click = (e) => {
      if (!on.current) return;
      const b = e.target?.closest?.('button[aria-label="Close"]');
      if (b && mine(b)) stop(e);
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('click', click, true);
    };
  }, []);
  return <span ref={mark} hidden />;
}

/**
 * Every problem with a form at once, above its fields. It takes the focus when it appears, so the
 * keyboard and a screen reader land on it; each line names the field. `errors`: { field: message }.
 */
export function ErrorSummary({ errors, label = 'Fix these first' }) {
  const box = useRef(null);
  const list = Object.entries(errors || {}).filter(([, m]) => m);
  const sig = list.map(([k, m]) => `${k}:${m}`).join('|');
  useEffect(() => {
    if (sig) box.current?.focus();
  }, [sig]);
  if (!list.length) return null;
  return (
    <div ref={box} tabIndex={-1} role="alert" className="ws-notice" style={{ color: 'rgb(var(--ws-danger))' }}>
      <p className="text-sm font-semibold">{label}</p>
      <ul className="text-sm" style={{ listStyle: 'disc', paddingInlineStart: 18 }}>
        {list.map(([k, m]) => <li key={k}>{m}</li>)}
      </ul>
    </div>
  );
}

/** The error line under a field, with the id fieldErr points at. */
export const FieldMsg = ({ errors, k, idBase = 'f' }) =>
  errors?.[k] ? <span id={`${idBase}-${k}-err`} className="text-xs" style={{ color: 'rgb(var(--ws-danger))' }}>{errors[k]}</span> : null;

export const Empty = ({ children }) => (
  <div className="ws-empty">
    <p>{children}</p>
  </div>
);

/** A row of tabs; the panel underneath is the caller's. */
export function Tabs({ label, tabs, value, onChange }) {
  const tabId = (key) => `tab-${key}`;
  const keys = tabs.map(([key]) => key);
  const active = keys.includes(value) ? value : keys[0];
  return (
    <div className="ws-tabs" role="tablist" aria-label={label} onKeyDown={tabKeys(keys, active, onChange, tabId)}>
      {tabs.map(([k, name]) => (
        <button key={k} type="button" role="tab" id={tabId(k)} tabIndex={active === k ? 0 : -1} aria-selected={value === k} className="ws-tab" onClick={() => onChange(k)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/**
 * Confirm a change: what will happen, a reason for the record, and the
 * button. The server asks for an authenticator code on the way (step-up).
 * `onConfirm(reason)` does the work; a thrown error is shown in the panel.
 * `what` says the consequence in full: the amount, the customer, how many, live or test.
 * `dirty`: fields of its own hold edits, so closing asks first.
 */
export function ReasonDrawer({ open, title, what, confirmLabel, cancelLabel = 'Cancel', tone = 'primary', onClose, onConfirm, children, ready = true, expired = false, reasonOptional = false, hideReason = false, dirty = false, modal = !children, wide = false }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);
  const hintId = useId();
  // Clear the previous decision before the field is available for typing.
  useLayoutEffect(() => {
    if (open) {
      setReason('');
      setError('');
      setTried(false);
    }
  }, [open]);
  const okReason = reasonOptional || reason.trim().length >= 3;
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!ready) return;
    if (!okReason) {
      setTried(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onConfirm(reason.trim());
      countsChanged();
    } catch (err) {
      setError(errorWords(err, 'make the change'));
    } finally {
      setBusy(false);
    }
  };
  /* Cancel, Escape and the close button wait while the request runs (HoldOpen). */
  const close = () => { if (!busy) onClose?.(); };
  const actions = (
    <>
      <button type="button" className="ws-btn ws-btn--quiet" onClick={close} disabled={busy}>{cancelLabel}</button>
      <Button plain className={tone === 'danger' ? 'ws-btn ws-btn--danger' : 'ws-btn ws-btn--primary'} loading={busy} disabled={!okReason || !ready} type="submit" form="ops-reason">
        {confirmLabel}
      </Button>
    </>
  );
  const hintBad = tried && !okReason;
  const form = (
      <form id="ops-reason" className="grid gap-5" onSubmit={submit}>
        <HoldOpen active={busy} />
        {what ? <p className="ws-notice">{what}</p> : null}
        {children}
        {(!reasonOptional || !hideReason) && <div className="grid gap-1">
          <label htmlFor={`${hintId}-why`} className="text-sm font-semibold">Why</label>
          <textarea
            id={`${hintId}-why`}
            className="ui-input"
            rows={3}
            value={reason}
            readOnly={expired}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() => reason && setTried(true)}
            placeholder="One sentence, for the Staff audit log"
            aria-describedby={hintId}
            aria-invalid={hintBad || undefined}
          />
          <span id={hintId} className="text-xs" style={{ color: hintBad ? 'rgb(var(--ws-danger))' : 'rgb(var(--fg-muted))' }}>
            {reasonOptional ? 'Optional' : 'Reason required (3+ characters)'}
          </span>
        </div>}
        {!expired && <p className="ws-card-blurb">You will be asked for a code from your authenticator app. The change goes in the Staff audit log{reasonOptional ? '' : ' with your reason'}.</p>}
        <Err>{error}</Err>
      </form>
  );
  /* A confirmation is a 420px dialog (DESIGN.md "Dialogs"); only one that carries fields of its own
     (children: a date, an amount, a choice) keeps the side panel, where a form belongs. `modal` keeps
     a confirmation that only shows things (a list of price changes) a dialog; `wide` gives it room. */
  if (modal) {
    return open ? (
      <Modal title={title} onClose={close} showCloseIcon={!busy} busy={busy} dirty={dirty} maxWidthClass={wide ? 'max-w-[640px]' : 'max-w-[420px]'} footer={<div className="flex justify-end gap-2">{actions}</div>}>
        {form}
      </Modal>
    ) : null;
  }
  return (
    <WsDrawer open={open} onClose={close} title={title} actions={actions} dirty={busy || dirty}>
      {form}
    </WsDrawer>
  );
}

/** Previous / Next under a long list. */
export function Pager({ page, pages, hasMore, onPage }) {
  const more = hasMore ?? page + 1 < pages;
  if (page === 0 && !more) return null;
  return (
    <nav className="flex items-center gap-2" aria-label="Pages">
      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button>
      {pages ? <span className="ws-head-meta">Page {page + 1} of {pages}</span> : null}
      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={!more} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}
