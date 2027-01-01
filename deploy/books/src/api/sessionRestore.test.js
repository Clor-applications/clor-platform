import { afterEach, expect, it, vi } from 'vitest';
import { getAccessToken, setAccessToken } from './accessToken';
import { getMyAuthContext } from './auth';
import { API_BASE } from './http';

afterEach(() => {
  setAccessToken('');
  vi.unstubAllGlobals();
});

it('restores Books through a cookie before fetching company membership', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ token: 'books-access' })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ activeOrgId: 'book-company' })));
  vi.stubGlobal('fetch', request);
  expect((await getMyAuthContext()).activeOrgId).toBe('book-company');
  expect(request.mock.calls[0]).toEqual([`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' }]);
  expect(request.mock.calls[1][1].headers.Authorization).toBe('Bearer books-access');
  expect(getAccessToken()).toBe('books-access');
  expect(localStorage.getItem('token')).toBeNull();
  expect(sessionStorage.getItem('token')).toBeNull();
});
