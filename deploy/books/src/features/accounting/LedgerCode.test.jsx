import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ChartAccountForm } from '../../App';
import { createLedgerAccount, getLedgerCodeFormat } from '../../api/ledger';
import { hasApiSession } from '../../api/purchaseDocs';

vi.mock('../../api/attachments', async load => ({ ...await load(), listAttachments: vi.fn(async () => ({ attachments: [] })) }));
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
vi.mock('../../api/purchaseDocs', async load => ({ ...await load(), hasApiSession: vi.fn() }));
vi.mock('../../api/ledger', async load => ({ ...await load(), createLedgerAccount: vi.fn(), getLedgerCodeFormat: vi.fn() }));
vi.mock('../../components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const db = {
  chartOfAccounts: [{ id: 2, code: 'GL-002', name: 'Other', companyId: 1 }],
  accountTypes: [{ id: 1, companyId: 1, name: 'Expenses', accountClass: 'Expense', main: 'P&L' }],
  accountGroups: [{ id: 11, companyId: 1, name: 'Indirect Expenses', typeId: 1, groupCategory: 'Expense' }],
};
const renderLedger = (mode, extra = {}) => {
  const onCreated = vi.fn();
  const ledger = { prefix: 'GL', digits: 3, nextNumber: 2, mode };
  const currentCompany = { id: 1, profile: { partyCodeSettings: { ledger } } };
  render(<ChartAccountForm currentCompany={currentCompany} db={db} setDb={vi.fn()} initialName="Courier"
    includeGroupIds={[11]} onCreated={onCreated} {...extra} />);
  return { onCreated, input: screen.getByLabelText('Ledger Code'), save: () => fireEvent.click(screen.getByRole('button', { name: 'Save' })) };
};

beforeEach(() => { vi.clearAllMocks(); hasApiSession.mockReturnValue(false); });

it('previews the next free code and keeps existing codes read-only', () => {
  const { input, onCreated, save } = renderLedger('automatic');
  expect(input).toHaveValue('GL-003');
  expect(input).toHaveAttribute('readonly');
  save();
  expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ code: 'GL-003' }));
});

it('supports a manual code and refuses duplicate codes', () => {
  const { input, onCreated, save } = renderLedger('manual');
  expect(input).toHaveValue('');
  fireEvent.change(input, { target: { value: 'gl-002' } });
  save();
  expect(onCreated).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'courier-3' } });
  save();
  expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ code: 'COURIER-3' }));
});

it('preserves the original code when editing a ledger', () => {
  const { input } = renderLedger('override', { initialData: { ...db.chartOfAccounts[0], groupId: 11 } });
  expect(input).toHaveValue('GL-002');
  expect(input).toHaveAttribute('readonly');
});

it('uses the server allocation and retries a failed save with the same key', async () => {
  hasApiSession.mockReturnValue(true);
  getLedgerCodeFormat.mockResolvedValue({ format: { prefix: 'AC', mode: 'automatic', digits: 3, nextNumber: 10 } });
  createLedgerAccount.mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce({ account: { code: 'AC-011', id: 'account-1' } });
  const { input, onCreated, save } = renderLedger('automatic');
  await waitFor(() => expect(input).toHaveValue('AC-010'));
  save();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  expect(onCreated).not.toHaveBeenCalled();
  save();
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ code: 'AC-011', serverLedgerAccountId: 'account-1' })));
  expect(createLedgerAccount.mock.calls[0][0].unavailableCodes).toEqual(['GL-002']);
  expect(createLedgerAccount.mock.calls[0][0].sourceKey).toBe(createLedgerAccount.mock.calls[1][0].sourceKey);
});
