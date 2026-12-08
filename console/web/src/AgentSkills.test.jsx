import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from './api';
import AgentSkills from './AgentSkills';
import Integrations from './Integrations';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('makes the skills page reachable from Integrations when connection status is unavailable', async () => {
  vi.spyOn(api, 'integrations').mockRejectedValue(new Error('Unavailable'));
  const go = vi.fn();
  render(<Integrations go={go} />);
  await screen.findByText('Connection status could not be refreshed. Try again.');
  const link = screen.getByRole('link', { name: 'Open agent skills' });
  expect(link.getAttribute('href')).toBe('/agent-skills');
  fireEvent.click(link);
  expect(go).toHaveBeenCalledTimes(1);
  expect(go).toHaveBeenCalledWith('/agent-skills');
});

it('shows four skill workflows and copies a request for the selected skill', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<AgentSkills go={vi.fn()} />);
  expect(screen.getAllByRole('article')).toHaveLength(4);
  const diagram = screen.getByRole('article', { name: 'Diagram Design' });
  expect(within(diagram).getByText('GitHub Actions')).toBeTruthy();
  fireEvent.click(within(diagram).getByRole('button', { name: 'Copy Diagram Design request' }));
  await screen.findByText('Copied. Paste it into Codex.');
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Use $diagram-design in the CLOR project.'));
});

it('reveals a selectable request when clipboard permission is denied', async () => {
  const writeText = vi.fn().mockRejectedValue(new Error('Denied'));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<AgentSkills go={vi.fn()} />);
  const writing = screen.getByRole('article', { name: 'Scientific Writing' });
  fireEvent.click(within(writing).getByRole('button', { name: 'Copy Scientific Writing request' }));
  await screen.findByText('Clipboard unavailable. Select and copy the request below.');
  expect(writing.querySelector('details').open).toBe(true);
  expect(within(writing).getByText(/Use \$scientific-writing/)).toBeTruthy();
});
