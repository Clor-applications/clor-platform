import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AiWorkspace } from './AiWorkspace';
import * as api from './api';

const at = new Date().toISOString();
const lead = { id: 'lead', title: 'Sample Co', nextStep: 'Confirm migration details', products: 'CLOR Books', updatedAt: at, receivedAt: at, status: 'NEW' };
const ticket = { id: 'ticket', title: 'T-321', products: 'CLOR People', priority: 'URGENT', updatedAt: at, receivedAt: at,
  canDraft: true, status: 'OPEN', awaitingReply: true };
const sales = { kind: 'sales', page: 0, items: [lead], at };
const support = { kind: 'support', page: 0, items: [ticket], at };
const switches = open => ({ switches: [{ name: 'opsCopilots', open }, { name: 'aiWorkspace', open: true }] });
const go = vi.fn();
const renderDesk = role => render(<AiWorkspace me={{ role, user: { id: 'op' } }} go={go} />);
const openDesk = async role => {
  renderDesk(role);
  fireEvent.click(await screen.findByRole('button', { name: 'Enquiries' }));
  await screen.findByText('Refresh queue');
};
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const copy = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } });
  vi.spyOn(api, 'opsSwitches').mockResolvedValue(switches(true));
  vi.spyOn(api, 'opsAiHealth').mockResolvedValue(null);
  vi.spyOn(api, 'opsDraftActivity').mockResolvedValue(null);
  vi.spyOn(api, 'opsAssistants').mockResolvedValue({ sales: [], finance: [], limit: 30, used: 0 });
  vi.spyOn(api, 'opsEnquiries').mockImplementation(async kind => kind === 'sales' ? sales : support);
  vi.spyOn(api, 'opsSetDemoStatus').mockResolvedValue({});
  vi.spyOn(api, 'opsPlanTicket').mockResolvedValue({});
  vi.spyOn(api, 'opsSupportDraft').mockResolvedValue({ runId: 'run', text: 'What step failed?', topic: 'login' });
  vi.spyOn(api, 'opsTicketReply').mockResolvedValue({});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('keeps the queues hidden from Billing and while paused', async () => {
  const view = renderDesk('BILLING');
  await screen.findByText('Enabled');
  expect(screen.queryByText('Enquiries')).toBeNull();
  view.unmount();
  api.opsSwitches.mockResolvedValue(switches(false));
  renderDesk('SALES');
  await screen.findByText('Off');
  expect(screen.queryByText('Enquiries')).toBeNull();
  expect(api.opsEnquiries).not.toHaveBeenCalled();
});

it('checks the exact sales draft before copying and requires a separate follow-up decision', async () => {
  vi.spyOn(api, 'opsPreviewDraft').mockResolvedValue({ id: 'preview', text: 'What time suits you?', source: 'template' });
  vi.spyOn(api, 'opsReviewDraft').mockResolvedValue({ decision: 'COPY' });
  await openDesk('SALES');
  expect(screen.queryByRole('button', { name: 'Support' })).toBeNull();
  expect(screen.getByText('Confirm migration details')).toBeVisible();
  expect(screen.queryByText(/time suits them for a demo/)).toBeNull();
  click('Preview sales draft');
  await screen.findByText('What time suits you?');
  expect(api.opsPreviewDraft).toHaveBeenCalledWith({ kind: 'sales', id: lead.id, updatedAt: at });
  expect(screen.getByText('Plan follow-up')).toBeDisabled();
  expect(copy).not.toHaveBeenCalled();
  expect(screen.queryByText('Open approved draft in email')).toBeNull();
  click('Approve and copy');
  await screen.findByText(/Copied for editing/);
  expect(copy).toHaveBeenCalledWith('What time suits you?');
  expect(screen.getByRole('link', { name: 'Open approved draft in email' })).toHaveAttribute('href',
    'mailto:?subject=Your%20CLOR%20enquiry&body=What%20time%20suits%20you%3F');
  click('Dismiss email draft');
  expect(screen.queryByText('Open approved draft in email')).toBeNull();
  expect(api.opsSetDemoStatus).not.toHaveBeenCalled();
  click('Plan follow-up');
  fireEvent.change(screen.getByLabelText('Follow-up day (IST)'), { target: { value: '2035-03-02' } });
  api.opsSetDemoStatus.mockResolvedValue({ request: { id: 'lead', assignedToUserId: 'op', followUpAt: '2035-03-01T18:30:00Z' } });
  api.opsEnquiries.mockResolvedValue({ ...sales, items: [] });
  click('Save in My work');
  await screen.findByText(/Saved in My work/);
  expect(api.opsSetDemoStatus).toHaveBeenCalledWith('lead', {
    reviewedAt: at, assignedToUserId: 'op', followUpAt: '2035-03-01T18:30:00.000Z',
  });
  await waitFor(() => expect(screen.queryByText('Sample Co')).toBeNull());
});

it('keeps support previews in the approval flow and hands off to the ticket without sending', async () => {
  await openDesk('SUPPORT');
  expect(screen.queryByText('Sales')).toBeNull();
  expect(api.opsSupportDraft).not.toHaveBeenCalled();
  click('Suggest reply');
  await screen.findByText('What step failed?');
  expect(api.opsSupportDraft).toHaveBeenCalledWith('ticket', { reviewedAt: at }, undefined);
  expect(screen.queryByText('Use in reply')).toBeNull();
  expect(screen.getByText('Plan follow-up')).toBeDisabled();
  click('Continue in ticket');
  expect(go).toHaveBeenCalledWith('tickets', {}, 'ticket');
  expect(api.opsSupportDraft).toHaveBeenCalledTimes(1);
  expect(api.opsTicketReply).not.toHaveBeenCalled();
  click('Discard');
  await waitFor(() => expect(screen.getByText('Plan follow-up')).toBeEnabled());
});

it('keeps a due task intact on conflict and requires a refresh before retrying', async () => {
  api.opsEnquiries.mockResolvedValue({ ...support, items: [{ ...ticket, followUpAt: at, task: 'CHECK_ENGINEERING', canDraft: false }] });
  api.opsPlanTicket.mockRejectedValueOnce({ status: 409 });
  await openDesk('SUPPORT');
  expect(screen.queryByText('Suggest reply')).toBeNull();
  click('Reschedule');
  fireEvent.change(screen.getByLabelText('Follow-up time (IST)'), { target: { value: '2035-03-02T01:15' } });
  click('Save in My work');
  await screen.findByText(/record changed/);
  expect(api.opsPlanTicket).toHaveBeenCalledWith('ticket', { reviewedAt: at, action: 'schedule', task: 'CHECK_ENGINEERING',
    assignedOperatorId: 'op', dueAt: '2035-03-01T19:45:00.000Z' });
  expect(screen.getByText('Reschedule')).toBeDisabled();
  click('Refresh queue');
  await waitFor(() => expect(screen.getByText('Reschedule')).toBeEnabled());
  expect(api.opsPlanTicket).toHaveBeenCalledTimes(1);
});

it('allows the owner to switch desks without carrying over the previous plan', async () => {
  await openDesk('SUPER_ADMIN');
  click('Plan follow-up');
  click('Support');
  await screen.findByText('T-321');
  expect(screen.queryByText('Save in My work')).toBeNull();
  expect(api.opsEnquiries).toHaveBeenLastCalledWith('support', 0);
  expect(api.opsSetDemoStatus).not.toHaveBeenCalled();
});

it('routes an owner asking for a support draft to the support queue without creating one', async () => {
  vi.spyOn(api, 'opsAssignments').mockResolvedValue({
    revision: null, lastRun: null, open: [], grants: { trial: false, onboarding: false, renewal: false }, report: [],
  });
  api.opsAssistants.mockResolvedValue({
    sales: [], finance: [], used: 0, limit: 30, team: { work: [], urgent: { incidents: [], support: [], payments: [] }, reviewed: 0 },
    brief: { current: { at, leads: 0, invoices: 0, reviews: 0, incidents: 0, support: 0 }, morning: null, advice: { text: 'Check the queue.' } },
  });
  renderDesk('SUPER_ADMIN');
  fireEvent.change(await screen.findByLabelText('Ask your AI manager'), { target: { value: 'Draft a reply to a support ticket' } });
  click('Ask manager');
  click('Review support enquiries');
  expect(await screen.findByText('T-321')).toBeVisible();
  expect(api.opsEnquiries).toHaveBeenCalledWith('support', 0);
  expect(api.opsSupportDraft).not.toHaveBeenCalled();
});

it('preserves callback ownership and checks the saved timestamp before claiming success', async () => {
  api.opsEnquiries.mockResolvedValue({ ...sales, items: [{ ...lead, mine: true, reviewed: true }] });
  await openDesk('SALES');
  expect(screen.queryByText('Preview sales draft')).toBeNull();
  click('Plan follow-up');
  fireEvent.change(screen.getByLabelText('Follow-up day (IST)'), { target: { value: '2019-03-02' } });
  click('Save in My work');
  expect(screen.getByText(/Choose a future day/)).toBeVisible();
  expect(api.opsSetDemoStatus).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Follow-up day (IST)'), { target: { value: '2035-03-02' } });
  api.opsSetDemoStatus.mockResolvedValue({ request: { id: 'lead', assignedToUserId: 'op', followUpAt: '2035-03-02T18:30:00Z' } });
  click('Save in My work');
  expect(await screen.findByText(/Could not confirm/)).toBeVisible();
  expect(screen.queryByText(/Saved in My work/)).toBeNull();
});

it('lets owners review missed leads and late tickets without contacting customers or taking over staff work', async () => {
  vi.spyOn(api, 'opsAssignments').mockResolvedValue({
    revision: null, lastRun: at, open: [], grants: { trial: false, onboarding: false, renewal: false }, report: [],
  });
  api.opsAssistants.mockResolvedValue({
    sales: [], finance: [], used: 30, limit: 30,
    team: { work: [], urgent: { incidents: [], support: [], payments: [] }, reviewed: 0, attention: { sales: 1, support: 1 } },
    brief: { current: { at, leads: 0, invoices: 0, reviews: 0, incidents: 0, support: 0 }, morning: null, advice: { text: 'Check the queue.' } },
  });
  api.opsEnquiries.mockImplementation(async kind => kind === 'salesReview' ?
    { ...sales, kind, items: [{ ...lead, status: 'DEMO_DONE' }] } :
    { ...support, kind, items: [{ ...ticket, deadline: at, delegated: true, canDraft: false }] });
  renderDesk('SUPER_ADMIN');
  fireEvent.click(await screen.findByRole('button', { name: 'Review unscheduled leads (1)' }));
  expect(await screen.findByText('Demo completed')).toBeVisible();
  expect(api.opsEnquiries).toHaveBeenCalledWith('salesReview', 0);
  expect(screen.queryByText('Preview sales draft')).toBeNull();
  click('Plan follow-up');
  expect(screen.getByText('Save in My work')).toBeVisible();
  expect(api.opsSetDemoStatus).not.toHaveBeenCalled();
  click('Overdue tickets');
  expect(await screen.findByText('Reply overdue')).toBeVisible();
  expect(api.opsEnquiries).toHaveBeenCalledWith('supportReview', 0);
  expect(screen.getByText(/Assigned to staff/)).toBeVisible();
  expect(screen.queryByText('Plan follow-up')).toBeNull();
  click('Open ticket');
  expect(go).toHaveBeenCalledWith('tickets', {}, ticket.id);
  expect(api.opsSupportDraft).not.toHaveBeenCalled();
  expect(api.opsTicketReply).not.toHaveBeenCalled();
  expect(api.opsPlanTicket).not.toHaveBeenCalled();
});

it('distinguishes a missing scheduled check from a clear queue', async () => {
  await openDesk('SUPER_ADMIN');
  api.opsEnquiries.mockResolvedValue({ kind: 'supportReview', items: [], page: 0, at, unavailable: true });
  click('Overdue tickets');
  expect(await screen.findByText(/No current check/)).toBeVisible();
  expect(screen.queryByText('Nothing due in this queue.')).toBeNull();
  expect(screen.queryByText('Plan follow-up')).toBeNull();
});
