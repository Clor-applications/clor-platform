import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { apiFetch } from '../api/http';
import BooksAppDrawer, { booksAppAddress } from './BooksAppDrawer';

vi.mock('../api/http', () => ({ apiFetch: vi.fn() }));
vi.mock('../permissions/useFeatures', () => ({ useFeatures: () => ({ features: { payroll: true } }) }));

it('names required Payroll access and keeps the company when a Viewer uses the Books launcher', async () => {
  apiFetch.mockImplementation(async (path) => path === '/account/me' ? { apps: ['accounting'] } : { restricted: true, ownedApps: ['accounting', 'payroll'] });
  render(<BooksAppDrawer company="QA Primary" code="QA-C123" />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch apps' }));
  const link = await screen.findByRole('link', { name: /Payroll access · role required/ });
  expect(link).toHaveAttribute('href', 'https://payroll.clor.in/o/QA-C123/?open=payrollAccess');
  expect(screen.getByText(/ask an administrator for a role with payroll access/i)).toBeInTheDocument();
});

it('opens the normal Payroll landing when the role is assigned', async () => {
  apiFetch.mockImplementation(async (path) => path === '/account/me' ? { apps: ['accounting', 'payroll'] } : { restricted: false });
  render(<BooksAppDrawer company="QA Primary" code="QA-C123" />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch apps' }));
  expect(await screen.findByRole('link', { name: /^Payroll \(opens/ })).toHaveAttribute('href', 'https://payroll.clor.in/o/QA-C123/');
});


it('builds a shared Inbox link for the same company', () => {
  const url = new URL(booksAppAddress('admin', 'QA-C123', 'inbox'));
  expect(url.hostname).toBe('app.clor.in');
  expect(url.pathname).toBe('/o/QA-C123/');
  expect(url.searchParams.get('open')).toBe('inbox');
});
