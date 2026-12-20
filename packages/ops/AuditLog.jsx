import { useQueue, useQueueView } from './useQueue';
import React, { useCallback, useEffect, useId, useState } from 'react';

import { notify } from '@ui/components/ui/notify';
import { PageHead } from '../../apps/admin/src/screens/wsKit';
import { Empty, Err, Loading, Pager, when, errorWords } from './kit';
import { opsAccounts, opsAudit, opsAuditExport, opsAuditFilters } from './api';
import { Button } from '@ui/components/ui/Primitives';

/**
 * The audit log (operator console): everything CLOR staff did, newest first,
 * by staff member, action, customer and date, and the same as a CSV file.
 * The record cannot be changed or deleted, by anybody (server trigger).
 */
const cleanFilters = { operatorId: '', action: '', accountId: '', from: '', to: '', page: 0 };

export function AuditLog({ initialAccount = null, initialOperator = '', openCustomer, views }) {
  const [{ f, account }, setView] = useQueueView(views, 'audit', JSON.stringify([initialOperator, initialAccount?.id]), {
    f: { ...cleanFilters, operatorId: initialOperator, accountId: initialAccount?.id || '' }, account: initialAccount,
  });
  const [busy, setBusy] = useState(false);
  const invalid = Boolean(f.from && f.to && f.from > f.to);
  const load = useCallback(() => invalid ? Promise.resolve(null) : opsAudit(f), [invalid, f]);
  const { data: d, error, reload } = useQueue(load, 'load the Staff audit log');
  const { data: choices = { operators: [], actions: [] }, error: filterError, reload: retryFilters } = useQueue(opsAuditFilters, 'load the audit filters');
  const patch = (fields) => setView(v => ({ ...v, f: { ...v.f, page: 0, ...fields } }));
  const set = key => e => patch({ [key]: e.target.value });
  const recent = days => {
    const end = new Date(Date.now() + 330 * 60_000);
    const start = new Date(end.getTime() - (days - 1) * 86_400_000);
    patch({ from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) });
  };

  const download = async () => {
    if (busy || invalid || !d?.events?.length) return;
    setBusy(true);
    try {
      const { page: _page, ...filters } = f;
      const text = await opsAuditExport(filters);
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `clor-audit-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify.success('Downloaded. The download is in the audit log too.');
    } catch (e) {
      notify.error(errorWords(e, 'download the Staff audit log'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead
        title="Staff audit log"
        description="Every change a CLOR staff member made, with who, when, the customer and the reason. Nobody can edit or remove a line."
        actions={
          <Button plain className="ws-btn ws-btn--quiet" loading={busy} disabled={!d?.events?.length} onClick={download}>
            Download CSV
          </Button>
        }
      />
      <div className="ops-inline-actions">
        <button type="button" className="ws-btn ws-btn--quiet" onClick={() => recent(1)}>Today</button>
        <button type="button" className="ws-btn ws-btn--quiet" onClick={() => recent(7)}>Last 7 days</button>
        <button type="button" className="ws-name-link" onClick={() => setView({ f: cleanFilters, account: null })}>Reset filters</button>
        <span className="ws-card-blurb">India dates · CSV times in UTC · Up to 10,000 events</span>
      </div>
      <Err onRetry={retryFilters}>{filterError}</Err>
      <div className="ops-filters" role="search">
        <label className="grid gap-1">
          <span className="text-sm font-semibold">Staff member</span>
          <select className="ui-select" value={f.operatorId} onChange={set('operatorId')}>
            <option value="">Everybody</option>
            {f.operatorId && !choices.operators.some(o => o.id === f.operatorId) && <option value={f.operatorId}>Selected staff member</option>}
            {choices.operators.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-sm font-semibold">What they did</span>
          <select className="ui-select" value={f.action} onChange={set('action')}>
            <option value="">Anything</option>
            {choices.actions.map((a) => (
              <option key={a.action} value={a.action}>{a.label}</option>
            ))}
          </select>
        </label>
        <CustomerPicker value={account} onChange={account => setView({ account, f: { ...f, accountId: account?.id || '', page: 0 } })} />
        <label className="grid gap-1">
          <span className="text-sm font-semibold">From</span>
          <input className="ui-input tabular-nums" type="date" value={f.from} onChange={set('from')} />
        </label>
        <label className="grid gap-1">
          <span className="text-sm font-semibold">To</span>
          <input className="ui-input tabular-nums" type="date" min={f.from} aria-invalid={invalid} value={f.to} onChange={set('to')} />
        </label>
      </div>
      <Err onRetry={reload}>{error}</Err>
      {invalid ? <p role="alert">Choose an end date on or after the start date.</p> : !d ? (
        error ? null : <Loading />
      ) : d.events.length === 0 ? (
        <Empty>Nothing recorded for these filters.</Empty>
      ) : (
        <div className="ws-table-wrap">
          <table className="ws-table ops-stack ops-queue-table">
            <caption className="sr-only">Everything CLOR staff did, newest first</caption>
            <thead>
              <tr>
                <th>When</th>
                <th>Staff member</th>
                <th>What they did</th>
                <th>Customer</th>
                <th>Why, or what changed</th>
              </tr>
            </thead>
            <tbody>
              {d.events.map((e) => (
                <tr key={e.id}>
                  <td className="tabular-nums" data-label="When">{when(e.at)}</td>
                  <td data-label="Staff member">{e.operator?.fullName || e.operator?.email || '—'}</td>
                  <td className="ops-primary" style={{ whiteSpace: 'normal' }}>
                    {e.label}
                    {e.targetUser ? <div className="ws-item-sub">{e.targetUser.email}</div> : null}
                  </td>
                  <td data-label="Customer">
                    {e.targetAccountId ? (
                      <button type="button" className="ws-name-link" onClick={() => openCustomer(e.targetAccountId)}>{e.accountName || 'Customer'}</button>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td data-label="Why" style={{ whiteSpace: 'normal', maxWidth: 420 }}>
                    {e.summary || '—'}
                    {e.details ? <div className="ws-item-sub">{e.details}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d ? <Pager page={f.page} hasMore={d.hasMore} onPage={page => patch({ page })} /> : null}
    </>
  );
}

/**
 * Type part of a customer's name, ID or owner email; pick from what matches. A combobox like the
 * console search: arrows move, Enter picks, Escape or leaving the field closes the list. "No account
 * matches" is said only once the server has answered; a failed search says so.
 */
function CustomerPicker({ value, onChange }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState({ state: 'idle', hits: [] });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const term = q.trim();
  useEffect(() => {
    if (!term) return undefined;
    let live = true;
    const t = setTimeout(() => {
      opsAccounts({ q: term })
        .then((r) => {
          if (!live) return;
          setRes({ state: 'done', hits: (r?.accounts || []).slice(0, 6) });
          setActive(0);
        })
        .catch(() => live && setRes({ state: 'error', hits: [] }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term]);
  const pick = (a) => {
    if (!a) return;
    onChange({ id: a.id, name: a.name });
    setQ('');
    setOpen(false);
    setRes({ state: 'idle', hits: [] });
  };
  const hits = res.state === 'done' ? res.hits : [];
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((n) => Math.min(n + 1, Math.max(hits.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((n) => Math.max(n - 1, 0));
    } else if (e.key === 'Enter') {
      if (open && hits[active]) {
        e.preventDefault();
        pick(hits[active]);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
    }
  };
  if (value) {
    return (
      <div className="grid gap-1">
        <span className="text-sm font-semibold">Customer</span>
        <span className="flex items-center gap-2" style={{ minHeight: 40 }}>
          <span>{value.name}</span>
          <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => onChange(null)}>Clear</button>
        </span>
      </div>
    );
  }
  const showList = open && Boolean(term);
  return (
    <div className="grid gap-1" style={{ position: 'relative' }}>
      <label className="grid gap-1">
        <span className="text-sm font-semibold">Customer</span>
        <input
          className="ui-input"
          value={q}
          placeholder="Any customer"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && hits[active] ? `${listId}-${hits[active].id}` : undefined}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            if (e.target.value.trim() !== term) setRes({ state: 'loading', hits: [] });
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
      </label>
      {showList ? (
        <ul className="ops-picker" id={listId} role="listbox" aria-label="Matching customers">
          {res.state === 'loading' || res.state === 'idle' ? (
            <li className="ops-search-note" role="presentation">Searching…</li>
          ) : res.state === 'error' ? (
            <li className="ops-search-note" role="presentation">The search did not answer. Type again to retry.</li>
          ) : hits.length ? (
            hits.map((a, i) => (
              <li
                key={a.id}
                id={`${listId}-${a.id}`}
                role="option"
                aria-selected={i === active}
                className="ops-search-option"
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(a);
                }}
              >
                <span className="ops-search-title">{a.name}</span>
                {a.code ? <span className="ops-search-sub tabular-nums">{a.code}</span> : null}
              </li>
            ))
          ) : (
            <li className="ops-search-note" role="presentation">No account matches.</li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
