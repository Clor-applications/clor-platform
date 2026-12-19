import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck, Upload, Wand2 } from 'lucide-react';

import { PageHeader, EmptyState, StatusPill } from '@ui/components/ui/Primitives';
import Popover from '@ui/components/ui/Popover';
import PopupSelect from '@ui/components/pickers/PopupSelect';
import { LIST_PERIODS, usePeriodFilter } from '@ui/components/ListControls';
import { notify } from '@ui/components/ui/notify';
import { reconcilePayment } from '@ui/api/payments';
import { listBankDateAudit, reconcileBankBookEntry } from '@ui/api/bankBook';
import { reconcileJournalEntry } from '@ui/api/ledger';
import { hasApiSession } from '@ui/api/purchaseDocs';
import { formatDateIn } from '@ui/utils/dates';
import { formatMoney, round2 } from '@ui/utils/money';
import { buildLedgerStatement } from '../../data/db';
import { cashBankIndex, cashBankTransactions } from './transactions';

/**
 * Reconciliation, as the specification defines it — and only that.
 *
 * One purpose: record the actual BANK DATE against each of the book's own
 * movements and mark them reconciled once a person confirms. The screen it
 * replaces did something else entirely — it matched a pasted statement
 * against the book line by line — and grew a progress panel and an allocate
 * side panel that the specification explicitly removes. Import and
 * allocation live on their own screens now; this one answers a narrower
 * question: for each movement in the book, when did the bank see it, and has
 * somebody confirmed that?
 *
 * The two dates are different facts and stay separate. Transaction Date is
 * when the book says it happened and is NEVER overwritten. Bank Date starts
 * equal to it — most movements clear same-day — and is edited where the
 * statement disagrees. Until Submit, nothing changes: Auto Reconcile and the
 * bulk bar only stage drafts, because "reconciled" is a person's confirmation
 * and not a side effect of touching a row.
 */

const TYPE_STYLE = {
  Payment: 'text-[rgb(var(--neg-ink))]',
  Receipt: 'text-[rgb(var(--pos-ink))]',
  Contra: 'text-[rgb(var(--ov-blue))]',
};

export default function BankReconciliation({ db, setDb, currentCompany, onImportStatement = null }) {
  const companyId = currentCompany?.id;
  const { accounts } = useMemo(() => cashBankIndex(db, companyId), [db, companyId]);
  const period = usePeriodFilter();
  const periodRef = useRef(null);
  const [rangeDraft, setRangeDraft] = useState(null);

  const [accountId, setAccountId] = useState('');
  const accountInList = accounts.some((a) => String(a.id) === String(accountId)) ? accountId : '';
  const account = accounts.find((a) => String(a.id) === String(accountInList)) || null;
  const canImportStatement = Boolean(account && account.active !== false && account.isActive !== false);

  const [tab, setTab] = useState('all');
  /* Drafts: bankDate edits per row key, and which rows are selected. Nothing
     here reaches the book until Submit. */
  const [draftDates, setDraftDates] = useState({});
  const [selected, setSelected] = useState(() => new Set());
  const [saving, setSaving] = useState(false);

  const openCustomRange = () => setRangeDraft({
    from: period.period === 'custom' ? period.dateFrom : '',
    to: period.period === 'custom' ? period.dateTo : '',
  });
  const validRange = Boolean(rangeDraft?.from && rangeDraft.to && rangeDraft.from <= rangeDraft.to);
  const applyCustomRange = () => {
    if (!validRange) return;
    period.setDateFrom(rangeDraft.from);
    period.setDateTo(rangeDraft.to);
    period.setPeriod('custom');
    setSelected(new Set());
    setRangeDraft(null);
  };

  const movements = useMemo(
    () =>
      cashBankTransactions(db, companyId, {
        accountId: accountInList,
        from: period.dateFrom,
        to: period.dateTo,
      }),
    [db, companyId, accountInList, period.dateFrom, period.dateTo]
  );

  const rows = useMemo(() => movements.filter((row) =>
    row.kind !== 'statement' || row.status !== 'Uncategorised'
  ), [movements]);
  const pendingCount = movements.length - rows.length;
  const unreconciled = rows.filter((r) => !r.reconciled);
  const reconciled = rows.filter((r) => r.reconciled);
  const shown = tab === 'unreconciled' ? unreconciled : tab === 'reconciled' ? reconciled : rows;

  /*
   * The three balances, all derived.
   *
   * Book balance is the ledger's own figure at the period end — the same
   * statement the Ledgers screen builds, never a number kept here. The bank
   * statement balance is the book LESS what the bank has not yet confirmed:
   * exactly the unreconciled movements. Which makes the Difference the net of
   * the unreconciled rows — the figure this screen exists to drive to zero.
   */
  const summary = useMemo(() => {
    if (!account) return null;
    const statement = buildLedgerStatement(db, companyId, account.id);
    const upTo = period.dateTo || '9999-12-31';
    const inWindow = (statement?.rows || []).filter((r) => String(r.date || '').slice(0, 10) <= upTo);
    const book = inWindow.length
      ? Number(inWindow[inWindow.length - 1]?.runningBalance || 0)
      : Number(statement?.openingBalance || 0);

    /* Signed impact on an asset ledger: money in raises it, money out lowers
       it. Every row carries its own flow — a contra's is taken from this
       account's side of the transfer. */
    const net = round2(unreconciled.reduce((t, r) => t + (r.flow === 'IN' ? r.amount : -r.amount), 0));

    return {
      book: round2(book),
      bank: round2(book - net),
      difference: round2(net),
      unreconciledCount: unreconciled.length,
      total: rows.length,
    };
  }, [db, companyId, account, period.dateTo, rows, unreconciled]);

  const bankDateOf = (r) => draftDates[r.id] ?? r.date;

  /* The latest audit entry per row — later submits overwrite earlier ones in
     the map, and the full trail stays in db.bankDateAudit. */
  const auditByRow = useMemo(() => {
    const m = new Map();
    for (const a of db?.bankDateAudit || []) {
      if (Number(a?.companyId) !== Number(companyId)) continue;
      m.set(`${a.kind}:${a.sourceId}`, a);
    }
    return m;
  }, [db?.bankDateAudit, companyId]);

  /*
   * The bank-date history, from the server.
   *
   * It was written only into this browser's copy, which is emptied on every
   * reload, so "reconciled by whom, from which date" was gone the next time
   * anybody looked. The server records it in the same transaction as the
   * reconcile; this reads it back and names each row by this browser's ids.
   * Rows for movements the server has never seen (local-only) are kept.
   */
  const loadAudit = useCallback(async () => {
    if (!hasApiSession()) return;
    let rows = [];
    try {
      rows = (await listBankDateAudit())?.audit || [];
    } catch {
      return;
    }
    setDb((prev) => {
      const local = {
        PAYMENT: new Map((prev.payments || []).filter((p) => Number(p?.companyId) === Number(companyId) && p.backendPaymentId).map((p) => [String(p.backendPaymentId), p.id])),
        STATEMENT: new Map((prev.bankTransactions || []).filter((t) => Number(t?.companyId) === Number(companyId) && t.backendBankEntryId).map((t) => [String(t.backendBankEntryId), t.id])),
        CONTRA: new Map((prev.journalEntries || []).filter((j) => Number(j?.companyId) === Number(companyId) && j.backendEntryId).map((j) => [String(j.backendEntryId), j.id])),
      };
      const kindName = { PAYMENT: 'payment', STATEMENT: 'statement', CONTRA: 'contra' };
      const fromServer = rows
        .map((a, i) => {
          const localId = local[a.kind]?.get(String(a.sourceId));
          if (localId === undefined) return null;
          return {
            id: `srv-${a.id || i}`,
            companyId,
            kind: kindName[a.kind],
            sourceId: localId,
            voucherNo: a.voucherNo || '',
            transactionDate: a.transactionDate,
            previousBankDate: a.previousBankDate,
            bankDate: a.bankDate,
            action: a.action,
            by: a.by,
            at: a.at,
            fromServer: true,
          };
        })
        .filter(Boolean)
        // Oldest first, so the map above keeps the latest per row.
        .reverse();
      const kept = (prev.bankDateAudit || []).filter(
        (a) => Number(a?.companyId) !== Number(companyId) || (!a.fromServer && a.localOnly)
      );
      return { ...prev, bankDateAudit: [...kept, ...fromServer] };
    });
  }, [companyId, setDb]);

  useEffect(() => {
    loadAudit();
  }, [loadAudit]);

  const toggle = (id, on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(String(id));
      else next.delete(String(id));
      return next;
    });

  const allShownSelected = shown.length > 0 && shown.every((r) => r.reconciled || selected.has(String(r.id)));

  /* §9: sets Bank Date = Transaction Date for the unreconciled rows in hand —
     the selected ones, or all of them when nothing is selected. It stages;
     it never finalizes. */
  const autoReconcileSameDate = () => {
    const targets = unreconciled.filter((r) => (selected.size ? selected.has(String(r.id)) : true));
    if (!targets.length) return;
    setDraftDates((prev) => {
      const next = { ...prev };
      for (const r of targets) next[r.id] = r.date;
      return next;
    });
    setSelected(new Set(targets.map((r) => String(r.id))));
    notify.success(`${targets.length} row(s) staged with Bank Date = Transaction Date. Review, then Submit.`);
  };

  /* Submit is the one write. Everything before it was a draft. */
  const submit = async () => {
    const targets = unreconciled.filter((r) => selected.has(String(r.id)));
    if (!targets.length || saving) return;

    /* The confirmation boundary validates what it confirms: every row needs
       a real bank date — "the bank saw it on no date" is not a fact a
       reconciliation can record. */
    const dateless = targets.find((r) => !/^\d{4}-\d{2}-\d{2}$/.test(String(bankDateOf(r) || '')));
    if (dateless) {
      notify.error(`${dateless.number || dateless.ledgerName}: give it a bank date before submitting.`);
      return;
    }
    setSaving(true);

    /*
     * The server first, for every kind of movement it holds — payments,
     * statement lines and contras alike. Only payments were sent before; a
     * reconciled statement line or contra lived in this browser alone and read
     * unreconciled after the next reload. A row the server refuses is left
     * unreconciled here too and named below, rather than marked locally and
     * lost later. A row the server has never seen is marked locally only.
     */
    const serverIdOf = (r) => {
      if (r.kind === 'payment') return String((db.payments || []).find((p) => String(p.id) === String(r.sourceId))?.backendPaymentId || '').trim();
      if (r.kind === 'statement') return String((db.bankTransactions || []).find((t) => String(t.id) === String(r.sourceId))?.backendBankEntryId || '').trim();
      if (r.kind === 'contra') return String((db.journalEntries || []).find((j) => String(j.id) === String(r.sourceId))?.backendEntryId || '').trim();
      return '';
    };
    const accepted = [];
    const localOnly = [];
    const refused = [];
    for (const r of targets) {
      const serverId = serverIdOf(r);
      if (!serverId || !hasApiSession()) {
        localOnly.push(r);
        continue;
      }
      const call =
        r.kind === 'payment' ? reconcilePayment : r.kind === 'statement' ? reconcileBankBookEntry : reconcileJournalEntry;
      try {
        await call(serverId, { reconciled: true, bankDate: bankDateOf(r) });
        accepted.push(r);
      } catch (e) {
        refused.push({ r, reason: String(e?.message || e) });
      }
    }
    const marked = [...accepted, ...localOnly];

    const byKind = { payment: new Map(), contra: new Map(), statement: new Map() };
    for (const r of marked) byKind[r.kind]?.set(String(r.sourceId), bankDateOf(r));

    /*
     * The audit trail of the one thing this screen is allowed to change.
     *
     * A bank date is a claim about the bank's records, and a claim somebody
     * altered must say from what, to what, by whom and when — or the next
     * auditor is reading a number with no history. The transaction date is
     * recorded alongside precisely because it never changes: the pair proves
     * the accounting date survived the reconciliation.
     */
    const stamp = new Date().toISOString();
    const who = String(localStorage.getItem('userEmail') || '').trim() || 'User';
    // The server wrote the history for what it accepted; this browser keeps
    // it only for movements the server does not hold.
    const auditRows = localOnly.map((r) => ({
      companyId,
      kind: r.kind,
      sourceId: r.sourceId,
      voucherNo: r.number || '',
      accountId: r.accountId,
      transactionDate: r.date,
      previousBankDate: r.bankDate || r.date,
      bankDate: bankDateOf(r),
      action: 'RECONCILED',
      by: who,
      at: stamp,
      localOnly: true,
    }));

    setDb((prev) => {
      let nextAuditId = (prev.bankDateAudit || []).reduce((m, a) => Math.max(m, Number(a?.id || 0)), 0);
      return {
        ...prev,
        payments: (prev.payments || []).map((p) =>
          byKind.payment.has(String(p.id)) ? { ...p, reconciled: true, bankDate: byKind.payment.get(String(p.id)) } : p
        ),
        journalEntries: (prev.journalEntries || []).map((j) =>
          byKind.contra.has(String(j.id)) ? { ...j, reconciled: true, bankDate: byKind.contra.get(String(j.id)) } : j
        ),
        bankTransactions: (prev.bankTransactions || []).map((t) =>
          byKind.statement.has(String(t.id)) ? { ...t, reconciled: true, bankDate: byKind.statement.get(String(t.id)) } : t
        ),
        bankDateAudit: [...(prev.bankDateAudit || []), ...auditRows.map((a) => ({ ...a, id: ++nextAuditId }))],
      };
    });

    setSelected(new Set(refused.map(({ r }) => String(r.id))));
    setDraftDates({});
    setSaving(false);
    if (marked.length) notify.success(`${marked.length} transaction(s) reconciled.`);
    if (refused.length) {
      notify.error(
        `${refused.length} could not be saved and ${refused.length === 1 ? 'is' : 'are'} still unreconciled: ${refused[0].reason}`
      );
    }
    loadAudit();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        entity="bank"
        title="Bank Reconciliation"
      />

      {/* Account first, Period second, Import Statement third — one line,
          the specification's order. */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 sm:w-72">
          <PopupSelect
            label="Account"
      title="accounts"
            value={String(accountInList || '')}
            onChange={(next) => {
              setAccountId(String(next || ''));
              setSelected(new Set());
              setDraftDates({});
            }}
            options={accounts.map((a) => ({ value: String(a.id), label: String(a.name || '') }))}
            placeholder="Select account"
            showValueSubtext={false}
          />
        </div>
        <div className="min-w-0 sm:w-56" ref={periodRef}>
          <PopupSelect
            label="Period"
            title="periods"
            value={period.period}
            onChange={(next) => {
              if (next === 'custom') openCustomRange();
              else {
                period.setPeriod(String(next || 'all'));
                setSelected(new Set());
              }
            }}
            options={LIST_PERIODS.map((p) => ({ value: p.key, label: p.label }))}
            placeholder="All time"
            showValueSubtext={false}
          />
          {period.period === 'custom' ? (
            <button type="button" className="ui-btn ui-btn-secondary mt-2" onClick={openCustomRange}>
              Edit dates
            </button>
          ) : null}
          {rangeDraft ? (
            <Popover anchorRef={periodRef} onClose={() => setRangeDraft(null)} minWidth={280} labelledBy="reconciliation-range-title">
              <div className="space-y-3 p-3">
                <div id="reconciliation-range-title" className="font-semibold">Custom range</div>
                <label className="block text-sm">From
                  <input type="date" className="ui-input mt-1 w-full" value={rangeDraft.from} onChange={(event) => setRangeDraft({ ...rangeDraft, from: event.target.value })} />
                </label>
                <label className="block text-sm">To
                  <input type="date" className="ui-input mt-1 w-full" min={rangeDraft.from || undefined} value={rangeDraft.to} onChange={(event) => setRangeDraft({ ...rangeDraft, to: event.target.value })} />
                </label>
                <div className="flex justify-end gap-2">
                  <button type="button" className="ui-btn ui-btn-secondary" onClick={() => setRangeDraft(null)}>Cancel</button>
                  <button type="button" className="ui-btn ui-btn-primary" disabled={!validRange} data-write-allowed onClick={applyCustomRange}>Apply</button>
                </div>
              </div>
            </Popover>
          ) : null}
        </div>
        {onImportStatement ? (
          <button type="button" onClick={() => onImportStatement(String(account.id))} disabled={!canImportStatement} title={!canImportStatement ? 'Select an active cash or bank account before importing a statement.' : undefined} className="ui-btn ui-btn-primary">
            <Upload size={16} aria-hidden="true" /> Import Statement
          </button>
        ) : null}
      </div>

      {onImportStatement && account && !canImportStatement ? (
        <p className="ui-muted text-sm">Select an active cash or bank account to import a statement.</p>
      ) : null}

      {!account ? (
        <EmptyState
          title="Pick an account"
          message="Reconciliation is one account at a time — choose the bank or cash account the statement belongs to."
        />
      ) : (
        <>
          {pendingCount > 0 ? (
            <p role="status" className="ui-card p-3 text-sm">
              {pendingCount} statement {pendingCount === 1 ? 'row needs' : 'rows need'} allocation. Categorise in Cash &amp; Bank before reconciling.
            </p>
          ) : null}
          {/* Book, bank, difference, and how many rows stand between them. */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="ui-card p-4">
              <div className="ui-caption">Book balance{period.dateTo ? ` (as on ${formatDateIn(period.dateTo)})` : ''}</div>
              <div className="ui-money-lg mt-1">{formatMoney(summary.book, currentCompany)}</div>
            </div>
            <div className="ui-card p-4">
              <div className="ui-caption">Bank statement balance</div>
              <div className="ui-money-lg mt-1">{formatMoney(summary.bank, currentCompany)}</div>
            </div>
            <div
              className="ui-card p-4"
              style={Math.abs(summary.difference) > 0.005 ? { borderColor: 'rgb(var(--neg))' } : undefined}
            >
              <div className="ui-caption">Difference</div>
              <div
                className={`ui-money-lg mt-1 ${Math.abs(summary.difference) > 0.005 ? 'text-[rgb(var(--neg-ink))]' : 'text-[rgb(var(--pos-ink))]'}`}
              >
                {formatMoney(summary.difference, currentCompany)}
              </div>
            </div>
            <div className="ui-card p-4">
              <div className="ui-caption">Unreconciled transactions</div>
              <div className="ui-money-lg mt-1">
                {summary.unreconciledCount} of {summary.total}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="ui-segmented" role="tablist" aria-label="Reconciliation view">
              {[
                { value: 'all', label: `All Transactions (${rows.length})` },
                { value: 'unreconciled', label: `Unreconciled (${unreconciled.length})` },
                { value: 'reconciled', label: `Reconciled (${reconciled.length})` },
              ].map((t) => (
                <button
                  key={t.value}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.value}
                  data-active={tab === t.value || undefined}
                  onClick={() => setTab(t.value)}
                  className="ui-segment"
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={autoReconcileSameDate}
              disabled={!unreconciled.length}
              className="ui-btn ui-btn-secondary"
      title="Stage Bank Date = Transaction Date for the rows in hand. Nothing is final until Submit."
            >
              <Wand2 size={16} aria-hidden="true" /> Auto Reconcile (Same Date)
            </button>
          </div>

          <div className="ui-card overflow-hidden">
            <div className="ui-table-scroll">
              <table className="ui-table ui-table-wide">
                <thead>
                  <tr>
                    <th scope="col" className="w-10">
                      <input
                        type="checkbox"
                        className="ui-checkbox"
                        aria-label="Select every unreconciled row shown"
                        checked={allShownSelected && shown.some((r) => !r.reconciled)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? new Set(shown.filter((r) => !r.reconciled).map((r) => String(r.id)))
                              : new Set()
                          )
                        }
                      />
                    </th>
                    <th scope="col">Date</th>
                    <th scope="col">Description</th>
                    <th scope="col">Voucher No.</th>
                    <th scope="col">Type</th>
                    <th scope="col" className="text-end">Amount (₹)</th>
                    <th scope="col">Transaction Date</th>
                    <th scope="col">Bank Date</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 ? (
                    <tr>
                      <td colSpan={9}>
                        <EmptyState
      title="Nothing here"
                          message="Payments, receipts, contras and imported lines for this account appear here with their bank dates."
                        />
                      </td>
                    </tr>
                  ) : (
                    shown.map((r) => {
                      const done = r.reconciled;
                      return (
                        <tr key={r.id}>
                          <td>
                            {done ? null : (
                              <input
                                type="checkbox"
                                className="ui-checkbox"
                                aria-label={`Select ${r.number || r.ledgerName}`}
                                checked={selected.has(String(r.id))}
                                onChange={(e) => toggle(r.id, e.target.checked)}
                              />
                            )}
                          </td>
                          <td>{formatDateIn(r.date)}</td>
                          <td className="truncate">{r.ledgerName}</td>
                          <td className="ui-mono">{r.number || '—'}</td>
                          <td>
                            <span className={TYPE_STYLE[r.type] || ''}>{r.type}</span>
                          </td>
                          <td className={`ui-money ${TYPE_STYLE[r.type] || ''}`}>
                            {r.type === 'Payment' ? '−' : ''}
                            {formatMoney(r.amount, currentCompany)}
                          </td>
                          {/* The book's date. Never overwritten — §8. */}
                          <td>{formatDateIn(r.date)}</td>
                          <td>
                            {done ? (
                              (() => {
                                const audit = auditByRow.get(`${r.kind}:${r.sourceId}`);
                                const moved = String(r.bankDate || r.date) !== String(r.date);
                                return (
                                  <span
      title={
                                      audit
                                        ? `Reconciled by ${audit.by} on ${formatDateIn(audit.at)} — bank date ${formatDateIn(audit.bankDate)}, transaction date ${formatDateIn(audit.transactionDate)}`
                                        : undefined
                                    }
                                  >
                                    {formatDateIn(r.bankDate || r.date)}
                                    {moved ? <span className="ui-caption ms-1">(txn {formatDateIn(r.date)})</span> : null}
                                  </span>
                                );
                              })()
                            ) : (
                              <input
                                type="date"
                                className="ui-input w-36 text-sm ui-ctl-compact"
                                aria-label={`Bank date for ${r.number || r.ledgerName}`}
                                value={bankDateOf(r)}
                                onChange={(e) => setDraftDates((prev) => ({ ...prev, [r.id]: e.target.value }))}
                              />
                            )}
                          </td>
                          <td>
                            <StatusPill status={done ? 'Reconciled' : 'Unreconciled'} />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* The staging bar: visible only while a decision is pending, and
              Submit is the only thing on the page that writes. */}
          {selected.size > 0 ? (
            <div className="ui-card sticky bottom-4 flex flex-wrap items-center gap-3 p-3 shadow-lg">
              <span className="text-sm font-medium">{selected.size} transaction(s) selected</span>
              <button
                type="button"
                className="ui-btn ui-btn-secondary"
                onClick={() =>
                  setDraftDates((prev) => {
                    const next = { ...prev };
                    for (const r of unreconciled) if (selected.has(String(r.id))) next[r.id] = r.date;
                    return next;
                  })
                }
              >
                <CalendarCheck size={16} aria-hidden="true" /> Bulk Reconcile — Bank Date = Transaction Date
              </button>
              <div className="ms-auto flex items-center gap-2">
                <button
                  type="button"
                  className="ui-btn ui-btn-secondary"
                  onClick={() => {
                    setSelected(new Set());
                    setDraftDates({});
                  }}
                >
                  Cancel
                </button>
                <button type="button" className="ui-btn ui-btn-primary" disabled={saving} onClick={submit}>
                  {saving ? 'Submitting…' : `Submit ${selected.size} as reconciled`}
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
