import type { DbClient } from '../utils/dbClient.js';
import { SETUP_CASH_BANK_CODES } from './ledger.js';
import { isPosTender, POS_TENDERS, TENDER_CONTROL_KIND, type PosTender } from './receiptAccounts.js';

type Scope = { orgId: string; branchId: string };

// Built-in keys stay CASH/UPI/CARD. A named mapping uses TYPE:Name in the
// same branch-unique key. Only its opaque row id is sent at checkout.
export function parseOption(key: string) {
  const split = key.indexOf(':');
  const tender = key.slice(0, split);
  if (split < 1 || !isPosTender(tender) || !key.slice(split + 1)) return null;
  return { tender, name: key.slice(split + 1) };
}

export const optionLedger = { id: true, orgId: true, accountType: true, code: true, name: true, controlKind: true, branchId: true, isActive: true } as const;

export function usableLedger(scope: Scope, tender: PosTender, account: {
  orgId: string; accountType: string; code: string; controlKind: string | null; branchId: string | null; isActive: boolean;
}) {
  return account.accountType === 'ASSET' && account.isActive && account.orgId === scope.orgId &&
    (account.branchId === null || account.branchId === scope.branchId) &&
    account.controlKind === TENDER_CONTROL_KIND[tender] && !SETUP_CASH_BANK_CODES.includes(account.code);
}

export async function paymentOptionsFor(db: DbClient, { orgId, branchId }: Scope) {
  const rows = await db.posTenderAccount.findMany({
    where: { orgId, branchId, tender: { contains: ':' } },
    select: { id: true, enabled: true, tender: true, ledgerAccount: { select: optionLedger } },
    orderBy: { tender: 'asc' },
  });
  return rows.flatMap(row => {
    const option = parseOption(row.tender);
    if (!option) return [];
    const active = usableLedger({ orgId, branchId }, option.tender, row.ledgerAccount);
    return [{ ...option, id: row.id, enabled: row.enabled, ledgerAccountId: active ? row.ledgerAccount.id : null }];
  });
}

type Effective = {
  status: 'DIRECT' | 'UNCONFIGURED';
  enabled: boolean;
  ledgerAccountId: string | null;
  ledgerName: string | null;
  ledgerCode: string | null;
  /** What this tender needs, so a picker can offer only those. */
  controlKind: 'CASH' | 'BANK';
};

/**
 * What each tender resolves to for one branch.
 *
 * There are two answers, not three. A mapping exists and is usable, or the
 * tender is unconfigured — nothing is inherited from anywhere. A row whose
 * account has since been deactivated, moved to another branch or deleted
 * reports UNCONFIGURED rather than a broken account, because a checkout asking
 * "can I take cash?" needs a usable answer, not a stale one.
 */
export async function effectiveFor(db: DbClient, { orgId, branchId }: Scope): Promise<Record<PosTender, Effective>> {
  const rows = await db.posTenderAccount.findMany({
    where: { orgId, branchId, tender: { in: [...POS_TENDERS] } },
    select: { tender: true, enabled: true, ledgerAccount: { select: optionLedger } },
  });
  const byTender = new Map(rows.map(r => [r.tender, r]));

  const out = {} as Record<PosTender, Effective>;
  for (const tender of POS_TENDERS) {
    const row = byTender.get(tender);
    const acc = row?.ledgerAccount;
    const usable = acc && usableLedger({ orgId, branchId }, tender, acc);

    out[tender] = usable
      ? {
          status: 'DIRECT', enabled: row!.enabled,
          ledgerAccountId: acc!.id,
          ledgerName: acc!.name,
          ledgerCode: acc!.code,
          controlKind: TENDER_CONTROL_KIND[tender],
        }
      : { status: 'UNCONFIGURED', enabled: false, ledgerAccountId: null, ledgerName: null, ledgerCode: null, controlKind: TENDER_CONTROL_KIND[tender] };
  }
  return out;
}
