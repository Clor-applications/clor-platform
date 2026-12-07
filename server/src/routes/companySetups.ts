import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { offeredAreas } from '../services/companySetup/registry.js';
import { SetupError, assertAccountAdmin, deleteSetup, listSetups, renameSetup, saveSetup } from '../services/companySetup/setups.js';

/**
 * A firm's saved setups (start-from-setup plan, U2). Above any one company:
 * they belong to the caller's own account (the one they signed in to), so no
 * company headers are needed, and an outside company's people never see them.
 * Every route needs an owner or administrator of that account.
 *
 * Middleware is per route, not router.use: this router is mounted on /api and
 * must not put a sign-in check in front of routes that come after it.
 */
export const companySetupsRouter = Router();

const who = (req: Request) => ({ accountId: String(req.auth?.accountId || ''), userId: String(req.auth?.userId || '') });

const fail = (res: Response, next: NextFunction, err: unknown) => {
  if (err instanceof SetupError) return res.status(err.status).json({ error: err.message, code: err.code });
  return next(err);
};

companySetupsRouter.get('/accounts/setups', requireAuth, async (req, res, next) => {
  try {
    const { accountId, userId } = who(req);
    await assertAccountAdmin(accountId, userId);
    res.json({ setups: await listSetups(accountId), areas: offeredAreas().map((a) => ({ key: a.key, label: a.label })) });
  } catch (err) {
    fail(res, next, err);
  }
});

companySetupsRouter.post('/accounts/setups', requireAuth, async (req, res, next) => {
  try {
    const setup = await saveSetup({ ...who(req), orgId: req.body?.orgId, name: req.body?.name, areas: req.body?.areas });
    res.status(201).json({ setup });
  } catch (err) {
    fail(res, next, err);
  }
});

companySetupsRouter.patch('/accounts/setups/:id', requireAuth, async (req, res, next) => {
  try {
    res.json({ setup: await renameSetup({ ...who(req), id: req.params.id, name: req.body?.name }) });
  } catch (err) {
    fail(res, next, err);
  }
});

companySetupsRouter.delete('/accounts/setups/:id', requireAuth, async (req, res, next) => {
  try {
    await deleteSetup({ ...who(req), id: req.params.id });
    res.status(204).end();
  } catch (err) {
    fail(res, next, err);
  }
});
