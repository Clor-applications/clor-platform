import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ClientHelp } from './ClientHandover';
import { suggestedGuides } from './knowledgeArticles';

it('guides the operator through a missed schedule without confusing a retry with recovery', async () => {
  const user = userEvent.setup();
  render(<ClientHelp initialQuestion="client-automation" />);
  const result = screen.getByRole('status', { name: 'Suggested next step' });
  expect(result).toHaveTextContent('cannot see or change alerts');
  for (const [status, instruction] of [
    ['Off or paused', 'confirm whether the pause was intended'],
    ['Waiting for the first check', '20 minutes'],
    ['Scheduled result overdue', 'tell the engineer on duty'],
    ['Check failed', 'retry the failed check once'],
    ['Manual retry succeeded', 'new successful Scheduled entry'],
    ['Job on time but alert missing', 'one rule fails'],
  ]) {
    await user.selectOptions(screen.getByLabelText('What does Staff automations show?'), status);
    expect(result).toHaveTextContent(instruction);
  }
  expect(screen.getByRole('link', { name: 'Open Staff automations in Ops' })).toHaveAttribute('href', 'https://ops.clor.in/#/alerts?section=automations');
  await user.selectOptions(screen.getByLabelText('What does the client need?'), 'Existing ticket');
  expect(screen.queryByText(/one rule fails/)).toBeNull();
});

it('finds the schedule in Knowledge and keeps urgent privacy and payment questions first', () => {
  expect(suggestedGuides('scheduled result overdue')[0]).toBe('client-automation');
  expect(suggestedGuides('wrong company in staff checks')[0]).toBe('client-privacy');
  expect(suggestedGuides('charged twice during staff checks')[0]).toBe('client-payment');
});
