import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from './api';
import Control from './Control';
import { GuardProvider } from './kit';

const readiness = {
  api: { healthy: true },
  databases: [{ id: 'people', name: 'People and Attendance', healthy: false }],
  surfaces: [
    { id: 'people', name: 'People', url: 'https://people.clor.in/', status: 200 },
    { id: 'books', name: 'Books', url: 'https://books.clor.in/', status: 503 },
  ],
};

beforeEach(() => {
  vi.spyOn(api, 'control').mockResolvedValue(readiness);
  vi.spyOn(api, 'releases').mockResolvedValue({ next: 'TESTS', head: { short: 'abcdef1' }, serving: 'rel-1234567' });
  vi.spyOn(api, 'runTests').mockResolvedValue({ ok: true });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function show(role, connected) {
  render(<GuardProvider><Control me={{ role, github: { connected } }} go={vi.fn()} /></GuardProvider>);
}

describe('platform control page', () => {
  it('shows a viewer what needs attention and keeps release actions read-only', async () => {
    show('VIEWER', true);
    expect(await screen.findByText('HTTP 503')).toBeTruthy();
    expect(screen.getByText('Needs attention')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Background jobs/ }).getAttribute('href')).toBe('https://ops.clor.in/#/health');
    expect(screen.queryByRole('button', { name: 'Run full tests' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Console access/ })).toBeNull();
  });

  it('lets a connected engineer start the existing release checks', async () => {
    show('ENGINEER', true);
    fireEvent.click(await screen.findByRole('button', { name: 'Run full tests' }));
    expect(await screen.findByText(/accepted the full test run/)).toBeTruthy();
    expect(api.runTests).toHaveBeenCalledTimes(1);
  });
});
