import React from 'react';

import { iconCenters } from '../../../../../packages/ui/src/components/ui/product-icons/booksIconPositions';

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
