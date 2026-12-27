import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import EInvoiceWorkflow from './EInvoiceWorkflow';

const api = vi.hoisted(() => ({ registerEInvoiceApi: vi.fn(), getEInvoiceDetailsApi: vi.fn(), cancelEInvoiceApi: vi.fn(), getEInvoicePayloadApi: vi.fn(), eInvoiceIssues: () => [] }));
vi.mock('../../api/einvoice', () => api);

it('says the portal has not confirmed it, and offers to ask again', async () => {
  api.getEInvoicePayloadApi.mockResolvedValue({ payload: { Version: '1.1' } });
  api.getEInvoiceDetailsApi.mockResolvedValueOnce({ status: null }).mockResolvedValue({ status: 'UNKNOWN' });
  api.registerEInvoiceApi.mockRejectedValueOnce(Object.assign(new Error('No clear answer'), { status: 502 }));
  render(<EInvoiceWorkflow invoice={{ id: 1, number: 'INV-1', backendInvoiceId: 'srv-1' }} company={{}} customer={{}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Generate IRN' }));
  expect(await screen.findByText('The e-invoice portal has not confirmed this invoice')).toBeVisible();

  api.registerEInvoiceApi.mockResolvedValueOnce({ ok: true });
  api.getEInvoiceDetailsApi.mockResolvedValue({ status: 'REGISTERED', irn: 'irn-1', registeredAt: new Date().toISOString() });
  fireEvent.click(screen.getByRole('button', { name: 'Generate IRN' }));
  await waitFor(() => expect(screen.getByText('irn-1')).toBeVisible());
  expect(screen.queryByText('The e-invoice portal has not confirmed this invoice')).toBeNull();
});
