import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
import { DebitNotesList } from './index';
const company = { id: 1, name: 'Books' };
const note = { id: 1, companyId: 1, number: 'DN-1', vendorName: 'Vendor Alpha', date: '2026-12-01', total: 100, status: 'Open' };
function view(extra = {}) {
  const openModal = vi.fn();
  render(<DebitNotesList db={{ companies: [company], debitNotes: [{ ...note, ...extra }], bills: [], vendors: [] }} currentCompany={company} setDb={vi.fn()} openModal={openModal} />);
  return openModal;
}
it('removes inline print and action cells and opens the document from right click', () => {
  view();
  const row = screen.getByText('DN-1').closest('tr');
  expect(within(row).queryByRole('button')).toBeNull();
  expect(within(row).getAllByRole('cell')).toHaveLength(7);
  fireEvent.contextMenu(row, { clientX: 80, clientY: 120 });
  const action = screen.getByRole('menuitem', { name: 'View / Print' });
  fireEvent.click(action);
  expect(screen.getByRole('button', { name: /Activity log/i })).toBeInTheDocument();
});
it('preserves on-account settlement and keyboard menu access', () => {
  const openModal = view({ settlementMode: 'ON_ACCOUNT', allocations: [] });
  const row = screen.getByText('DN-1').closest('tr');
  fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
  fireEvent.click(screen.getByRole('menuitem', { name: /Knock off/ }));
  expect(openModal).toHaveBeenCalledOnce();
});
