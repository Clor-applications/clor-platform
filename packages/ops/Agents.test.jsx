import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Agents } from './Agents';
import { opsAgentFollowUp, opsAgents, opsAgentReport, opsSaveAgent } from './api';

vi.mock('./api', () => ({ opsAgentFollowUp: vi.fn(), opsAgents: vi.fn(), opsSaveAgent: vi.fn(), opsAgentReport: vi.fn() }));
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
  opsAgentReport.mockResolvedValue({ at: new Date().toISOString(), revision: null, results: [{ id: basic.id, rows: [{ check: 'support', count: 4 }] }] });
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

it('shows the correct counts per check and keeps open and edit separate', async () => {
  const go = vi.fn();
  const agent = { ...basic, checks: ['trial', 'support', 'reviews'] };
  opsAgents.mockResolvedValue({ ...team, agents: [agent], latest: { at: new Date().toISOString(),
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

it('checks model-selected work against the agent assignment before loading a report', async () => {
  const prompt = vi.fn().mockResolvedValueOnce('{"queues":["sales"],"view":"current"}')
    .mockResolvedValueOnce('{"queues":["support"],"view":"largest"}');
  vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async () => ({ prompt, destroy: vi.fn() }) });
  try {
    opsAgentReport.mockResolvedValue({ at: new Date().toISOString(), revision: null, results: [{ id: basic.id, rows: [{ check: 'support', count: 3 }] }] });
    render(<Agents go={vi.fn()} id="support" />);
    await screen.findByLabelText('Agent question');
    change('Agent question', 'How is our pipeline looking?');
    fireEvent.click(button('Ask'));
    expect(await screen.findByText(/Choose a check assigned/)).toBeVisible();
    expect(opsAgentReport).not.toHaveBeenCalled();
    change('Agent question', 'Who is still waiting for help?');
    fireEvent.click(button('Ask'));
    expect(await screen.findByText('Urgent tickets · 3 open')).toBeVisible();
    expect(opsAgentReport).toHaveBeenCalledExactlyOnceWith('support');
    expect(opsSaveAgent).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

const due = '2030-01-09T04:30:00.000Z';
const task = { id: 't1', version: 1, agentId: 'support', queue: 'support', dueAt: due, firstCount: 4,
  lastCount: 2, lastCheckedAt: '2026-12-30T03:00:00.000Z' };
const withTasks = (active = [], recent = []) => ({ ...team, switchRevision: 'switch', followUps: {
  active, recent, allowed: ['support'], assignmentRevision: null,
} });
const versions = { switchRevision: 'switch', revision: null, assignmentRevision: null };

it('saves a future IST deadline only on confirmation, then reloads tracked progress', async () => {
  opsAgents.mockResolvedValueOnce(withTasks()).mockResolvedValue(withTasks([task]));
  opsAgentFollowUp.mockResolvedValue({ id: task.id });
  render(<Agents id="support" go={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Set deadline' }));
  change('Deadline (IST)', '2000-01-01T10:00');
  fireEvent.click(button('Save deadline'));
  expect(await screen.findByText(/future deadline/)).toBeVisible();
  expect(opsAgentFollowUp).not.toHaveBeenCalled();
  change('Deadline (IST)', '2030-01-09T10:00');
  fireEvent.click(button('Save deadline'));
  expect(await screen.findByText(/4 initially · 2 at last check/)).toBeVisible();
  expect(opsAgentFollowUp).toHaveBeenCalledWith('support', { ...versions, action: 'start', queue: 'support', dueAt: due });
  expect(screen.queryByText('Set deadline')).toBeNull();
  expect(opsAgentReport).not.toHaveBeenCalled();
  fireEvent.click(button('Reschedule'));
  expect(screen.getByLabelText('Deadline (IST)')).toHaveValue('2030-01-09T10:00');
  change('Deadline (IST)', '2030-01-10T10:00');
  fireEvent.click(button('Save deadline'));
  await screen.findByText('Reschedule');
  expect(opsAgentFollowUp).toHaveBeenLastCalledWith('support', {
    ...versions, action: 'reschedule', id: task.id, version: 1, dueAt: '2030-01-10T04:30:00.000Z',
  });
});

it('requires confirmation to stop tracking and discards a stale edit', async () => {
  opsAgents.mockResolvedValueOnce(withTasks([task])).mockResolvedValue(withTasks([], [{ ...task, outcome: 'clear', closedAt: due }]));
  opsAgentFollowUp.mockRejectedValueOnce({ status: 409 });
  render(<Agents id="support" go={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Stop tracking' }));
  fireEvent.click(button('Cancel'));
  expect(opsAgentFollowUp).not.toHaveBeenCalled();
  fireEvent.click(button('Stop tracking'));
  fireEvent.click(button('Confirm stop'));
  expect(opsAgentFollowUp).toHaveBeenCalledWith('support', { ...versions, action: 'stop', id: task.id, version: 1 });
  expect(await screen.findByText(/Follow-ups changed/)).toBeVisible();
  fireEvent.click(await screen.findByText('Recent follow-ups (1)'));
  expect(screen.getByText('Queue clear')).toBeVisible();
  expect(screen.queryByText('Confirm stop')).toBeNull();
});

it('links escalations to the responsible agent and keeps the team list read-only', async () => {
  const go = vi.fn();
  opsAgents.mockResolvedValue(withTasks([{ ...task, dueAt: task.lastCheckedAt, escalatedAt: task.lastCheckedAt }]));
  render(<Agents go={go} />);
  expect(await screen.findByText('Needs review')).toBeVisible();
  fireEvent.click(button('Support'));
  expect(go).toHaveBeenCalledWith('agents', {}, 'support');
  expect(screen.queryByText('Stop tracking')).toBeNull();
  expect(opsAgentFollowUp).not.toHaveBeenCalled();
});

it('answers product and policy questions within an agent without running work or changing its scope', async () => {
  render(<Agents id="support" go={vi.fn()} />);
  await screen.findByLabelText('Agent question');
  change('Agent question', 'Can we move from Tally?');
  fireEvent.click(button('Ask'));
  expect(await screen.findByText(/masters and opening balances/)).toBeVisible();
  change('Agent question', 'Who can approve a discount?');
  fireEvent.click(button('Ask'));
  expect(await screen.findByText(/cannot approve it/)).toBeVisible();
  change('Agent question', 'Show overdue invoices');
  fireEvent.click(button('Ask'));
  expect(await screen.findByText(/Choose a check assigned/)).toBeVisible();
  expect(opsAgentReport).not.toHaveBeenCalled();
  expect(opsSaveAgent).not.toHaveBeenCalled();
});
