import type { Request } from 'express';
import { prisma } from '../utils/prisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { registrationFor, frequencyIn, ReturnError, type ReturnKind } from './compliance/gstReturns.js';

const limit = 25000;
const take = limit + 1;
const fields = {
  id: true, number: true, date: true, status: true, refNo: true, placeOfSupplyState: true, taxType: true,
  subtotal: true, gstTotal: true, cgstTotal: true, sgstTotal: true, igstTotal: true, total: true,
  itemsJson: true, extrasJson: true,
} as const;
const sale = { ...fields, customerId: true, customerName: true, customerGstin: true, reverseCharge: true } as const;
const purchase = { ...fields, partyId: true, partyName: true, partyGstin: true, againstDocId: true } as const;
const incomplete = () => new ReturnError(409, 'Incomplete GST source records. Check the documents before exporting.', 'GST_INCOMPLETE');

function document<T extends { itemsJson: string; extrasJson: string | null }>(row: T) {
  const { itemsJson, extrasJson, ...base } = row;
  try {
    const items = JSON.parse(itemsJson);
    const extras = JSON.parse(extrasJson ?? '{}');
    if (!Array.isArray(items) || items.some(item => !item || typeof item !== 'object' || Array.isArray(item)) ||
        !extras || typeof extras !== 'object' || Array.isArray(extras)) throw incomplete();
    const { supplyType, taxTreatment, reverseCharge, itcEligible, itcBlocked } = extras;
    return { supplyType, taxTreatment, reverseCharge, itcEligible, itcBlocked, ...base, items };
  } catch { throw incomplete(); }
}

export async function gstSnapshot(req: Request, input: { gstin: string; period: string; kind: ReturnKind }) {
  const { accountId, orgId } = req.tenant!;
  const { gstin, period, kind } = input;
  const scope = async () => {
    const reg = await registrationFor(req, gstin);
    const frequency = await outsideTenant('GST export frequency', () =>
      platformPrisma.cmpGstFrequency.findMany({ where: { orgId, gstin } }));
    if (frequencyIn(frequency, gstin, period) !== 'MONTHLY') {
      throw new ReturnError(409, 'This registration files quarterly. A monthly file would be incomplete.', 'GST_QUARTERLY');
    }
    return reg.branchIds.sort();
  };
  const branches = await scope();
  const tenant = { accountId, orgId, branchId: { in: branches } };
  const where = { ...tenant, date: { gte: period + '-01', lte: period + '-31' } };
  const inward = kind === 'GSTR3B';

  // No browser cache or list pagination. A failed read aborts the entire snapshot.
  const data = await prisma.$transaction(async tx => {
    const invoices = await tx.invoice.findMany({ where, select: sale, take });
    const notes = await tx.creditNote.findMany({ where, select: purchase, take });
    const ids = notes.flatMap(note => note.againstDocId ? [note.againstDocId] : []);
    const numbers = notes.flatMap(note => note.refNo ? [note.refNo] : []);
    const originals = ids.length || numbers.length ? await tx.invoice.findMany({
      where: { ...tenant, date: { lt: period + '-01' }, OR: [{ id: { in: ids } }, { number: { in: numbers } }] },
      select: sale, take,
    }) : [];
    const known = new Set([...invoices, ...originals].map(row => row.id));
    if (ids.some(id => !known.has(id))) throw incomplete();
    const bills = inward ? await tx.bill.findMany({ where, select: purchase, take }) : [];
    const expenses = inward ? await tx.expense.findMany({ where, select: purchase, take }) : [];
    const debits = inward ? await tx.debitNote.findMany({ where, select: purchase, take }) : [];
    const payments = await tx.payment.findMany({
      where: { ...where, direction: 'RECEIPT', status: 'POSTED' },
      select: { number: true, date: true, direction: true, amount: true, allocations: { select: { amount: true } } }, take,
    });
    const entries = await tx.journalEntry.findMany({
      where: { ...where, status: 'POSTED', sourceDocType: { in: ['MANUAL', 'IMPORT_JOURNAL'] }, reversesId: null, reversedById: null },
      select: { entryNo: true, date: true, lines: { select: { debit: true, credit: true, ledgerAccount: { select: { name: true } } } } }, take,
    });
    const partyIds = [...new Set([...invoices, ...originals].map(row => row.customerId)
      .concat([...notes, ...bills, ...expenses, ...debits].map(row => row.partyId)).filter((id): id is string => !!id))];
    if (partyIds.length > limit) throw incomplete();
    const parties = await tx.party.findMany({ where: { accountId, orgId, id: { in: partyIds } },
      select: { id: true, gstRegistrationType: true, billingCountry: true }, take });
    const items = await tx.itemMaster.findMany({ where: { accountId, orgId, OR: [{ branchId: null }, { branchId: { in: branches } }] },
      select: { id: true, hsnSac: true, unit: true }, take });
    if ([invoices, originals, notes, bills, expenses, debits, payments, entries, parties, items].some(rows => rows.length > limit)) {
      throw new ReturnError(409, 'GST source limit exceeded. No partial file was generated.', 'GST_LIMIT');
    }
    const journalEntries = entries.map(({ lines, ...entry }) => ({
      ...entry, lines: lines.map(line => ({ debit: line.debit, credit: line.credit, ledgerName: line.ledgerAccount.name }))
        .filter(line => (inward ? /input\s*(i|c|s|ut)?gst|\bitc\b/i : /output\s*(i|c|s|ut)?gst|gst\s*output/i).test(line.ledgerName)),
    })).filter(entry => entry.lines.length);
    return {
      invoices: invoices.map(document), originals: originals.map(document), creditNotes: notes.map(document),
      bills: bills.map(document), expenses: expenses.map(document), debitNotes: debits.map(document), items, journalEntries,
      customers: parties, vendors: inward ? parties.map(p => ({ id: p.id, country: p.billingCountry })) : [],
      payments: payments.map(({ number, date, direction, amount, allocations }) => ({
        number, date, direction, advanceAmount: Math.max(0, Number(amount) - allocations.reduce((sum, a) => sum + Number(a.amount), 0)),
      })),
    };
  }, { isolationLevel: 'RepeatableRead', timeout: 30000 });
  if (JSON.stringify(branches) !== JSON.stringify(await scope())) {
    throw new ReturnError(409, 'GST registration changed. Refresh and retry.', 'GST_STALE');
  }
  return { orgId, gstin, kind, period, complete: true, data,
    counts: Object.fromEntries(Object.entries(data).map(([name, rows]) => [name, rows.length])) };
}
