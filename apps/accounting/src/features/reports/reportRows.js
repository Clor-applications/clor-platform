import { salesReportPresentation, purchaseReportPresentation, expenseReportPresentation, moneyReportPresentation } from './reportColumns';

const collectionFor = (db, source) => {
  if (source === 'sales') return db?.invoices || [];
  if (source === 'purchases') return db?.bills || db?.purchases || [];
  if (source === 'expenses') return db?.expenses || [];
  if (source === 'receipts') return (db?.payments || []).filter((row) => /^(in|inflow)$/i.test(String(row.direction || '')) || /receipt|received/i.test(String(row.type || row.kind || row.voucherType || '')));
  if (source === 'payments') return (db?.payments || []).filter((row) => !/^(in|inflow)$/i.test(String(row.direction || '')) && !/receipt|received/i.test(String(row.type || row.kind || row.voucherType || '')));
  if (source === 'journals') return db?.journalEntries || db?.journals || [];
  if (source === 'inventory') return db?.items || [];
  if (source === 'ledgers') return db?.chartOfAccounts || [];
  if (source === 'cashBank') return db?.bankTransactions || db?.cashBankTransactions || db?.payments || [];
  if (source === 'gst') return [...(db?.invoices || []), ...(db?.bills || []), ...(db?.expenses || [])];
  if (source === 'tds') return db?.tdsEvents || db?.payments || [];
  return [];
};

const rowDate = (row) => String(row?.date || row?.invoiceDate || row?.billDate || row?.createdAt || '').slice(0, 10);
const rowNumber = (row) => row?.number || row?.receiptNo || row?.paymentNo || row?.invoiceNumber || row?.billNumber || row?.voucherNo || row?.code || `#${row?.id || ''}`;
const rowParty = (row) => row?.customerName || row?.vendorName || row?.partyName || row?.ledgerName || row?.payee || row?.name || '—';
const rowAmount = (row) => Number(row?.total ?? row?.amount ?? row?.balance ?? row?.closingBalance ?? 0) || 0;

const addressText = (value) => {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return [value.addressLine1, value.addressLine2, value.street, value.city, value.state, value.pincode || value.pinCode, value.country]
    .filter(Boolean).join(', ');
};

const linkedSalesDetails = (db, invoice) => {
  const customer = (db?.customers || []).find((row) => String(row?.id) === String(invoice?.customerId)) || {};
  const order = (db?.salesOrders || []).find((row) =>
    [invoice?.salesOrderId, invoice?.sourceSalesOrderId, invoice?.sourceOrderId].filter(Boolean).some((id) => String(id) === String(row?.id)) ||
    String(row?.convertedInvoiceId || '') === String(invoice?.id || '')
  ) || {};
  const receipts = (db?.payments || []).filter((payment) =>
    Number(payment?.companyId) === Number(invoice?.companyId) &&
    (payment?.allocations || []).some((allocation) =>
      String(allocation?.voucherType || '').toLowerCase() === 'invoice' && String(allocation?.voucherId) === String(invoice?.id)
    )
  );
  const creditNotes = (db?.creditNotes || []).filter((note) =>
    String(note?.originalInvoiceId || '') === String(invoice?.id || '') ||
    String(note?.originalInvoiceNumber || '') === String(rowNumber(invoice)) ||
    (note?.invoiceIds || []).some((id) => String(id) === String(invoice?.id))
  );
  const itemsById = new Map((db?.items || []).map((item) => [String(item?.id), item]));
  const lines = Array.isArray(invoice?.items) ? invoice.items : [];
  const itemValues = (selector) => lines.map((line) => selector(line, itemsById.get(String(line?.itemId)) || {})).filter(Boolean).join(', ');
  const receiptAllocation = (receipt) => (receipt?.allocations || []).find((allocation) => String(allocation?.voucherId) === String(invoice?.id));
  return {
    customerCode: customer.code || customer.customerCode || invoice?.customerCode || '',
    customerType: customer.type || customer.customerType || '',
    customerGstin: invoice?.customerGstin || customer.gstin || '',
    customerPan: customer.pan || '',
    customerPhone: customer.mobile || customer.phone || '',
    customerEmail: customer.email || '',
    billingAddress: addressText(customer.billingAddress || customer.address),
    shippingAddress: addressText(invoice?.shippingAddress || customer.shippingAddress),
    customerCity: customer.city || customer.billingCity || '',
    customerState: customer.state || invoice?.placeOfSupplyState || '',
    creditLimit: Number(customer.creditLimit || 0),
    paymentTerms: customer.paymentTerms || customer.creditDays ? `${customer.paymentTerms || customer.creditDays}${customer.creditDays && !String(customer.paymentTerms || '').toLowerCase().includes('day') ? ' Days' : ''}` : '',
    itemCodes: itemValues((line, item) => item.code || line.itemCode),
    itemNames: itemValues((line, item) => item.name || line.itemName || line.description),
    itemDescriptions: itemValues((line, item) => line.description || item.description),
    hsnSac: itemValues((line, item) => line.hsn || line.sac || line.hsnSac || item.hsn || item.sac || item.hsnSac),
    totalQuantity: lines.reduce((sum, line) => sum + (Number(line?.quantity) || 0), 0),
    salesOrderNumber: order.number || invoice?.salesOrderNumber || '',
    salesOrderDate: rowDate(order),
    salesOrderStatus: order.status || '',
    customerPoRef: order.customerPoRef || order.poRef || invoice?.customerPoRef || '',
    expectedDeliveryDate: order.expectedDate || order.deliveryDate || '',
    paidAmount: Number(invoice?.paidAmount || 0),
    balanceAmount: Math.max(0, rowAmount(invoice) - Number(invoice?.paidAmount || 0) - creditNotes.reduce((sum, note) => sum + (Number(note?.total) || 0), 0)),
    paymentStatus: invoice?.status || '',
    lastPaidDate: receipts.map(rowDate).filter(Boolean).sort().at(-1) || '',
    receiptNumbers: receipts.map(rowNumber).filter(Boolean).join(', '),
    receiptDates: receipts.map(rowDate).filter(Boolean).join(', '),
    receiptModes: [...new Set(receipts.map((receipt) => receipt.mode).filter(Boolean))].join(', '),
    paymentReferences: receipts.map((receipt) => receipt.reference || receipt.refNo).filter(Boolean).join(', '),
    allocatedReceiptAmount: receipts.reduce((sum, receipt) => sum + (Number(receiptAllocation(receipt)?.amount) || 0), 0),
    creditNoteNumbers: creditNotes.map(rowNumber).join(', '),
    creditNoteDates: creditNotes.map(rowDate).filter(Boolean).join(', '),
    creditNoteAmount: creditNotes.reduce((sum, note) => sum + (Number(note?.total) || 0), 0),
    creditNoteReasons: [...new Set(creditNotes.map((note) => note.reasonLabel || note.reason).filter(Boolean))].join(', '),
    creditNoteStatus: [...new Set(creditNotes.map((note) => note.status).filter(Boolean))].join(', '),
  };
};

const linkedPurchaseDetails = (db, bill) => {
  const vendor = (db?.vendors || []).find((entry) => String(entry?.id) === String(bill?.vendorId)) || {};
  const order = (db?.purchaseOrders || []).find((entry) => String(entry?.id) === String(bill?.sourcePurchaseOrderId || bill?.purchaseOrderId)) || {};
  const itemsById = new Map((db?.items || []).map((item) => [String(item?.id), item]));
  const lines = Array.isArray(bill?.items) ? bill.items : [];
  const itemValues = (select) => lines.map((line) => select(line, itemsById.get(String(line?.itemId)) || {})).filter(Boolean).join(', ');
  const payments = (db?.payments || []).filter((payment) => (payment?.allocations || []).some((allocation) =>
    String(allocation?.voucherId) === String(bill?.id) && /bill|purchase/i.test(String(allocation?.voucherType || ''))
  ));
  const debitNotes = (db?.debitNotes || []).filter((note) =>
    String(note?.originalBillId || '') === String(bill?.id) || String(note?.originalBillNumber || '') === String(rowNumber(bill))
  );
  const paidAmount = Number(bill?.paidAmount || 0) || payments.reduce((sum, payment) => sum + (payment.allocations || [])
    .filter((allocation) => String(allocation?.voucherId) === String(bill?.id))
    .reduce((value, allocation) => value + (Number(allocation?.amount) || 0), 0), 0);
  return {
    vendorCode: vendor.code || bill?.vendorCode || '',
    vendorGstin: bill?.vendorGstin || bill?.partyGstin || vendor.gstin || vendor.gstNo || '',
    itemCodes: itemValues((line, item) => item.code || line.itemCode),
    itemNames: itemValues((line, item) => item.name || line.itemName || line.description),
    itemDescriptions: itemValues((line, item) => line.description || item.description),
    hsnSac: itemValues((line, item) => line.hsn || line.sac || line.hsnSac || item.hsn || item.sac || item.hsnSac),
    totalQuantity: lines.reduce((sum, line) => sum + (Number(line?.quantity) || 0), 0),
    purchaseOrderNumber: order.number || bill?.purchaseOrderNumber || '',
    originalBillNumber: bill?.originalBillNumber || '',
    returnReason: bill?.reasonLabel || bill?.reason || '',
    paidAmount,
    balanceAmount: Math.max(0, rowAmount(bill) - paidAmount - debitNotes.reduce((sum, note) => sum + (Number(note?.total) || 0), 0)),
    paymentStatus: bill?.status || '',
    lastPaidDate: payments.map(rowDate).filter(Boolean).sort().at(-1) || '',
  };
};

const linkedExpenseDetails = (db, expense) => {
  const vendor = (db?.vendors || []).find((entry) => String(entry?.id) === String(expense?.vendorId)) || {};
  const accounts = db?.chartOfAccounts || [];
  const lines = Array.isArray(expense?.lines) ? expense.lines : [];
  const ledger = accounts.find((entry) => String(entry?.id) === String(expense?.ledgerId)) || {};
  return {
    vendorCode: vendor.code || expense?.vendorCode || '',
    vendorGstin: expense?.vendorGstin || expense?.partyGstin || vendor.gstin || vendor.gstNo || '',
    expenseLedger: expense?.ledgerName || ledger.name || lines.map((line) => line.ledgerName || accounts.find((entry) => String(entry?.id) === String(line?.ledgerId))?.name).filter(Boolean).join(', ') || 'Unassigned',
    expenseCategory: expense?.category || expense?.categoryName || 'Uncategorised',
    itemDescriptions: lines.map((line) => line.description).filter(Boolean).join(', '),
    paidAmount: Number(expense?.paidAmount || 0),
    balanceAmount: Math.max(0, rowAmount(expense) - Number(expense?.paidAmount || 0)),
    paymentStatus: expense?.status || '',
  };
};

const moneyAccountName = (db, row) => {
  const accountId = row?.cashBankAccountId || row?.bankAccountId || row?.ledgerAccountId;
  const account = [...(db?.chartOfAccounts || []), ...(db?.bankAccounts || [])].find((entry) => String(entry?.id) === String(accountId));
  return row?.cashBankAccountName || row?.bankAccountName || account?.name || row?.bankName || row?.mode || 'Unassigned';
};

const matchesMoneyReport = (db, row, title) => {
  const isCash = /cash/i.test(`${row?.mode || ''} ${moneyAccountName(db, row)}`);
  const allocations = Array.isArray(row?.allocations) ? row.allocations : [];
  if (/^Cash /.test(title)) return isCash;
  if (/^Bank-wise/.test(title)) return !isCash;
  if (/^Advance /.test(title)) return Boolean(row?.isAdvance) || allocations.length === 0;
  if (/Invoice-adjusted/.test(title)) return allocations.some((allocation) => /invoice/i.test(String(allocation?.voucherType || '')));
  if (/Bill-adjusted/.test(title)) return allocations.some((allocation) => /bill|purchase/i.test(String(allocation?.voucherType || '')));
  if (/^TDS/.test(title)) return Number(row?.tdsAmount || 0) > 0;
  return true;
};

const linkedMoneyDetails = (db, row, source) => {
  const allocations = Array.isArray(row?.allocations) ? row.allocations : [];
  const namesFor = (kind, collection) => allocations.filter((allocation) => kind.test(String(allocation?.voucherType || '')))
    .map((allocation) => allocation?.voucherNumber || allocation?.number || collection.find((entry) => String(entry?.id) === String(allocation?.voucherId))?.number)
    .filter(Boolean).join(', ');
  const amount = rowAmount(row);
  const allocatedAmount = Number(row?.allocatedAmount ?? allocations.reduce((sum, allocation) => sum + (Number(allocation?.amount) || 0), 0)) || 0;
  return {
    cashBankLedger: moneyAccountName(db, row),
    mode: row?.mode || '',
    reference: row?.reference || row?.refNo || row?.transactionRef || '',
    invoiceNumbers: namesFor(/invoice/i, db?.invoices || []),
    billNumbers: namesFor(/bill|purchase/i, db?.bills || []),
    allocatedAmount,
    advanceAmount: Math.max(0, amount - allocatedAmount),
    netCashAmount: Number(row?.netCashAmount ?? (source === 'receipts' ? amount - Number(row?.tdsAmount || 0) : amount)) || 0,
  };
};

export const normalizedReportRows = (db, bucket, title, scope = {}) => {
  const presentation = bucket?.source === 'sales' ? salesReportPresentation(title)
    : bucket?.source === 'purchases' ? purchaseReportPresentation(title)
      : bucket?.source === 'expenses' ? expenseReportPresentation(title)
        : ['receipts', 'payments'].includes(bucket?.source) ? moneyReportPresentation(title) : null;
  const unfilteredSourceRows = presentation?.kind === 'creditNote' ? (db?.creditNotes || [])
    : presentation?.kind === 'debitNote' ? (db?.debitNotes || []) : collectionFor(db, bucket?.source);
  const sourceRows = ['receipts', 'payments'].includes(bucket?.source)
    ? unfilteredSourceRows.filter((row) => matchesMoneyReport(db, row, title)) : unfilteredSourceRows;
  const companyMasters = (collection) => (collection || []).filter((entry) => !scope.companyId || !entry?.companyId || String(entry.companyId) === String(scope.companyId));
  const displayMasterName = (entry) => entry?.name || entry?.branchName || entry?.warehouseName || entry?.label || entry?.code || '';
  const nameFrom = (collection, id) => displayMasterName(companyMasters(collection).find((entry) => String(entry?.id) === String(id)));
  const defaultMaster = (collection, requestedId) => {
    const list = companyMasters(collection);
    return list.find((entry) => requestedId && String(entry?.id) === String(requestedId))
      || list.find((entry) => entry?.isDefault || entry?.default)
      || list[0]
      || null;
  };
  const defaultBranch = defaultMaster(db?.branches, scope.defaultBranchId);
  const defaultWarehouse = defaultMaster(db?.warehouses, scope.defaultWarehouseId);
  const defaultBranchName = displayMasterName(defaultBranch);
  const defaultWarehouseName = displayMasterName(defaultWarehouse);
  const base = sourceRows.map((row, index) => ({
    id: row?.id || `${rowNumber(row)}-${index}`,
    date: rowDate(row), number: rowNumber(row), party: rowParty(row),
    type: row?.type || row?.voucherType || bucket?.title || 'Recorded',
    status: row?.status || 'Recorded',
    branch: row?.branchName || row?.branch?.name || nameFrom(db?.branches, row?.branchId || row?.branch?.id || row?.branch) || (typeof row?.branch === 'string' ? row.branch : '') || defaultBranchName || 'Default Branch',
    branchId: String(row?.branchId || row?.branch?.id || defaultBranch?.id || ''),
    warehouse: row?.warehouseName || row?.warehouse?.name || nameFrom(db?.warehouses, row?.warehouseId || row?.warehouse?.id || row?.warehouse) || (typeof row?.warehouse === 'string' ? row.warehouse : '') || defaultWarehouseName || 'Default Warehouse',
    warehouseId: String(row?.warehouseId || row?.warehouse?.id || defaultWarehouse?.id || ''),
    itemCount: Array.isArray(row?.items) ? row.items.length : Array.isArray(row?.lines) ? row.lines.length : Number(row?.itemCount || 0),
    ...linkedSalesDetails(db, row),
    ...(bucket?.source === 'purchases' ? linkedPurchaseDetails(db, row) : {}),
    ...(bucket?.source === 'expenses' ? linkedExpenseDetails(db, row) : {}),
    ...(['receipts', 'payments'].includes(bucket?.source) ? linkedMoneyDetails(db, row, bucket.source) : {}),
    dueDate: row?.dueDate || '', refNo: row?.refNo || row?.reference || '', refDate: row?.refDate || '',
    salesperson: row?.salespersonName || row?.salesmanName || row?.salesperson || nameFrom(db?.salesmen || db?.salespersons, row?.salesmanId || row?.salespersonId) || '',
    costCentre: row?.costCenterName || row?.costCentreName || nameFrom(db?.costCenters, row?.costCenterId || row?.costCentreId) || '',
    subtotal: Number(row?.subtotal ?? row?.taxableTotal ?? row?.taxableAmount ?? 0) || 0,
    discount: Number(row?.invoiceDiscountApplied ?? row?.discountAmount ?? 0) || 0,
    otherCharges: Number(row?.otherChargesTotal ?? 0) || 0,
    taxable: Number(row?.taxableTotal ?? row?.subtotal ?? row?.taxableAmount ?? 0) || 0,
    taxType: row?.taxType || '', placeOfSupply: row?.placeOfSupplyState || row?.placeOfSupply || '', reverseCharge: row?.reverseCharge ? 'Yes' : 'No',
    cgst: Number(row?.cgstTotal || 0), sgst: Number(row?.sgstTotal || 0), igst: Number(row?.igstTotal || 0),
    gst: Number(row?.gstTotal ?? row?.taxAmount ?? row?.gst ?? 0) || 0,
    tdsSection: row?.tdsSection || '', tdsRate: Number(row?.tdsRate || 0), tdsAmount: Number(row?.tdsAmount || 0),
    originalInvoiceNumber: row?.originalInvoiceNumber || '', originalInvoiceDate: row?.originalInvoiceDate || '', creditNoteReason: row?.reasonLabel || row?.reason || '',
    notes: row?.notes || row?.narration || '', createdAt: row?.createdAt || '', updatedAt: row?.updatedAt || '', createdBy: row?.createdByName || row?.createdBy || '',
    amount: rowAmount(row), raw: row,
  })).filter((row) => !scope.companyId || !row?.raw?.companyId || String(row.raw.companyId) === String(scope.companyId))
    .filter((row) => !scope.from || !row.date || row.date >= scope.from)
    .filter((row) => !scope.to || !row.date || row.date <= scope.to)
    .filter((row) => !scope.branch || scope.branch === 'all' || row.branchId === scope.branch || row.branch === scope.branch)
    .filter((row) => !scope.warehouse || scope.warehouse === 'all' || row.warehouseId === scope.warehouse || row.warehouse === scope.warehouse)
    .filter((row) => {
      if (bucket?.source !== 'sales' || title === 'Sales Return Register' || scope.salesScope === 'all') return true;
      const status = String(row.status || '').trim().toLowerCase();
      return scope.salesScope === 'drafts' ? status === 'draft' : !['draft', 'cancelled', 'canceled', 'void', 'voided'].includes(status);
    });

  if (!presentation || ['invoice', 'creditNote', 'bill', 'debitNote', 'expense', 'moneyDetail'].includes(presentation.kind)) return base;

  const summarySeed = (id, values = {}) => ({
    id, invoiceCount: 0, customerCount: 0, itemCount: 0, totalQuantity: 0,
    taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, tdsAmount: 0, amount: 0,
    paidAmount: 0, balanceAmount: 0, creditNoteAmount: 0, allocatedAmount: 0, advanceAmount: 0, netCashAmount: 0,
    ...values,
    _invoiceIds: new Set(), _customerIds: new Set(), _itemIds: new Set(), _rateTotal: 0, _exportRows: [],
  });
  const addSummary = (current, row, factor = 1) => {
    current._exportRows.push(row);
    current._invoiceIds.add(String(row.id));
    current._customerIds.add(String(row.raw?.customerId || row.party));
    (row.raw?.items || []).forEach((line) => current._itemIds.add(String(line?.itemId || line?.itemCode || line?.description || '')));
    current.totalQuantity += (Number(row.totalQuantity) || 0) * factor;
    for (const key of ['taxable', 'cgst', 'sgst', 'igst', 'gst', 'tdsAmount', 'amount', 'paidAmount', 'balanceAmount', 'creditNoteAmount', 'allocatedAmount', 'advanceAmount', 'netCashAmount']) current[key] += (Number(row[key]) || 0) * factor;
    current._rateTotal += (Number(row.taxable) || 0) * factor;
  };
  const finish = (rows) => rows.map((row) => ({
    ...row,
    invoiceCount: row._invoiceIds.size,
    transactionCount: row._invoiceIds.size,
    customerCount: row._customerIds.size,
    itemCount: row._itemIds.size,
    averageInvoiceValue: row._invoiceIds.size ? row.amount / row._invoiceIds.size : 0,
    averageRate: row.totalQuantity ? row.taxable / row.totalQuantity : 0,
    _invoiceIds: undefined, _customerIds: undefined, _itemIds: undefined, _rateTotal: undefined,
  }));

  if (presentation.kind === 'moneyGroupParty' || presentation.kind === 'moneyGroupBank') {
    const grouped = new Map();
    for (const row of base) {
      const key = presentation.kind === 'moneyGroupParty' ? row.party : row.cashBankLedger;
      const current = grouped.get(key) || summarySeed(key, presentation.kind === 'moneyGroupParty' ? { party: key } : { cashBankLedger: key });
      addSummary(current, row);
      grouped.set(key, current);
    }
    return finish([...grouped.values()]);
  }

  if (presentation.kind === 'item' || presentation.kind === 'category' || presentation.kind === 'gst' || presentation.kind === 'hsn') {
    const itemsById = new Map((db?.items || []).map((item) => [String(item?.id), item]));
    const grouped = new Map();
    for (const row of base) {
      const lines = row.raw?.items || [];
      for (const line of lines) {
        const item = itemsById.get(String(line?.itemId)) || {};
        const quantity = Number(line?.quantity || 0);
        const taxable = Number(line?.taxableAmount ?? line?.amount ?? (quantity * Number(line?.rate || 0))) || 0;
        const rate = Number(line?.gstRate ?? item?.gstRate ?? 0) || 0;
        const lineGst = Number(line?.gstAmount ?? line?.taxAmount ?? (taxable * rate / 100)) || 0;
        const intra = String(row.taxType).toUpperCase() !== 'IGST';
        const hsnSac = line?.hsn || line?.sac || line?.hsnSac || item?.hsn || item?.sac || item?.hsnSac || 'Unspecified';
        const category = item?.categoryName || item?.category || line?.category || 'Uncategorised';
        const itemCode = item?.code || line?.itemCode || 'Uncoded';
        const itemName = item?.name || line?.itemName || line?.description || 'Unnamed item';
        const key = presentation.kind === 'item' ? String(line?.itemId || itemCode || itemName)
          : presentation.kind === 'category' ? category
          : presentation.kind === 'gst' ? String(rate)
          : hsnSac;
        const values = presentation.kind === 'item' ? { itemCode, itemName, itemCategory: category, hsnSac }
          : presentation.kind === 'category' ? { itemCategory: category }
          : presentation.kind === 'gst' ? { gstRate: rate }
          : { hsnSac };
        const current = grouped.get(key) || summarySeed(key, values);
        current._exportRows.push({ ...row, raw: { ...(row.raw || {}), items: [line] } });
        current._invoiceIds.add(String(row.id)); current._customerIds.add(String(row.raw?.customerId || row.party)); current._itemIds.add(String(line?.itemId || itemCode));
        current.totalQuantity += quantity; current.taxable += taxable; current.gst += lineGst; current.amount += taxable + lineGst;
        current.cgst += intra ? lineGst / 2 : 0; current.sgst += intra ? lineGst / 2 : 0; current.igst += intra ? 0 : lineGst;
        grouped.set(key, current);
      }
    }
    return finish([...grouped.values()]);
  }

  if (presentation.kind.startsWith('expense')) {
    const grouped = new Map();
    const accountsById = new Map((db?.chartOfAccounts || []).map((account) => [String(account?.id), account]));
    for (const row of base) {
      if (presentation.kind === 'expenseLedger') {
        const lines = row.raw?.lines?.length ? row.raw.lines : [{ ledgerId: row.raw?.ledgerId, ledgerName: row.expenseLedger, amount: row.taxable || row.amount }];
        const lineAmounts = lines.map((line) => Number(line?.taxableAmount ?? line?.amount ?? 0) || 0);
        const totalLineAmount = lineAmounts.reduce((sum, amount) => sum + amount, 0);
        lines.forEach((line, index) => {
          const expenseLedger = line?.ledgerName || accountsById.get(String(line?.ledgerId))?.name || row.expenseLedger || 'Unassigned';
          const share = totalLineAmount ? lineAmounts[index] / totalLineAmount : 1 / lines.length;
          const current = grouped.get(expenseLedger) || summarySeed(expenseLedger, { expenseLedger });
          current._exportRows.push({ ...row, raw: { ...row.raw, lines: [line] } });
          current._invoiceIds.add(String(row.id));
          for (const key of ['taxable', 'gst', 'tdsAmount', 'amount', 'paidAmount', 'balanceAmount']) current[key] += (Number(row[key]) || 0) * share;
          grouped.set(expenseLedger, current);
        });
        continue;
      }
      const key = presentation.kind === 'expenseCategory' ? row.expenseCategory
        : presentation.kind === 'expenseVendor' ? row.party
          : presentation.kind === 'expenseBranch' ? row.branch
            : presentation.kind === 'expenseCostCentre' ? (row.costCentre || 'Unassigned')
              : (row.date ? row.date.slice(0, 7) : 'Undated');
      const identity = presentation.kind === 'expenseCategory' ? { expenseCategory: key }
        : presentation.kind === 'expenseVendor' ? { party: key, vendorGstin: row.vendorGstin }
          : presentation.kind === 'expenseBranch' ? { branch: key }
            : presentation.kind === 'expenseCostCentre' ? { costCentre: key }
              : { month: key };
      const current = grouped.get(key) || summarySeed(key, identity);
      addSummary(current, row);
      grouped.set(key, current);
    }
    return finish([...grouped.values()]);
  }

  const grouped = new Map();
  for (const row of base) {
    const key = presentation.kind === 'customer' || presentation.kind === 'vendor' ? row.party
      : presentation.kind === 'branch' ? row.branch
      : presentation.kind === 'salesperson' ? (row.salesperson || 'Unassigned')
      : (row.date ? row.date.slice(0, 7) : 'Undated');
    const identity = presentation.kind === 'customer'
      ? { party: key, customerCode: row.customerCode, customerType: row.customerType, customerGstin: row.customerGstin, customerPan: row.customerPan, customerPhone: row.customerPhone, customerEmail: row.customerEmail, customerCity: row.customerCity, customerState: row.customerState, billingAddress: row.billingAddress, shippingAddress: row.shippingAddress, creditLimit: row.creditLimit, paymentTerms: row.paymentTerms }
      : presentation.kind === 'vendor' ? { party: key, vendorCode: row.vendorCode, vendorGstin: row.vendorGstin }
      : presentation.kind === 'branch' ? { branch: key }
      : presentation.kind === 'salesperson' ? { salesperson: key }
      : { month: key };
    const current = grouped.get(key) || summarySeed(key, identity);
    addSummary(current, row);
    if (!current.lastPaidDate || row.lastPaidDate > current.lastPaidDate) current.lastPaidDate = row.lastPaidDate;
    grouped.set(key, current);
  }
  return finish([...grouped.values()]);
};

/*
 * The screen is intentionally one row per document. Exports are working data,
 * so every item/allocation needs its own row; comma-joining item names makes
 * quantity, rate, HSN and tax impossible to analyse in Excel. This expander is
 * source-agnostic and therefore applies to sales, purchases, returns,
 * expenses, journals, receipts and payments whenever their source document
 * carries detail lines.
 */
export const expandReportRowsForExport = (rows, db) => {
  const itemsById = new Map((db?.items || []).map((item) => [String(item?.id), item]));
  const accountsById = new Map((db?.chartOfAccounts || []).map((account) => [String(account?.id), account]));
  const expanded = [];
  let hasDetails = false;

  // Grouped screens (customer, branch, month, category, GST, HSN and so on)
  // retain their contributing document rows solely for export. The UI still
  // receives and displays the single aggregate row.
  const sourceRows = rows.flatMap((row) => Array.isArray(row?._exportRows) && row._exportRows.length ? row._exportRows : [row]);
  for (const row of sourceRows) {
    const raw = row?.raw || {};
    const details = Array.isArray(raw.items) && raw.items.length ? raw.items
      : Array.isArray(raw.lines) && raw.lines.length ? raw.lines
      : Array.isArray(raw.allocations) && raw.allocations.length ? raw.allocations
      : [];
    if (!details.length) { expanded.push(row); continue; }
    hasDetails = true;
    details.forEach((line, index) => {
      const item = itemsById.get(String(line?.itemId ?? line?.productId ?? '')) || {};
      const account = accountsById.get(String(line?.accountId ?? line?.ledgerId ?? '')) || {};
      const quantity = Number(line?.quantity ?? line?.qty ?? 0) || 0;
      const rate = Number(line?.rate ?? line?.unitRate ?? line?.price ?? 0) || 0;
      const discount = Number(line?.discountAmount ?? line?.discount ?? 0) || 0;
      const taxable = Number(line?.taxableAmount ?? line?.taxable ?? line?.amount ?? (quantity * rate - discount)) || 0;
      const gstRate = Number(line?.gstRate ?? line?.taxRate ?? item?.gstRate ?? 0) || 0;
      const gst = Number(line?.gstAmount ?? line?.taxAmount ?? (taxable * gstRate / 100)) || 0;
      const isIgst = String(row?.taxType || '').toUpperCase() === 'IGST';
      const total = Number(line?.total ?? line?.lineTotal ?? line?.grossAmount ?? (taxable + gst)) || 0;
      const itemCode = item?.code || line?.itemCode || line?.code || account?.code || '';
      const itemName = item?.name || line?.itemName || line?.name || line?.description || account?.name || line?.ledgerName || '';
      const itemDescription = line?.description || item?.description || line?.narration || '';
      expanded.push({
        ...row,
        exportLineNo: index + 1,
        // Override both the singular detail fields and the older plural
        // invoice fields. A saved layout may contain either set; every one of
        // them must describe only this export row's item.
        itemCode,
        itemCodes: itemCode,
        itemName,
        itemNames: itemName,
        itemDescription,
        itemDescriptions: itemDescription,
        itemCount: 1,
        hsnSac: line?.hsn || line?.sac || line?.hsnSac || item?.hsn || item?.sac || item?.hsnSac || '',
        quantity,
        totalQuantity: quantity,
        unit: line?.unit || item?.unit || item?.uom || '',
        rate,
        lineDiscount: discount,
        gstRate,
        taxable,
        cgst: Number(line?.cgstAmount ?? (isIgst ? 0 : gst / 2)) || 0,
        sgst: Number(line?.sgstAmount ?? (isIgst ? 0 : gst / 2)) || 0,
        igst: Number(line?.igstAmount ?? (isIgst ? gst : 0)) || 0,
        gst,
        amount: total,
      });
    });
  }
  return { rows: expanded, hasDetails };
};
