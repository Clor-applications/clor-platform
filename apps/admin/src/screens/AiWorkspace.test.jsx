import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { apiFetch } from '@platform/http';
import AiWorkspace from './AiWorkspace';

vi.mock('@platform/http', async original => ({ ...await original(), apiFetch: vi.fn() }));
vi.mock('@platform/context', async original => ({ ...await original(), orgId: () => 'o1' }));

const settings = { enabled: false, dailyLimit: 20, canEdit: true, used: 0, available: false, recent: [] };

it('saves company consent and limit only on explicit submission', async () => {
  apiFetch.mockResolvedValueOnce(settings).mockResolvedValueOnce({ ...settings, enabled: true, dailyLimit: 7 });
  render(<AiWorkspace />);
  const box = await screen.findByRole('checkbox');
  expect(box).not.toBeChecked();
  fireEvent.click(box);
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '7' } });
  expect(apiFetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(await screen.findByText('Settings saved.')).toBeVisible();
  expect(apiFetch).toHaveBeenLastCalledWith('/orgs/o1/ai-workspace', expect.objectContaining({
    method: 'PUT', body: { enabled: true, dailyLimit: 7 },
  }));
});

it('shows outcomes without actions for viewers', async () => {
  apiFetch.mockResolvedValueOnce({ ...settings, canEdit: false, recent: [{ startedAt: '2026-12-27T10:00:00Z', status: 'USED' }] });
  render(<AiWorkspace />);
  expect(await screen.findByText('Chosen for editing')).toBeVisible();
  expect(screen.getByRole('checkbox')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
});
