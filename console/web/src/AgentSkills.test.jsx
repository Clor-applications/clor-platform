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

it('guides a viewer through uncertain results and shared incidents without changing customer data', async () => {
  const read = vi.spyOn(api, 'integrations').mockResolvedValue({ github: 'CONNECTED' });
  const go = vi.fn();
  render(<Integrations go={go} />);
  await screen.findByText('Alarm access is unknown. Check with Engineering.');
  expect(screen.getAllByText('Status unknown').length).toBeGreaterThan(0);
  const choice = screen.getByRole('combobox', { name: 'What did the customer report?' });
  fireEvent.change(choice, { target: { value: 'money' } });
  expect(screen.getByText(/Stop before sending again/)).toBeTruthy();
  fireEvent.change(choice, { target: { value: 'office' } });
  expect(screen.getByText(/Do not clear its queue/)).toBeTruthy();
  expect(screen.getByText(/online reader can still miss punches/)).toBeTruthy();
  expect(screen.getByText(/when the alert opened/)).toBeTruthy();
  expect(screen.getByText(/Never mark anyone absent/)).toBeTruthy();
  fireEvent.change(choice, { target: { value: 'access' } });
  expect(screen.getByText(/Never request a password/)).toBeTruthy();
  fireEvent.change(choice, { target: { value: 'shared' } });
  expect(screen.getByText(/If any check fails/)).toBeTruthy();
  expect(go).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('link', { name: 'Check existing incidents' }));
  expect(go).toHaveBeenCalledWith('/monitoring');
});

it('opens the attendance guide from Ops and resets evidence when the report changes', async () => {
  window.history.replaceState({}, '', '/integrations?check=backlog&private=hidden');
  const writeText = vi.fn().mockRejectedValue(new Error('Denied'));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.spyOn(api, 'integrations').mockRejectedValue(new Error('offline'));
  try {
    render(<Integrations go={vi.fn()} />);
    await screen.findByText(/Alarm access is unknown/);
    expect(screen.getByText(/Do not clear the queue/)).toBeTruthy();
    const choose = value => fireEvent.change(screen.getByLabelText('What did Support confirm?'), { target: { value } });
    choose('empty');
    fireEvent.click(screen.getByLabelText(/A new punch/));
    expect(screen.queryByText(/Both checks were ticked/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/All expected punches/));
    expect(screen.getByText(/^Both checks were ticked/)).toBeTruthy();
    choose('stuck');
    fireEvent.click(screen.getByText('Copy handover'));
    await screen.findByText(/copy it manually/);
    expect(writeText.mock.calls[0][0]).toContain('Ask Engineering to investigate now');
    expect(writeText.mock.calls[0][0]).not.toMatch(/hidden|Both checks/);
    choose('empty');
    expect(screen.getByLabelText(/A new punch/).checked).toBe(false);
    expect(screen.queryByText(/copy it manually/)).toBeNull();
  } finally { window.history.replaceState({}, '', '/'); }
});

it('keeps the handover in practice mode when there is only a sample report', async () => {
  vi.spyOn(api, 'integrations').mockResolvedValue({ preview: true, cloudWatch: 'CONNECTED' });
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<Integrations go={vi.fn()} />);
  await screen.findByText(/Practice data only/);
  fireEvent.change(screen.getByLabelText('What did the customer report?'), { target: { value: 'backlog' } });
  fireEvent.change(screen.getByLabelText('What did Support confirm?'), { target: { value: 'empty' } });
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
  fireEvent.click(screen.getByText('Copy handover'));
  await screen.findByText(/Nothing was sent/);
  expect(writeText.mock.calls[0][0]).toMatch(/^Practice only/);
  expect(writeText.mock.calls[0][0]).not.toContain('Both checks');
});

it('helps a Viewer check a missing update during a monitoring outage', async () => {
  vi.spyOn(api, 'integrations').mockRejectedValue(new Error('offline'));
  const go = vi.fn();
  render(<Integrations go={go} />);
  await screen.findByText(/Alarm access is unknown/);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'webhook' } });
  expect(screen.getByText(/CLOR may try again/)).toBeVisible();
  expect(screen.getByText(/exactly once/)).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Check existing incidents' }));
  expect(go).toHaveBeenCalledWith('/monitoring');
});
