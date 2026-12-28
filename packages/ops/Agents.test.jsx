import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Agents } from './Agents';
import { opsAgents, opsAgentReport, opsSaveAgent } from './api';

vi.mock('./api', () => ({ opsAgents: vi.fn(), opsSaveAgent: vi.fn(), opsAgentReport: vi.fn() }));
const basic = { id: 'support', name: 'Support', description: 'Urgent requests', checks: ['support'], instructions: 'Check the oldest ticket first.',
  threshold: 1, schedule: 'every15m', starter: 'Show urgent tickets' };
const team = { agents: [basic], revision: null, enabled: true, latest: null };
const button = name => screen.getByRole('button', { name });
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
beforeEach(() => { vi.resetAllMocks(); opsAgents.mockResolvedValue(team); });

it('builds an agent from a job, previews locally and saves only after explicit creation', async () => {
  const go = vi.fn();
  opsSaveAgent.mockResolvedValue({ id: 'new' });
  render(<Agents go={go} create />);
  await screen.findByLabelText('Describe the job');
  change('Describe the job', 'Check urgent tickets and critical alerts');
  fireEvent.click(button('Suggest setup'));
  expect(screen.getByLabelText('Urgent tickets')).toBeChecked();
  expect(screen.getByLabelText('Critical alerts')).toBeChecked();
  change('Name', 'Safety lead');
  change('Check first', 'support');
  change('Flag at this many items', '3');
  fireEvent.click(button('What needs my attention?'));
  expect(screen.getByRole('status')).toHaveTextContent('oldest urgent ticket');
  expect(opsAgentReport).not.toHaveBeenCalled();
  expect(opsSaveAgent).not.toHaveBeenCalled();
  fireEvent.click(button('Create agent'));
  await waitFor(() => expect(go).toHaveBeenCalledWith('agents', {}, 'new'));
  expect(opsSaveAgent).toHaveBeenCalledWith(expect.objectContaining({ revision: null,
    agent: expect.objectContaining({ name: 'Safety lead', checks: ['support', 'incidents'], threshold: 3, schedule: 'manual' }) }));
});

it('rejects an unassigned question and uses a live report for the saved starter', async () => {
  const go = vi.fn();
  opsAgentReport.mockResolvedValue({ expiresAt: new Date(Date.now() + 60000).toISOString(), at: new Date().toISOString(), revision: null, results: [{ id: basic.id, rows: [{ check: 'support', count: 4 }] }] });
  render(<Agents go={go} id="support" />);
  await screen.findByLabelText('Agent question');
  expect(button('Review support enquiries')).toBeVisible();
  expect(screen.queryByText('Prepare reminders')).toBeNull();
  change('Agent question', 'Show sales');
  fireEvent.click(button('Ask'));
  expect(opsAgentReport).not.toHaveBeenCalled();
  fireEvent.click(button('Show urgent tickets'));
  expect(await screen.findByText('4')).toBeVisible();
  fireEvent.click(button('Open queue'));
  expect(go).toHaveBeenCalledWith('tickets', {});
});

it('can pause a report and preserves the revision reviewed', async () => {
  const go = vi.fn();
  opsSaveAgent.mockResolvedValue({ id: 'support' });
  render(<Agents editing id="support" go={go} />);
  await screen.findByLabelText('Report schedule');
  change('Report schedule', 'paused');
  fireEvent.click(button('Save changes'));
  await waitFor(() => expect(go).toHaveBeenCalledWith('agents', {}, 'support'));
  expect(opsSaveAgent).toHaveBeenCalledWith(expect.objectContaining({
    id: 'support', revision: null, agent: expect.objectContaining({ schedule: 'paused' }),
  }));
});

const report = rows => ({ at: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString(),
  results: [{ id: basic.id, rows }], revision: null });

it('shows a priority alongside unavailable checks without claiming a clear queue', async () => {
  opsAgents.mockResolvedValue({ ...team, latest: report([{ check: 'support', count: 4 }, { check: 'trial', count: null }]) });
  render(<Agents go={vi.fn()} />);
  expect(await screen.findByText('Urgent tickets · 4')).toBeVisible();
  expect(screen.getByText(/Incomplete report/)).toHaveTextContent('Trial follow-up');
  expect(screen.queryByText(/below the review threshold/)).toBeNull();
});

it('keeps unassigned and delayed checks distinct from zero and opens the owner review', async () => {
  const go = vi.fn();
  opsAgents.mockResolvedValue({ ...team, latest: report([{ check: 'support', count: 0 }, { check: 'trial', count: null },
    { check: 'renewal', count: null, delayed: true }]) });
  render(<Agents go={go} id="support" />);
  expect(await screen.findByText('Check overdue')).toBeVisible();
  expect(screen.getByText('Not delegated')).toBeVisible();
  expect(screen.getByText('0')).toBeVisible();
  expect(screen.queryByText(/below the review threshold/)).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: 'Delegate work' })[0]);
  expect(go).toHaveBeenCalledWith('aiWorkspace', { section: 'Delegate work' });
  expect(opsSaveAgent).not.toHaveBeenCalled();
});

it('retires an on-demand reply when waking after expiry without falling back to a scheduled report', async () => {
  opsAgents.mockResolvedValue({ ...team, latest: report([{ check: 'support', count: 7 }]) });
  const result = report([{ check: 'support', count: 5 }]);
  opsAgentReport.mockResolvedValue(result);
  render(<Agents go={vi.fn()} id="support" />);
  await screen.findByText('7');
  fireEvent.click(button('Show urgent tickets'));
  await screen.findByText('5');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(result.expiresAt));
  try {
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.queryByText('5')).toBeNull();
    expect(screen.queryByText('7')).toBeNull();
    expect(screen.getByText(/No current report/)).toBeVisible();
  } finally { clock.mockRestore(); }
});

it('keeps a failed refresh separate from the last scheduled check', async () => {
  opsAgents.mockResolvedValue({ ...team, latest: report([{ check: 'support', count: 7 }]) });
  opsAgentReport.mockRejectedValueOnce(new Error('Check failed')).mockResolvedValue(report([{ check: 'support', count: 3 }]));
  render(<Agents go={vi.fn()} id="support" />);
  await screen.findByText('7');
  fireEvent.click(button('Show urgent tickets'));
  await screen.findByRole('alert');
  expect(screen.queryByText('7')).toBeNull();
  fireEvent.click(button('Try again'));
  expect(await screen.findByText('3')).toBeVisible();
  expect(opsAgentReport).toHaveBeenCalledTimes(2);
  expect(opsSaveAgent).not.toHaveBeenCalled();
});

it('shows actual work below the alert level and a true zero separately', async () => {
  const agents = [{ ...basic, threshold: 3 }, { ...basic, id: 'owner2', name: 'Backup' }];
  const latest = report([{ check: 'support', count: 2 }]);
  latest.results.push({ id: 'owner2', rows: [{ check: 'support', count: 0 }] });
  opsAgents.mockResolvedValue({ ...team, agents, latest });
  render(<Agents go={vi.fn()} />);
  expect(await screen.findByText(/Below the review threshold/)).toHaveTextContent('Urgent tickets · 2');
  expect(screen.getByText('No items at the last check.')).toBeVisible();
});

it('shows the correct counts per check and keeps open and edit separate', async () => {
  const go = vi.fn();
  const agent = { ...basic, checks: ['trial', 'support', 'reviews'] };
  opsAgents.mockResolvedValue({ ...team, agents: [agent], latest: { ...report([]),
    results: [{ id: agent.id, rows: [{ check: 'support', count: 2 }, { check: 'reviews', count: 0 }, { check: 'trial', count: null }] }] } });
  render(<Agents go={go} />);
  const card = within(await screen.findByRole('region', { name: 'Support' }));
  const rows = card.getAllByRole('listitem');
  expect(rows[0]).toHaveTextContent('Not delegated');
  expect(rows[1]).toHaveTextContent('Flagged 2');
  expect(rows[2]).toHaveTextContent('0');
  fireEvent.click(card.getByRole('button', { name: 'Open agent' }));
  expect(go).toHaveBeenCalledWith('agents', {}, 'support');
  fireEvent.click(card.getByRole('button', { name: 'Edit' }));
  expect(go).toHaveBeenCalledWith('agents', {}, 'support', 'edit');
});

it('clears the directory count on expiry and distinguishes late checks from unassigned ones', async () => {
  const agent = { ...basic, checks: ['support', 'trial'] };
  const latest = report([{ check: 'support', count: 6 }, { check: 'trial', count: null, delayed: true }]);
  opsAgents.mockResolvedValue({ ...team, agents: [agent], latest });
  render(<Agents go={vi.fn()} />);
  const card = within(await screen.findByRole('region', { name: 'Support' }));
  expect(card.getByText('Check overdue')).toBeVisible();
  expect(card.queryByText('Not delegated')).toBeNull();
  expect(card.getAllByRole('listitem')[0]).toHaveTextContent('Flagged 6');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(latest.expiresAt));
  try {
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(card.getByText(/No current report/)).toBeVisible();
    expect(card.getAllByRole('listitem')[0]).not.toHaveTextContent('6');
    expect(card.queryByText('Check overdue')).toBeNull();
    expect(card.queryByText(/Urgent tickets · 6/)).toBeNull();
  } finally { clock.mockRestore(); }
});

it('checks model-selected work against the agent assignment before loading a report', async () => {
  const prompt = vi.fn().mockResolvedValueOnce('{"queues":["sales"],"view":"current"}')
    .mockResolvedValueOnce('{"queues":["support"],"view":"largest"}');
  vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async () => ({ prompt, destroy: vi.fn() }) });
  try {
    opsAgentReport.mockResolvedValue(report([{ check: 'support', count: 3 }]));
    render(<Agents go={vi.fn()} id="support" />);
    await screen.findByLabelText('Agent question');
    change('Agent question', 'How is our pipeline looking?');
    fireEvent.click(button('Ask'));
    expect(await screen.findByText(/Choose a check assigned/)).toBeVisible();
    expect(opsAgentReport).not.toHaveBeenCalled();
    change('Agent question', 'Who is still waiting for help?');
    fireEvent.click(button('Ask'));
    expect(await screen.findByText('Urgent tickets · 3 open')).toBeVisible();
    expect(screen.getByText(/On-device AI/)).toBeVisible();
    expect(opsAgentReport).toHaveBeenCalledExactlyOnceWith('support');
    expect(opsSaveAgent).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it('keeps the selected queues on a follow-up retry and removes expired rankings', async () => {
  const agent = { ...basic, checks: ['support', 'trial', 'finance'] };
  opsAgents.mockResolvedValue({ ...team, agents: [agent] });
  const fresh = report([{ check: 'support', count: 3 }, { check: 'trial', count: null, delayed: true },
    { check: 'finance', count: 9 }]);
  opsAgentReport.mockResolvedValueOnce(fresh).mockRejectedValueOnce(new Error('Temporary failure')).mockResolvedValueOnce(fresh);
  render(<Agents go={vi.fn()} id="support" />);
  await screen.findByLabelText('Agent question');
  change('Agent question', 'Show urgent tickets and trials');
  fireEvent.click(button('Ask'));
  await screen.findByText('3');
  change('Agent question', 'Which of those is largest?');
  fireEvent.click(button('Ask'));
  await screen.findByRole('alert');
  fireEvent.click(button('Try again'));
  expect(await screen.findByText('Among current checks only · Urgent tickets · 3 open')).toBeVisible();
  expect(screen.getByText('Check overdue')).toBeVisible();
  expect(screen.queryByText('9')).toBeNull();
  expect(opsAgentReport).toHaveBeenCalledTimes(3);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(fresh.expiresAt));
  try {
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(screen.queryByText(/3 open/)).toBeNull();
    expect(screen.getByText(/No current report/)).toBeVisible();
    expect(opsSaveAgent).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); }
});
