import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { DraftError } from '../services/aiWorkspace/support.js';
import { dashboard, draftRequest, preview, review, reviewRequest } from '../services/aiWorkspace/opsDrafts.js';

export const opsAssistantsRouter = Router();
opsAssistantsRouter.use('/ops/assistants', requireAuth, requireOperator);

function staffOnly(load: (req: Request, role: string) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const result = await outsideTenant('ops: internal assistants for CLOR leads and billing', () => load(req, res.locals.operatorRole));
      res.json(result);
    } catch (error) {
      if (error instanceof DraftError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  };
}

opsAssistantsRouter.get('/ops/assistants', requireOperatorRole('SALES', 'BILLING'),
  staffOnly((req, role) => dashboard(req.auth!.userId, role)));

opsAssistantsRouter.post('/ops/assistants/preview', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp,
  staffOnly(async (req, role) => {
    const input = draftRequest.safeParse(req.body);
    if (!input.success) throw new DraftError(400, 'Choose a record from the current list.');
    if (role !== 'SUPER_ADMIN' && role !== (input.data.kind === 'sales' ? 'SALES' : 'BILLING')) {
      throw new DraftError(403, 'Your role does not allow this draft.');
    }
    return preview(req.auth!.userId, input.data);
  }));

opsAssistantsRouter.post('/ops/assistants/:id/review', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp,
  staffOnly(async (req, role) => {
    const input = reviewRequest.safeParse(req.body);
    if (!input.success) throw new DraftError(400, 'Choose whether to copy or discard the draft.');
    return review(req.auth!.userId, role, String(req.params.id), input.data);
  }));
