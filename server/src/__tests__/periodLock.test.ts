import { describe, expect, it, vi } from 'vitest';
import { assertPeriodUnlocked, defaultPeriodLockPolicy, periodLockModuleForSource, periodLockThrough } from '../services/periodLock.js';
import { isFeatureEnabled } from '../services/features.js';

vi.mock('../services/features.js', () => ({ isFeatureEnabled: vi.fn().mockResolvedValue(true) }));

describe('organization period lock', () => {
  it('closes manual dates and keeps user exceptions', async () => {
    const policy = defaultPeriodLockPolicy();
    policy.enabled = true;
    policy.modules.sales = { enabled: true, manualThrough: '2026-10-15', exemptUserIds: ['exception-user'] };
    const db = { orgMaster: { findFirst: async () => ({ dataJson: JSON.stringify(policy) }) } };
    await expect(assertPeriodUnlocked({ accountId: 'a', orgId: 'o', userId: 'regular-user', module: 'sales', date: '2026-10-15', db })).rejects.toMatchObject({ status: 409 });
    await expect(assertPeriodUnlocked({ accountId: 'a', orgId: 'o', userId: 'exception-user', module: 'sales', date: '2026-10-15', db })).resolves.toBeUndefined();
    await expect(assertPeriodUnlocked({ accountId: 'a', orgId: 'o', userId: 'regular-user', module: 'purchases', date: '2026-10-15', db })).resolves.toBeUndefined();
  });

  it('keeps a fixed cutoff until it is updated or unlocked', () => {
    const policy = defaultPeriodLockPolicy();
    policy.enabled = true;
    const rule = policy.modules.cashBank;
    rule.enabled = true;
    expect(() => periodLockThrough(policy, 'cashBank')).toThrow('lock date');
    rule.manualThrough = '2026-09-30';
    expect(periodLockThrough(policy, 'cashBank')).toBe('2026-09-30');
    rule.manualThrough = '2026-10-21';
    expect(periodLockThrough(policy, 'cashBank')).toBe('2026-10-21');
    rule.enabled = false;
    expect(periodLockThrough(policy, 'cashBank')).toBe('');
  });

  it('maps transaction sources to modules', () => {
    expect(periodLockModuleForSource('CREDIT_NOTE')).toBe('sales');
    expect(periodLockModuleForSource('DEBIT_NOTE')).toBe('purchases');
    expect(periodLockModuleForSource('RECEIPT')).toBe('cashBank');
  });

  it('allows posting when the organization feature is off', async () => {
    vi.mocked(isFeatureEnabled).mockResolvedValueOnce(false);
    const db = { orgMaster: { findFirst: async () => { throw new Error('Policy should not load'); } } };
    await expect(assertPeriodUnlocked({ accountId: 'a', orgId: 'o', userId: 'u', module: 'sales', date: '2026-10-15', db })).resolves.toBeUndefined();
  });
});
