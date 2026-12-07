import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { areaByKey, offeredAreas, pickerAreas } from '../services/companySetup/registry.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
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

/* U4: the areas a new company can take from the sample, for the picker on company setup. Signed in, no company needed. */
companySetupsRouter.get('/company-setup/areas', requireAuth, (_req, res) => {
  res.json({ areas: pickerAreas() });
});

/*
 * R10: where a company started from, for the short line on its first screen. Only for someone who
 * can open the company; null when it was not started from a setup.
 */
companySetupsRouter.get('/orgs/:orgId/start', requireAuth, async (req, res, next) => {
  try {
    const { userId } = who(req);
    const orgId = String(req.params.orgId);
    const found = await outsideTenant('company start: the line on the new company', async () => {
      const member = await platformPrisma.userOrgMembership.findFirst({ where: { userId, orgId }, select: { orgId: true } });
      if (!member) return undefined;
      return platformPrisma.companyStart.findFirst({ where: { orgId }, orderBy: { createdAt: 'desc' }, select: { source: true, status: true, areas: true, areaStatus: true, createdAt: true } });
    });
    if (found === undefined) return res.status(404).json({ error: 'No such company.' });
    if (!found) return res.json({ start: null });
    const status = (found.areaStatus as Record<string, { status?: string }>) || {};
    const done = ((found.areas as string[]) || []).filter((k) => status[k]?.status === 'done');
    res.json({
      start: {
        source: found.source,
        status: found.status,
        createdAt: found.createdAt,
        copied: done.map((k) => ({ key: k, label: areaByKey.get(k)?.label || k })),
      },
    });
  } catch (err) {
    next(err);
  }
});
