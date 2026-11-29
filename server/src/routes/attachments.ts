import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { resolveAccess } from '../services/access.js';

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
  bankTransaction: ['CASHBANK', 'Bank Transactions'],
  cashBankEntry: ['CASHBANK', 'Cash & Bank'], contra: ['CASHBANK', 'Cash & Bank'],
  ledger: ['ACCOUNTING', 'Chart of Accounts'],
  unit: ['MASTERS', 'Units of Measure'],
  itemCategory: ['MASTERS', 'Masters'], priceList: ['MASTERS', 'Masters'],
  fixedAsset: ['ACCOUNTING', 'Ledger'],
};
const querySchema = z.object({
  entityType: z.string().refine((value) => Boolean(resources[value])),
  entityId: z.string().min(1).max(160),
  branchId: z.string().min(1).max(160),
});
const fileSchema = z.object({
  ...querySchema.shape,
  kind: z.literal('file'),
  name: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(100),
  data: z.string().min(1).max(8_400_000),
});
const linkSchema = z.object({
  ...querySchema.shape,
  kind: z.literal('link'),
  name: z.string().trim().min(1).max(200),
  url: z.string().url().max(2000),
});
const createSchema = z.discriminatedUnion('kind', [fileSchema, linkSchema]);
const allowedMime = /^(application\/pdf|image\/(png|jpeg|webp)|text\/plain|text\/csv|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|vnd\.ms-excel))$/;

function scope(req: any, res: any, branchId: string, entityType: string) {
  if (String(req.params.orgId) !== req.tenant.orgId) {
    res.status(403).json({ error: 'Company mismatch' });
    return false;
  }
  if (branchId === '*' && ['customer', 'vendor', 'item', 'unit', 'itemCategory', 'priceList', 'ledger', 'fixedAsset'].includes(entityType)) return true;
  if (!req.tenant.allowedBranchIds.includes(branchId)) {
    res.status(403).json({ error: 'No access to this branch' });
    return false;
  }
  return true;
}

async function permitted(req: any, res: any, entityType: string, branchId: string, action: 'VIEW' | 'EDIT' | 'DELETE') {
  const [module, resource] = resources[entityType] || [];
  if (!module) { res.status(400).json({ error: 'Unsupported entry type' }); return false; }
  const access = await resolveAccess(req.tenant.accountId, req.tenant.orgId, req.auth.userId, branchId === '*' ? req.tenant.branchId : branchId);
  const needed = action === 'DELETE' ? 'EDIT' : action;
  if (!access.permissions.has(`${module}::${resource}::${needed}`)) {
    res.status(403).json({ error: 'Permission denied' });
    return false;
  }
  return true;
}

const metadata = (row: any) => ({
  id: row.id, entityType: row.entityType, entityId: row.entityId, branchId: row.branchId,
  kind: row.kind, name: row.name, mimeType: row.mimeType, sizeBytes: row.sizeBytes,
  linkUrl: row.linkUrl, createdAt: row.createdAt, createdByUserId: row.createdByUserId,
});

attachmentsRouter.get('/orgs/:orgId/attachments', async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid attachment target' });
  const target = parsed.data;
  if (!scope(req, res, target.branchId, target.entityType) || !await permitted(req, res, target.entityType, target.branchId, 'VIEW')) return;
  const rows = await prisma.entryAttachment.findMany({
    where: { accountId: req.tenant!.accountId, orgId: req.tenant!.orgId, ...target },
    select: { id: true, entityType: true, entityId: true, branchId: true, kind: true, name: true, mimeType: true, sizeBytes: true, linkUrl: true, createdAt: true, createdByUserId: true },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ attachments: rows });
});

attachmentsRouter.post('/orgs/:orgId/attachments', async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid attachment' });
  const body = parsed.data;
  if (!scope(req, res, body.branchId, body.entityType) || !await permitted(req, res, body.entityType, body.branchId, 'EDIT')) return;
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
    mimeType = body.mimeType;
  } else {
    const url = new URL(body.url);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return res.status(400).json({ error: 'Use a public HTTPS or HTTP link' });
    linkUrl = url.toString();
  }
  const row = await prisma.entryAttachment.create({
    data: { accountId: req.tenant!.accountId, orgId: req.tenant!.orgId, branchId: body.branchId,
      entityType: body.entityType, entityId: body.entityId, kind: body.kind, name: body.name,
      mimeType, sizeBytes, fileData, linkUrl, createdByUserId: req.auth!.userId },
  });
  res.status(201).json({ attachment: metadata(row) });
});

attachmentsRouter.get('/orgs/:orgId/attachments/:id/file', async (req, res) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) return res.status(403).json({ error: 'Company mismatch' });
  const row = await prisma.entryAttachment.findFirst({ where: { id: String(req.params.id), accountId: req.tenant!.accountId, orgId: req.tenant!.orgId } });
  if (!row || row.kind !== 'file' || !row.fileData) return res.status(404).json({ error: 'File not found' });
  if (!scope(req, res, row.branchId, row.entityType) || !await permitted(req, res, row.entityType, row.branchId, 'VIEW')) return;
  res.setHeader('Content-Type', row.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(row.fileData);
});

attachmentsRouter.delete('/orgs/:orgId/attachments/:id', async (req, res) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) return res.status(403).json({ error: 'Company mismatch' });
  const row = await prisma.entryAttachment.findFirst({ where: { id: String(req.params.id), accountId: req.tenant!.accountId, orgId: req.tenant!.orgId } });
  if (!row) return res.status(404).json({ error: 'Attachment not found' });
  if (!scope(req, res, row.branchId, row.entityType) || !await permitted(req, res, row.entityType, row.branchId, 'DELETE')) return;
  await prisma.entryAttachment.delete({ where: { id: row.id } });
  res.json({ deleted: true });
});
