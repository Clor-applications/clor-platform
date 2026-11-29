import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FeatureContext } from '../../permissions/featureContext';
import { setFeatures } from '../../api/features';
import ImportCenter, { buildImportReviewRows } from './ImportCenter';

vi.mock('../../api/features', () => ({ setFeatures: vi.fn(async () => ({})) }));
vi.mock('../../api/imports', () => ({
  listImportSpecs: vi.fn(async () => ({ specs: [
    { docType: 'JOURNAL', label: 'Journal', columns: [] },
    { docType: 'INVOICE', label: 'Invoice', columns: [] },
  ] })),
  commitImport: vi.fn(), downloadTemplate: vi.fn(), stageImport: vi.fn(), validateImport: vi.fn(),
}));

describe('invoice import entry', () => {
  it('opens the system file picker directly from Import Invoices', async () => {
    render(<ImportCenter initialDocType="INVOICE" />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Import Invoices' }))[0]);
    expect(screen.getByRole('button', { name: 'Import Invoices' })).toBeInTheDocument();
    expect(screen.getByLabelText('Choose invoice import file')).toHaveAttribute('type', 'file');
  });

  it('shows review table headings before a file is uploaded', async () => {
    render(<ImportCenter initialDocType="INVOICE" />);
    expect(await screen.findByRole('columnheader', { name: 'Invoice No (File)' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Customer' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Paste the file here, or choose one above.')).not.toBeInTheDocument();
  });

  it('groups multiline invoices and reports errors without calling unchecked rows ready', () => {
    const csv = 'invoice_no,date,customer_name,quantity,rate\nINV-1,2026-10-18,"ABC, Ltd",2,100\nINV-1,2026-10-18,"ABC, Ltd",1,50\nINV-2,2026-10-18,XYZ,1,10';
    const unchecked = buildImportReviewRows(csv, 'invoice_no', [], false);
    expect(unchecked).toHaveLength(2);
    expect(unchecked[0]).toMatchObject({ customer: 'ABC, Ltd', amount: 250, status: 'Needs Review' });
    const checked = buildImportReviewRows(csv, 'invoice_no', [{ rowNumber: 4, error: 'Customer not found' }], true);
    expect(checked[0].status).toBe('Ready');
    expect(checked[1].status).toBe('Errors');
    expect(checked[1].remarks.join(' ')).toContain('Customer not found');
  });

  it('allows enabling import from the import page', async () => {
    const reload = vi.fn();
    render(<FeatureContext.Provider value={{ isEnabled: () => false, reload }}>
      <ImportCenter initialDocType="INVOICE" />
    </FeatureContext.Provider>);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable data import' }));
    await waitFor(() => expect(setFeatures).toHaveBeenCalledWith({ imports: true }));
    expect(reload).toHaveBeenCalled();
  });
});
