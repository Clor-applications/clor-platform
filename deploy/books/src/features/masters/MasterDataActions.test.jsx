import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const { permission } = vi.hoisted(() => ({ permission: { allow: true } }));
vi.mock('../../permissions/usePermissions', () => ({ usePermissions: () => ({ can: () => permission.allow, loading: false }) }));
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
vi.mock('../../api/http', () => ({ apiFetch: vi.fn(async () => ({ branches: [] })) }));
vi.mock('../../api/dimensions', () => ({ selectedDimensionOrg: () => 'test', listDimensions: vi.fn(async () => ({ centres: [{ id: 'centre-1', name: 'Centre Alpha', isActive: true, groupId: 'group-1' }] })), listCentreGroups: vi.fn(async () => ({ groups: [{ id: 'group-1', name: 'Group Alpha' }] })), createCentreGroup: vi.fn(), createCentreRecord: vi.fn(), updateCentreGroup: vi.fn(), updateCentreRecord: vi.fn(), activateCentreRecord: vi.fn(), deactivateCentreRecord: vi.fn(), deleteCentreGroup: vi.fn(), importDimensions: vi.fn() }));
import { ItemsList, UomsList, ItemCategoriesList, GstRatesList } from '../../App';
import DimensionMasters from '../accounting/DimensionMasters';
import PriceLists from '../pricing/PriceLists';
import TdsSettings from '../tds/TdsSettings';
import NumberingSeriesDesigner from '../settings/NumberingSeriesDesigner';
const company = { id: 1, name: 'Books', profile: {} };
const db = { companies: [company], items: [{ id: 1, companyId: 1, code: 'IT-1', name: 'Item Alpha', type: 'Service', unit: 'Pieces', category: 'Category Alpha' }], uoms: [{ id: 1, companyId: 1, name: 'Pieces', code: 'PCS', category: 'Quantity' }], itemCategories: [{ id: 1, companyId: 1, name: 'Category Alpha', description: 'Hardware' }], gstRates: [{ id: 1, companyId: 1, name: 'GST Alpha', rate: 18, active: true }], priceLists: [{ id: 1, companyId: 1, name: 'Price Alpha', rates: {}, status: 'active' }], chartOfAccounts: [], accountGroups: [], customers: [], vendors: [], invoices: [], bills: [], payments: [], creditNotes: [], debitNotes: [], journalEntries: [], stockTransfers: [], stockAdjustments: [], warehouses: [], branches: [] };
const props = () => ({ db, setDb: vi.fn(), currentCompany: company });
const noActionHeader = () => expect(screen.queryByRole('columnheader', { name: /^(Action|Actions)$/ })).toBeNull();
beforeEach(() => { localStorage.clear(); localStorage.setItem('activeOrgId', 'org-1'); permission.allow = true; });

it('opens item details, edits a price, and shows the recorded change in the next tab', async () => {
  function Host() {
    const [data, setData] = useState(db);
    return <ItemsList db={data} setDb={setData} currentCompany={company} priceEditedBy="Anand" />;
  }
  render(<Host />);
  fireEvent.click(screen.getByRole('button', { name: 'Item Alpha' }));
  expect(screen.getByRole('heading', { name: 'Item Alpha' })).toBeInTheDocument();
  expect(screen.getByText('Category Alpha')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
  fireEvent.change(screen.getByLabelText('Selling Price'), { target: { value: '125' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Item' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Item Alpha' })).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Price History' }));
  expect(screen.getByText('Selling Price')).toBeInTheDocument();
  expect(screen.getByText(/125/)).toBeInTheDocument();
  expect(screen.getByText('Anand')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back to items' }));
  expect(screen.getByRole('button', { name: 'Item Alpha' })).toBeInTheDocument();
});

describe('master list context menus', () => {
  for (const [Component, name, actions] of [[ItemsList, 'Item Alpha', ['Edit', 'Delete']], [UomsList, 'Pieces', ['Edit', 'Delete']], [ItemCategoriesList, 'Category Alpha', ['Edit', 'Delete']], [GstRatesList, 'GST Alpha', ['Edit name', 'Disable']]]) {
    it(`moves ${Component.name} actions to its row`, () => {
      render(<Component {...props()}/>); noActionHeader();
      const row = screen.getByText(name).closest('tr');
      fireEvent.contextMenu(row, { clientX: 80, clientY: 120 });
      const menu = screen.getByRole('menu');
      for (const label of actions) expect(within(menu).getByRole('menuitem', { name: label })).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
      fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
      expect(screen.getByRole('menu')).toBeInTheDocument();
    });
  }
  it('does not expose unit actions without edit/delete permission', () => {
    permission.allow = false; render(<UomsList {...props()}/>);
    fireEvent.contextMenu(screen.getByText('Pieces').closest('tr'));
    expect(screen.queryByRole('menu')).toBeNull(); noActionHeader();
  });
  it('keeps category inline Cancel available without an action column', () => {
    render(<ItemCategoriesList {...props()}/>);
    fireEvent.contextMenu(screen.getByText('Category Alpha').closest('tr'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
    expect(screen.getByText('Category Alpha')).toBeInTheDocument(); noActionHeader();
  });
  it('retains all price-list actions', () => {
    render(<PriceLists {...props()}/>); noActionHeader();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Price Alpha' }).closest('tr'));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Deactivate|Make inactive/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });
  it('keeps numbering series editable from right click', () => {
    render(<NumberingSeriesDesigner {...props()} branches={[]}/>); noActionHeader();
    fireEvent.contextMenu(screen.getByText('Default series').closest('tr'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByRole('dialog', { name: /Edit.*series/ })).toBeInTheDocument();
  });
  it('moves TDS section actions without changing its columns', () => {
    const { container } = render(<TdsSettings {...props()} sectionsOnly/>); noActionHeader();
    expect(screen.getAllByRole('columnheader')).toHaveLength(7);
    fireEvent.contextMenu(container.querySelector('tbody tr'));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
  });
  it('preserves centre edit permissions and group actions', async () => {
    render(<DimensionMasters availableKinds={['COST_CENTRE']} canEditKinds={['COST_CENTRE']} canCreateKinds={[]}/>);
    const centre = await screen.findByRole('button', { name: 'Centre Alpha' }); noActionHeader();
    fireEvent.contextMenu(centre.closest('tr'));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Make inactive' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('tab', { name: /Groups/ }));
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Group Alpha' }).closest('tr'));
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument(); noActionHeader();
  });
  it('keeps centre actions hidden for read-only access', async () => {
    render(<DimensionMasters availableKinds={['COST_CENTRE']} canEditKinds={[]} canCreateKinds={[]}/>);
    fireEvent.contextMenu((await screen.findByRole('button', { name: 'Centre Alpha' })).closest('tr'));
    expect(screen.queryByRole('menu')).toBeNull(); noActionHeader();
  });
});
