const KIND = 'PROFIT_CENTRE';

const allocation = (id, source) => ({ kind: KIND, mode: 'percentage', allocations: [{ dimensionId: id, percentage: 100 }], source });

export function applyInvoiceProfitCentre(invoice, id) {
  const dimensions = (invoice.dimensions || []).filter((group) => group.kind !== KIND);
  if (id) dimensions.push(allocation(id, 'HEADER'));
  return { ...invoice, dimensions, items: invoice.items.map((item) => {
    const groups = (item.dimensions || []).filter((group) => group.kind !== KIND);
    const manual = (item.dimensions || []).find((group) => group.kind === KIND && group.source === 'MANUAL');
    if (manual) groups.push(manual);
    else if (id) groups.push(allocation(id, 'HEADER'));
    return { ...item, dimensions: groups };
  }) };
}

export function applyInvoiceLineProfitCentre(invoice, index, id) {
  const header = (invoice.dimensions || []).find((group) => group.kind === KIND);
  return { ...invoice, items: invoice.items.map((item, rowIndex) => {
    if (rowIndex !== index) return item;
    const dimensions = (item.dimensions || []).filter((group) => group.kind !== KIND);
    if (id) dimensions.push(allocation(id, 'MANUAL'));
    else if (header) dimensions.push(header);
    return { ...item, dimensions };
  }) };
}
