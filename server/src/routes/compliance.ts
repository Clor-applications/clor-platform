import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { authorize } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { appGate } from '../services/appGate.js';
import { orgMatches, PAYROLL_MODULE, PAYROLL_RESOURCE } from '../services/payroll/guards.js';
import { ATTENDANCE_MODULE, ATTENDANCE_RESOURCE } from '../services/attendance/guards.js';
import { teamScope } from '../services/people/scope.js';
import {
  REOPEN_KINDS,
  ReopenError,
  approveReopen,
  askToReopen,
  lockRegister,
  refuseReopen,
  requestKind,
  withdrawReopen,
  type ReopenKind,
} from '../services/compliance/reopen.js';
import { gstReturnRoutes } from './complianceGst.js';

/**
 * Compliance plugin (docs/platform/PLUGINS-PLAN.md): Admin center → Period
 * locks. Closed payroll periods and attendance months, and the requests to
 * reopen them that a second person decides.
 *
 * Each kind is guarded by its own app's rights, the same ones its direct
 * reopen needs: seeing payroll periods needs Payroll Settings view; asking
 * needs edit; deciding needs Payroll Runs approve (and settings edit, as the
 * lock route asks). Attendance months the same with Attendance Records, and
 * deciding one needs the whole company in view.
 */
export const complianceRouter = Router();
complianceRouter.use('/orgs/:orgId/compliance', requireAuth, requireTenantContext, async (req, res, next) => {
  if (!orgMatches(req, res)) return;
  /* Not bought: 402. Lapsed: reading goes on, changes are refused. */
  const refused = await appGate(req.tenant!.accountId, ['compliance'], req.method, { name: 'Compliance', app: 'compliance' });
  if (refused) return res.status(refused.status).json(refused.body);
  next();
});

type Need = 'view' | 'ask' | 'decide';
const RIGHTS: Record<ReopenKind, Record<Need, Array<[string, string, string]>>> = {
  PAYROLL_PERIOD: {
    view: [[PAYROLL_MODULE, PermissionAction.VIEW, PAYROLL_RESOURCE.settings]],
    ask: [[PAYROLL_MODULE, PermissionAction.EDIT, PAYROLL_RESOURCE.settings]],
    decide: [[PAYROLL_MODULE, PermissionAction.EDIT, PAYROLL_RESOURCE.settings], [PAYROLL_MODULE, PermissionAction.APPROVE, PAYROLL_RESOURCE.runs]],
  },
  ATTENDANCE_MONTH: {
    view: [[ATTENDANCE_MODULE, PermissionAction.VIEW, ATTENDANCE_RESOURCE.records]],
    ask: [[ATTENDANCE_MODULE, PermissionAction.EDIT, ATTENDANCE_RESOURCE.records]],
    decide: [[ATTENDANCE_MODULE, PermissionAction.APPROVE, ATTENDANCE_RESOURCE.records]],
  },
};

/** null when allowed; otherwise the refusal to send. */
async function refusal(req: Request, kind: ReopenKind, need: Need) {
  for (const [m, a, r] of RIGHTS[kind][need]) {
    const no = await authorize(req, m, a as never, r);
    if (no) return no;
  }
  if (kind === 'ATTENDANCE_MONTH' && need === 'decide' && !(await teamScope(req)).all) {
    return { status: 403, body: { error: 'Reopening a month is decided by someone who sees the whole company.', code: 'TEAM_SCOPED' } };
  }
  return null;
}

const fail = (res: Response, e: unknown) => {
  if (e instanceof ReopenError) return res.status(e.status).json({ error: e.message, code: e.code });
  throw e;
};

complianceRouter.get('/orgs/:orgId/compliance/locks', async (req, res) => {
  const [payroll, attendance] = await Promise.all([refusal(req, 'PAYROLL_PERIOD', 'view'), refusal(req, 'ATTENDANCE_MONTH', 'view')]);
  if (payroll && attendance) return res.status(payroll.status).json(payroll.body);
  const [askPayroll, askAttendance, decidePayroll, decideAttendance] = await Promise.all([
    payroll ? 'no' : refusal(req, 'PAYROLL_PERIOD', 'ask'),
    attendance ? 'no' : refusal(req, 'ATTENDANCE_MONTH', 'ask'),
    payroll ? 'no' : refusal(req, 'PAYROLL_PERIOD', 'decide'),
    attendance ? 'no' : refusal(req, 'ATTENDANCE_MONTH', 'decide'),
  ]);
  const register = await lockRegister(req.tenant!.orgId, { payroll: !payroll, attendance: !attendance });
  res.json({
    ...register,
    me: req.auth!.userId,
    can: {
      PAYROLL_PERIOD: { view: !payroll, ask: !askPayroll, decide: !decidePayroll },
      ATTENDANCE_MONTH: { view: !attendance, ask: !askAttendance, decide: !decideAttendance },
    },
  });
});

const askSchema = z.object({
  kind: z.enum(REOPEN_KINDS),
  subjectId: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(10, 'Say why it must reopen, in a sentence: it is what an auditor reads.').max(500),
});

complianceRouter.post('/orgs/:orgId/compliance/reopen-requests', async (req, res) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the request.', code: 'INVALID' });
  const no = await refusal(req, parsed.data.kind, 'ask');
  if (no) return res.status(no.status).json(no.body);
  try {
    res.status(201).json({ request: await askToReopen(req, parsed.data) });
  } catch (e) {
    fail(res, e);
  }
});

const decided = (need: Need, act: (req: Request, id: string) => Promise<unknown>) => async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const kind = await requestKind(req.tenant!.orgId, id);
  if (!kind) return res.status(404).json({ error: 'No such request.', code: 'NOT_FOUND' });
  const no = await refusal(req, kind, need);
  if (no) return res.status(no.status).json(no.body);
  try {
    res.json(await act(req, id));
  } catch (e) {
    fail(res, e);
  }
};

const note = (req: Request) => String(req.body?.note || '').trim().slice(0, 500);

complianceRouter.post('/orgs/:orgId/compliance/reopen-requests/:id/approve', decided('decide', (req, id) => approveReopen(req, id, note(req) || null)));

complianceRouter.post('/orgs/:orgId/compliance/reopen-requests/:id/refuse', async (req, res, next) => {
  if (note(req).length < 5) return res.status(400).json({ error: 'Say why it stays closed. The person who asked reads it.', code: 'NOTE_NEEDED' });
  return decided('decide', (r, id) => refuseReopen(r, id, note(r)))(req, res).catch(next);
});

/* Withdrawing needs only the right to have asked. */
complianceRouter.post('/orgs/:orgId/compliance/reopen-requests/:id/withdraw', decided('ask', (req, id) => withdrawReopen(req, id)));

gstReturnRoutes(complianceRouter);
