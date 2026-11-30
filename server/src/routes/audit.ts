import { Router } from 'express';
import { z } from 'zod';

import { prisma } from '../utils/prisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { peoplePrisma } from '../utils/peoplePrisma.js';
import { leavingInAudit } from '../middleware/auditMutations.js';
import { leavingReasonFilter } from '../services/people/companyChoices.js';
import { otherCompany } from '../utils/companyWords.js';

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
auditRouter.use(requireAuth, requireTenantContext);

const AUDIT_VIEW = requirePermission('SETTINGS', PermissionAction.VIEW, 'Audit trail');

const querySchema = z.object({
  entity: z.string().max(40).optional(),
  entityId: z.string().max(60).optional(),
  documentOnly: z.enum(['true']).optional(),
  action: z.string().max(40).optional(),
  userId: z.string().max(60).optional(),
  /** ISO dates, inclusive. `to` covers the whole day, not midnight. */
  from: z.string().max(30).optional(),
  to: z.string().max(30).optional(),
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
  app: z.enum(['attendance', 'payroll', 'company', 'accounting']).optional(),
});

/* Time & Leave writes its decisions by record name (leave.ts leaveAudit, the attendance services); without them here a self-approval or a reopen showed under Accounting. */
export const PEOPLE_NAMED = ['Employee', 'PeopleRecord', 'LeaveSettings', 'LeaveAdjustment', 'LeaveAllocation', 'LeaveRequest', 'LeaveType', 'LeaveYearEnd', 'AttendanceRequest', 'AttendanceSettings', 'OvertimeRequest', 'DevicePunch', 'HolidayPick', 'ApprovalStandIn', 'WorkingWeek'];
const ATTENDANCE = [{ entity: { startsWith: 'ATTENDANCE_' } }, { entity: { startsWith: 'PEOPLE_' } }, { entity: { in: PEOPLE_NAMED } }];
const PAYROLL = [{ entity: { startsWith: 'PAYROLL_' } }];
const COMPANY = [{ entity: { in: ['Company', 'User', 'Role', 'UserPermission', 'Features', 'DataProtection', 'Branch', 'Subscription', 'Credential', 'ApprovalRule', 'SSO', 'Security', 'OutsideAccess'] } }];
const APP_WHERE: Record<string, Record<string, unknown>> = {
  attendance: { OR: ATTENDANCE },
  payroll: { OR: PAYROLL },
  company: { OR: COMPANY },
  accounting: { NOT: { OR: [...ATTENDANCE, ...PAYROLL, ...COMPANY] } },
};

auditRouter.get('/orgs/:orgId/audit', AUDIT_VIEW, async (req, res) => {
  if (String(req.params.orgId) !== req.tenant!.orgId) {
    return otherCompany(res);
  }
  const { accountId, orgId } = req.tenant!;
  const q = querySchema.parse(req.query);
  const documentEntities: Record<string, string[]> = {
    INVOICE: ['INVOICE', 'ACCOUNTING_INVOICE'], BILL: ['BILL', 'ACCOUNTING_BILL'],
    EXPENSE: ['EXPENSE', 'ACCOUNTING_EXPENSE'], JOURNAL: ['JOURNAL', 'ACCOUNTING_LEDGER'],
    PAYMENT: ['PAYMENT', 'ACCOUNTING_PAYMENT'], RECEIPT: ['RECEIPT', 'PAYMENT', 'ACCOUNTING_PAYMENT'],
    CREDIT_NOTE: ['CREDIT_NOTE', 'ACCOUNTING_CREDIT_NOTE'], DEBIT_NOTE: ['DEBIT_NOTE', 'ACCOUNTING_DEBIT_NOTE'],
    SALES_ORDER: ['SALES_ORDER', 'ACCOUNTING_SALES_ORDER'], PURCHASE_ORDER: ['PURCHASE_ORDER', 'ACCOUNTING_PURCHASE_ORDER'],
    DELIVERY_CHALLAN: ['DELIVERY_CHALLAN', 'ACCOUNTING_DELIVERY_CHALLAN'], STOCK_TRANSFER: ['STOCK_TRANSFER', 'ACCOUNTING_STOCK_TRANSFER'],
  };
  const limit = q.limit ?? 50;

  const createdAt: { gte?: Date; lte?: Date } = {};
  if (q.from) {
    const d = new Date(`${q.from}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) createdAt.gte = d;
  }
  if (q.to) {
    // The whole of the closing day. Without this, "to = today" returns nothing
    // that happened today, which reads as a missing entry rather than a filter.
    const d = new Date(`${q.to}T23:59:59.999Z`);
    if (!Number.isNaN(d.getTime())) createdAt.lte = d;
  }

  const where = {
    accountId,
    orgId,
    ...(q.documentOnly ? { branchId: { in: req.tenant!.allowedBranchIds } } : {}),
    ...(q.entity ? { entity: q.documentOnly ? { in: documentEntities[q.entity] || [q.entity] } : q.entity } : {}),
    ...(q.entityId ? { entityId: q.entityId } : {}),
    ...(q.action ? { action: q.action } : {}),
    ...(q.userId ? { createdByUserId: q.userId } : {}),
    ...(Object.keys(createdAt).length ? { createdAt } : {}),
    ...(q.q ? { message: { contains: q.q, mode: 'insensitive' as const } } : {}),
    ...(q.app ? APP_WHERE[q.app] : {}),
  };

  /*
   * One row more than asked for, to know whether there is another page without
   * a second count query over a table that only grows.
   */
  const rows = await platformPrisma.auditLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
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
  res.json({
    entries: page.map((r, i) => {
      const leaving = leavings[i];
      const subject = leaving?.employeeId ? subjects.get(leaving.employeeId) : undefined;
      /* A person no longer on file (anonymised): only a reader who sees every reason reads it as written. */
      const metadata = leaving && !shows(subject ?? { id: leaving.employeeId || '' }) ? leaving.masked : parsed[i];
      return {
        id: r.id,
        entity: r.entity,
        entityId: r.entityId,
        action: r.action,
        message: r.message || '',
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
  const app = querySchema.shape.app.safeParse(req.query.app).data;
  const where = { accountId, orgId, ...(app ? APP_WHERE[app] : {}) };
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
