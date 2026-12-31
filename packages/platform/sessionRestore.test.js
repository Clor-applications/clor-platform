import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { me } from './auth';

const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
let request;
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  request = vi.fn();
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('shares one cookie refresh before checking membership on a new app host', async () => {
  request.mockImplementation(async url => url.endsWith('/auth/refresh')
    ? reply({ token: 'new' }) : reply({ user: { id: 'staff' } }));
  const [first, second] = await Promise.all([me(), me()]);
  expect(first.user.id).toBe('staff');
  expect(second).toEqual(first);
  expect(request.mock.calls.map(([url]) => url.split('/auth/')[1])).toEqual(['refresh', 'me', 'me']);
  expect(new Headers(request.mock.calls[0][1].headers).has('content-type')).toBe(false);
  expect(request.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'include' });
  expect(request.mock.calls[1][1].headers.Authorization).toBe('Bearer new');
});

it('shows sign-in without a redundant membership request when the cookie is missing', async () => {
  request.mockImplementation(async () => reply({}, 401));
  await expect(me()).rejects.toMatchObject({ sessionExpired: true });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toMatch(/\/auth\/refresh$/);
});

it('checks existing tokens immediately and retries an expired one only once', async () => {
  localStorage.setItem('token', 'old');
  request.mockResolvedValueOnce(reply({}, 401)).mockResolvedValueOnce(reply({ token: 'new' })).mockResolvedValueOnce(reply({}, 401));
  await expect(me()).rejects.toMatchObject({ sessionExpired: true });
  expect(request.mock.calls.map(([url]) => url.split('/auth/')[1])).toEqual(['me', 'refresh', 'me']);
  expect(localStorage.getItem('token')).toBeNull();
});

it('stops if membership rejects the newly restored session', async () => {
  request.mockResolvedValueOnce(reply({ token: 'new' })).mockResolvedValueOnce(reply({}, 401));
  await expect(me()).rejects.toMatchObject({ sessionExpired: true });
  expect(request.mock.calls.map(([url]) => url.split('/auth/')[1])).toEqual(['refresh', 'me']);
  expect(localStorage.getItem('token')).toBeNull();
});

it('restores a cookie before asking for Attendance routing on a company link', async () => {
  request.mockResolvedValueOnce(reply({ token: 'new' })).mockResolvedValueOnce(reply({ orgs: [] }));
  await me({ attendanceCode: '4831920657' });
  expect(request.mock.calls.map(([url]) => url.split('/auth/')[1])).toEqual(['refresh', 'me?attendance=1&company=4831920657']);
  expect(request.mock.calls[1][1].headers.Authorization).toBe('Bearer new');
});
