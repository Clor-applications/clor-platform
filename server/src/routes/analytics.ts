import { Router, type Request, type Response } from 'express';

import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { authorize } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { appGate } from '../services/appGate.js';
import { orgMatches } from '../services/payroll/guards.js';
import { PEOPLE_MODULE, PEOPLE_RESOURCE } from '../services/people/guards.js';
import { teamScope } from '../services/people/scope.js';
import { registerWorkforceHandler, workforce, workforceCsv } from '../services/analytics/workforce.js';

/**
 * Analytics plugin (docs/platform/PLUGINS-PLAN.md): People → Analytics →
 * Workforce. Headcount, joiners, leavers and attrition month by month, and by
 * department. Company-wide figures, so they need People Employees view and the
 * whole company in view, as People's own headcount report does.
 */
registerWorkforceHandler();

export const analyticsRouter = Router();
analyticsRouter.use('/orgs/:orgId/analytics', requireAuth, requireTenantContext, async (req, res, next) => {
  if (!orgMatches(req, res)) return;
  /* Not bought: 402. Lapsed: reading goes on. */
  const refused = await appGate(req.tenant!.accountId, ['analytics'], req.method, { name: 'Analytics', app: 'analytics' });
  if (refused) return res.status(refused.status).json(refused.body);
  const no = await authorize(req, PEOPLE_MODULE, PermissionAction.VIEW, PEOPLE_RESOURCE.employees);
  if (no) return res.status(no.status).json(no.body);
  if (!(await teamScope(req)).all) {
    return res.status(403).json({ error: 'Workforce figures cover the whole company; your role covers your own team.', code: 'TEAM_SCOPED' });
  }
  next();
});

const WINDOWS = [6, 12, 24];
const windowOf = (req: Request) => {
  const n = Number(req.query.months);
  return WINDOWS.includes(n) ? n : 12;
};

const load = (req: Request) => workforce(req.tenant!.accountId, req.tenant!.orgId, windowOf(req));

analyticsRouter.get('/orgs/:orgId/analytics/workforce', async (req: Request, res: Response) => {
  res.json({ window: windowOf(req), ...(await load(req)) });
});

analyticsRouter.get('/orgs/:orgId/analytics/workforce.csv', async (req: Request, res: Response) => {
  const d = await load(req);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="workforce-${windowOf(req)}-months.csv"`);
  res.send(workforceCsv(d.months));
});
