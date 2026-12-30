import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CloudIncidents from './CloudIncidents';
import { GuardProvider } from './kit';
import { api } from './api';
import { operatorQuestions } from './operatorQuestions';
import { shiftAdvice } from './operatorStatus';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function setup(contact, options = {}) {
  const incident = {
    id: 'incident-one', alarmId: 'clor-api-errors', detectedAt: 10, step: 'OPEN', owner: 'Ada',
    events: [{ step: 'OPEN', at: 10, actor: 'Ada' }], contact,
  };
  if (contact) incident.events.push({ kind: 'CONTACT', at: 12, nextAt: contact.nextAt, actor: contact.name });
  const data = { preview: false, connected: true, reachable: true, alarms: [{ id: incident.alarmId, changedAt: 10, state: 'ALARM' }],
    incidents: [incident], contactEnabled: true, ...options };
  const result = { data, reload: vi.fn(), validUntil: Date.now() + 300000 };
  const panel = (edit = true) => <GuardProvider><CloudIncidents incidentId={incident.id} canEdit={edit} result={result} /></GuardProvider>;
  return { panel, result, incident };
}

it('uses the recorded contact even when someone else opened the incident and stays read-only for viewers', () => {
  vi.useFakeTimers();
  const { panel, result } = setup({ name: 'Mira', available: true, nextAt: Date.now() + 1000 });
  render(panel(false));
  expect(screen.getByText(/Handling this · Mira/)).toHaveTextContent('Next update by');
  expect(screen.queryByText('Take over this incident')).toBeNull();
  expect(document.querySelector('pre').textContent).not.toMatch(/Mira|Ada/);
  expect(document.querySelector('pre')).toHaveTextContent(/Team update by .* IST/);
  act(() => vi.advanceTimersByTime(1001));
  expect(document.querySelector('pre')).toHaveTextContent(/Update overdue since .* IST. Ask for progress now/);
  expect(screen.getByText(/Handling this · Mira/)).toHaveTextContent('Update overdue');
  expect(screen.getByText(/Ask for an update privately now/)).toBeVisible();
  expect(shiftAdvice({}, result, {}, 'VIEWER').detail).toContain('Mira');
  result.data.alarms[0].changedAt = 30;
  expect(shiftAdvice({}, result, {}, 'VIEWER').detail).not.toContain('Mira');
});

it('asks for a replacement if access is uncertain and confirms only the reviewed history', async () => {
  const save = vi.spyOn(api, 'confirmContact').mockResolvedValue({ ok: true });
  const { panel, result } = setup({ name: 'Mira', available: false, nextAt: 100 });
  render(panel());
  expect(screen.getByText(/Ask the engineer on duty to take over/)).toBeVisible();
  fireEvent.click(screen.getByText('Take over this incident'));
  fireEvent.change(screen.getByLabelText('When will you update the team?'), { target: { value: '60' } });
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm handover' }));
  await waitFor(() => expect(result.reload).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith('incident-one', 2, 60);
});

it('hides edits for older services and hides cached contact advice on failed refresh', () => {
  const { panel, result } = setup(null, { contactEnabled: false });
  const { rerender } = render(panel());
  expect(screen.queryByText('I’ll handle this incident')).toBeNull();
  result.data.contactEnabled = true;
  result.data.incidents[0].contact = { name: 'Mira', available: true, nextAt: 100 };
  result.error = new Error('offline');
  rerender(panel());
  expect(screen.queryByText('Take over this incident')).toBeNull();
  expect(screen.queryByText(/Handling this · Mira/)).toBeNull();
  expect(screen.queryByText(/Ask for an update privately now/)).toBeNull();
});

it('directs team update questions to the incident contact and keeps software questions in Releases', () => {
  const screens = [{ path: '/monitoring' }, { path: '/releases' }];
  for (const question of ['update overdue', 'the update is late', 'missed update', 'who is handling this', 'next update']) {
    const answers = operatorQuestions(question, screens);
    expect(answers.map(answer => answer.path)).toEqual(['/monitoring']);
    expect(answers[0].contact).toContain('shift lead');
    expect(operatorQuestions(question, [])).toEqual([]);
  }
  expect(operatorQuestions('next software update', screens)[0].path).toBe('/releases');
});
