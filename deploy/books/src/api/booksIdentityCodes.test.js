import { expect, it } from 'vitest';
import { booksIdentityCodes } from './booksIdentityCodes';

it('reads the active company and user codes from the server response', () => {
  expect(booksIdentityCodes({
    user: { id: 'internal-user', code: 'USR-17' },
    orgs: [
      { orgId: 'other', org: { code: 'OTHER-1' } },
      { orgId: 'skan', org: { name: 'SKAN Enterprises', code: '8591194751' } },
    ],
  }, 'skan')).toEqual({ organisationCode: '8591194751', userCode: 'USR-17' });
});

it('does not substitute internal IDs or another company code for missing codes', () => {
  expect(booksIdentityCodes({ user: { id: 'internal-user' }, orgs: [{ orgId: 'other', org: { code: 'OTHER-1' } }] }, 'skan'))
    .toEqual({ organisationCode: '', userCode: '' });
  expect(booksIdentityCodes(null, 'skan')).toEqual({ organisationCode: '', userCode: '' });
});
