import React, { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import Drawer from '../../components/ui/Drawer';
import { formatDateIn } from '../../utils/dates';
import { listUsers } from '../../api/admin';
import { getPeriodLockPolicy, savePeriodLockPolicy } from '../../api/periodLock';
import { hasApiSession } from '../../api/purchaseDocs';
import { notify } from '../../components/ui/notify';
import { defaultPeriodLockPolicy, PERIOD_MODULES, periodLockThrough, policyForCompany } from '../../utils/periodLock';
import { fyOptions } from '../../utils/bookClose';
import { fyNameFor, setBookLockOnServer } from '../../utils/bookLockSync';
import { getFiscalYears } from '../../api/ledger';
import { useFeatures } from '../../permissions/useFeatures';

const editablePolicy = (value) => {
  const policy = value || defaultPeriodLockPolicy();
  if (!policy.exemptUserIds?.length) return policy;
  return { ...policy, exemptUserIds: [], modules: Object.fromEntries(PERIOD_MODULES.map(([key]) => [key, { ...defaultPeriodLockPolicy().modules[key], ...policy.modules?.[key], exemptUserIds: [...new Set([...(policy.modules?.[key]?.exemptUserIds || []), ...policy.exemptUserIds])] }])) };
};

function LockTable({ title, subject, detail, children }) {
  return (
    <div className="ui-card overflow-hidden">
      <table className="ui-table period-lock-table" aria-label={title}>
        <thead>
          <tr>
            <th>{subject}</th>
            <th>Locked through</th>
            <th>Status</th>
            <th>{detail}</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function LockStatus({ locked }) {
  return <span className={locked ? 'ui-pill ui-pill-neg' : 'ui-pill ui-pill-pos'}>{locked ? 'Locked' : 'Open'}</span>;
}

export default function PeriodLockSettings({ db, setDb, currentCompany, canEdit = true, canLock = true }) {
  const companyId = currentCompany?.id;
  const { isEnabled: featureEnabled, loading: featureLoading } = useFeatures();
  const periodLockEnabled = !featureLoading && featureEnabled('periodLock');
  const writable = periodLockEnabled && canEdit && canLock;
  const [policy, setPolicy] = useState(() => editablePolicy(policyForCompany(db, companyId)));
  const [savedPolicy, setSavedPolicy] = useState(policy);
  const acceptPolicy = (saved) => {
    const next = editablePolicy(saved);
    setPolicy(next);
    setSavedPolicy(next);
    setDb((prev) => ({ ...prev, periodLockPolicies: [...(prev.periodLockPolicies || []).filter((row) => String(row.companyId) !== String(companyId)), { companyId, policy: saved }] }));
  };
  const [users, setUsers] = useState([]);
  const [usersError, setUsersError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exceptionModule, setExceptionModule] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [fyDrafts, setFyDrafts] = useState({});
  const [fySaving, setFySaving] = useState('');
  const [fyLoadError, setFyLoadError] = useState('');

  const financialYears = useMemo(() => {
    const collections = ['invoices', 'bills', 'expenses', 'creditNotes', 'debitNotes', 'journalEntries', 'payments', 'receipts', 'stockAdjustments', 'stockTransfers', 'bankTransactions'];
    const yearsWithData = new Set(collections.flatMap((key) => Array.isArray(db?.[key]) ? db[key] : []).filter((row) => String(row?.companyId) === String(companyId) && row?.date).map((row) => fyNameFor(row.date)));
    return fyOptions(db, companyId).filter((year) => yearsWithData.has(fyNameFor(year.from))).sort((a, b) => b.year - a.year);
  }, [db, companyId]);

  useEffect(() => {
    let live = true;
    const load = async () => {
      setLoading(true);
      setLoadFailed(false);
      const cached = editablePolicy(policyForCompany(db, companyId));
      setPolicy(cached);
      setSavedPolicy(cached);
      if (hasApiSession()) {
        const orgId = String(localStorage.getItem('activeOrgId') || '');
        const [policyResult, usersResult] = await Promise.allSettled([getPeriodLockPolicy(), listUsers(orgId)]);
        if (!live) return;
        if (policyResult.status === 'fulfilled') acceptPolicy(policyResult.value.policy);
        else {
          // The form cache contains only this user's exceptions. Never save it over the complete policy.
          setLoadFailed(true);
          notify.error(`Could not load period locks: ${policyResult.reason?.message || 'Request failed'}`);
        }
        if (usersResult.status === 'fulfilled') { setUsers(usersResult.value.users || []); setUsersError(''); }
        else setUsersError(usersResult.reason?.message || 'Unable to load users.');
      }
      if (live) setLoading(false);
    };
    load();
    return () => { live = false; };
  }, [companyId]);

  useEffect(() => {
    if (!hasApiSession() || !companyId) return;
    let live = true;
    getFiscalYears().then(({ fiscalYears = [] }) => {
      if (!live) return;
      const locks = fiscalYears.filter((year) => year.lockedThrough).map((year) => ({ companyId, fyName: year.name, upTo: String(year.lockedThrough).slice(0, 10) }));
      setDb((prev) => ({ ...prev, fyLocks: [...(prev.fyLocks || []).filter((lock) => String(lock.companyId) !== String(companyId)), ...locks] }));
      setFyLoadError('');
    }).catch((error) => { if (live) setFyLoadError(error?.message || 'Financial year locks could not be loaded.'); });
    return () => { live = false; };
  }, [companyId]);

  const saveFinancialYear = async (year, lock) => {
    if (!writable || !periodLockEnabled) return;
    const name = fyNameFor(year.from);
    const through = lock ? String(fyDrafts[name] || year.to).slice(0, 10) : null;
    if (through && (through < year.from || through > year.to)) { notify.error(`Choose a date within ${year.label}.`); return; }
    setFySaving(name);
    try {
      if (!(await setBookLockOnServer({ fyDate: year.from, lockedThrough: through })).ok) return;
      setDb((prev) => ({ ...prev, fyLocks: [...(prev.fyLocks || []).filter((entry) => String(entry.companyId) !== String(companyId) || (entry.fyName || fyNameFor(entry.upTo)) !== name), ...(through ? [{ companyId, fyName: name, upTo: through }] : [])] }));
      notify.success(through ? `${year.label} locked through ${through}.` : `${year.label} reopened.`);
    } finally { setFySaving(''); }
  };

  const updateRule = (key, patch) => writable && setPolicy((prev) => ({ ...prev, modules: { ...prev.modules, [key]: { ...prev.modules[key], ...patch } } }));
  const toggleException = (key, id) => writable && setPolicy((prev) => {
    const rule = prev.modules[key] || defaultPeriodLockPolicy().modules[key];
    const selected = rule.exemptUserIds || [];
    return { ...prev, modules: { ...prev.modules, [key]: { ...rule, exemptUserIds: selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id] } } };
  });

  const save = async () => {
    if (!writable) return;
    if (!periodLockEnabled) { notify.error('Enable Period Lock under Features → Organisation first. Once enabled, it cannot be disabled.'); return; }
    if (PERIOD_MODULES.some(([key]) => policy.modules[key]?.enabled && !/^\d{4}-\d{2}-\d{2}$/.test(policy.modules[key]?.manualThrough || ''))) {
      notify.error('Choose a date for each module you want to lock.');
      return;
    }
    setSaving(true);
    try {
      const nextPolicy = { ...policy, enabled: true };
      const saved = hasApiSession() ? (await savePeriodLockPolicy(nextPolicy)).policy : nextPolicy;
      acceptPolicy(saved);
      notify.success('Period lock settings saved.');
    } catch (error) {
      notify.error(`Could not save period locks: ${error?.message || 'Request failed'}`);
    } finally { setSaving(false); }
  };

  const selected = exceptionModule ? policy.modules?.[exceptionModule] || defaultPeriodLockPolicy().modules[exceptionModule] : null;
  const visibleUsers = users.filter(user => user.isActive !== false &&
    `${user.fullName || ''} ${user.email || ''}`.toLowerCase().includes(userSearch.trim().toLowerCase()));
  const closeExceptions = () => setExceptionModule('');

  return (
    <div className="period-lock-page space-y-4 pb-4">
      <section className="space-y-2">
        <header className="ui-page-heading flex items-center justify-between gap-2">
          <h2 className="ui-t-page">Period Lock</h2>
          <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!writable || loading || loadFailed || saving || !periodLockEnabled} onClick={save}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </header>
        {!featureLoading && !periodLockEnabled && (
          <p className="ui-caption">Enable Period Lock under Features → Organisation to save rules. Once enabled, it cannot be disabled.</p>
        )}
        <LockTable title="Module locks" subject="Module" detail="Exception users">
          {PERIOD_MODULES.map(([key, name]) => {
            const rule = policy.modules[key] || defaultPeriodLockPolicy().modules[key];
            const through = periodLockThrough(savedPolicy, key);
            const pending = JSON.stringify(rule) !== JSON.stringify(savedPolicy.modules[key] || defaultPeriodLockPolicy().modules[key]);
            const count = new Set([...(rule.exemptUserIds || []), ...(policy.exemptUserIds || [])]).size;
            return (
              <tr key={key}>
                <td>{name}</td>
                <td>
                  <input aria-label={`${name} lock through`} type="date" className="ui-input"
                    value={rule.manualThrough || ''} disabled={!writable || loading || loadFailed || saving}
                    onChange={event => updateRule(key, { manualThrough: event.target.value, enabled: Boolean(event.target.value) })} />
                </td>
                <td>{pending ? <span className="ui-pill" title="Save changes to apply this rule">Pending save</span> : <LockStatus locked={Boolean(through)} />}</td>
                <td>
                  <button type="button" className="period-user-link" disabled={!writable || loading || loadFailed || saving}
                    onClick={() => { setUserSearch(''); setExceptionModule(key); }}>
                    {count ? `${count} ${count === 1 ? 'user' : 'users'}` : 'Add users'}
                  </button>
                </td>
                <td>
                  <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!writable || loading || loadFailed || saving}
                    onClick={event => {
                      if (!rule.enabled && !rule.manualThrough) {
                        const input = event.currentTarget.closest('tr').querySelector('input[type=date]');
                        input.focus();
                        input.showPicker?.();
                        return;
                      }
                      updateRule(key, { enabled: !rule.enabled });
                    }}>{rule.enabled ? 'Unlock' : 'Lock'}</button>
                </td>
              </tr>
            );
          })}
        </LockTable>
      </section>

      <section className="space-y-2">
        <header className="ui-page-heading flex items-center">
          <h2 className="ui-t-page">Financial Year Lock</h2>
        </header>
        {fyLoadError && <p role="alert" className="ui-caption">{fyLoadError}</p>}
        <LockTable title="Financial year locks" subject="Financial year" detail="Period">
          {financialYears.map(year => {
            const name = fyNameFor(year.from);
            const lock = (db.fyLocks || []).find(entry => Number(entry.companyId) === Number(companyId) &&
              (entry.fyName || fyNameFor(entry.upTo)) === name);
            const disabled = Boolean(!writable || fySaving || fyLoadError);
            const through = fyDrafts[name] ?? lock?.upTo ?? year.to;
            return (
              <tr key={name}>
                <td>{year.label}</td>
                <td>
                  <input type="date" aria-label={`${year.label} lock through`} className="ui-input"
                    min={year.from} max={year.to} value={through} disabled={disabled}
                    onChange={event => {
                      const value = event.target.value;
                      setFyDrafts(prev => ({ ...prev, [name]: value }));
                    }} />
                </td>
                <td>
                  <LockStatus locked={Boolean(lock)} />
                  {lock && through !== lock.upTo && <div className="ui-caption">Through {formatDateIn(lock.upTo, currentCompany)}</div>}
                </td>
                <td>{formatDateIn(year.from, currentCompany)} – {formatDateIn(year.to, currentCompany)}</td>
                <td>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={disabled || !through}
                      onClick={() => saveFinancialYear(year, true)}>{lock ? 'Update lock' : 'Lock year'}</button>
                    {lock && <button type="button" className="period-user-link" disabled={disabled}
                      onClick={() => saveFinancialYear(year, false)}>Reopen</button>}
                  </div>
                </td>
              </tr>
            );
          })}
          {!financialYears.length && <tr><td colSpan={5} className="text-center">No financial years with transactions.</td></tr>}
        </LockTable>
      </section>

      <Drawer open={Boolean(exceptionModule)} onClose={closeExceptions} widthClass="w-full max-w-md"
        title={`${PERIOD_MODULES.find(([key]) => key === exceptionModule)?.[1] || ''} exceptions`}
        actions={<button type="button" className="ui-btn ui-btn-primary ui-btn-sm" onClick={closeExceptions}>Done</button>}>
        <label className="flex items-center gap-2">
          <Search size={15} className="ui-muted" />
          <input type="search" aria-label="Search exception users" placeholder="Search users"
            className="ui-input w-full" value={userSearch} onChange={event => setUserSearch(event.target.value)} />
        </label>
        <div className="mt-3 space-y-2">
          {visibleUsers.map(user => (
            <label key={user.id} className="flex cursor-pointer items-center gap-3 rounded border ui-border-c px-3 py-2">
              <input type="checkbox" className="ui-checkbox" checked={selected?.exemptUserIds?.includes(String(user.id)) || false}
                onChange={() => toggleException(exceptionModule, String(user.id))} />
              <span className="min-w-0">
                <span className="block truncate font-medium">{user.fullName || user.email}</span>
                {user.fullName && <span className="block truncate ui-caption">{user.email}</span>}
              </span>
            </label>
          ))}
          {!visibleUsers.length && <p className="ui-caption">{usersError || (userSearch ? 'No matching users.' : 'No users available.')}</p>}
        </div>
      </Drawer>
    </div>
  );
}
