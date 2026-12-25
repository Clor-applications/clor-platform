import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ listReturns: vi.fn(), checkReturn: vi.fn(), recordFiling: vi.fn(), withdrawFiling: vi.fn(), filingReceipt: vi.fn(), setFrequency: vi.fn() }));
vi.mock('./api', () => api);
const csv = vi.hoisted(() => vi.fn());
vi.mock('@ui/utils/csv', async (real) => ({ ...(await real()), downloadCsv: csv }));

import { GstReturns } from './GstReturns';
import { appById, setActivePlugins } from '../../shell/registry';

const G = '29AAGCB7383J1Z4';
const row = (over) => ({ gstin: G, kind: 'GSTR1', period: '2026-11', from: '2026-11', label: 'November 2026', dueOn: '2026-12-11', late: true, filing: null, ...over });
const filed = row({ kind: 'GSTR3B', late: false, filing: { id: 'f1', arn: 'AA291126000001X', filedOn: '2026-12-18', recordedBy: 'Asha', proofName: 'ack.pdf' } });
const register = (over = {}) => ({ today: '2026-12-25', hidden: 0, registrations: [{ gstin: G, branches: ['Head office'], frequency: 'MONTHLY', quarter: '2026-10' }], returns: [filed, row()], withdrawn: [], can: { record: ['GSTR1', 'GSTR3B'] }, ...over });

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('GST returns', () => {
  it('puts a return without a filing first and records one', async () => {
    api.listReturns.mockResolvedValue(register());
    api.recordFiling.mockResolvedValue({ filing: { id: 'f2' } });
    render(<GstReturns />);
    const table = await screen.findByRole('table', { name: 'GST returns' });
    const first = within(table).getAllByRole('row')[1];
    expect(first).toHaveTextContent('GSTR-1, November 2026');
    expect(first).toHaveTextContent('No filing recorded');
    expect(table).toHaveTextContent('AA291126000001X');
    fireEvent.click(screen.getByRole('button', { name: 'Record filing of GSTR-1 for November 2026' }));
    const save = screen.getByRole('button', { name: 'Record filing' });
    fireEvent.change(screen.getByLabelText(/^ARN/), { target: { value: 'aa29112600002' } });
    fireEvent.change(screen.getByLabelText('Filed on'), { target: { value: '2026-12-20' } });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^ARN/), { target: { value: 'aa291126000002x' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.recordFiling).toHaveBeenCalledWith({ gstin: G, kind: 'GSTR1', period: '2026-11', arn: 'AA291126000002X', filedOn: '2026-12-20', proof: null }));
    expect(await screen.findByRole('status')).toHaveTextContent('GSTR-1 for November 2026 recorded as filed.');
  });

  it('refuses a receipt that is not a PDF or picture', async () => {
    api.listReturns.mockResolvedValue(register());
    render(<GstReturns />);
    fireEvent.click(await screen.findByRole('button', { name: /^Record filing of/ }));
    fireEvent.change(screen.getByLabelText(/^Receipt/), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } });
    expect(screen.getByText('Choose a PDF, PNG or JPEG file.')).toBeInTheDocument();
  });

  it('lists what to correct, and says what it did not check', async () => {
    api.listReturns.mockResolvedValue(register());
    api.checkReturn.mockResolvedValue({ documents: 4, findings: [{ code: 'BAD_GSTIN', severity: 'FIX', title: 'Customer GSTIN is not valid', help: 'Correct it.', count: 60, documents: [{ type: 'Invoice', number: 'INV-9', date: '2026-11-04', party: 'Mysuru Stores' }] }] });
    render(<GstReturns />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check GSTR-1 for November 2026' }));
    expect(await screen.findByText('INV-9')).toBeInTheDocument();
    expect(screen.getByText('Must correct')).toBeInTheDocument();
    expect(screen.getByText(/Showing 1 of 60/)).toBeInTheDocument();
    expect(screen.getByText(/does not check purchases/)).toBeInTheDocument();
    expect(api.checkReturn).toHaveBeenCalledWith(G, '2026-11');
  });

  it('withdraws a record with a reason and changes to quarterly', async () => {
    api.listReturns.mockResolvedValue(register());
    api.withdrawFiling.mockResolvedValue({ id: 'f1' });
    api.setFrequency.mockResolvedValue({ ok: true });
    render(<GstReturns />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw the record of GSTR-3B for November 2026' }));
    fireEvent.change(screen.getByLabelText(/What was wrong/), { target: { value: 'Wrong ARN' } });
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw record' }));
    await waitFor(() => expect(api.withdrawFiling).toHaveBeenCalledWith('f1', 'Wrong ARN'));
    fireEvent.click(await screen.findByRole('button', { name: `Change how often ${G} files` }));
    fireEvent.click(screen.getByLabelText('Quarterly (QRMP)'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.setFrequency).toHaveBeenCalledWith({ gstin: G, frequency: 'QUARTERLY', from: '2026-10' }));
  });

  it('downloads every record, withdrawn ones too', async () => {
    api.listReturns.mockResolvedValue(register({ withdrawn: [{ id: 'w1', gstin: G, kind: 'GSTR1', period: '2026-10', arn: 'AA291026000009X', filedOn: '2026-11-09', recordedBy: 'Asha', withdrawnAt: '2026-11-10T06:00:00Z', withdrawnBy: 'Ravi', withdrawReason: 'Wrong ARN' }] }));
    render(<GstReturns />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download records' }));
    const { columns, rows } = csv.mock.calls[0][0];
    const at = (label, r) => columns.find((c) => c.label === label).value(r);
    expect(rows.map((r) => at('ARN', r))).toEqual(['AA291126000001X', 'AA291026000009X']);
    expect(rows.map((r) => at('Reason', r))).toEqual(['', 'Wrong ARN']);
  });

  it('a viewer checks but does not record', async () => {
    api.listReturns.mockResolvedValue(register({ can: { record: [] } }));
    render(<GstReturns />);
    expect(await screen.findByRole('button', { name: /^Check/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record filing|Withdraw|Change/ })).toBeNull();
  });

  it('is in the Admin center only with the plugin', () => {
    setActivePlugins(['accounting', 'compliance']);
    expect(appById('admin').screens['compliance:gstReturns']).toBe(GstReturns);
    setActivePlugins(['accounting']);
    expect(appById('admin').screens['compliance:gstReturns']).toBeUndefined();
  });
});
