import { afterEach, expect, it, vi } from 'vitest';
import { setPlatformContext } from '../context';
import { acceptClientStartNew, acceptClientStartSignedIn, previewClientStart } from './setups';
import { acceptInvitationNew, acceptInvitationSignedIn, previewInvitation } from './account';

afterEach(async () => {
  // The shared transport keeps a completed refresh until the next turn.
  await new Promise(resolve => setTimeout(resolve, 0));
  vi.unstubAllGlobals();
  localStorage.clear();
  setPlatformContext({ orgId: '', branchId: '', warehouseId: '' });
});

it.each([
  ['company-starts', acceptClientStartSignedIn, previewClientStart, acceptClientStartNew],
  ['invitations', acceptInvitationSignedIn, previewInvitation, acceptInvitationNew],
])('keeps %s public until signed-in acceptance and carries no unrelated company context on refresh', async (path, accept, preview, create) => {
  setPlatformContext({ orgId: 'other', branchId: 'other-office', warehouseId: 'other-store' });
  localStorage.setItem('token', 'first-session');
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/auth/refresh')) return new Response(JSON.stringify({ token: 'refreshed-session' }));
    requests.push({ url, ...options });
    return new Response('{}', { status: requests.length === 3 ? 401 : 200 });
  }));
  await preview('link');
  await create('link', 'Sample', 'test');
  await accept('link');
  expect(requests.map(r => r.headers.Authorization)).toEqual([undefined, undefined, 'Bearer first-session', 'Bearer refreshed-session']);
  for (const r of requests) {
    expect(r.headers['x-org-id']).toBeUndefined();
    expect(r.headers['x-branch-id']).toBeUndefined();
    expect(r.headers['x-warehouse-id']).toBeUndefined();
  }
  for (const r of requests.slice(2)) {
    expect(r.url).toBe('/api/' + path + '/accept-signed-in');
    expect(JSON.parse(r.body)).toEqual({ token: 'link' });
  }
});
