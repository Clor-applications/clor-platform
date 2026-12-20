import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext, warehouseRefusal } from '../middleware/tenantContext.js';
import { authorize } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { sniffMime } from '../services/fileType.js';
import { fileStore, keyFor } from '../services/fileStore.js';

export const attachmentsRouter = Router();
attachmentsRouter.use(requireAuth, requireTenantContext);

const resources: Record<string, [string, string]> = {
  customer: ['MASTERS', 'Customers'], vendor: ['MASTERS', 'Vendors'], item: ['MASTERS', 'Items'],
  journal: ['ACCOUNTING', 'Journal Entries'], invoice: ['SALES', 'Invoices'],
  estimate: ['SALES', 'Estimates'], salesOrder: ['SALES', 'Sales Orders'],
  deliveryChallan: ['SALES', 'Delivery Challans'], creditNote: ['SALES', 'Credit Notes'],
  receipt: ['SALES', 'Receipts'], bill: ['PURCHASE', 'Bills'],
  purchaseOrder: ['PURCHASE', 'Purchase Orders'], debitNote: ['PURCHASE', 'Debit Notes'],
  payment: ['PURCHASE', 'Payments'], expense: ['EXPENSES', 'Expenses'],
  branchTransfer: ['INVENTORY', 'Inter-branch transfer'],
  warehouseTransfer: ['INVENTORY', 'Stock Transfer'],
  stockAdjustment: ['INVENTORY', 'Stock Adjustment'],
  ledger: ['ACCOUNTING', 'Chart of Accounts'],
  unit: ['MASTERS', 'Units of Measure'],
  itemCategory: ['MASTERS', 'Masters'], priceList: ['MASTERS', 'Masters'],
  fixedAsset: ['ACCOUNTING', 'Ledger'],
};
const activityEntity = (type: string) => ({ creditNote: 'CREDIT_NOTE', debitNote: 'DEBIT_NOTE', salesOrder: 'SALES_ORDER', purchaseOrder: 'PURCHASE_ORDER', deliveryChallan: 'DELIVERY_CHALLAN', branchTransfer: 'STOCK_TRANSFER', warehouseTransfer: 'STOCK_TRANSFER', stockAdjustment: 'STOCK_ADJUSTMENT' } as Record<string, string>)[type] || type.toUpperCase();

const querySchema = z.object({
  entityType: z.string().refine((value) => Object.hasOwn(resources, value)),
  entityId: z.string().min(1).max(160),
  branchId: z.string().min(1).max(160),
});
const fileSchema = z.object({
  ...querySchema.shape,
  kind: z.literal('file'),
  name: z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f\x7f/\\]+$/),
  particulars: z.string().trim().max(1000).optional(),
  mimeType: z.string().trim().max(100),
  data: z.string().min(1).max(8_400_000),
});
const linkSchema = z.object({
  ...querySchema.shape,
  kind: z.literal('link'),
  name: z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f\x7f/\\]+$/),
  particulars: z.string().trim().max(1000).optional(),
  url: z.string().url().max(2000),
});
const createSchema = z.discriminatedUnion('kind', [fileSchema, linkSchema]);
const allowedMime = /^(application\/pdf|image\/(png|jpeg|webp)|text\/plain|text\/csv|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|vnd\.ms-excel))$/;

type Target = z.infer<typeof querySchema>;

// Resolve the actual record before every operation. A local row number is never proof of ownership.
async function permitted(req: Request, res: Response, target: Target, write = false) {
  const { accountId, orgId, branchId } = req.tenant!;
  const { entityType, entityId: id } = target;
  const master = ['customer', 'vendor', 'item', 'ledger', 'unit', 'itemCategory', 'priceList'].includes(entityType);
  if (req.params.orgId !== orgId || target.branchId !== (master ? '*' : branchId)) {
    res.status(403).json({ error: 'Select the matching company and branch.' });
    return false;
  }
  const [module, resource] = resources[entityType];
  const refusal = await authorize(req, module, write ? PermissionAction.EDIT : PermissionAction.VIEW, resource);
  if (refusal) { res.status(refusal.status).json(refusal.body); return false; }
  const tenant = { accountId, orgId, id };
  const where = { ...tenant, branchId };
  const select = { id: true };
  const stock = { id: true, warehouseId: true };
  async function parent() {
    switch (entityType) {
      case 'invoice': return prisma.invoice.findFirst({ where, select: stock });
      case 'bill': return prisma.bill.findFirst({ where, select: stock });
      case 'journal': return prisma.journalEntry.findFirst({ where, select });
      case 'expense': return prisma.expense.findFirst({ where, select: stock });
      case 'creditNote': return prisma.creditNote.findFirst({ where, select: stock });
      case 'debitNote': return prisma.debitNote.findFirst({ where, select: stock });
      case 'estimate': return prisma.estimate.findFirst({ where, select });
      case 'salesOrder': return prisma.salesOrderDoc.findFirst({ where, select: stock });
      case 'purchaseOrder': return prisma.purchaseOrderDoc.findFirst({ where, select: stock });
      case 'deliveryChallan': return prisma.deliveryChallan.findFirst({ where, select: stock });
      case 'payment': case 'receipt':
        return prisma.payment.findFirst({ where: { ...where, direction: entityType === 'payment' ? 'PAYMENT' : 'RECEIPT' }, select });
      case 'item': return prisma.itemMaster.findFirst({ where: tenant, select });
      case 'customer': case 'vendor': return prisma.party.findFirst({ where: { ...tenant, partyType: { in: [entityType.toUpperCase(), 'BOTH'] } }, select });
      case 'ledger': return prisma.ledgerAccount.findFirst({ where: tenant, select });
      case 'fixedAsset': return prisma.fixedAsset.findFirst({ where, select });
      case 'branchTransfer': return prisma.interBranchTransfer.findFirst({ where, select });
      case 'stockAdjustment': case 'warehouseTransfer':
        return prisma.stockDocument.findFirst({ where: { ...where, kind: entityType === 'stockAdjustment' ? 'ADJUSTMENT' : 'TRANSFER' }, select: stock });
      case 'unit': case 'itemCategory': case 'priceList':
        return prisma.orgMaster.findFirst({ where: { ...tenant, kind: { unit: 'UNIT', itemCategory: 'ITEM_CATEGORY', priceList: 'PRICE_LIST' }[entityType] }, select });
    }
  }
  const record = await parent();
  if (!record) { res.status(404).json({ error: 'The saved entry is unavailable in this branch.' }); return false; }
  if ('warehouseId' in record && record.warehouseId) {
    const denied = await warehouseRefusal(req, record.warehouseId);
    if (denied) { res.status(denied.status).json(denied.body); return false; }
  }
  return true;
}

const metadata = (row: any) => ({
  id: row.id, entityType: row.entityType, entityId: row.entityId, branchId: row.branchId,
  kind: row.kind, name: row.name, particulars: row.particulars, mimeType: row.mimeType, sizeBytes: row.sizeBytes,
  linkUrl: row.linkUrl, createdAt: row.createdAt, createdByUserId: row.createdByUserId,
});

attachmentsRouter.get('/orgs/:orgId/attachments', async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid attachment target' });
  const target = parsed.data;
  if (!await permitted(req, res, target)) return;
  const rows = await prisma.entryAttachment.findMany({
    where: { accountId: req.tenant!.accountId, orgId: req.tenant!.orgId, ...target },
    select: { id: true, entityType: true, entityId: true, branchId: true, kind: true, name: true, particulars: true, mimeType: true, sizeBytes: true, linkUrl: true, createdAt: true, createdByUserId: true },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ attachments: rows });
});

attachmentsRouter.post('/orgs/:orgId/attachments', async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid attachment' });
  const body = parsed.data;
  if (!await permitted(req, res, body, true)) return;
  let fileData: Buffer | null = null;
  let sizeBytes: number | null = null;
  let linkUrl: string | null = null;
  let mimeType: string | null = null;
  if (body.kind === 'file') {
    if (!allowedMime.test(body.mimeType)) return res.status(400).json({ error: 'Unsupported file type' });
    fileData = Buffer.from(body.data, 'base64');
    if (!fileData.length || fileData.length > 6 * 1024 * 1024 || fileData.toString('base64') !== body.data) {
      return res.status(400).json({ error: 'File must be 6 MB or smaller' });
    }
    sizeBytes = fileData.length;
    const detected = sniffMime(fileData);
    const claimed = body.mimeType === 'text/csv' ? 'text/plain'
      : body.mimeType === 'application/vnd.ms-excel' ? 'application/msword' : body.mimeType;
    if (detected !== claimed) return res.status(400).json({ error: 'File contents do not match the selected type.' });
    mimeType = body.mimeType;
  } else {
    const url = new URL(body.url);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return res.status(400).json({ error: 'Use a public HTTPS or HTTP link' });
    linkUrl = url.toString();
  }
  const { orgId, accountId } = req.tenant!;
  const store = fileData ? fileStore() : null;
  const storageKey = store ? keyFor(orgId, 'books-attachments', randomUUID()) : null;
  if (store && storageKey && fileData) await store.put(orgId, storageKey, fileData, mimeType!);
  try {
    const row = await prisma.$transaction(async tx => {
      const row = await tx.entryAttachment.create({
      data: { accountId, orgId, branchId: body.branchId, entityType: body.entityType, entityId: body.entityId,
        kind: body.kind, name: body.name, particulars: body.particulars, mimeType, sizeBytes, storageKey,
        fileData: storageKey ? null : fileData, linkUrl, createdByUserId: req.auth!.userId },
    });
      await tx.auditLog.create({ data: { accountId: row.accountId, orgId: row.orgId, branchId: row.branchId, entity: activityEntity(row.entityType), entityId: row.entityId, action: 'ATTACHMENT_UPLOADED', message: 'Document attached: ' + row.name, metadata: JSON.stringify({ attachmentId: row.id }), createdByUserId: req.auth!.userId } });
      return row;
    });
    res.status(201).json({ attachment: metadata(row) });
  } catch (error) {
    if (store && storageKey) await store.delete(orgId, storageKey);
    throw error;
  }
});

attachmentsRouter.get('/orgs/:orgId/attachments/:id/file', async (req, res) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) return res.status(403).json({ error: 'Company mismatch' });
  const row = await prisma.entryAttachment.findFirst({ where: { id: String(req.params.id), accountId: req.tenant!.accountId, orgId: req.tenant!.orgId } });
  if (!row || row.kind !== 'file') return res.status(404).json({ error: 'File not found' });
  if (!await permitted(req, res, row)) return;
  const bytes = row.storageKey ? await fileStore()?.get(row.orgId, row.storageKey) : row.fileData;
  if (!bytes) return res.status(404).json({ error: 'File unavailable' });
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', row.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(bytes);
});

attachmentsRouter.delete('/orgs/:orgId/attachments/:id', async (req, res) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) return res.status(403).json({ error: 'Company mismatch' });
  const row = await prisma.entryAttachment.findFirst({ where: { id: String(req.params.id), accountId: req.tenant!.accountId, orgId: req.tenant!.orgId } });
  if (!row) return res.status(404).json({ error: 'Attachment not found' });
  if (!await permitted(req, res, row, true)) return;
  if (row.storageKey) {
    const store = fileStore();
    if (!store) return res.status(503).json({ error: 'Storage unavailable.' });
    await store.delete(row.orgId, row.storageKey);
  }
  await prisma.entryAttachment.deleteMany({ where: { id: row.id, accountId: row.accountId, orgId: row.orgId } });
  res.json({ deleted: true });
});
