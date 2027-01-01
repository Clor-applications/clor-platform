import { afterEach, expect, it, vi } from 'vitest';
const response = (data) => new Response(JSON.stringify(data));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  localStorage.clear();
});

it('shares a single cookie migration for overlapping requests without storing a bearer', async () => {
  localStorage.setItem('clor.portal.token', 'previous-bearer');
  const fetch = vi.fn().mockResolvedValueOnce(response({ sessionId: 'device1' })).mockResolvedValue(response({}));
  vi.stubGlobal('fetch', fetch);
  const { portalFetch } = await import('./portalSession');
  await Promise.all([portalFetch('/me'), portalFetch('/people/money')]);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer previous-bearer');
  expect(JSON.stringify(localStorage)).not.toContain('previous-bearer');
  expect(localStorage.getItem('clor.portal.session')).toBe('device1');
  for (const [, options] of fetch.mock.calls.slice(1)) {
    expect(options.credentials).toBe('include');
    expect(options.headers).toEqual({ 'X-Portal-Session': 'device1' });
  }
});

it('signs the page out when another tab changes employees without erasing their session', async () => {
  const { hasPortalSession, rememberPortalSession, watchPortalSession } = await import('./portalSession');
  rememberPortalSession({ sessionId: 'first' });
  const end = vi.fn();
  const stop = watchPortalSession(end);
  localStorage.setItem('clor.portal.session', 'second');
  window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage, key: 'clor.portal.session', newValue: 'second' }));
  expect(end).toHaveBeenCalledOnce();
  expect(hasPortalSession()).toBe(false);
  expect(localStorage.getItem('clor.portal.session')).toBe('second');
  stop();
});

it('keeps native credentials only in memory', async () => {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
  const fetch = vi.fn().mockResolvedValue(response({}));
  vi.stubGlobal('fetch', fetch);
  const { rememberPortalSession, portalFetch } = await import('./portalSession');
  rememberPortalSession({ token: 'native-bearer' });
  await portalFetch('/me');
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer native-bearer');
  expect(JSON.stringify(localStorage)).not.toContain('native-bearer');
});

it('does not send a write with a rejected legacy credential', async () => {
  localStorage.setItem('clor.portal.token', 'expired');
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'PORTAL_SIGNIN' }), { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  const { portalFetch, hasPortalSession } = await import('./portalSession');
  expect((await portalFetch('/punch', { method: 'POST' })).status).toBe(401);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0]).toMatch(/session-cookie$/);
  expect(hasPortalSession()).toBe(false);
  expect(localStorage.getItem('clor.portal.token')).toBeNull();
});

it('ignores a late response from the previous employee', async () => {
  const { portalFetch, rememberPortalSession } = await import('./portalSession');
  rememberPortalSession({ sessionId: 'old' });
  let reply;
  vi.stubGlobal('fetch', () => new Promise(resolve => { reply = resolve; }));
  const pending = portalFetch('/me');
  rememberPortalSession({ sessionId: 'new' });
  reply(new Response('{}', { status: 401 }));
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(localStorage.getItem('clor.portal.session')).toBe('new');
});

it('cancels an old write if another employee signs in during migration', async () => {
  localStorage.setItem('clor.portal.token', 'previous-employee');
  const { portalFetch, rememberPortalSession } = await import('./portalSession');
  let reply;
  const fetch = vi.fn(() => new Promise(resolve => { reply = resolve; }));
  vi.stubGlobal('fetch', fetch);
  const pending = portalFetch('/punch', { method: 'POST' });
  rememberPortalSession({ sessionId: 'next-employee' });
  reply(response({ sessionId: 'old-device' }));
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).toHaveBeenCalledOnce();
  expect(localStorage.getItem('clor.portal.session')).toBe('next-employee');
});

it.each(['/login', '/activate'])('waits for a delayed sign-out cookie before %s', async (path) => {
  const { portalFetch, rememberPortalSession } = await import('./portalSession');
  rememberPortalSession({ sessionId: 'old' });
  let finish;
  const fetch = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(response({ sessionId: 'new' }));
  vi.stubGlobal('fetch', fetch);
  const leaving = portalFetch('/signout', { method: 'POST' });
  rememberPortalSession(null);
  const entering = portalFetch(path, { method: 'POST' });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(fetch.mock.calls[0][1].headers['X-Portal-Session']).toBe('old');
  finish(response({ ok: true }));
  await leaving;
  expect(await (await entering).json()).toEqual({ sessionId: 'new' });
  expect(fetch.mock.calls[1][1].headers['X-Portal-Session']).toBe('start');
});
