import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AiWorkspace } from './AiWorkspace';
import { opsAssistantPricing, opsAgents, opsAgentReport, opsAssignChecks, opsAssignments, opsAssignmentCommand, opsAssistants, opsPreviewDraft, opsReportPlan, opsSwitches } from './api';
import { interpretRequest } from './teamRequest';

vi.mock('./api', () => ({
  opsAssistantPricing: vi.fn().mockResolvedValue({ plans: [] }), opsAgents: vi.fn(), opsAgentReport: vi.fn(), opsAssignChecks: vi.fn(),
  opsAssignments: vi.fn(), opsAssignmentCommand: vi.fn(), opsAssistants: vi.fn(), opsPreviewDraft: vi.fn(), opsReportPlan: vi.fn(), opsSwitches: vi.fn(),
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
  expect(await screen.findByText(/No matching published plan/)).toBeVisible();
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

async function openManager(schedule = 'every15m') {
  opsAgents.mockResolvedValue({ enabled: true, revision: null, agents: [
    { id: 'finance', name: 'Finance', checks: ['reviews', 'finance'], schedule },
    { id: 'care', name: 'Care lead', checks: ['support'], schedule },
  ] });
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByLabelText('Ask your AI manager');
  expect(opsAgents).not.toHaveBeenCalled();
}

it('reads only the requested checks from the named agent without assigning or dispatching work', async () => {
  await openManager();
  opsAgentReport.mockResolvedValue({ revision: null, switchRevision: at, at, results: [
    { id: 'finance', rows: [{ check: 'reviews', count: 0 }, { check: 'finance', count: 13 }] },
  ] });
  ask('Can you ask Finance to check payment reviews?');
  expect(await screen.findByText('Payment reviews · 0')).toBeVisible();
  expect(within(screen.getByRole('region', { name: 'Agent request' })).queryByText(/Overdue invoices/)).toBeNull();
  expect(opsAgents).toHaveBeenCalledWith();
  expect(opsAgentReport).toHaveBeenCalledWith('finance');
  click('Open agent');
  expect(go).toHaveBeenCalledWith('agents', {}, 'finance');
  ask('Check those again');
  expect(await screen.findByText('Payment reviews · 0')).toBeVisible();
  expect(opsAgentReport).toHaveBeenLastCalledWith('finance');
  ask('Have Care lead check trials');
  expect(await screen.findByText('Not assigned · Trial follow-up')).toBeVisible();
  expect(opsAgentReport).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Run selected checks')).toBeNull();
  expect(opsAssignChecks).not.toHaveBeenCalled();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
});

it('previews only additions, cancels on edit and saves once with all three revisions', async () => {
  await openManager();
  opsAssignChecks.mockResolvedValue({ id: 'care', revision: at });
  const words = 'Assign urgent tickets, trials and payment reviews to CARE lead';
  ask(words);
  expect(await screen.findByText('Add · Trial follow-up, Payment reviews')).toBeVisible();
  expect(within(screen.getByRole('region', { name: 'Agent request' })).getByText(/Every 15 minutes/)).toBeVisible();
  click('Cancel');
  ask(words);
  await screen.findByText('Confirm assignment');
  fireEvent.change(screen.getByLabelText('Ask your AI manager'), { target: { value: 'do it' } });
  expect(screen.queryByText('Confirm assignment')).toBeNull();
  expect(opsAssignChecks).not.toHaveBeenCalled();
  ask(words);
  await screen.findByText('Confirm assignment');
  click('Confirm assignment');
  expect(await screen.findByText('Assigned · Trial follow-up, Payment reviews')).toBeVisible();
  expect(opsAssignChecks).toHaveBeenCalledTimes(1);
  expect(opsAssignChecks).toHaveBeenCalledWith('care', {
    checks: ['trial', 'reviews'], revision: null, switchRevision: at, assignmentRevision: at,
  });
  expect(screen.queryByText('Confirm assignment')).toBeNull();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
});

it('discards stale confirmations and stale reports', async () => {
  await openManager();
  opsAssignChecks.mockRejectedValueOnce({ status: 409 });
  ask('Have Care lead monitor onboarding');
  await screen.findByText('Confirm assignment');
  click('Confirm assignment');
  expect(await screen.findByText(/Settings changed/)).toBeVisible();
  expect(screen.queryByText('Confirm assignment')).toBeNull();
  opsAgentReport.mockResolvedValue({ revision: at, switchRevision: at, results: [{ id: 'care', rows: [{ check: 'support', count: 45 }] }] });
  ask('Care lead, check urgent tickets');
  expect(await screen.findByText(/team changed/)).toBeVisible();
  expect(screen.queryByText('Urgent tickets · 45')).toBeNull();
});

it.each([
  ['paused', 'Assign trials to Finance', /agent is paused/],
  ['manual', 'Ask Finance to monitor onboarding', /only runs on demand/],
  ['every15m', 'Assign renewals to Finance', /Off in Delegate work/],
  ['every15m', 'Assign invoices to Finance', /Already assigned/],
  ['every15m', 'Assign trials to Care', /exact name/],
  ['every15m', 'Assign onboarding to Finance and Care lead', /Try “Ask Sales/],
  ['every15m', 'Do not assign trials to Finance', /Try “Ask Sales/],
  ['every15m', 'Ask Finance to check invoices and send reminders', /Try “Ask Sales/],
])('keeps %s request safe for %s', async (schedule, words, message) => {
  await openManager(schedule);
  ask(words);
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.queryByText('Confirm assignment')).toBeNull();
  expect(screen.queryByText('Run selected checks')).toBeNull();
  expect(opsAgentReport).not.toHaveBeenCalled();
  expect(opsAssignChecks).not.toHaveBeenCalled();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
});

it('keeps team requests on the dashboard and follows ranked tickets without calling them oldest', async () => {
  opsAssistants.mockResolvedValue({ ...dashboard, team: { ...dashboard.team, urgent: {
    ...urgent, support: [{ ...urgent.support[0], signal: 'follow_up' }],
  } } });
  await openManager();
  ask('Could you get the team to check urgent tickets?');
  click('Open priority ticket', report());
  expect(go).toHaveBeenCalledWith('tickets', {}, 'ticket');
  expect(opsAgents).not.toHaveBeenCalled();
});

it('opens due follow-ups without running a check', async () => {
  opsAssistants.mockResolvedValue({ ...dashboard, team: { ...dashboard.team, followUpsDue: 2 } });
  await openManager();
  click('Follow-ups due · 2');
  expect(go).toHaveBeenCalledWith('agents');
  expect(opsAgentReport).not.toHaveBeenCalled();
});

it('opens the owner briefing by question, links to decisions and keeps the briefing read-only', async () => {
  const work = { completed: { active: 2, paid: 1 }, cleared: 3, decisions: 4, awaiting: 2, due: 1, nextExpiry: at };
  opsAssistants.mockResolvedValue({ ...dashboard, brief: { ...dashboard.brief, work } });
  await openManager();
  const summary = screen.getByText('Daily briefing');
  expect(summary.closest('details').open).toBe(false);
  ask('Show me my daily briefing');
  expect(summary.closest('details').open).toBe(true);
  expect(screen.getByText('Renewals paid 1 · Trials converted 2 · Queues cleared 3')).toBeVisible();
  expect(screen.getByText(/First approval expires/)).toBeVisible();
  expect(screen.getByText('Awaiting another reviewer · 2')).toBeVisible();
  click('For your approval · 4');
  expect(go).toHaveBeenCalledWith('approvals');
  click('Follow-ups due · 1');
  expect(go).toHaveBeenCalledWith('agents');
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
  expect(opsAgentReport).not.toHaveBeenCalled();
});

it('answers pricing questions from the matching published plans and clears previous prices on error', async () => {
  const monthly = { basePrice: 120500, extraUnitPrice: 5000 };
  const plan = { code: 'b', name: 'Example Books', unit: 'USER', includedUnits: 2, apps: ['accounting'], monthly, gstApplies: true };
  opsAssistantPricing.mockResolvedValueOnce({ version: 7, gst: { charged: true, ratePercent: 18 },
    plans: [plan, { ...plan, code: 'p', apps: ['payroll'], name: 'Example Payroll' }] }).mockRejectedValueOnce(new Error('offline'));
  await openManager();
  ask('How much does Books cost per month?');
  expect(await screen.findByText('Example Books')).toBeVisible();
  expect(screen.getByText('Monthly · ₹1,205 + ₹50 per extra user')).toBeVisible();
  expect(screen.getByText('2 users included · Plus 18% GST')).toBeVisible();
  expect(screen.queryByText('Example Payroll')).toBeNull();
  expect(opsAssistantPricing).toHaveBeenCalledWith();
  click('Refresh prices');
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible();
  expect(screen.queryByText('Example Books')).toBeNull();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
});

it('lets Billing look up internal controls but keeps unknown policies unanswered', async () => {
  render(<AiWorkspace me={{ role: 'BILLING' }} go={go} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Knowledge' }));
  click('Approval rules');
  expect(screen.getByText(/cannot approve it/)).toBeVisible();
  expect(screen.getByText('Source · Ops → Approvals')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Search CLOR knowledge'), { target: { value: 'What is the Books refund policy?' } });
  expect(screen.getByText(/No verified answer/)).toBeVisible();
  expect(screen.queryByText('CLOR Books')).toBeNull();
  expect(opsAssistantPricing).not.toHaveBeenCalled();
});

it.each(['What is our refund policy for Payroll?', 'What is the retention policy for invoices?', 'Who approves refunds?'])(
  'keeps unsupported policy questions out of reports and actions for %s', words => {
    expect(interpretRequest(words)).toEqual({ error: expect.stringMatching(/No verified policy/) });
  });

it('routes only generic concepts through server AI and leaves actions untouched', async () => {
  opsAssistants.mockResolvedValue({ ...dashboard, centralEnabled: true });
  opsReportPlan.mockResolvedValue({ plan: { queue: 'finance', view: 'current' } });
  render(<AiWorkspace me={{ role: 'SUPER_ADMIN' }} go={go} />);
  await screen.findByLabelText('Ask your AI manager');
  ask('Is there cash owed by Private Company?');
  await screen.findByRole('region', { name: 'Manager report' });
  expect(report().getByText('Server AI')).toBeVisible();
  expect(opsReportPlan).toHaveBeenCalledWith(['cash', 'owed']);
  expect(report().getByText(/Start with Finance/)).toBeVisible();
  ask('Send reminders for cash owed');
  expect(opsReportPlan).toHaveBeenCalledOnce();
  expect(opsAssignmentCommand).not.toHaveBeenCalled();
  expect(opsPreviewDraft).not.toHaveBeenCalled();
});
