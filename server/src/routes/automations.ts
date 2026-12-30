import { Router, type Request, type Response } from 'express';

import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { authorize } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { appLive } from '../services/principalAllowed.js';
import { userIsAdmin } from '../services/roleGuards.js';
import { recordAudit } from '../services/auditTrail.js';
import { PEOPLE_MODULE, PEOPLE_RESOURCE, peopleRouteOk } from '../services/people/guards.js';
import { ATTENDANCE_MODULE, ATTENDANCE_RESOURCE, attendanceRouteOk } from '../services/attendance/guards.js';
import { PAYROLL_MODULE, PAYROLL_RESOURCE, orgMatches, payrollRouteOk } from '../services/payroll/guards.js';
import { teamScope } from '../services/people/scope.js';
import '../services/people/engagement/index.js';
import { z } from 'zod';
import { anyBody, check, id, q, qInt, text } from '../middleware/validate.js';
import { AutomationError, automationHistory, companyUsers, listAutomations, recipesOf, saveAutomations, RECIPE, type AutomationModule } from '../services/people/engagement/automations.js';
import { previewReminders, reminderRules, reminderActivity, retryReminder } from '../services/workspace/reminderReview.js';
import { ourFault } from '../middleware/errors.js';

/**
 * Settings → Automations for any module (the registry in services/people/engagement/automations.ts):
 *
 *   GET  /orgs/:orgId/automations?module=people          the module's recipes, with what this company chose
 *   PUT  /orgs/:orgId/automations?module=people          { automations: { [key]: { on?, n?, to?, channels? } } }
 *   GET  /orgs/:orgId/automations/:key/history           what one recipe sent, day by day
 *
 * Read by whoever may read the module's settings, changed by whoever may change them: People by HR (Employees
 * edit, whole company), Attendance by whoever may edit shifts and rules, Payroll by whoever may edit payroll
 * settings, Workspace by whoever may edit the company profile. Who a recipe told, and the users to choose from, are the editor's alone. Every change is audited.
 * The old People path (/people/automations) answers with the same handlers.
 */
export const automationsRouter = Router();
const base = '/orgs/:orgId/automations';
automationsRouter.use(base, requireAuth, requireTenantContext);

type Access = { ok: (req: Request, res: Response) => Promise<boolean>; module: string; resource: string; wholeCompany?: boolean; refusal: string };
const ACCESS: Partial<Record<AutomationModule, Access>> = {
  accounting: {
    ok: async (req, res) => {
      if (!orgMatches(req, res)) return false;
      const { accountId, orgId } = req.tenant!;
      const refusal = await appLive(accountId, orgId, 'accounting');
      if (refusal) {
        res.status(refusal.status).json({ error: refusal.error, code: refusal.code });
        return false;
      }
      if (await userIsAdmin(accountId, orgId, req.auth!.userId)) return true;
      res.status(403).json({ error: 'Only company administrators can manage Books reminders.' });
      return false;
    },
    module: 'SETTINGS', resource: 'Company Profile', refusal: 'Only company administrators can change Books reminders.',
  },
  people: { ok: peopleRouteOk, module: PEOPLE_MODULE, resource: PEOPLE_RESOURCE.employees, wholeCompany: true, refusal: 'Only HR, for the whole company, can do this.' },
  attendance: { ok: attendanceRouteOk, module: ATTENDANCE_MODULE, resource: ATTENDANCE_RESOURCE.shifts, refusal: 'Only whoever sets attendance rules can change these.' },
  payroll: { ok: payrollRouteOk, module: PAYROLL_MODULE, resource: PAYROLL_RESOURCE.settings, refusal: 'Only whoever sets up payroll can change these.' },
  /* Workspace is every company's, not an app it buys or switches on: the company profile's own right, as Email notifications. */
  workspace: { ok: async (req, res) => orgMatches(req, res), module: 'SETTINGS', resource: 'Company Profile', refusal: 'Only whoever may change the company profile can change these.' },
};

const allowed = async (req: Request, a: Access, action: 'VIEW' | 'EDIT') => {
  if (await authorize(req, a.module, PermissionAction[action] as any, a.resource)) return false;
  return action === 'VIEW' || !a.wholeCompany || (await teamScope(req)).all;
};

/** The module asked for, its app switched on, and the reader allowed; else it has replied and returns null. */
async function gate(req: Request, res: Response, module: string, action: 'VIEW' | 'EDIT') {
  const a = ACCESS[module as AutomationModule];
  if (!a) {
    res.status(404).json({ error: 'There are no automations for that app.' });
    return null;
  }
  if (!(await a.ok(req, res))) return null;
  if (!(await allowed(req, a, 'VIEW'))) {
    res.status(403).json({ error: 'You cannot see these automations.' });
    return null;
  }
  const canEdit = await allowed(req, a, 'EDIT');
  if (action === 'EDIT' && !canEdit) {
    res.status(403).json({ error: a.refusal });
    return null;
  }
  return { module: module as AutomationModule, canEdit };
}

const failed = (res: Response, e: any) => {
  if (e instanceof AutomationError || (e?.status && e.status < 500)) return res.status(e.status || 400).json({ error: e.message });
  console.error('[automations]', e instanceof Error ? e.message : e);
  return res.status(500).json({ error: ourFault((res.req as any)?.id) });
};

/** The users "a named person" may be, for an editor of a module that offers one. */
const usersToChoose = async (orgId: string, module: AutomationModule) =>
  recipesOf(module).some((r) => r.recipients?.options.includes('PERSON')) ? (await companyUsers(orgId)).map((u) => ({ id: u.id, name: u.fullName })) : [];

export async function getAutomations(req: Request, res: Response, module: string) {
  try {
    const g = await gate(req, res, module, 'VIEW');
    if (!g) return;
    const orgId = req.tenant!.orgId;
    res.json({ module: g.module, automations: await listAutomations(orgId, { module: g.module, showRuns: g.canEdit }), canEdit: g.canEdit, users: g.canEdit ? await usersToChoose(orgId, g.module) : [] });
  } catch (e) {
    failed(res, e);
  }
}

const words = (a: Awaited<ReturnType<typeof listAutomations>>[number]) =>
  [a.on ? 'on' : 'off', a.n != null ? `(${a.n})` : '', a.to ? `to ${a.to.map((t) => t.label || t.value).join(', ')}` : '', a.channelOptions ? `by ${a.channels.join(', ')}` : ''].filter(Boolean).join(' ');

export async function putAutomations(req: Request, res: Response, module: string) {
  try {
    const g = await gate(req, res, module, 'EDIT');
    if (!g) return;
    const orgId = req.tenant!.orgId;
    const { before } = await saveAutomations({ accountId: req.tenant!.accountId, orgId, userId: req.auth!.userId }, req.body, g.module);
    const after = await listAutomations(orgId, { module: g.module, showRuns: true });
    const changed = after.filter((a) => { const b = before.find((x) => x.key === a.key); return b && words(b) !== words(a); });
    if (changed.length) {
      await recordAudit(req, {
        entity: 'EngagementSettings', entityId: orgId, action: 'UPDATE',
        message: `Automations changed: ${changed.map((c) => `${c.key} ${words(c)}`).join(', ')}`.slice(0, 480),
        metadata: { module: g.module, changed: changed.map((c) => ({ key: c.key, on: c.on, n: c.n, to: c.to?.map((t) => t.value) ?? null, channels: c.channels })) },
      });
    }
    res.json({ module: g.module, automations: after, canEdit: true, users: await usersToChoose(orgId, g.module) });
  } catch (e) {
    failed(res, e);
  }
}

const moduleOf = (req: Request) => String(req.query.module || 'people');

/*
 * What each route takes, checked before its handler (middleware/validate.ts). What is saved goes whole into
 * saveAutomations, which has its own schema (saveSchema) and its own words, so here it is only checked for being
 * an object. How far back a history reads is clamped by the service; the bound here is only against nonsense.
 */
const MODULE_QUERY = z.object({ module: q(text(40)) });

automationsRouter.get(base, check({ query: MODULE_QUERY }), (req, res) => getAutomations(req, res, moduleOf(req)));
automationsRouter.put(base, check({ query: MODULE_QUERY, body: anyBody }), (req, res) => putAutomations(req, res, moduleOf(req)));

/** One recipe's history: the editor's, since it names who was told. Its module is the recipe's own. */
automationsRouter.get(`${base}/:key/history`, check({ params: z.object({ key: id }), query: z.object({ limit: qInt(-1_000_000, 1_000_000) }) }), async (req, res) => {
  try {
    const r = RECIPE.get(String(req.params.key));
    if (!r) return res.status(404).json({ error: 'There is no such automation.' });
    const g = await gate(req, res, r.module, 'EDIT');
    if (!g) return;
    res.json({ key: r.id, history: await automationHistory(req.tenant!.orgId, r.id, Number(req.query.limit) || 30) });
  } catch (e) {
    failed(res, e);
  }
});

const ruleParams = z.object({ key: z.enum(reminderRules) });
const reminderScope = (req: Request) => ({ accountId: req.tenant!.accountId, orgId: req.tenant!.orgId });
const previewBody = z.object({ n: z.number().int().min(1).max(30), to: z.array(z.string().min(1).max(80)).min(1).max(10).optional() }).strict();

automationsRouter.post(`${base}/:key/preview`, check({ params: ruleParams, body: previewBody }), async (req, res) => {
  try {
    if (!await gate(req, res, 'workspace', 'EDIT')) return;
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(await previewReminders(reminderScope(req), ruleParams.parse(req.params).key, previewBody.parse(req.body)));
  } catch (e) { failed(res, e); }
});

automationsRouter.get(`${base}/:key/activity`, check({ params: ruleParams }), async (req, res) => {
  try {
    if (!await gate(req, res, 'workspace', 'EDIT')) return;
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(await reminderActivity(reminderScope(req), ruleParams.parse(req.params).key));
  } catch (e) { failed(res, e); }
});

const retryBody = z.object({ id, attempts: z.number().int().min(1).max(2) }).strict();
automationsRouter.post(`${base}/:key/retry`, check({ params: ruleParams, body: retryBody }), async (req, res) => {
  try {
    if (!await gate(req, res, 'workspace', 'EDIT')) return;
    const { key } = ruleParams.parse(req.params);
    const input = retryBody.parse(req.body);
    const result = await retryReminder(reminderScope(req), key, { ...input, actor: req.auth!.userId });
    await recordAudit(req, { entity: 'EngagementSettings', entityId: req.tenant!.orgId, action: 'UPDATE',
      message: 'Retried one reminder for ' + key, metadata: { key, reminderId: input.id, outcome: result.status } });
    res.json(result);
  } catch (e) { failed(res, e); }
});
