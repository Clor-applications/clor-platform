import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { OUTSIDE_APPS } from '../services/outsideAccess.js';
import {
  EngagementError,
  approveEngagement,
  changeTeam,
  declineEngagement,
  decideChange,
  endEngagement,
  listForClient,
  listForFirm,
  removeMember,
  renewEngagement,
  readDocumentForClient,
  readDocumentForFirm,
  uploadDocument,
  requestEngagement,
} from '../services/engagements.js';
import { firmBoard, remindClient } from '../services/firmBoard.js';
import { otherCompany } from '../utils/companyWords.js';

/**
 * Client-approved engagements (docs/plans/2026-12-08-1500-feat-client-engagements-plan.md).
 * Client side, under the client company: the list of every outside firm, and
 * approving, declining, removing people, ending. Decided by whoever may manage
 * the company's users. Firm side, under the firm's own company: its requests,
 * its team. Only people of the firm's own account act for the firm.
 */
export const engagementsRouter = Router();
const client = '/orgs/:orgId/engagements';
const firm = '/orgs/:orgId/firm-engagements';
const board = '/orgs/:orgId/firm-board';
engagementsRouter.use([client, firm, board], requireAuth, requireTenantContext);

const VIEW = requirePermission('SETTINGS', PermissionAction.VIEW, 'Users');
const EDIT = requirePermission('SETTINGS', PermissionAction.EDIT, 'Users');

const orgOk = (req: Request, res: Response) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    otherCompany(res);
    return false;
  }
  return true;
};
/* The firm acts from its own company: an outside person in somebody else's company never speaks for a firm there. */
const firmOk = (req: Request, res: Response) => {
  if (!orgOk(req, res)) return false;
  if (req.tenant!.outsideApps !== undefined || req.tenant!.supportGrant) {
    res.status(403).json({ error: 'Send engagement requests from your own firm\'s company.', code: 'NOT_YOUR_FIRM' });
    return false;
  }
  return true;
};
const run = (fn: (req: Request) => Promise<unknown>, check = orgOk) => async (req: Request, res: Response) => {
  if (!check(req, res)) return;
  try {
    const out = await fn(req);
    res.json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof EngagementError) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
    throw e;
  }
};
const me = (req: Request) => ({ accountId: req.tenant!.accountId, userId: req.auth!.userId });

engagementsRouter.get(client, VIEW, run(async (req) => ({ engagements: await listForClient(req.tenant!.orgId), apps: OUTSIDE_APPS })));
engagementsRouter.post(`${client}/:id/approve`, EDIT, run((req) => approveEngagement(req.tenant!.orgId, String(req.params.id), req.auth!.userId)));
engagementsRouter.post(`${client}/:id/decline`, EDIT, run((req) => declineEngagement(req.tenant!.orgId, String(req.params.id), req.auth!.userId, req.body?.reason)));
engagementsRouter.post(`${client}/:id/end`, EDIT, run((req) => endEngagement(req.tenant!.orgId, String(req.params.id), req.auth!.userId, req.body?.reason)));
engagementsRouter.post(`${client}/:id/people/:userId/remove`, EDIT, run((req) => removeMember(req.tenant!.orgId, String(req.params.id), String(req.params.userId), req.auth!.userId)));
engagementsRouter.post(`${client}/:id/changes/:changeId/approve`, EDIT, run((req) => decideChange(req.tenant!.orgId, String(req.params.id), String(req.params.changeId), true, req.auth!.userId)));
engagementsRouter.post(`${client}/:id/changes/:changeId/decline`, EDIT, run((req) => decideChange(req.tenant!.orgId, String(req.params.id), String(req.params.changeId), false, req.auth!.userId)));

engagementsRouter.get(firm, run(async (req) => ({ engagements: await listForFirm(req.tenant!.accountId), apps: OUTSIDE_APPS }), firmOk));
engagementsRouter.post(firm, run((req) => requestEngagement(me(req), req.body || {}), firmOk));
engagementsRouter.post(`${firm}/:id/team`, run((req) => changeTeam(me(req), String(req.params.id), req.body || {}), firmOk));
engagementsRouter.post(`${firm}/:id/renew`, run((req) => renewEngagement(me(req), String(req.params.id), req.body || {}), firmOk));
engagementsRouter.post(`${firm}/:id/remind`, run((req) => remindClient(me(req), String(req.params.id)), firmOk));
engagementsRouter.get(board, run((req) => firmBoard({ ...me(req), orgId: req.tenant!.orgId }), firmOk));

/* A shared file goes out as a download only: never shown inline, never sniffed by the browser. */
const sendFile = (res: Response, f: { name: string; mime: string; bytes: Buffer }) => {
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${f.name.replace(/[^\w.\- ]/g, '_')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(f.bytes);
};
const download = (fn: (req: Request) => Promise<{ name: string; mime: string; bytes: Buffer }>, check = orgOk) => async (req: Request, res: Response) => {
  if (!check(req, res)) return;
  try {
    sendFile(res, await fn(req));
  } catch (e) {
    if (e instanceof EngagementError) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
    throw e;
  }
};
engagementsRouter.post(`${client}/:id/documents/:docId`, EDIT, run((req) => uploadDocument(req.tenant!.orgId, String(req.params.id), String(req.params.docId), req.auth!.userId, req.body || {})));
engagementsRouter.get(`${client}/:id/documents/:docId`, VIEW, download((req) => readDocumentForClient(req.tenant!.orgId, String(req.params.id), String(req.params.docId))));
engagementsRouter.get(`${firm}/:id/documents/:docId`, download((req) => readDocumentForFirm(req.tenant!.accountId, String(req.params.id), String(req.params.docId)), firmOk));
