import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AttachmentControl from './AttachmentControl';
import EntryAttachments from './EntryAttachments';
import { attachDraftsForNewRecords, markAttachmentSave } from './pendingAttachments';

const api = vi.hoisted(() => ({
  listAttachments: vi.fn(), addAttachment: vi.fn(), removeAttachment: vi.fn(), downloadAttachment: vi.fn(),
}));
vi.mock('../api/attachments', () => api);

beforeEach(() => {
  vi.clearAllMocks();
  api.listAttachments.mockResolvedValue({ attachments: [] });
  api.addAttachment.mockImplementation(async (body) => ({ attachment: { id: String(Math.random()), ...body } }));
});

describe('entry attachments', () => {
  it('attaches selected files to the ID assigned when the entry is saved', async () => {
    localStorage.setItem('activeOrgId', 'org-1');
    render(<EntryAttachments entityType="invoice" entityId={null} branchId="branch-1" draftKey="new-invoice-test" />);
    expect(screen.getByText('Save attachments here, then save the entry to upload them.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Choose documents from computer'), { target: { files: [new File(['test'], 'receipt.pdf', { type: 'application/pdf' })] } });
    expect(screen.getByText('receipt.pdf')).toBeTruthy();
    expect(api.listAttachments).not.toHaveBeenCalled();
    expect(api.addAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save attachments (1)' }));
    markAttachmentSave('new-invoice-test');
    await attachDraftsForNewRecords({ invoices: [] }, { invoices: [{ id: 101, backendInvoiceId: 'saved-invoice', branchId: 'branch-1' }] }, 'org-1');
    expect(api.addAttachment).toHaveBeenCalledWith(expect.objectContaining({ entityType: 'invoice', entityId: 'saved-invoice', branchId: 'branch-1', name: 'receipt.pdf' }));
  });

  it('loads a saved entry and adds a cloud document link to that exact target', async () => {
    render(<EntryAttachments entityType="invoice" entityId="invoice-1" branchId="branch-1" />);
    await waitFor(() => expect(api.listAttachments).toHaveBeenCalledWith({ entityType: 'invoice', entityId: 'invoice-1', branchId: 'branch-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cloud link' }));
    fireEvent.change(screen.getByLabelText('Link name'), { target: { value: 'Signed purchase order' } });
    fireEvent.change(screen.getByLabelText('Cloud document URL'), { target: { value: 'https://drive.example.com/po' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    expect(api.addAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save attachments (1)' }));
    await waitFor(() => expect(api.addAttachment).toHaveBeenCalledWith({
      entityType: 'invoice', entityId: 'invoice-1', branchId: 'branch-1',
      kind: 'link', name: 'Signed purchase order', url: 'https://drive.example.com/po',
    }));
    expect(await screen.findByText('Signed purchase order')).toBeTruthy();
  });
});

it('updates the saved count before closing the dialog', async () => {
  render(<AttachmentControl target={{ entityType: 'bill', entityId: 'saved-bill', branchId: 'branch-1' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Attach documents' }));
  await waitFor(() => expect(api.listAttachments).toHaveBeenCalledTimes(2));
  fireEvent.change(screen.getByLabelText('Choose documents from computer'), {
    target: { files: [new File(['note'], 'receipt.txt', { type: 'text/plain' })] },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Save attachments (1)' }));
  expect(await screen.findByRole('button', { name: 'Attach documents, 1 attached' })).toBeTruthy();
  expect(screen.queryByLabelText('Choose documents from computer')).toBeNull();
});
