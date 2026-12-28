import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ accounts: vi.fn(), signups: vi.fn(), extend: vi.fn(), grant: vi.fn(), resend: vi.fn() }));
vi.mock('./api', () => ({
  opsAccounts: (p) => api.accounts(p),
  opsSignups: (p) => api.signups(p),
  opsExtendTrial: (...args) => api.extend(...args),
  /* Trials no longer imports this; the mock stays so a test can prove nothing is granted. */
  opsGrantPlan: (id, body) => api.grant(id, body),
  opsResendSignup: (...args) => api.resend(...args),
}));
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: vi.fn(), notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
import { confirmDialog, notify } from '@ui/components/ui/notify';

import { quoteBack, quoteOrigin } from './trialQuoteRoute';
import { Trials } from './Trials';
import { daysLeft } from './trialDays';

const DAY = 86_400_000;
const rao = { id: 'a1', name: 'Rao Textiles', code: '4831920657', owner: { name: 'Asha Rao', email: 'asha@rao.in' }, apps: ['accounting', 'people', 'attendance'], plan: 'trialing', trialVersion: '2026-12-01T12:00:00.000Z', trialEndsAt: new Date(Date.now() + 3 * DAY).toISOString(), lastActiveAt: null, companies: 1, users: 1 };
const signups = {
  total: 2,
  page: 0,
  pageSize: 25,
  counts: { PENDING: 1, CONFIRMED: 1 },
  offer: { apps: [{ code: 'accounting', name: 'Books' }, { code: 'people', name: 'People' }], trialDays: 14, planCode: null, source: 'default' },
  signups: [
    { id: 's1', updatedAt: '2026-11-09T05:00:00.000Z', email: 'new@one.in', app: 'people', status: 'PENDING', sendCount: 1, createdAt: '2026-11-09T05:00:00Z', accountId: null },
    { id: 's2', email: 'asha@rao.in', app: 'accounting', status: 'CONFIRMED', sendCount: 1, createdAt: '2026-11-08T05:00:00Z', accountId: 'a1', companyName: 'Rao Textiles', apps: ['accounting', 'people', 'attendance'], trialDays: 14 },
  ],
};

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.accounts.mockResolvedValue({ total: 1, page: 0, pageSize: 25, trialsEndingIn7d: 1, accounts: [rao] });
  api.signups.mockResolvedValue(signups);
  confirmDialog.mockReset().mockResolvedValue(true);
  vi.clearAllMocks();
});

describe('Trials in the operator console', () => {
  it('keeps a requested demo callback visible when the trial follow-up was declined', async () => {
    api.accounts.mockResolvedValue({ total: 1, page: 0, pageSize: 25, accounts: [{ ...rao,
      trialDeclined: true, trialContact: { declined: true, next: null, demo: '2030-01-09' } }] });
    render(<Trials role="SUPPORT" openAccount={() => {}} />);
    expect(await screen.findByText('Follow-ups stopped for this trial')).toBeVisible();
    expect(screen.getByText(/Demo callback scheduled for 9 Jan 2030/)).toBeVisible();
    expect(screen.queryByText(/Trial follow-up planned/)).toBeNull();
  });

  it('counts the days left in plain words', () => {
    expect(daysLeft(new Date(Date.now() + 3 * DAY).toISOString())).toBe('3 days left');
    expect(daysLeft(new Date(Date.now() + 0.5 * DAY).toISOString())).toBe('1 day left');
    expect(daysLeft(new Date(Date.now() - 0.2 * DAY).toISOString())).toBe('ended less than a day ago');
    expect(daysLeft(new Date(Date.now() - 1.5 * DAY).toISOString())).toBe('ended 1 day ago');
    expect(daysLeft(new Date(Date.now() - 2.5 * DAY).toISOString())).toBe('ended 2 days ago');
  });

  it('lists accounts on trial with the days left, and the sign-ups from clor.in with what the offer is', async () => {
    render(<Trials role="SUPPORT" openAccount={() => {}} />);
    expect((await screen.findAllByRole('button', { name: 'Rao Textiles' })).length).toBe(2);
    /* Soonest to end first is the order asked for, from the first page. */
    expect(api.accounts).toHaveBeenCalledWith({ status: 'trialing', sort: 'trialEnd', page: 0, endingWithin: undefined });
    expect(screen.getByText('1 on trial · 1 ending within a week')).toBeInTheDocument();
    expect(screen.getByText('3 days left')).toBeInTheDocument();
    expect(screen.getByText('Books, People, Attendance')).toBeInTheDocument();
    expect(screen.getByText(/A trial from clor.in runs 14 days with Books, People\. No prices are published yet/)).toBeInTheDocument();
    expect(screen.getByText('new@one.in')).toBeInTheDocument();
    expect(screen.getByText('Awaiting setup')).toBeInTheDocument();
    expect(screen.getByText('Account made')).toBeInTheDocument();
    /* Support sends a link again, but neither extends nor converts. */
    expect(screen.queryByRole('button', { name: 'Extend trial' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set up paid plan' })).not.toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Send link again' });
    confirmDialog.mockResolvedValueOnce(false);
    fireEvent.click(button);
    await waitFor(() => expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/new@one.in.*previous link/i) })));
    expect(api.resend).not.toHaveBeenCalled();
    api.resend.mockResolvedValue({ signup: { ...signups.signups[0], sendCount: 2 }, delivery: 'SENT' });
    fireEvent.click(button);
    await waitFor(() => expect(api.resend).toHaveBeenCalledWith('s1', signups.signups[0].updatedAt));
    expect(notify.success).toHaveBeenCalledTimes(1);
  });

  it('pages through every trial, and takes both counts from the server, not from the page shown', async () => {
    const row = (i) => ({ ...rao, id: `a${i}`, name: `Trial ${i}`, trialEndsAt: new Date(Date.now() + 20 * DAY).toISOString() });
    api.accounts.mockImplementation(({ page }) => Promise.resolve({ total: 60, page, pageSize: 25, trialsEndingIn7d: 9, accounts: [row(page * 25 + 1)] }));
    render(<Trials role="SUPPORT" openAccount={() => {}} />);
    expect(await screen.findByRole('button', { name: 'Trial 1' })).toBeInTheDocument();
    /* Nothing on this page ends within a week; nine trials do. */
    expect(screen.getByText('60 on trial · 9 ending within a week')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('button', { name: 'Trial 26' })).toBeInTheDocument();
    expect(api.accounts).toHaveBeenLastCalledWith({ status: 'trialing', sort: 'trialEnd', page: 1, endingWithin: undefined });
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
    /* The sign-ups are not read again for a new page of accounts. */
    expect(api.signups).toHaveBeenCalledTimes(1);
  });

  it('searches and pages sign-ups independently and restores the view after opening a customer', async () => {
    const views = new Map();
    api.signups.mockImplementation(async ({ page, q }) => ({
      ...signups, total: q ? 1 : 26, counts: { EXPIRED: q ? 1 : 26 },
      signups: [{ ...signups.signups[0], status: 'EXPIRED', email: q || `page${page}@example.com` }],
    }));
    const { unmount } = render(<Trials views={views} role="SALES" />);
    fireEvent.change(await screen.findByLabelText('Sign-up status'), { target: { value: 'EXPIRED' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await screen.findByText('page1@example.com');
    expect(screen.queryByRole('button', { name: 'Send link again' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search sign-ups'), { target: { value: 'rao@example.com' } });
    expect(screen.queryByText('page1@example.com')).not.toBeInTheDocument();
    await screen.findByText('rao@example.com');
    expect(api.signups).toHaveBeenLastCalledWith({ status: 'EXPIRED', page: 0, q: 'rao@example.com' });
    expect(api.accounts).toHaveBeenCalledTimes(1);
    unmount();
    render(<Trials views={views} role="SALES" />);
    expect(screen.getByLabelText('Search sign-ups')).toHaveValue('rao@example.com');
    expect(screen.getByLabelText('Sign-up status')).toHaveValue('EXPIRED');
  });

  it('keeps trials usable while sign-ups need a retry', async () => {
    api.signups.mockRejectedValueOnce(new Error('Temporary failure'));
    render(<Trials role="SUPPORT" />);
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Rao Textiles' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('new@one.in');
    expect(api.accounts).toHaveBeenCalledTimes(1);
  });

  it('has no pager when every trial fits on one page', async () => {
    render(<Trials role="SUPPORT" openAccount={() => {}} />);
    await screen.findAllByRole('button', { name: 'Rao Textiles' });
    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument();
  });

  it('opens narrowed to the trials ending this week when Overview sends it, and widens on request', async () => {
    render(<Trials role="SUPPORT" openAccount={() => {}} ending="7" />);
    await screen.findAllByRole('button', { name: 'Rao Textiles' });
    expect(api.accounts).toHaveBeenCalledWith({ status: 'trialing', sort: 'trialEnd', page: 0, endingWithin: 7 });
    expect(screen.getByText('1 ending in the next 7 days')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show every trial' }));
    await waitFor(() => expect(api.accounts).toHaveBeenLastCalledWith({ status: 'trialing', sort: 'trialEnd', page: 0, endingWithin: undefined }));
    expect(await screen.findByText('1 on trial · 1 ending within a week')).toBeInTheDocument();
  });

  it('lets Billing extend a trial with a reason', async () => {
    api.extend.mockResolvedValue({ trialEndsAt: new Date(Date.now() + 17 * DAY).toISOString() });
    render(<Trials role="BILLING" openAccount={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Extend trial' }));
    expect(await screen.findByRole('heading', { name: 'Extend the trial' })).toBeInTheDocument();
    const extend = screen.getAllByRole('button', { name: 'Extend trial' }).pop();
    expect(extend).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Asked for a week more' } });
    fireEvent.click(extend);
    await waitFor(() => expect(api.extend).toHaveBeenCalledWith('a1', 14, 'Asked for a week more', { reviewedEnd: rao.trialEndsAt, trialVersion: rao.trialVersion }));
  });

  it('sends Billing to the account’s Subscription tab for a paid plan, and grants nothing from the list', async () => {
    const openAccount = vi.fn();
    const openSubscription = vi.fn();
    render(<Trials role="BILLING" openAccount={openAccount} openSubscription={openSubscription} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up paid plan' }));
    expect(openSubscription).toHaveBeenCalledWith('a1');
    expect(openAccount).not.toHaveBeenCalled();
    /* No drawer, no free grant, and no button that calls a free plan paid. */
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Convert' })).not.toBeInTheDocument();
    expect(api.grant).not.toHaveBeenCalled();
  });
});

it('preserves a trial search and quote status independently of sign-ups and opens only the linked lead', async () => {
  const views = new Map(), go = vi.fn();
  const trialQuote = { requestId: 'lead', validThrough: '2027-02-28', state: 'expired' };
  api.accounts.mockResolvedValue({ total: 1, accounts: [{ ...rao, trialQuote }] });
  const first = render(<Trials views={views} go={go} role="BILLING" ending="7" />);
  fireEvent.change(screen.getByLabelText('Search trial accounts'), { target: { value: 'Rao' } });
  fireEvent.change(screen.getByLabelText('Trial quote status'), { target: { value: 'expired' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Compare quote' }));
  expect(go).toHaveBeenCalledWith('demos', { from: 'trials', ending: '7' }, 'lead');
  expect(api.accounts).toHaveBeenLastCalledWith({ q: 'Rao', status: 'trialing', sort: 'trialEnd', page: 0, endingWithin: 7, trialQuote: 'expired' });
  expect(screen.queryByText('Set up paid plan')).toBeNull();
  expect(api.signups).toHaveBeenCalledTimes(1);
  first.unmount();
  api.accounts.mockResolvedValueOnce({ total: 0, accounts: [] });
  render(<Trials views={views} go={go} role="BILLING" ending="7" />);
  expect(screen.getByLabelText('Search trial accounts')).toHaveValue('Rao');
  expect(screen.getByLabelText('Trial quote status')).toHaveValue('expired');
  fireEvent.click(await screen.findByRole('button', { name: 'Clear trial filters' }));
  await screen.findByRole('button', { name: 'Compare quote' });
  expect(api.accounts).toHaveBeenLastCalledWith({ status: 'trialing', sort: 'trialEnd', page: 0, endingWithin: 7, trialQuote: 'all' });
});

it('separates a different change from quote approval and opens the linked request', async () => {
  const go = vi.fn();
  const trialQuote = { requestId: 'lead', state: 'blocked', validThrough: '2099-02-01',
    decision: { expiresAt: '2099-01-01T20:30:00Z', mine: false, canDecide: false } };
  api.accounts.mockResolvedValue({ total: 1, accounts: [{ ...rao, trialQuote }] });
  render(<Trials role="SALES" go={go} />);
  fireEvent.change(screen.getByLabelText('Trial quote status'), { target: { value: 'blocked' } });
  const check = await screen.findByRole('button', { name: 'Check other change' });
  expect(api.accounts).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'decisionEnd', trialQuote: 'blocked', page: 0 }));
  expect(screen.getByText(/2 Jan 2099.*2:00.*IST/)).toBeVisible();
  expect(screen.getByText(/Ask Billing to review/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /View quote|Extend trial/ })).toBeNull();
  fireEvent.click(check);
  expect(go).toHaveBeenCalledWith('demos', { from: 'trials' }, 'lead');
});

it.each([
  [true, false, /You asked.*another reviewer/],
  [false, true, /You can review/],
  [false, false, /Ask Billing to review/],
])('explains a trial decision to the assigned role without offering approval %s %s', async (mine, canDecide, prompt) => {
  const trialQuote = { requestId: 'lead', state: 'pending', validThrough: '2099-02-01',
    decision: { expiresAt: '2099-01-01T20:30:00Z', mine, canDecide } };
  api.accounts.mockResolvedValue({ total: 1, accounts: [{ ...rao, trialQuote }] });
  render(<Trials role={mine || canDecide ? 'BILLING' : 'SALES'} go={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Trial quote status'), { target: { value: 'pending' } });
  expect(await screen.findByText(prompt)).toBeVisible();
  expect(screen.getByText(/2 Jan 2099.*2:00.*IST/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  expect(api.accounts).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'decisionEnd', trialQuote: 'pending' }));
});

it('stops suggesting review when a deadline has passed and keeps the request available', async () => {
  const trialQuote = { requestId: 'lead', state: 'pending', validThrough: '2099-02-01',
    decision: { expiresAt: '2020-01-01T00:00:00Z', mine: false, canDecide: true } };
  api.accounts.mockResolvedValue({ total: 1, accounts: [{ ...rao, trialQuote }] });
  render(<Trials role="BILLING" go={vi.fn()} />);
  expect(await screen.findByText(/Check the latest decision/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'View quote' })).toBeVisible();
  expect(screen.queryByText(/You can review/)).toBeNull();
});

it('shows Sales pending decisions without granting account controls and hides quote actions for Support', async () => {
  const trialQuote = { requestId: 'lead', state: 'pending', validThrough: '2099-01-01' };
  api.accounts.mockResolvedValue({ total: 1, accounts: [{ ...rao, trialQuote }] });
  const view = render(<Trials role="SALES" go={vi.fn()} />);
  await screen.findByRole('button', { name: 'View quote' });
  expect(screen.queryByRole('button', { name: 'Extend trial' })).toBeNull();
  view.rerender(<Trials role="SUPPORT" go={vi.fn()} />);
  await screen.findByText('3 days left');
  expect(screen.queryByLabelText('Trial quote status')).toBeNull();
  expect(screen.queryByRole('button', { name: 'View quote' })).toBeNull();
  expect(api.accounts.mock.lastCall[0]).not.toHaveProperty('trialQuote');
});

it.each([
  [{ status: 409 }, /This trial changed/],
  [{ status: 409, code: 'FOLLOW_UP_CONFLICT' }, /Ask Billing to check both records/],
  [{ network: true }, /could not confirm the change/],
  [null, /could not confirm the change/],
])('requires a fresh review after an uncertain or conflicting save %j', async (failure, message) => {
  if (failure) api.extend.mockRejectedValue(failure);
  else api.extend.mockResolvedValue({});
  render(<Trials role="BILLING" openAccount={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Extend trial' }));
  fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Requested more time' } });
  const submit = screen.getAllByRole('button', { name: 'Extend trial' }).pop();
  fireEvent.click(submit);
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.queryByLabelText('Why')).toBeNull();
  expect(screen.getByText(/You requested 14 extra days/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Review latest trial' }));
  await waitFor(() => expect(api.accounts).toHaveBeenCalledTimes(2));
  expect(api.extend).toHaveBeenCalledTimes(1);
});

it('requires a current review even if a previous release only supplied an end date', async () => {
  api.accounts.mockResolvedValue({ total: 1, accounts: [{ ...rao, trialVersion: undefined }] });
  render(<Trials role="BILLING" openAccount={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Extend trial' }));
  expect(screen.queryByLabelText('Why')).toBeNull();
  expect(screen.getByRole('button', { name: 'Refresh trial details' })).toBeEnabled();
  expect(api.extend).not.toHaveBeenCalled();
});

it('keeps stalled trials and quote searches together when returning from pricing', async () => {
  const views = new Map(), go = vi.fn();
  const trialQuote = { requestId: 'demo', validThrough: '2027-02-28', state: 'expired' };
  api.accounts.mockResolvedValue({ total: 1, accounts: [{ ...rao, trialQuote, trialDeclined: true }] });
  const props = { views, go, role: 'SALES', activity: 'stalled' };
  const first = render(<Trials {...props} />);
  expect(screen.getByRole('checkbox', { name: 'Stalled trials only' })).toBeChecked();
  fireEvent.change(screen.getByLabelText('Search trial accounts'), { target: { value: 'Rao' } });
  fireEvent.change(screen.getByLabelText('Trial quote status'), { target: { value: 'expired' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Compare quote' }));
  expect(screen.getByText(/Follow-ups stopped/)).toBeVisible();
  expect(api.accounts).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'Rao', status: 'stalled', trialQuote: 'expired', page: 0 }));
  expect(go).toHaveBeenCalledWith('demos', { from: 'trials', activity: 'stalled' }, 'demo');
  quoteBack(quoteOrigin(go.mock.calls[0][1]), go).back();
  expect(go).toHaveBeenLastCalledWith('trials', { activity: 'stalled' });
  first.unmount();
  render(<Trials {...props} />);
  expect(screen.getByLabelText('Search trial accounts')).toHaveValue('Rao');
  expect(screen.getByLabelText('Trial quote status')).toHaveValue('expired');
  fireEvent.click(screen.getByLabelText('Stalled trials only'));
  await waitFor(() => expect(api.accounts).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'trialing', q: 'Rao', trialQuote: 'expired' })));
});

it('shows a suspended trial without actions that change the plan', async () => {
  api.accounts.mockResolvedValue({ total: 1, accounts: [{ ...rao, suspended: true }] });
  render(<Trials role="BILLING" activity="stalled" />);
  expect(await screen.findByText('Account suspended')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Extend trial' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Set up paid plan' })).not.toBeInTheDocument();
});


it.each([new Error('Connection lost'), Object.assign(new Error('Changed'), { status: 409 }), null])('checks sign-up history after an uncertain or stale resend without repeating it', async failure => {
  if (failure) api.resend.mockRejectedValueOnce(failure);
  else api.resend.mockResolvedValueOnce({ signup: { id: 'other' } });
  render(<Trials role="SUPPORT" openAccount={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Send link again' }));
  const review = await screen.findByRole('button', { name: 'Refresh sign-ups' });
  expect(review).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Send link again' })).toBeNull();
  fireEvent.click(review);
  await waitFor(() => expect(api.signups).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByText('Awaiting setup').closest('td')).toHaveFocus());
  expect(api.resend).toHaveBeenCalledTimes(1);
  expect(notify.success).not.toHaveBeenCalled();
});

it('shows a delivery problem without claiming the trial email was sent', async () => {
  api.resend.mockResolvedValueOnce({ signup: { ...signups.signups[0], sendCount: 2 }, delivery: 'FAILED' });
  render(<Trials role="BILLING" openAccount={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Send link again' }));
  expect(await screen.findByText(/email log/i)).toBeVisible();
  expect(notify.success).not.toHaveBeenCalled();
});

it('requires the server version before offering a replacement and shows attempts in India time', async () => {
  api.signups.mockResolvedValue({ ...signups, signups: [{ ...signups.signups[0], updatedAt: undefined, lastSentAt: '2026-11-05T18:30:00Z' }] });
  render(<Trials role="SUPPORT" openAccount={vi.fn()} />);
  expect(await screen.findByText(/Last attempt 6 Nov 2026.*IST/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Refresh sign-ups' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Send link again' })).toBeNull();
  expect(api.resend).not.toHaveBeenCalled();
});
