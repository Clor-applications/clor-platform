import { describe, it, expect } from 'vitest';

import { suggestRules, SUGGEST_SHARE } from '../services/payroll/switchSalaries.js';

/**
 * The rule suggestion of the salary step (plan U4, KTD7, AE3), on fixed sample
 * registers. Pure: no database. The part of the step most likely to be wrong.
 */

type P = { employeeId: string; name: string; code: string; gross: number; lines: Record<string, number> };
const person = (i: number, gross: number, lines: Record<string, number>): P => ({ employeeId: `e${i}`, name: `Person ${i}`, code: `E${i}`, gross, lines });
const EARN = [
  { code: 'BASIC', name: 'Basic' },
  { code: 'HRA', name: 'House rent allowance' },
  { code: 'SPECIAL', name: 'Special allowance' },
];

/* 200 people. Basic 40% of gross for 180, 35% for 20; HRA 50% of basic for all; special an unrelated amount for each. */
function register(): P[] {
  const out: P[] = [];
  for (let i = 0; i < 200; i++) {
    const gross = 30000 + i * 137;
    const basic = Math.round((gross * (i < 180 ? 40 : 35)) / 100);
    const hra = Math.round(basic * 0.5);
    out.push(person(i, gross, { BASIC: basic, HRA: hra, SPECIAL: 1000 + ((i * 7919) % 5000) }));
  }
  return out;
}

const of = (code: string, s: ReturnType<typeof suggestRules>) => s.find((x) => x.componentCode === code)!;

describe('salary step: suggested rules', () => {
  it('AE3: basic at 40% of gross for 180 of 200 suggests a 40% rule and names the 20 who differ', () => {
    const s = suggestRules(register(), EARN);
    const basic = of('BASIC', s);
    expect(basic.rule).toMatchObject({ method: 'PERCENTAGE', percentage: 40, base: 'MONTHLY_CTC' });
    expect(basic.fits).toBe(180);
    expect(basic.of).toBe(200);
    expect(basic.differ).toHaveLength(20);
    expect(basic.differ.map((d) => d.code).sort()).toEqual(Array.from({ length: 20 }, (_, k) => `E${180 + k}`).sort());
    expect(basic.differ[0]).toMatchObject({ register: expect.any(Number), byRule: expect.any(Number) });
  });

  it('finds an allowance that is a share of basic rather than of gross', () => {
    const hra = of('HRA', suggestRules(register(), EARN));
    expect(hra.rule).toMatchObject({ method: 'PERCENTAGE', percentage: 50, base: 'BASIC' });
    expect(hra.fits).toBe(200);
    expect(hra.differ).toEqual([]);
  });

  it('a component with no common share gets amounts for each person, and no rule', () => {
    const special = of('SPECIAL', suggestRules(register(), EARN));
    expect(special.rule).toBeNull();
    expect(special.fits).toBe(0);
  });

  it('suggests nothing when fewer than the threshold agree', () => {
    const rows = Array.from({ length: 10 }, (_, i) => {
      const gross = 40000 + i * 1000;
      const pct = i < 7 ? 40 : 45; /* 70%: under the 80% bar */
      return person(i, gross, { BASIC: Math.round((gross * pct) / 100) });
    });
    expect(SUGGEST_SHARE).toBe(0.8);
    expect(of('BASIC', suggestRules(rows, EARN)).rule).toBeNull();
  });

  it('counts someone without the component as differing (the rule would pay them)', () => {
    const rows = Array.from({ length: 10 }, (_, i) => person(i, 50000, i === 0 ? { BASIC: 20000 } : { BASIC: 20000, HRA: 10000 }));
    const hra = of('HRA', suggestRules(rows, EARN));
    expect(hra.rule).toMatchObject({ percentage: 50, base: 'BASIC' });
    expect(hra.differ.map((d) => d.code)).toEqual(['E0']);
    expect(hra.differ[0].register).toBe(0);
  });

  it('reads a share with paise, such as 33.33% of gross', () => {
    const rows = Array.from({ length: 20 }, (_, i) => {
      const gross = 36000 + i * 300;
      return person(i, gross, { BASIC: Math.round(gross * 0.3333) });
    });
    const basic = of('BASIC', suggestRules(rows, EARN));
    expect(basic.rule?.percentage).toBeCloseTo(33.33, 2);
    expect(basic.fits).toBe(20);
  });
});
