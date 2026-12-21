import { ACCOUNT_BILLING, accountRoleOf } from '../services/accountMembership.js';
import { authorize } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';

/**
 * CLOR's invoices are to the account, not to one of its companies. Seeing the
 * company profile of one company is not enough: it takes an owner,
 * administrator or billing administrator of the account as well.
 */
export const seesAccountInvoices = async (req: Parameters<typeof authorize>[0]) => {
  if (await authorize(req, 'SETTINGS', PermissionAction.VIEW, 'Company Profile')) return false;
  const role = await accountRoleOf(req.tenant!.accountId, req.auth!.userId);
  return Boolean(role && ACCOUNT_BILLING.includes(role));
};
