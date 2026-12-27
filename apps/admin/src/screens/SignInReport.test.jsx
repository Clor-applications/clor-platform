import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSignInReport } from '@platform/admin/security';
import { shortWhen } from './AccountActivity';
import SignInReport from './SignInReport';

vi.mock('@platform/admin/security', () => ({ getSignInReport: vi.fn() }));
afterEach(() => { vi.useRealTimers(); getSignInReport.mockReset(); });

function report() {
  const point = index => ({
    date: new Date(Date.UTC(2025, 11, 4 + index)).toISOString().slice(0, 10), count: 0,
  });
  return {
    asOf: '2026-01-01T18:30:00.000Z', timeZone: 'Asia/Kolkata',
    days: Array.from({ length: 30 }, (_, i) => point(i)),
    weeks: Array.from({ length: 4 }, (_, i) => point(2 + i * 7)),
  };
}

describe('account sign-in trends', () => {
  it('reports every day, even when the account has over 200 successes', async () => {
    const results = report();
    results.days[0].count = 15;
    results.days[29].count = 211;
    getSignInReport.mockResolvedValue(results);
    render(<SignInReport />);
    expect(screen.getByRole('status')).toBeTruthy();
    const table = within(await screen.findByRole('table', { hidden: true }));
    expect(table.getAllByRole('row', { hidden: true })).toHaveLength(31);
    expect(table.getByText('2 Jan')).toBeTruthy();
    expect(table.getByText('4 Dec')).toBeTruthy();
    expect(screen.getByText('226')).toBeTruthy();
    expect(screen.getByText(/India time/)).toBeTruthy();
  });

  it('offers retry after a failed request or missing dates and never displays partial totals', async () => {
    const results = report();
    results.days[29].count = 211;
    results.weeks[3].count = 2;
    getSignInReport.mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ ...results, weeks: results.weeks.slice(1) })
      .mockResolvedValueOnce(results);
    render(<SignInReport weekly />);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(screen.queryByRole('table', { hidden: true })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    }
    const table = within(await screen.findByRole('table', { hidden: true }));
    expect(table.getAllByRole('row', { hidden: true })).toHaveLength(5);
    expect(table.getByText('27 Dec')).toBeTruthy();
    expect(table.getByText('2')).toBeTruthy();
    expect(table.queryByText('211')).toBeNull();
  });

  it('distinguishes a complete empty month from an invalid count', async () => {
    const invalid = report();
    invalid.days[23].count = -1;
    getSignInReport.mockResolvedValueOnce(invalid).mockResolvedValueOnce(report());
    render(<SignInReport />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No successful sign-ins/)).toBeTruthy();
  });

  it('labels recent activity by India date, including the year boundary', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-12-31T18:32:00Z'));
    expect(shortWhen('2025-12-31T18:30:00Z')).toBe('Today 00:00');
    expect(shortWhen('2025-12-31T18:29:59Z')).toBe('Yesterday 23:59');
    expect(shortWhen('2025-12-30T16:00:00Z')).toContain('2025');
  });
});
