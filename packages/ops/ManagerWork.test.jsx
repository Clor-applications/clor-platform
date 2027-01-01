import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { demoCalendar, callbackDate } from './demoCalendar';
import { TeamManager } from './TeamManager';
import { businessRequest, campaignDraft } from './businessRequest';
import * as api from './api';

const at = '2026-12-31T00:00:00.000Z';
const lead = { id: 'lead', title: 'Test studio', updatedAt: at, receivedAt: at, products: 'CLOR People' };
const inbox = {
  data: { brief: { current: {} }, team: {}, centralEnabled: true }, reload: vi.fn(), onEnquiries: vi.fn(), preview: vi.fn(),
};
const go = vi.fn();
const show = () => render(<TeamManager inbox={inbox} assignments={{ switchRevision: at, report: [] }} go={go} />);
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const ask = words => { change('Ask your AI manager', words); click('Ask manager'); };
const task = () => within(screen.getByRole('region', { name: 'Business task' }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(api, 'opsEnquiries').mockImplementation(async (kind, page) => ({ kind, page, items: kind === 'sales' ? [lead] : [
    { ...lead, id: 'ticket', title: 'T-12', canDraft: true }, { ...lead, id: 'hold', title: 'T-13', canDraft: false },
  ] }));
  vi.spyOn(api, 'opsDemoTeam').mockResolvedValue({ team: [{ userId: 'staff', name: 'Asha' }] });
  vi.spyOn(api, 'opsSetDemoStatus').mockImplementation(async (id, input) => ({ request: { id, assignedToUserId: 'staff',
    demoAt: input.appointment.at, demoMinutes: input.appointment.minutes } }));
  vi.spyOn(api, 'opsReportPlan').mockResolvedValue({ plan: null });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('routes customer questions through the existing consent-aware reply and lead review flows', async () => {
  vi.spyOn(api, 'opsSupportDraft').mockResolvedValue({ text: 'Please check the login screen.', topic: 'Access', runId: 'run' });
  show();
  click('Customer queries');
  await screen.findByText('T-13');
  expect(screen.getAllByText('Suggest reply')).toHaveLength(1);
  expect(api.opsSupportDraft).not.toHaveBeenCalled();
  click('Suggest reply');
  await screen.findByText('Please check the login screen.');
  click('Continue in ticket');
  expect(go).toHaveBeenCalledWith('tickets', {}, 'ticket');
  expect(api.opsSupportDraft).toHaveBeenCalledTimes(1);
  click('Discard');
  await screen.findByText('Suggest reply');
  click('Sales enquiries');
  await screen.findByText('Test studio');
  click('Preview reply');
  expect(inbox.preview).toHaveBeenCalledWith('sales', { ...lead, company: lead.title });
  expect(api.opsReportPlan).not.toHaveBeenCalled();
});

it('prefills a demo in IST and saves only the explicitly reviewed appointment', async () => {
  show();
  ask('Schedule a meeting tomorrow at 3:30 pm');
  await screen.findByText('Select enquiry');
  click('Select enquiry');
  await screen.findByLabelText('Host');
  expect(screen.getByLabelText('Start time (IST)')).toHaveValue('15:30');
  const date = screen.getByLabelText('Demo date (IST)').value;
  expect(date).toBeTruthy();
  change('Host', 'staff');
  click('Review booking');
  expect(api.opsSetDemoStatus).not.toHaveBeenCalled();
  change('Ask your AI manager', 'another request');
  expect(screen.getByText('Confirm booking')).toBeDisabled();
  change('Ask your AI manager', '');
  click('Confirm booking');
  await screen.findByText('Demo saved in My work');
  expect(api.opsSetDemoStatus).toHaveBeenCalledExactlyOnceWith('lead', {
    reviewedAt: at, assistantRevision: at, assignedToUserId: 'staff',
    appointment: { at: date + 'T10:00:00.000Z', minutes: 30 },
  });
  expect(inbox.reload).toHaveBeenCalledOnce();
  expect(api.opsReportPlan).not.toHaveBeenCalled();
});

it('requires another review after a time conflict and never retries an uncertain booking', async () => {
  api.opsSetDemoStatus.mockRejectedValueOnce({ code: 'DEMO_OVERLAP' }).mockRejectedValueOnce(new Error('network'));
  show();
  ask('Book a demo tomorrow at 12 pm');
  await screen.findByText('Select enquiry');
  click('Select enquiry');
  await screen.findByLabelText('Host');
  change('Host', 'staff');
  click('Review booking');
  click('Confirm booking');
  await screen.findByText(/already has a demo/);
  change('Start time (IST)', '14:00');
  click('Review booking');
  click('Confirm booking');
  await screen.findByText(/Booking unconfirmed/);
  expect(screen.queryByText('Confirm booking')).toBeNull();
  expect(inbox.reload).not.toHaveBeenCalled();
  expect(api.opsSetDemoStatus).toHaveBeenCalledTimes(2);
});

it('uses follow-up context to switch the agenda day without reserving a slot', async () => {
  vi.spyOn(api, 'opsDemoAgenda').mockResolvedValue({ date: '2026-12-31', items: [] });
  show();
  ask('Show my meetings today');
  await screen.findByText(/No CLOR demos/);
  ask('What about tomorrow?');
  await waitFor(() => expect(api.opsDemoAgenda).toHaveBeenLastCalledWith('tomorrow'));
  expect(api.opsSetDemoStatus).not.toHaveBeenCalled();
});

it('plans a campaign from reviewed product details and carries the audience into channel edits', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  show();
  ask('Plan a LinkedIn campaign for chartered accountants in Bangalore');
  expect(task().getByLabelText('Audience')).toHaveValue('Accounting firms');
  expect(task().getByLabelText('Location')).toHaveValue('Bengaluru');
  ask('Make it email');
  expect(task().getByLabelText('Channel')).toHaveValue('Email');
  expect(task().getByLabelText('Campaign copy')).toHaveTextContent(/Subject: A CLOR Books walkthrough for accounting firms in Bengaluru/);
  expect(writeText).not.toHaveBeenCalled();
  click('Review complete · Copy draft');
  await screen.findByText(/Draft copied/);
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('utm_source=email&utm_medium=email&utm_campaign=clor-books-accounting-firms-bengaluru-'));
  expect(api.opsReportPlan).not.toHaveBeenCalled();
  expect(api.opsEnquiries).not.toHaveBeenCalled();
  const plan = businessRequest('Draft a payroll campaign for HR teams');
  expect(campaignDraft(plan, new Date('2026-12-31T19:00:00Z')).tag).toBe('clor-payroll-hr-teams-all-locations-2027-01-01');
});

it('reports acquisition outcomes and preserves IST boundaries on drilldown', async () => {
  vi.spyOn(api, 'opsMarketingReport').mockImplementation(async days => ({ days, start: '2026-12-24T18:30:00Z', at,
    totals: { leads: 10, booked: 2, linked: 3 }, rows: [{ source: 'linkedin', campaign: 'clor-books', leads: 10, booked: 2, linked: 3 }] }));
  show();
  ask('Show marketing results');
  await screen.findByText('clor-books');
  ask('Last 7 days');
  await screen.findByText('clor-books');
  expect(api.opsMarketingReport).toHaveBeenLastCalledWith(7);
  click('View requests');
  expect(go).toHaveBeenCalledWith('demos', { dateBy: 'received', from: '2026-12-25', to: '2026-12-31' });
});

it.each(['Send a campaign', 'Invite everyone to a meeting tomorrow', 'Do not book a demo',
  'Schedule a demo for staff@example.com', 'Cancel the meeting tomorrow'])('does not prepare an action for %s', text => {
  expect(businessRequest(text)).toBeNull();
});

it('loads a versioned timeline on demand and opens a related company ticket', async () => {
  vi.spyOn(api, 'opsCustomerHistory').mockResolvedValue({ opened: at, events: [{ at, label: 'Customer message' }],
    related: [{ id: 'related', number: 42, createdAt: at, product: 'CLOR Books', status: 'SOLVED' }] });
  show();
  ask('Show customer history');
  await screen.findByText('T-12');
  expect(api.opsCustomerHistory).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByText('Customer history')[0]);
  await screen.findByText('Customer message');
  expect(api.opsCustomerHistory).toHaveBeenCalledWith({ id: 'ticket', updatedAt: at, kind: 'support' });
  click('T-42');
  expect(go).toHaveBeenCalledWith('tickets', {}, 'related');
  click('Hide history');
  expect(screen.queryByText('T-42')).toBeNull();
});

it('keeps held leads out of the booking and preview actions', async () => {
  api.opsEnquiries.mockResolvedValue({ kind: 'sales', page: 0, items: [{ ...lead, held: true }] });
  show();
  ask('Show sales history');
  await screen.findByText('Contact on hold');
  expect(screen.queryByText('Plan demo')).toBeNull();
  expect(screen.queryByText('Preview reply')).toBeNull();
});

it('uses only public wording for WhatsApp and never sends the suggestion automatically', async () => {
  vi.spyOn(api, 'opsChannelStatus').mockResolvedValue({ whatsapp: true });
  vi.spyOn(api, 'opsInbox').mockResolvedValue([{ id: 'm', receivedAt: at, senderHint: '5555' }]);
  vi.spyOn(api, 'opsMessage').mockResolvedValue({ text: 'Tell me about Books PRIVATE', replyUntil: at });
  show();
  ask('Show WhatsApp messages');
  await screen.findByText('Read message');
  expect(api.opsMessage).not.toHaveBeenCalled();
  click('Read message');
  await screen.findByText('Use public answer');
  click('Use public answer');
  const value = screen.getByLabelText('Reply to sender ending in 5555').value;
  expect(value).toContain('https://clor.in/products/books');
  expect(value).not.toContain('PRIVATE');
  expect(api.opsMessage).toHaveBeenCalledExactlyOnceWith('m', 'read');
  expect(api.opsReportPlan).not.toHaveBeenCalled();
});

it('keeps the inbox closed while the WhatsApp switch is off', async () => {
  vi.spyOn(api, 'opsChannelStatus').mockResolvedValue({ whatsapp: false });
  vi.spyOn(api, 'opsInbox').mockResolvedValue([]);
  show();
  ask('Open WhatsApp inbox');
  await screen.findByText(/WhatsApp is off/);
  expect(api.opsInbox).not.toHaveBeenCalled();
});

it('reserves a follow-up only when selected and offers the calendar file after confirmation', async () => {
  api.opsSetDemoStatus.mockImplementation(async (id, input) => ({ request: { id, assignedToUserId: 'staff',
    demoAt: input.appointment.at, demoMinutes: input.appointment.minutes, followUpAt: input.followUpAt } }));
  show();
  ask('Book a demo tomorrow at 11:45 pm');
  await screen.findByText('Select enquiry');
  click('Select enquiry');
  await screen.findByLabelText('Host');
  change('Host', 'staff');
  fireEvent.click(screen.getByRole('checkbox', { name: /Schedule a host follow-up/ }));
  click('Review booking');
  expect(screen.getByText(/Also schedule a callback/)).toBeVisible();
  expect(screen.queryByText('Download .ics')).toBeNull();
  click('Confirm booking');
  await screen.findByText(/Host follow-up saved/);
  const input = api.opsSetDemoStatus.mock.calls[0][1];
  expect(Date.parse(input.followUpAt) - Date.parse(input.appointment.at)).toBe((24 * 60 + 15) * 60000);
  expect(screen.getByText('Download .ics')).toHaveAttribute('download', 'clor-demo.ics');
});

it('exports UTC times across midnight and excludes free text and recipients', () => {
  const demoAt = '2026-12-31T23:45:00+05:30';
  const item = { id: 'demo', demoAt, demoMinutes: 30, company: 'PRIVATE_COMPANY\r\nATTENDEE:user@example.com' };
  expect(callbackDate(Date.parse(demoAt), 30)).toBe('2027-01-01T18:30:00.000Z');
  const file = demoCalendar(item, at);
  expect(file).toContain('DTSTART:20261231T181500Z\r\nDTEND:20261231T184500Z');
  expect(file).toContain('TRIGGER:-PT15M');
  expect(file).not.toMatch(/PRIVATE_COMPANY|ATTENDEE|ORGANIZER|example.com/);
  expect(demoCalendar({ ...item, id: item.company })).toBeNull();
});

it('compares a demo on request and requires an explicit direction after every change', async () => {
  const local = { at: '2099-01-01T04:00:00.000Z', minutes: 30 };
  const google = { at: '2099-01-01T05:00:00.000Z', minutes: 45 };
  const agenda = vi.spyOn(api, 'opsDemoAgenda').mockResolvedValue({ date: '2099-01-01', googleCalendar: true,
    items: [{ ...lead, company: lead.title, demoAt: local.at, demoMinutes: local.minutes }] });
  const sync = vi.spyOn(api, 'opsGoogleCalendar')
    .mockResolvedValueOnce({ local, google: null, review: 'first' })
    .mockResolvedValueOnce({ synced: 'push' })
    .mockResolvedValueOnce({ local, google, review: 'second' })
    .mockRejectedValueOnce({ status: 409 })
    .mockResolvedValueOnce({ local, google, review: 'third' })
    .mockResolvedValueOnce({ synced: 'pull' })
    .mockResolvedValueOnce({ local, google: local, matches: true, review: 'last' });
  show();
  ask('Show Google Calendar tomorrow');
  await screen.findByText('Compare Google Calendar');
  expect(agenda).toHaveBeenCalledWith('tomorrow');
  expect(sync).not.toHaveBeenCalled();
  click('Compare Google Calendar');
  await screen.findByText('No linked Google event');
  expect(sync).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Use Google time in CLOR')).toBeNull();
  click('Create Google event');
  await screen.findByText(/Google Calendar now matches/);
  expect(sync).toHaveBeenLastCalledWith('lead', { action: 'push', updatedAt: at, review: 'first' });
  click('Compare Google Calendar');
  await screen.findByText('Use CLOR time in Google');
  click('Use Google time in CLOR');
  await screen.findByText(/Check both times/);
  expect(screen.queryByText('Use Google time in CLOR')).toBeNull();
  click('Compare Google Calendar');
  await screen.findByText('Use Google time in CLOR');
  click('Use Google time in CLOR');
  await waitFor(() => expect(agenda).toHaveBeenCalledTimes(2));
  expect(sync).toHaveBeenLastCalledWith('lead', { action: 'pull', updatedAt: at, review: 'third' });
  await screen.findByText('Compare Google Calendar');
  click('Compare Google Calendar');
  await screen.findByText('Times match');
  expect(screen.queryByText('Use CLOR time in Google')).toBeNull();
});

it('prepares three channel drafts from the fresh Sales check, retaining one weekly tag until review', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const marketing = { monday: '2026-12-28', product: 'Payroll', audience: 'HR teams' };
  const panel = focus => <TeamManager go={go} assignments={{ switchRevision: at, report: [] }}
    inbox={{ ...inbox, data: { ...inbox.data, team: { marketing: focus } } }} />;
  const { rerender } = render(panel(null));
  expect(screen.queryByText('Review this week’s campaign')).toBeNull();
  rerender(panel(marketing));
  click('Review this week’s campaign');
  const copy = () => task().getByLabelText('Campaign copy');
  for (const channel of ['LinkedIn', 'Email', 'WhatsApp']) {
    click(channel);
    expect(copy()).toHaveTextContent('utm_source=' + channel.toLowerCase());
    expect(copy()).toHaveTextContent('utm_campaign=clor-payroll-hr-teams-all-locations-2026-12-28');
  }
  expect(writeText).not.toHaveBeenCalled();
  click('Review complete · Copy draft');
  await screen.findByText(/Draft copied/);
  expect(writeText).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('utm_source=whatsapp'));
  rerender(panel(null));
  expect(screen.queryByLabelText('Campaign copy')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(/weekly plan has changed/);
});

it('opens the digital team for a calendar request and separates edits, approvals and manual distribution', async () => {
  const monday = '2027-01-04';
  const link = 'https://clor.in/demo?utm_source=linkedin&utm_campaign=clor-team-books-' + monday;
  const copy = 'First version\n\n' + link;
  const item = { source: 'linkedin', date: monday, role: 'Social writer', format: 'LinkedIn post', copy, text: copy,
    state: 'draft', revision: null, version: 'v1', leads: 3, booked: 1, linked: 0 };
  const week = { monday, product: 'Books', title: 'One receipt, two invoices', items: [item], sourcePage: 'https://clor.in/products/books' };
  vi.spyOn(api, 'opsMarketingCalendar').mockResolvedValue({ current: monday, weeks: [week] });
  const review = vi.spyOn(api, 'opsReviewMarketing').mockImplementation(async input => ({ ...input, revision: 'next' }));
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  show();
  click('Marketing team');
  await screen.findByText('CLOR Books · One receipt, two invoices');
  expect(screen.getByText(/brought in 3 of 3/)).toBeInTheDocument();
  expect(screen.queryByText('Copy approved text')).toBeNull();
  expect(review).not.toHaveBeenCalled();
  click('Edit copy');
  change('Edit copy', 'New version');
  expect(screen.getByLabelText('Campaign week (IST)')).toBeDisabled();
  click('Save copy');
  await screen.findByText(/Saved · Draft/);
  expect(review).toHaveBeenCalledWith({ state: 'draft', revision: null, switchRevision: at, monday,
    version: 'v1', source: 'linkedin', copy: 'New version\n\n' + link });
  click('Approve for manual use');
  await screen.findByText('Copy approved text');
  expect(review).toHaveBeenLastCalledWith({ state: 'approved', revision: 'next', switchRevision: at, monday, version: 'v1', source: 'linkedin' });
  expect(writeText).not.toHaveBeenCalled();
  click('Copy approved text');
  expect(writeText).toHaveBeenCalledWith('New version\n\n' + link);
  click('I shared this manually');
  await screen.findByText(/Saved · Shared manually/);
  expect(api.opsReportPlan).not.toHaveBeenCalled();
  expect(businessRequest('show my content calendar')).toEqual({ work: 'studio' });
  expect(businessRequest('publish my marketing calendar')).toBeNull();
});

it('keeps a stale marketing decision out of the approved queue', async () => {
  const monday = '2027-01-04';
  const item = { source: 'email', date: monday, role: 'Email marketer', format: 'Opt-in email', copy: 'First', text: 'First',
    state: 'draft', revision: null, version: 'v1', leads: 0, booked: 0, linked: 0 };
  vi.spyOn(api, 'opsMarketingCalendar').mockResolvedValue({ current: monday, weeks: [{ monday, items: [item] }] });
  vi.spyOn(api, 'opsReviewMarketing').mockRejectedValue({ status: 409, message: 'The draft changed.' });
  show();
  ask('Open the digital marketing team');
  await screen.findByText('Approve for manual use');
  click('Approve for manual use');
  await screen.findByRole('alert');
  expect(screen.queryByText('Copy approved text')).toBeNull();
  expect(screen.getByText(/No tagged enquiries/)).toBeInTheDocument();
});

it('uses the prior product campaign to prioritise a channel without recommending ad spend', async () => {
  const monday = '2027-01-04';
  const items = ['linkedin', 'google', 'youtube'].map(source => ({ source, date: monday, role: source, format: source,
    copy: 'Draft for ' + source, text: 'Draft for ' + source, state: 'draft', leads: 0, booked: 0, linked: 0 }));
  const previous = { product: 'Books', monday: '2026-12-07', items: items.map((item, i) =>
    ({ ...item, leads: [4, 9, 2][i], linked: [0, 5, 1][i] })) };
  vi.spyOn(api, 'opsMarketingCalendar').mockResolvedValue({ current: monday, weeks: [previous, { product: 'Books', monday, items }] });
  show();
  click('Marketing team');
  await screen.findByText('Draft for youtube');
  expect(screen.getByText(/Suggested first review · youtube/)).toBeInTheDocument();
  expect(screen.queryByText('Draft for google')).toBeNull();
});

it('lets the owner verify Calendar permissions on an empty day without a booking', async () => {
  vi.spyOn(api, 'opsDemoAgenda').mockResolvedValue({ date: '2027-01-02', googleCalendar: true, items: [] });
  const check = vi.spyOn(api, 'opsCalendarCheck').mockResolvedValue({ checkedAt: at, canSync: true });
  show();
  ask('Google Calendar today');
  await screen.findByText('Check Google Calendar access');
  expect(check).not.toHaveBeenCalled();
  click('Check Google Calendar access');
  await screen.findByText(/confirmed write access/);
  expect(check).toHaveBeenCalledTimes(1);
  expect(api.opsSetDemoStatus).not.toHaveBeenCalled();
});

it('keeps the private model alternative separate from the saved marketing copy', async () => {
  const monday = '2027-01-18';
  const hook = 'How do you check a payment?';
  const text = hook + '\n\nExample\n\nhttps://clor.in/demo?utm_source=linkedin&utm_medium=social&utm_campaign=clor-team-books-' + monday;
  const item = { source: 'linkedin', state: 'draft', format: 'LinkedIn post', date: monday, text, copy: text, leads: 0 };
  const opening = { text: 'What happens when a payment covers two invoices?', source: 'server-model' };
  const week = { monday, hook, opening, items: [item], topic: 'receipts', search: 'bank reconciliation software' };
  vi.spyOn(api, 'opsMarketingCalendar').mockResolvedValue({ current: monday, weeks: [week] });
  const save = vi.spyOn(api, 'opsReviewMarketing');
  show();
  click('Marketing team');
  await screen.findByText(opening.text);
  expect(screen.getByLabelText('Marketing copy')).toHaveTextContent(hook);
  click('Try this opening in editor');
  expect(screen.getByLabelText('Edit copy').value).toContain(opening.text);
  click('Cancel edit');
  expect(screen.getByLabelText('Marketing copy')).toHaveTextContent(hook);
  expect(save).not.toHaveBeenCalled();
});
