import Modal from '@ui/components/ui/Modal';
import FixedAssets from './FixedAssets';
import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Unlock, CalendarCheck } from 'lucide-react';
import { PageHeader } from '@ui/components/ui/Primitives';
import { notify, confirmDialog } from '@ui/components/ui/notify';
import { formatMoney } from '@ui/utils/money';
import { fyRange } from '@ui/utils/tdsTcs';
import { fyNameFor, setBookLockOnServer } from '@ui/utils/bookLockSync';
import { financialYearLockThrough } from '@ui/utils/bookClose';
import { selectedBranchId } from '@platform/context';

import { getProfitLoss } from '@ui/api/ledger';
import { hasApiSession } from '@ui/api/purchaseDocs';
import { buildProfitLoss } from '../reports/profitLossModel';

export const isDateLocked = (db, companyId, date) => {
  const through = financialYearLockThrough(db, companyId, date);
  return Boolean(through && String(date || '').slice(0, 10) <= through);
};

export default function YearEndClose({ db, setDb, currentCompany, canLock = true, canDraft = true, canViewAssets = false, canEditAssets = false }) {
  const companyId = currentCompany.id;
  const branchId = String(selectedBranchId() || '').trim();
  // The year being closed is the PREVIOUS FY once we're past April, but the
  // operator picks — default to the FY containing "one year ago today".
  const lastYearDate = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 1);
    return d.toISOString().slice(0, 10);
  }, []);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [fyDate, setFyDate] = useState(lastYearDate);
  const fy = useMemo(() => fyRange(fyDate), [fyDate]);

  const connected = hasApiSession();
  const previewKey = `${companyId}:${fy.from}:${fy.to}`;
  const [preview, setPreview] = useState(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  useEffect(() => {
    if (!connected) return;
    let active = true;
    getProfitLoss({ from: fy.from, to: fy.to, allBranches: true }).then(
      (report) => { if (active) setPreview({ key: previewKey, totals: report.totals }); },
      () => { if (active) setPreview({ key: previewKey, error: true }); },
    );
    return () => { active = false; };
  }, [connected, fy.from, fy.to, previewKey, previewRetry]);

  const localTotals = useMemo(() => {
    if (connected) return null;
    const range = { start: fy.from, end: fy.to };
    const { current } = buildProfitLoss(db, companyId, range, range);
    return { income: current.sales + current.indirectIncome, expenses: current.cogs + current.indirectExpenses, netProfit: current.netProfit };
  }, [connected, db, companyId, fy.from, fy.to]);

  const currentPreview = preview?.key === previewKey ? preview : null;
  const totals = connected ? currentPreview?.totals : localTotals;

  const [netOverride, setNetOverride] = useState('');
  // On by default: a year that carries on from the last one's count is the
  // unusual choice, not the normal one.
  const [restartNumbering, setRestartNumbering] = useState(true);
  const net = totals ? netOverride === '' ? totals.netProfit : Number(netOverride) || 0 : null;

  const lock = (db.fyLocks || []).find((l) => l.companyId === companyId && (l.fyName || fyNameFor(l.upTo)) === fyNameFor(fy.to)) || null;
  const money = (v) => formatMoney(Number(v || 0), currentCompany);

  const draftClosingJournal = () => {
    if (!canDraft) return;
    if (!branchId) { notify.error('Select a branch before drafting a closing journal.'); return; }
    if (!net) {
      notify.error('Net result is zero — nothing to transfer.');
      return;
    }
    const profit = net > 0;
    const amount = Math.abs(net);
    const lines = [
      { accountId: '', accountCode: '', accountName: 'Profit & Loss A/c', debit: profit ? amount : 0, credit: profit ? 0 : amount },
      { accountId: '', accountCode: '', accountName: 'Capital Account', debit: profit ? 0 : amount, credit: profit ? amount : 0 },
    ];
    const nextId = (db.journalEntries || []).reduce((m, j) => Math.max(m, Number(j.id) || 0), 0) + 1;
    setDb((prev) => ({
      ...prev,
      journalEntries: [
        ...(prev.journalEntries || []),
        {
          id: nextId,
          companyId,
          branchId,
          number: `JE-CLOSE-${nextId}`,
          status: 'Draft',
          date: fy.to,
          narration: `${fy.label} closing: net ${profit ? 'profit' : 'loss'} transferred to Capital Account`,
          lines,
          totalDebit: amount,
          totalCredit: amount,
          createdAt: new Date().toISOString(),
        },
      ],
    }));
    notify.success(`Closing journal JE-CLOSE-${nextId} drafted — net ${profit ? 'profit' : 'loss'} ${money(amount)} to Capital.`);
  };

  const lockYear = async () => {
    if (!canLock) return;
    const ok = await confirmDialog({
      title: `Lock ${fy.label}`,
      message: `Freeze all books up to ${fy.to}? New invoices, bills and journal entries dated on or before that day will be refused. You can unlock later.`,
      confirmLabel: 'Lock the year',
    });
    if (!ok) return;

    /*
     * The server is what refuses a posting into a closed year. Locked here
     * alone, the year is closed for this browser and open to everybody else.
     */
    if (!(await setBookLockOnServer({ fyDate: fy.to, lockedThrough: fy.to })).ok) return;

    setDb((prev) => {
      const next = {
        ...prev,
        fyLocks: [
          ...(prev.fyLocks || []).filter((l) => l.companyId !== companyId || (l.fyName || fyNameFor(l.upTo)) !== fyNameFor(fy.to)),
          { companyId, fyName: fyNameFor(fy.to), upTo: fy.to, lockedAt: new Date().toISOString() },
        ],
      };

      if (!restartNumbering) return next;

      /**
       * A new year starts its documents at one again.
       *
       * Every series keeps the prefix, suffix and width it was already using —
       * the shape of a company's invoice number is its own decision and a year
       * end is no reason to change it — and only the counter goes back to 1.
       * Nothing is renumbered: documents already raised keep the numbers they
       * went out with.
       */
      next.companies = (prev.companies || []).map((c) => {
        if (c.id !== companyId) return c;
        const doc = c?.docSettings && typeof c.docSettings === 'object' ? c.docSettings : {};
        const numbering = doc?.numbering && typeof doc.numbering === 'object' ? doc.numbering : {};
        const restarted = {};
        for (const [key, cfg] of Object.entries(numbering)) {
          restarted[key] = { ...(cfg || {}), nextNumber: 1 };
        }

        // Branch series restart with them, or a branch would carry on from
        // last year's count while head office started again.
        const byBranch = doc?.numberingByBranch && typeof doc.numberingByBranch === 'object' ? doc.numberingByBranch : {};
        const restartedByBranch = {};
        for (const [branchId, cfgs] of Object.entries(byBranch)) {
          const out = {};
          for (const [key, cfg] of Object.entries(cfgs || {})) {
            out[key] = { ...(cfg || {}), nextNumber: 1 };
          }
          restartedByBranch[branchId] = out;
        }

        return {
          ...c,
          docSettings: { ...doc, numbering: restarted, numberingByBranch: restartedByBranch },
        };
      });

      return next;
    });
    notify.success(
      restartNumbering
        ? `Books locked up to ${fy.to}. Numbering restarts at 1 for the new year.`
        : `Books locked up to ${fy.to}.`
    );
  };

  /**
   * Closing a period, which is the same act on a shorter stretch.
   *
   * Reports for August go out on the fifth of September, and from that moment
   * August has to stop moving. Only the year end could be closed before, so
   * the month somebody had just reported stayed open for another seven months.
   * One date shuts everything on or before it, whether that date is the end of
   * a month or the end of a year.
   */
  const [closeUpto, setCloseUpto] = useState(() => {
    const d = new Date();
    // The end of last month — what closing on the fifth actually means.
    const end = new Date(d.getFullYear(), d.getMonth(), 0);
    return end.toISOString().slice(0, 10);
  });

  /* Reopening closed books — the lock removed, or moved to an earlier date —
     is recorded on the server with its reason, and refused without one. */
  const [reopenReason, setReopenReason] = useState('');
  const needReason = () => {
    if (reopenReason.trim().length >= 3) return false;
    notify.error('Say why the books are being reopened.');
    return true;
  };

  const closePeriod = async () => {
    if (!canLock) return;
    const upTo = String(closeUpto || '').slice(0, 10);
    if (!upTo) {
      notify.error('Pick the last date to close.');
      return;
    }
    const reopening = Boolean(lock && upTo < lock.upTo);
    if (reopening && needReason()) return;
    const ok = await confirmDialog({
      title: `Close books up to ${upTo}`,
      message: `Everything dated on or before ${upTo} is frozen for every user. Documents dated inside it cannot be created, edited or removed until the period is reopened.`,
      confirmLabel: 'Close the books',
    });
    if (!ok) return;
    if (!(await setBookLockOnServer({ fyDate: upTo, lockedThrough: upTo, reason: reopening ? reopenReason.trim() : undefined })).ok) return;
    if (reopening) setReopenReason('');
    setDb((prev) => ({
      ...prev,
      fyLocks: [
        ...(prev.fyLocks || []).filter((l) => l.companyId !== companyId || (l.fyName || fyNameFor(l.upTo)) !== fyNameFor(upTo)),
        { companyId, fyName: fyNameFor(upTo), upTo, lockedAt: new Date().toISOString() },
      ],
    }));
    notify.success(`Books closed up to ${upTo}.`);
  };

  const unlockYear = async () => {
    if (!canLock) return;
    if (needReason()) return;
    const ok = await confirmDialog({ title: 'Unlock books', message: `Remove the lock at ${lock.upTo}?`, confirmLabel: 'Unlock' });
    if (!ok) return;
    // Reopened on the server first, for the same reason: a year the server
    // still holds shut is shut whatever this screen says.
    if (!(await setBookLockOnServer({ fyDate: lock.upTo, lockedThrough: null, reason: reopenReason.trim() })).ok) return;
    setReopenReason('');
    setDb((prev) => ({ ...prev, fyLocks: (prev.fyLocks || []).filter((l) => l.companyId !== companyId || (l.fyName || fyNameFor(l.upTo)) !== fyNameFor(lock.upTo)) }));
    notify.success('Books unlocked.');
  };

  return (
    <div className="space-y-6">
      <PageHeader entity="journal" title="Financial Year" description="Close a month once it has been reported, or a whole year once its result has been transferred to capital. Nothing back-dates into closed books." />

      <div className="ui-card space-y-3 p-4">
        <div>
          <div className="text-sm font-semibold">Close a period</div>
          <div className="ui-caption">
            For sharing last month's reports: close it, and nothing dated inside it can move again until you reopen it.
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="ui-label" htmlFor="close-upto">Close everything up to</label>
            <input
              id="close-upto"
              type="date"
              value={closeUpto}
              disabled={!canLock}
              onChange={(e) => setCloseUpto(e.target.value)}
              className="ui-input"
            />
          </div>
          {lock ? (
            <>
              <div>
                <label className="ui-label" htmlFor="reopen-reason">Reason for reopening</label>
                <input
                  id="reopen-reason"
                  type="text"
                  value={reopenReason}
                  disabled={!canLock}
                  onChange={(e) => setReopenReason(e.target.value)}
                  maxLength={500}
                  placeholder="Why the books reopen"
                  className="ui-input"
                />
              </div>
              <button type="button" onClick={closePeriod} disabled={!canLock} className="ui-btn ui-btn-secondary">
                <Lock size={14} aria-hidden="true" /> Move the close date
              </button>
              <button type="button" onClick={unlockYear} disabled={!canLock} className="ui-btn ui-btn-secondary">
                <Unlock size={14} aria-hidden="true" /> Reopen the books
              </button>
              <span className="ui-badge-warn rounded-full px-2 py-1 text-xs">Closed up to {lock.upTo}</span>
            </>
          ) : (
            <button type="button" onClick={closePeriod} disabled={!canLock} className="ui-btn ui-btn-primary">
              <Lock size={14} aria-hidden="true" /> Close the books
            </button>
          )}
        </div>
      </div>

      <div className="ui-card flex flex-wrap items-end gap-3 p-4">
        <div>
          <label className="ui-label" htmlFor="yearendclose-close-the-fy-containing">Close the FY containing</label>
          <input id="yearendclose-close-the-fy-containing" type="date" value={fyDate} onChange={(e) => { setFyDate(e.target.value); setNetOverride(''); }} className="ui-input" />
        </div>
        <div className="pb-2 text-sm font-medium">{fy.label} · {fy.from} → {fy.to}</div>
        {lock ? (
          <div className="pb-2 text-sm">
            <span className="ui-badge-warn rounded-full px-2 py-1 text-xs">Books locked up to {lock.upTo}</span>
          </div>
        ) : null}
      </div>

      {connected && !totals && (currentPreview?.error ? (
        <p role="alert" className="ui-card p-4">
          Books could not load the selected year's ledger balances.
          <button type="button" className="ui-btn ui-btn-secondary ml-2" onClick={() => {
            setPreview(null);
            setPreviewRetry((value) => value + 1);
          }}>Retry</button>
        </p>
      ) : <p role="status" className="ui-card p-4">Loading ledger balances…</p>)}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="ui-card p-4">
          <div className="ui-caption">Income ({fy.label})</div>
          <div className="ui-money-lg ui-amount-pos">{totals ? money(totals.income) : '—'}</div>
          <div className="ui-caption mt-0.5">Income posted to the ledger for this financial year.</div>
        </div>
        <div className="ui-card p-4">
          <div className="ui-caption">Expenses</div>
          <div className="ui-money-lg">{totals ? money(totals.expenses) : '—'}</div>
          <div className="ui-caption mt-0.5">Expenses posted to the ledger, including journal entries.</div>
        </div>
        <div className="ui-card p-4">
          <div className="ui-caption">Net {net >= 0 ? 'profit' : 'loss'} to transfer</div>
          <div className={`ui-money-lg ${net >= 0 ? 'ui-amount-pos' : 'ui-amount-neg'}`}>{totals ? money(Math.abs(net)) : '—'}</div>
          <input
            type="number"
            step="0.01"
            value={netOverride}
            onChange={(e) => setNetOverride(e.target.value)}
            className="ui-input mt-1 w-40 px-2 text-sm ui-ctl-compact"
            placeholder="Override (CA adjusted)"
            disabled={!totals || !canDraft}
          />
        </div>
      </div>

      <div className="ui-card space-y-3 p-5">
        <div className="text-sm font-semibold">Close-out steps</div>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            {canViewAssets
              ? <><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm text-xs" onClick={() => setAssetsOpen(true)}>Open Fixed Assets</button><span className="ui-muted ml-2">Draft the depreciation journal for {fy.label}, then enter any CA adjustments.</span></>
              : <span>Ask someone with ledger access to review Fixed Assets and book depreciation for {fy.label} before closing.</span>}
          </li>
          <li>
            <button type="button" onClick={draftClosingJournal} disabled={!totals || !canDraft} className="ui-btn ui-btn-secondary ui-btn-sm text-xs">
              <CalendarCheck size={14} aria-hidden="true" /> Draft closing journal{totals ? ` (${money(Math.abs(net))})` : ''}
            </button>
            <span className="ui-muted ml-2">P&amp;L → Capital Account, dated {fy.to}.</span>
          </li>
          <li>
            {lock ? (
              <button type="button" onClick={unlockYear} disabled={!canLock} className="ui-btn ui-btn-secondary ui-btn-sm text-xs">
                <Unlock size={14} aria-hidden="true" /> Unlock books
              </button>
            ) : (
              <button type="button" onClick={lockYear} disabled={!totals || !canLock} className="ui-btn ui-btn-primary ui-btn-sm text-xs">
                <Lock size={14} aria-hidden="true" /> Lock the year (freeze up to {fy.to})
              </button>
            )}
            <span className="ui-muted ml-2">New documents dated inside a locked period are refused.</span>
            {lock ? null : (
              <label className="mt-2 flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={restartNumbering} disabled={!canLock}
                  onChange={(e) => setRestartNumbering(e.target.checked)}
                />
                Restart every numbering series at 1 for the new year, keeping each prefix and width
              </label>
            )}
          </li>
        </ol>
      </div>
      {assetsOpen && canViewAssets && <Modal title={`Fixed Assets · ${fy.label}`} onClose={() => setAssetsOpen(false)}>
        <FixedAssets db={db} setDb={setDb} currentCompany={currentCompany} financialYearDate={fy.to} canEdit={canEditAssets} canDraft={canDraft} />
      </Modal>}
    </div>
  );
}
