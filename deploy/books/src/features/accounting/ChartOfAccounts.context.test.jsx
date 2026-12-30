import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
import { ChartOfAccounts } from '../../App';
const company = { id: 1, name: 'Books' };
const db = { companies: [company], accountTypes: [{ id: 1, companyId: 1, name: 'Assets', main: 'Balance Sheet', accountClass: 'Asset' }], accountGroups: [{ id: 11, companyId: 1, name: 'Operating accounts', typeId: 1 }, { id: 12, companyId: 1, name: 'Default accounts', typeId: 1, isSystem: true }], chartOfAccounts: [{ id: 21, companyId: 1, name: 'Test bank', groupId: 11, type: 'Asset', active: true }], invoices: [], bills: [], payments: [], journalEntries: [], customers: [], vendors: [] };
const setup = () => { const openLedger = vi.fn(); render(<ChartOfAccounts db={db} setDb={vi.fn()} openModal={vi.fn()} currentCompany={company} onOpenLedger={openLedger}/>); return openLedger; };
beforeEach(() => localStorage.clear());
describe('Chart of Accounts context actions', () => {
  it('removes the action column and retains every ledger action on right click', () => {
    const openLedger = setup();
    expect(screen.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Ledger', 'Group', 'Parent']);
    const row = screen.getByText('Test bank').closest('tr');
    expect(within(row).getAllByRole('cell')).toHaveLength(3);
    fireEvent.contextMenu(row, { clientX: 100, clientY: 200 });
    const menu = screen.getByRole('menu', { name: 'Account actions' });
    for (const name of ['View transactions', 'Edit', 'Make inactive', 'Delete']) expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'View transactions' }));
    expect(openLedger).toHaveBeenCalledWith('21');
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('opens with Shift+F10 and restores row focus on Escape', () => {
    setup(); const row = screen.getByText('Test bank').closest('tr');
    row.focus(); fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull(); expect(row).toHaveFocus();
  });
  it('keeps group restrictions and supports actions inside a group', () => {
    setup(); fireEvent.change(screen.getByRole('combobox', { name: 'Chart of Accounts view' }), { target: { value: 'groups' } });
    expect(screen.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Group', 'Parent']);
    const system = screen.getByRole('button', { name: 'Default accounts' });
    fireEvent.contextMenu(system.closest('tr')); expect(screen.queryByRole('menu')).toBeNull();
    const group = screen.getByRole('button', { name: 'Operating accounts' });
    fireEvent.contextMenu(group.closest('tr'));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' }); fireEvent.click(group);
    expect(screen.queryByRole('columnheader', { name: 'Action' })).toBeNull();
    fireEvent.contextMenu(screen.getByText('Test bank').closest('tr'));
    expect(screen.getByRole('menuitem', { name: 'View transactions' })).toBeInTheDocument();
  });
});
