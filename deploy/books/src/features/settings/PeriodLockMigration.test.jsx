import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import PeriodLockSettings from './PeriodLockSettings';
import { migratePeriodLocks } from '../../data/migratePeriodLocks';
import { blockIfClosed } from '../../utils/bookClose';
import { moduleLockMessage } from '../../utils/periodLock';

vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => true, loading: false }) }));
vi.mock('../../api/purchaseDocs', () => ({ hasApiSession: () => false }));
vi.mock('../../components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

describe('Period Lock settings', () => {
  it('stores a manual date, enforces it inclusively, and allows explicit unlocking', () => {
    let db = {};
    const setDb = update => { db = update(db); };
    render(<PeriodLockSettings db={db} setDb={setDb} currentCompany={{ id: 1 }} />);
    const row = within(screen.getByText('Sales').closest('tr'));
    expect(row.queryByRole('combobox')).toBeNull();
    expect(row.queryByRole('spinbutton')).toBeNull();
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const date = row.getByLabelText('Sales lock through');
    fireEvent.change(date, { target: { value: '2026-11-30' } });
    expect(row.getByText('Pending save')).toBeInTheDocument();
    expect(moduleLockMessage(db, 1, 'sales', '2026-11-30')).toBeNull();
    save();
    expect(row.getByText('Locked')).toBeInTheDocument();
    expect(db.periodLockPolicies[0].policy.modules.sales).toEqual({
      enabled: true, manualThrough: '2026-11-30', exemptUserIds: [],
    });
    expect(moduleLockMessage(db, 1, 'sales', '2026-11-30')).toContain('locked');
    expect(moduleLockMessage(db, 1, 'sales', '2026-12-01')).toBeNull();
    expect(moduleLockMessage(db, 2, 'sales', '2026-11-30')).toBeNull();
    fireEvent.change(date, { target: { value: '2026-12-10' } });
    save();
    expect(moduleLockMessage(db, 1, 'sales', '2026-12-10')).toContain('locked');
    fireEvent.click(row.getByText('Unlock'));
    save();
    expect(moduleLockMessage(db, 1, 'sales', '2026-12-10')).toBeNull();
  });

  it('converts cached cutoffs once and retains exceptions', () => {
    const sales = { enabled: true, mode: 'AUTO', autoDays: 2, manualThrough: '', exemptUserIds: ['u'] };
    const old = [{ companyId: 1, policy: { enabled: true, modules: { sales } } }];
    const rows = migratePeriodLocks(old, new Date(2026, 11, 2));
    expect(rows[0].policy.modules.sales).toEqual({ enabled: true, manualThrough: '2026-10-31', exemptUserIds: ['u'] });
    expect(migratePeriodLocks(rows, new Date(2027, 2, 10))).toEqual(rows);
    expect(migratePeriodLocks(old, new Date(2026, 11, 3))[0].policy.modules.sales.manualThrough).toBe('2026-11-30');
  });
});

describe('document date checks', () => {
  it.each([
    ['sales', 'invoice'], ['sales', 'credit note'], ['sales', 'sales order'], ['sales', 'quotation'],
    ['sales', 'delivery challan'], ['sales', 'POS sale'], ['purchases', 'bill'], ['purchases', 'purchase order'],
    ['purchases', 'purchase return'], ['expenses', 'expense'], ['cashBank', 'receipt'], ['cashBank', 'payment'],
    ['cashBank', 'contra entry'], ['inventory', 'stock transfer'], ['inventory', 'inventory journal'],
    ['inventory', 'stock adjustment'], ['journal', 'journal entry'],
  ])('checks the %s rule for a %s', (key, document) => {
    const rule = { enabled: true, manualThrough: '2026-11-30', exemptUserIds: ['allowed'] };
    const policy = { enabled: true, modules: { [key]: rule } };
    const db = { periodLockPolicies: [{ companyId: 'org-a', policy }] };
    expect(blockIfClosed(db, 'org-a', '2026-11-30', document)).toContain('locked');
    expect(blockIfClosed(db, 'org-a', '2026-12-01', document)).toBeNull();
    expect(blockIfClosed(db, 'org-b', '2026-11-30', document)).toBeNull();
    expect(moduleLockMessage(db, 'org-a', key, '2026-11-30', 'allowed')).toBeNull();
    expect(blockIfClosed(db, 'org-a', '2026-11-30', key === 'sales' ? 'bill' : 'invoice')).toBeNull();
  });
});
