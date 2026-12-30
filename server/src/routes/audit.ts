import { Router, type Request } from 'express';
import { z } from 'zod';

import { prisma } from '../utils/prisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { requireAuth } from '../middleware/auth.js';
import { withFreshAccess } from '../utils/accessCache.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { peoplePrisma } from '../utils/peoplePrisma.js';
import { leavingInAudit } from '../middleware/auditMutations.js';
import { leavingReasonFilter } from '../services/people/companyChoices.js';
import { otherCompany } from '../utils/companyWords.js';
import { accessForRequest, COMPANY_WIDE } from '../services/access.js';
import { auditReferences } from '../services/auditReferences.js';

/**
 * Reading the audit trail.
 *
 * The trail has been written since the invoice routes were built — seven write
 * sites across invoices, users, permissions and feature settings — and there
 * was no way to read a single row of it. An accounting product that records who
 * changed what and cannot show anyone is not keeping an audit trail; it is
 * filling a table.
 *
 * Read-only on purpose, and not by omission: an audit trail that its own
 * product can edit is evidence of nothing. There is no route here that writes,
 * updates or deletes a row, and there should never be one.
 */
export const auditRouter = Router();
auditRouter.use('/orgs/:orgId/audit', (_req, _res, next) => withFreshAccess(() => next()));
auditRouter.use(requireAuth, requireTenantContext);

const AUDIT_VIEW = requirePermission('SETTINGS', PermissionAction.VIEW, 'Audit trail');

const querySchema = z.object({
  entity: z.string().max(40).optional(),
  entityId: z.string().max(60).optional(),
  documentOnly: z.enum(['true']).optional(),
  action: z.string().max(40).optional(),
  userId: z.string().max(60).optional(),
  /** ISO dates, inclusive. `to` covers the whole day, not midnight. */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  branchId: z.string().trim().min(1).max(60).optional(),
  report: z.enum(['summary', 'page', 'export']).optional(),
  asOf: z.iso.datetime().optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().max(60).optional(),
  /**
   * One app's entries, for Workspace's one audit trail (ADR-010) and the
   * apps that open it on their own share. `attendance` is everything recorded
   * under ATTENDANCE_ and PEOPLE_ (auditMutations.ts) plus the employee and
   * company actions written by name; `payroll` is PAYROLL_; `company` is the
   * company's own administration (users, roles, features, the company);
   * `accounting` is whatever none of those claim — invoices and the rest of
   * the books. Unset: everything.
   */
  app: z.enum(['attendance', 'attendance-only', 'people', 'payroll', 'company', 'accounting']).optional(),
});

// Include the names used by older People and Attendance routes so historical rows keep their meaning.
const PEOPLE = {
  prefix: 'PEOPLE_',
  names: ['Employee', 'PeopleRecord', 'PeopleSetting', 'ApprovalRequest', 'JobOpening', 'Candidate', 'Interview', 'Goal', 'CompanyGoal', 'Review', 'ReviewCycle', 'Training', 'TrainingSeat', 'ImprovementPlan', 'ChecklistTask', 'ChecklistTemplate'],
};
const ATTENDANCE = {
  prefix: 'ATTENDANCE_',
  names: ['LeaveSettings', 'LeaveAdjustment', 'LeaveAllocation', 'LeaveRequest', 'LeaveType', 'LeaveYearEnd', 'AttendanceRequest', 'AttendanceSettings', 'OvertimeRequest', 'DevicePunch', 'HolidayPick', 'ApprovalStandIn', 'WorkingWeek'],
};
export const PEOPLE_NAMED = [...PEOPLE.names, ...ATTENDANCE.names];
const PAYROLL = { prefix: 'PAYROLL_', names: [] as string[] };
const COMPANY_NAMES = ['Company', 'User', 'Role', 'UserPermission', 'Features', 'DataProtection', 'Branch', 'Subscription', 'Credential', 'ApprovalRule', 'SSO', 'Security', 'OutsideAccess', 'SupportGrant', 'AgentDefinition'];

const predicates = ({ prefix, names }: { prefix: string; names: string[] }) => [
  { entity: { startsWith: prefix } },
  ...(names.length ? [{ entity: { in: names } }] : []),
];
const peopleAndAttendance = [...predicates(PEOPLE), ...predicates(ATTENDANCE)];
const payroll = predicates(PAYROLL);
const company = [{ entity: { in: COMPANY_NAMES } }];
const APP_WHERE: Record<string, Record<string, unknown>> = {
  attendance: { OR: peopleAndAttendance },
  'attendance-only': { OR: predicates(ATTENDANCE) },
  people: { OR: predicates(PEOPLE) },
  payroll: { OR: payroll },
  company: { OR: company },
  accounting: { NOT: { OR: [...peopleAndAttendance, ...payroll, ...company] } },
};

function sourceApp(entity: string) {
  if (entity.startsWith(PEOPLE.prefix) || PEOPLE.names.includes(entity)) return 'people';
  if (entity.startsWith(ATTENDANCE.prefix) || ATTENDANCE.names.includes(entity)) return 'attendance';
  if (entity.startsWith(PAYROLL.prefix)) return 'payroll';
  if (COMPANY_NAMES.includes(entity)) return 'workspace';
  return 'accounting';
}

// Membership alone does not give someone the same audit role in every
// branch. Never carry a warehouse grant into a different branch.
async function auditScope(req: Request, selected?: string) {
  const { accountId, orgId, allowedBranchIds, branchId, warehouseId } = req.tenant!;
  const branches = await platformPrisma.branch.findMany({
    where: { accountId, orgId, id: { in: allowedBranchIds } },
    select: { id: true, branchName: true, branchCode: true }, orderBy: [{ branchName: 'asc' }, { id: 'asc' }],
  });
  const view = 'SETTINGS::Audit trail::VIEW';
  const download = 'SETTINGS::Audit trail::EXPORT';
  const company = await accessForRequest(req, COMPANY_WIDE);
  const all = company.permissions.has(view) && company.permissions.has(download);
  const visible: { id: string; name: string; code: string; canExport: boolean }[] = [];
  for (const b of branches) {
    const rights = all ? company : await accessForRequest(req, b.id, b.id === branchId ? warehouseId : undefined);
    if (rights.permissions.has(view)) visible.push({ id: b.id, name: b.branchName, code: b.branchCode, canExport: rights.permissions.has(download) });
  }
  const chosen = selected ? visible.filter(b => b.id === selected) : visible;
  if (!chosen.length) return null;
  // Employee app decisions are recorded with an empty branch. Never guess a
  // branch or show those records to someone limited to part of the company.
  const branchIds = chosen.map(b => b.id).sort();
  const includesCompany = !selected && company.permissions.has(view)
    && chosen.length === await platformPrisma.branch.count({ where: { accountId, orgId } });
  return { branches: visible, branchIds, includesCompany, logBranches: includesCompany ? [...branchIds, ''] : branchIds,
    canExport: chosen.every(b => b.canExport) && (!includesCompany || company.permissions.has(download)) };
}
const noBranch = { error: 'This activity report is no longer available with your branch access. Choose an available branch.', code: 'AUDIT_BRANCH_DENIED' };

auditRouter.get(['/orgs/:orgId/audit', '/orgs/:orgId/document-activities'], AUDIT_VIEW, async (req, res) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    return otherCompany(res);
  }
  const { accountId, orgId } = req.tenant!;
  const isDocumentActivity = req.path.endsWith('/document-activities');
  const q = querySchema.parse(isDocumentActivity ? { ...req.query, documentOnly: 'true' } : req.query);
  if (isDocumentActivity && (!q.entity || !q.entityId)) return res.status(400).json({ error: 'Choose a document.' });
  const scope = await auditScope(req, q.branchId);
  if (!scope) return res.status(403).json(noBranch);
  if (q.report === 'export' && !scope.canExport) return res.status(403).json({ error: 'Export requires permission for every selected branch.', code: 'AUDIT_EXPORT_DENIED' });
  if (q.from && q.to && q.from > q.to) return res.status(400).json({ error: 'Choose an end date on or after the start date.' });
  const asOf = new Date(Math.min(Date.now(), q.asOf ? Date.parse(q.asOf) : Infinity));
  const documentEntities: Record<string, string[]> = {
    INVOICE: ['INVOICE', 'ACCOUNTING_INVOICE'], BILL: ['BILL', 'ACCOUNTING_BILL'],
    EXPENSE: ['EXPENSE', 'ACCOUNTING_EXPENSE'], JOURNAL: ['JOURNAL', 'ACCOUNTING_LEDGER'],
    PAYMENT: ['PAYMENT', 'ACCOUNTING_PAYMENT'], RECEIPT: ['RECEIPT', 'PAYMENT', 'ACCOUNTING_PAYMENT'],
    CREDIT_NOTE: ['CREDIT_NOTE', 'ACCOUNTING_CREDIT_NOTE'], DEBIT_NOTE: ['DEBIT_NOTE', 'ACCOUNTING_DEBIT_NOTE'],
    SALES_ORDER: ['SALES_ORDER', 'ACCOUNTING_SALES_ORDER'], PURCHASE_ORDER: ['PURCHASE_ORDER', 'ACCOUNTING_PURCHASE_ORDER'],
    DELIVERY_CHALLAN: ['DELIVERY_CHALLAN', 'ACCOUNTING_DELIVERY_CHALLAN'], STOCK_TRANSFER: ['STOCK_TRANSFER', 'ACCOUNTING_STOCK_TRANSFER'],
  };
  const limit = q.limit ?? 50;
  const matchingRecords = q.q ? await auditReferences(req, { query: q.q, app: q.app }, scope.branchIds) : [];

  // The reporting UI uses complete Indian calendar days. Preserve UTC
  // for existing document queries that do not request a report.
  const zone = q.report ? '+05:30' : 'Z';
  const end = q.to ? new Date(q.to + 'T23:59:59.999' + zone) : null;
  const createdAt = {
    gte: q.from ? new Date(q.from + 'T00:00:00' + zone) : undefined,
    lte: end && end < asOf ? end : asOf,
  };

  const where = {
    accountId,
    orgId,
    branchId: { in: scope.logBranches },
    ...(q.entity ? { entity: q.documentOnly ? { in: documentEntities[q.entity] || [q.entity] } : q.entity } : {}),
    ...(q.entityId ? { entityId: q.entityId } : {}),
    ...(q.action ? { action: q.action } : {}),
    ...(q.userId ? { createdByUserId: q.userId } : {}),
    createdAt,
    ...(q.app ? APP_WHERE[q.app] : {}),
    ...(q.q ? { AND: [{ OR: [
      { message: { contains: q.q, mode: 'insensitive' as const } },
      { entityId: { equals: q.q, mode: 'insensitive' as const } },
      { AND: [
        { entity: { in: ['Branch', 'Role', 'CreditNote', 'CREDIT_NOTE', 'ACCOUNTING_CREDIT_NOTE', 'Payment', 'PAYMENT', 'ACCOUNTING_PAYMENT', 'PAYROLL_LOAN', 'PAYROLL_RUN', 'INVOICE'] } },
        { metadata: { contains: q.q, mode: 'insensitive' as const } },
      ] },
      ...['name', 'branchName', 'branchCode', 'number', 'title'].flatMap((field) => ['from', 'to'].map((side) => ({ changes: { path: [field, side], string_contains: q.q } }))),
      ...matchingRecords.map((ref) => ({ entityId: ref.id, entity: { in: ref.entities } })),
    ] }] } : {}),
  };

  if (q.cursor && !await platformPrisma.auditLog.findFirst({ where: { ...where, id: q.cursor }, select: { id: true } })) {
    return res.status(409).json({ error: 'The report changed. Refresh to view current results.' });
  }
  // Count the full filtered set once. Older clients still read just a page.
  const groups = q.report === 'summary' ? await platformPrisma.auditLog.groupBy({
    by: ['entity', 'action'], where, _count: { _all: true },
  }) : undefined;
  const totals = groups?.map(g => ({ entity: g.entity, app: sourceApp(g.entity), action: g.action, count: g._count._all }));
  const rows = await platformPrisma.auditLog.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  /* Who acted: a CLOR user, or an employee in the employee app (`portal:<id>`), the leave rule (`system`), an API client (`api:<id>`). */
  const ids = [...new Set(rows.map((r) => r.createdByUserId))];
  const users = new Map((await platformPrisma.user.findMany({ where: { id: { in: ids.filter((i) => !i.includes(':') && i !== 'system') } }, select: { id: true, fullName: true, email: true } })).map((u) => [u.id, u]));
  const staffIds = ids.filter((i) => i.startsWith('portal:')).map((i) => i.slice(7));
  const staff = new Map(staffIds.length ? (await peoplePrisma.employee.findMany({ where: { orgId: req.tenant!.orgId, id: { in: staffIds } }, select: { id: true, name: true } })).map((e) => [`portal:${e.id}`, e.name]) : []);
  const actor = (id: string) => {
    const u = users.get(id);
    if (u) return { id: u.id, name: u.fullName, email: u.email };
    if (staff.has(id)) return { id, name: `${staff.get(id)} (employee app)`, email: null };
    if (id === 'system') return { id, name: 'Automatic', email: null };
    if (id.startsWith('api:')) return { id, name: 'API', email: null };
    return null;
  };

  const page = rows.slice(0, limit);
  const references = await auditReferences(req, { entries: page }, scope.branchIds);
  const referenceOf = new Map(references.flatMap(({ entities, id, label }) => entities.map((entity) => [`${entity}:${id}`, label])));
  const parsed = page.map((r) => {
    try {
      return r.metadata ? JSON.parse(r.metadata) : null;
    } catch {
      // A row whose metadata will not parse still says who did what and when,
      // and those are the parts an auditor asks about.
      return null;
    }
  });
  /*
   * The reason typed for leaving (SPEC 3.5): rows written before the log stopped storing it are masked here, for
   * anyone the reason is kept from (the log is append-only, so they are never changed). HR, the owner and admins
   * read them as written; others by the same rule as everywhere (companyChoices.ts leavingReasonFilter).
   */
  const leavings = page.map((r, i) => leavingInAudit({ entity: r.entity, entityId: r.entityId, metadata: parsed[i] }));
  const subjectIds = [...new Set(leavings.map((l) => l?.employeeId).filter(Boolean) as string[])];
  const subjects = new Map(subjectIds.length ? (await peoplePrisma.employee.findMany({ where: { orgId, id: { in: subjectIds } }, select: { id: true, userId: true, dateOfLeaving: true } })).map((e) => [e.id, e]) : []);
  const shows = leavings.some(Boolean) ? await leavingReasonFilter(req, [...subjects.values()]) : () => true;
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({
    ...(q.report ? { accountId, orgId, viewerId: req.auth!.userId, branchIds: scope.branchIds, includesCompany: scope.includesCompany,
      branches: q.report === 'summary' ? scope.branches : undefined, canExport: scope.canExport,
      asOf, totals, total: totals?.reduce((sum, group) => sum + group.count, 0) } : {}),
    entries: page.map((r, i) => {
      const leaving = leavings[i];
      const subject = leaving?.employeeId ? subjects.get(leaving.employeeId) : undefined;
      /* A person no longer on file (anonymised): only a reader who sees every reason reads it as written. */
      const metadata = leaving && !shows(subject ?? { id: leaving.employeeId || '' }) ? leaving.masked : parsed[i];
      const actorType = r.entity === 'SupportGrant' ? metadata?.actorType || (['APPROVED', 'REFUSED'].includes(r.action) || (r.action === 'ENDED' && r.message === 'Ended CLOR support access') ? 'Customer' : 'CLOR support') : null;
      return {
        id: r.id,
        branchId: r.branchId,
        entity: r.entity,
        app: sourceApp(r.entity),
        entityId: r.entityId,
        reference: referenceOf.get(`${r.entity}:${r.entityId}`) || null,
        actorType,
        action: r.action,
        message: r.entity === 'PEOPLE_DATA_REQUEST' && r.action === 'RESOLVE' && r.message === 'Raised a data request'
          ? ({ REJECTED: 'Declined a data request', RESOLVED: 'Completed a data request' } as Record<string, string>)[String(metadata?.body?.status || '').toUpperCase()] || 'Decided a data request'
          : r.message || '',
        metadata,
        /* Before and after values, { field: { from, to } }, masked when written (auditMutations.ts EDIT_LOG). */
        changes: r.changes ?? null,
        at: r.createdAt,
        by: actor(r.createdByUserId),
      };
    }),
    nextCursor: rows.length > limit ? page[page.length - 1]?.id || null : null,
  });
});

/** What the filters can offer, taken from the rows that actually exist. */
auditRouter.get('/orgs/:orgId/audit/facets', AUDIT_VIEW, async (req, res) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    return otherCompany(res);
  }
  const { accountId, orgId } = req.tenant!;
  /*
   * groupBy rather than findMany with `distinct`.
   *
   * The trail only grows, and a distinct read of it is a read of all of it —
   * the filter dropdown would get slower every month and eventually be the
   * heaviest query on the screen. A group-by is answered by the database
   * rather than by fetching rows and reducing them here.
   */
  const { app, branchId } = querySchema.pick({ app: true, branchId: true }).parse(req.query);
  const scope = await auditScope(req, branchId);
  if (!scope) return res.status(403).json(noBranch);
  res.setHeader('Cache-Control', 'private, no-store');
  const where = { accountId, orgId, branchId: { in: scope.logBranches }, ...(app ? APP_WHERE[app] : {}) };
  const [entities, actions] = await Promise.all([
    platformPrisma.auditLog.groupBy({ by: ['entity'], where }),
    platformPrisma.auditLog.groupBy({ by: ['action'], where }),
  ]);
  res.json({
    entities: entities.map((e) => e.entity).sort(),
    actions: actions.map((a) => a.action).sort(),
  });
});

export default auditRouter;
