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
  send.mockResolvedValueOnce(reply({ ...viewer, via: 'clor', password: {}, clor: {},
    github: { available: true, connected: false }, steppedUpUntil: Date.now() + 120000 }));
  render(<App />);
  const connect = await screen.findByRole('button', { name: 'Connect GitHub' });
  send.mockResolvedValueOnce(reply({ code: 'ACCOUNT_CHANGED' }, 409));
  fireEvent.click(connect);
  await screen.findByRole('heading', { name: 'Another account is signed in' });
  expect(send.mock.calls.map(([url]) => url)).toEqual(['/api/me', '/api/notifications', '/api/me']);
  expect(window.location.pathname).toBe('/sign-in');
});
