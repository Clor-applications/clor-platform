import { prisma } from '../utils/prisma.js';
import { isFeatureEnabled } from './features.js';

export const PERIOD_LOCK_MODULES = ['sales', 'purchases', 'expenses', 'cashBank', 'inventory', 'journal'] as const;
export type PeriodLockModule = typeof PERIOD_LOCK_MODULES[number];

export type PeriodLockPolicy = {
  enabled: boolean;
  modules: Record<PeriodLockModule, { enabled: boolean; manualThrough: string; exemptUserIds: string[] }>;
  exemptUserIds: string[];
};

export const defaultPeriodLockPolicy = (): PeriodLockPolicy => ({
  enabled: false,
  modules: Object.fromEntries(PERIOD_LOCK_MODULES.map((key) => [key, { enabled: false, manualThrough: '', exemptUserIds: [] }])) as unknown as PeriodLockPolicy['modules'],
  exemptUserIds: [],
});

export const normalisePeriodLockPolicy = (value: any): PeriodLockPolicy => {
  const modules = Object.fromEntries(PERIOD_LOCK_MODULES.map((key) => {
    const row = value?.modules?.[key] || {};
    return [key, {
      enabled: row.enabled === true,
      manualThrough: /^\d{4}-\d{2}-\d{2}$/.test(String(row.manualThrough || '')) ? String(row.manualThrough) : '',
      exemptUserIds: [...new Set<string>((Array.isArray(row.exemptUserIds) ? row.exemptUserIds : []).map((id: unknown) => String(id)).filter(Boolean))],
    }];
  })) as PeriodLockPolicy['modules'];
  const exemptUserIds: string[] = [...new Set<string>((Array.isArray(value?.exemptUserIds) ? value.exemptUserIds : []).map((id: unknown) => String(id)).filter(Boolean))];
  return { enabled: value?.enabled === true, modules, exemptUserIds };
};

export async function getPeriodLockPolicy(accountId: string, orgId: string, db: any = prisma): Promise<PeriodLockPolicy> {
  const row = await db.orgMaster.findFirst({ where: { accountId, orgId, kind: 'PERIOD_LOCK', name: 'Organization' } });
  if (!row) return defaultPeriodLockPolicy();
  try { return normalisePeriodLockPolicy(JSON.parse(row.dataJson || '{}')); }
  catch { return defaultPeriodLockPolicy(); }
}

export function periodLockModuleForSource(source: string | null | undefined): PeriodLockModule | null {
  const kind = String(source || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (['INVOICE', 'CREDITNOTE', 'POSSALE', 'POS', 'ESTIMATE', 'QUOTE', 'QUOTATION', 'SALESORDER', 'DELIVERYCHALLAN'].includes(kind)) return 'sales';
  if (['BILL', 'DEBITNOTE', 'PURCHASEINVOICE', 'PURCHASEORDER'].includes(kind)) return 'purchases';
  if (kind === 'EXPENSE') return 'expenses';
  if (['RECEIPT', 'PAYMENT', 'BANK', 'CASH', 'CONTRA'].includes(kind)) return 'cashBank';
  if (kind.includes('INVENTORY') || kind.includes('STOCK') || kind.includes('TRANSFER')) return 'inventory';
  if (['MANUAL', 'JOURNAL', 'JOURNALENTRY', 'IMPORTJOURNAL', 'FXREVALUATION'].includes(kind)) return 'journal';
  return null;
}

export function periodLockThrough(policy: PeriodLockPolicy, module: PeriodLockModule): string {
  const rule = policy.modules[module];
  if (!policy.enabled || !rule?.enabled) return '';
  if (!rule.manualThrough) {
    throw Object.assign(new Error('A lock date is missing. Review Period Lock settings before posting.'), { status: 409 });
  }
  return rule.manualThrough;
}

export async function assertPeriodUnlocked({ accountId, orgId, userId, module, date, db = prisma }: {
  accountId: string; orgId: string; userId: string; module: PeriodLockModule; date: string; db?: any;
}) {
  if (!(await isFeatureEnabled(accountId, orgId, 'periodLock', db))) return;
  const policy = await getPeriodLockPolicy(accountId, orgId, db);
  if (policy.exemptUserIds.includes(userId) || policy.modules[module]?.exemptUserIds.includes(userId)) return;
  const through = periodLockThrough(policy, module);
  if (!through) return;
  const day = String(date || '').slice(0, 10);
  const parsed = new Date(day);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw Object.assign(new Error('Enter a valid document date.'), { status: 400 });
  }
  if (day <= through) {
    const error = new Error(`${module} entries dated on or before ${through} are locked by Organization Settings.`) as Error & { status: number };
    error.status = 409;
    throw error;
  }
}
