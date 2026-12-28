import { describe, expect, it } from 'vitest';

import { signupViews } from './signupFigures';


describe('signupViews', () => {
  it('gives nothing without sign-ups', () => {
    expect(signupViews([])).toEqual([]);
  });

  it('counts the month day by day and in full seven-day periods through yesterday', () => {
    const series = Array.from({ length: 30 }, (_, i) => ({ day: new Date(Date.UTC(2026, 9, 24 + i)).toISOString().slice(0, 10), count: i % 3 === 0 ? 2 : 0 }));
    const [byDay, byWeek] = signupViews(series);
    expect(byDay.points).toHaveLength(30);
    expect(byDay.value).toBe('20 new accounts');
    expect(byWeek.points).toHaveLength(4);
    expect(byWeek.points.reduce((s, p) => s + p.value, 0)).toBe(18);
    expect(byWeek.points[3].label).toBe('15 Nov to 21 Nov');
    expect(byWeek.points[0].label).toBe('25 Oct to 31 Oct');
    expect(byWeek.short).toBe(String(byWeek.points[3].value));
  });

  it('does not compare a partial week or divide by a zero baseline', () => {
    const days = Array.from({ length: 15 }, (_, i) => ({ day: '2026-11-' + (10 + i), count: i === 13 ? 3 : 0 }));
    expect(signupViews(days.slice(1))).toHaveLength(1);
    expect(signupViews(days)[1].note).toContain('3 more than the previous 7 days');
    days[13].count = 0;
    expect(signupViews(days)[1].note).toContain('Same as the previous 7 days');
  });
});
