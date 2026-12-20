import { describe, expect, it } from 'vitest';
import { initEmptyDB, normalizeDB } from './db';

const company = { id: 7, name: 'Journal test' };
const tax = { id: 3, companyId: 7, type: 'Liability', code: '2050', name: 'TDS Payable', serverLedgerAccountId: 'tax' };
const legacy = { id: 4, companyId: 7, type: 'Liability', code: '2050', name: 'Outstanding Expenses', isSystem: true };
const chart = rows => normalizeDB({ ...initEmptyDB(), companies: [company], chartOfAccounts: rows }).chartOfAccounts;

describe('journal liability codes', () => {
  it('keeps Outstanding Expenses distinct when TDS Payable already occupies code 2050', () => {
    const accounts = chart([tax]);
    expect(accounts.find(row => row.name === 'Outstanding Expenses')).toMatchObject({ code: '' });
    expect(accounts.filter(row => row.code === '2050').map(row => row.name)).toEqual(['TDS Payable']);
  });

  it('removes the legacy placeholder without changing IDs or a server-confirmed code', () => {
    const migrated = chart([tax, legacy]);
    expect(migrated.find(row => row.id === 4)).toMatchObject({ name: legacy.name, code: '' });
    expect(chart([{ ...legacy, serverLedgerAccountId: 'confirmed' }]).find(row => row.id === 4).code).toBe('2050');
    expect(chart([tax, { ...legacy, code: '1907', backendLedgerId: 'outstanding' }]).find(row => row.id === 4).code).toBe('1907');
  });
});
