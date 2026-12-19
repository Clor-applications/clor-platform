import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { formsReport } from '../api/requests';
import RequestsReport from './RequestsReport';

vi.mock('../api/requests', () => ({
  formsReport: vi.fn(async () => ({ rows: [], summary: [] })),
  formsReportCsvPath: vi.fn(),
  listForms: vi.fn(async () => ({ forms: [] })),
}));

vi.mock('@ui/components/ui/DatePicker', async (importOriginal) => ({
  ...await importOriginal(),
  default: ({ label, value, onChange }) => (
    <input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

it('keeps the valid report and explains why a reversed range cannot be applied', async () => {
  const params = { from: '2026-12-03', to: '2026-12-06' };
  const updateParams = vi.fn();
  render(<RequestsReport params={params} updateParams={updateParams} />);
  await waitFor(() => expect(formsReport).toHaveBeenCalledWith(expect.objectContaining(params)));
  const to = screen.getByLabelText('To');
  fireEvent.change(to, { target: { value: '2026-12-01' } });
  expect(screen.getByRole('alert').textContent).toContain('To must be on or after From');
  expect(to.value).toBe(params.to);
  expect(updateParams).not.toHaveBeenCalled();
  fireEvent.change(to, { target: { value: params.from } });
  expect(updateParams).toHaveBeenCalledWith({ from: params.from, to: params.from, page: null }, { push: false });
  expect(screen.queryByRole('alert')).toBeNull();
});
