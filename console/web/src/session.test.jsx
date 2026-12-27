import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, watchConsoleAccess } from './api';
import App from './App';

const viewer = { id: 'staff', name: 'Practice operator', role: 'VIEWER', authenticator: true, needsCode: false };
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

function setup(path = '/members') {
  document.title = 'CLOR Console';
  window.history.replaceState({}, '', path);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const send = vi.fn(async url => url === '/api/me' ? reply(viewer) : reply({ events: [] }));
  vi.stubGlobal('fetch', send);
  return send;
}

it('explains owner-only links, leaves the account alone and lets the operator navigate by keyboard', async () => {
  const send = setup('/members/?source=private-reference');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Owner access needed' })).toBeVisible();
  expect(screen.getByRole('main')).toHaveFocus();
  expect(screen.getByText(/Your current role is Viewer/)).toBeVisible();
  await waitFor(() => expect(send.mock.calls.map(([url]) => url)).toEqual(['/api/me', '/api/notifications']));
  expect(send.mock.calls[1][1].headers['x-console-view']).toBe('staff:VIEWER');
  expect(screen.queryByRole('link', { name: 'Members' })).toBeNull();
  expect(document.body.textContent).not.toContain('private-reference');
  fireEvent.click(screen.getByRole('link', { name: 'Notifications' }));
  expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeVisible();
  expect(screen.getByRole('main')).toHaveFocus();
});

it('does not pretend a broken link is Daily overview or expose the private address', async () => {
  const send = setup('/private-reference?code=private-reference');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Page unavailable' })).toBeVisible();
  expect(screen.getByRole('main')).toHaveFocus();
  expect(document.body.textContent).not.toContain('private-reference');
  expect(screen.getByRole('button', { name: 'Open Daily overview' })).toBeEnabled();
  expect(send.mock.calls.map(([url]) => url)).not.toContain('/api/overview');
});

it.each([
  [401, 'SIGN_IN', 'Your sign-in ended'],
  [401, 'SIGN_IN_CODE', 'Finish signing in'],
  [403, 'NOT_A_MEMBER', 'Console access is unavailable'],
  [403, 'ENROL', 'Check your authenticator'],
  [409, 'ROLE_CHANGED', 'Your Console role changed'],
  [409, 'ACCOUNT_CHANGED', 'Another account is signed in'],
])('removes the old view after %i %s and never repeats the submitted action', async (status, code, title) => {
  const send = setup();
  render(<App />);
  await screen.findByText('Practice operator');
  send.mockResolvedValueOnce(reply({ code, error: 'Internal message' }, status));
  await act(async () => { await expect(api.runTests()).rejects.toMatchObject({ code }); });
  expect(screen.getByRole('group', { name: title })).toHaveFocus();
  expect(document.title).toContain(title);
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByText('Practice operator')).toBeNull();
  expect(screen.queryByText('Internal message')).toBeNull();
  expect(screen.getByText(/check its status with your team/)).toBeVisible();
  if (code === 'ACCOUNT_CHANGED') expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  await expect(api.runTests()).rejects.toMatchObject({ status: 409 });
  expect(send.mock.calls.filter(([url]) => url === '/api/releases/tests')).toHaveLength(1);
});

it('checks the session on return, tolerates a lost connection and drops a different account on an older service', async () => {
  const send = setup();
  render(<App />);
  await screen.findByText('Practice operator');
  send.mockRejectedValueOnce(new Error('Offline'));
  await act(async () => { fireEvent.focus(window); });
  expect(screen.getByText('Practice operator')).toBeVisible();
  expect(screen.getByText(/couldn’t check your sign-in/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Check access again' }));
  await waitFor(() => expect(screen.queryByText(/couldn’t check your sign-in/)).toBeNull());
  expect(screen.getByText('Practice operator')).toBeVisible();
  send.mockResolvedValueOnce(reply({ ...viewer, id: 'another' }));
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByRole('heading', { name: 'Another account is signed in' });
  expect(send.mock.calls.filter(([url]) => url === '/api/me')).toHaveLength(4);
  expect(screen.queryByText('Practice operator')).toBeNull();
});

it('leaves phone, GitHub and action permissions to the relevant form', async () => {
  const send = setup();
  render(<App />);
  await screen.findByText('Practice operator');
  for (const [status, code] of [[401, 'STEP_UP'], [401, 'CONNECT_GITHUB'], [403, 'ROLE'], [409, 'CHANGED']]) {
    send.mockResolvedValueOnce(reply({ code }, status));
    await expect(api.runTests()).rejects.toMatchObject({ code });
    expect(screen.getByText('Practice operator')).toBeVisible();
  }
});

it('ignores a delayed refusal for a view which has already been replaced', async () => {
  const send = setup();
  let finish;
  send.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const stop = vi.fn();
  const previous = watchConsoleAccess(viewer, stop);
  const pending = api.notifications();
  const current = watchConsoleAccess({ ...viewer, id: 'next' }, stop);
  previous();
  try {
    finish(reply({ code: 'SIGN_IN' }, 401));
    await expect(pending).rejects.toMatchObject({ status: 409 });
    expect(stop).not.toHaveBeenCalled();
    await api.notifications();
    expect(send.mock.calls[1][1].headers['x-console-view']).toBe('next:VIEWER');
  } finally {
    current();
  }
});

it('keeps an incomplete account response out of the work area and retries the check', async () => {
  const send = setup();
  send.mockResolvedValueOnce(reply({ authenticator: true, role: 'OWNER' }));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText('Practice operator')).toBeVisible());
  expect(send.mock.calls.filter(([url]) => url === '/api/members')).toHaveLength(0);
});

it('does not submit an account link from stale sign-in details', async () => {
  const send = setup('/sign-in');
  send.mockResolvedValueOnce(reply({ ...viewer, via: 'clor', password: { available: false }, clor: { available: true, linked: true },
    github: { available: true, connected: false, linked: false }, steppedUpUntil: Date.now() + 120000 }));
  render(<App />);
  const connect = await screen.findByRole('button', { name: 'Connect GitHub' });
  send.mockImplementation(async url => url === '/api/me' ? reply({ code: 'ACCOUNT_CHANGED' }, 409) : reply({ events: [] }));
  fireEvent.click(connect);
  await screen.findByRole('heading', { name: 'Another account is signed in' });
  expect(send.mock.calls.filter(([url]) => url !== '/api/notifications').map(([url]) => url)).toEqual(['/api/me', '/api/me']);
  expect(window.location.pathname).toBe('/sign-in');
});

it.each([false, true])('keeps the pending phone step on return from the authenticator app (enrolled %s)', async enrolled => {
  const account = { ...viewer, authenticator: enrolled, needsCode: enrolled };
  const send = setup();
  send.mockImplementation(async url => reply(url === '/api/me' ? account : { qr: '/test.png', secret: 'sample' }));
  render(<App />);
  const input = await screen.findByLabelText(enrolled ? 'Six-digit code' : 'Enter the six-digit code it shows');
  fireEvent.change(input, { target: { value: '123' } });
  await act(async () => { fireEvent.focus(window); });
  expect(screen.queryByText(/couldn’t check your sign-in/)).toBeNull();
  expect(input).toHaveValue('123');
  send.mockRejectedValueOnce(new Error('Offline'));
  await act(async () => { fireEvent(document, new Event('visibilitychange')); });
  fireEvent.click(screen.getByRole('button', { name: 'Check access again' }));
  await waitFor(() => expect(screen.queryByText(/couldn’t check your sign-in/)).toBeNull());
  expect(send.mock.calls.filter(([url]) => url === '/api/two-factor/setup')).toHaveLength(enrolled ? 0 : 1);
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('handles a lost setup reply without replaying a one-time code', async () => {
  const send = setup();
  send.mockResolvedValueOnce(reply({ code: 'SIGN_IN' }, 401))
    .mockResolvedValueOnce(reply({ password: true, clor: false, github: false }))
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(reply({ code: 'SIGN_IN' }, 401));
  render(<App />);
  fireEvent.click(await screen.findByText('I have a setup code'));
  for (const [name, value] of [['Email address', 'staff@example.org'], ['Setup code', 'ABCDE-FGHIJ-KLMNO-PQRST'], ['New password', 'example password']]) {
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  }
  fireEvent.click(screen.getByText('Set password and sign in'));
  fireEvent.click(await screen.findByRole('button', { name: 'Check sign-in' }));
  expect(await screen.findByLabelText('Password')).toHaveValue('');
  expect(screen.getByLabelText('Email address')).toHaveValue('staff@example.org');
  expect(screen.getByRole('alert')).toHaveTextContent(/new password/);
  expect(send.mock.calls.map(([url]) => url)).toEqual(['/api/me', '/api/auth/options', '/api/auth/password/setup', '/api/me']);
});

it('allows another attempt if the password was accepted but no session opened', async () => {
  const send = setup();
  send.mockResolvedValueOnce(reply({ code: 'SIGN_IN' }, 401))
    .mockResolvedValueOnce(reply({ password: true, clor: false, github: false }))
    .mockResolvedValueOnce(reply({ ok: true }))
    .mockResolvedValueOnce(reply({ code: 'SIGN_IN' }, 401));
  render(<App />);
  fireEvent.change(await screen.findByLabelText('Email address'), { target: { value: 'staff@example.org' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'example password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/sign-in/);
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  expect(screen.getByLabelText('Password')).toHaveValue('');
});

it('checks the phone result after a lost reply without sending the code twice', async () => {
  const send = setup();
  send.mockResolvedValueOnce(reply({ ...viewer, needsCode: true }))
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(reply({}))
    .mockResolvedValueOnce(reply(viewer));
  render(<App />);
  fireEvent.change(await screen.findByLabelText('Six-digit code'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check sign-in' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(screen.queryByRole('navigation')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Check sign-in' }));
  expect(await screen.findByText('Practice operator')).toBeVisible();
  expect(send.mock.calls.filter(([url]) => url === '/api/step-up')).toHaveLength(1);
});

it('clears a spent phone code if the account still needs the same step', async () => {
  const send = setup();
  const pending = { ...viewer, needsCode: true };
  send.mockResolvedValueOnce(reply(pending)).mockResolvedValueOnce(reply({ steppedUpUntil: Date.now() + 300000 })).mockResolvedValueOnce(reply(pending));
  render(<App />);
  const input = await screen.findByLabelText('Six-digit code');
  fireEvent.change(input, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/new code/);
  expect(input).toHaveValue('');
  expect(input).not.toHaveAttribute('readonly');
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('continues only if the same account has completed the phone check on return', async () => {
  const send = setup();
  send.mockResolvedValueOnce(reply({ ...viewer, needsCode: true })).mockResolvedValueOnce(reply({ ...viewer, needsCode: undefined }));
  render(<App />);
  await screen.findByLabelText('Six-digit code');
  await act(async () => { fireEvent.focus(window); });
  expect(screen.queryByRole('navigation')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check access again' }));
  expect(await screen.findByText('Practice operator')).toBeVisible();
  expect(send.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
});

it('keeps another account out of the pending phone screen on return', async () => {
  const send = setup();
  send.mockResolvedValueOnce(reply({ ...viewer, needsCode: true })).mockResolvedValueOnce(reply({ ...viewer, id: 'someone-else' }));
  render(<App />);
  await screen.findByLabelText('Six-digit code');
  fireEvent.focus(window);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1]).toMatchObject({ method: 'GET', headers: { 'x-console-view': 'staff:VIEWER' } });
  await screen.findByRole('heading', { name: 'Another account is signed in' });
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByLabelText('Six-digit code')).toBeNull();
});

it('ends a stalled phone request with a read-only check and keeps the original setup key', async () => {
  const send = setup();
  send.mockResolvedValueOnce(reply({ ...viewer, authenticator: false }))
    .mockResolvedValueOnce(reply({ secret: 'sample', qr: '/test.png' }))
    .mockImplementationOnce((_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Stopped')));
    }));
  render(<App />);
  fireEvent.change(await screen.findByLabelText('Enter the six-digit code it shows'), { target: { value: '123456' } });
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  } finally {
    vi.useRealTimers();
  }
  expect(screen.queryByAltText(/QR code/)).toBeNull();
  expect(screen.queryByLabelText('Enter the six-digit code it shows')).toBeNull();
  expect(screen.getByRole('button', { name: 'Check sign-in' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Check sign-in' }));
  await screen.findByText('Practice operator');
  expect(send.mock.calls.filter(([, options]) => options.method === 'POST').map(([url]) => url)).toEqual(['/api/two-factor/setup', '/api/two-factor/enable']);
});

it('keeps focus in the field the operator has moved to, even on a delayed frame', async () => {
  const send = setup();
  send.mockResolvedValueOnce(reply({ code: 'SIGN_IN' }, 401))
    .mockResolvedValueOnce(reply({ password: true, clor: true, github: false }));
  const frames = [];
  vi.stubGlobal('requestAnimationFrame', fn => frames.push(fn));
  render(<App />);
  fireEvent.click(await screen.findByText('Use a Console password instead'));
  const email = screen.getByLabelText('Email address');
  const password = screen.getByLabelText('Password');
  fireEvent.change(email, { target: { value: 'person@example.org' } });
  password.focus();
  frames.forEach(fn => fn());
  expect(password).toHaveFocus();
  fireEvent.click(screen.getByText('I have a setup code'));
  expect(screen.getByLabelText('Setup code')).toHaveFocus();
  fireEvent.click(screen.getByText('I already have a password'));
  expect(screen.getByLabelText('Password')).toHaveFocus();
});

function openPasswordForm() {
  const send = setup();
  send.mockResolvedValueOnce(reply({ code: 'SIGN_IN' }, 401))
    .mockResolvedValueOnce(reply({ password: true, clor: false, github: false }));
  render(<App />);
  return send;
}

async function submitPassword(firstVisit = false) {
  const email = await screen.findByLabelText('Email address');
  fireEvent.change(email, { target: { value: 'Person@example.org' } });
  if (firstVisit) {
    fireEvent.click(screen.getByText('I have a setup code'));
    fireEvent.change(screen.getByLabelText('Setup code'), { target: { value: 'AAAAA-BBBBB-CCCCC-DDDDD' } });
  }
  fireEvent.change(screen.getByLabelText(firstVisit ? 'New password' : 'Password'), { target: { value: 'example password' } });
  fireEvent.click(screen.getByRole('button', { name: firstVisit ? 'Set password and sign in' : 'Sign in' }));
}

it.each([false, true])('stops before opening a different account after a password reply (setup %s)', async firstVisit => {
  const send = openPasswordForm();
  if (firstVisit) send.mockRejectedValueOnce(new Error('Offline'));
  else send.mockResolvedValueOnce(reply({ ok: true }));
  send.mockResolvedValueOnce(reply({ ...viewer, via: 'password', password: { email: 'other@example.org' }, authenticator: !firstVisit }));
  await submitPassword(firstVisit);
  if (firstVisit) fireEvent.click(await screen.findByRole('button', { name: 'Check sign-in' }));
  expect(await screen.findByRole('group', { name: 'Another account is signed in' })).toHaveFocus();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  expect(document.body.textContent).not.toMatch(/Practice operator|other@example/);
  expect(send.mock.calls.map(([url]) => url)).toEqual(['/api/me', '/api/auth/options', firstVisit ? '/api/auth/password/setup' : '/api/auth/password', '/api/me']);
});

it('waits for a matching password session without resending private fields', async () => {
  const send = openPasswordForm();
  const same = { ...viewer, needsCode: true, via: 'password', password: { email: 'person@example.org' } };
  send.mockResolvedValueOnce(reply({ ok: true }))
    .mockResolvedValueOnce(reply({ ...same, password: {} }))
    .mockResolvedValueOnce(reply({ ...same, via: 'github' }))
    .mockResolvedValueOnce(reply(same));
  await submitPassword();
  const retry = await screen.findByRole('button', { name: 'Check sign-in' });
  expect(screen.queryByLabelText('Password')).toBeNull();
  await act(async () => { fireEvent.click(retry); });
  expect(retry).toBeEnabled();
  expect(screen.queryByLabelText('Six-digit code')).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByLabelText('Six-digit code')).toHaveFocus();
  expect(send.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
});

it.each(['empty', 'offline', 'provider', 'timeout'])('asks for a release check without replaying a request after %s', async scenario => {
  vi.useFakeTimers();
  try {
    const send = vi.fn(async (_url, options) => {
      if (scenario === 'timeout') return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Error('timeout'))));
      if (scenario === 'offline') throw Error('offline');
      if (scenario === 'provider') return reply({ error: 'Workflow dispatch failed' }, 502);
      return new Response('');
    });
    vi.stubGlobal('fetch', send);
    const review = { sha: 'b'.repeat(40), serving: 'before', staged: 'after' };
    const checked = expect(api.release('Weekly update', review)).rejects.toMatchObject({
      code: 'RELEASE_UNCONFIRMED', message: expect.stringContaining('Do not send it again'),
    });
    await vi.advanceTimersByTimeAsync(30001);
    await checked;
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ reason: 'Weekly update', ...review });
  } finally {
    vi.useRealTimers();
  }
});

it.each([{}, { via: 'clor', password: { available: false }, clor: { available: true, linked: true }, github: { available: true } }])(
  'keeps guidance available and withholds linking when the account is incomplete (%#)', async options => {
    const send = setup('/sign-in');
    send.mockResolvedValueOnce(reply({ ...viewer, ...options }));
    render(<App />);
    expect(await screen.findByText(/could not confirm your sign-in options/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reload sign-in options' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Connect GitHub|Link CLOR login/ })).toBeNull();
    fireEvent.click(screen.getByText('How to use this page'));
    expect(screen.getByText(/Manage only your own sign-in/)).toBeVisible();
    expect(send.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
  },
);

it.each([
  ['Connect GitHub', { github: { available: false } }],
  ['Connect GitHub', { via: 'clor' }],
  ['Connect GitHub', { github: { available: true, connected: false, linked: true } }],
  ['Link CLOR login', { clor: { available: true, linked: true } }],
  ['Link CLOR login', { clor: null }],
])('rechecks the current options before leaving Console for %s', async (button, changed) => {
  const send = setup('/sign-in');
  const member = { ...viewer, via: 'password', password: { available: true, set: true },
    clor: { available: true, linked: false }, github: { available: true, connected: false, linked: false },
    steppedUpUntil: Date.now() + 120000 };
  send.mockResolvedValueOnce(reply(member));
  render(<App />);
  const action = await screen.findByRole('button', { name: button });
  send.mockImplementation(async url => url === '/api/me' ? reply({ ...member, ...changed }) : reply({ events: [] }));
  fireEvent.click(action);
  expect(await screen.findByText(/sign-in options may have changed/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Connect GitHub|Link CLOR login/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Reload sign-in options' })).toBeVisible();
  expect(send.mock.calls.filter(([url]) => url !== '/api/notifications').map(([url]) => url)).toEqual(['/api/me', '/api/me']);
});

it('prevents overlapping links and lets staff retry an unavailable account check', async () => {
  const send = setup('/sign-in');
  const member = { ...viewer, via: 'password', password: { available: true, set: true },
    clor: { available: true, linked: false }, github: { available: true, connected: false, linked: false },
    steppedUpUntil: Date.now() + 120000 };
  send.mockResolvedValueOnce(reply(member));
  render(<App />);
  const github = await screen.findByRole('button', { name: 'Connect GitHub' });
  const clor = screen.getByRole('button', { name: 'Link CLOR login' });
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  send.mockImplementation(async url => url === '/api/me' ? pending : reply({ events: [] }));
  fireEvent.click(github);
  expect(github).toBeDisabled();
  expect(clor).toBeDisabled();
  fireEvent.click(clor);
  expect(send.mock.calls.filter(([url]) => url !== '/api/notifications').map(([url]) => url)).toEqual(['/api/me', '/api/me']);
  await act(async () => finish(reply({ error: 'Unable to check your options.' }, 503)));
  expect(github).toBeEnabled();
  expect(clor).toBeEnabled();
  expect(screen.queryByText(/Checking your sign-in before continuing/)).toBeNull();
});
