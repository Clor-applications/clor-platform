import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, Search } from '@ui/components/ui/lineIcons';
import { emoji } from '@ui/components/ui/emoji';

import { exportRows } from '@ui/components/ListToolbar';
import { accountAudit } from '@platform/admin/account';
import { enumWords, errorWords } from '@ui/utils/errorWords';
import { Avatar, Empty, FilterSelect, LoadError, Loading, PageHead, StatusPill } from './wsKit';
import './workspace.css';
import './ws-security.css';
import { Button } from '@ui/components/ui/Primitives';

/* The colour icon an empty list shows: the one its menu item wears. */
const EMPTY_ICON = emoji('scroll');

/**
 * Workspace → Security → Audit log (W-7.2; R&D WS-13): what was done to the
 * account itself — account roles, invitations, suspensions, removals — and
 * every account-level change that was refused. The company's own audit trail
 * (documents, settings) stays under Audit trail; this is the level above it.
 * Newest first; the server scopes it to this account and its administrators.
 */
export const ACTION_WORDS = {
  ACCOUNT_ROLE_CHANGE: 'Account role changed',
  INVITATION_SENT: 'Invitation sent',
  INVITATION_RESENT: 'Invitation sent again',
  INVITATION_REVOKED: 'Invitation withdrawn',
  INVITATION_ACCEPTED: 'Invitation accepted',
  MEMBER_SUSPENDED: 'Suspended in the account',
  MEMBER_REINSTATED: 'Reinstated in the account',
  MEMBER_REMOVED_FROM_COMPANY: 'Removed from a company',
  MEMBER_SIGNED_OUT: 'Signed out everywhere',
  ACCOUNT_RENAMED: 'Account renamed',
  ACCESS_DENIED: 'Refused: needs an account role',
};
const when = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** "Today 10:14", "Yesterday 17:02", else "12 Nov 18:30": the design's short when. */
export const shortWhen = (d) => {
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  const time = t.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (isoDay(t) === isoDay(today)) return `Today ${time}`;
  if (isoDay(t) === isoDay(yesterday)) return `Yesterday ${time}`;
  return `${t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', ...(t.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })} ${time}`;
};

/** The date filter as the design draws it: a few spans, and your own dates. Sets `from`/`to` (yyyy-mm-dd). */
export const DATE_SPANS = [
  ['', 'Any time'],
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
  ['custom', 'Choose dates'],
];
export const spanFrom = (span) => (/^\d+$/.test(span) ? isoDay(new Date(Date.now() - (Number(span) - 1) * 86_400_000)) : '');

export function DateFilter({ span, from, to, onSpan, onFrom, onTo }) {
  return (
    <>
      <FilterSelect label="Date" value={span} options={DATE_SPANS} onChange={onSpan} />
      {span === 'custom' ? (
        <>
          <label className="ws-audit-date"><span>From</span><input type="date" className="ui-input" value={from} onChange={onFrom} /></label>
          <label className="ws-audit-date"><span>To</span><input type="date" className="ui-input" value={to} onChange={onTo} /></label>
        </>
      ) : null}
    </>
  );
}

/* The metadata keys a person can read, in words; anything else stays out of the page. */
const META_LABELS = { orgName: 'Company', companyName: 'Company', company: 'Company', email: 'Email', role: 'Role', roleName: 'Role', from: 'From', to: 'To', previousRole: 'Was', newRole: 'Now', name: 'Name', reason: 'Reason', app: 'App', plan: 'Plan' };
export const metaRows = (meta) => {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return [];
  const seen = new Set();
  return Object.entries(meta)
    .filter(([k, v]) => META_LABELS[k] && (typeof v === 'string' || typeof v === 'number') && String(v).trim())
    .map(([k, v]) => [META_LABELS[k], /^[A-Z][A-Z0-9_]+$/.test(String(v)) ? enumWords(v) : String(v)])
    .filter(([label, v]) => !seen.has(`${label}:${v}`) && seen.add(`${label}:${v}`));
};
export const actionText = (a) => ACTION_WORDS[a] || (a ? enumWords(a) : 'Made a change');

const scopeOf = (e) => e?.metadata?.orgName || e?.metadata?.companyName || e?.metadata?.company || 'Admin center';
const detailOf = (e) => [e.targetName, e.message && e.message !== ACTION_WORDS[e.action] ? e.message : ''].filter(Boolean).join(' · ') || '—';
const INITIAL_FILTERS = { action: '', result: '', from: '', to: '', actor: '' };

export default function AccountActivity() {
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [span, setSpan] = useState('');
  const [q, setQ] = useState('');
  const [events, setEvents] = useState(null);
  const [next, setNext] = useState(null);
  const [error, setError] = useState('');
  const [lastRead, setLastRead] = useState(null);
  /* "Show older" is out: the button waits, so the same page is not asked for twice. */
  const [older, setOlder] = useState(false);
  /* Search filters what is loaded, 250ms after the last key (PlanChange's pattern), not on every key. */
  const [needle, setNeedle] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setNeedle(q.trim().toLowerCase()), 250);
    return () => clearTimeout(t);
  }, [q]);
  /* Each new filter set numbers its request; a reply to an older one is dropped, so a slow answer never overwrites a newer list. */
  const seq = useRef(0);
  const [open, setOpen] = useState('');
  /* People seen so far, for the Person filter: the server filters on the one chosen. */
  const [people, setPeople] = useState([]);

  const load = useCallback((f, cursor) => {
    const mine = cursor ? seq.current : ++seq.current;
    accountAudit({ ...f, cursor: cursor || '' })
      .then((r) => {
        if (mine !== seq.current) return;
        /* An older page is appended; an event already shown is not shown twice. */
        setEvents((prev) => {
          if (!cursor) return r?.events || [];
          const seen = new Set((prev || []).map((e) => e.id));
          return [...(prev || []), ...(r?.events || []).filter((e) => !seen.has(e.id))];
        });
        setPeople((prev) => {
          const m = new Map(prev.map((p) => [p.id, p.name]));
          for (const e of r?.events || []) if (e.actor?.id && !m.has(e.actor.id)) m.set(e.actor.id, e.actor.name || 'Someone');
          return [...m.entries()].map(([id, name]) => ({ id, name }));
        });
        setNext(r?.next || null);
        setError('');
        if (!cursor) setLastRead({ filters: f, error: '' });
        setOlder(false);
      })
      .catch((e) => {
        if (mine !== seq.current) return;
        setOlder(false);
        if (cursor) setError(errorWords(e, 'load older events'));
        else {
          setError('');
          setLastRead({ filters: f, error: errorWords(e, 'load the audit log') });
        }
      });
  }, []);
  useEffect(() => load(filters), [filters, load]);
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const pick = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }));
  const chooseSpan = (v) => {
    setSpan(v);
    if (v !== 'custom') setFilters((f) => ({ ...f, from: spanFrom(v), to: '' }));
  };

  /* Search reads what is loaded: the server filters by kind, result, person and dates. */
  const shown = useMemo(() => {
    if (!events || !needle) return events;
    return events.filter((e) => [actionText(e.action), e.actor?.name, e.targetName, e.message, scopeOf(e)].join(' ').toLowerCase().includes(needle));
  }, [events, needle]);
  const filtered = Boolean(filters.action || filters.result || filters.from || filters.to || filters.actor || q);
  const refreshing = lastRead?.filters !== filters;
  const loadError = refreshing ? '' : lastRead.error;
  const clearFilters = () => {
    setFilters(INITIAL_FILTERS);
    setSpan('');
    setQ('');
    setNeedle('');
  };
  const showOlder = () => {
    if (older || refreshing) return;
    setError('');
    setOlder(true);
    load(filters, next);
  };
  const retry = () => {
    setLastRead(null);
    load(filters);
  };

  const download = () =>
    exportRows({
      fileName: 'Audit log',
      label: 'events',
      columns: [
        { key: 'when', label: 'When' },
        { key: 'who', label: 'Who' },
        { key: 'action', label: 'Action' },
        { key: 'result', label: 'Result' },
        { key: 'detail', label: 'Detail' },
        { key: 'scope', label: 'Scope' },
      ],
      rows: (shown || []).map((e) => ({
        when: when(e.at),
        who: e.actor?.name || 'Someone',
        action: actionText(e.action),
        result: e.result === 'DENIED' ? 'Refused' : 'Done',
        detail: detailOf(e),
        scope: scopeOf(e),
      })),
    });

  return (
    <div className="ws ws-audit-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Security', 'Audit log']}
          scope="account"
          title="Audit log"
          description="Changes to members, roles, plan and security, and every change that was refused. Each app also keeps its own detailed log under Activity."
          actions={
            <button type="button" className="ws-btn ws-btn--quiet" onClick={download} disabled={!shown?.length || refreshing || Boolean(loadError) || needle !== q.trim().toLowerCase()}>
              <Download size={16} aria-hidden="true" /> Export
            </button>
          }
        />

        <div className="ws-board-card">
          <div className="ws-filters ws-audit-filters" role="search" aria-label="Audit log filters">
            <label className="ws-search">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Search loaded events</span>
              <input type="search" className="ui-input" placeholder="Search loaded events" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            {/* Menus, not native selects (owner, 19 Nov 2026). */}
            <FilterSelect label="Person" value={filters.actor} onChange={pick('actor')} options={[['', 'Anyone'], ...people.map((p) => [p.id, p.name])]} />
            <FilterSelect label="Action" ariaLabel="What happened" value={filters.action} onChange={pick('action')} width="16rem" options={[['', 'All'], ...Object.entries(ACTION_WORDS)]} />
            <FilterSelect label="Result" value={filters.result} onChange={pick('result')} width="12rem" options={[['', 'Done or refused'], ['OK', 'Done'], ['DENIED', 'Refused']]} />
            <DateFilter span={span} from={filters.from} to={filters.to} onSpan={chooseSpan} onFrom={set('from')} onTo={set('to')} />
            {filtered && shown?.length ? <button type="button" className="ws-link" onClick={clearFilters}>Clear filters</button> : null}
          </div>

          {error && !refreshing ? <LoadError onRetry={showOlder}>{error}</LoadError> : null}
          {loadError ? <LoadError onRetry={retry}>{loadError}{shown?.length ? ' Showing the previous results.' : ''}</LoadError> : null}
          {refreshing && shown?.length ? <p className="ws-head-meta" role="status">Updating audit log…</p> : null}

          {shown === null ? (
            loadError ? null : <Loading shape="rows" label="Loading the audit log…" />
          ) : shown.length === 0 ? (
            loadError ? null : refreshing ? <Loading shape="rows" label="Loading the audit log…" /> : (
              <Empty icon={EMPTY_ICON} compact action={filtered ? { label: 'Clear filters', onClick: clearFilters } : null}>Nothing here{filtered ? ' for these filters' : ' yet'}.</Empty>
            )
          ) : (
            <div className="ws-table-wrap">
              <table className="ws-table ws-sec-table ws-audit-table ws-audit-account-table" aria-label="Audit log, newest first">
                <thead>
                  <tr>
                    <th scope="col" className="ws-audit-wide">When</th>
                    <th scope="col" className="ws-audit-wide">Who</th>
                    <th scope="col">Event</th>
                    <th scope="col" className="ws-audit-wide">Detail</th>
                    <th scope="col" className="ws-audit-wide">Scope</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((e) => (
                    <React.Fragment key={e.id}>
                      <tr data-selected={open === e.id || undefined}>
                        <td className="ws-sec-when ws-audit-wide">
                          <time dateTime={e.at} title={when(e.at)}>{shortWhen(e.at)}</time>
                        </td>
                        <td className="ws-audit-wide">
                          <span className="ws-sec-who">
                            <Avatar name={e.actor?.name || 'Someone'} />
                            <strong>{e.actor?.name || 'Someone'}</strong>
                          </span>
                        </td>
                        <td>
                          <span className="ws-sec-action">
                            <button type="button" className="ws-audit-event" aria-expanded={open === e.id} aria-controls={open === e.id ? `ws-event-${e.id}` : undefined} onClick={() => setOpen(open === e.id ? '' : e.id)}>
                              <span>{actionText(e.action)}</span><ChevronDown size={16} aria-hidden="true" />
                            </button>
                            {e.result === 'DENIED' ? <StatusPill tone="danger">Refused</StatusPill> : null}
                          </span>
                          <div className="ws-audit-compact">
                            <p>By {e.actor?.name || 'Someone'} · <time dateTime={e.at} title={when(e.at)}>{shortWhen(e.at)}</time></p>
                            <p>{scopeOf(e)}</p>
                            {detailOf(e) !== '—' ? <p>{detailOf(e)}</p> : null}
                          </div>
                        </td>
                        <td className="ws-sec-wrap ws-audit-wide">{detailOf(e)}</td>
                        <td className="ws-audit-wide">{scopeOf(e)}</td>
                      </tr>
                      {open === e.id ? (
                        <tr className="ws-sec-detail" id={`ws-event-${e.id}`}>
                          <td colSpan={5}>
                            <dl>
                              <dt>When</dt>
                              <dd>{when(e.at)}</dd>
                              {e.message ? (<><dt>What</dt><dd>{e.message}</dd></>) : null}
                              {metaRows(e.metadata).map(([label, v]) => (<React.Fragment key={`${label}:${v}`}><dt>{label}</dt><dd>{v}</dd></React.Fragment>))}
                              {e.requestId ? (<><dt>Request reference</dt><dd className="ui-mono">{e.requestId}</dd></>) : null}
                            </dl>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {next && !loadError && !error ? (
            <Button plain className="ws-btn ws-btn--quiet ws-audit-older" loading={older} disabled={refreshing} onClick={showOlder}>
              Show older
            </Button>
          ) : null}
          <p className="ws-foot-note">What CLOR support asks to see, and every look it is let in for, is recorded under Activity with who approved it.</p>
        </div>
      </div>
    </div>
  );
}
