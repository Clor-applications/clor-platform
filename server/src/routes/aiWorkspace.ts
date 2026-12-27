import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { authorize, requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { recordAudit } from '../services/auditTrail.js';
import { switchState } from '../services/platformSwitches.js';
import { agentKey, defaultLimit, todayIST, supportDraft, DraftError } from '../services/aiWorkspace/support.js';

export const aiWorkspaceRouter = Router();
const base = '/orgs/:orgId/ai-workspace';
const settings = z.object({ enabled: z.boolean(), dailyLimit: z.number().int().min(1).max(50) }).strict();

async function companySettings(req: Request, res: Response) {
  const { accountId, orgId } = req.tenant!;
  if (orgId !== req.params.orgId) {
    return res.status(403).json({ error: 'Company settings access required.' });
  }
  const canEdit = req.method === 'PUT' || !(await authorize(req, 'SETTINGS', PermissionAction.EDIT, 'Company Profile'));
  const where = { orgId_key: { orgId, key: agentKey } };
  if (req.method === 'PUT') {
    const parsed = settings.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose a daily limit from 1 to 50.' });
    const data = { ...parsed.data, updatedByUserId: req.auth!.userId };
    const row = await platformPrisma.agentDefinition.upsert({
      where, create: { accountId, orgId, key: agentKey, ...data }, update: data,
    });
    await recordAudit(req, { entity: 'AgentDefinition', entityId: row.id, action: 'UPDATE',
      message: 'Support drafts ' + (row.enabled ? 'enabled' : 'disabled'), metadata: parsed.data });
  }
  const [global, config] = await Promise.all([
    switchState('aiWorkspace'), platformPrisma.agentDefinition.findUnique({ where }),
  ]);
  const scope = { accountId, orgId, agentId: config?.id };
  const [used, recent] = config ? await Promise.all([
    platformPrisma.agentRun.count({ where: { ...scope, startedAt: { gte: todayIST() } } }),
    platformPrisma.agentRun.findMany({ where: scope, orderBy: { startedAt: 'desc' }, take: 10,
      select: { startedAt: true, approval: { select: { status: true, expiresAt: true } } } }),
  ]) : [0, []];
  res.set('Cache-Control', 'private, no-store').json({
    enabled: config?.enabled ?? false, dailyLimit: config?.dailyLimit ?? defaultLimit, canEdit,
    available: global.open, used, recent: recent.map(({ startedAt, approval }) => ({
      startedAt, status: approval?.status === 'PENDING' && (+approval.expiresAt <= Date.now() ||
        !global.open || !config?.enabled || startedAt < config.updatedAt || (global.updatedAt && startedAt < global.updatedAt))
        ? 'EXPIRED' : approval?.status,
    })),
  });
}

aiWorkspaceRouter.use(base, requireAuth, requireTenantContext);
aiWorkspaceRouter.get('/orgs/:orgId/ai-workspace', requirePermission('SETTINGS', PermissionAction.VIEW, 'Company Profile'), companySettings);
aiWorkspaceRouter.put('/orgs/:orgId/ai-workspace', requirePermission('SETTINGS', PermissionAction.EDIT, 'Company Profile'), companySettings);

const preview = z.object({ reviewedAt: z.string().datetime() }).strict();
const decision = preview.extend({ decision: z.enum(['USED', 'DISCARDED']), preview: z.string().max(1000) }).strict();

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
