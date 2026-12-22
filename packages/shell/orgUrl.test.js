import { describe, it, expect } from 'vitest';

import { appAddress, booksLinkFromFrontDoor, chooseTenant, frontDoorForward, orgCodeFromPath, withOrgPath, withoutOrgPath } from './orgUrl';

const A = { id: 'org-a', code: 'KAVE-C100' };
const B = { id: 'org-b', code: 'KAVE-C101' };
const tenants = [A, B];

describe('the company in the address', () => {
  it('is read from /o/<code>, whatever the case, and only from the start of the path', () => {
    expect(orgCodeFromPath('/o/KAVE-C100/')).toBe('KAVE-C100');
    expect(orgCodeFromPath('/o/kave-c101')).toBe('KAVE-C101');
    expect(orgCodeFromPath('/o/KAVE-C100/verify-email')).toBe('KAVE-C100');
    expect(orgCodeFromPath('/')).toBe('');
    expect(orgCodeFromPath('/docs/o/KAVE-C100')).toBe('');
    expect(orgCodeFromPath('/o/')).toBe('');
  });

  it('is written in front of the rest of the path, replacing any code already there', () => {
    expect(withOrgPath('/', 'KAVE-C100')).toBe('/o/KAVE-C100/');
    expect(withOrgPath('/o/KAVE-C100/', 'KAVE-C101')).toBe('/o/KAVE-C101/');
    expect(withOrgPath('/verify-email', 'kave-c100')).toBe('/o/KAVE-C100/verify-email');
    expect(withOrgPath('/o/KAVE-C100', '')).toBe('/');
    expect(withoutOrgPath('/o/KAVE-C100/x')).toBe('/x');
  });
});

describe('which company a tab opens', () => {
  it('follows the address first, over this tab and the browser', () => {
    expect(chooseTenant({ tenants, urlCode: 'KAVE-C101', tabChoice: 'org-a', lastUsed: 'org-a' }).tenant).toBe(B);
  });

  it('opens a company from the code it had before the numbers, so old links still work', () => {
    const N = { id: 'org-n', code: '4831920657', legacyCode: 'MILL-C100' };
    expect(chooseTenant({ tenants: [A, N], urlCode: 'mill-c100', tabChoice: 'org-a' }).tenant).toBe(N);
    expect(chooseTenant({ tenants: [A, N], urlCode: '4831920657', tabChoice: 'org-a' }).tenant).toBe(N);
  });

  it('opens an active company before an archived one when nothing else decides', () => {
    const old = { id: 'org-old', code: '1111111116', archivedAt: '2026-10-01' };
    expect(chooseTenant({ tenants: [old, A] }).tenant).toBe(A);
    expect(chooseTenant({ tenants: [old, A], tabChoice: 'org-old' }).tenant).toBe(old);
  });

  it('never opens another company for a code that is not one of yours', () => {
    const r = chooseTenant({ tenants, urlCode: 'ZZZZ-C100', tabChoice: 'org-a', lastUsed: 'org-a', suggested: 'org-a' });
    expect(r.tenant).toBeNull();
    expect(r.denied).toBe('ZZZZ-C100');
  });

  it("keeps this tab's company when another tab used a different one last", () => {
    expect(chooseTenant({ tenants, tabChoice: 'org-a', lastUsed: 'org-b' }).tenant).toBe(A);
  });

  it('opens the last-used company in a new tab with no address, then the suggestion, then the first', () => {
    expect(chooseTenant({ tenants, lastUsed: 'org-b' }).tenant).toBe(B);
    expect(chooseTenant({ tenants, suggested: 'org-b' }).tenant).toBe(B);
    expect(chooseTenant({ tenants }).tenant).toBe(A);
    expect(chooseTenant({ tenants: [] }).tenant).toBeNull();
  });

  it('opens a company just created even when the address names another', () => {
    expect(chooseTenant({ tenants, urlCode: 'KAVE-C100', suggested: 'org-b', preferSuggested: true }).tenant).toBe(B);
  });
});

describe('crossing to another app’s address (A-25)', () => {
  it('carries the company to the other host', () => {
    expect(appAddress({ host: 'payroll.clor.in', code: 'KAVE-C101', search: '?open=runs' })).toBe('https://payroll.clor.in/o/KAVE-C101/?open=runs');
  });

  it('forwards from the front door with the company, ?open= and #/screen', () => {
    expect(frontDoorForward({ host: 'accounting.clor.in', pathname: '/o/KAVE-C101/', search: '?open=invoices', hash: '#/invoices', code: 'KAVE-C100' })).toBe(
      'https://accounting.clor.in/o/KAVE-C101/?open=invoices#/invoices'
    );
    expect(frontDoorForward({ host: 'accounting.clor.in', pathname: '/', code: 'KAVE-C100' })).toBe('https://accounting.clor.in/o/KAVE-C100/');
  });
});

it('forwards the platform invoice link to the Books hostname', () => {
  const source = new URL('https://app.clor.in/o/8591194751/?app=accounting#/invoices');
  expect(booksLinkFromFrontDoor(source)).toBe('https://books.clor.in/o/8591194751/#/invoices');
  expect(booksLinkFromFrontDoor(new URL('https://app.clor.in/?app=people'))).toBeNull();
  expect(booksLinkFromFrontDoor(new URL('https://app.clor.in/?share=example&app=accounting'))).toBeNull();
});

it('translates a Books launcher screen into a hash while keeping its parameters', () => {
  expect(appAddress({ host: 'books.clor.in', code: '8591194751', search: '?app=accounting&open=customers' }))
    .toBe('https://books.clor.in/o/8591194751/#/customers');
  expect(appAddress({ host: 'books.clor.in', code: '8591194751', search: '?open=journalEntries&invoiceId=12' }))
    .toBe('https://books.clor.in/o/8591194751/?invoiceId=12#/journalEntries');
});

it('keeps a new Books signup on the front door until any required authenticator setup finishes', () => {
  const source = new URL('https://app.clor.in/o/8591194751/?app=accounting&signup=complete');
  expect(booksLinkFromFrontDoor(source)).toBeNull();
});
