import React, { useEffect, useState } from 'react';
import { X } from '@ui/components/ui/lineIcons';
import { companyStart } from '@platform/auth';

/**
 * R10 (plan 2026-12-07-1835): a company started from the sample says so, once,
 * in one line under the bar, with what was copied. Closing it is remembered in
 * this browser for that company; a company not started from a setup shows nothing.
 */
const dismissKey = (orgId) => `clor.startedFrom.closed.${orgId}`;

export function startedFromText(start) {
  const names = (start?.copied || []).map((c) => c.label);
  if (!names.length) return '';
  const from = start.source === 'sample' ? "the sample company's setup" : 'a saved setup';
  return `Started from ${from}: ${names.join(', ')}.`;
}

export default function StartedFromNotice({ orgId }) {
  const [text, setText] = useState('');

  useEffect(() => {
    if (!orgId) return undefined;
    try {
      if (localStorage.getItem(dismissKey(orgId))) return undefined;
    } catch {
      /* no storage: show it */
    }
    let off = false;
    companyStart(orgId)
      .then((r) => { if (!off) setText(startedFromText(r?.start)); })
      .catch(() => { /* the line is a courtesy; no line on a failed read */ });
    return () => { off = true; };
  }, [orgId]);

  if (!text) return null;
  const close = () => {
    try { localStorage.setItem(dismissKey(orgId), '1'); } catch { /* closed for this visit only */ }
    setText('');
  };
  return (
    <div
      role="status"
      className="flex items-center gap-3 px-4 py-1.5 text-sm"
      style={{ backgroundColor: 'rgb(255 255 255)', borderBottom: '1px solid rgb(var(--border))', color: 'rgb(var(--fg-2, var(--fg)))' }}
    >
      <span className="min-w-0 grow">{text}</span>
      <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={close} aria-label="Close this line">
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
