import { platformPrisma } from '../utils/platformPrisma.js';
import { userMayUseWarehouse } from '../middleware/tenantContext.js';
import { z } from 'zod';
import { findSeries, type SeriesInput } from './numbering.js';
import type { DbClient } from '../utils/dbClient.js';

const field = z.object({
  id: z.string().regex(/^field_[a-zA-Z0-9_-]{1,64}$/),
  label: z.string().trim().min(1).max(40),
  type: z.enum(['text', 'number', 'date']),
  required: z.boolean(),
});
export const settingsSchema = z.object({
  walkInCustomerId: z.string().trim().min(1).max(100).optional(),
  walkInCustomer: z.string().trim().min(1).max(100).default('Walk-in Customer'),
  requireMobile: z.boolean().default(false),
  requireName: z.boolean().default(false),
  showSoldOut: z.boolean().default(true),
  showCode: z.boolean().default(true),
  showStock: z.boolean().default(true),
  showBarcode: z.boolean().default(false),
  showGst: z.boolean().default(false),
  showMrp: z.boolean().default(false),
  showPhotos: z.boolean().default(true),
  cardSize: z.enum(['Compact','Standard','Large']).default('Standard'),
  rewards: z.boolean().default(false),
  spend: z.number().int().min(1).max(1000000).default(100),
  points: z.number().int().min(1).max(10000).default(1),
  autoPrint: z.boolean().default(true),
  printSize: z.enum(['58mm Thermal','80mm Thermal','A4']).default('80mm Thermal'),
  copies: z.number().int().min(1).max(3).default(1),
  footer: z.string().trim().max(180).default('Thank you!'),
  printMobile: z.boolean().default(false),
  fields: z.array(field).max(20).default([]),
  warehouseId: z.string().trim().min(1).max(100).optional(),
  seriesId: z.string().trim().min(1).max(100).optional(),
}).superRefine((s, ctx) => {
  for (const list of [s.fields.map(f => f.id), s.fields.map(f => f.label.toLowerCase())]) {
    if (new Set(list).size !== list.length) ctx.addIssue({ code: 'custom', message: 'Use unique field IDs and labels.' });
  }
});

type Scope = { accountId: string; orgId: string; branchId: string };
// Configuration and checkout must agree even when a cashier can access only a subset of stores.
export async function posWarehouses(db: DbClient, { accountId, orgId, branchId }: Scope, userId: string) {
  const branch = await platformPrisma.branch.findFirst({
    where: { accountId, orgId, id: branchId, isActive: true, branchType: { not: 'SERVICE' } }, select: { id: true },
  });
  const active = branch ? await db.warehouse.findMany({
    where: { accountId, orgId, branchId, isActive: true },
    select: { id: true, name: true, code: true, branchId: true }, orderBy: { name: 'asc' },
  }) : [];
  const permitted = await Promise.all(active.map(w => userMayUseWarehouse(accountId, orgId, userId, w.id)));
  const warehouses = active.filter((_, i) => permitted[i]);
  const single = active.length === 1 && warehouses.length === 1;
  return { warehouses, defaultWarehouseId: single ? warehouses[0].id : '' };
}

function automaticSeries(row: { formatJson: string | null }) {
  const format = JSON.parse(row.formatJson || '{}');
  return format.enabled !== false && format.mode !== 'manual';
}

export async function posInvoiceSeries(db: DbClient, { accountId, orgId, branchId }: Scope) {
  const rows = await db.numberSeries.findMany({
    where: { accountId, orgId, branchId, docType: 'POS', isActive: true },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, formatJson: true },
  });
  // Preserve the same fallback as findSeries even when the first row is manual.
  return rows.filter(automaticSeries).map(({ id, name }) => ({ id, name, isDefault: id === rows[0].id }));
}

export async function locationPosSeries(db: DbClient, scope: Omit<SeriesInput, 'docType'>, seriesId?: string) {
  const row = await findSeries(db, { ...scope, docType: 'POS', seriesId });
  return row && automaticSeries(row) ? row : null;
}

export const configKey = ({ accountId, orgId, branchId }: Scope) =>
  ({ accountId, orgId, kind: 'POS_SETTINGS', name: branchId });

export async function getSettings(db: DbClient, scope: Scope) {
  const row = await db.orgMaster.findUnique({ where: { accountId_orgId_kind_name: configKey(scope) } });
  const saved = row ? JSON.parse(row.dataJson) : {};
  // Read older configurations without rewriting them until the next settings save.
  const legacy: { code?: string; warehouseId?: string; seriesId?: string }[] = Array.isArray(saved.terminals) ? saved.terminals : [];
  const primary = legacy.find(t => t?.code === 'POS-01') ?? legacy[0];
  return settingsSchema.parse({
    ...saved,
    warehouseId: saved.warehouseId ?? primary?.warehouseId,
    seriesId: saved.seriesId ?? primary?.seriesId,
  });
}

export function phoneKey(value: string | null | undefined) {
  // Only compare legacy stored numbers this way. New entries must contain ten digits.
  const saved = String(value || '').trim();
  if (!/^\+?[\d ()-]+$/.test(saved)) return '';
  const n = saved.replace(/\D/g, '');
  return /^(?:91|0)\d{10}$/.test(n) ? n.slice(-10) : n;
}

export function validField(type: string, value: string) {
  if (!value) return true;
  if (type === 'number') return /^-?\d+(\.\d+)?$/.test(value) && Number.isFinite(Number(value));
  if (type === 'date') {
    const date = new Date(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.valueOf()) && date.toISOString().startsWith(value);
  }
  return true;
}

export function partyFilter({ accountId, orgId, branchId }: Scope) {
  return { accountId, orgId, isActive: true, partyType: { in: ['CUSTOMER', 'BOTH'] },
    OR: [{ branchId: null }, { branchId }] };
}
export const customerSelect = {
  id: true, name: true, code: true, phone: true, gstin: true, billingState: true, placeOfSupplyState: true,
  contacts: { where: { isActive: true }, select: { mobile: true } },
} as const;

export function posExtras(raw: string | null) {
  const x = JSON.parse(raw || '{}');
  return {
    ...(x.paymentOptionName ? { paymentOptionName: x.paymentOptionName, paymentOptionId: x.paymentOptionId } : {}),
    posFields: x.posFields || [], rewardPoints: Number(x.rewardPoints || 0) };
}

// A posted sale is the points record. Retrying a checkout cannot add a second award.
export async function customerBalances(db: DbClient, scope: Scope, customerIds: string[]) {
  const totals = new Map<string, number>();
  if (!customerIds.length) return totals;
  const sales = await db.invoice.findMany({
    where: { accountId: scope.accountId, orgId: scope.orgId, sourceSystem: 'POS',
      customerId: { in: customerIds }, status: 'Paid' },
    select: { customerId: true, extrasJson: true },
  });
  for (const sale of sales) {
    if (sale.customerId) totals.set(sale.customerId, (totals.get(sale.customerId) || 0) + posExtras(sale.extrasJson).rewardPoints);
  }
  return totals;
}
