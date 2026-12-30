import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { changeWork, readSetupWork, updateSetupWork } from '../services/companySetup/responsibility.js';
import { TicketError } from '../services/support/tickets.js';
import { requireAuth } from '../middleware/auth.js';
import { areaByKey, offeredAreas, pickerAreas } from '../services/companySetup/registry.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideAccessFor } from '../services/outsideAccess.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { SetupError, assertAccountAdmin, deleteSetup, listSetups, renameSetup, saveSetup } from '../services/companySetup/setups.js';
import { acceptClientStart, cancelClientStart, listClientStarts, previewClientStart, resendClientStart, startClient } from '../services/companySetup/clientStart.js';
import { signupLimiter } from '../middleware/rateLimit.js';
import { isDevOrTest } from '../utils/devMode.js';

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
    res.json({ setups: await listSetups(accountId), areas: offeredAreas().map((a) => ({ key: a.key, label: a.label, description: a.description })) });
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

async function setupRequest(req: Request, res: Response, next: NextFunction) {
  const { accountId, orgId, branchId, supportGrant } = req.tenant!;
  res.setHeader('Cache-Control', 'private, no-store');
  if (supportGrant || accountId !== req.auth!.accountId || orgId !== req.params.orgId) {
    return res.status(403).json({ error: 'Only a company’s own administrators can manage setup.' });
  }
  const scope = { accountId, orgId, branchId, userId: req.auth!.userId };
  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const { assignedTo } = req.query;
      if (assignedTo !== undefined && (typeof assignedTo !== 'string' || !assignedTo || assignedTo.length > 80))
        return res.status(400).json({ error: 'Choose one person to review.' });
      return res.json(await readSetupWork(scope, assignedTo));
    }
    const parsed = changeWork.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose a valid setup action. Review the exact message before sharing.' });
    const result = await updateSetupWork(scope, parsed.data);
    res.locals.audited = true;
    return res.json(result);
  } catch (e) {
    if (e instanceof TicketError) return res.status(e.status).json({ error: e.message });
    return next(e);
  }
}

companySetupsRouter.get('/orgs/:orgId/setup-work', requireAuth, requireTenantContext, setupRequest);
companySetupsRouter.post('/orgs/:orgId/setup-work', requireAuth, requireTenantContext, setupRequest);

/* U6: start a client company from a setup; the client proves the email to take it over. */
companySetupsRouter.post('/accounts/setups/:id/start', requireAuth, async (req, res, next) => {
  try {
    const { start, token } = await startClient({ ...who(req), setupId: String(req.params.id), companyName: req.body?.companyName, clientEmail: req.body?.clientEmail, areas: req.body?.areas });
    res.status(201).json({ start, ...(isDevOrTest() ? { devToken: token } : {}) });
  } catch (err) {
    fail(res, next, err);
  }
});

companySetupsRouter.get('/accounts/client-starts', requireAuth, async (req, res, next) => {
  try {
    const { accountId, userId } = who(req);
    res.json({ starts: await listClientStarts(accountId, userId) });
  } catch (err) {
    fail(res, next, err);
  }
});

companySetupsRouter.post('/accounts/client-starts/:id/resend', requireAuth, async (req, res, next) => {
  try {
    const { start, token } = await resendClientStart({ ...who(req), id: String(req.params.id), sendCount: req.body?.sendCount });
    res.json({ start, ...(isDevOrTest() ? { devToken: token } : {}) });
  } catch (err) {
    fail(res, next, err);
  }
});

companySetupsRouter.post('/accounts/client-starts/:id/cancel', requireAuth, async (req, res, next) => {
  try {
    await cancelClientStart({ ...who(req), id: String(req.params.id), sendCount: req.body?.sendCount });
    res.json({ cancelled: true });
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
      const org = await platformPrisma.org.findUnique({ where: { id: orgId }, select: { accountId: true } });
      if (!org) return undefined;
      const access = await outsideAccessFor(userId, orgId, org.accountId);
      if (!access.own && 'refused' in access) return undefined;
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

/**
 * U6: the client's side of a client start, from the emailed link. Before they
 * belong to anything, so not signed in and not company-scoped; the token is the
 * only key. Mounted beside the invitation links, ahead of the signed-in routes.
 */
export const companyStartLinksRouter = Router();

const failLink = (res: Response, next: NextFunction, err: unknown) => {
  if (err instanceof SetupError) return res.status(err.status).json({ error: err.message, code: err.code });
  return next(err);
};

companyStartLinksRouter.post('/company-starts/preview', async (req, res, next) => {
  try {
    res.json(await previewClientStart(String(req.body?.token || '')));
  } catch (err) {
    failLink(res, next, err);
  }
});

companyStartLinksRouter.post('/company-starts/accept', ...signupLimiter, async (req, res, next) => {
  try {
    res.json(await acceptClientStart({ token: req.body?.token, fullName: req.body?.fullName, password: req.body?.password, signedInUserId: null }));
  } catch (err) {
    failLink(res, next, err);
  }
});

companyStartLinksRouter.post('/company-starts/accept-signed-in', requireAuth, async (req, res, next) => {
  try {
    // An identity provider trusted for one company cannot authorise creation of a different one.
    if (req.auth?.ssoOrgId) return res.status(403).json({ code: 'SSO_ACCOUNT_WIDE', error: 'This sign-in only opens one company. Sign in with your CLOR password to add a company.' });
    res.json(await acceptClientStart({ token: req.body?.token, signedInUserId: req.auth!.userId }));
  } catch (err) {
    failLink(res, next, err);
  }
});
