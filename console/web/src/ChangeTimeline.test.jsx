import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from './api';
import ChangeTimeline from './ChangeTimeline';

const hour = 3600_000;
const now = Date.now();
const releases = {
  historyReachable: true,
  activeDeployment: { revision: '012abcd', tag: 'rel-012abcd', at: new Date(now - 12 * hour).toISOString() },
  history: [
    { tag: 'rel-012abcd', by: 'operator', at: new Date(now - 11 * hour).toISOString() },
    { tag: 'rel-023abcd', by: 'operator', at: new Date(now - 48 * hour).toISOString() },
  ],
};
const alarms = {
  reachable: true,
  alarms: [
    { id: 'clor-api-errors', state: 'ALARM', title: 'API errors are elevated', area: 'Shared API', changedAt: now - 6 * hour },
    { id: 'clor-db-memory-low', state: 'OK', title: 'Database memory is low', area: 'Shared database', changedAt: now - 3 * hour },
    { id: 'clor-server-down', state: 'ALARM', title: 'API server health failed', area: 'API server', changedAt: now - hour },
  ],
  incidents: [
    { id: 'open', alarmId: 'clor-api-errors', detectedAt: now - 6 * hour, owner: 'engineer', events: [] },
    { id: 'closed', alarmId: 'clor-db-memory-low', detectedAt: now - 10 * hour, owner: 'owner', events: [
      { step: 'VERIFIED', at: now - 2 * hour, recoveredAt: now - 3 * hour, actor: 'owner' },
    ] },
  ],
};

beforeEach(() => {
  vi.spyOn(api, 'releases').mockResolvedValue(releases);
  vi.spyOn(api, 'incidents').mockResolvedValue(alarms);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Change timeline', () => {
  it('orders events and deduplicates both the live release and the tracked alarm', async () => {
    render(<ChangeTimeline go={vi.fn()} />);
    const recent = await screen.findByRole('link', { name: 'Open alert' });
    expect(recent.getAttribute('href')).toBe('/monitoring?alarm=clor-server-down');
    const headings = screen.getAllByRole('heading', { level: 3 }).map(({ textContent }) => textContent);
    expect(headings).toEqual(['App availability', 'Memory for reports and searches', 'Failed actions in CLOR apps', 'Memory for reports and searches', 'rel-012abcd', 'rel-023abcd']);
    expect(screen.getByRole('link', { name: 'Open recovery evidence' }).getAttribute('href')).toBe('/monitoring?incident=closed');
    expect(screen.getByRole('link', { name: 'Open release record' }).getAttribute('href')).toBe('/releases?release=rel-023abcd');
  });

  it('filters by kind and time range and excludes stale firing alarms', async () => {
    vi.mocked(api.incidents).mockResolvedValue({ ...alarms, reachable: false });
    render(<ChangeTimeline go={vi.fn()} />);
    expect(await screen.findByText(/CloudWatch could not be refreshed/)).toBeTruthy();
    expect(screen.queryByText('App availability')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Releases' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Time range' }), { target: { value: '24h' } });
    expect(screen.getByRole('link', { name: 'Open live release' })).toBeTruthy();
    expect(screen.queryByText('rel-023abcd')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open recovery evidence' })).toBeNull();
  });
});
