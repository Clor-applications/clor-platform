import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { PermissionAction } from '../constants/enums.js';
import { payrollPrisma } from '../utils/payrollPrisma.js';
import { PAYROLL_MODULE, PAYROLL_RESOURCE, payrollRouteOk } from '../services/payroll/guards.js';
import { switchState, undoSwitchBatch } from '../services/payroll/switchUndo.js';
import { authorize, requirePermission } from '../middleware/rbac.js';
/* Registers the People step's undo as well. */
import { importSwitchPeople } from '../services/payroll/switchPeople.js';

/**
 * Move your payroll to CLOR. Every endpoint of the path lives under
 * /payroll/switch/ so a support grant can open exactly these and nothing else.
 *
 * Saved mappings: a file's column names paired with CLOR fields (or, for a
 * payslip register, component codes), saved by name for the whole company so
 * the next file — or the CA importing it — does not map again.
 */
export const payrollSwitchRouter = Router();
payrollSwitchRouter.use(requireAuth, requireTenantContext);

const RESOURCE = PAYROLL_RESOURCE.settings;
const KIND = z.enum(['people', 'register', 'ytd']);

const mappingSchema = z.object({
  name: z.string().trim().min(1, 'A mapping needs a name.').max(120),
  kind: KIND,
  mapping: z
    .record(z.string().max(200), z.string().trim().max(120))
    .refine((m) => Object.keys(m).length <= 500, 'A mapping can pair at most 500 columns.'),
});

const shape = (r: any) => ({ id: r.id, name: r.name, kind: r.kind, mapping: r.mapping, createdByUserId: r.createdByUserId, createdAt: r.createdAt, updatedAt: r.updatedAt });

payrollSwitchRouter.get(
  '/orgs/:orgId/payroll/switch/mappings',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;
    const kind = KIND.safeParse(req.query.kind);
    if (!kind.success) return res.status(400).json({ error: 'Say which kind of mapping: people, register or ytd.' });
    const rows = await payrollPrisma.switchMapping.findMany({ where: { accountId, orgId, kind: kind.data }, orderBy: { name: 'asc' } });
    res.json({ mappings: rows.map(shape) });
  }
);

payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/mappings',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;
    const parsed = mappingSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid mapping.' });
    const { name, kind, mapping } = parsed.data;
    try {
      const row = await payrollPrisma.switchMapping.create({
        data: { accountId, orgId, name, kind, mapping, createdByUserId: req.auth!.userId },
      });
      res.status(201).json({ mapping: shape(row) });
    } catch (e: any) {
      if (e?.code === 'P2002') return res.status(409).json({ error: `A mapping called "${name}" is already saved. Choose another name.`, code: 'MAPPING_NAME_TAKEN' });
      throw e;
    }
  }
);

payrollSwitchRouter.delete(
  '/orgs/:orgId/payroll/switch/mappings/:id',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;
    const { count } = await payrollPrisma.switchMapping.deleteMany({ where: { id: String(req.params.id), accountId, orgId } });
    if (!count) return res.status(404).json({ error: 'No such mapping.' });
    res.json({ ok: true });
  }
);

/* ---------------------------------------------------------------------- */
/* The path's progress and the undo of a step (plan U2, R5).              */
/* ---------------------------------------------------------------------- */

payrollSwitchRouter.get(
  '/orgs/:orgId/payroll/switch',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;
    res.json(await switchState(accountId, orgId));
  }
);

payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/batches/:batchId/undo',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const r = await undoSwitchBatch(req, String(req.params.batchId));
    if ('status' in r) return res.status(r.status).json({ error: r.error, code: r.code });
    res.json(r);
  }
);

/* ---------------------------------------------------------------------- */
/* Step 1: people with PAN, UAN, ESI number and bank details (plan U3).   */
/* ---------------------------------------------------------------------- */

payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/people',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    /* Adding people and their payroll profiles: the same grant Payroll's own employee form needs. */
    const refused = await authorize(req, PAYROLL_MODULE, PermissionAction.CREATE, PAYROLL_RESOURCE.profile);
    if (refused) return res.status(refused.status).json(refused.body);
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rows.length) return res.status(400).json({ error: 'Nothing to import.' });
    if (rows.length > 1000) return res.status(400).json({ error: 'Import up to 1,000 people at a time.' });
    res.json(await importSwitchPeople(req, { rows, dryRun: req.body?.dryRun === true }));
  }
);
