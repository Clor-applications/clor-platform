import { platformPrisma } from '../utils/platformPrisma.js';
import { z } from 'zod';
import { Prisma, type NumberSeries } from '@prisma/client';
import { prisma } from '../utils/prisma.js';
import { fiscalYearFor } from './ledger.js';

/**
 * Document numbering.
 *
 * Numbers are allocated on the server, inside the transaction that writes the
 * document. Minting them in the browser can only detect a clash afterwards,
 * when the unique index rejects the insert — by which point the operator has
 * already typed the whole voucher.
 */

export type SeriesInput = {
  accountId: string;
  orgId: string;
  branchId?: string | null;
  docType: string;
  userId: string;
};

const DEFAULT_PREFIX: Record<string, string> = {
  INVOICE: 'INV-',
  BILL: 'BILL-',
  EXPENSE: 'EXP-',
  RECEIPT: 'RCP-',
  PAYMENT: 'PAY-',
  JOURNAL: 'JE-',
  ESTIMATE: 'EST-',
  PURCHASE_ORDER: 'PO-',
  SALES_ORDER: 'SO-',
  CREDIT_NOTE: 'CN-',
  DEBIT_NOTE: 'DN-',
  TRANSFER: 'BT-', WAREHOUSE_TRANSFER: 'WT-', STOCK_ADJUSTMENT: 'ADJ-', INVENTORY_JOURNAL: 'IJ-', POS: 'POS-',
  DELIVERY_CHALLAN: 'DC-',
};

/** The period a number belongs to, for series that reset. */
export function periodKeyFor(resetPolicy: string, dateIso: string) {
  const date = String(dateIso || '').slice(0, 10);
  if (resetPolicy === 'YEAR') return date.slice(0, 4);
  if (resetPolicy === 'MONTH') return date.slice(0, 7);
  if (resetPolicy === 'FISCAL_YEAR') return fiscalYearFor(date).name;
  return 'ALL';
}

export const voucherTypes = {
  invoice: 'INVOICE', bill: 'BILL', expense: 'EXPENSE', receipt: 'RECEIPT', payment: 'PAYMENT',
  estimate: 'ESTIMATE', purchaseOrder: 'PURCHASE_ORDER', salesOrder: 'SALES_ORDER',
  creditNote: 'CREDIT_NOTE', debitNote: 'DEBIT_NOTE', deliveryChallan: 'DELIVERY_CHALLAN',
  journalEntry: 'JOURNAL', pos: 'POS', branchTransfer: 'TRANSFER', warehouseTransfer: 'WAREHOUSE_TRANSFER',
  stockAdjustment: 'STOCK_ADJUSTMENT', inventoryJournal: 'INVENTORY_JOURNAL',
} as const;

const defaultOrder = ['prefix', 'document', 'date', 'branch', 'location', 'number', 'suffix'] as const;
export const booksFormat = z.object({
  prefix: z.string().max(60).default(''), suffix: z.string().max(60).default(''),
  digits: z.number().int().min(0).max(16).default(0),
  separator: z.enum(['-', '/', '.', '']).default('-'),
  componentOrder: z.array(z.enum(defaultOrder)).length(defaultOrder.length)
    .refine(order => new Set(order).size === defaultOrder.length).optional(),
  dateFormat: z.enum(['none','yy','yyyy','fy','yy-mm','yyyy-mm','mmyy','mmyyyy','fycompact']).default('none'),
  resetFrequency: z.enum(['never','monthly','yearly','financial-year']).default('never'),
  includeBranchCode: z.boolean().default(false), allowManualOverride: z.boolean().default(true),
  includeLocationCode: z.boolean().optional(), locationCode: z.string().max(30).optional(),
  includeDocumentTypeCode: z.boolean().optional(), documentTypeCode: z.string().max(30).optional(),
  mode: z.enum(['auto','manual']).default('auto'), enabled: z.boolean().default(true),
  nextNumber: z.number().int().positive().max(2147483646).default(1),
  name: z.string().trim().min(1).max(60).default('Default series'), isActive: z.boolean().default(true),
}).refine(({ digits, nextNumber }) => !digits || String(nextNumber).length <= digits, {
  path: ['nextNumber'], message: 'Starting number exceeds the selected number of digits.',
});

export function seriesData(input: z.infer<typeof booksFormat>, branchCode: string) {
  const { name, nextNumber, isActive, ...format } = input;
  return { name, nextNumber, isActive, prefix: format.prefix, suffix: format.suffix, padding: format.digits,
    allowManual: format.allowManualOverride, formatJson: JSON.stringify({ ...format, branchCode }),
    resetPolicy: ({ never: 'NEVER', monthly: 'MONTH', yearly: 'YEAR', 'financial-year': 'FISCAL_YEAR' })[format.resetFrequency] };
}

type Client = Prisma.TransactionClient | typeof prisma;
// Compare what is printed, including resolved location codes. Padding stops
// distinguishing counters once both reach the wider digit count.
function seriesPattern(row: NumberSeries, date: string) {
  const formatted = datedSeries(row, date);
  const prefix = formatted.prefix + periodSegment(formatted.resetPolicy, periodKeyFor(row.resetPolicy, date));
  return JSON.stringify([prefix.trim().toUpperCase(), formatted.suffix.trim().toUpperCase()]);
}

// Serialize format checks for a company before reading other branches.
export async function checkSeries(tx: Prisma.TransactionClient, row: NumberSeries) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'series-format:' + row.orgId + ':' + row.docType}, 0))`;
  const others = await tx.numberSeries.findMany({ where: {
    orgId: row.orgId, docType: row.docType, id: { not: row.id },
  } });
  const date = new Date().toISOString().slice(0, 10);
  const pattern = seriesPattern(row, date);
  if (others.some(other => seriesPattern(other, date) === pattern)) {
    throw Object.assign(new Error('Another series for this document type already uses this format. Include the location code or choose a different prefix or suffix.'), { status: 409 });
  }
  return row;
}

export async function findSeries(client: Client, input: SeriesInput & { seriesId?: string | null }) {
  const where = { accountId: input.accountId, orgId: input.orgId, docType: input.docType, isActive: true,
    ...(input.seriesId ? { id: input.seriesId } : {}) };
  if (!input.branchId) return null;
  return client.numberSeries.findFirst({
    where: { ...where, branchId: input.branchId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}

function standardSeries(docType: string) {
  const stock = ['TRANSFER','WAREHOUSE_TRANSFER','STOCK_ADJUSTMENT','INVENTORY_JOURNAL'].includes(docType);
  return { prefix: DEFAULT_PREFIX[docType] || docType.slice(0, 3) + '-', suffix: '',
    padding: stock ? 0 : 5, nextNumber: 1, resetPolicy: stock ? 'NEVER' : 'FISCAL_YEAR', allowManual: false };
}

// Branch ownership lives in the platform. Adopt legacy counters on first use
// without copying platform tables into Books or replacing an existing default.
export async function adoptLegacySeries(accountId: string, orgId: string) {
  const where = { accountId, orgId, branchId: null };
  if (!await prisma.numberSeries.findFirst({ where, select: { id: true } })) return;
  const branches = await platformPrisma.branch.findMany({ where: { accountId, orgId },
    select: { id: true, branchCode: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const office = branches.find(b => b.branchCode.toUpperCase() === 'HO') || branches[0];
  if (!office) return;
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'series-setup:' + orgId}, 0))`;
    const rows = await tx.numberSeries.findMany({ where, orderBy: { id: 'asc' } });
    for (const row of rows) {
      const assigned = await tx.numberSeries.findMany({
        where: { accountId, orgId, docType: row.docType, branchId: office.id },
        select: { name: true, isDefault: true },
      });
      await tx.numberSeries.update({ where: { id: row.id, branchId: null }, data: {
        branchId: office.id,
        name: assigned.some(a => a.name === row.name) ? row.name + ' (legacy ' + row.id + ')' : row.name,
        isDefault: row.isDefault && !assigned.some(a => a.isDefault),
      } });
    }
  });
}

export async function inheritLocationSeries(tx: Prisma.TransactionClient, branch: {
  id: string; orgId: string; accountId: string; branchCode: string;
}, userId: string, types: string[] = Object.values(voucherTypes)) {
  const { orgId, accountId } = branch;
  const code = branch.branchCode.trim();
  if (!code.replace(/[\s./_-]/g, '')) throw Object.assign(new Error('Enter a valid location code.'), { status: 400 });
  const offices = await platformPrisma.branch.findMany({ where: { orgId, accountId },
    select: { id: true, branchCode: true }, orderBy: { createdAt: 'asc' } });
  const office = offices.find(b => b.branchCode.toUpperCase() === 'HO') || offices[0];
  const isOffice = office?.id === branch.id;
  const sources = isOffice ? [] : await tx.numberSeries.findMany({ where: { accountId, orgId, isDefault: true,
    branchId: office?.id }, orderBy: { createdAt: 'asc' } });
  const series = [];
  for (const docType of types) {
    const source = sources.find(s => s.docType === docType);
    const base = source || standardSeries(docType);
    // Existing journal CSV templates refer to the built-in series by its exact name.
    const format = source?.formatJson
      ? seriesData(booksFormat.parse({ ...JSON.parse(source.formatJson), includeBranchCode: true, nextNumber: 1 }), code)
      : { name: 'Default', prefix: base.prefix + (isOffice ? '' : code + '-'), suffix: base.suffix, padding: base.padding,
          resetPolicy: base.resetPolicy, allowManual: base.allowManual, nextNumber: 1 };
    const row = await checkSeries(tx, await tx.numberSeries.create({ data: {
      accountId, orgId, docType, branchId: branch.id, isDefault: true, createdByUserId: userId, ...format,
    } }));
    const period = periodKeyFor(row.resetPolicy, new Date().toISOString());
    series.push({ ...row, previewPrefix: row.prefix + periodSegment(row.resetPolicy, period) });
  }
  return series;
}

export async function ensureDefaultSeries(input: SeriesInput) {
  await adoptLegacySeries(input.accountId, input.orgId);
  const existing = await findSeries(prisma, input);
  if (existing) return existing;
  const { branchId, orgId, accountId, docType, userId } = input;
  if (!branchId) throw Object.assign(new Error('Select a location.'), { status: 400 });
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'series-setup:' + orgId}, 0))`;
    const current = await findSeries(tx, input);
    if (current) return current;
    const branch = await platformPrisma.branch.findFirstOrThrow({ where: { id: branchId, accountId, orgId } });
    if (await tx.numberSeries.count({ where: { branchId, orgId, docType } })) {
      throw Object.assign(new Error('No active series at this location.'), { status: 409 });
    }
    const [row] = await inheritLocationSeries(tx, branch, userId, [docType]);
    return row;
  });
}

/**
 * A series that restarts each period must carry the period in the number, or
 * this year's INV-00001 collides with last year's on the uniqueness index — and
 * an invoice number that repeats across years is wrong for GST anyway.
 *
 * Fiscal year 2026-27 renders as 2627; a monthly series as 202608.
 */
export function periodSegment(resetPolicy: string, periodKey: string) {
  if (resetPolicy === 'NEVER') return '';
  if (resetPolicy === 'MONTH') return `${periodKey.replace('-', '')}-`;
  const [start, end] = periodKey.split('-');
  if (!start || !end) return `${periodKey}-`;
  return `${start.slice(-2)}${end}-`;
}

export function datedSeries<T extends { formatJson?: string | null; prefix: string; suffix: string; resetPolicy: string }>(row: T, date: string) {
  if (!row.formatJson) return row;
  const f = JSON.parse(row.formatJson);
  const [year, month] = date.slice(0, 10).split('-');
  const short = year.slice(-2);
  const fyStart = Number(year) - (Number(month) < 4 ? 1 : 0);
  const part = new Map([['fycompact', String(fyStart).slice(-2) + String(fyStart + 1).slice(-2)],
    ['mmyy',month+short], ['mmyyyy',month+year], ['yyyy',year], ['yy',short], ['yyyy-mm',year+'-'+month], ['yy-mm',short+'-'+month],
    ['fy',year+'-'+String(Number(year)+1).slice(-2)]]).get(f.dateFormat);
  const segmented = part || f.includeBranchCode || f.includeLocationCode || f.includeDocumentTypeCode;
  const separator = segmented ? f.separator : '';
  const clean = (value: string) => String(value || '').replace(/^[\s./_-]+|[\s./_-]+$/g, '');
  const values: Record<string, string> = {
    prefix: segmented ? clean(row.prefix) : row.prefix,
    document: f.includeDocumentTypeCode && clean(f.documentTypeCode),
    date: part || '', branch: f.includeBranchCode && clean(f.branchCode),
    location: f.includeLocationCode && clean(f.locationCode || 'LOC'),
    suffix: segmented ? clean(row.suffix) : row.suffix,
  };
  const order: readonly string[] = f.componentOrder ?? defaultOrder;
  const index = order.indexOf('number');
  const before = order.slice(0, index).map(key => values[key]).filter(Boolean);
  const after = order.slice(index + 1).map(key => values[key]).filter(Boolean);
  return { ...row, resetPolicy: 'NEVER', prefix: before.length ? before.join(separator) + separator : '',
    suffix: after.length ? separator + after.join(separator) : '' };
}

export function formatNumber(
  series: { prefix: string; suffix: string; padding: number; resetPolicy: string },
  value: number,
  periodKey: string
) {
  const period = periodSegment(series.resetPolicy, periodKey);
  return `${series.prefix}${period}${String(value).padStart(series.padding, '0')}${series.suffix}`;
}

const documentNumberStore: Record<string, [string, string]> = {
  INVOICE: ['invoice', 'number'], POS: ['invoice', 'number'], BILL: ['bill', 'number'], EXPENSE: ['expense', 'number'],
  RECEIPT: ['payment', 'number'], PAYMENT: ['payment', 'number'], JOURNAL: ['journalEntry', 'entryNo'],
  ESTIMATE: ['estimate', 'number'], PURCHASE_ORDER: ['purchaseOrderDoc', 'number'],
  SALES_ORDER: ['salesOrderDoc', 'number'], CREDIT_NOTE: ['creditNote', 'number'],
  DEBIT_NOTE: ['debitNote', 'number'], TRANSFER: ['interBranchTransfer', 'transferNo'],
  DELIVERY_CHALLAN: ['deliveryChallan', 'number'],
};

async function numberAlreadyUsed(client: Prisma.TransactionClient | typeof prisma, orgId: string, docType: string, number: string) {
  if (['TRANSFER','WAREHOUSE_TRANSFER','STOCK_ADJUSTMENT','INVENTORY_JOURNAL'].includes(docType)) {
    if (await client.stockNumberClaim.findFirst({ where: { orgId, docType, number } })) return true;
  }
  const store = documentNumberStore[docType];
  if (!store) return false;
  const [model, field] = store;
  return Boolean(await (client as any)[model].findFirst({ where: { orgId, [field]: number }, select: { id: true } }));
}

export async function firstAvailableNumber(client: Prisma.TransactionClient | typeof prisma, orgId: string, docType: string, series: { prefix: string; suffix: string; padding: number; resetPolicy: string }, start: number, period: string) {
  for (let value = start; value < start + 10000; value += 1) {
    const number = formatNumber(series, value, period);
    if (!(await numberAlreadyUsed(client, orgId, docType, number))) return { number, value };
  }
  throw new Error(`No unused number is available for ${docType}`);
}

/**
 * Allocates the next number for a series, atomically.
 *
 * Pass the surrounding transaction so the allocation and the document commit or
 * roll back together: a failed insert must not burn a number.
 */
export async function allocateNumber(
  tx: Prisma.TransactionClient,
  opts: SeriesInput & { date: string; seriesId?: string | null }
) {
  const series = await findSeries(tx, opts);
  if (!series) throw Object.assign(new Error('Select an active series for this document type and location.'), { status: 400 });

  const period = periodKeyFor(series.resetPolicy, opts.date);
  const formatted = datedSeries(series, opts.date);

  /*
   * Read and bump in one statement. Reading nextNumber and writing it back
   * separately let two saves at the same moment read the same value; the
   * second then failed on the unique number. The UPDATE takes the row lock,
   * so a concurrent save waits, re-reads the bumped row and gets the next one.
   * A series that resets starts again the first time it is used in a new period.
   */
  const [row] = await tx.$queryRaw<Array<{ value: number }>>`
    UPDATE "NumberSeries"
       SET "nextNumber" = CASE WHEN "resetPolicy" <> 'NEVER' AND ("formatJson" IS NULL OR COALESCE("periodKey", '') <> '') AND "periodKey" IS DISTINCT FROM ${period} THEN 2 ELSE "nextNumber" + 1 END,
           "periodKey" = ${period},
           "updatedAt" = now()
     WHERE id = ${series.id}
     RETURNING "nextNumber" - 1 AS value`;
  const value = Number(row.value);

  /*
   * The counter's number may already be on a document: typed by hand, or
   * issued by another series with the same format. Skip forward to the first
   * free one and move the counter past it. The UPDATE above still holds the
   * row lock, so no other save can take a number from this series meanwhile.
   */
  const candidate = await firstAvailableNumber(tx, opts.orgId, opts.docType, formatted, value, period);
  if (candidate.value !== value) {
    await tx.numberSeries.update({ where: { id: series.id }, data: { nextNumber: candidate.value + 1 } });
  }

  return { number: candidate.number, seriesId: series.id, value: candidate.value };
}

/** What the next number would be, for showing on a blank form. */
export async function peekNumber(opts: SeriesInput & { date: string }) {
  const series = await ensureDefaultSeries(opts);
  return previewSeriesNumber(series, opts.date);
}

export async function previewSeriesNumber(series: NumberSeries, date: string) {
  const period = periodKeyFor(series.resetPolicy, date);
  const formatted = datedSeries(series, date);
  const startsNewPeriod = series.resetPolicy !== 'NEVER' && series.periodKey !== period && (!series.formatJson || !!series.periodKey);
  const candidate = await firstAvailableNumber(prisma, series.orgId, series.docType, formatted, startsNewPeriod ? 1 : series.nextNumber, period);
  return { number: candidate.number, nextNumber: candidate.value, seriesId: series.id, allowManual: series.allowManual };
}
