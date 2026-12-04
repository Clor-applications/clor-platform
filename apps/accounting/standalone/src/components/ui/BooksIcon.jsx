import React from 'react';

// Each icon occupies a 128 × 128 window on the supplied 1536 × 1024 sheet.
const iconCenters = {
  dashboard: [93, 241], sales: [252, 241], purchase: [402, 241],
  invoice: [550, 241], bill: [693, 241], payment: [840, 241],
  receipt: [986, 241], expense: [1131, 241], bank: [1285, 241],
  cash: [1442, 241],
  journal: [92, 461], ledger: [248, 461], chartOfAccounts: [398, 461],
  trialBalance: [547, 461], balanceSheet: [694, 461], profitLoss: [844, 461],
  report: [990, 461], gst: [1140, 461], audit: [1286, 461],
  reconciliation: [1442, 461],
  inventory: [92, 673], items: [248, 673], stockTransfer: [395, 673],
  warehouse: [547, 673], projects: [694, 673], centres: [844, 673],
  budgets: [989, 673], approvals: [1136, 673], workflows: [1283, 673],
  documents: [1442, 673],
  customers: [92, 869], vendors: [246, 869], contacts: [394, 869],
  employee: [549, 869], assets: [691, 869], depreciation: [842, 869],
  settings: [990, 869], users: [1137, 869], activity: [1293, 869],
  help: [1443, 869],
};

const aliases = {
  salesMenu: 'sales', purchasesMenu: 'purchase', purchaseOverview: 'purchase',
  salesOrder: 'sales', salesOrders: 'sales', purchaseOrder: 'purchase', purchaseOrders: 'purchase',
  invoices: 'invoice', bills: 'bill', receipts: 'receipt', payments: 'payment', expenses: 'expense',
  customer: 'customers', vendor: 'vendors', salesperson: 'employee', salesmen: 'employee',
  cashBankMenu: 'bank', bankCashAccounts: 'bank', bankAccount: 'bank',
  cashBank: 'cash', bankReco: 'reconciliation', bankReconciliation: 'reconciliation',
  transfer: 'stockTransfer', warehouseTransfers: 'stockTransfer', branchTransfers: 'stockTransfer',
  inventoryMenu: 'inventory', item: 'items', warehouses: 'warehouse', stockAdjustments: 'stockTransfer',
  journalMenu: 'journal', journalEntries: 'journal', account: 'ledger', bankCash: 'chartOfAccounts',
  ledgerTrialBalance: 'ledger', ledgerStatement: 'ledger', reports: 'report',
  complianceMenu: 'gst', gstCompliance: 'gst', gstRates: 'gst', gstr1: 'gst', gstr2bReco: 'gst', gstr3b: 'gst',
  dimensionReport: 'centres', costCentreSummary: 'centres', costCentreProfitLoss: 'centres',
  costCenters: 'centres', profitCenters: 'centres', mdm: 'chartOfAccounts',
  approvalsMenu: 'approvals', approvalConfig: 'workflows', approvalRules: 'workflows',
  invoiceTemplates: 'documents', docNumbering: 'documents', roles: 'users',
  settingsUsers: 'users', settingsRoles: 'users', auditTrail: 'audit',
  fixedAssets: 'assets', features: 'settings',
};

export function iconPosition(name) {
  const alias = name?.startsWith('approvals') ? 'approvals' : aliases[name];
  return iconCenters[alias || name];
}

export default function BooksIcon({ name, size = 18, fallback: Fallback, weight }) {
  const point = iconPosition(name);
  if (!Array.isArray(point)) {
    return Fallback ? <Fallback size={size} weight={weight} aria-hidden="true" /> : null;
  }

  const [x, y] = point;
  return <span
    aria-hidden="true"
    className="ui-books-icon"
    style={{
      width: size,
      height: size,
      backgroundPosition: `${(x - 64) / 1408 * 100}% ${(y - 64) / 896 * 100}%`,
    }}
  />;
}
