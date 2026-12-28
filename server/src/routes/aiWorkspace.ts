import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { accessForRequest, COMPANY_WIDE } from '../services/access.js';
import { companyReport, savePolicy, settings } from '../services/aiWorkspace/governance.js';
import { supportDraft, DraftError } from '../services/aiWorkspace/support.js';

export const aiWorkspaceRouter = Router();
const base = '/orgs/:orgId/ai-workspace';

async function companySettings(req: Request, res: Response) {
  res.set('Cache-Control', 'private, no-store');
  const { accountId, orgId, branchId, supportGrant } = req.tenant!;
  if (orgId !== req.params.orgId || supportGrant) {
    return res.status(403).json({ error: 'Company AI Workspace access required.' });
  }
  const { permissions } = await accessForRequest(req, COMPANY_WIDE);
  const canEdit = permissions.has('SETTINGS::AI Workspace::EDIT');
  if (!permissions.has('SETTINGS::AI Workspace::VIEW') || (req.method === 'PUT' && !canEdit)) {
    return res.status(403).json({ error: 'A company-wide AI Workspace role is required.' });
  }
  const userId = req.auth!.userId;
  const company = { accountId, orgId };
  if (req.method === 'PUT') {
    const parsed = settings.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check both limits and reload the latest settings.' });
    const id = (req as Request & { id?: string }).id;
    const saved = await savePolicy(company, { userId, branchId, correlationId: id?.slice(0, 80) }, parsed.data);
    if (!saved) return res.status(409).json({ error: 'Settings changed. Reload and review them before saving.' });
    res.locals.audited = true;
  }
  res.json({ canEdit, ...await companyReport(company, userId) });
}

aiWorkspaceRouter.use(base, requireAuth, requireTenantContext);
aiWorkspaceRouter.get('/orgs/:orgId/ai-workspace', requirePermission('SETTINGS', PermissionAction.VIEW, 'AI Workspace'), companySettings);
aiWorkspaceRouter.put('/orgs/:orgId/ai-workspace', requirePermission('SETTINGS', PermissionAction.EDIT, 'AI Workspace'), companySettings);

const preview = z.object({ reviewedAt: z.string().datetime() }).strict();
const decision = preview.extend({ decision: z.enum(['USED', 'DISCARDED', 'CHECK']), preview: z.string().max(1000) }).strict();

export async function draftHandler(req: Request, res: Response) {
  const runId = req.params.runId;
  const parsed = (runId ? decision : preview).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the ticket and review choice.' });
  try {
    const data = parsed.data;
    const review = runId ? { ...data as z.infer<typeof decision>, runId: String(runId) } : undefined;
    const result = await supportDraft(String(req.params.id), req.auth!.userId, data.reviewedAt, review);
    res.set('Cache-Control', 'private, no-store').json(result);
  } catch (err) {
    if (err instanceof DraftError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
}
