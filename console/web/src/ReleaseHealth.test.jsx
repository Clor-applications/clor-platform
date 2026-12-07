import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from './api';
import Notifications from './Notifications';
import ReleaseHealth from './ReleaseHealth';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const at = Date.UTC(2026, 11, 7, 9, 30);
const reason = 'The QA account signed in, but the Sales Invoices screen or its invoice list did not load.';

it('shows the invoice check result, reason and timestamp separately for each live release', async () => {
  vi.spyOn(api, 'releaseHealth').mockResolvedValue({
    at, status: 'MONITORING', trafficState: 'COLLECTING', compareAt: at + 600_000,
    windowMinutes: 15, alarms: [], live: { revision: 'rel-111abcd', at },
    books: [
      { scope: 'api', title: 'Shared API release', status: 'FAILED', reason, at, revision: '111abcd' },
      { scope: 'frontend', title: 'Books frontend release', status: 'UNAVAILABLE', reason: 'The QA setup could not be confirmed.', revision: '222dcba', at: null },
    ],
  });
  render(<ReleaseHealth go={vi.fn()} me={{ role: 'VIEWER' }} />);
  const check = within(await screen.findByRole('region', { name: 'Books invoice-list check' }));
  const [apiRow, frontendRow] = check.getAllByRole('listitem');
  const apiRelease = within(apiRow);
  const booksRelease = within(frontendRow);
  expect(apiRelease.getByText('Failed')).toBeTruthy();
  expect(apiRelease.getByText(reason)).toBeTruthy();
  expect(apiRelease.getByText('111abcd')).toBeTruthy();
  expect(apiRow.querySelector('time').getAttribute('datetime')).toBe(new Date(at).toISOString());
  expect(booksRelease.getByText('Couldn’t run')).toBeTruthy();
  expect(booksRelease.getByText('222dcba')).toBeTruthy();
});

it('opens Release Health from a Books failure notification', () => {
  const go = vi.fn();
  const markSeen = vi.fn();
  const title = 'Books invoice-list check failed · Shared API release';
  const events = [{ id: 'books:1', kind: 'BOOKS_CHECK', label: title, detail: reason, at, href: '/release-health' }];
  render(<Notifications go={go} notifications={{ data: {}, events, markSeen, seen: new Set(), unread: 1 }} />);
  expect(screen.getByText(reason)).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: `Open ${title}` }));
  expect(markSeen).toHaveBeenCalledWith(['books:1']);
  expect(go).toHaveBeenCalledWith('/release-health');
});
