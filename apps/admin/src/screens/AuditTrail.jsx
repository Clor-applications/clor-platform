import { usePermissions } from '@ui/permissions/usePermissions';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { emoji } from '@ui/components/ui/emoji';
import { Download, RefreshCw, Search } from '@ui/components/ui/lineIcons';

import { exportRows } from '@ui/components/ListToolbar';
import { listAudit, listAuditFacets } from '@platform/admin/audit';
import { companyStorageKey, currentUser, hasApp, orgId } from '@platform/context';
import { AppTag, Avatar, Empty, FilterSelect, LoadError, Loading, PageHead } from './wsKit';
import ActivityDelivery from './ActivityDelivery';
import ActivityOptions from './ActivityOptions';
import { initialActivity, activityColumns, dayFrom, emptyActivity, sameActivity, exportActivity } from './activityReport';
import { DateFilter } from './AccountActivity';
import './workspace.css';
import './ws-security.css';
import './activityReport.css';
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
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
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

export default function AuditTrail({ tenant, menuLabel, openApp, params, updateParams } = {}) {
  const { can } = usePermissions();
  const canOpenInvoice = Boolean(openApp && hasApp('accounting') && can('SALES::Invoices::VIEW'));
  const [entries, setEntries] = useState([]);
  const [facets, setFacets] = useState({ entities: [], actions: [] });
  // Scope preferences to both the signed-in user and the company.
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
  const [initial] = useState(() => initialActivity(userId && orgId(), appKey, AUDIT_APPS, params?.activity));
  const [filters, setFilters] = useState(initial.filters);
  const [columns, setColumns] = useState(initial.columns);
  const [pinned, setPinned] = useState(initial.pinned);
  const [invalid, setInvalid] = useState(initial.invalid);
  const [report, setReport] = useState(null);
  const [progress, setProgress] = useState(null);
  const [notice, setNotice] = useState('');
  const [branches, setBranches] = useState([]);
  const [branchError, setBranchError] = useState(false);
  const operation = useRef(0);
  const resetDownload = useCallback(() => { ++operation.current; }, []);
  const drill = useRef(null);
  const resultsRef = useRef(null);
  const branchName = id => id === '' ? 'No branch recorded' : branches.find(b => b.id === id)?.name || '';
  const selectApp = (app) => {
    setFilters((previous) => ({ ...previous, app }));
    rememberApp(app);
  };
  const [span, setSpan] = useState(initial.span);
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

  const deny = useCallback(() => {
    setEntries([]);
    setCursor(null);
    setBranches([]);
    setReport(null);
    setFacets({ entities: [], actions: [] });
    setBranchError(true);
    setFailed({ message: 'This report is unavailable with your current access. Check the company and branch with an administrator.' });
  }, []);
  const load = useCallback(
    async ({ cursor: after, previous } = {}) => {
      const mine = ++seq.current;
      resetDownload();
      setProgress(null);
      setNotice('');
      setLoading(true);
      setFailed(null);
      try {
        const cutOff = !after && drill.current?.filters === filters ? drill.current.asOf : undefined;
        drill.current = null;
        const res = await listAudit({ ...filters, ...(cutOff ? { asOf: cutOff } : {}), report: after ? 'page' : 'summary', limit: 50,
          ...(after ? { cursor: after, asOf: previous?.asOf } : {}) });
        if (mine !== seq.current) return;
        if (after && previous && !sameActivity(previous, res)) { deny(); return; }
        const rows = Array.isArray(res?.entries) ? res.entries : [];
        if (!after) {
          const valid = res?.orgId && res?.viewerId && res?.asOf && Array.isArray(res.branchIds) && Number.isInteger(res.total);
          if (filters.branchId && (!valid || res.branchIds.length !== 1 || res.branchIds[0] !== filters.branchId)) { deny(); return; }
          setReport(valid ? res : null);
          setBranches(res?.branches || []);
          setBranchError(false);
        }
        setEntries((prev) => after ? [...prev, ...rows] : rows);
        setCursor(res?.nextCursor || null);
      } catch (e) {
        if (mine !== seq.current) return;
        if ([401, 403, 409].includes(e?.status)) { deny(); return; }
        setFailed({ message: e?.status === 400 ? 'Check your dates and filters. The end date must follow or match the start date.' : errorWords(e, 'load the activity'), cursor: after });
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [filters, deny, resetDownload]
  );
  const cancelReads = useCallback(() => { ++seq.current; resetDownload(); }, [resetDownload]);
  useEffect(() => {
    if (!invalid) load();
    return cancelReads;
  }, [load, invalid, cancelReads]);
  useEffect(() => {
    setNotice('');
    setProgress(null);
    return resetDownload;
  }, [qText, resetDownload]);
  const { app: selectedApp, branchId } = filters;
  useEffect(() => {
    let active = true;
    setFacets({ entities: [], actions: [] });
    if (invalid || branchError) return;
    listAuditFacets({ app: selectedApp, branchId })
      .then(f => { if (active) setFacets({ entities: f?.entities || [], actions: f?.actions || [] }); })
      .catch(() => { /* Users can still read the list. */ });
    return () => { active = false; };
  }, [selectedApp, branchId, invalid, branchError]);

  const set = (k) => (e) => setFilters((p) => ({ ...p, [k]: e.target.value }));

  const chooseSpan = (v) => {
    setSpan(v);
    if (v !== 'custom') setFilters((p) => ({ ...p, from: dayFrom(v), to: '' }));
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
    setInvalid(false);
    setBranchError(false);
    setFilters({ ...emptyActivity });
  };

  // People are shown only for the rows already loaded. Other totals cover every match.
  const summary = useMemo(() => {
    const count = (key, loaded = false) => {
      const m = new Map();
      for (const e of loaded ? entries : report?.totals || entries) {
        const k = key(e);
        if (!k) continue;
        const [id, label] = Array.isArray(k) ? k : [k, k];
        const was = m.get(id) || { id, label, n: 0 };
        was.n += e.count ?? 1;
        m.set(id, was);
      }
      return [...m.values()].sort((a, b) => b.n - a.n);
    };
    return {
      actions: count((e) => [e.action, ACTION_DONE[e.action] || actionWords(e.action)]),
      people: count((e) => (e.by?.id ? [e.by.id, e.by.name || 'Unknown user'] : null), true).slice(0, 5),
      apps: count((e) => { const a = appOfEntry(e); return [a, APP_WORDS[a]]; }),
      records: count((e) => (e.entity ? [e.entity, entityLabel(e.entity)] : null)).slice(0, 5),
      latest: entries[0]?.at || null,
    };
  }, [entries, report]);

  const saveCsv = rows =>
    exportRows({
      fileName: 'Activity',
      label: 'entries',
      columns: activityColumns.filter(c => columns.includes(c.key)),
      rows: rows.map((e) => ({
        branch: branchName(e.branchId),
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

  const busy = loading || Boolean(failed) || qText !== filters.q || progress !== null;
  async function download() {
    if (!report?.canExport || busy) return;
    const id = ++operation.current;
    const live = () => operation.current === id;
    setProgress(0);
    setNotice('');
    try {
      const rows = await exportActivity(report, filters, live, setProgress);
      if (!rows || !live()) return;
      saveCsv(rows);
      setNotice('Exported all matching changes (' + rows.length + ').');
    } catch (error) {
      if (!live()) return;
      if ([401, 403].includes(error?.status)) deny();
      setNotice('The full report could not be verified. No file was saved. Refresh before trying again.');
    } finally {
      if (live()) setProgress(null);
    }
  }
  const selectGroup = (key, value) => {
    const next = { ...filters, [key]: filters[key] === value ? '' : value };
    drill.current = { filters: next, asOf: report?.asOf };
    setFilters(next);
    resultsRef.current?.focus();
  };
  const total = report?.total ?? entries.length;
  const removeDefault = () => {
    try { localStorage.removeItem(appKey + '.report'); setPinned(false); }
    catch { setNotice('This browser could not remove the default. Check its storage settings.'); }
  };
  const startOver = () => {
    const url = new URL(location.href);
    url.searchParams.delete('s.activity');
    if (updateParams) updateParams({ activity: null });
    else history.replaceState(history.state, '', url);
    clearFilters();
  };

  return (
    <div className="ws ws-audit-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Security', 'Company activity']}
          icon={PAGE_ICON}
          title={menuLabel || 'Company activity'}
        />

        {(invalid || branchError) && <div className="ws-report-buttons">
          {invalid && <p role="alert">This saved view is invalid or belongs to another company. Open the right company before using its link.</p>}
          <button className="ws-btn" onClick={startOver}>Show my available branches</button>
          {pinned && <button className="ws-btn ws-btn--quiet" onClick={removeDefault}>Remove default</button>}
        </div>}
        {report && <div className="ws-report-summary">
          <div className="ws-report-buttons">
            <button className="ws-btn" disabled={!total || busy} onClick={() => resultsRef.current?.focus()}>
              {total} {total === 1 ? 'matching change' : 'matching changes'}
            </button>
            <span>{(loading || failed) && 'Previous report · '}{entries.length} shown · Checked {when(report.asOf)} IST</span>
          </div>
          {!report.canExport && <p>Viewing only. Export requires permission in every selected branch.</p>}
          <ActivityOptions key={report.asOf} filters={filters} span={span} columns={columns} setColumns={setColumns}
            report={report} storageKey={appKey} pinned={pinned} setPinned={setPinned} disabled={busy} />
          <ActivityDelivery key={'delivery-' + report.asOf} filters={filters} report={report} columns={columns} disabled={busy}
            describe={(view, reviewing) => [AUDIT_APPS.find(a => a.id === view.app)?.label || 'All apps',
              view.entity ? entityLabel(view.entity) : 'All records', view.action ? actionWords(view.action) : 'All actions',
              reviewing ? 'CSV fields · ' + activityColumns.filter(c => view.columns.includes(c.key)).map(c => c.label).join(', ')
                : view.columns.length + (view.columns.length === 1 ? ' CSV column' : ' CSV columns')].join(' · ')} />
        </div>}
        {progress !== null && report && <div role="status">Checking {progress} of {total} changes <button className="ws-btn" onClick={() => {
          resetDownload(); setProgress(null); setNotice('Stopped. No file was saved.');
        }}>Stop export</button></div>}
        {!report && entries.length > 0 && !loading && !failed && <p role="status">Export is unavailable until the server confirms the full report.</p>}
        {notice && <p role="status">{notice}</p>}
        {!invalid && !branchError && <div className="ws-filters ws-audit-filters" role="search" aria-label="Company activity filters">
          <label className="ws-search">
            <Search size={16} aria-hidden="true" />
            <span className="sr-only">Search activity</span>
            <input id="audit-q" type="search" value={qText} onChange={(e) => setQText(e.target.value)} className="ui-input" placeholder="Search by record or what happened" />
          </label>
          {/* The app's own menus, opening under each chip (owner, 19 Nov 2026), not the browser's select lists. */}
          {branches.length > 0 && <FilterSelect label="Branch" value={filters.branchId}
            options={[['', 'All available'], ...branches.map(b => [b.id, b.name + ' (' + b.code + ')'])]}
            onChange={id => setFilters(p => ({ ...p, branchId: id, userId: '', entity: '', action: '' }))} />}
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
            <button type="button" onClick={download} className="ws-btn ws-btn--quiet" disabled={!entries.length || busy || !report?.canExport}>
              <Download size={16} aria-hidden="true" /> Export
            </button>
          </span>
        </div>}

        {failed ? <LoadError onRetry={() => load({ cursor: failed.cursor, previous: report })}>{failed.message}{entries.length ? ' Showing the previous results.' : ''}</LoadError> : null}

        {invalid ? null : !entries.length ? (
          failed ? null : loading ? <Loading shape="rows" rows={3} label="Loading activity…" /> : (
            <Empty compact action={filtered ? { label: 'Clear filters', onClick: clearFilters } : null}>
              {filtered ? 'Nothing matches these filters.' : 'No company activity yet.'}
            </Empty>
          )
        ) : (
          <div className="ws-activity-layout">
          <div className="ws-activity-main" tabIndex={-1} ref={resultsRef}>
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
                          <time dateTime={e.at} title={when(e.at)}>{when(e.at)}</time>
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
                              {branchName(e.branchId) && <span className="ws-sec-record">{branchName(e.branchId)}</span>}
                              {e.entity ? <span className="ws-sec-record">{entityLabel(e.entity)}</span> : null}
                              {recordReferences(e) ? <span className="ws-sec-record">{recordReferences(e)}</span> : null}
                            </span>
                            <div className="ws-audit-compact ws-audit-company-meta">
                              <p>By {who}{supportActor(e) ? ` (${supportActor(e)})` : ''} · <time dateTime={e.at} title={when(e.at)}>{when(e.at)}</time></p>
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
                <Button plain className="ws-btn ws-btn--quiet ws-btn--small" loading={loading} disabled={progress !== null} onClick={() => load({ cursor, previous: report })}>
                  Load older entries
                </Button>
              ) : (
                <span className="ws-head-meta sr-only">The start of the trail</span>
              )}
            </nav>
          </div>
          <aside className="ws-activity-side" aria-label="Activity summary">
            <section className="ws-activity-box">
              <p className="ws-activity-box-title">All matching changes</p>
              <p className="ws-activity-big"><span className="ui-num">{total}</span> {total === 1 ? 'change' : 'changes'}</p>
              {summary.latest ? <p className="ws-activity-sub">Latest {when(summary.latest)}</p> : null}
              <ul className="ws-activity-bars" aria-label="By kind of change">
                {summary.actions.map((a) => (
                  <li key={a.id} data-tone={ACTION_STYLE[a.id]?.tone || 'info'}>
                    <button className="ws-activity-bar-label ws-link" disabled={busy} aria-pressed={filters.action === a.id} onClick={() => selectGroup('action', a.id)}>{a.label}</button>
                    <span className="ws-activity-bar"><span style={{ width: `${Math.max(6, Math.round((a.n / total) * 100))}%` }} /></span>
                    <span className="ws-activity-bar-n ui-num">{a.n}</span>
                  </li>
                ))}
              </ul>
            </section>
            {summary.people.length ? (
              <section className="ws-activity-box">
                <p className="ws-activity-box-title">Most active in loaded rows</p>
                <ul className="ws-activity-people">
                  {summary.people.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="ws-activity-person" aria-pressed={filters.userId === p.id} disabled={busy} onClick={() => selectGroup('userId', p.id)} title={filters.userId === p.id ? 'Show everyone' : `Show only ${p.label}`}>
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
                    <button className="ws-link" disabled={busy} onClick={() => selectGroup('app', a.id === 'workspace' ? 'company' : a.id === 'attendance' ? 'attendance-only' : a.id)}>{a.label}</button>
                    <span className="ws-activity-bar-n ui-num">{a.n}</span>
                  </li>
                ))}
                {summary.records.map((r) => (
                  <li key={r.id} className="ws-activity-record">
                    <button className="ws-link" disabled={busy} aria-pressed={filters.entity === r.id} onClick={() => selectGroup('entity', r.id)}>{r.label}</button>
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
