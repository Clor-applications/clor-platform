import { OUTSIDE_APPS, coversApp } from '../services/outsideAccess.js';
import type { Request, Response, NextFunction } from 'express';
import { PermissionAction, type PermissionAction as PermissionActionType } from '../constants/enums.js';
import { resolveAccess, resolveGrantAccess } from '../services/access.js';
import { appStanding } from '../services/subscriptions.js';
import { appByCode } from '../constants/appCatalog.js';
import { pluginByCode, pluginForModule } from '../constants/pluginCatalog.js';
import { CHOOSE_COMPANY_TEXT, NO_ROLE_TEXT, ROLE_DOES_NOT_ALLOW_TEXT, SIGNED_OUT_TEXT } from '../utils/companyWords.js';

// DB-stored RBAC:
// - UserRoleAssignment can be org-wide (branchId null) or branch-scoped
// - RolePermission stores Permission rows (module/subModule/action)

declare module 'express-serve-static-core' {
  interface Request {
    permissions?: Set<string>;
    permissionLevels?: Map<string, number>;
    /** Whether the caller holds an ADMIN-type role in this org and branch. */
    isAdmin?: boolean;
    /** Reads of documents are limited to rows the caller created. */
    ownDocumentsOnly?: boolean;
  }
}

function permString(module: string, subModule: string | null, action: PermissionActionType): string {
  return `${module}::${subModule || ''}::${action}`;
}

export type Refusal = { status: number; body: Record<string, unknown> };

const ACCOUNTING_MODULES = new Set(['SALES', 'PURCHASE', 'INVENTORY', 'ACCOUNTING', 'CASHBANK', 'EXPENSES', 'MASTERS']);

/**
 * The app(s) a permission module belongs to — any one of them paid for opens
 * it (A-14). SETTINGS and REPORTS are the company's.
 *
 * People includes everything Attendance does, so People opens ATTENDANCE.
 * Attendance, sold alone to small companies, opens only the part of People it
 * needs (owner, 12 Nov 2026): the employee record and structure, documents,
 * announcements, and the requests and approvals that carry leave and
 * regularisation. Hiring, performance, learning, lifecycle, expenses, policies,
 * privacy, private cases and the rest are People's alone (platform audit,
 * 11 Nov 2026: an Attendance subscription opened every People permission).
 */
export const ATTENDANCE_OPENS_PEOPLE = new Set(['Employees', 'Org Structure', 'Documents', 'Announcements', 'Requests', 'Approvals']);
// Statement readers need the same Books entitlement as ledger readers.
const BOOKS_STATEMENTS = new Set(['Trial Balance', 'Profit & Loss', 'Balance Sheet']);
const MODULE_APPS: Record<string, string[]> = {
  PAYROLL: ['payroll'],
  ATTENDANCE: ['attendance', 'people'],
};
export const appsForModule = (m: string, subModule?: string | null): string[] | null => {
  if (ACCOUNTING_MODULES.has(m) || (m === 'REPORTS' && BOOKS_STATEMENTS.has(subModule ?? ''))) return ['accounting'];
  /* A plugin's module opens with the plugin; whether the plugin has an app beside it is services/subscriptions.ts's question. */
  const plugin = pluginForModule(m);
  if (plugin) return [plugin.code];
  if (m === 'PEOPLE') return ATTENDANCE_OPENS_PEOPLE.has(String(subModule || '')) ? ['people', 'attendance'] : ['people'];
  return MODULE_APPS[m] || null;
};

/** Refuses a person from another account an app their engagement leaves out. For handlers that decide by role rather than permission, too. */
export function outsideAppRefusal(req: Request, apps: string[] | null): Refusal | null {
  if (!apps || coversApp(req.tenant?.outsideApps, apps)) return null;
  return { status: 403, body: { error: `This company has not given you access to ${appByCode(apps[0])?.name || apps[0]}. Ask the company to add it to your access.`, app: apps[0], code: 'APP_NOT_IN_ENGAGEMENT' } };
}

/**
 * Somebody let into some of the company's apps cannot reach the rest through
 * its settings: who has access, the keys other systems use, and the copy of
 * everything the company holds each span every app.
 */
function outsideSettingsRefusal(req: Request, m: string, sm: string, action: PermissionActionType): Refusal | null {
  const apps = req.tenant?.outsideApps;
  if (m !== 'SETTINGS' || !apps || OUTSIDE_APPS.every((a) => apps.includes(a))) return null;
  const spans = sm === 'Company data' || sm === 'Credentials' || ((sm === 'Users' || sm === 'Roles') && action !== PermissionAction.VIEW);
  if (!spans) return null;
  return { status: 403, body: { error: 'Your access covers only some of this company’s apps, so an administrator of the company does this.', code: 'own_access' } };
}

/**
 * Decides one permission for this request, and records the caller's effective
 * access on it either way.
 *
 * `requirePermission` is this as route middleware. A handler that only learns
 * which permission applies once it has read the request — a payment's
 * direction decides between Receipts and Payments — calls it directly.
 * Returns null when allowed, or the refusal to send.
 */
export async function authorize(
  req: Request,
  module: string,
  action: PermissionActionType,
  subModule?: string
): Promise<Refusal | null> {
  const m = String(module || '').trim();
  const sm = String(subModule || '').trim();
  /*
   * The account comes from the tenant context, not from the token.
   *
   * `req.tenant.accountId` is the account that owns the organisation being
   * worked in, established by the membership that authorised the request.
   * `req.auth.accountId` is where the person signed up, which for anyone
   * invited into somebody else's company is a different account entirely —
   * so roles were being looked for in the visitor's own account and never
   * found, and a correctly invited user with a correctly assigned role was
   * told "No roles assigned".
   *
   * For a person working in their own company the two are equal, which is
   * why this was invisible until invitations crossed an account.
   */
  const accountId = String(req.tenant?.accountId || '').trim();
  const userId = String(req.auth?.userId || '').trim();
  const orgId = String(req.tenant?.orgId || '').trim();
  const branchId = String(req.tenant?.branchId || '').trim();

  if (!accountId || !userId) return { status: 401, body: { error: SIGNED_OUT_TEXT } };
  if (!orgId || !branchId) return { status: 400, body: { error: CHOOSE_COMPANY_TEXT } };

  /*
   * A role says what a user may do inside an app; it must never grant the app
   * itself. Accounting historically relied only on RBAC while People,
   * Attendance and Payroll had explicit subscription guards. That allowed an
   * account whose subscription removed Accounting to keep calling its APIs
   * directly. Put the commercial ceiling in the common authorization path so
   * shell visibility and direct API access reach the same answer.
   */
  const apps = appsForModule(m, sm);
  if (apps) {
    /*
     * Three answers, not two. An app the account never bought is refused
     * outright. An app it owns whose trial ran out (or whose payment is
     * overdue) is read-only: the data is the customer's, so reading goes on
     * and every change is refused with the reason in plain words (roadmap
     * item 7: a trial blocks nothing until it ends, then the account reads).
     */
    let usable = false;
    let lapsed: string | null = null;
    for (const app of apps) {
      const standing = await appStanding(accountId, app);
      if (standing.state === 'entitled') {
        usable = true;
        break;
      }
      if (standing.state === 'lapsed') lapsed = standing.reason;
    }
    if (!usable && lapsed && action === PermissionAction.VIEW) usable = true;
    if (!usable) {
      if (lapsed) return { status: 402, body: { error: lapsed, app: apps[0], code: 'SUBSCRIPTION_LAPSED' } };
      return {
        status: 402,
        body: { error: `${appByCode(apps[0])?.name || pluginByCode(apps[0])?.name || apps[0]} is not on this account’s subscription. An owner can add it under Admin center → Billing.`, app: apps[0], code: 'APP_NOT_SUBSCRIBED' },
      };
    }
  }
  /* GAP-006: and, for a person from another account, only what the company let them use. */
  const outside = outsideAppRefusal(req, apps ?? (m === 'REPORTS' ? ['accounting'] : null)) || outsideSettingsRefusal(req, m, sm, action);
  if (outside) return outside;

  // Effective access resolves direct role assignments AND role profiles.
  /* CLOR staff on a support grant act with the company's administrator roles, narrowed by supportGrantLimits. */
  /* A role held at the warehouse being worked in adds to the branch roles (req.tenant.warehouseId is set only for a warehouse the caller may use, in this branch). */
  const access = req.tenant?.supportGrant
    ? await resolveGrantAccess(accountId, orgId)
    : await resolveAccess(accountId, orgId, userId, branchId, req.tenant?.warehouseId);

  /*
   * No roles is no access — for the company's creator too.
   *
   * This used to create an Owner role and assign it whenever the creator
   * arrived with none. Company setup has created that role since long before
   * this was written, so it only ever fired for somebody whose roles had been
   * taken away — and once administrators could hand over and step down, that
   * meant a creator another administrator had removed became Owner again on
   * their next click. A company left with no administrator at all is repaired
   * by scripts/backfillOwnerPermissions.ts, which every deploy runs, not here.
   */
  if (access.roleIds.length === 0) return { status: 403, body: { error: NO_ROLE_TEXT } };

  const allowed = access.permissions;
  req.permissions = allowed;
  req.permissionLevels = access.levels;
  req.isAdmin = access.isAdmin;
  req.ownDocumentsOnly = access.ownDocumentsOnly;

  const want = permString(m, sm || null, action);
  if (!allowed.has(want)) {
    /*
     * A denial is a denial.
     *
     * This used to repair itself: a creator who hit a permission their Owner
     * role did not carry had it created, granted and assigned, and the
     * request went through. Authorisation was writing to the permission
     * tables while deciding whether to authorise — so a refused request could
     * change security configuration, and effective access depended on which
     * endpoints somebody happened to visit first.
     *
     * New orgs are seeded with the whole catalogue at setup, and
     * `scripts/backfillOwnerPermissions.ts` tops up the ones created before
     * that. Neither happens here, while a request is being decided.
     */
    return { status: 403, body: { error: ROLE_DOES_NOT_ALLOW_TEXT, permission: { module: m, subModule: sm || null, action } } };
  }

  return null;
}

/**
 * Allowed when any one of these permissions is held — for a route several
 * screens share, like the payment modes a receipt, a bill payment and an
 * expense all offer (A-22). Refused with the first refusal that is not a plain
 * "permission denied" (an app not bought, no roles), else with the whole list.
 */
export async function authorizeAny(req: Request, options: Array<[string, PermissionActionType, string?]>): Promise<Refusal | null> {
  let other: Refusal | null = null;
  for (const [m, a, sm] of options) {
    const refusal = await authorize(req, m, a, sm);
    if (!refusal) return null;
    if (refusal.status !== 403 || !refusal.body.permission) other ??= refusal;
  }
  return (
    other || {
      status: 403,
      body: { error: ROLE_DOES_NOT_ALLOW_TEXT, anyOf: options.map(([module, action, subModule]) => ({ module, subModule: subModule || null, action })) },
    }
  );
}

export function requireAnyPermission(...options: Array<[string, PermissionActionType, string?]>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const refusal = await authorizeAny(req, options);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    next();
  };
}

export function requirePermission(module: string, action: PermissionActionType, subModule?: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const refusal = await authorize(req, module, action, subModule);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    next();
  };
}
