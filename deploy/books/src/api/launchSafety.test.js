import { afterEach, expect, it, vi } from 'vitest';
import { filingData, gstr3bSheet } from './gstSnapshot';
import { attemptKey, pendingAttempt, rememberAttempt, forgetAttempt } from './posCheckout';

afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); });

it('keeps only a scoped opaque reference across a reload, expires it and cannot clear a newer attempt', () => {
  const key = attemptKey('org', 'a');
  rememberAttempt(key, 'reference');
  expect(Object.keys(JSON.parse(sessionStorage.getItem(key))).sort()).toEqual(['expires', 'id']);
  expect(pendingAttempt(key)).toBe('reference');
  expect(pendingAttempt(attemptKey('org', 'b'))).toBeNull();
  rememberAttempt(key, 'next');
  forgetAttempt(key, 'reference');
  expect(pendingAttempt(key)).toBe('next');
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 86400001);
  expect(pendingAttempt(key)).toBeNull();
});

it('requires every GST source even for a zero period and rejects a workspace switch', async () => {
  localStorage.setItem('activeOrgId', 'org');
  const data = { invoices: [], originals: [], creditNotes: [], bills: [], expenses: [], debitNotes: [], items: [], customers: [], vendors: [], journalEntries: [], payments: [] };
  const counts = Object.fromEntries(Object.keys(data).map(k => [k, 0]));
  const snapshot = { complete: true, data, counts, gstin: 'GSTIN', orgId: 'org', period: '2026-12', kind: 'GSTR3B' };
  const api = vi.fn().mockResolvedValue(snapshot);
  const load = () => filingData(api, { profile: { backendCompanyId: 'org' } }, 'GSTIN', '122026', 'GSTR3B');
  expect(await load()).toEqual(data);
  api.mockResolvedValueOnce({ ...snapshot, data: { ...data, bills: undefined } });
  await expect(load()).rejects.toThrow(/Incomplete/);
  api.mockResolvedValueOnce({ ...snapshot, counts: { ...counts, invoices: 1 } });
  await expect(load()).rejects.toThrow(/Incomplete/);
  api.mockImplementationOnce(async () => { localStorage.setItem('activeBranchId', 'other'); return snapshot; });
  await expect(load()).rejects.toThrow(/scope changed/);
});

it('includes inward credits and interstate amounts in the 3B workbook', () => {
  const { rows } = gstr3bSheet({
    sup_details: { osup_det: { txval: 50 } },
    inter_sup: { unreg_details: [{ pos: '29', iamt: 9 }], comp_details: [], uin_details: [] },
    itc_elg: { itc_avl: [{ ty: 'OTH', camt: 4 }], itc_rev: [], itc_net: { camt: 4 }, itc_inelg: [] },
  });
  expect(rows).toContainEqual(expect.objectContaining({ section: '3.2', iamt: 9 }));
  expect(rows).toContainEqual(expect.objectContaining({ section: '4C', camt: 4 }));
});
