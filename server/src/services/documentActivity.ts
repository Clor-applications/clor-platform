import { prisma } from '../utils/prisma.js';

// Read existing evidence only. Current record state is not a history of earlier transitions.
export async function documentActivity(scope: { accountId: string; orgId: string; branchId: { in: string[] } }, type: string, id: string, before?: Date) {
  const createdAt = before ? { lt: before } : undefined;
  const take = 31;
  const [audit, approvals, allocations, attachments] = await Promise.all([
    prisma.auditLog.findMany({ where: { ...scope, entity: type, entityId: id, createdAt }, orderBy: { createdAt: 'desc' }, take, include: { createdBy: { select: { fullName: true } } } }),
    prisma.approvalRequest.findMany({ where: { ...scope, docType: type, docId: id, createdAt }, orderBy: { createdAt: 'desc' }, take }),
    prisma.paymentAllocation.findMany({ where: { ...scope, docType: type, docId: id, createdAt }, orderBy: { createdAt: 'desc' }, take, include: { payment: true } }),
    prisma.entryAttachment.findMany({ where: { ...scope, entityType: ({ INVOICE: 'invoice', BILL: 'bill', JOURNAL: 'journal', EXPENSE: 'expense', CREDIT_NOTE: 'creditNote', DEBIT_NOTE: 'debitNote', PAYMENT: 'payment', RECEIPT: 'receipt', ESTIMATE: 'estimate', SALES_ORDER: 'salesOrder', PURCHASE_ORDER: 'purchaseOrder', DELIVERY_CHALLAN: 'deliveryChallan' } as Record<string, string>)[type] || type.toLowerCase(), entityId: id, createdAt }, orderBy: { createdAt: 'desc' }, take, select: { id: true, name: true, createdAt: true, createdByUserId: true } }),
  ]);
  const actorIds = [...new Set([...approvals.map(row => row.requestedByUserId), ...allocations.map(row => row.payment.createdByUserId), ...attachments.map(row => row.createdByUserId)])].filter(Boolean);
  const users = await prisma.user.findMany({ where: { accountId: scope.accountId, id: { in: actorIds } }, select: { id: true, fullName: true } });
  const names = new Map(users.map(row => [row.id, row.fullName]));
  const event = (id: string, action: string, message: string, at: Date, actor?: string, metadata: any = {}) => ({ id, action, message, at, by: actor ? { name: names.get(actor) || 'User' } : null, metadata });
  const entries = [
    ...audit.map(row => { let metadata = {}; try { metadata = JSON.parse(row.metadata || '{}'); } catch {} return { ...event(row.id, row.action, row.message || '', row.createdAt, undefined, metadata), by: row.createdBy ? { name: row.createdBy.fullName } : null }; }),
    ...approvals.map(row => event(`approval:${row.id}`, 'SUBMITTED_FOR_APPROVAL', `Approval requested · level ${row.sequence}`, row.createdAt, row.requestedByUserId, { relatedDocumentId: row.id })),
    ...allocations.map(row => event(`allocation:${row.id}`, 'PAYMENT_ALLOCATED', `${row.payment.number} · ${Number(row.amount)} allocated · current payment status: ${row.payment.status}`, row.createdAt, row.payment.createdByUserId, { relatedDocumentId: row.paymentId, relatedDocumentReference: row.payment.number })),
    ...attachments.map(row => event(`attachment:${row.id}`, 'ATTACHMENT_UPLOADED', row.name, row.createdAt, row.createdByUserId)),
  ];
  if (type === 'INVOICE' && !before && !audit.some(row => row.action === 'CREATE')) {
    const invoice = await prisma.invoice.findFirst({ where: { ...scope, id }, select: { createdAt: true, createdByUserId: true, number: true } });
    if (invoice) {
      const creator = await prisma.user.findFirst({ where: { accountId: scope.accountId, id: invoice.createdByUserId }, select: { fullName: true } });
      entries.push({ ...event(`invoice-created:${id}`, 'CREATE', `Invoice ${invoice.number} created`, invoice.createdAt, undefined, { source: 'persisted-document' }), by: creator ? { name: creator.fullName } : null });
    }
  }
  const decisions = approvals.filter(row => row.decidedAt).map(row => row.id);
  if (decisions.length) {
    const records = await prisma.auditLog.findMany({ where: { ...scope, entity: 'APPROVAL_REQUEST', entityId: { in: decisions }, createdAt }, orderBy: { createdAt: 'desc' }, take, include: { createdBy: { select: { fullName: true } } } });
    entries.push(...records.map(row => ({ ...event(row.id, row.action, row.message || 'Approval decision', row.createdAt), by: row.createdBy ? { name: row.createdBy.fullName } : null })));
  }
  entries.sort((a,b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id));
  return { entries: entries.slice(0, 30), nextCursor: entries.length > 30 ? entries[29].at.toISOString() : null };
}
