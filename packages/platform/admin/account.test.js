import { expect, it, vi } from 'vitest';
import { apiFetch } from '../http';
import { listInvitations } from './account';

vi.mock('../http', () => ({ apiFetch: vi.fn() }));

it('preserves punctuation in an invitation email and omits unused search fields', () => {
  listInvitations({ view: 'all', email: 'north_office+lead@example.test', q: '', page: 2, pageSize: 25 });
  expect(apiFetch.mock.calls[0][0]).toBe('/account/invitations?view=all&email=north_office%2Blead%40example.test&page=2&pageSize=25');
  listInvitations();
  expect(apiFetch.mock.calls[1][0]).toBe('/account/invitations');
});
