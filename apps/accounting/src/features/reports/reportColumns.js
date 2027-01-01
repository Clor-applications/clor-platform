export const genericReportColumns = [
  { key: 'date', label: 'Date' },
  { key: 'number', label: 'Voucher No.' },
  { key: 'party', label: 'Customer / Vendor / Ledger' },
  { key: 'type', label: 'Type' },
  { key: 'status', label: 'Status' },
  { key: 'taxable', label: 'Taxable Amount', money: true },
  { key: 'gst', label: 'GST', money: true },
  { key: 'amount', label: 'Total Amount', money: true },
];

const salesReportColumns = [
  { key: 'number', label: 'Invoice No.' },
  { key: 'date', label: 'Invoice Date' },
  { key: 'dueDate', label: 'Due Date' },
  { key: 'refNo', label: 'Reference No.' },
  { key: 'refDate', label: 'Reference Date' },
  { key: 'party', label: 'Customer Name' },
  { key: 'customerCode', label: 'Customer Code' },
  { key: 'customerType', label: 'Customer Type' },
  { key: 'customerGstin', label: 'Customer GSTIN' },
  { key: 'customerPan', label: 'Customer PAN' },
  { key: 'customerPhone', label: 'Customer Mobile' },
  { key: 'customerEmail', label: 'Customer Email' },
  { key: 'billingAddress', label: 'Billing Address' },
  { key: 'shippingAddress', label: 'Shipping Address' },
  { key: 'customerCity', label: 'Customer City' },
  { key: 'customerState', label: 'Customer State' },
  { key: 'creditLimit', label: 'Credit Limit (₹)', money: true },
  { key: 'paymentTerms', label: 'Payment Terms' },
  { key: 'branch', label: 'Branch' },
  { key: 'warehouse', label: 'Warehouse' },
  { key: 'salesperson', label: 'Salesperson' },
  { key: 'costCentre', label: 'Cost Centre' },
  { key: 'itemCount', label: 'Item Count', numeric: true },
  { key: 'itemCodes', label: 'Item Codes' },
  { key: 'itemNames', label: 'Item Names' },
  { key: 'itemDescriptions', label: 'Item Descriptions' },
  { key: 'hsnSac', label: 'HSN / SAC' },
  { key: 'totalQuantity', label: 'Total Quantity', numeric: true },
  { key: 'subtotal', label: 'Subtotal (₹)', money: true },
  { key: 'discount', label: 'Discount (₹)', money: true },
  { key: 'otherCharges', label: 'Other Charges (₹)', money: true },
  { key: 'taxable', label: 'Taxable Amount (₹)', money: true },
  { key: 'taxType', label: 'Tax Type' },
  { key: 'placeOfSupply', label: 'Place of Supply' },
  { key: 'reverseCharge', label: 'Reverse Charge' },
  { key: 'cgst', label: 'CGST (₹)', money: true },
  { key: 'sgst', label: 'SGST (₹)', money: true },
  { key: 'igst', label: 'IGST (₹)', money: true },
  { key: 'gst', label: 'GST (₹)', money: true },
  { key: 'tdsSection', label: 'TDS Section' },
  { key: 'tdsRate', label: 'TDS Rate (%)', numeric: true },
  { key: 'tdsAmount', label: 'TDS Amount (₹)', money: true },
  { key: 'amount', label: 'Total Amount (₹)', money: true },
  { key: 'paidAmount', label: 'Paid Amount (₹)', money: true },
  { key: 'balanceAmount', label: 'Balance Amount (₹)', money: true },
  { key: 'paymentStatus', label: 'Payment Status' },
  { key: 'lastPaidDate', label: 'Last Paid Date' },
  { key: 'receiptNumbers', label: 'Receipt No.' },
  { key: 'receiptDates', label: 'Receipt Date' },
  { key: 'receiptModes', label: 'Receipt Mode' },
  { key: 'paymentReferences', label: 'Payment Reference' },
  { key: 'salesOrderNumber', label: 'Sales Order No.' },
  { key: 'salesOrderDate', label: 'Sales Order Date' },
  { key: 'salesOrderStatus', label: 'Sales Order Status' },
  { key: 'customerPoRef', label: 'Customer PO Reference' },
  { key: 'expectedDeliveryDate', label: 'Expected Delivery Date' },
  { key: 'creditNoteNumbers', label: 'Credit Note No.' },
  { key: 'creditNoteDates', label: 'Credit Note Date' },
  { key: 'creditNoteAmount', label: 'Credit Note Amount (₹)', money: true },
  { key: 'creditNoteReasons', label: 'Credit Note Reason' },
  { key: 'creditNoteStatus', label: 'Credit Note Status' },
  { key: 'notes', label: 'Notes / Narration' },
  { key: 'createdAt', label: 'Created At' },
  { key: 'updatedAt', label: 'Updated At' },
  { key: 'createdBy', label: 'Created By' },
  { key: 'invoiceCount', label: 'Invoice Count', numeric: true },
  { key: 'customerCount', label: 'Customer Count', numeric: true },
  { key: 'averageInvoiceValue', label: 'Average Invoice Value (₹)', money: true },
  { key: 'itemCode', label: 'Item Code' },
  { key: 'itemName', label: 'Item Name' },
  { key: 'itemCategory', label: 'Item Category' },
  { key: 'averageRate', label: 'Average Rate (₹)', money: true },
  { key: 'month', label: 'Month' },
  { key: 'gstRate', label: 'GST Rate (%)', numeric: true },
  { key: 'originalInvoiceNumber', label: 'Original Invoice No.' },
  { key: 'originalInvoiceDate', label: 'Original Invoice Date' },
  { key: 'creditNoteReason', label: 'Credit Note Reason' },
  { key: 'status', label: 'Status' },
  { key: 'action', label: 'Action' },
];

const salesDefaultColumnKeys = ['number', 'date', 'party', 'branch', 'itemCount', 'taxable', 'gst', 'amount', 'status', 'action'];
const salesColumnByKey = new Map(salesReportColumns.map((column) => [column.key, column]));
const salesColumns = (...keys) => keys.map((key) => salesColumnByKey.get(key)).filter(Boolean);

export const salesReportPresentation = (title) => {
  const lower = String(title || '').toLowerCase();
  if (lower.includes('return') || lower.includes('credit note')) return {
    kind: 'creditNote',
    columns: salesColumns('number', 'date', 'originalInvoiceNumber', 'originalInvoiceDate', 'party', 'customerCode', 'customerGstin', 'creditNoteReason', 'itemCount', 'taxable', 'cgst', 'sgst', 'igst', 'gst', 'amount', 'status', 'notes', 'createdAt', 'createdBy', 'action'),
    defaults: ['number', 'date', 'originalInvoiceNumber', 'party', 'creditNoteReason', 'taxable', 'gst', 'amount', 'status', 'action'],
  };
  if (lower.includes('customer-wise')) return {
    kind: 'customer',
    columns: salesColumns('party', 'customerCode', 'customerType', 'customerGstin', 'customerPan', 'customerPhone', 'customerEmail', 'customerCity', 'customerState', 'billingAddress', 'shippingAddress', 'creditLimit', 'paymentTerms', 'invoiceCount', 'itemCount', 'taxable', 'gst', 'amount', 'averageInvoiceValue', 'paidAmount', 'creditNoteAmount', 'balanceAmount', 'lastPaidDate'),
    defaults: ['party', 'customerGstin', 'invoiceCount', 'taxable', 'gst', 'amount'],
  };
  if (lower.includes('item-wise')) return {
    kind: 'item',
    columns: salesColumns('itemCode', 'itemName', 'itemCategory', 'hsnSac', 'invoiceCount', 'customerCount', 'totalQuantity', 'averageRate', 'taxable', 'cgst', 'sgst', 'igst', 'gst', 'amount'),
    defaults: ['itemCode', 'itemName', 'totalQuantity', 'taxable', 'gst', 'amount'],
  };
  if (lower.includes('category-wise')) return {
    kind: 'category',
    columns: salesColumns('itemCategory', 'itemCount', 'invoiceCount', 'customerCount', 'totalQuantity', 'taxable', 'gst', 'amount', 'averageInvoiceValue'),
    defaults: ['itemCategory', 'itemCount', 'totalQuantity', 'taxable', 'gst', 'amount'],
  };
  if (lower.includes('branch-wise')) return {
    kind: 'branch',
    columns: salesColumns('branch', 'invoiceCount', 'customerCount', 'itemCount', 'totalQuantity', 'taxable', 'cgst', 'sgst', 'igst', 'gst', 'amount', 'paidAmount', 'balanceAmount', 'averageInvoiceValue'),
    defaults: ['branch', 'invoiceCount', 'customerCount', 'itemCount', 'taxable', 'gst', 'amount', 'paidAmount', 'balanceAmount'],
  };
  if (lower.includes('salesperson-wise')) return {
    kind: 'salesperson',
    columns: salesColumns('salesperson', 'invoiceCount', 'customerCount', 'itemCount', 'totalQuantity', 'taxable', 'gst', 'amount', 'paidAmount', 'balanceAmount', 'averageInvoiceValue'),
    defaults: ['salesperson', 'customerCount', 'invoiceCount', 'taxable', 'gst', 'amount'],
  };
  if (lower.includes('monthly')) return {
    kind: 'month',
    columns: salesColumns('month', 'invoiceCount', 'customerCount', 'itemCount', 'totalQuantity', 'taxable', 'cgst', 'sgst', 'igst', 'gst', 'amount', 'paidAmount', 'creditNoteAmount', 'balanceAmount', 'averageInvoiceValue'),
    defaults: ['month', 'invoiceCount', 'totalQuantity', 'taxable', 'gst', 'amount'],
  };
  if (lower.includes('gst-wise')) return {
    kind: 'gst',
    columns: salesColumns('gstRate', 'invoiceCount', 'customerCount', 'taxable', 'cgst', 'sgst', 'igst', 'gst', 'amount'),
    defaults: ['gstRate', 'invoiceCount', 'customerCount', 'taxable', 'cgst', 'sgst', 'igst', 'gst', 'amount'],
  };
  if (lower.includes('hsn') || lower.includes('sac')) return {
    kind: 'hsn',
    columns: salesColumns('hsnSac', 'itemCount', 'invoiceCount', 'customerCount', 'totalQuantity', 'taxable', 'cgst', 'sgst', 'igst', 'gst', 'amount'),
    defaults: ['hsnSac', 'itemCount', 'invoiceCount', 'customerCount', 'totalQuantity', 'taxable', 'gst', 'amount'],
  };
  return { kind: 'invoice', columns: salesReportColumns, defaults: salesDefaultColumnKeys };
};

const purchaseReportColumns = [
  ...salesColumns('number', 'date', 'dueDate', 'refNo', 'refDate', 'party'),
  { key: 'vendorCode', label: 'Vendor Code' },
  { key: 'vendorGstin', label: 'Vendor GSTIN' },
  ...salesColumns('branch', 'warehouse', 'itemCount', 'itemCodes', 'itemNames', 'itemDescriptions', 'hsnSac', 'totalQuantity', 'subtotal', 'discount', 'otherCharges', 'taxable', 'taxType', 'placeOfSupply', 'reverseCharge', 'cgst', 'sgst', 'igst', 'gst', 'tdsSection', 'tdsRate', 'tdsAmount', 'amount', 'paidAmount', 'balanceAmount', 'paymentStatus', 'lastPaidDate'),
  { key: 'purchaseOrderNumber', label: 'Purchase Order No.' },
  { key: 'originalBillNumber', label: 'Original Bill No.' },
  { key: 'returnReason', label: 'Return Reason' },
  ...salesColumns('notes', 'createdAt', 'updatedAt', 'createdBy', 'invoiceCount', 'itemCount', 'customerCount', 'itemCode', 'itemName', 'itemCategory', 'month', 'status', 'action'),
].filter((column, index, columns) => columns.findIndex((candidate) => candidate.key === column.key) === index)
  .map((column) => ({ ...column, label: ({ number: 'Bill No.', date: 'Bill Date', party: 'Vendor Name', invoiceCount: 'Bill Count', customerCount: 'Vendor Count' })[column.key] || column.label }));
const purchaseColumnByKey = new Map(purchaseReportColumns.map((column) => [column.key, column]));
const purchaseColumns = (...keys) => keys.map((key) => purchaseColumnByKey.get(key)).filter(Boolean);

export const purchaseReportPresentation = (title) => {
  const lower = String(title || '').toLowerCase();
  if (lower.includes('return')) return {
    kind: 'debitNote', columns: purchaseReportColumns.map((column) => ({ ...column, label: ({ number: 'Debit Note No.', date: 'Return Date' })[column.key] || column.label })),
    defaults: ['number', 'date', 'originalBillNumber', 'party', 'itemCount', 'taxable', 'gst', 'amount', 'status'],
  };
  if (lower.includes('vendor-wise')) return {
    kind: 'vendor', columns: purchaseColumns('party', 'vendorCode', 'vendorGstin', 'invoiceCount', 'taxable', 'gst', 'amount', 'paidAmount', 'balanceAmount'),
    defaults: ['party', 'vendorGstin', 'invoiceCount', 'taxable', 'gst', 'amount'],
  };
  if (lower.includes('item-wise')) return {
    kind: 'item', columns: purchaseColumns('itemCode', 'itemName', 'itemCategory', 'hsnSac', 'invoiceCount', 'totalQuantity', 'taxable', 'gst', 'amount'),
    defaults: ['itemCode', 'itemName', 'totalQuantity', 'taxable', 'gst', 'amount'],
  };
  if (lower.includes('category-wise')) return {
    kind: 'category', columns: purchaseColumns('itemCategory', 'itemCount', 'invoiceCount', 'totalQuantity', 'taxable', 'gst', 'amount'),
    defaults: ['itemCategory', 'itemCount', 'totalQuantity', 'taxable', 'gst', 'amount'],
  };
  if (lower.includes('monthly')) return {
    kind: 'month', columns: purchaseColumns('month', 'invoiceCount', 'itemCount', 'totalQuantity', 'taxable', 'gst', 'amount'),
    defaults: ['month', 'invoiceCount', 'totalQuantity', 'taxable', 'gst', 'amount'],
  };
  return {
    kind: 'bill', columns: purchaseReportColumns,
    defaults: ['number', 'date', 'party', 'itemCount', 'taxable', 'gst', 'amount', 'status', 'action'],
  };
};

const expenseReportColumns = [
  ...purchaseColumns('number', 'date', 'dueDate', 'refNo', 'party', 'vendorCode', 'vendorGstin', 'branch', 'warehouse'),
  { key: 'costCentre', label: 'Cost Centre' },
  { key: 'expenseLedger', label: 'Expense Ledger' },
  { key: 'expenseCategory', label: 'Expense Category' },
  ...purchaseColumns('itemCount', 'itemDescriptions', 'subtotal', 'taxable', 'cgst', 'sgst', 'igst', 'gst', 'tdsSection', 'tdsRate', 'tdsAmount', 'amount', 'paidAmount', 'balanceAmount', 'paymentStatus', 'lastPaidDate', 'notes', 'createdAt', 'createdBy', 'invoiceCount', 'month', 'status'),
].map((column) => ({ ...column, label: ({ number: 'Expense No.', date: 'Expense Date', party: 'Vendor Name', invoiceCount: 'Expense Count' })[column.key] || column.label }));
const expenseColumnByKey = new Map(expenseReportColumns.map((column) => [column.key, column]));
const expenseColumns = (...keys) => keys.map((key) => expenseColumnByKey.get(key)).filter(Boolean);

export const expenseReportPresentation = (title) => {
  const lower = String(title || '').toLowerCase();
  if (lower.includes('ledger-wise')) return { kind: 'expenseLedger', columns: expenseColumns('expenseLedger', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'), defaults: ['expenseLedger', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'] };
  if (lower.includes('category-wise')) return { kind: 'expenseCategory', columns: expenseColumns('expenseCategory', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'), defaults: ['expenseCategory', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'] };
  if (lower.includes('vendor-wise')) return { kind: 'expenseVendor', columns: expenseColumns('party', 'vendorGstin', 'invoiceCount', 'taxable', 'gst', 'amount'), defaults: ['party', 'vendorGstin', 'invoiceCount', 'taxable', 'gst', 'amount'] };
  if (lower.includes('branch-wise')) return { kind: 'expenseBranch', columns: expenseColumns('branch', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'), defaults: ['branch', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'] };
  if (lower.includes('cost centre-wise')) return { kind: 'expenseCostCentre', columns: expenseColumns('costCentre', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'), defaults: ['costCentre', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'] };
  if (lower.includes('monthly')) return { kind: 'expenseMonth', columns: expenseColumns('month', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'), defaults: ['month', 'invoiceCount', 'taxable', 'gst', 'tdsAmount', 'amount'] };
  return { kind: 'expense', columns: expenseReportColumns, defaults: ['number', 'date', 'party', 'expenseCategory', 'taxable', 'gst', 'amount', 'status'] };
};

const moneyReportColumns = [
  { key: 'number', label: 'Voucher No.' },
  { key: 'date', label: 'Date' },
  { key: 'party', label: 'Party / Ledger' },
  { key: 'cashBankLedger', label: 'Cash / Bank Ledger' },
  { key: 'mode', label: 'Mode' },
  { key: 'reference', label: 'Reference' },
  { key: 'invoiceNumbers', label: 'Invoice No.' },
  { key: 'billNumbers', label: 'Bill No.' },
  { key: 'transactionCount', label: 'Transactions', numeric: true },
  { key: 'amount', label: 'Amount (₹)', money: true },
  { key: 'allocatedAmount', label: 'Allocated (₹)', money: true },
  { key: 'advanceAmount', label: 'Advance (₹)', money: true },
  { key: 'tdsAmount', label: 'TDS (₹)', money: true },
  { key: 'netCashAmount', label: 'Cash / Bank Amount (₹)', money: true },
  { key: 'status', label: 'Status' },
  { key: 'notes', label: 'Narration' },
  { key: 'action', label: 'Action' },
];
const moneyColumnByKey = new Map(moneyReportColumns.map((column) => [column.key, column]));
const moneyColumns = (...keys) => keys.map((key) => moneyColumnByKey.get(key)).filter(Boolean);

export const moneyReportPresentation = (title) => {
  if (/^(Customer\/Ledger-wise Receipts|Vendor\/Ledger-wise Payments)$/.test(title)) return { kind: 'moneyGroupParty', columns: moneyColumns('party', 'transactionCount', 'amount', 'tdsAmount', 'netCashAmount'), defaults: ['party', 'transactionCount', 'amount', 'tdsAmount', 'netCashAmount'] };
  if (/^Bank-wise/.test(title)) return { kind: 'moneyGroupBank', columns: moneyColumns('cashBankLedger', 'transactionCount', 'amount', 'tdsAmount', 'netCashAmount'), defaults: ['cashBankLedger', 'transactionCount', 'amount', 'tdsAmount', 'netCashAmount'] };
  if (/adjusted/i.test(title)) return { kind: 'moneyDetail', columns: moneyReportColumns, defaults: ['number', 'date', 'party', title.startsWith('Invoice') ? 'invoiceNumbers' : 'billNumbers', 'allocatedAmount', 'tdsAmount', 'amount', 'status'] };
  if (/^Advance /.test(title)) return { kind: 'moneyDetail', columns: moneyReportColumns, defaults: ['number', 'date', 'party', 'cashBankLedger', 'mode', 'advanceAmount', 'amount', 'status'] };
  if (/^TDS/.test(title)) return { kind: 'moneyDetail', columns: moneyReportColumns, defaults: ['number', 'date', 'party', 'cashBankLedger', 'amount', 'tdsAmount', 'netCashAmount', 'status'] };
  return { kind: 'moneyDetail', columns: moneyReportColumns, defaults: ['number', 'date', 'party', 'cashBankLedger', 'mode', 'amount', 'tdsAmount', 'status', ...(title === 'Receipt Register' ? ['action'] : [])] };
};

const exportLineColumns = [
  { key: 'exportLineNo', label: 'Line No.' },
  { key: 'itemCode', label: 'Item / Ledger Code' },
  { key: 'itemName', label: 'Item / Ledger Name' },
  { key: 'itemDescription', label: 'Line Description' },
  { key: 'hsnSac', label: 'HSN / SAC' },
  { key: 'quantity', label: 'Quantity' },
  { key: 'unit', label: 'Unit' },
  { key: 'rate', label: 'Rate' },
  { key: 'lineDiscount', label: 'Line Discount' },
  { key: 'gstRate', label: 'GST Rate (%)' },
];

export const detailedExportColumns = (columns, hasDetails) => {
  const base = columns.filter((column) => column.key !== 'action');
  if (!hasDetails) return base;
  const keys = new Set(base.map((column) => column.key));
  return [...base, ...exportLineColumns.filter((column) => !keys.has(column.key))];
};
