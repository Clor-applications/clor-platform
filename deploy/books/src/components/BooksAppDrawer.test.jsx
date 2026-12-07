import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import BooksAppDrawer, { booksAppAddress } from './BooksAppDrawer';
import { FeatureContext } from '../permissions/featureContext';

const apps = ['people', 'attendance', 'payroll'];
const code = '1234567890';

function openDrawer() {
  render(<FeatureContext.Provider value={{ loading: false, features: { people: true, attendance: true, payroll: true } }}>
    <BooksAppDrawer company="Example company" code={code} />
  </FeatureContext.Provider>);
  const launcher = screen.getByRole('button', { name: 'Switch apps' });
  launcher.focus();
  fireEvent.click(launcher);
}

beforeEach(() => {
  localStorage.setItem('activeOrgId', 'org-example');
  localStorage.setItem('activeBranchId', 'branch-example');
});
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

it('sends the active company and branch, and opens only entitled apps for that company', async () => {
  const fetcher = vi.fn(async (url, { headers }) => {
    if (headers['x-org-id'] !== 'org-example' || headers['x-branch-id'] !== 'branch-example') {
      return Response.json({ error: 'Select a branch' }, { status: 400 });
    }
    return Response.json(url.endsWith('/account/me') ? { apps } : { restricted: true, ownedApps: ['people'] });
  });
  vi.stubGlobal('fetch', fetcher);
  openDrawer();
  const link = await screen.findByRole('link', { name: /^People/ });
  expect(link).toHaveAttribute('href', 'https://people.clor.in/o/1234567890/');
  expect(screen.getByRole('link', { name: /^Admin Centre/ })).toHaveAttribute('href', 'https://app.clor.in/o/1234567890/?app=admin');
  expect(screen.queryByRole('link', { name: /^Payroll|^Attendance/ })).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('retries a failed app lookup without reopening the drawer', async () => {
  let fail = true;
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (fail) return Response.json({ error: 'Unavailable' }, { status: 400 });
    return Response.json(url.endsWith('/account/me') ? { apps: ['payroll'] } : { restricted: false });
  }));
  openDrawer();
  const retry = await screen.findByRole('button', { name: 'Try again' });
  fail = false;
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: /^Payroll \(opens/ })).toHaveAttribute('href', 'https://payroll.clor.in/o/1234567890/');
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('button', { name: 'Switch apps' })).toHaveFocus();
});

it('names required Payroll access and keeps the company in the link', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => Response.json(url.endsWith('/account/me')
    ? { apps: ['accounting'] }
    : { restricted: true, ownedApps: ['accounting', 'payroll'] })));
  openDrawer();
  expect(await screen.findByRole('link', { name: /Payroll access · role required/ })).toHaveAttribute('href', 'https://payroll.clor.in/o/1234567890/?open=payrollAccess');
  expect(screen.getByText(/ask an administrator for a role with payroll access/i)).toBeInTheDocument();
});

it('builds a shared Inbox link for the same company', () => {
  const url = new URL(booksAppAddress('admin', code, 'inbox'));
  expect(url.hostname).toBe('app.clor.in');
  expect(url.pathname).toBe('/o/1234567890/');
  expect(url.searchParams.get('app')).toBe('admin');
  expect(url.searchParams.get('open')).toBe('inbox');
});
