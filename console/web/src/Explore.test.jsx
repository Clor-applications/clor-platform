import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from './api';
import Explore from './Explore';

const repository = 'https://github.com/Clor-applications/clor-platform';

beforeEach(() => {
  vi.spyOn(api, 'explore').mockResolvedValue({
    preview: true,
    repository,
    guideRevision: '3bcaa6e0',
    products: [
      {
        id: 'payroll',
        name: 'Payroll',
        layers: [
          { name: 'Payroll screens', detail: 'Review and approve pay.', source: { kind: 'file', path: 'apps/payroll/src/screens.js' } },
        ],
      },
    ],
  });
  vi.spyOn(api, 'overview').mockResolvedValue({
    rows: [{ key: 'api', name: 'API', tone: 'ok', state: 'Working' }],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('Explore platform', () => {
  it('opens with the four business apps and the three management portals', async () => {
    const go = vi.fn();
    window.history.replaceState({}, '', '/explore');
    render(<Explore go={go} />);

    const apps = within(screen.getByRole('region', { name: 'Business apps' }));
    const portals = within(screen.getByRole('region', { name: 'Management portals' }));
    expect(apps.getAllByRole('link')).toHaveLength(4);
    expect(portals.getAllByRole('link')).toHaveLength(3);
    expect(await screen.findByRole('region', { name: 'Preview status' })).toBeTruthy();

    fireEvent.click(apps.getByRole('link', { name: 'Explore Attendance' }));
    expect(go).toHaveBeenCalledWith('/explore?view=map&app=attendance');
    expect(portals.getByRole('link', { name: 'Explore Engineering Console' }).getAttribute('href')).toBe('/explore?view=map&app=console');
  });

  it('opens a shared Payroll link with workflow, app entry point, and source map', async () => {
    window.history.replaceState({}, '', '/explore?view=map&app=payroll');
    render(<Explore go={vi.fn()} />);

    expect(screen.getByRole('heading', { name: 'Payroll', exact: true })).toBeTruthy();
    expect(screen.getByText('Calculate and approve pay')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Payroll' }).getAttribute('href')).toBe('https://payroll.clor.in/');
    expect(await screen.findByRole('heading', { name: 'Behind the scenes' })).toBeTruthy();
  });
});
