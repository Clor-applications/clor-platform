import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from './api';
import SupportReport from './SupportReport';

vi.mock('./api', () => ({ api: { supportReport: vi.fn() } }));

const incidents = [{ id: 'incident', alarmId: 'alert', owner: 'Anu', detectedAt: Date.now(), events: [] }];
const alarms = new Map([['alert', { title: 'Pages slow' }]]);
const report = { code: 'T-55', app: 'accounting', symptom: 'LOAD', reportedAt: Date.now() };

it('explains who can help without exposing controls to a viewer or offering a stale incident', () => {
  const { rerender } = render(<SupportReport incidents={incidents} alarms={alarms} available />);
  expect(screen.getByText(/Give the ticket number to the engineer/)).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).toBeNull();
  rerender(<SupportReport incidents={incidents} alarms={alarms} canEdit available={false} />);
  expect(screen.getByText(/Refresh the alerts first/)).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('asks the engineer to review a report, invalidates edits and links only the chosen incident', async () => {
  api.supportReport.mockResolvedValueOnce({ report }).mockResolvedValueOnce({ report }).mockResolvedValueOnce({ code: report.code });
  const reload = vi.fn();
  render(<SupportReport incidents={incidents} alarms={alarms} canEdit reload={reload} available />);
  fireEvent.click(screen.getByText('Link a support ticket'));
  const input = screen.getByLabelText(/Handover code from Ops/);
  fireEvent.change(input, { target: { value: 'first' } });
  fireEvent.click(screen.getByText('Review ticket'));
  expect(await screen.findByText('T-55 · Books')).toBeInTheDocument();
  expect(screen.getByText('Link ticket to incident')).toBeDisabled();
  fireEvent.click(screen.getByText('Use a different code'));
  fireEvent.change(screen.getByLabelText(/Handover code from Ops/), { target: { value: 'second' } });
  expect(screen.queryByText('T-55 · Books')).toBeNull();
  fireEvent.click(screen.getByText('Review ticket'));
  fireEvent.change(await screen.findByLabelText(/Which incident explains/), { target: { value: 'incident' } });
  fireEvent.click(screen.getByText('Link ticket to incident'));
  expect(await screen.findByText(/T-55 linked/)).toBeInTheDocument();
  expect(api.supportReport).toHaveBeenLastCalledWith('second', 'incident');
  expect(screen.getByLabelText(/Handover code from Ops/)).toHaveValue('');
  expect(reload).toHaveBeenCalledTimes(1);
});
