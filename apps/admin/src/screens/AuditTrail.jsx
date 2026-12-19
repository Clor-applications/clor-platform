import { usePermissions } from '@ui/permissions/usePermissions';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { emoji } from '@ui/components/ui/emoji';
import { Download, RefreshCw, Search } from '@ui/components/ui/lineIcons';

import { exportRows } from '@ui/components/ListToolbar';
import { listAudit, listAuditFacets } from '@platform/admin/audit';
import { companyStorageKey, currentUser, hasApp, orgId } from '@platform/context';
import { AppTag, Avatar, Empty, FilterSelect, LoadError, Loading, PageHead } from './wsKit';
import { DateFilter, shortWhen, spanFrom } from './AccountActivity';
import './workspace.css';
import './ws-security.css';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';

/* This page's colour icon, the one its menu item wears. */
const PAGE_ICON = emoji('counterclockwise-arrows-button');

/*
 * One trail for the company (ADR-010), with each app's share a tab away: an
 * app's own link opens it on that app (?for=attendance). The server sorts the
 * entries (routes/audit.ts APP_WHERE); only the apps this company uses show.
 */
const AUDIT_APPS = [
  { id: 'company', label: 'Company' },
  { id: 'accounting', label: 'Books' },
  { id: 'people', label: 'People' },
  { id: 'attendance-only', label: 'Attendance' },
  { id: 'payroll', label: 'Payroll' },
];
/* Fallback for entries from servers that have yet to return their own app attribution. */
const PEOPLE_NAMED = new Set(['Employee', 'PeopleRecord', 'LeaveSettings', 'LeaveAdjustment', 'LeaveAllocation', 'LeaveRequest', 'LeaveType', 'LeaveYearEnd', 'AttendanceRequest', 'AttendanceSettings', 'OvertimeRequest', 'DevicePunch', 'HolidayPick', 'ApprovalStandIn', 'WorkingWeek']);
const COMPANY_NAMED = new Set(['Company', 'User', 'Role', 'UserPermission', 'Features', 'DataProtection', 'Branch', 'Subscription', 'Credential', 'ApprovalRule', 'SSO', 'Security', 'OutsideAccess', 'SupportGrant']);
export const appOfEntity = (entity) => {
  const e = String(entity || '');
  if (/^PEOPLE_/.test(e)) return 'people';
  if (/^ATTENDANCE_/.test(e) || PEOPLE_NAMED.has(e)) return 'attendance';
  if (/^PAYROLL_/.test(e)) return 'payroll';
  if (COMPANY_NAMED.has(e)) return 'workspace';
  return 'accounting';
};
const APP_WORDS = { people: 'People', attendance: 'Attendance', payroll: 'Payroll', workspace: 'Admin center', accounting: 'Books' };
const appOfEntry = (entry) => Object.hasOwn(APP_WORDS, entry.app) ? entry.app : appOfEntity(entry.entity);
const offered = () => AUDIT_APPS.filter((a) => a.id === 'company'
  || (a.id === 'attendance-only' ? hasApp('attendance') || hasApp('people') : hasApp(a.id)));

/**
 * Workspace → Home → Activity (R&D WS-05): who changed what, and when.
 *
 * The trail has been written since the invoice routes were built and could not
 * be read anywhere — an accounting product that records every edit and shows
 * nobody is not keeping an audit trail, it is filling a table.
 *
 * Read-only, and that is the feature. Nothing on this screen edits or removes
 * an entry, because a trail its own product can rewrite is evidence of nothing.
 */

const ENTITY_LABEL = {
  ATTENDANCE_REQUEST: 'Attendance correction',
  AttendanceRequest: 'Attendance request',
  PEOPLE_REQUEST: 'People approval request',
  INVOICE: 'Invoice',
  USER: 'User',
  ROLE: 'Role',
  PERMISSION: 'Permission',
  FEATURE: 'Feature setting',
  Features: 'Feature setting',
  /* People's registers (jobs, cases, assets…) are logged as one entity; the message names which. */
  PeopleRecord: 'HR registers',
  /* Time & Leave's field punch review logs the punch by its table name. */
  DevicePunch: 'Field punch',
  ATTENDANCE_PHONE_PUNCHE: 'Phone punch',
};

/*
 * Say what a record is in words. People, Attendance and Payroll log by
 * resource (ATTENDANCE_SHIFT_ASSIGNMENT); this reads it as "Shift assignment",
 * the way Attendance's own log screen did before the trails became one
 * (ADR-010). The log names a resource by dropping a URL's plural "s", which
 * also clips "access".
 */
const entityLabel = (entity) => {
  if (ENTITY_LABEL[entity]) return ENTITY_LABEL[entity];
  const words = String(entity || '')
    .replace(/^(ATTENDANCE|PEOPLE|PAYROLL)_/, '')
    .replace(/_/g, ' ')
    /* Records logged by name (LeaveRequest) read as words too. */
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/\bacces\b/g, 'access');
  return words ? words[0].toUpperCase() + words.slice(1) : '';
};

/*
 * What kind of change an entry is, as a word in the past tense and plain coloured text: made is
 * green, removed is red, any other change is blue. Not a pill: "Edit" in a rounded blue tag read as
 * a button that did nothing (owner, 17 Nov 2026).
 */
const ACTION_STYLE = {
  CREATE: { tone: 'ok' },
  DELETE: { tone: 'danger' },
};
const ACTION_DONE = { CREATE: 'Created', EDIT: 'Edited', UPDATE: 'Updated', DELETE: 'Deleted', ARCHIVE: 'Archived', RESTORE: 'Restored', LOGIN: 'Signed in', LOGOUT: 'Signed out', EXPORT: 'Exported', APPROVE: 'Approved', REJECT: 'Rejected' };
const actionWords = (a) => String(a || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

const ActionPill = ({ action }) => {
  const tone = ACTION_STYLE[action]?.tone || 'info';
  return <span className={`ws-sec-action ws-sec-action--${tone}`}>{ACTION_DONE[action] || actionWords(action)}</span>;
};

const when = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/**
 * The per-field diff the invoice routes record.
 *
 * "Edited" is not an audit entry; `total 12,000 → 1,200` is. Anything that is
 * not a diff — a create, a delete — prints as the values it recorded.
 */
/* A record id (cuid/uuid) says nothing to a reader; a file's contents even less. */
const isId = (v) => typeof v === 'string' && (/^c[a-z0-9]{20,}$/.test(v) || /^[0-9a-f-]{32,36}$/i.test(v));
const isFile = (v) => typeof v === 'string' && v.startsWith('data:');

function recordReferences(entry) {
  const { metadata, changes } = entry;
  const sources = [metadata, metadata?.body, metadata?.after];
  const fields = ['number', 'loanNumber', 'runNumber', 'voucherNumber', 'invoiceNumber', 'creditNoteNumber', 'branchCode', 'branchName', 'employeeCode', 'requestNumber', 'subject', 'title', 'name', 'permission'];
  const refs = [...(entry.reference ? entry.reference.split(' · ') : []), ...fields.flatMap((field) => [...sources.map((source) => source?.[field]), changes?.[field]?.from, changes?.[field]?.to])];
  return [...new Set(refs.filter((value) => typeof value === 'string' && value && !isId(value) && !isFile(value)))].join(' · ');
}

const supportActor = (entry) => entry.actorType || (entry.entity === 'SupportGrant'
  ? entry.metadata?.actorType || (['APPROVED', 'REFUSED'].includes(entry.action) || (entry.action === 'ENDED' && entry.message === 'Ended CLOR support access') ? 'Customer' : 'CLOR support') : '');

/** A recorded value as words: lists joined, records as `field: value`, ids and files named rather than printed. */
const valueText = (v, depth = 0) => {
  if (v === null || v === undefined || v === '') return '—';
  if (isFile(v)) return 'a file';
  if (isId(v)) return 'a record';
  if (Array.isArray(v)) return v.map((x) => valueText(x, depth + 1)).join(', ') || '—';
  if (typeof v === 'object') {
    if (depth > 1) return '…';
    return Object.entries(v).map(([k, x]) => `${fieldWords(k)}: ${valueText(x, depth + 1)}`).join(' · ') || '—';
  }
  return datesInWords(String(v));
};
const short = (t) => (t.length > 140 ? `${t.slice(0, 140)}…` : t);

/** `employeeId` → "Employee", `dateOfJoining` → "Date of joining". */
const fieldWords = (k) => {
  const w = String(k).replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return w ? w[0].toUpperCase() + w.slice(1) : '';
};

/*
 * The general recorder names a request ("POST payroll/loans"); say it as the
 * change it made. Messages written by the routes themselves pass through.
 */
/* "2026-12-09" in a route's own message reads "9 Dec 2026" (page audit 19 Nov 2026). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const datesInWords = (text) =>
  String(text).replace(/\b(\d{4})-(\d{2})-(\d{2})(?![\d:T])/g, (all, y, mo, d) => (Number(mo) >= 1 && Number(mo) <= 12 ? `${Number(d)} ${MONTHS[Number(mo) - 1]} ${y}` : all));
const VERB = { POST: 'Added', PUT: 'Changed', PATCH: 'Changed', DELETE: 'Removed' };
export const messageWords = (message, entity, action, metadata) => {
  if (entity === 'INVOICE' && action === 'CREATE' && String(metadata?.status || '').toLowerCase() === 'draft') {
    return datesInWords(String(message || '').replace(/^(Invoice .+?) raised for /, '$1 saved as draft for '));
  }
  const m = String(message || '').match(/^(POST|PUT|PATCH|DELETE)\s+\/?([\w/-]+)/);
  if (m) {
    const last = m[2].split('/').filter((x) => x && !isId(x) && !/^\d+$/.test(x)).pop() || entity || 'record';
    /* branches → branch, boxes → box, categories → category, roles → role. */
    const noun = last.replace(/-/g, ' ').replace(/ies$/, 'y').replace(/(ch|sh|ss|x)es$/, '$1').replace(/s$/, '');
    return `${VERB[m[1]]} ${noun.replace(/^payroll /, '')}`.replace(/^(\w+) (\w)/, (_, v, c) => `${v} ${c.toLowerCase()}`);
  }
  return message ? datesInWords(message) : `${entityLabel(entity)} ${actionWords(action).toLowerCase()}`;
};

/**
 * What changed. A diff reads `Total 12,000 → 1,200`; anything else — what a
 * create or delete recorded — sits behind "Details", in words.
 */
const Changes = ({ metadata }) => {
  if (!metadata || typeof metadata !== 'object') return null;
  const changes = metadata.changes && typeof metadata.changes === 'object' ? metadata.changes : null;
  /* The recorder's own bookkeeping (the path it matched, the ids already on the row) says nothing a reader needs. */
  const entries = Object.entries(changes || metadata).filter(([k]) => k !== 'path' && k !== 'ids');
  if (!entries.length) return null;
  const diffs = entries.filter(([, v]) => v && typeof v === 'object' && 'from' in v);
  const rest = entries.filter(([, v]) => !(v && typeof v === 'object' && 'from' in v));
  return (
    <div className="ws-audit-detail">
      {diffs.length ? (
        <ul className="ws-audit-diffs">
          {diffs.map(([field, v]) => (
            <li key={field}>
              <span className="ws-audit-field">{fieldWords(field)}</span>
              <span className="ws-audit-from">{short(valueText(v.from))}</span>
              <span aria-label="changed to">→</span>
              <span className="ws-audit-to">{short(valueText(v.to))}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {rest.length ? (
        <details className="ws-audit-more">
          <summary>Details</summary>
          <dl>
            {rest.flatMap(([field, v]) =>
              v && typeof v === 'object' && !Array.isArray(v)
                ? Object.entries(v).map(([k, x]) => [`${field}.${k}`, fieldWords(k), x])
                : [[field, fieldWords(field), v]]
            ).map(([key, label, x]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{short(valueText(x))}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
};

/** A nested setting's path, "lateMarks.graceMinutes", as "Late marks · Grace minutes". */
const pathWords = (k) => String(k).split('.').map(fieldWords).join(' · ');
/** A masked value is said so, never printed as "[hidden]". */
const changedValue = (v) => (v === '[hidden]' ? 'hidden' : short(valueText(v)));

/**
 * The record's before and after values (the audit entry's `changes`, written for roles, sign-in, company
 * settings, People and Attendance). Folded under a line that says how many fields changed; opened, one row
 * per field: "Field  old → new". Masked fields (secrets, Aadhaar, PAN, bank numbers) read "hidden".
 */
export const FieldChanges = ({ changes }) => {
  const rows = changes && typeof changes === 'object' && !Array.isArray(changes) ? Object.entries(changes).filter(([, v]) => v && typeof v === 'object' && 'from' in v) : [];
  if (!rows.length) return null;
  return (
    <details className="ws-audit-more">
      <summary>{rows.length === 1 ? `1 field changed: ${pathWords(rows[0][0])}` : `${rows.length} fields changed`}</summary>
      <ul className="ws-audit-diffs" aria-label="Before and after">
        {rows.map(([field, v]) => (
          <li key={field}>
            <span className="ws-audit-field">{pathWords(field)}</span>
            <span className="ws-audit-from">{changedValue(v.from)}</span>
            <span aria-label="changed to">→</span>
            <span className="ws-audit-to">{changedValue(v.to)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
};

export default function AuditTrail({ tenant, menuLabel, openApp } = {}) {
  const { can } = usePermissions();
  const canOpenInvoice = Boolean(openApp && hasApp('accounting') && can('SALES::Invoices::VIEW'));
  const [entries, setEntries] = useState([]);
  const [facets, setFacets] = useState({ entities: [], actions: [] });
  // Remember just the app selection, never a search term, person or record.
  const userId = currentUser()?.id;
  const appKey = userId && orgId() ? companyStorageKey(`audit.app.${userId}`) : null;
  const rememberApp = (app) => {
    if (!appKey) return;
    try {
      if (app) localStorage.setItem(appKey, app);
      else localStorage.removeItem(appKey);
    } catch {
      // Filtering still works when storage is disabled.
    }
  };
  const [filters, setFilters] = useState(() => {
    let app = '';
    try {
      const asked = new URLSearchParams(window.location.search).get('for');
      const saved = asked === null && appKey ? localStorage.getItem(appKey) : '';
      const target = asked === 'attendance' ? 'attendance-only' : asked ?? saved;
      // Subscriptions can arrive after this first render. Validate the filter against the audit API keys.
      app = AUDIT_APPS.some((a) => a.id === target) ? target : '';
    } catch {
      /* no address */
    }
    return { app, entity: '', action: '', from: '', to: '', q: '', userId: '' };
  });
  const selectApp = (app) => {
    setFilters((previous) => ({ ...previous, app }));
    rememberApp(app);
  };
  const [span, setSpan] = useState('');
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(null);
  /* The search box as typed; the server is asked 250ms after the last key (PlanChange's pattern), not on every key. */
  const [qText, setQText] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setFilters((p) => (p.q === qText ? p : { ...p, q: qText })), 250);
    return () => clearTimeout(t);
  }, [qText]);
  /* Each request is numbered; a reply to an older one is dropped, so a slow answer never replaces a newer list. */
  const seq = useRef(0);

  const load = useCallback(
    async (opts = {}) => {
      const mine = ++seq.current;
      setLoading(true);
      setFailed(null);
      try {
        const res = await listAudit({ ...filters, limit: 50, ...(opts.cursor ? { cursor: opts.cursor } : {}) });
        if (mine !== seq.current) return;
        const rows = Array.isArray(res?.entries) ? res.entries : [];
        setEntries((prev) => (opts.cursor ? [...prev, ...rows] : rows));
        setCursor(res?.nextCursor || null);
      } catch (e) {
        if (mine !== seq.current) return;
        setFailed({ message: errorWords(e, 'load the activity'), cursor: opts.cursor });
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [filters]
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    listAuditFacets()
      .then((f) => setFacets({ entities: f?.entities || [], actions: f?.actions || [] }))
      .catch(() => {
        // The filters fall back to free text; the list still works.
      });
  }, []);

  const set = (k) => (e) => setFilters((p) => ({ ...p, [k]: e.target.value }));

  const chooseSpan = (v) => {
    setSpan(v);
    if (v !== 'custom') setFilters((p) => ({ ...p, from: spanFrom(v), to: '' }));
  };
  /* People seen in what is loaded, for the Person filter; the server filters on the one chosen. */
  const people = useMemo(() => {
    const m = new Map();
    for (const e of entries) if (e.by?.id && !m.has(e.by.id)) m.set(e.by.id, e.by.name || 'Unknown user');
    if (filters.userId && !m.has(filters.userId)) m.set(filters.userId, 'Chosen person');
    return [...m.entries()];
  }, [entries, filters.userId]);
  const company = tenant?.name || '';
  const filtered = Object.values(filters).some(Boolean) || Boolean(qText);
  const clearFilters = () => {
    setQText('');
    setSpan('');
    rememberApp('');
    setFilters({ app: '', entity: '', action: '', from: '', to: '', q: '', userId: '' });
  };

  /* The side summary (owner, 19 Nov 2026: use the empty right side): what the loaded entries add up to. */
  const summary = useMemo(() => {
    const count = (key) => {
      const m = new Map();
      for (const e of entries) {
        const k = key(e);
        if (!k) continue;
        const [id, label] = Array.isArray(k) ? k : [k, k];
        const was = m.get(id) || { id, label, n: 0 };
        was.n += 1;
        m.set(id, was);
      }
      return [...m.values()].sort((a, b) => b.n - a.n);
    };
    return {
      actions: count((e) => [e.action, ACTION_DONE[e.action] || actionWords(e.action)]),
      people: count((e) => (e.by?.id ? [e.by.id, e.by.name || 'Unknown user'] : null)).slice(0, 5),
      apps: count((e) => { const a = appOfEntry(e); return [a, APP_WORDS[a]]; }),
      records: count((e) => (e.entity ? [e.entity, entityLabel(e.entity)] : null)).slice(0, 5),
      latest: entries[0]?.at || null,
    };
  }, [entries]);

  const download = () =>
    exportRows({
      fileName: 'Activity',
      label: 'entries',
      columns: [
        { key: 'when', label: 'When' },
        { key: 'app', label: 'App' },
        { key: 'action', label: 'Action' },
        { key: 'record', label: 'Record' },
        { key: 'reference', label: 'Record reference' },
        { key: 'recordId', label: 'Record ID' },
        { key: 'decisionNote', label: 'Decision note' },
        { key: 'message', label: 'What happened' },
        { key: 'by', label: 'By' },
        { key: 'actorType', label: 'Actor type' },
        { key: 'email', label: 'Email' },
        { key: 'company', label: 'Company' },
      ],
      rows: entries.map((e) => ({
        when: when(e.at),
        app: APP_WORDS[appOfEntry(e)],
        action: e.action,
        record: entityLabel(e.entity),
        reference: recordReferences(e),
        recordId: e.entityId || '',
        decisionNote: [e.metadata?.reason, e.metadata?.comment, e.metadata?.resolution, e.metadata?.body?.resolution, e.metadata?.reviewNote].find((value) => typeof value === 'string' && value) || '',
        message: messageWords(e.message, e.entity, e.action, e.metadata),
        by: e.by?.name || 'Unknown user',
        actorType: supportActor(e),
        email: e.by?.email || '',
        company,
      })),
    });

  return (
    <div className="ws ws-audit-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Security', 'Company activity']}
          icon={PAGE_ICON}
          title={menuLabel || 'Company activity'}
        />

        <div className="ws-filters ws-audit-filters" role="search" aria-label="Company activity filters">
          <label className="ws-search">
            <Search size={16} aria-hidden="true" />
            <span className="sr-only">Search activity</span>
            <input id="audit-q" type="search" value={qText} onChange={(e) => setQText(e.target.value)} className="ui-input" placeholder="Search by record or what happened" />
          </label>
          {/* The app's own menus, opening under each chip (owner, 19 Nov 2026), not the browser's select lists. */}
          <FilterSelect label="App" value={filters.app} options={[['', 'All'], ...offered().map((a) => [a.id, a.label])]} onChange={selectApp} />
          <FilterSelect label="Person" value={filters.userId} options={[['', 'Anyone'], ...people]} onChange={(v) => setFilters((p) => ({ ...p, userId: v }))} />
          <FilterSelect label="Record" value={filters.entity} options={[['', 'All'], ...facets.entities.map((e) => [e, entityLabel(e)])]} onChange={(v) => setFilters((p) => ({ ...p, entity: v }))} />
          <FilterSelect label="Action" value={filters.action} options={[['', 'All'], ...facets.actions.map((a) => [a, ACTION_DONE[a] || actionWords(a)])]} onChange={(v) => setFilters((p) => ({ ...p, action: v }))} />
          <DateFilter span={span} from={filters.from} to={filters.to} onSpan={chooseSpan} onFrom={set('from')} onTo={set('to')} />
          {filtered && entries.length ? <button type="button" className="ws-link" onClick={clearFilters}>Clear filters</button> : null}
          <span className="ws-audit-tools">
            <button type="button" onClick={() => load()} className="ws-btn ws-btn--quiet" disabled={loading}>
              <RefreshCw size={16} aria-hidden="true" /> {loading ? 'Loading…' : 'Refresh'}
            </button>
            <button type="button" onClick={download} className="ws-btn ws-btn--quiet" disabled={!entries.length || loading || Boolean(failed) || qText !== filters.q}>
              <Download size={16} aria-hidden="true" /> Export
            </button>
          </span>
        </div>

        {failed ? <LoadError onRetry={() => load({ cursor: failed.cursor })}>{failed.message}{entries.length ? ' Showing the previous results.' : ''}</LoadError> : null}

        {!entries.length ? (
          failed ? null : loading ? <Loading shape="rows" rows={3} label="Loading activity…" /> : (
            <Empty compact action={filtered ? { label: 'Clear filters', onClick: clearFilters } : null}>
              {filtered ? 'Nothing matches these filters.' : 'No company activity yet.'}
            </Empty>
          )
        ) : (
          <div className="ws-activity-layout">
          <div className="ws-activity-main">
            <div className="ws-table-wrap">
              <table className="ws-table ws-sec-table ws-activity-table ws-audit-table" aria-label="Activity, newest first">
                <colgroup>
                  <col className="ws-col-when ws-audit-wide" />
                  <col className="ws-col-who ws-audit-wide" />
                  <col className="ws-col-app ws-audit-wide" />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    {/* No Company column: the trail is one company's, and the bar above names it. The same
                        name on every row was the widest thing on the page (owner, 17 Nov 2026). */}
                    <th scope="col" className="ws-audit-wide">When</th>
                    <th scope="col" className="ws-audit-wide">Who</th>
                    {/* App beside Who, What happened last: its words take the rest of the row, so no gap opens before App (owner, 19 Nov 2026). */}
                    <th scope="col" className="ws-audit-wide">App</th>
                    <th scope="col">What happened</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => {
                    const app = appOfEntry(e);
                    const who = e.by?.name || 'Unknown user';
                    return (
                      <tr key={e.id} data-action={e.action}>
                        <td className="ws-sec-when ws-audit-wide">
                          <time dateTime={e.at} title={when(e.at)}>{shortWhen(e.at)}</time>
                        </td>
                        <td className="ws-audit-wide">
                          <span className="ws-sec-who" title={e.by?.email || undefined}>
                            <Avatar name={who} hue="blue" />
                            <strong>{who}</strong>
                            {supportActor(e) ? <span className="ws-tag">{supportActor(e)}</span> : null}
                          </span>
                        </td>
                        <td className="ws-audit-wide">
                          {app === 'workspace' ? <span className="ws-tag ws-tag--workspace">Admin center</span> : <AppTag app={app} />}
                        </td>
                        <td className="ws-sec-wrap">
                          {/* One line: what happened, its action, the record, and Details at the end; opened, the details take the full width under it. */}
                          <div className="ws-sec-line">
                            <span className="ws-sec-what">
                              <span className="ws-sec-title">{messageWords(e.message, e.entity, e.action, e.metadata)}</span>
                              <ActionPill action={e.action} />
                              {e.entity ? <span className="ws-sec-record">{entityLabel(e.entity)}</span> : null}
                              {recordReferences(e) ? <span className="ws-sec-record">{recordReferences(e)}</span> : null}
                            </span>
                            <div className="ws-audit-compact ws-audit-company-meta">
                              <p>By {who}{supportActor(e) ? ` (${supportActor(e)})` : ''} · <time dateTime={e.at} title={when(e.at)}>{shortWhen(e.at)}</time></p>
                              <p>{app === 'workspace' ? 'Admin center' : APP_WORDS[app]}</p>
                            </div>
                            {canOpenInvoice && e.entity === 'INVOICE' && e.entityId && e.action !== 'DELETE' && (
                              <button type="button" className="ws-link" onClick={() => openApp('accounting', 'invoices', { invoiceId: e.entityId })}>
                                Open invoice
                              </button>
                            )}
                            <FieldChanges changes={e.changes} />
                            <Changes metadata={e.metadata} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <nav className="flex items-center gap-3" aria-label="Pages">
              <span className="ws-head-meta">{entries.length} {entries.length === 1 ? 'entry' : 'entries'} shown</span>
              {cursor && !failed ? (
                <Button plain className="ws-btn ws-btn--quiet ws-btn--small" loading={loading} onClick={() => load({ cursor })}>
                  Load older entries
                </Button>
              ) : (
                <span className="ws-head-meta sr-only">The start of the trail</span>
              )}
            </nav>
          </div>
          <aside className="ws-activity-side" aria-label="Activity summary">
            <section className="ws-activity-box">
              <p className="ws-activity-box-title">In this list</p>
              <p className="ws-activity-big"><span className="ui-num">{entries.length}</span> {entries.length === 1 ? 'change' : 'changes'}</p>
              {summary.latest ? <p className="ws-activity-sub">Latest {shortWhen(summary.latest)}</p> : null}
              <ul className="ws-activity-bars" aria-label="By kind of change">
                {summary.actions.map((a) => (
                  <li key={a.id} data-tone={ACTION_STYLE[a.id]?.tone || 'info'}>
                    <span className="ws-activity-bar-label">{a.label}</span>
                    <span className="ws-activity-bar"><span style={{ width: `${Math.max(6, Math.round((a.n / entries.length) * 100))}%` }} /></span>
                    <span className="ws-activity-bar-n ui-num">{a.n}</span>
                  </li>
                ))}
              </ul>
            </section>
            {summary.people.length ? (
              <section className="ws-activity-box">
                <p className="ws-activity-box-title">Most active</p>
                <ul className="ws-activity-people">
                  {summary.people.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="ws-activity-person" aria-pressed={filters.userId === p.id} onClick={() => setFilters((f) => ({ ...f, userId: f.userId === p.id ? '' : p.id }))} title={filters.userId === p.id ? 'Show everyone' : `Show only ${p.label}`}>
                        <Avatar name={p.label} hue="blue" />
                        <span className="min-w-0 truncate">{p.label}</span>
                        <span className="ws-activity-bar-n ui-num">{p.n}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section className="ws-activity-box">
              <p className="ws-activity-box-title">Where</p>
              <ul className="ws-activity-list">
                {summary.apps.map((a) => (
                  <li key={a.id}>
                    {a.id === 'workspace' ? <span className="ws-tag ws-tag--workspace">Admin center</span> : <AppTag app={a.id} />}
                    <span className="ws-activity-bar-n ui-num">{a.n}</span>
                  </li>
                ))}
                {summary.records.map((r) => (
                  <li key={r.id} className="ws-activity-record">
                    <span>{r.label}</span>
                    <span className="ws-activity-bar-n ui-num">{r.n}</span>
                  </li>
                ))}
              </ul>
            </section>
          </aside>
          </div>
        )}
      </div>
    </div>
  );
}
