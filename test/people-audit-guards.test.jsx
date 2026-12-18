import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/*
 * Guards from the 28 Oct 2026 audit: a register offers only what the
 * viewer's grant lets them do, and a form submitted twice by Enter saves once.
 */
const ws = vi.hoisted(() => ({ listRecords: vi.fn(), saveRecord: vi.fn(), deleteRecord: vi.fn() }));
const pol = vi.hoisted(() => ({ listPolicies: vi.fn(), policyConflicts: vi.fn(), createPolicy: vi.fn() }));
vi.mock('../apps/people/src/api/workspace', async (orig) => ({ ...(await orig()), ...ws }));
vi.mock('../apps/people/src/api/policies', async (orig) => ({ ...(await orig()), ...pol }));
vi.mock('@ui/personnel/api', async (orig) => ({ ...(await orig()), listAllEmployees: vi.fn(async () => ({ employees: [] })) }));
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: vi.fn(async () => true), notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

import WorkspaceList from '../apps/people/src/screens/WorkspaceList';
import Policies from '../apps/people/src/screens/Policies';
import { PermissionContext } from '../packages/ui/src/permissions/context';

const withPerms = (keys, ui) => <PermissionContext.Provider value={{ permissions: new Set(keys), isAdmin: false }}>{ui}</PermissionContext.Provider>;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('A register shows only what the grant allows', () => {
  /* Hiring moved to its own screens (test/people-talent.test.jsx); the register still keeps assets. */
  const rows = [{ id: 'a1', title: 'Laptop 12', status: 'ASSIGNED', employeeId: null, details: { assetTag: 'LT-12' } }];
  ws.listRecords.mockImplementation(async () => rows);

  it('a viewer gets no New, no Edit or Delete', async () => {
    render(withPerms(['PEOPLE::Assets::VIEW'], <WorkspaceList kind="assets" />));
    expect(await screen.findAllByText('Laptop 12')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: /Add asset/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Actions for/ })).not.toBeInTheDocument();
  });

  it('sorts the full asset register and opens a read-only preview for viewers', async () => {
    ws.listRecords.mockResolvedValueOnce([...rows, { ...rows[0], id: 'a2', title: 'Dock', details: { assetTag: 'DK-15' } }]);
    render(withPerms(['PEOPLE::Assets::VIEW'], <WorkspaceList kind="assets" />));
    expect(screen.getByText('Loading assets…')).toBeInTheDocument();
    const table = await screen.findByRole('table');
    await userEvent.click(within(table).getByRole('button', { name: 'Tag' }));
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('DK-15');
    const sort = screen.getByRole('combobox', { name: 'Sort by' });
    expect(sort).toHaveValue('tag');
    await userEvent.selectOptions(sort, 'title');
    await userEvent.click(screen.getByRole('button', { name: 'Ascending, switch to descending' }));
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('LT-12');
    expect(within(table).getByRole('columnheader', { name: 'Asset' })).toHaveAttribute('aria-sort', 'descending');
    await userEvent.selectOptions(sort, '');
    expect(within(table).getByRole('columnheader', { name: 'Asset' })).toHaveAttribute('aria-sort', 'none');
    await userEvent.click(within(table).getByText('Dock'));
    const preview = await screen.findByRole('dialog');
    expect(preview).toHaveTextContent('View only');
    expect(preview).toHaveTextContent('DK-15');
    expect(within(preview).queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('lets an editor inspect a record before editing, without writing anything', async () => {
    const user = userEvent.setup();
    render(withPerms(['PEOPLE::Assets::VIEW', 'PEOPLE::Assets::EDIT'], <WorkspaceList kind="assets" />));
    const table = await screen.findByRole('table');
    await user.click(within(table).getByRole('button', { name: /Actions for/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Preview' }));
    const preview = within(await screen.findByRole('dialog'));
    expect(preview.getByText('LT-12')).toBeTruthy();
    expect(preview.queryByRole('textbox')).toBeNull();
    await user.click(preview.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByDisplayValue('Laptop 12')).toBeTruthy();
    expect(ws.saveRecord).not.toHaveBeenCalled();
  });

  it('with the grants, New and each row action are there', async () => {
    render(withPerms(['PEOPLE::Assets::VIEW', 'PEOPLE::Assets::CREATE', 'PEOPLE::Assets::EDIT', 'PEOPLE::Assets::DELETE'], <WorkspaceList kind="assets" />));
    expect(await screen.findByRole('button', { name: /Add asset/ })).toBeInTheDocument();
    const table = await screen.findByRole('table');
    await userEvent.click(within(table).getByRole('button', { name: /Actions for/ }));
    const actions = await screen.findByRole('menu');
    for (const name of ['Edit', 'Delete']) expect(within(actions).getByRole('menuitem', { name })).toBeInTheDocument();
  });
});

describe('A policy saved by Enter twice is saved once', () => {
  it('ignores the second submit while the first is on its way', async () => {
    pol.listPolicies.mockResolvedValue({ policies: [], categories: [{ key: 'OTHER', label: 'Other' }], purposes: [], languages: [] });
    pol.policyConflicts.mockResolvedValue([]);
    let finish;
    pol.createPolicy.mockImplementation(() => new Promise((r) => { finish = r; }));
    const user = userEvent.setup();
    render(withPerms(['PEOPLE::Policies::VIEW', 'PEOPLE::Policies::CREATE'], <Policies />));
    await user.click(await screen.findByRole('button', { name: /New policy/ }));
    const title = screen.getByLabelText('Title *');
    await user.type(title, 'Travel');
    fireEvent.submit(title.closest('form'));
    fireEvent.submit(title.closest('form'));
    expect(pol.createPolicy).toHaveBeenCalledTimes(1);
    finish({ policy: { id: 'p1', title: 'Travel' } });
    await waitFor(() => expect(screen.queryByLabelText('Title *')).not.toBeInTheDocument());
  });
});
