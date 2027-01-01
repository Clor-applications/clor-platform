import { BookOpen, CircleDollarSign, FileSpreadsheet, PackageSearch, ReceiptIndianRupee, ShieldCheck, UsersRound, WalletCards } from 'lucide-react';

const report = (name, route = '', feature = '') => ({ name, route, feature });

export const BUCKETS = {
  sales: {
    title: 'Sales', icon: ReceiptIndianRupee, source: 'sales',
    reports: [
      report('Sales Register', 'salesReports'),
      report('Sales Return Register'),
      report('Customer-wise Sales'),
      report('Item-wise Sales'),
      report('Category-wise Sales'),
      report('Salesperson-wise Sales', 'salesBySalesman', 'salesmen'),
      report('Monthly Sales Summary'),
    ],
  },
  purchases: {
    title: 'Purchases', icon: WalletCards, source: 'purchases',
    reports: [
      report('Purchase Register'),
      report('Purchase Return Register'),
      report('Vendor-wise Purchase'),
      report('Item-wise Purchase'),
      report('Category-wise Purchase'),
      report('Monthly Purchase Summary'),
    ],
  },
  expenses: {
    title: 'Expenses', icon: CircleDollarSign, source: 'expenses',
    reports: [
      report('Expense Register'), report('Expense Ledger-wise'),
      report('Vendor-wise Expense'), report('Monthly Expense Analysis'),
    ],
  },
  receipts: {
    title: 'Receipts', icon: ReceiptIndianRupee, source: 'receipts',
    reports: [
      report('Receipt Register'), report('Customer/Ledger-wise Receipts'), report('Advance Receipts'),
    ],
  },
  payments: {
    title: 'Payments', icon: WalletCards, source: 'payments',
    reports: [
      report('Payment Register'), report('Vendor/Ledger-wise Payments'), report('Advance Payments'),
    ],
  },
  ledgers: {
    title: 'Ledger Statement', icon: BookOpen, source: 'ledgers',
    reports: [report('Ledger Summary'), report('Ledger Group Summary'), report('Tally Export', 'tallyExport')],
  },
  outstanding: {
    title: 'Outstanding Registers', icon: UsersRound, source: 'ledgers',
    reports: [report('Outstanding Receivables'), report('Outstanding Payables'), report('Customer Aging'), report('Vendor Aging')],
  },
  inventory: {
    title: 'Inventory', icon: PackageSearch, source: 'inventory',
    reports: [
      report('Inventory Register'), report('Batch-wise Report'), report('Reorder Level Report'),
      report('Near Expiry'), report('Expired Stock'), report('Negative Stock'),
    ],
  },
  gst: {
    title: 'GST', icon: ShieldCheck, source: 'gst',
    reports: [
      report('GSTR-1', 'gstr1'), report('GSTR-3B', 'gstr3b'), report('GST Sales Register'),
      report('GST Purchase Register'), report('HSN/SAC Summary'), report('Tax Liability Summary'),
      report('Input Tax Credit Summary', 'gstr2bReco'), report('GST Ledger Summary'),
    ],
  },
  tds: {
    title: 'TDS', icon: ShieldCheck, source: 'tds',
    reports: [
      report('TDS Receivable Register', 'tds'), report('TDS Payable Register', 'tdsTcs'),
      report('Section-wise TDS'), report('Party-wise TDS'), report('TDS Deduction Summary'),
      report('TDS Payment Summary'), report('Filing-ready TDS Summary'),
    ],
  },
  tcs: {
    title: 'TCS', icon: ShieldCheck, source: 'ledgers',
    reports: [report('TCS Ledger Summary')],
  },
};

export const NAV_GROUPS = [
  { title: 'Business Reports', keys: ['sales', 'purchases', 'inventory', 'expenses', 'receipts', 'payments', 'ledgers', 'outstanding'] },
  { title: 'Cost Centre Reports', direct: [
    { ...report('Cost Centre Analysis', 'dimensionReport'), feature: 'costCenters' },
    { ...report('Cost Centre Summary', 'centreSummary'), feature: 'costCenters' },
    { ...report('Cost Centre-wise P&L', 'centrePnl'), feature: 'costCenters' },
  ] },
  {
    title: 'Financial Statements',
    direct: [
      report('Profit & Loss', 'profitLoss'), report('Balance Sheet', 'balanceSheet'),
      report('Trial Balance', 'trialBalance'), report('Cash Flow Statement', 'cashFlow'),
    ],
  },
  { title: 'Statutory Reports', keys: ['gst', 'tds', 'tcs'] },
];

const BUCKET_PERMISSIONS = {
  sales: 'Sales Reports', purchases: 'Purchase Reports', inventory: 'Inventory Reports',
  expenses: 'Expense Reports', receipts: 'Receipt Reports', payments: 'Payment Reports',
  ledgers: 'Ledger Reports', outstanding: 'Outstanding Registers',
  tds: 'TDS Reports', tcs: 'TCS Reports',
};

export const reportViewPermission = (item) => {
  const name = String(item?.name || '');
  if (name === 'Tally Export') return 'REPORTS::Ledger Reports::EXPORT';
  if (name.startsWith('Cost Centre')) return 'REPORTS::Centre Analysis::VIEW';
  const direct = { 'Profit & Loss': 'Profit & Loss', 'Balance Sheet': 'Balance Sheet', 'Trial Balance': 'Trial Balance', 'Cash Flow Statement': 'Cash Flow', 'GSTR-1': 'GSTR-1', 'GSTR-3B': 'GSTR-3B' };
  const resource = direct[name] || (item?.bucketKey === 'gst' ? 'GST Reports' : BUCKET_PERMISSIONS[item?.bucketKey]);
  return resource ? `REPORTS::${resource}::VIEW` : null;
};

export const canViewBucket = (key, can) => key === 'gst'
  ? ['GSTR-1', 'GSTR-3B', 'GST Reports'].some((resource) => can(`REPORTS::${resource}::VIEW`))
  : can(`REPORTS::${BUCKET_PERMISSIONS[key]}::VIEW`);

export const reportSidebarItems = (isEnabled = () => true, can = () => true) => NAV_GROUPS.flatMap((group) => {
  const buckets = (group.keys || [])
    .filter((key) => (!BUCKETS[key]?.feature || isEnabled(BUCKETS[key].feature)) && canViewBucket(key, can))
    .map((key) => ({ key: `reportBucket:${key}`, label: BUCKETS[key].title, icon: BUCKETS[key].icon, reportBucket: key }));
  const direct = (group.direct || [])
    .filter((item) => (!item.feature || isEnabled(item.feature)) && can(reportViewPermission(item)))
    .map((item) => ({
      key: `reportDirect:${group.title}:${item.name}`, label: item.name, icon: FileSpreadsheet,
      reportItem: { ...item, bucketKey: group.bucket || '', category: group.title, source: group.title === 'Financial Statements' ? 'ledgers' : 'cashBank' },
    }));
  return buckets.length || direct.length ? [{ type: 'subgroup', label: group.title }, ...buckets, ...direct] : [];
});
