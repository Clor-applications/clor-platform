import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { PermissionAction } from '../constants/enums.js';
import { payrollPrisma } from '../utils/payrollPrisma.js';
import { PAYROLL_MODULE, PAYROLL_RESOURCE, payrollRouteOk } from '../services/payroll/guards.js';
import { recordSwitchBatch, switchState, undoSwitchBatch } from '../services/payroll/switchUndo.js';
import { importOpening } from '../services/payroll/openingYtd.js';
import { financialYearOf } from '../services/payroll/taxDeclaration.js';
import { todayIst } from '../utils/istDate.js';
import { authorize, requirePermission } from '../middleware/rbac.js';
import { PEOPLE_MODULE, PEOPLE_RESOURCE } from '../services/people/guards.js';
import { teamScope } from '../services/people/scope.js';
/* Registers the People step's undo as well. */
import { importSwitchPeople } from '../services/payroll/switchPeople.js';
/* Registers the Salaries step's undo as well. */
import { commitSwitchSalaries, previewSwitchSalaries } from '../services/payroll/switchSalaries.js';
import { acceptDifference, currentCheck, runSwitchCheck } from '../services/payroll/switchCheck.js';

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

/**
 * The People grants the People step needs, the same ones People's own employee
 * import and its undo ask for: company-wide HR work, so a role limited to its
 * own team is refused. Returns the refusal to send, or null.
 */
async function peopleImportRefusal(req: any, actions: string[]): Promise<{ status: number; body: unknown } | null> {
  for (const action of actions) {
    const refused = await authorize(req, PEOPLE_MODULE, action as any, PEOPLE_RESOURCE.employees);
    /*
     * An account without People (Payroll alone) keeps its people in Payroll, so
     * the step asks for the Payroll grants Payroll's own employee screens need.
     */
    if (refused?.status === 402) {
      const payroll = await authorize(req, PAYROLL_MODULE, action as any, PAYROLL_RESOURCE.profile);
      if (payroll) return payroll;
      continue;
    }
    if (refused) return refused;
  }
  if (!(await teamScope(req)).all) return { status: 403, body: { error: 'This is HR work for the whole company; your role covers your own team.' } };
  return null;
}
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
    const st = await switchState(accountId, orgId);
    /* The check step's state is the test run's check itself, never a stored flag. */
    const check = (await currentCheck(orgId)).view;
    const steps = st.steps.map((x) => (x.key === 'check' && check.run ? { ...x, status: check.current && !check.open ? 'done' : 'incomplete', at: check.run.calculatedAt, open: check.open } : x));
    res.json({ ...st, steps });
  }
);

payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/batches/:batchId/undo',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    /* Undoing the People step removes the people it added: the grant People's own import undo needs. */
    const batch = await payrollPrisma.payrollImportBatch.findFirst({ where: { id: String(req.params.batchId), orgId: req.tenant!.orgId }, select: { kind: true } });
    if (batch?.kind === 'people') {
      const refused = await peopleImportRefusal(req, [PermissionAction.DELETE]);
      if (refused) return res.status(refused.status).json(refused.body);
    }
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
    /* Adding and changing people in update mode: the grants People's own import needs. */
    const noPeople = await peopleImportRefusal(req, [PermissionAction.CREATE, PermissionAction.EDIT]);
    if (noPeople) return res.status(noPeople.status).json(noPeople.body);
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rows.length) return res.status(400).json({ error: 'Nothing to import.' });
    if (rows.length > 1000) return res.status(400).json({ error: 'Import up to 1,000 people at a time.' });
    /* Only someone who may add to the company's lists gets new departments, types and grades made for them. */
    const lists = await authorize(req, PEOPLE_MODULE, PermissionAction.CREATE, PEOPLE_RESOURCE.structure);
    /* Without People, the Payroll settings grant this route already checked covers the lists. */
    const canMakeLists = !lists || lists.status === 402;
    res.json(await importSwitchPeople(req, { rows, dryRun: req.body?.dryRun === true, canMakeLists }));
  }
);

/* ---------------------------------------------------------------------- */
/* Step 2: salaries from last month's payslip register (plan U4).         */
/* ---------------------------------------------------------------------- */

const rulesOf = (b: any) =>
  Array.isArray(b?.rules) ? b.rules.filter((r: any) => r && typeof r.componentCode === 'string').map((r: any) => ({ componentCode: String(r.componentCode), accepted: r.accepted === true })) : undefined;

/** The company's salary components, which the register's pay columns are paired with. */
payrollSwitchRouter.get(
  '/orgs/:orgId/payroll/switch/salaries/components',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;
    const rows = await payrollPrisma.salaryComponent.findMany({ where: { accountId, orgId }, select: { code: true, name: true, type: true }, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }] });
    res.json({ components: rows });
  }
);

/** Suggested rules and each person's register against CLOR. Nothing is saved. */
payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/salaries/preview',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const r = await previewSwitchSalaries(req, { registerRows: req.body?.registerRows, month: req.body?.month, rules: rulesOf(req.body) });
    if ('status' in r) return res.status(r.status).json({ error: r.error, code: r.code });
    res.json(r);
  }
);

payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/salaries',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    /* Making structures and putting people on them: the grants Payroll's own screens need. */
    for (const resource of [PAYROLL_RESOURCE.structures, PAYROLL_RESOURCE.assignments]) {
      const refused = await authorize(req, PAYROLL_MODULE, PermissionAction.CREATE, resource);
      if (refused) return res.status(refused.status).json(refused.body);
    }
    const r: any = await commitSwitchSalaries(req, { registerRows: req.body?.registerRows, month: req.body?.month, rules: rulesOf(req.body) || [], dryRun: req.body?.dryRun === true });
    if ('status' in r) {
      const { status, ...body } = r;
      return res.status(status).json(body);
    }
    res.json(r);
  }
);

/* ---------------------------------------------------------------------- */
/* Step 3: year-to-date totals paid before CLOR (plan U5, R14).           */
/* ---------------------------------------------------------------------- */

/**
 * Mapped rows of totals, one per person: code, the opening fields and the
 * month they run to. A dry run answers every row and writes nothing; a commit
 * saves all or nothing and is remembered so it can be undone. With a payslip
 * register stored, totals must run through the month before the register's.
 */
payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/ytd',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    /* The same grant the year-to-date screen itself needs. */
    const refused = await authorize(req, PAYROLL_MODULE, PermissionAction.EDIT, PAYROLL_RESOURCE.profile);
    if (refused) return res.status(refused.status).json(refused.body);
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.filter((r: unknown) => r && typeof r === 'object') : [];
    if (!rows.length) return res.status(400).json({ error: 'Nothing to import.' });
    if (rows.length > 2000) return res.status(400).json({ error: 'Import up to 2,000 people at a time.' });
    const { accountId, orgId } = req.tenant!;
    const state = await switchState(accountId, orgId);
    const fy = String(req.query.fy || req.body?.financialYear || '');
    const financialYear = /^\d{4}-\d{2}$/.test(fy) ? fy : financialYearOf(state.registerMonth ? `${state.registerMonth}-01` : todayIst());
    const dryRun = req.body?.dryRun === true;
    const r = await importOpening(req, { rows: rows.map(({ line, ...rest }: any) => rest), financialYear, dryRun, beforeMonth: state.registerMonth, requireThrough: true });
    const body = { financialYear, results: r.results, ok: r.ok, failed: r.failed, saved: r.saved };
    if (dryRun) return res.json(body);
    if (r.failed) {
      const n = r.failed;
      return res.status(400).json({ ...body, error: `Nothing was saved: ${n} row${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} correcting.`, code: 'IMPORT_ROWS' });
    }
    const batch = await recordSwitchBatch(req, { kind: 'ytd', createdIds: r.created, updated: r.updated });
    res.json({ ...body, batchId: batch.id });
  }
);

/* ---------------------------------------------------------------------- */
/* Step 4: the first-run check against the register (plan U6, R10–R12).    */
/* ---------------------------------------------------------------------- */

/** The current check: differences, how many are open, and whether a later calculation made it stale. */
payrollSwitchRouter.get(
  '/orgs/:orgId/payroll/switch/check',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    res.json((await currentCheck(req.tenant!.orgId)).view);
  }
);

/** Work out the register's month again as the unpaid test run and compare it. Every earlier acceptance is cleared. */
payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/check/run',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const r: any = await runSwitchCheck(req);
    if ('status' in r && typeof r.status === 'number') {
      const { status, ...body } = r;
      return res.status(status).json(body);
    }
    res.json(r);
  }
);

/** Accept one difference with a note, which stays on record. */
payrollSwitchRouter.post(
  '/orgs/:orgId/payroll/switch/check/differences/:key/accept',
  requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const r: any = await acceptDifference(req, String(req.params.key), req.body?.note);
    if ('status' in r && typeof r.status === 'number') {
      const { status, ...body } = r;
      return res.status(status).json(body);
    }
    res.json(r);
  }
);
