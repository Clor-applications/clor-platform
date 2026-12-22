import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { api, ApiError } from './api';
import App from './App';
import CodePrompt from './CodePrompt';
import Enrol from './Enrol';
import { GuardProvider, useGuard } from './kit';
import SignIn from './SignIn';
import Members from './Members';
import YourSignIn from './YourSignIn';

const button = name => screen.getByRole('button', { name });
const type = (field, value) => fireEvent.change(screen.getByLabelText(field), { target: { value } });
const me = { id: 'staff', role: 'VIEWER', name: 'Staff', authenticator: false, needsCode: false };
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('offers a direct setup path, catches a phone code mix-up and clears private fields on switching', async () => {
  const user = userEvent.setup();
  vi.spyOn(api, 'signInOptions').mockResolvedValue({ clor: true, password: true, github: false });
  const setup = vi.spyOn(api, 'passwordSetup').mockResolvedValue({ ok: true });
  render(<SignIn />);
  await user.click(await screen.findByRole('button', { name: 'I have a setup code' }));
  type('Email address', 'staff@example.org');
  type('Setup code', '123456');
  type('New password', 'a long new password');
  await user.click(button('Set password and sign in'));
  expect(screen.getByRole('alert').textContent).toMatch(/long setup code/);
  expect(setup).not.toHaveBeenCalled();
  await user.click(button('I already have a password'));
  expect(screen.getByLabelText('Password').value).toBe('');
  expect(screen.getByLabelText('Email address').value).toBe('staff@example.org');
  await user.click(button('I have a setup code'));
  expect(screen.getByLabelText('Setup code').value).toBe('');
});

it('can recover from an unreadable response and explains only the available options', async () => {
  vi.spyOn(api, 'signInOptions').mockResolvedValueOnce(null).mockResolvedValue({ clor: true, password: false, github: false });
  render(<SignIn />);
  await screen.findByRole('alert');
  fireEvent.click(button('Reload sign-in options'));
  await screen.findByRole('link', { name: 'Sign in with CLOR' });
  fireEvent.click(screen.getByText('Which sign-in should I use?'));
  expect(screen.getByText(/staff account you use for Ops/)).toBeTruthy();
  expect(screen.queryByText('GitHub')).toBeNull();
  expect(screen.queryByText('Console password')).toBeNull();
});

it('keeps the original key on a phone and when the QR image fails', async () => {
  const request = vi.spyOn(api, 'setupAuthenticator').mockResolvedValue({ qr: '/test.png', secret: 'example' });
  render(<Enrol me={me} />);
  await screen.findByRole('img', { name: /QR code/ });
  expect(screen.queryByText('example')).toBeNull();
  fireEvent.click(button('On this phone'));
  fireEvent.click(screen.getByText('Show private setup key'));
  expect(screen.getByText('example')).toBeTruthy();
  fireEvent.click(button('Scan with phone'));
  fireEvent.error(screen.getByRole('img', { name: /QR code/ }));
  expect(screen.getByRole('status').textContent).toMatch(/could not load/);
  expect(button('Scan with phone').disabled).toBe(true);
  expect(screen.getByText('example').closest('details').open).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
});

it('hides the setup screen while signing out and offers a retry after an unconfirmed response', async () => {
  vi.spyOn(api, 'me').mockResolvedValue(me);
  vi.spyOn(api, 'setupAuthenticator').mockResolvedValue({ qr: '/test.png', secret: 'example' });
  const leave = vi.spyOn(api, 'signOut').mockResolvedValueOnce(null).mockRejectedValue(new Error('Offline'));
  render(<App />);
  await screen.findByAltText(/QR code/);
  fireEvent.click(button('Sign out'));
  expect(screen.queryByAltText(/QR code/)).toBeNull();
  expect((await screen.findByRole('alert')).textContent).toMatch(/may still be open/);
  fireEvent.click(button('Retry sign-out'));
  await screen.findByRole('alert');
  expect(leave).toHaveBeenCalledTimes(2);
});

it('keeps a way out after a failed enrolment request', async () => {
  const leave = vi.fn();
  vi.spyOn(api, 'setupAuthenticator').mockRejectedValue(new ApiError('Offline', 0));
  render(<Enrol me={me} onSignOut={leave} />);
  await screen.findByRole('alert');
  expect(button('Retry setup')).toBeTruthy();
  fireEvent.click(button('Sign out'));
  expect(leave).toHaveBeenCalledTimes(1);
});

it('uses the server wait time, then accepts a fresh code pasted with spaces', async () => {
  vi.useFakeTimers();
  const accepted = vi.fn();
  const send = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ code: 'CODE_WAIT', retryAfter: 27 }), { status: 400 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ steppedUpUntil: Date.now() + 300000 })));
  vi.stubGlobal('fetch', send);
  render(<CodePrompt onAccepted={accepted} />);
  type('Six-digit code', '111111');
  await act(async () => { fireEvent.click(button('Continue')); });
  expect(screen.getByRole('alert').textContent).toContain('Wait until');
  const input = screen.getByLabelText('Six-digit code');
  expect(input.value).toBe('');
  act(() => vi.advanceTimersByTime(26999));
  expect(input.readOnly).toBe(true);
  act(() => vi.advanceTimersByTime(1));
  expect(input.readOnly).toBe(false);
  type('Six-digit code', '012 345');
  await act(async () => { fireEvent.click(button('Continue')); });
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({ code: '012345' });
  expect(accepted).toHaveBeenCalledTimes(1);
});

it('keeps long codes out of the phone check and explains a changed sign-in', async () => {
  const check = vi.spyOn(api, 'stepUp').mockRejectedValue(new ApiError('Expired', 401, 'SIGN_IN'));
  render(<CodePrompt />);
  type('Six-digit code', '0123456789');
  expect(button('Continue').disabled).toBe(true);
  expect(check).not.toHaveBeenCalled();
  type('Six-digit code', '123456');
  fireEvent.click(button('Continue'));
  await screen.findByRole('button', { name: 'Reload Console' });
  expect(screen.getByLabelText('Six-digit code').readOnly).toBe(true);
});

function Action({ change, stop }) {
  const guard = useGuard();
  return <button onClick={() => guard(change).catch(stop)}>Save</button>;
}

function supportDialogs(onTestFinished) {
  // jsdom does not implement modal dialogs.
  const previous = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  onTestFinished(() => {
    if (previous) HTMLDialogElement.prototype.showModal = previous;
    else delete HTMLDialogElement.prototype.showModal;
  });
}

it('never continues a cancelled change when the phone check finishes late', async ({ onTestFinished }) => {
  supportDialogs(onTestFinished);
  const result = Promise.withResolvers();
  vi.spyOn(api, 'stepUp').mockReturnValue(result.promise);
  const change = vi.fn().mockRejectedValueOnce(new ApiError('Code needed', 401, 'STEP_UP')).mockResolvedValue({});
  const stop = vi.fn();
  render(<GuardProvider><Action change={change} stop={stop} /></GuardProvider>);
  fireEvent.click(button('Save'));
  await screen.findByLabelText('Six-digit code');
  type('Six-digit code', '123456');
  fireEvent.click(button('Continue'));
  expect(api.stepUp).toHaveBeenCalledOnce();
  fireEvent.click(button('Cancel'));
  await waitFor(() => expect(stop).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true })));
  await act(async () => { result.resolve({}); });
  expect(change).toHaveBeenCalledOnce();
});

it('explains the role change and keeps owners from trying to demote or switch themselves off', async ({ onTestFinished }) => {
  supportDialogs(onTestFinished);
  const owner = { id: '1', name: 'Owner', active: true, role: 'OWNER' };
  vi.spyOn(api, 'members').mockResolvedValue({ members: [owner, { id: '2', name: 'Operator', active: true, role: 'VIEWER' }] });
  const change = vi.spyOn(api, 'changeMember');
  render(<GuardProvider><Members me={owner} /></GuardProvider>);
  await screen.findByText('Operator');
  expect(screen.queryByRole('button', { name: 'Make Viewer' })).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Switch off' })).toHaveLength(1);
  fireEvent.click(button('Make Engineer'));
  expect(screen.getByText('Current role (Viewer)')).toBeTruthy();
  expect(screen.getByText('New role (Engineer)')).toBeTruthy();
  expect(screen.getByText(/roll back a live release/)).toBeTruthy();
  fireEvent.click(button('Cancel'));
  expect(change).not.toHaveBeenCalled();
});

it('explains that linking GitHub does not grant a viewer change access', () => {
  render(<GuardProvider><YourSignIn me={{ via: 'github', role: 'VIEWER', password: {}, clor: {}, github: { available: true, connected: true } }} /></GuardProvider>);
  expect(screen.getByText(/Viewer access stays read-only/)).toBeTruthy();
});

it('refreshes the filtered member list after setup and withholds changes when a refresh fails', async () => {
  const me = { id: '1', name: 'Owner', role: 'OWNER', active: true };
  const person = { id: '2', name: 'New hire', email: 'staff@example.org', role: 'VIEWER', active: true };
  vi.spyOn(api, 'members')
    .mockResolvedValueOnce({ members: [me, person], password: true })
    .mockResolvedValueOnce({ members: [me, { ...person, authenticator: true }], password: true })
    .mockRejectedValueOnce(new Error('Offline'));
  render(<GuardProvider><Members me={me} /></GuardProvider>);
  await screen.findByText('New hire');
  type('Find a member', 'unknown');
  expect(screen.getByText(/No matching members/)).toBeTruthy();
  type('Find a member', 'STAFF@');
  expect(screen.getByText('New hire')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reset authenticator' })).toBeNull();
  fireEvent.click(button('Refresh members'));
  await screen.findByRole('button', { name: 'Reset authenticator' });
  expect(screen.getByText('Authenticator ready')).toBeTruthy();
  expect(screen.getByLabelText('Find a member').value).toBe('STAFF@');
  fireEvent.click(button('Refresh members'));
  await screen.findByRole('alert');
  expect(screen.getByText('New hire')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reset authenticator' })).toBeNull();
  expect(button('Add member').disabled).toBe(true);
});
