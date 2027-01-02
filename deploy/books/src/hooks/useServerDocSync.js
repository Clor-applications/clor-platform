import { localDocuments } from '../utils/documentItems';
import { linkOrderCustomers } from '../../../../packages/ui/src/hooks/salesOrderCustomers';
import { useEffect, useState, useRef } from 'react';
import { mapJournalEntry, mapLedgerAccount, mergeJournalData } from '../../../../packages/ui/src/hooks/journalHydration';
import { listAllPages } from '../../../../packages/ui/src/api/paging';
import { mapPayment } from '../utils/mapPayment';
import { partyGstRegistration } from '../utils/gst';

import { hasApiSession, listDocsApi } from '../api/purchaseDocs';
import { listInvoicesApi } from '../api/invoices';
import {
  COLLECTION_FOR_KIND,
  listCustomers,
  listDeliveryChallans,
  listFixedAssets,
  listItems,
  listOrgMasters,
  listSalesmen,
  listVendors,
} from '../api/masters';
import { listPaymentModes, listPayments } from '../api/payments';
import { listBankBook } from '../api/bankBook';
import { listPosDayCloses } from '../api/posDayClose';
import { listSchedules } from '../api/recurring';
import { getFiscalYears, getJournalEntries, getLedgerAccounts } from '../api/ledger';

/**
 * Pull-hydration: documents saved to the server come BACK on a fresh browser.
 *
 * Write-through alone closed only half the localStorage risk — a new browser
 * profile still opened onto empty lists while the server held the books. On
 * sign-in this fetches every server-backed document kind and merges the ones
 * the local db does not know yet.
 *
 * Merge rules, deliberately additive:
 * - match by backend id first, then by document number — a doc the browser
 *   already has (it wrote it) is never duplicated;
 * - nothing local is ever deleted here. Legacy local-only documents stay
 *   until their owner deals with them; hydration must never eat data.
 */

const num = (v) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const mapCommon = (d, companyId, idKey) => ({
  companyId,
  [idKey]: d.id,
  number: d.number,
  date: d.date,
  dueDate: d.dueDate || '',
  refNo: d.refNo || '',
  refDate: d.refDate || '',
  status: d.status || 'Unpaid',
  subtotal: num(d.subtotal),
  cgstTotal: num(d.cgstTotal),
  sgstTotal: num(d.sgstTotal),
  igstTotal: num(d.igstTotal),
  gstTotal: num(d.gstTotal),
  total: num(d.total),
  /* Invoices call it `paidAmount`, bills and notes call it `settledAmount`.
     Reading only the second meant every hydrated invoice arrived showing
     nothing paid, however much had been received against it. */
  paidAmount: num(d.paidAmount ?? d.settledAmount),
  items: Array.isArray(d.items) ? d.items : [],
  partyId: d.partyId || '',
  warehouseId: d.warehouseId,
  againstDocId: d.againstDocId || '',
  branchId: d.branchId || '',
  description: d.description || '',
  tdsAmount: num(d.tdsAmount),
  tdsLedgerId: d.tdsLedgerId || '',
  tdsLedgerName: d.tdsLedgerName || '',
  placeOfSupplyState: d.placeOfSupplyState || '',
  taxType: d.taxType || '',
  createdAt: d.createdAt,
  hydratedFromServer: true,
});

const GST_REGISTRATION = {
  REGULAR: 'Registered',
  COMPOSITION: 'Composition',
  UNREGISTERED: 'Unregistered',
  SEZ: 'SEZ',
  OVERSEAS: 'Overseas',
};

/** A server party as the browser's books store one. */
const mapParty = (p, companyId) => ({
  companyId,
  backendPartyId: p.id,
  name: p.name || '',
  displayName: p.legalName || p.name || '',
  gstin: p.gstin || '',
  gstRegistration: partyGstRegistration(p),
  email: p.email || '',
  phone: p.phone || '',
  contactPerson: p.contactPerson || '',
  msmeNumber: String(p.msmeNumber || '').trim(),
  msmeRegistered: Boolean(String(p.msmeNumber || '').trim()),
  billingAddress: {
    line1: p.billingLine1 || '',
    line2: p.billingLine2 || '',
    city: p.billingCity || '',
    state: p.billingState || p.placeOfSupplyState || '',
    pincode: p.billingPincode || '',
    country: p.billingCountry || 'India',
  },
  openingBalance: num(p.openingBalance),
  openingBalanceType: p.openingBalanceType === 'CR' ? 'Cr' : 'Dr',
  balance: 0,
  hydratedFromServer: true,
});

// Legacy browsers could retain the non-inventory setting from an obsolete
// Service classification. Apply this authorised repair once per cached item.
const repairCycleTracking = (row, server) => {
  if (server.backendItemId !== 'cmuhdyc970005glg6mykesktb' || server.type !== 'Goods' ||
      String(server.code) !== '20000' || row.cycleInventoryRepairApplied) return row;
  return { ...row, trackInventory: true, cycleInventoryRepairApplied: true };
};

const mapItem = (it, companyId) => ({
  companyId,
  backendItemId: it.id,
  code: it.code || '',
  name: it.name || '',
  description: it.description || '',
  type: String(it.itemType || '').toUpperCase() === 'CAPITAL_ASSET' ? 'Capital Asset' : String(it.itemType || '').toUpperCase() === 'SERVICE' ? 'Service' : 'Goods',
  unit: it.unit || 'Pcs',
  hsnSac: it.hsnSac || '',
  gstRate: num(it.gstRate),
  salePrice: num(it.salePrice),
  purchasePrice: num(it.purchasePrice),
  openingQty: num(it.openingQty),
  ...(it.category != null && { category: it.category }),
  ...(it.openingWarehouseId != null && { openingWarehouseId: it.openingWarehouseId }),
  ...(it.openingBranchId != null && { openingBranchId: it.openingBranchId }),
  ...(it.openingRate != null && { openingRate: num(it.openingRate), openingValue: num(it.openingQty) * num(it.openingRate) }),
  ...(it.openingDate != null && { openingDate: it.openingDate }),
  stock: num(it.openingQty),
  reorderLevel: num(it.reorderLevel),
  trackingType: String(it.trackBy || 'NONE').toUpperCase(),
  hydratedFromServer: true,
});

/**
 * Masters, fetched the same way documents are.
 *
 * Without these a browser that had never seen this company — a new machine, a
 * cleared site, a different URL for the same server — opened onto documents
 * with no customers, no vendors and no items behind them: the invoice list
 * showed a customer name because the invoice carries one, while the customer
 * list was empty and no new invoice could be raised against them.
 *
 * The chart of accounts does not have to be built here. normalizeDB gives any
 * party without a ledger one, and it runs on every write.
 */
const MASTER_KINDS = [
  ['customers', 'backendPartyId', listCustomers, (r) => r?.customers, mapParty],
  ['vendors', 'backendPartyId', listVendors, (r) => r?.vendors, mapParty],
  ['items', 'backendItemId', listItems, (r) => r?.items, mapItem],
];

/**
 * The six reference lists, hydrated by name the same way a customer is.
 *
 * They arrive from one endpoint keyed by kind, so unlike the masters above
 * there is nothing to fetch per collection — the rows are split on the way in.
 */
const REFERENCE_COLLECTIONS = Object.values(COLLECTION_FOR_KIND).map((collection) => [collection, 'backendMasterId']);

/**
 * Written through and never read back.
 *
 * A challan, a salesman and a fixed asset were each given a table so they would
 * stop living in one browser — and then nothing fetched them, which fixes only
 * half of the problem it was meant to fix: the server holds the record and a
 * fresh browser still opens onto an empty list.
 *
 * Payments are the worst of the four. They are created through the API and
 * never read back, so a new machine showed no receipts, no payments, and — now
 * that reconciliation exists — an empty book side against a full statement,
 * which would report every line as money nobody had recorded.
 */
const mapChallan = (d, companyId) => ({
  companyId,
  backendDocId: d.id,
  number: d.number,
  date: d.date,
  customerId: d.partyId || '',
  customerName: d.partyName || '',
  purpose: String(d.purpose || '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase()),
  vehicleNo: d.vehicleNo || '',
  notes: d.notes || '',
  items: Array.isArray(d.items) ? d.items : [],
  value: num(d.total ?? d.subtotal),
  status: d.status || 'Open',
  warehouseId: d.warehouseId || '',
  branchId: d.branchId || '',
  againstDocId: d.againstDocId || '',
  createdAt: d.createdAt,
  hydratedFromServer: true,
  sourceSalesOrderBackendId: d.sourceSalesOrderBackendId || '',
});

const mapSalesman = (r, companyId) => ({
  companyId,
  backendSalesmanId: r.id,
  name: r.name,
  phone: r.phone || '',
  email: r.email || '',
  commissionPct: num(r.commissionRate),
  active: r.isActive !== false,
  createdAt: r.createdAt,
  hydratedFromServer: true,
});

const mapFixedAsset = (r, companyId) => ({
  companyId,
  backendAssetId: r.id,
  name: r.name,
  category: r.category || '',
  purchaseDate: r.purchaseDate || '',
  cost: num(r.cost),
  salvageValue: num(r.salvageValue),
  method: r.depreciationMethod || '',
  rate: num(r.depreciationRate),
  usefulLifeYears: r.usefulLifeYears ?? null,
  accumulatedDepreciation: num(r.accumulatedDepreciation),
  status: r.status || 'Active',
  createdAt: r.createdAt,
  hydratedFromServer: true,
});

/**
 * A recurring schedule as the browser's screen stores one.
 *
 * The server owns the schedule and raises its invoices; the local row exists so
 * the screen keeps working. `active` rather than `isActive` because that is
 * what the screen has always called it.
 */
const mapSchedule = (r, companyId) => ({
  companyId,
  backendScheduleId: r.id,
  name: r.name || '',
  customerId: r.partyId || '',
  customerName: r.partyName || '',
  branchId: r.branchId || '',
  warehouseId: r.warehouseId || '',
  frequency: r.frequency || 'MONTHLY',
  interval: Number(r.interval) || 1,
  nextRunDate: r.nextRunDate || '',
  endDate: r.endDate || null,
  maxOccurrences: r.maxOccurrences ?? null,
  generatedCount: Number(r.generatedCount) || 0,
  dueDays: Number.isFinite(Number(r.dueDays)) ? Number(r.dueDays) : 30,
  active: r.isActive !== false,
  notes: r.notes || '',
  items: Array.isArray(r.template?.items) ? r.template.items : [],
  subtotal: num(r.template?.subtotal),
  cgstTotal: num(r.template?.cgstTotal),
  sgstTotal: num(r.template?.sgstTotal),
  igstTotal: num(r.template?.igstTotal),
  gstTotal: num(r.template?.gstTotal),
  total: num(r.template?.total),
  lastRunAt: r.lastRunAt || null,
  createdAt: r.createdAt,
  hydratedFromServer: true,
});

/**
 * A cash or bank book line as the browser stores one.
 *
 * `cashBankAccountId` and `ledgerId` are the browser's own numeric chart ids
 * and mean nothing on the server, so what comes back carries the server ledger
 * ids and the cash-book screen resolves them against its chart. A line whose
 * account cannot be resolved locally is still hydrated — losing it would be
 * worse than showing it under an account the browser has not caught up with.
 */
const mapBankEntry = (r, companyId) => ({
  companyId,
  backendBankEntryId: r.id,
  serverLinkedPaymentId: r.linkedPaymentId || null,
  serverLedgerAccountId: r.ledgerAccountId,
  serverContraLedgerAccountId: r.contraLedgerAccountId || null,
  date: String(r.date || '').slice(0, 10),
  direction: String(r.direction || 'IN').toUpperCase(),
  amount: num(r.amount),
  narration: r.narration || '',
  description: r.narration || '',
  reference: r.reference || '',
  source: r.source || 'MANUAL',
  branchId: r.branchId || null,
  imported: r.source === 'STATEMENT',
  importBatchId: r.statementImport?.batchId,
  importFileName: r.statementImport?.fileName,
  sourceRow: r.statementImport?.row,
  originalDate: r.statementImport?.originalDate,
  reconciled: r.reconciled === true,
  bankDate: r.bankDate || null,
  statementRef: r.statementRef || '',
  createdAt: r.createdAt,
  hydratedFromServer: true,
});

/**
 * [db collection, backend id field, fetcher, pick, mapper]
 *
 * Split by what makes a row the same row. A challan carries a number, so a
 * challan the browser wrote is recognised by it; a salesman has only a name.
 * Getting that wrong duplicates: the same person under two ids, and a
 * commission report that counts their invoices once each.
 */
const WRITE_THROUGH_BY_NUMBER = [
  ['deliveryChallans', 'backendDocId', listDeliveryChallans, (r) => r?.documents, mapChallan],
];

const WRITE_THROUGH_BY_NAME = [
  ['chartOfAccounts', 'backendLedgerId', () => getLedgerAccounts(true), (r) => r?.accounts || r?.ledgers, mapLedgerAccount],
  ['recurringTemplates', 'backendScheduleId', listSchedules, (r) => r?.schedules, mapSchedule],
  ['salesmen', 'backendSalesmanId', listSalesmen, (r) => r?.salesmen, mapSalesman],
  ['fixedAssets', 'backendAssetId', listFixedAssets, (r) => r?.assets, mapFixedAsset],
];

const WRITE_THROUGH_KINDS = [...WRITE_THROUGH_BY_NUMBER, ...WRITE_THROUGH_BY_NAME];

/** kind → [db collection, backend id field, party field, extra mapper] */
const KINDS = [
  ['bill', 'bills', 'backendDocId', 'vendorName', (d) => ({
    vendorGstin: d.partyGstin || '',
    sourcePurchaseOrderId: d.sourcePurchaseOrderId ?? null,
    customFields: d.customFields || {},
    dimensions: d.dimensions || [],
    tdsNatureCode: d.tdsNatureCode || '',
    tdsSection: d.tdsSectionCode || '',
    tdsRate: num(d.tdsRate),
  })],
  ['expense', 'expenses', 'backendDocId', 'vendorName', (d) => ({ category: d.category || '', description: d.description || '', taxableTotal: num(d.subtotal) })],
  ['estimate', 'estimates', 'backendDocId', 'customerName', (d) => ({ validUntil: d.validUntil || '', dueDate: d.validUntil || d.dueDate || '' })],
  ['purchaseOrder', 'purchaseOrders', 'backendDocId', 'vendorName', (d) => ({ expectedDate: d.expectedDate || '', warehouseId: d.warehouseId || '', notes: d.notes || '', sourceReorderAlert: Boolean(d.sourceReorderAlert) })],
  ['salesOrder', 'salesOrders', 'backendDocId', 'customerName', (d) => ({ expectedDate: d.expectedDate || '', warehouseId: d.warehouseId || '', sourceEstimateBackendId: d.sourceEstimateBackendId || '' })],
  ['creditNote', 'creditNotes', 'backendDocId', 'customerName', (d) => ({ originalInvoiceNumber: d.refNo || '', originalInvoiceDate: d.refDate || '', customerGstin: d.partyGstin || '' })],
  ['debitNote', 'debitNotes', 'backendDocId', 'vendorName', (d) => ({
    originalBillNumber: d.originalBillNumber || d.refNo || '',
    vendorGstin: d.partyGstin || '',
    settlementMode: d.settlementMode,
    billIds: d.billIds,
    allocations: d.allocations,
  })],
];

export function useServerDocSync({ enabled, currentCompanyId, setDb }) {
  // One sync per session per company: hydration is a boot concern, not a poll.
  const syncedFor = useRef('');
  const [approvalRevision, setApprovalRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setApprovalRevision(n => n + 1);
    window.addEventListener('books:approval-changed', refresh);
    return () => window.removeEventListener('books:approval-changed', refresh);
  }, []);

  useEffect(() => {
    const key = currentCompanyId ? String(currentCompanyId) + ':' + approvalRevision : '';
    if (!enabled || !key || !hasApiSession()) return;
    if (syncedFor.current === key) return;
    syncedFor.current = key;

    /**
     * The claim above is released again if this run does not finish.
     *
     * It used to be permanent, and the run that made it almost never got to
     * use it: the effect is set up, torn down and set up again during boot
     * (React's development remount, and again when the company id arrives),
     * so the run holding the claim was cancelled while its fetches were still
     * in the air and dropped every document it had just downloaded. Each
     * later run then found the key already claimed and returned immediately.
     * The result was hydration that never once merged anything — an invoice,
     * a customer and a payment sat on the server, and the browser showed
     * empty lists with no way to ever see them.
     */
    let cancelled = false;
    let merged = false;

    (async () => {
      const collected = {};
      const problems = [];
      const readJournals = async (type, label) => {
        try {
          const result = await listAllPages(({ limit, offset }) =>
            getJournalEntries(limit, type, offset, true).then((page) => page?.entries || []));
          if (!result.complete) problems.push({ what: label, kind: 'short' });
          return result.rows;
        } catch (error) {
          if (![400, 401, 403, 404].includes(Number(error?.status))) problems.push({ what: label, kind: 'failed' });
          return [];
        }
      };
      // Only replace the posting snapshot after the last page has arrived.
      const allEntries = [];
      try {
        const seen = new Set();
        let cursor = '';
        do {
          const page = await getJournalEntries(200, '', { allBranches: true, cursor });
          if (!Array.isArray(page?.entries)) throw new Error('Incomplete journal page');
          allEntries.push(...page.entries);
          cursor = page.nextCursor || '';
          if (cursor && seen.has(cursor)) throw new Error('Repeated journal cursor');
          seen.add(cursor);
        } while (cursor && !cancelled);
        if (cancelled) return;
        collected.postedLedgerEntries = allEntries.filter(entry => !['MANUAL','JOURNAL','PAYROLL_RUN'].includes(entry.sourceDocType))
          .map(entry => ({ ...entry, companyId: currentCompanyId }));
      } catch (error) {
        if (![400, 401, 403, 404].includes(Number(error?.status))) problems.push({ what: 'ledger postings', kind: 'failed' });
      }
      const journalPending = readJournals('MANUAL', 'journal entries');
      const payrollPending = readJournals('PAYROLL_RUN', 'Payroll journals');
      const modesPending = listPaymentModes({ includeBranch: true }).catch(() => []);

      for (const [kind, collection, idKey, partyField, extra] of KINDS) {
        try {
          const docs = await listDocsApi(kind);
          collected[collection] = docs.map((d) => ({
            ...mapCommon(d, currentCompanyId, idKey),
            [partyField]: d.partyName || '',
            [partyField === 'vendorName' ? 'vendorId' : 'customerId']: d.partyId || '',
            partyGstin: d.partyGstin || '',
            ...(extra ? extra(d) : {}),
          }));
        } catch {
          // A kind that fails (permissions, feature off) hydrates nothing;
          // the rest still land.
        }
      }

      for (const [collection, , fetcher, pick, mapper] of [...MASTER_KINDS, ...WRITE_THROUGH_KINDS]) {
        try {
          const rows = pick(await fetcher()) || [];
          collected[collection] = rows.map((r) => mapper(r, currentCompanyId));
        } catch {
          // Same rule as the documents: what does not arrive hydrates nothing.
        }
      }

      try {
        // Cash & Bank can read configured payment modes independently of the
        // chart permission. Give any missing row its server identity so the
        // account list, reconciliation and ledger link address the same cash.
        const modes = await modesPending;
        const accounts = collected.chartOfAccounts || [];
        const known = new Set(accounts.map((account) => account.backendLedgerId));
        collected.chartOfAccounts = [...accounts, ...modes
          .filter((mode) => mode.id && !known.has(String(mode.id)))
          .map((mode) => mapLedgerAccount({ ...mode, accountType: 'ASSET', isActive: true }, currentCompanyId))];
      } catch {
        /* The chart or existing local data remains usable. */
      }

      try {
        /*
         * The till counts, so the owner can review them anywhere.
         *
         * A day closed at the counter looked never closed on the back-office
         * machine, and the over/short figure — the point of the exercise — was
         * only ever on the till that produced it.
         */
        const closes = (await listPosDayCloses())?.dayCloses || [];
        collected.posDayCloses = closes.map((d) => ({
          companyId: currentCompanyId,
          backendDayCloseId: String(d.id),
          date: String(d.date || '').slice(0, 10),
          invoices: num(d.invoices),
          cash: num(d.cash),
          upi: num(d.upi),
          card: num(d.card),
          total: num(d.total),
          countedCash: num(d.countedCash),
          overShort: num(d.overShort),
          denomCounts: d.denomCounts && typeof d.denomCounts === 'object' ? d.denomCounts : {},
          closedAt: d.closedAt,
          hydratedFromServer: true,
        }));
      } catch {
        /* same rule: what does not arrive hydrates nothing */
      }

      try {
        /*
         * How far the books are closed, as the server holds it.
         *
         * The server is what refuses a posting into a closed period, so its
         * answer is the real one. Without this, a year closed on one machine
         * looked open on every other — the screen would offer to close it
         * again and the postings would be refused with no explanation.
         */
        const years = (await getFiscalYears())?.fiscalYears || [];
        collected.fyLocks = years
          .filter((y) => y?.lockedThrough)
          .map((y) => ({ companyId: currentCompanyId, fyName: String(y.name), upTo: String(y.lockedThrough).slice(0, 10) }));
      } catch {
        /* same rule: what does not arrive hydrates nothing */
      }

      for (const [collection, type, pending] of [
        ['journalEntries', 'MANUAL', journalPending],
        ['payrollJournalEntries', 'PAYROLL_RUN', payrollPending],
      ]) {
        try {
          const entries = ((await pending) || []).filter((entry) => entry.sourceDocType === type);
          if (type === 'MANUAL' && collected.postedLedgerEntries) {
            entries.push(...allEntries.filter(entry => entry.sourceDocType === 'JOURNAL'));
          }
          collected[collection] = entries.map(entry => ({ ...mapJournalEntry(entry, currentCompanyId),
            refNo: entry.refNo || '', refDate: entry.refDate || '' }));
        } catch {
          // The page loader records errors alongside the rest of the report.
        }
      }

      try { collected.ledgerAccounts = (await getLedgerAccounts())?.accounts || []; } catch { /* Existing local bindings remain valid offline. */ }

      try {
        const result = await listAllPages(({ limit, offset }) => listBankBook('', { limit, offset }).then((page) => page?.entries || []));
        collected.bankTransactions = result.rows.map((r) => mapBankEntry(r, currentCompanyId));
        if (!result.complete) problems.push({ what: 'bank statements', kind: 'short' });
      } catch {
        /* same rule: what does not arrive hydrates nothing */
      }

      try {
        /*
         * Both directions. `listPayments` defaults to receipts, so asking once
         * would have hydrated the money coming in and quietly left out the
         * money going out.
         */
        const [receipts, paid] = await Promise.all([
          listPayments({ direction: 'RECEIPT' }).catch(() => []),
          listPayments({ direction: 'PAYMENT' }).catch(() => []),
        ]);
        collected.payments = [...receipts, ...paid].map((p) => mapPayment(p, currentCompanyId));
      } catch {
        /* same rule: what does not arrive hydrates nothing */
      }

      try {
        const rows = (await listOrgMasters())?.masters || [];
        for (const r of rows) {
          const collection = COLLECTION_FOR_KIND[r.kind];
          if (!collection) continue;
          if (!collected[collection]) collected[collection] = [];
          collected[collection].push({
            // `data` first so a stored payload can never overwrite the identity
            // the server keeps in its own columns.
            ...(r.data && typeof r.data === 'object' ? r.data : {}),
            companyId: currentCompanyId,
            backendMasterId: r.id,
            name: r.name,
            active: r.isActive !== false,
            hydratedFromServer: true,
          });
        }
      } catch {
        /* same rule: what does not arrive hydrates nothing */
      }

      try {
        const invoices = await listInvoicesApi();
        collected.invoices = invoices.map((d) => ({
          ...mapCommon(d, currentCompanyId, 'backendInvoiceId'),
          ...(d.posSale ? {
            paymentOptionName: d.paymentOptionName, paymentOptionId: d.paymentOptionId,
            posSale: true, tender: d.tender, customerMobile: d.customerMobile || '',
            posFields: d.posFields || [],
            rewardPoints: num(d.rewardPoints), createdAt: d.createdAt,
          } : {}),
          customerName: d.partyName || d.customerName || '',
          customerId: d.customerId || d.partyId || '',
          // The GST returns read these; without them every sale read back from the server is filed as B2C.
          customerGstin: d.customerGstin || '',
          supplyType: d.supplyType || '',
          reverseCharge: Boolean(d.reverseCharge),
          sourceSalesOrderId: /^\d+$/.test(String(d.sourceSalesOrderId ?? '')) ? d.sourceSalesOrderId : null,
          sourceSalesOrderBackendId: d.sourceSalesOrderId && !/^\d+$/.test(String(d.sourceSalesOrderId))
            ? String(d.sourceSalesOrderId) : null,
        }));
      } catch {
        /* same: partial hydration beats none */
      }

      if (cancelled) return;

      setDb((prev) => {
        const next = { ...prev, syncProblems: problems };
        if (collected.ledgerAccounts?.length) {
          const chart = [...(prev.chartOfAccounts || [])];
          let nextAccountId = chart.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0);
          for (const server of collected.ledgerAccounts) {
            const byId = chart.find(row => Number(row.companyId) === Number(currentCompanyId) && [row.serverLedgerAccountId, row.backendLedgerId].some(id => String(id || '') === String(server.id)));
            const names = chart.filter(row => Number(row.companyId) === Number(currentCompanyId) && !row.serverLedgerAccountId && String(row.name || '').trim().toLowerCase() === String(server.name || '').trim().toLowerCase());
            const existing = byId || (names.length === 1 ? names[0] : null);
            const accountClass = ({ ASSET: 'Asset', LIABILITY: 'Liability', EQUITY: 'Liability', INCOME: 'Income', EXPENSE: 'Expense' })[server.accountType] || 'Asset';
            const defaultGroup = ({ CASH: 'Cash-in-Hand', BANK: 'Bank Accounts', AR: 'Sundry Debtors', AP: 'Sundry Creditors', SALES: 'Sales Accounts', PURCHASES: 'Purchase Accounts', STOCK: 'Inventory', TDS_PAYABLE: 'TDS Payable', TDS_RECEIVABLE: 'TDS Receivable' })[server.controlKind] || (server.accountType === 'EQUITY' ? 'Capital Account' : ({ Asset: 'Current Assets', Liability: 'Current Liabilities', Income: 'Indirect Income', Expense: 'Indirect Expenses' })[accountClass]);
            const groups = (prev.accountGroups || []).filter(group => Number(group.companyId) === Number(currentCompanyId));
            const types = (prev.accountTypes || []).filter(type => Number(type.companyId) === Number(currentCompanyId));
            const currentGroup = groups.find(group => String(group.id) === String(existing?.groupId));
            const currentClass = types.find(type => String(type.id) === String(currentGroup?.typeId))?.accountClass;
            const misplaced = !currentGroup || currentClass !== accountClass || (currentGroup.name === 'Cash-in-Hand' && defaultGroup !== 'Cash-in-Hand');
            const group = groups.find(group => !group.isLegacy && group.name === defaultGroup);
            const type = types.find(type => String(type.id) === String(group?.typeId));
            const placement = !existing || (existing.hydratedFromServer && misplaced) ? { type: accountClass, ...(group ? { groupId: group.id, subType: type?.name, main: type?.main, ledgerCategory: group.groupCategory || (accountClass === 'Expense' ? 'Expense' : 'General') } : {}) } : {};
            if (existing) chart[chart.indexOf(existing)] = { ...existing, ...placement, serverLedgerAccountId: server.id, ...(server.controlKind ? { controlKind: server.controlKind } : {}) };
            else chart.push({ id: ++nextAccountId, companyId: currentCompanyId, serverLedgerAccountId: server.id, name: server.name, code: server.code || '', ...placement, controlKind: server.controlKind || '', isActive: server.isActive !== false, hydratedFromServer: true });
          }
          next.chartOfAccounts = chart;
        }
        if (collected.postedLedgerEntries) next.postedLedgerEntries = [...(prev.postedLedgerEntries || []).filter(entry => Number(entry.companyId) !== Number(currentCompanyId)), ...collected.postedLedgerEntries];


        /*
         * Settlement converges into documents the browser already holds.
         *
         * Everything else here is insert-only, deliberately: a document this
         * browser knows is not replaced wholesale, because its local copy may
         * carry edits that have not been submitted and this is not the place
         * to decide whose version of a whole document wins.
         *
         * How much has been paid is different. The server decides that now,
         * from the allocations it holds, so a receipt recorded on another
         * device leaves this browser showing a stale balance until it is told.
         * Only those two fields move, and only on rows that carry a server id
         * — a document that has never reached the server has no counterpart to
         * converge with and is left completely alone.
         */
        const SETTLEMENT_STATUSES = new Set(['unpaid', 'partially paid', 'partial', 'paid', 'overdue']);
        const reconcileSettlement = (collection, idKey) => {
          const incoming = collected[collection];
          if (!incoming || !incoming.length) return;
          const existing = Array.isArray(prev[collection]) ? prev[collection] : [];
          if (!existing.length) return;

          const fromServer = new Map();
          for (const d of incoming) {
            const id = String(d?.[idKey] || '').trim();
            if (id) fromServer.set(id, d);
          }

          let touched = false;
          const merged = existing.map((row) => {
            const id = String(row?.[idKey] || '').trim();
            if (!id) return row; // never sent to the server: not ours to change
            const server = fromServer.get(id);
            if (!server) return row;

            const serverPaid = num(server.paidAmount);
            const localPaid = num(row.paidAmount);
            const localStatus = String(row.status || '').trim();
            const serverStatus = String(server.status || '').trim();

            /* A status that describes where the document is in its life, not
               how much of it is paid, is left as it stands on both sides —
               a locally cancelled document must not be reopened by a sync,
               and a settlement status must not overwrite one. */
            const statusIsSettlement =
              SETTLEMENT_STATUSES.has(localStatus.toLowerCase()) &&
              SETTLEMENT_STATUSES.has(serverStatus.toLowerCase());

            const draftLeftServer = (collection === 'invoices' || collection === 'bills') &&
              localStatus.toLowerCase() === 'draft' && serverStatus.toLowerCase() !== 'draft';
            const nextStatus = (statusIsSettlement || draftLeftServer) && serverStatus ? serverStatus : localStatus;
            /* Decreases matter as much as increases: a reversed receipt has to
               reopen the document, so this is a straight assignment and never
               a max(). */
            const paidChanged = serverPaid !== localPaid;
            if (!paidChanged && nextStatus === localStatus) return row;

            touched = true;
            return { ...row, paidAmount: serverPaid, status: nextStatus };
          });

          if (touched) next[collection] = merged;
        };

        reconcileSettlement('invoices', 'backendInvoiceId');
        for (const [, collection, idKey] of KINDS) reconcileSettlement(collection, idKey);

        if (collected.vendors) {
          const savedVendors = new Map(collected.vendors.map((vendor) => [vendor.backendPartyId, vendor]));
          next.vendors = (prev.vendors || []).map((vendor) => {
            const saved = vendor.companyId === currentCompanyId && savedVendors.get(vendor.backendPartyId);
            return saved ? { ...vendor, msmeNumber: saved.msmeNumber, msmeRegistered: saved.msmeRegistered } : vendor;
          });
        }
        for (const [collection, idKey] of [...MASTER_KINDS, ...REFERENCE_COLLECTIONS, ...WRITE_THROUGH_BY_NAME]) {
          if (collection === 'chartOfAccounts') continue;
          const incoming = collected[collection];
          if (!incoming || !incoming.length) continue;
          let existing = (Array.isArray(next[collection]) ? next[collection] : []).map(row => {
            if (Number(row.companyId) !== Number(currentCompanyId)) return row;
            if (row[idKey]) {
              if (collection !== 'items') return row;
              const server = incoming.find(item => item[idKey] === row[idKey]);
              if (!server) return row;
              return repairCycleTracking(server.type === row.type ? row : { ...row, type: server.type }, server);
            }
            const matches = incoming.filter(server => String(server.name || '').trim().toLowerCase() === String(row.name || '').trim().toLowerCase());
            const localMatches = (next[collection] || []).filter(local => Number(local.companyId) === Number(currentCompanyId) && String(local.name || '').trim().toLowerCase() === String(row.name || '').trim().toLowerCase());
            if (matches.length !== 1 || localMatches.length !== 1) return row;
            const server = matches[0];
            if (collection === 'items' && row.code && server.code && String(row.code) !== String(server.code)) return row;
            const linked = { ...row, [idKey]: server[idKey] };
            return collection === 'items' ? repairCycleTracking({ ...linked, type: server.type }, server) : linked;
          });
          next[collection] = existing;
          if (collection === 'items') {
            const byId = new Map(incoming.map((item) => [String(item.backendItemId), item]));
            existing = existing.map((item) => {
              const saved = item.companyId === currentCompanyId && byId.get(String(item.backendItemId));
              if (!saved) return item;
              const fields = ['category', 'openingQty', 'openingWarehouseId', 'openingBranchId', 'openingRate', 'openingValue', 'openingDate', 'reorderLevel'];
              const itemFields = Object.fromEntries(fields.filter((field) => field in saved && (field in item || Boolean(saved[field]))).map((field) => [field, saved[field]]));
              if (saved.openingQty === 0 && (item.openingWarehouseId || item.openingBranchId)) Object.assign(itemFields, { openingWarehouseId: '', openingBranchId: '' });
              return { ...item, ...itemFields };
            });
            next[collection] = existing;
          }
          const knownIds = new Set(existing.map((x) => String(x?.[idKey] || '')).filter(Boolean));
          // Masters have no document number, so the second test is the name —
          // a customer the browser already knows must not arrive twice under
          // two ids and split their ledger in half.
          const knownNames = new Set(
            existing
              .filter((x) => x.companyId === currentCompanyId)
              .map((x) => String(x?.name || '').trim().toLowerCase())
              .filter(Boolean)
          );
          let nextId = existing.reduce((m, x) => Math.max(m, Number(x?.id || 0)), 0);
          const fresh = incoming
            .filter(
              (d) =>
                !knownIds.has(String(d[idKey])) && !knownNames.has(String(d.name || '').trim().toLowerCase())
            )
            .map((d) => ({ ...(collection === 'items' ? repairCycleTracking(d, d) : d), id: ++nextId }));
          if (fresh.length) next[collection] = [...existing, ...fresh];
        }

        /*
         * A day close is identified by the day it closes.
         *
         * It has no number of its own, and the server allows one per day, so
         * matching on the date is what keeps a close made at the counter from
         * arriving again as a second close of the same day.
         */
        if (collected.posDayCloses?.length) {
          const existing = Array.isArray(prev.posDayCloses) ? prev.posDayCloses : [];
          const mine = new Set(
            existing
              .filter((r) => r.companyId === currentCompanyId)
              .map((r) => String(r.date || '').slice(0, 10))
          );
          let nextId = existing.reduce((m, r) => Math.max(m, Number(r?.id || 0)), 0);
          const fresh = collected.posDayCloses
            .filter((r) => !mine.has(r.date))
            .map((r) => ({ ...r, id: ++nextId }));
          if (fresh.length) next.posDayCloses = [...existing, ...fresh];
        }

        /* Keep each financial year separate; the server's answer wins. */
        if (collected.fyLocks) {
          const others = (Array.isArray(prev.fyLocks) ? prev.fyLocks : []).filter(
            (l) => l.companyId !== currentCompanyId
          );
          next.fyLocks = [...others, ...collected.fyLocks];
        }

        const accountByServerId = mergeJournalData(next, { ...prev, chartOfAccounts: next.chartOfAccounts }, collected, currentCompanyId);
        if (collected.bankTransactions) {
          collected.bankTransactions = collected.bankTransactions.map((row) => ({
            ...row,
            cashBankAccountId: accountByServerId.get(row.serverLedgerAccountId),
            ledgerId: accountByServerId.get(row.serverContraLedgerAccountId),
          }));
        }
        for (const [, collection, idKey] of [
          ...KINDS,
          ['invoice', 'invoices', 'backendInvoiceId'],
          ['deliveryChallan', 'deliveryChallans', 'backendDocId'],
          // A payment's number is its voucher number, which is exactly what
          // makes two rows the same payment.
          ['payment', 'payments', 'backendPaymentId'],
          // A bank book line has no number of its own, so the server id is the
          // only test — which is right: two identical charges on one day are
          // two charges, not one recorded twice.
          ['bankBookEntry', 'bankTransactions', 'backendBankEntryId'],
        ]) {
          let incoming = collected[collection];
          if (incoming?.length && ['invoices', 'bills', 'salesOrders'].includes(collection)) {
            incoming = localDocuments(incoming, (next.items || []).filter((item) => item.companyId === currentCompanyId));
          }
          if (collection === 'salesOrders' && incoming?.length) {
            const linked = linkOrderCustomers(incoming, next, currentCompanyId);
            incoming = linked.incoming;
            next.salesOrders = linked.existing;
          }
          if (collection === 'invoices' && incoming?.length) {
            const customers = (next.customers || []).filter((row) => String(row.companyId) === String(currentCompanyId));
            const identity = (value) => String(value || '').trim().toLowerCase();
            incoming = incoming.map((invoice) => {
              const sourceId = String(invoice.customerId || '');
              // Older invoices could carry a browser-local numeric ID. The
              // stored name can recover those without taking a stale ID from
              // a different browser as proof of identity.
              const serverId = invoice.partyId || (sourceId && !/^\d+$/.test(sourceId) ? sourceId : '');
              const snapshotName = identity(invoice.customerName);
              const namedCustomers = snapshotName ? customers.filter((row) =>
                [row.name, row.displayName, row.legalName].some((name) => identity(name) === snapshotName)) : [];
              const localCustomer = customers.find((row) => String(row.id) === sourceId);
              const customer = serverId
                ? customers.find((row) => String(row.backendPartyId) === serverId)
                : (namedCustomers.length === 1 ? namedCustomers[0] : null)
                  || (namedCustomers.includes(localCustomer) || !snapshotName ? localCustomer : null);
              return { ...invoice, partyId: serverId || customer?.backendPartyId || '', customerId: customer?.id ?? (serverId || '') };
            });
            const byServerId = new Map(incoming.map((invoice) => [String(invoice.backendInvoiceId), invoice]));
            next.invoices = (next.invoices || []).map((row) => {
              if (String(row.companyId) !== String(currentCompanyId)) return row;
              const remote = byServerId.get(String(row.backendInvoiceId || ''));
              if (!remote) return row;
              return {
                ...row,
                partyId: remote.partyId,
                customerId: remote.customerId,
                customerGstin: row.customerGstin || remote.customerGstin,
                supplyType: row.supplyType || remote.supplyType,
                reverseCharge: row.reverseCharge ?? remote.reverseCharge,
                branchId: remote.branchId ?? row.branchId,
                warehouseId: remote.warehouseId ?? row.warehouseId,
                sourceSalesOrderId: remote.sourceSalesOrderId ?? row.sourceSalesOrderId,
                sourceSalesOrderBackendId: remote.sourceSalesOrderBackendId ?? row.sourceSalesOrderBackendId,
              };
            });
          }
          if (collection === 'estimates' && incoming?.length) {
            const validUntilById = new Map(incoming.filter((row) => row.dueDate)
              .map((row) => [String(row.backendDocId), row.dueDate]));
            next.estimates = (next.estimates || []).map((row) => {
              const dueDate = validUntilById.get(String(row.backendDocId));
              return String(row.companyId) === String(currentCompanyId) && dueDate
                ? { ...row, dueDate, validUntil: dueDate }
                : row;
            });
          }
          if (collection === 'bills' && incoming?.length) {
            const vendors = (next.vendors || []).filter((vendor) => vendor.companyId === currentCompanyId);
            incoming = incoming.map((bill) => {
              const vendor = vendors.find((row) => bill.partyId && String(row.backendPartyId) === String(bill.partyId))
                || vendors.find((row) => bill.vendorName && [row.name, row.displayName].includes(bill.vendorName));
              return { ...bill, vendorId: vendor?.id ?? '' };
            });
          }

          if (collection === 'payments' && incoming?.length) {
            const accounts = (next.chartOfAccounts || []).filter((account) => account.companyId === currentCompanyId);
            const current = (next.payments || []).filter((payment) => payment.companyId === currentCompanyId);
            const byServerId = new Map(current.filter((payment) => payment.backendPaymentId)
              .map((payment) => [String(payment.backendPaymentId), payment]));
            incoming = incoming.map((payment) => {
              const account = accounts.find((row) => payment.ledgerAccountId &&
                [row.id, row.serverLedgerAccountId, row.backendLedgerId].some((id) => String(id) === String(payment.ledgerAccountId)));
              const local = byServerId.get(String(payment.backendPaymentId)) || {};
              const partyKey = payment.direction === 'IN' ? 'customerId' : 'vendorId';
              const parties = (payment.direction === 'IN' ? next.customers : next.vendors) || [];
              const party = parties.find((row) => row.companyId === currentCompanyId && payment.partyId &&
                [row.id, row.backendPartyId].some((id) => String(id) === String(payment.partyId)));
              const controlKind = account?.controlKind || payment.ledgerControlKind;
              const mode = payment.mode || local.mode || (controlKind === 'CASH' ? 'Cash' : controlKind === 'BANK' ? 'Bank' : '');
              const allocations = payment.allocations?.map((allocation) => {
                const bill = allocation.docType === 'BILL';
                const rows = bill ? next.bills : next.invoices;
                const doc = (rows || []).find((row) => row.companyId === currentCompanyId &&
                  String(bill ? row.backendDocId : row.backendInvoiceId) === String(allocation.docId));
                return {
                  ...allocation,
                  voucherType: bill ? 'bill' : 'invoice',
                  voucherId: doc?.id ?? allocation.docId,
                  documentNumber: doc?.number || '',
                  amount: num(allocation.amount),
                };
              });
              return {
                ...payment,
                mode,
                [partyKey]: local[partyKey] || payment[partyKey] || party?.id,
                ledgerAccountName: account?.name || payment.ledgerAccountName || local.ledgerAccountName || '',
                cashBankAccountId: account?.id ?? local.cashBankAccountId,
                ...(allocations ? { allocations } : {}),
              };
            });

            const refreshed = new Map(incoming.map((payment) => [String(payment.backendPaymentId), payment]));
            next.payments = (next.payments || []).map((local) => {
              const remote = refreshed.get(String(local.backendPaymentId || ''));
              if (local.companyId !== currentCompanyId || !remote) return local;
              return { ...local, ...remote, amount: local.amount ?? remote.amount, id: local.id };
            });
          }
          if (collection === 'bankTransactions' && incoming?.length) {
            // Payment IDs are local to the browser. Reconnect statement rows after
            // payments have merged, even when the current role cannot see a voucher.
            const ids = new Map((next.payments || [])
              .filter((v) => v.companyId === currentCompanyId && v.backendPaymentId)
              .map((v) => [String(v.backendPaymentId), v.id]));
            incoming = incoming.map((row) => ({
              ...row,
              linkedPaymentId: ids.get(row.serverLinkedPaymentId) ?? row.serverLinkedPaymentId,
            }));
            const byEntry = new Map(incoming.map((row) => [row.backendBankEntryId, row]));
            next.bankTransactions = (next.bankTransactions || []).map((row) => {
              const saved = row.companyId === currentCompanyId && byEntry.get(row.backendBankEntryId);
              if (!saved || (!saved.serverLinkedPaymentId && !row.serverLinkedPaymentId)) return row;
              return { ...row, linkedPaymentId: saved.linkedPaymentId, serverLinkedPaymentId: saved.serverLinkedPaymentId };
            });
          }
          if (!incoming || !incoming.length) continue;
          const existing = Array.isArray(next[collection]) ? next[collection] : [];
          const knownIds = new Set(existing.map((x) => String(x?.[idKey] || '')).filter(Boolean));
          const knownNumbers = new Set(
            existing
              .filter((x) => x.companyId === currentCompanyId)
              .map((x) => String(x?.number || '').trim())
              .filter(Boolean)
          );
          let nextId = existing.reduce((m, x) => Math.max(m, Number(x?.id || 0)), 0);
          const fresh = incoming
            .filter((d) => !knownIds.has(String(d[idKey])) && !knownNumbers.has(String(d.number).trim()))
            .map((d) => ({ ...d, id: ++nextId }));
          if (collection === 'payments') for (const payment of fresh) payment.ledgerAllocations = (payment.ledgerAllocations || []).map(line => ({ ...line, ledgerId: String((next.chartOfAccounts || []).find(account => Number(account.companyId) === Number(currentCompanyId) && [account.id, account.serverLedgerAccountId, account.backendLedgerId].some(id => String(id || '') === String(line.ledgerId)))?.id || line.ledgerId) }));
          if (fresh.length) next[collection] = [...existing, ...fresh];
        }
        return next;
      });
      merged = true;
    })();

    return () => {
      cancelled = true;
      // Cancelled before it merged: give the claim back so the next run redoes
      // the work, rather than leaving the session permanently un-hydrated.
      if (!merged) syncedFor.current = '';
    };
  }, [enabled, currentCompanyId, setDb, approvalRevision]);
}
