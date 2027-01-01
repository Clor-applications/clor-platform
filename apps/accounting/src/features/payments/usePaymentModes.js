import { useEffect, useEffectEvent, useMemo, useState } from 'react';

import { listPaymentModes } from '@ui/api/payments';

import { cashBankIndex } from '../cashBank/transactions';

/**
 * Loads the cash and bank ledgers a payment may be made through.
 *
 * Requirement 14: the Mode field is these accounts, not a hardcoded
 * Cash/Bank/UPI/Card list. A user who created "HDFC Current A/c" picks that,
 * and the receipt debits that exact ledger.
 *
 * Failure is reported rather than swallowed: with no modes the form cannot
 * post to the ledger, and a silently empty dropdown reads as "no accounts
 * configured" when the truth may be an expired session.
 */
export default function usePaymentModes(db = null, companyId = null) {
  const [modes, setModes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const localModes = useMemo(() => {
    if (!db || companyId === null || companyId === undefined) return [];
    const groups = new Map(
      (Array.isArray(db.accountGroups) ? db.accountGroups : []).map((group) => [String(group.id), group])
    );
    const isCash = (account) => {
      let group = groups.get(String(account?.groupId || '')) || null;
      const seen = new Set();
      while (group && !seen.has(String(group.id))) {
        seen.add(String(group.id));
        const name = String(group.name || '').trim().toLowerCase();
        if (['cash', 'cash-in-hand', 'cash in hand'].includes(name)) return true;
        const parent = group.parentGroupId;
        if (parent === null || parent === undefined || parent === '') break;
        group = groups.get(String(parent)) || null;
      }
      return false;
    };
    return cashBankIndex(db, companyId).accounts.map((account) => ({
      id: String(account.serverLedgerAccountId || account.backendLedgerId || account.id),
      localId: account.id,
      code: String(account.code || '').trim(),
      name: String(account.name || '').trim(),
      controlKind: isCash(account) ? 'CASH' : 'BANK',
    }));
  }, [db, companyId]);

  // Reload on changes to the account values, even if the caller rebuilds db on every render.
  const modesKey = JSON.stringify(localModes);
  const readLocalModes = useEffectEvent(() => localModes);
  const orgId = String(localStorage.getItem('activeOrgId') || '');
  const branchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '');
  useEffect(() => {
    let cancelled = false;
    let requestTimer;

    // Only expose accounts with verified server posting IDs.
    setModes([]);
    setLoading(true);
    setError('');

    (async () => {
      try {
        const rows = await Promise.race([
          listPaymentModes(),
          new Promise((_, reject) => { requestTimer = setTimeout(() => reject(new Error('Cash and bank accounts could not be loaded. Please retry.')), 15000); }),
        ]);
        clearTimeout(requestTimer);
        if (!cancelled) {
          const serverModes = Array.isArray(rows) ? rows : [];
          const merged = [];

          setModes(serverModes);
          setLoading(false);

          /* Chart of Accounts owns the visible identity. The API contributes
             the posting id and backend metadata, but it must not invent a
             display code for a ledger whose chart row deliberately has none
             (the default Cash ledger is the common case). */
          for (const local of readLocalModes()) {
            const byId = serverModes.find((row) => String(row?.id || '') === String(local.id));
            const byName = serverModes.find(
              (row) => String(row?.name || '').trim().toLowerCase() === String(local.name || '').trim().toLowerCase()
            );
            let server = byId || byName || null;

            // Opening a selector never creates or mutates a ledger.
            if (!server) continue;
            if (cancelled) return;
            if (!server?.id) continue;
            merged.push({
              ...server,
              ...local,
              id: String(server.id),
              code: String(local.code || '').trim(),
              name: String(local.name || '').trim(),
              controlKind: server.controlKind,
            });
          }
          const linkedIds = new Set(merged.map((row) => String(row.id)));
          setModes([...merged, ...serverModes.filter((row) => !linkedIds.has(String(row.id)))]);
          setError('');
        }
      } catch (e) {
        if (!cancelled) {
          setModes([]);
          setError(String(e?.message || 'Unable to load cash and bank accounts.'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(requestTimer);
    };
  }, [modesKey, orgId, branchId, reloadKey]);

  return { modes, loading, error, retry: () => setReloadKey((key) => key + 1) };
}

/** "1200 · HDFC Current A/c" — code first, because that is how ledgers are read. */
export const modeLabel = (mode) => [String(mode?.code || '').trim(), String(mode?.name || '').trim()].filter(Boolean).join(' · ');
