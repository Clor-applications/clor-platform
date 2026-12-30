import { formatDateIn } from './dates';

export const PERIOD_MODULES = [
  ['sales', 'Sales'],
  ['purchases', 'Purchases'],
  ['expenses', 'Expenses'],
  ['cashBank', 'Cash & Bank'],
  ['inventory', 'Inventory'],
  ['journal', 'Journal'],
];

export const defaultPeriodLockPolicy = () => ({
  enabled: false,
  modules: Object.fromEntries(PERIOD_MODULES.map(([key]) => [key, { enabled: false, manualThrough: '', exemptUserIds: [] }])),
  exemptUserIds: [],
});

export const policyForCompany = (db, companyId) =>
  (db?.periodLockPolicies || []).find((row) => String(row.companyId) === String(companyId))?.policy || defaultPeriodLockPolicy();

export const moduleForCollection = (key) => ({
  invoices: 'sales', creditNotes: 'sales', estimates: 'sales', salesOrders: 'sales', deliveryChallans: 'sales', posSales: 'sales',
  bills: 'purchases', debitNotes: 'purchases', purchaseOrders: 'purchases',
  expenses: 'expenses', receipts: 'cashBank', payments: 'cashBank', bankTransactions: 'cashBank',
  stockAdjustments: 'inventory', stockTransfers: 'inventory', inventoryJournals: 'inventory', inventoryAdjustments: 'inventory',
  journalEntries: 'journal',
})[key] || null;

export const moduleForDescription = (what = '') => {
  const value = String(what).toLowerCase();
  if (/invoice|credit note|quotation|sales order|delivery challan|pos sale/.test(value)) return 'sales';
  if (/bill|debit note|purchase/.test(value)) return 'purchases';
  if (/expense/.test(value)) return 'expenses';
  if (/receipt|payment|cash|bank|contra/.test(value)) return 'cashBank';
  if (/stock|inventory|transfer|adjustment/.test(value)) return 'inventory';
  if (/journal|entry/.test(value)) return 'journal';
  return null;
};

export const periodLockThrough = (policy, module) => {
  const rule = policy?.modules?.[module];
  return policy?.enabled && rule?.enabled ? String(rule.manualThrough || '').slice(0, 10) : '';
};

export const moduleLockMessage = (db, companyId, module, date, userId = '') => {
  const orgId = typeof localStorage === 'undefined' ? '' : localStorage.getItem('activeOrgId');
  if (orgId && localStorage.getItem(`periodLockFeature:${orgId}`) === 'false') return null;
  const policy = policyForCompany(db, companyId);
  if (policy.exemptUserIds?.includes(String(userId)) || policy.modules?.[module]?.exemptUserIds?.includes(String(userId))) return null;
  const through = periodLockThrough(policy, module);
  if (!through || !date || String(date).slice(0, 10) > through) return null;
  const label = PERIOD_MODULES.find(([key]) => key === module)?.[1] || module;
  const company = db?.companies?.find(row => String(row.id) === String(companyId));
  return `${label} is locked through ${formatDateIn(through, company)}. Entries on or before this date cannot be changed.`;
};
