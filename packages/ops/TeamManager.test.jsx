import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AiWorkspace } from './AiWorkspace';
import { opsAssignments, opsAssignmentCommand, opsAssistants, opsPreviewDraft, opsSwitches } from './api';
import { interpretRequest } from './teamRequest';

vi.mock('./api', () => ({
  opsAssignments: vi.fn(), opsAssignmentCommand: vi.fn(), opsAssistants: vi.fn(), opsPreviewDraft: vi.fn(), opsSwitches: vi.fn(),
  opsAiHealth: vi.fn().mockResolvedValue(null), opsDraftActivity: vi.fn().mockResolvedValue(null),
}));

const at = new Date().toISOString();
const lead = { id: 'demo', company: 'Pilot Co', createdAt: at, updatedAt: at };
const invoice = { id: 'inv', number: 'CLOR/001', dueDate: at, updatedAt: at, total: 20000 };
const current = { at, incidents: 0, support: 2, reviews: 0, leads: 1, invoices: 1 };
const urgent = { incidents: [], support: [{ number: 8, id: 'ticket', updatedAt: at }], payments: [] };
const dashboard = {
  team: { urgent, work: [{ kind: 'finance', held: true, updatedAt: at, id: invoice.id }], reviewed: 0 },
  brief: { current, morning: { ...current, support: 4 }, advice: { text: 'Check urgent tickets.' } },
  sales: [lead], finance: [invoice], limit: 30, used: 0,
};
const trial = { agent: 'trial', id: 'task', name: 'Trial Co', dueAt: at, accountId: 'acct', reason: 'ending' };
const assignments = {
  switchRevision: at, revision: at, lastRun: at, grants: { onboarding: true, trial: true, renewal: false },
  report: ['trial', 'onboarding', 'renewal'].map(agent => ({
    agent, open: agent === 'trial' ? 1 : 0, reviewed: 0, closed: 0, created: 0,
  })),
  open: [trial],
};
const go = vi.fn();
function click(name, scope = screen) {
  fireEvent.click(scope.getByRole('button', { name }));
}
const report = () => within(screen.getByRole('region', { name: 'Manager report' }));
const ask = text => {
  fireEvent.change(screen.getByLabelText('Ask your AI manager'), { target: { value: text } });
  click('Ask manager');
};

beforeEach(() => {
  vi.clearAllMocks();
  opsSwitches.mockResolvedValue({ switches: [{ name: 'opsCopilots', open: true, updatedAt: at }, { name: 'aiWorkspace', open: false }] });
  opsAssistants.mockResolvedValue(dashboard);
  opsAssignments.mockResolvedValue(assignments);
});

it.each([
  ['Which prospects need a demo and who owes us money?', ['sales', 'finance']],
  ['Please find customers stuck during company setup', ['onboarding']],
  ['Have we got any critical outages or unresolved tickets?', ['incidents', 'support']],
  ['Which payments are pending review?', ['reviews']],
  ['Could you get the team to check expiring plans and free trials?', ['trial', 'renewal']],
  ['Please check overdue payments', ['finance']],
  ['Who needs help getting started?', ['onboarding']],
  ['What’s next?', ['incidents', 'support', 'reviews', 'onboarding', 'trial', 'renewal', 'sales', 'finance']],
])('interprets %s locally', (words, queues) => {
  expect(interpretRequest(words).queues).toEqual(queues);
});

it.each(['Send a reminder for overdue invoices', 'close the ticket', 'delete all leads', 'skip trials and check renewals',
  'change pricing', 'refund payments', 'approve payments', 'show support from last week', 'do it', '??'])('does not plan %s', words => {
  expect(interpretRequest(words)).toEqual({ error: expect.any(String) });
});

it('shows a combined report with source links and delegates enabled checks only after a separate click', async () => {
  opsAssignmentCommand.mockResolvedValue({ ...assignments, open: [], report: assignments.report.map(r => ({ ...r, open: 0 })) });
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByLabelText('Ask your AI manager');
  ask('Please check onboarding, trials and subscriptions for me');
  expect(report().getByText(/Start with Trial follow-up/)).toBeVisible();
  expect(report().getByText(/Off · Enable/)).toBeVisible();
  expect(report().getByText(/Update internal tasks for Onboarding, Trial follow-up only/)).toBeVisible();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
  click('Open customer', report());
  expect(go).toHaveBeenCalledWith('customers', {}, 'acct', 'subscription');
  fireEvent.change(screen.getByLabelText('Ask your AI manager'), { target: { value: 'Check those again' } });
  expect(screen.getByText('Run selected checks')).toBeDisabled();
  click('Ask manager');
  click('Run selected checks', report());
  expect(opsAssignmentCommand).toHaveBeenCalledWith({
    action: 'dispatch', switchRevision: at, revision: at, agents: ['onboarding', 'trial'],
  });
  await screen.findByText(/0 open tasks. No customer contacted/);
  expect(report().queryByText(/Trial Co/)).toBeNull();
  ask('Now send them a reminder');
  expect(screen.queryByRole('region', { name: 'Manager report' })).toBeNull();
  expect(opsAssignmentCommand).toHaveBeenCalledTimes(1);
  expect(opsPreviewDraft).not.toHaveBeenCalled();
});

it('compares morning counts, links to the oldest ticket and routes eligible drafts through review', async () => {
  opsPreviewDraft.mockResolvedValue({ id: 'one', text: 'What time would work for a demo?', source: 'template' });
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Since morning' }));
  expect(report().getByText(/Down 2 since morning/)).toBeVisible();
  expect(report().getByText(/Start with Urgent tickets/)).toBeVisible();
  click('Open oldest ticket', report());
  expect(go).toHaveBeenCalledWith('tickets', {}, 'ticket');
  ask('Draft an email for a lead and check overdue invoices');
  expect(report().queryByText(/Urgent tickets/)).toBeNull();
  expect(report().queryByText('Preview payment reminder')).toBeNull();
  expect(report().getByText(/No draft available/)).toBeVisible();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
  click('Preview sales draft', report());
  await screen.findByText('What time would work for a demo?');
  expect(opsPreviewDraft).toHaveBeenCalledWith({ kind: 'sales', id: 'demo', updatedAt: at });
  expect(report().getByText('Preview sales draft')).toBeDisabled();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
});

it('requires a fresh plan after a conflict and never executes the disabled category', async () => {
  opsAssignmentCommand.mockRejectedValueOnce({ status: 409 });
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByLabelText('Ask your AI manager');
  ask('Check renewals');
  expect(report().queryByText('Run selected checks')).toBeNull();
  ask('Check trials');
  click('Run selected checks');
  await screen.findByText('Discard edits and reload');
  expect(screen.getByText('Run selected checks')).toBeDisabled();
  opsAssignments.mockResolvedValue({ ...assignments, revision: 'new' });
  click('Discard edits and reload');
  await screen.findByRole('button', { name: 'Priorities' });
  expect(opsAssignmentCommand).toHaveBeenCalledTimes(1);
});

it('distinguishes cases with agents from the owner queue and reports verified work', async () => {
  opsAssignments.mockResolvedValue({
    ...assignments, managed: ['trial'], open: [], watching: [trial],
    report: assignments.report.map(r => ({ ...r, open: 0, watching: r.agent === 'trial' ? 1 : 0, completed: 1 })),
  });
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Agent activity' }));
  expect(report().getByText(/1 with agents. Nothing for you/)).toBeVisible();
  expect(report().getByText(/1 with the agent · 1 verified today/)).toBeVisible();
  expect(report().queryByText('Open customer')).toBeNull();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
});

it('answers product questions with public sources without running an assignment or preparing a customer draft', async () => {
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByLabelText('Ask your AI manager');
  ask('Can I move from Tally?');
  const guide = within(screen.getByRole('region', { name: 'CLOR reference' }));
  expect(guide.getByText(/masters and opening balances/)).toBeVisible();
  expect(guide.getByText(/Which Tally records/)).toBeVisible();
  expect(guide.getByRole('link')).toHaveAttribute('href', 'https://clor.in/products/books');
  ask('Send Tally pricing to a lead');
  expect(screen.queryByLabelText('CLOR reference')).toBeNull();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
});

it('offers staff a searchable public guide with a safe no-match state', async () => {
  render(<AiWorkspace me={{ role: 'SALES' }} go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Knowledge' }));
  click('Missing punches');
  expect(screen.getByText(/last contact, device clock/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Search CLOR knowledge'), { target: { value: 'Can you make coffee?' } });
  expect(screen.getByText(/No verified answer/)).toBeVisible();
  expect(screen.queryByLabelText('CLOR reference')).toBeNull();
  click('Clear');
  click('Plans and pricing');
  expect(screen.getByText(/published plans/)).toBeVisible();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
});

it('keeps Knowledge out of the workspace when internal assistants are off', async () => {
  opsSwitches.mockResolvedValue({ switches: [{ name: 'opsCopilots', open: false }, { name: 'aiWorkspace', open: false }] });
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByRole('button', { name: 'Overview' });
  expect(screen.queryByRole('button', { name: 'Knowledge' })).toBeNull();
});

it('keeps the compact section picker and the desktop tabs in sync', async () => {
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByLabelText('Ask your AI manager');
  const picker = screen.getByRole('combobox', { name: 'Team section' });
  fireEvent.change(picker, { target: { value: 'Knowledge' } });
  expect(screen.getByRole('button', { name: 'Knowledge' })).toHaveAttribute('aria-pressed', 'true');
  click('Overview');
  expect(picker).toHaveValue('Assistants');
  expect(await screen.findByLabelText('Ask your AI manager')).toBeVisible();
});

it('answers follow-ups from the visible counts without dispatching or drafting', async () => {
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByLabelText('Ask your AI manager');
  ask('Show support and sales');
  ask('Which of those is busiest?');
  expect(report().getByRole('status')).toHaveTextContent('Urgent tickets · 2 open');
  ask('Why that first?');
  expect(report().getByText(/An urgent ticket is waiting/)).toBeVisible();
  expect(report().queryByText('Finance')).toBeNull();
  ask('Any new business opportunities?');
  expect(await screen.findByText('Local match')).toBeVisible();
  expect(report().getByRole('status')).toHaveTextContent('Sales · 1 open');
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
});

it('retires old trial counts on wake without hiding the recorded work or ranking it above current tickets', async () => {
  const checked = Date.parse('2026-12-21T12:00:00+05:30');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(checked);
  const history = { ...assignments, lastRun: new Date(checked).toISOString(),
    report: assignments.report.map(r => r.agent === 'trial' ? { ...r, open: 10 } : r) };
  opsAssignments.mockResolvedValue(history);
  try {
    render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
    await screen.findByLabelText('Ask your AI manager');
    ask('Which is busiest, trials or support tickets?');
    expect(report().getByRole('status')).toHaveTextContent('Trial follow-up · 10 open');
    clock.mockReturnValue(checked + 30 * 60000);
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(report().getByRole('status')).toHaveTextContent('Among current checks only · Urgent tickets · 2 open');
    expect(report().getByText(/Last recorded · 10 open/)).toBeVisible();
    expect(report().queryByRole('button', { name: 'Open customer' })).toBeNull();
    ask('Show trials');
    expect(report().getByRole('status')).toHaveTextContent('Team checks overdue');
    expect(report().getByRole('button', { name: 'Run selected checks' })).toBeEnabled();
    expect(opsAssignmentCommand).not.toHaveBeenCalled();
    opsAssignmentCommand.mockResolvedValueOnce({ ...assignments, lastRun: history.lastRun });
    click('Run selected checks', report());
    expect(await report().findByText(/1 open task\. No customer contacted/)).toBeVisible();
    expect(report().getByText(/Team checks overdue/)).toHaveAttribute('role', 'status');
    expect(report().getByText(/Last recorded · 1 open/)).toBeVisible();
  } finally { clock.mockRestore(); }
});

it.each(['2026-12-21T23:59:00+05:30', '2026-12-22T00:05:00+05:30', 'invalid', null])(
  'requires a current full check before recommending a task from %s', async lastRun => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-22T00:01:00+05:30'));
    opsAssignments.mockResolvedValue({ ...assignments, lastRun });
    try {
      render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
      await screen.findByLabelText('Ask your AI manager');
      ask('Show trials');
      expect(report().getByRole('status')).toHaveTextContent('Team checks overdue');
      expect(report().queryByText(/Start with/)).toBeNull();
      expect(opsAssignmentCommand).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); }
  });
