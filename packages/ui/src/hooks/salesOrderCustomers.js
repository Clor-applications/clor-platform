// Orders carry a server party ID. The invoice editor selects a company-local customer.
export function linkOrderCustomers(orders, book, companyId) {
  const belongs = (row) => String(row.companyId) === String(companyId);
  const customers = (book.customers || []).filter(belongs);
  const byParty = new Map(customers.filter((row) => row.backendPartyId)
    .map((row) => [String(row.backendPartyId), row.id]));
  const normal = (value) => String(value || '').trim().toLowerCase();
  const byName = new Map();
  for (const customer of customers) {
    for (const name of new Set([customer.name, customer.displayName, customer.legalName].map(normal))) {
      if (name) byName.set(name, byName.has(name) ? '' : customer.id);
    }
  }
  const incoming = orders.map((order) => ({
    ...order,
    // Only old orders without a party ID may use an unambiguous name.
    customerId: (order.partyId ? byParty.get(String(order.partyId)) : byName.get(normal(order.customerName))) ?? '',
  }));
  const byOrder = new Map(incoming.filter((row) => row.backendDocId)
    .map((row) => [String(row.backendDocId), row]));
  const existing = (book.salesOrders || []).map((row) => {
    const saved = belongs(row) && byOrder.get(String(row.backendDocId));
    return saved ? { ...row, partyId: saved.partyId, customerId: saved.customerId } : row;
  });
  return { incoming, existing };
}
