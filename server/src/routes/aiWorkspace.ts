import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { runInTenant } from '../utils/tenantScope.js';
import { companyReport, savePolicy, settings } from '../services/aiWorkspace/governance.js';
import { supportDraft, DraftError } from '../services/aiWorkspace/support.js';

export const aiWorkspaceRouter = Router();
const base = '/ops/accounts/:accountId/companies/:orgId/support-drafts';

async function companySettings(req: Request, res: Response) {
  res.set('Cache-Control', 'private, no-store');
  const company = { orgId: String(req.params.orgId), accountId: String(req.params.accountId) };
  const userId = req.auth!.userId;
  return runInTenant(company.orgId, async () => {
    const org = await platformPrisma.org.findFirst({
      where: { id: company.orgId, accountId: company.accountId }, select: { id: true },
    });
    if (!org) return res.status(404).json({ error: 'No such company on this account.' });
    if (req.method === 'PUT') {
      const parsed = settings.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Check the consent reference, limits and revision.' });
      const saved = await savePolicy(company, userId, parsed.data);
      if (!saved) return res.status(409).json({ error: 'Settings changed. Reload and review them before saving.' });
    }
    res.json(await companyReport(company, userId));
  });
}

aiWorkspaceRouter.get(base, requireAuth, requireOperator, requireOperatorRole('SUPER_ADMIN'), companySettings);
aiWorkspaceRouter.put(base, requireAuth, requireOperator, requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp, companySettings);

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
