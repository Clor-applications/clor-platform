import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, Search } from '@ui/components/ui/lineIcons';
import { emoji } from '@ui/components/ui/emoji';

import { exportRows } from '@ui/components/ListToolbar';
import { allAuditEvents, auditColumns, firstDay, readView, sameReport, viewKey } from './accountReport';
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
const when = (d) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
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

const scopeOf = (e) => e?.metadata?.orgName || e?.metadata?.companyName || e?.metadata?.company || 'Admin Centre';
const detailOf = (e) => [e.targetName, e.message && e.message !== ACTION_WORDS[e.action] ? e.message : ''].filter(Boolean).join(' · ') || '—';
const INITIAL_FILTERS = { action: '', result: '', from: '', to: '', actor: '' };

const matching = (events, needle) => !events || !needle ? events :
  events.filter(e => [actionText(e.action), e.actor?.name, e.targetName, e.message, scopeOf(e)].join(' ').toLowerCase().includes(needle));

export default function AccountActivity() {
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [span, setSpan] = useState('');
  const [q, setQ] = useState('');
  const [events, setEvents] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [columns, setColumns] = useState(() => auditColumns.map(c => c.key));
  const [feedback, setFeedback] = useState('');
  const [progress, setProgress] = useState(null);
  const operation = useRef(0);
  const scope = useRef('');
  const [pinned, setPinned] = useState(false);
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

  const cancelExport = useCallback(() => { ++operation.current; }, []);
  const cancelRequests = useCallback(() => { ++seq.current; cancelExport(); }, [cancelExport]);
  const load = useCallback((f, cursor, report) => {
    const mine = cursor ? seq.current : ++seq.current;
    ++operation.current;
    setProgress(null);
    setFeedback('');
    accountAudit({ ...f, cursor: cursor || '', asOf: report?.asOf })
      .then((r) => {
        if (mine !== seq.current) return;
        if (cursor && report && !sameReport(report, r)) throw new Error('Report changed');
        if (!cursor) {
          const fresh = r?.accountId && r?.viewerId && r?.asOf && Number.isInteger(r.total);
          setSnapshot(fresh ? r : null);
          if (fresh && scope.current !== viewKey(r)) {
            if (scope.current) {
              setPeople([]);
              setEvents(null);
              setNext(null);
              setOpen('');
              setQ('');
              setNeedle('');
              setColumns(auditColumns.map(c => c.key));
              setFilters({ ...INITIAL_FILTERS });
              setSpan('');
            }
            scope.current = viewKey(r);
            const saved = readView(scope.current);
            setPinned(Boolean(saved));
            if (saved) {
              setColumns(saved.columns);
              setFilters(saved.filters);
              setSpan(saved.span);
              return;
            }
          }
        }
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
        if (e?.status === 401 || e?.status === 403) {
          setEvents(null);
          setSnapshot(null);
          setPeople([]);
          setNext(null);
          setLastRead({ filters: f, error: 'Access changed. Ask an account administrator to check your role.' });
          return;
        }
        if (cursor) setError(errorWords(e, 'load older events'));
        else {
          setError('');
          setLastRead({ filters: f, error: errorWords(e, 'load the audit log') });
        }
      });
  }, []);
  useEffect(() => {
    load(filters);
    return cancelRequests;
  }, [filters, load, cancelRequests]);
  useEffect(() => {
    setProgress(null);
    setFeedback('');
    return cancelExport;
  }, [q, columns, cancelExport]);
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const pick = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }));
  const chooseSpan = (v) => {
    setSpan(v);
    if (v !== 'custom') setFilters((f) => ({ ...f, from: firstDay(v), to: '' }));
  };

  /* Search reads what is loaded: the server filters by kind, result, person and dates. */
  const shown = useMemo(() => matching(events, needle), [events, needle]);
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
    if (older || refreshing || progress !== null) return;
    setError('');
    setOlder(true);
    load(filters, next, snapshot);
  };
  const retry = () => {
    setLastRead(null);
    load(filters);
  };

  const available = !refreshing && !older && !loadError && !error && snapshot && needle === q.trim().toLowerCase();
  const stop = () => { ++operation.current; setProgress(null); setFeedback('Stopped. No file was saved.'); };
  async function download() {
    if (!available || progress !== null) return;
    const id = ++operation.current;
    const current = () => operation.current === id;
    setProgress(0);
    setFeedback('');
    try {
      const all = await allAuditEvents(snapshot, filters, current, setProgress);
      if (!current() || !all) return;
      const matches = matching(all, needle);
      if (!matches.length) { setFeedback('No matches in the full report. No file was saved.'); return; }
      exportRows({
        fileName: 'Audit log', label: 'events',
        columns: auditColumns.filter(c => columns.includes(c.key)),
        rows: matches.map(e => ({
          when: when(e.at), who: e.actor?.name || 'Someone', action: actionText(e.action),
          result: e.result === 'DENIED' ? 'Refused' : 'Done', detail: detailOf(e), scope: scopeOf(e),
        })),
      });
      setFeedback(matches.length + (matches.length === 1 ? ' matching event' : ' matching events') + ' exported from ' + all.length + ' checked.');
    } catch (e) {
      if (!current()) return;
      if (e?.status === 401 || e?.status === 403) {
        setEvents(null);
        setSnapshot(null);
        setPeople([]);
        setNext(null);
        setLastRead({ filters, error: 'Access changed. No file was saved. Ask an account administrator to check your role.' });
      } else setFeedback('Could not verify the full report. No file was saved. Refresh and try again.');
    } finally {
      if (current()) setProgress(null);
    }
  }
  function pin(save) {
    try {
      if (save) {
        const { action, result, from, to } = filters;
        localStorage.setItem(scope.current, JSON.stringify({ action, result, from, to, span, columns }));
      } else localStorage.removeItem(scope.current);
      setPinned(save);
      setFeedback(save ? 'Default saved for this account on this device.' : 'Default removed.');
    } catch { setFeedback('This browser could not update your default. Check its storage settings.'); }
  }

  return (
    <div className="ws ws-audit-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Security', 'Audit log']}
          scope="account"
          title="Audit log"
          description="Changes to members, roles, plan and security, and every change that was refused. Each app also keeps its own detailed log under Activity."
          actions={
            <button type="button" className="ws-btn ws-btn--quiet" onClick={download} disabled={!available || !snapshot.total || progress !== null || (!next && !shown?.length)}>
              <Download size={16} aria-hidden="true" /> Export
            </button>
          }
        />

        {events && !snapshot && !refreshing && !loadError && <p role="status">The server did not confirm the full event count. Export is unavailable until the report can be verified.</p>}
        {snapshot && <div className="ws-audit-report">
          <div className="ws-audit-summary">
            <span>{(refreshing || loadError) && 'Previous report · '}{snapshot.total} {snapshot.total === 1 ? 'event' : 'events'} · {events?.length || 0} loaded · Checked {when(snapshot.asOf)} IST</span>
            <button className="ws-btn ws-btn--quiet" disabled={refreshing} onClick={retry}>Refresh</button>
          </div>
          <details>
            <summary>Default view and export columns{pinned ? ' · Saved' : ''}</summary>
            <p>Save dates, action, result and columns on this device. Person and search stay private. Rolling dates update daily.</p>
            <fieldset>
              <legend>CSV columns · Action is always included</legend>
              {auditColumns.map(c => <label key={c.key}>
                <input type="checkbox" checked={columns.includes(c.key)} disabled={c.key === 'action'}
                  onChange={e => setColumns(e.target.checked ? [...columns, c.key] : columns.filter(k => k !== c.key))} />
                {c.label}
              </label>)}
            </fieldset>
            <div className="ws-audit-actions">
              <button className="ws-btn" disabled={!available} onClick={() => pin(true)}>{pinned ? 'Update default' : 'Save as default'}</button>
              {pinned && <button className="ws-btn ws-btn--quiet" onClick={() => pin(false)}>Remove default</button>}
            </div>
          </details>
          <p>Dates include the full day in India. Search filters loaded rows. Export checks every page for matches.</p>
          {progress !== null && <div role="status">Checking {progress} of {snapshot.total} events <button className="ws-btn" onClick={stop}>Stop export</button></div>}
          {feedback && <p role="status">{feedback}</p>}
        </div>}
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
              <Empty icon={EMPTY_ICON} compact action={filtered ? { label: 'Clear filters', onClick: clearFilters } : null}>{next && needle ? 'No matches loaded yet. Show older events or export all matches.' : filtered ? 'Nothing here for these filters.' : 'Nothing here yet.'}</Empty>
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
                          <time dateTime={e.at} title={when(e.at)}>{when(e.at)}</time>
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
                            <p>By {e.actor?.name || 'Someone'} · <time dateTime={e.at} title={when(e.at)}>{when(e.at)}</time></p>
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
            <Button plain className="ws-btn ws-btn--quiet ws-audit-older" loading={older} disabled={refreshing || progress !== null} onClick={showOlder}>
              Show older
            </Button>
          ) : null}
          <p className="ws-foot-note">What CLOR support asks to see, and every look it is let in for, is recorded under Activity with who approved it.</p>
        </div>
      </div>
    </div>
  );
}
