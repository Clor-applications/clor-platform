import { getAccessToken, setAccessToken } from './accessToken';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { me } from './auth';

const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
let request;
beforeEach(() => {
  setAccessToken('');
  localStorage.clear();
  vi.useFakeTimers();
  request = vi.fn();
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setAccessToken('');
  localStorage.clear();
});

it('shares one cookie refresh before checking membership on a new app host', async () => {
  request.mockImplementation(async url => url.endsWith('/auth/refresh')
    ? reply({ token: 'new' }) : reply({ user: { id: 'staff' } }));
  const [first, second] = await Promise.all([me(), me()]);
  expect(localStorage.getItem('token')).toBeNull();
  expect(getAccessToken()).toBe('new');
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
  setAccessToken('old');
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

it('does not refresh the signed-in session on a public 401', async () => {
  const { apiFetch } = await import('./http');
  setAccessToken('active');
  request.mockResolvedValueOnce(reply({ error: 'Denied' }, 401));
  await expect(apiFetch('/public/preview', { skipAuth: true })).rejects.toMatchObject({ status: 401 });
  expect(request).toHaveBeenCalledTimes(1);
  expect(getAccessToken()).toBe('active');
});

it('retries a cookie race without persisting the new bearer', async () => {
  request.mockResolvedValueOnce(reply({}, 409)).mockResolvedValueOnce(reply({ token: 'recovered' })).mockResolvedValueOnce(reply({ user: {} }));
  const result = me();
  await vi.advanceTimersByTimeAsync(150);
  await result;
  expect(request.mock.calls[2][1].headers.Authorization).toBe('Bearer recovered');
  expect(localStorage.getItem('clor.session')).toBe('1');
  expect(JSON.stringify(localStorage)).not.toContain('recovered');
});

it('discards both old credentials and treats a marker only as a reason to check the cookie', async () => {
  const { hasSessionHint } = await import('./accessToken');
  localStorage.setItem('token', 'legacy');
  localStorage.setItem('refreshToken', 'old-cookie');
  expect(hasSessionHint()).toBe(true);
  expect(getAccessToken()).toBe('');
  expect(localStorage.getItem('token')).toBeNull();
  expect(localStorage.getItem('refreshToken')).toBeNull();
  request.mockResolvedValueOnce(reply({}, 401));
  await expect(me()).rejects.toMatchObject({ sessionExpired: true });
  expect(hasSessionHint()).toBe(false);
});

it('forgets the in-memory token on logout in another tab', () => {
  setAccessToken('active');
  localStorage.removeItem('clor.session');
  window.dispatchEvent(new StorageEvent('storage', { key: 'clor.session', storageArea: localStorage, newValue: null }));
  expect(getAccessToken()).toBe('');
});

it('does not replace a newer login when an earlier cookie refresh finishes late', async () => {
  let resolve;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const pending = me();
  setAccessToken('next-user');
  resolve(reply({ token: 'previous-user' }));
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(getAccessToken()).toBe('next-user');
});
