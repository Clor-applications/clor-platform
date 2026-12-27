import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { opsSetSwitch, opsSwitches } from './api';
import { AiWorkspace } from './AiWorkspace';

vi.mock('./api', () => ({ opsAiHealth: vi.fn().mockResolvedValue(null), opsDraftActivity: vi.fn().mockResolvedValue({ created: 7, used: 3, discarded: 1 }), opsSetSwitch: vi.fn(), opsSwitches: vi.fn() }));
const switches = open => ({ switches: [{ name: 'signups', open: true }, { name: 'aiWorkspace', open }] });

it('restricts the global control to owners and leaves the public forms alone', async () => {
  opsSwitches.mockResolvedValue(switches(false));
  opsSetSwitch.mockResolvedValue(switches(true));
  const view = render(<AiWorkspace me={{ role: 'SUPPORT' }} />);
  expect(await screen.findByText('Off for all companies')).toBeVisible();
  expect(await screen.findByText('7')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Allow support drafts' })).toBeNull();
  view.rerender(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Allow support drafts' }));
  expect(await screen.findByText('On for opted-in companies')).toBeVisible();
  expect(opsSetSwitch).toHaveBeenCalledWith('aiWorkspace', { open: true });
});
