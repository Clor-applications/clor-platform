import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { showRegisterValue } from './registerValues';
import { LeaveSummaryReport } from './Registers';
import { leaveSummary } from '../api/registers';

vi.mock('../api/registers', () => ({ listEstablishments: vi.fn(async () => []), leaveSummary: vi.fn() }));
vi.mock('@ui/components/ui/DatePicker', async (importOriginal) => ({
  ...(await importOriginal()),
  default: ({ label, value, onChange }) => <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />,
}));

/* People plan 8 Nov 2026, §3 rule 7: the register reads "Female" and "31 Dec 2023", not MALE and 2023-12-31. */
it('says a gender as a word and a stored date as people read it, and leaves everything else alone', () => {
  expect(showRegisterValue('MALE')).toBe('Male');
  expect(showRegisterValue('FEMALE')).toBe('Female');
  expect(showRegisterValue('OTHER')).toBe('Other');
  expect(showRegisterValue('2023-12-31')).toBe('31 Dec 2023');
  expect(showRegisterValue('MF-001')).toBe('MF-001');
  expect(showRegisterValue('see Payroll')).toBe('see Payroll');
  expect(showRegisterValue('')).toBe('');
  expect(showRegisterValue(null)).toBe('');
  expect(showRegisterValue(12)).toBe('12');
});

it('clears the previous leave summary and disables its export when the dates are invalid', async () => {
  leaveSummary.mockResolvedValue({ columns: ['Leave type'], rows: [['Casual leave']] });
  render(<LeaveSummaryReport />);
  expect(await screen.findByRole('cell', { name: 'Casual leave' })).toBeInTheDocument();
  const exportButton = screen.getByRole('button', { name: 'Export CSV' });
  expect(exportButton).toBeEnabled();
  fireEvent.change(screen.getByRole('textbox', { name: 'To' }), { target: { value: '2025-01-01' } });
  expect(exportButton).toBeDisabled();
  expect(screen.queryByText('Casual leave')).toBeNull();
  expect(screen.getByText('Choose a period')).toBeInTheDocument();
});
