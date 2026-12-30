import { describe, expect, it } from 'vitest';
import { formatPartyCode, isValidPartyCode, nextPartyCode } from './masterCodes';

describe('custom party codes', () => {
  it('uses a company format and skips numbers already allotted in that company', () => {
    const company = { id: 2, profile: { partyCodeSettings: { customer: { prefix: 'CUS', suffix: 'A', digits: 4, nextNumber: 12 } } } };
    expect(nextPartyCode([{ companyId: 1, code: 'CUS-0012-A' }], company, 'customer')).toBe('CUS-0012-A');
    expect(nextPartyCode([{ companyId: 2, code: 'CUS-0012-A' }], company, 'customer')).toBe('CUS-0013-A');
  });

  it('allows at most ten numeric digits in a manually entered code', () => {
    expect(isValidPartyCode('C-1234567890-X')).toBe(true);
    expect(isValidPartyCode('C-12345678901-X')).toBe(false);
    expect(isValidPartyCode('C 123')).toBe(false);
  });

  it('keeps the remaining order when reading older settings', () => {
    const format = { prefix: 'CUST', suffix: 'X', separator: '-', digits: 5, includeBranchCode: true, includeYear: true, componentOrder: ['branch', 'suffix', 'year', 'sequence', 'prefix'] };
    expect(formatPartyCode(format, 7)).toBe('X-00007-CUST');
    expect(formatPartyCode({ ...format, suffix: '' }, 7)).toBe('00007-CUST');
  });
});
