import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { peoplePrisma, peopleWrite } from '../utils/peoplePrisma.js';
import { PEOPLE_RESOURCE, peopleRouteOk } from '../services/people/guards.js';
import { recordAudit } from '../services/auditTrail.js';
import { HOLDER_KEYS } from '../services/people/assetsMine.js';
import { EVENT_RESPONSE_KIND, MODULE_OF_KIND, WORKSPACE, announcementReaches, departmentNames, parseRecord, type WorkspaceKind } from '../services/people/workspace.js';
import { authorize } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { isFeatureEnabled } from '../services/features.js';
import { inScope, teamScope, type TeamScope } from '../services/people/scope.js';
import { today } from '../services/attendance/days.js';
import { z } from 'zod';
import { anyBody, check, id, q, text } from '../middleware/validate.js';

/**
 * A record about one person follows the team scope like every other People
 * read; a record about nobody in particular (a job, a training plan) stays
 * visible to everyone who may open the module, as before.
 */
const recordScope = (scope: TeamScope): Record<string, unknown> => (scope.all ? {} : { OR: [{ employeeId: null }, { employeeId: { in: scope.ids } }] });

/** What a People user without the module's right may read of it: what the employee app shows everyone. */
const PUBLISHED_ONLY: Partial<Record<WorkspaceKind, string>> = { announcements: 'PUBLISHED', events: 'SCHEDULED' };

export const peopleWorkspaceRouter = Router();
peopleWorkspaceRouter.use(requireAuth, requireTenantContext);
const path = '/orgs/:orgId/people/workspace/:kind';
peopleWorkspaceRouter.use(path, async (req, res, next) => {
  if (!(await peopleRouteOk(req, res))) return;
  const kind = req.params.kind as WorkspaceKind;
  if (!Object.hasOwn(WORKSPACE, kind)) return res.status(404).json({ error: 'Unknown People module.' });
  /* A module the company switched off, or its People plan does not carry, takes no work (Settings → Modules). */
  const mod = MODULE_OF_KIND[kind];
  if (mod && !(await isFeatureEnabled(req.tenant!.accountId, req.tenant!.orgId, mod.feature))) {
    return res.status(403).json({ error: `${mod.label} is switched off for this company. Switch it on in People → Settings → Modules.`, code: 'MODULE_OFF', feature: mod.feature });
  }
  const action = ({ GET: 'VIEW', POST: 'CREATE', PUT: 'EDIT', DELETE: 'DELETE' } as const)[req.method as 'GET'];
  if (!action) return res.sendStatus(405);
  /*
   * Published announcements and scheduled events are no secret: every employee
   * reads them in the employee app. Someone who works in People without the
   * module's own right (a team manager on Home) reads those, and only those
   * (the GET below filters); drafts, cancelled events and every write stay
   * with the module's rights.
   */
  if (action === 'VIEW' && PUBLISHED_ONLY[kind] && (await authorize(req, 'PEOPLE', PermissionAction.VIEW as any, WORKSPACE[kind].resource))) {
    if (await authorize(req, 'PEOPLE', PermissionAction.VIEW as any, PEOPLE_RESOURCE.employees)) return requirePermission('PEOPLE', action, WORKSPACE[kind].resource)(req, res, next);
    res.locals.publishedOnly = true;
    return next();
  }
  return requirePermission('PEOPLE', action, WORKSPACE[kind].resource)(req, res, next);
});
/*
 * What each route takes, checked before its handler (middleware/validate.ts). A record's body goes whole into
 * parseRecord (services/people/workspace.ts), whose own schema names every field and refuses any other, so here it
 * is only checked for being an object and nothing is dropped from it.
 */
const KIND_PARAMS = z.object({ kind: text(40) });
const RECORD_PARAMS = z.object({ kind: text(40), id });

/* A reader's copy: only the fields the employee app sends (plus the symbol Home draws), never the audience, whose ids name other employees. */
const ANNOUNCEMENT_READ = ['body', 'symbol'];
const only = <T extends { details: unknown }>(r: T, keys: string[]) => {
  const d = (r.details || {}) as Record<string, unknown>;
  return { ...r, details: Object.fromEntries(keys.filter((k) => d[k] !== undefined).map((k) => [k, d[k]])) };
};
peopleWorkspaceRouter.get(path, check({ params: KIND_PARAMS, query: z.object({ employeeId: q(text(100)) }) }), async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  /* `employeeId`: one person's records (their assets on the employee record), still inside the caller's team. */
  const one = typeof req.query.employeeId === 'string' && req.query.employeeId ? { employeeId: req.query.employeeId } : {};
  const scope = await teamScope(req);
  const where = { accountId, orgId, kind: req.params.kind, ...one, ...recordScope(scope) };
  const reaching = async <T extends { details: unknown }>(records: T[]) => {
    const me = await peoplePrisma.employee.findFirst({ where: { accountId, orgId, userId: req.auth!.userId }, select: { id: true, branchId: true, areaId: true, departmentId: true, department: true } });
    const names = await departmentNames(orgId);
    return records.filter((r) => announcementReaches(r.details, me || { id: '' }, names));
  };
  if (res.locals.publishedOnly === true) {
    /* As the employee app (portal.ts, /company-updates): no bookkeeping columns, only what reaches this reader, no past events. */
    const records = await peoplePrisma.peopleRecord.findMany({ where: { ...where, status: PUBLISHED_ONLY[req.params.kind as WorkspaceKind] }, orderBy: { updatedAt: 'desc' }, select: { id: true, kind: true, title: true, status: true, details: true, updatedAt: true } });
    if (req.params.kind === 'announcements') return res.json({ records: (await reaching(records)).map((r) => only(r, ANNOUNCEMENT_READ)) });
    const t = today();
    return res.json({ records: (await reaching(records)).filter((r) => String((r.details as any).endDate || (r.details as any).startDate) >= t).map((r) => only(r, ['startDate', 'endDate', 'location', 'description', 'symbol'])) });
  }
  const rows = await peoplePrisma.peopleRecord.findMany({ where, orderBy: { updatedAt: 'desc' } });
  /* Someone who reads announcements but may not write them reads what is published for them, as in the employee app (time depth, gap 20). */
  const readerOnly = req.params.kind === 'announcements' && (await authorize(req, 'PEOPLE', PermissionAction.EDIT as any, WORKSPACE.announcements.resource)) && (await authorize(req, 'PEOPLE', PermissionAction.CREATE as any, WORKSPACE.announcements.resource));
  if (readerOnly) return res.json({ records: (await reaching(rows.filter((r) => r.status === 'PUBLISHED'))).map((r) => only(r, ANNOUNCEMENT_READ)) });
  if (req.params.kind === 'events' && rows.length) {
    const responses = await peoplePrisma.peopleRecord.findMany({ where: { accountId, orgId, kind: EVENT_RESPONSE_KIND, title: { in: rows.map((r) => r.id) }, ...recordScope(scope) }, select: { title: true, employeeId: true, status: true, updatedAt: true }, orderBy: { updatedAt: 'desc' } });
    const people = responses.length ? await peoplePrisma.employee.findMany({ where: { accountId, orgId, id: { in: [...new Set(responses.flatMap((r) => r.employeeId ? [r.employeeId] : []))] } }, select: { id: true, name: true } }) : [];
    const names = new Map(people.map((person) => [person.id, person.name]));
    const history = new Map<string, Array<{ name: string; response: string; updatedAt: Date }>>();
    for (const response of responses) {
      if (!history.has(response.title)) history.set(response.title, []);
      history.get(response.title)!.push({ name: names.get(response.employeeId ?? '') || 'Former employee', response: response.status, updatedAt: response.updatedAt });
    }
    return res.json({ records: rows.map((record) => ({ ...record, responses: history.get(record.id) ?? [] })) });
  }
  res.json({ records: rows });
});
async function related(accountId: string, orgId: string, kind: WorkspaceKind, body: ReturnType<typeof parseRecord>) {
  if (body.employeeId && !(await peoplePrisma.employee.findFirst({ where: { id: body.employeeId, accountId, orgId, anonymisedAt: null }, select: { id: true } }))) throw Object.assign(new Error('That employee is not in this company.'), { status: 400 });
  /* An announcement's audience names this company's own departments, branches, locations or people, nothing else. */
  const d = body.details as { audienceKind?: string; audienceIds?: string[] };
  if ((kind === 'announcements' || kind === 'events') && d.audienceKind && d.audienceKind !== 'ALL' && d.audienceIds?.length) {
    const ids = [...new Set(d.audienceIds)];
    const where = { id: { in: ids }, orgId };
    const found = d.audienceKind === 'DEPARTMENT' ? await peoplePrisma.department.count({ where })
      : d.audienceKind === 'LOCATION' ? await peoplePrisma.area.count({ where })
        : d.audienceKind === 'PEOPLE' ? await peoplePrisma.employee.count({ where: { ...where, accountId, anonymisedAt: null } })
          : await platformPrisma.branch.count({ where });
    if (found !== ids.length) throw Object.assign(new Error('Someone or something in the audience is not in this company.'), { status: 400 });
  }
}

const assetTag = (details: unknown) => String((details as { assetTag?: unknown } | null)?.assetTag ?? '').trim().toLowerCase();
async function existingAsset(orgId: string, details: unknown, exceptId = '') {
  const [record] = await peoplePrisma.$queryRaw<Array<{ id: string; title: string; employeeId: string | null }>>`
    SELECT id, title, "employeeId" FROM "PeopleRecord"
    WHERE "orgId" = ${orgId} AND kind = 'assets' AND id <> ${exceptId}
      AND lower(btrim(details->>'assetTag')) = ${assetTag(details)}
    ORDER BY "createdAt", id LIMIT 1
  `;
  return record;
}

function assetConflict(scope: TeamScope | null, record: { id: string; title: string; employeeId: string | null }) {
  return scope && (!record.employeeId || inScope(scope, record.employeeId))
    ? { error: `This tag belongs to ${record.title}. Reuse the existing asset.`, code: 'ASSET_TAG_EXISTS', existingAssetId: record.id }
    : { error: 'This tag is already in use. Ask an asset administrator to reuse the existing asset.', code: 'ASSET_TAG_EXISTS' };
}

peopleWorkspaceRouter.post(path, check({ params: KIND_PARAMS, body: anyBody }), async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  const kind = req.params.kind as WorkspaceKind;
  const { version: _version, ...body } = parseRecord(kind, req.body);
  await related(accountId, orgId, kind, body);
  const create = () => peoplePrisma.peopleRecord.create({ data: { ...body, accountId, orgId, kind, createdBy: req.auth!.userId, updatedBy: req.auth!.userId } });
  const result = kind === 'assets' ? await peopleWrite(orgId, async () => {
    const duplicate = await existingAsset(orgId, body.details);
    return duplicate ? { duplicate } : { record: await create() };
  }) : { record: await create() };
  if ('duplicate' in result && result.duplicate) {
    const mayView = !(await authorize(req, 'PEOPLE', PermissionAction.VIEW, WORKSPACE.assets.resource));
    return res.status(409).json(assetConflict(mayView ? await teamScope(req) : null, result.duplicate));
  }
  const record = result.record!;
  await recordAudit(req, { entity: 'PeopleRecord', entityId: record.id, action: 'CREATE', message: `Created ${kind}: ${record.title}`, metadata: { kind } });
  res.status(201).json({ record });
});
peopleWorkspaceRouter.put(`${path}/:id`, check({ params: RECORD_PARAMS, body: anyBody }), async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  const kind = req.params.kind as WorkspaceKind;
  const body = parseRecord(kind, req.body);
  const where = { id: req.params.id, accountId, orgId, kind };
  const scope = await teamScope(req);
  const current = await peoplePrisma.peopleRecord.findFirst({ where: { ...where, ...recordScope(scope) } });
  if (!current) return res.status(404).json({ error: 'That record was not found.' });
  /* Nor can a scoped user move a record onto someone outside their team. */
  if (body.employeeId && !inScope(scope, body.employeeId)) return res.status(400).json({ error: 'That employee is not in this company.' });
  if (!body.version || body.version !== current.version) return res.status(409).json({ error: 'This record changed. Reload it before saving.' });
  await related(accountId, orgId, kind, body);
  const { version, ...data } = body;
  /* What the holder wrote from the app ("I still have this", a problem) is not on HR's form: it is kept while the same person holds it in the same state. A new holder or status starts clean. */
  if (kind === 'assets' && current.employeeId === data.employeeId && current.status === data.status) {
    const was = (current.details || {}) as Record<string, unknown>;
    data.details = { ...Object.fromEntries(HOLDER_KEYS.filter((k) => was[k]).map((k) => [k, was[k]])), ...data.details };
  }
  const update = () => peoplePrisma.peopleRecord.updateMany({ where: { ...where, version }, data: { ...data, version: { increment: 1 }, updatedBy: req.auth!.userId } });
  const result = kind === 'assets' && assetTag(current.details) !== assetTag(data.details) ? await peopleWrite(orgId, async () => {
    const duplicate = await existingAsset(orgId, data.details, current.id);
    return duplicate ? { duplicate } : await update();
  }) : kind === 'events' ? await peopleWrite(orgId, update) : await update();
  if ('duplicate' in result) {
    const mayView = !(await authorize(req, 'PEOPLE', PermissionAction.VIEW, WORKSPACE.assets.resource));
    return res.status(409).json(assetConflict(mayView ? scope : null, result.duplicate));
  }
  if (!result.count) return res.status(409).json({ error: 'This record changed. Reload it before saving.' });
  const record = await peoplePrisma.peopleRecord.findFirst({ where });
  await recordAudit(req, { entity: 'PeopleRecord', entityId: current.id, action: 'UPDATE', message: `Updated ${kind}: ${body.title}`, metadata: { kind, fromStatus: current.status, toStatus: body.status } });
  res.json({ record });
});
peopleWorkspaceRouter.delete(`${path}/:id`, check({ params: RECORD_PARAMS }), async (req, res) => {
  const { accountId, orgId } = req.tenant!;
  const where = { id: req.params.id, accountId, orgId, kind: req.params.kind };
  /* The same team limit as reading and changing: a record outside it is not there to delete. */
  const current = await peoplePrisma.peopleRecord.findFirst({ where: { ...where, ...recordScope(await teamScope(req)) } });
  if (!current) return res.status(404).json({ error: 'That record was not found.' });
  if (!['DRAFT', 'PLANNED', 'CANCELLED', 'ARCHIVED', 'REJECTED', 'CLOSED', 'RETIRED'].includes(current.status)) return res.status(409).json({ error: 'Close, cancel, or archive this record before deleting it.' });
  const remove = () => peoplePrisma.peopleRecord.deleteMany({ where: { ...where, version: current.version } });
  const deleted = current.kind === 'events' ? await peopleWrite(orgId, async () => {
    const hasResponses = await peoplePrisma.peopleRecord.findFirst({ where: { accountId, orgId, kind: EVENT_RESPONSE_KIND, title: current.id }, select: { id: true } });
    return hasResponses ? null : await remove();
  }) : await remove();
  if (!deleted) return res.status(409).json({ error: 'Keep this event in history because employees responded to it.' });
  if (!deleted.count) return res.status(409).json({ error: 'This record changed. Reload before deleting.' });
  await recordAudit(req, { entity: 'PeopleRecord', entityId: current.id, action: 'DELETE', message: `Deleted ${current.kind}: ${current.title}` });
  res.json({ ok: true });
});
