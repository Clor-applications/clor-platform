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
    leave: [],
    endpoints: [],
    stores: [],
    assets: [
      { name: 'Website brand library', detail: 'CLOR logos and product artwork.', source: { kind: 'folder', path: 'website/public/brand' } },
      { name: 'AWS deployment', detail: 'Release instructions.', source: { kind: 'file', path: 'deploy/aws/README.md' } },
    ],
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
  vi.spyOn(api, 'incidents').mockResolvedValue({ preview: true, reachable: true, alarms: [], incidents: [] });
  vi.spyOn(api, 'overview').mockResolvedValue({
    preview: true,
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

    expect(api.explore).not.toHaveBeenCalled();
    expect(await screen.findByText('Responding')).toBeTruthy();
    fireEvent.click(apps.getByRole('link', { name: 'Explore Attendance' }));
    expect(go).toHaveBeenCalledWith('/explore?view=map&app=attendance');
    expect(portals.getByRole('link', { name: 'Explore Engineering Console' }).getAttribute('href')).toBe('/explore?view=map&app=console');
  });

  it('links to the active warning even when the service answers', async () => {
    api.incidents.mockResolvedValueOnce({
      reachable: true, alarms: [{ id: 'clor-api-errors', state: 'ALARM' }], incidents: [],
    });
    render(<Explore go={vi.fn()} />);
    expect(await screen.findByText('Warning active')).toBeTruthy();
    expect(screen.queryByText('Working')).toBeNull();
    expect(screen.getByRole('link', { name: 'Monitoring' }).getAttribute('href')).toBe('/monitoring?alarm=clor-api-errors');
  });

  it.each(['overview', 'incidents'])('keeps the gallery usable and retries both reads after a failed %s', async (source) => {
    api[source].mockRejectedValueOnce(new Error('Unavailable'));
    render(<Explore go={vi.fn()} />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText('Preview status')).toBeTruthy();
    if (source === 'overview') expect(screen.queryByText('Responding')).toBeNull();
    else expect(screen.getByText('Alerts unavailable')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Explore Attendance' })).toBeTruthy();
    fireEvent.click(retry);
    expect(await screen.findByText('Responding')).toBeTruthy();
    expect(api.overview).toHaveBeenCalledTimes(2);
    expect(api.incidents).toHaveBeenCalledTimes(2);
  });

  it('does not give an all-clear when the warning source cannot be reached', async () => {
    api.incidents.mockResolvedValueOnce({ reachable: false, alarms: [], incidents: [] });
    render(<Explore go={vi.fn()} />);
    expect(await screen.findByText('Alerts unavailable')).toBeTruthy();
    expect(screen.queryByText('Working')).toBeNull();
  });

  it('opens a shared Payroll link with workflow, app entry point, and source map', async () => {
    window.history.replaceState({}, '', '/explore?view=map&app=payroll');
    render(<Explore go={vi.fn()} />);

    expect(screen.getByRole('heading', { name: 'Payroll', exact: true })).toBeTruthy();
    expect(screen.getByText('Calculate and approve pay')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Payroll' }).getAttribute('href')).toBe('https://payroll.clor.in/');
    expect(await screen.findByRole('heading', { name: 'Behind the scenes' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in Console' }).getAttribute('href'))
      .toBe('/explore?view=repository&path=apps%2Fpayroll%2Fsrc%2Fscreens.js&revision=guide');
  });
});

it('opens the displayed asset card and shows whether its destination is a folder or guide', async () => {
  const go = vi.fn();
  window.history.replaceState({}, '', '/explore?view=assets');
  render(<Explore go={go} />);

  const brand = await screen.findByRole('region', { name: 'Brand and imagery' });
  const hosting = screen.getByRole('region', { name: 'Hosting and operations' });
  fireEvent.click(within(brand).getByRole('heading', { name: 'Website brand library' }));
  expect(go).toHaveBeenCalledWith('/explore?view=repository&path=website%2Fpublic%2Fbrand&revision=guide');
  expect(within(hosting).getByRole('link', { name: 'AWS deployment · Read guide' }).getAttribute('href'))
    .toBe('/explore?view=repository&path=deploy%2Faws%2FREADME.md&revision=guide');
});

describe('Explore pages and files', () => {
  const paths = ['apps/payroll/src/screens.js', 'apps/payroll/src/pay/Run.jsx', 'docs/platform.md', 'server/prisma/people/schema.prisma'];
  beforeEach(() => {
    vi.spyOn(api, 'exploreRepository').mockResolvedValue({ paths, sha: '123abc4', preview: true });
  });

  it('shows real screen links and lets the user reveal source code inside Console', async () => {
    const go = vi.fn();
    const source = vi.spyOn(api, 'exploreFile').mockResolvedValue({
      path: 'apps/payroll/src/screens.js', kind: 'text', content: "export { default as ReviewRun } from './pay/Run';",
    });
    window.history.replaceState({}, '', '/explore?view=repository&path=apps/payroll/src/screens.js&revision=guide');
    render(<Explore go={go} />);
    expect(await screen.findByRole('heading', { name: 'What it does' })).toBeTruthy();
    expect(source).toHaveBeenCalledWith('apps/payroll/src/screens.js', 'guide');
    const href = '/explore?view=repository&path=apps%2Fpayroll%2Fsrc%2Fpay%2FRun.jsx&revision=guide';
    const screenLink = screen.getByRole('link', { name: 'Review Run' });
    expect(screenLink.getAttribute('href')).toBe(href);
    fireEvent.click(screenLink);
    expect(go).toHaveBeenCalledWith(href);
    expect(screen.queryByLabelText('Source code')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show code' }));
    expect(screen.getByLabelText('Source code').textContent).toContain('export { default as ReviewRun }');
  });

  it('renders a guide and rewrites its relative links to Console pages', async () => {
    await import('./DocumentMarkdown');
    vi.spyOn(api, 'exploreFile').mockResolvedValue({
      path: 'docs/platform.md', kind: 'document', content: '# Using CLOR\n\n[People tables](../server/prisma/people/schema.prisma)\n\n| Table | Use |\n| --- | --- |\n| LeaveRequest | Leave records |',
    });
    window.history.replaceState({}, '', '/explore?view=repository&path=docs/platform.md');
    render(<Explore go={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Using CLOR' })).toBeTruthy();
    expect(within(screen.getByRole('table')).getByRole('cell', { name: 'LeaveRequest' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'People tables' }).getAttribute('href'))
      .toBe('/explore?view=repository&path=server%2Fprisma%2Fpeople%2Fschema.prisma');
  });
});

describe('Graphify', () => {
  it('opens a reviewed app flow alongside Graphify links to the real files', async () => {
    const from = 'apps/payroll/src/screens.js';
    const to = 'apps/payroll/src/pay/Run.jsx';
    const graph = vi.spyOn(api, 'exploreFile').mockResolvedValue({
      kind: 'text',
      content: JSON.stringify({ schema: 1, revision: '123abc4', products: {
        payroll: { links: [{ from, to, relation: 'Imports', confidence: 'EXTRACTED' }] },
      } }),
    });
    window.history.replaceState({}, '', '/explore?view=graphify&graph=flows&app=payroll');
    render(<Explore go={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'How Payroll works' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Screen: Payroll screens' }).getAttribute('aria-pressed')).toBe('true');
    const related = await screen.findByRole('link', { name: 'Imports Run.jsx (Extracted)' });
    expect(related.getAttribute('href')).toBe('/explore?view=repository&path=apps%2Fpayroll%2Fsrc%2Fpay%2FRun.jsx');
    expect(graph).toHaveBeenCalledWith('console/graphify/snapshot.json', 'main');
  });

  it('finds a repository document and opens it inside Console', async () => {
    const go = vi.fn();
    vi.spyOn(api, 'exploreRepository').mockResolvedValue({ paths: ['docs/TEST-PAYROLL.md', 'docs/PEOPLE.md', 'apps/README.md'] });
    window.history.replaceState({}, '', '/explore?view=graphify&graph=documents');
    render(<Explore go={go} />);
    expect(await screen.findByText('2 documents found')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search documents' }), { target: { value: 'test payroll' } });
    const result = screen.getByRole('link', { name: /TEST PAYROLL/ });
    fireEvent.click(result);
    expect(go).toHaveBeenCalledWith('/explore?view=repository&path=docs%2FTEST-PAYROLL.md');
    expect(screen.queryByRole('link', { name: 'PEOPLE' })).toBeNull();
  });

  it('keeps notebook chapters, diagrams and the screen walkthrough in Console', () => {
    window.history.replaceState({}, '', '/explore?view=graphify&graph=notebooks&notebook=leave');
    render(<Explore go={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'People leave' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open workflow diagram' }).getAttribute('href')).toBe('/explore?view=graphify&graph=diagrams&diagram=leave');
    expect(screen.getByRole('link', { name: 'Open the screen walkthrough' }).getAttribute('href')).toBe('/explore?view=guide');
  });
});
