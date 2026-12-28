import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { ClientHelp } from './ClientHandover';
import { suggestedGuides } from './knowledgeArticles';
import { operatorQuestions } from './operatorQuestions';
import { guides } from './operatorGuides';

const screens = Object.keys(guides).map(path => ({ path }));
it.each([
  ['AI Workspace agent report', 'staff-agent-reports'],
  ['create agent', 'staff-agent-reports'],
  ['my AI team', 'staff-agent-reports'],
  ['not delegated', 'staff-agent-reports'],
  ['check overdue', 'staff-agent-reports'],
  ['no current report', 'staff-agent-reports'],
  ['wrong company in agent report', 'client-privacy'],
  ['charged twice in agent report', 'client-payment'],
  ['AI Workspace', 'staff-workspace'],
  ['Support draft settings', 'staff-workspace'],
  ['AI Workspace missing in Admin Centre', 'staff-workspace'],
  ['support reply assistant', 'staff-workspace'],
  ['Suggest reply missing', 'staff-workspace'],
  ['Daily draft limit reached', 'staff-workspace'],
  ['Paused by CLOR', 'staff-workspace'],
  ['Use in reply', 'staff-workspace'],
  ['Discarded drafts', 'staff-workspace'],
  ['chosen for editing', 'staff-workspace'],
  ['customer success queue', 'staff-success'],
  ['customer success stalled trials', 'staff-success'],
  ['AI Workspace customer success', 'staff-success'],
  ['At risk and watch', 'staff-success'],
  ['Refresh accounts', 'staff-success'],
  ['wrong company in AI Workspace', 'client-privacy'],
  ['charged twice in customer success', 'client-payment'],
  ['my trial has stalled', 'client-inactivity'],
])('answers %s consistently in the page guide and Knowledge base', (words, expected) => {
  expect(suggestedGuides(words)[0]).toBe(expected);
  expect(operatorQuestions(words, screens)[0]?.id).toBe(expected);
});

it('does not offer an inaccessible page and keeps software drafts with release guidance', () => {
  expect(operatorQuestions('Suggest reply', [{ path: '/' }])).toHaveLength(0);
  expect(operatorQuestions('why is the change still a draft', screens)[0].title).toMatch(/change still a draft/i);
});

it('helps a Viewer check the right setting without exposing ticket content or recording a contact', async () => {
  const user = userEvent.setup();
  render(<ClientHelp initialQuestion="staff-workspace" />);
  expect(screen.getByText(/Clients have no setting to change/)).toHaveTextContent('Customers → Accounts → Overview → Support draft settings');
  expect(screen.getByText(/Only an Ops owner can change/)).toHaveTextContent(/verify the company’s agreement/);
  expect(screen.queryByText(/company-wide editor|Apps → AI Workspace/)).toBeNull();
  const choice = screen.getByLabelText('What does the support team see?');
  const next = () => screen.getByRole('status', { name: 'Suggested next step' });
  for (const [option, advice] of [
    ['Suggest reply is missing', /Keep any typed reply/],
    ['Off', /Ops owner.*verified consent.*Leave suggestions off/],
    ['Paused by CLOR', /Ops owner/],
    ['Daily draft limit reached', /midnight/],
    ['Preview expired', /15 minutes/],
    ['Chosen for editing', /check the public conversation/i],
  ]) {
    await user.selectOptions(choice, option);
    expect(next()).toHaveTextContent(advice);
  }
  await user.click(screen.getByText('Prepare a note for Support'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toMatch(/No setting change/);
  expect(note).not.toMatch(/chosen for editing|https:|@/i);
  await user.selectOptions(screen.getByLabelText('What does the client need?'), 'Customer success');
  expect(screen.queryByText(note)).toBeNull();
  expect(screen.queryByLabelText('What does the support team see?')).toBeNull();
  expect(screen.getByRole('link', { name: /Open AI Workspace in Ops/ })).toHaveAttribute('href', 'https://ops.clor.in/#/aiWorkspace');
  const reason = screen.getByLabelText('Which list is open?');
  expect(reason).toHaveValue('');
  await user.selectOptions(reason, 'Stalled trials');
  expect(next()).toHaveTextContent(/declined/);
  await user.selectOptions(reason, 'No accounts listed');
  expect(next()).toHaveTextContent(/Refresh accounts/);
});

it('gives a Viewer a private route to the Ops owner without asking for new access', async () => {
  const user = userEvent.setup();
  render(<ClientHelp initialQuestion="staff-agent-reports" />);
  const status = screen.getByRole('status', { name: 'Suggested next step' });
  for (const [option, advice] of [
    ['No current report', /midnight in India/], ['Not delegated', /Leave access unchanged/],
    ['Check overdue', /Run checks now/], ['Below threshold', /two urgent tickets/],
    ['Paused or off', /Confirm the intended setting/], ['Create agent', /sample data/],
  ]) {
    await user.selectOptions(screen.getByLabelText('What does the agent show?'), option);
    expect(status).toHaveTextContent(advice);
  }
  await user.click(screen.getByText('Prepare a note for the Ops owner'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  expect(await navigator.clipboard.readText()).toMatch(/No permission change or client contact/);
  expect(screen.getByRole('link', { name: /Open AI Workspace/ })).toHaveAttribute('href', 'https://ops.clor.in/#/aiWorkspace');
});
