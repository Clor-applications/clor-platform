import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { importFields, mapSheet, readGrid, readSheet, reviewRows, suggestMapping } from './importSheet';
import AdminImport from './AdminImport';

const api = vi.hoisted(() => ({ reviewAdminImport: vi.fn(), listBranches: vi.fn(), listRoles: vi.fn(), createBranch: vi.fn(), createInvitation: vi.fn() }));
vi.mock('@platform/admin/admin', () => api);
vi.mock('@platform/admin/account', () => api);
const csv = vi.hoisted(() => vi.fn());
vi.mock('@ui/utils/csv', async importOriginal => ({ ...await importOriginal(), downloadCsv: csv }));

const context = {
  orgId: 'one', branches: [{ id: 'east', branchCode: 'E' }, { id: 'west', branchCode: 'W', isActive: false }],
  roles: [{ id: 'viewer', name: 'Viewer' }, { id: 'admin', name: 'Owner', roleType: 'ADMIN' }], existing: [],
};
const mapped = (kind, grid) => {
  const sheet = readGrid(grid);
  return mapSheet(sheet, importFields[kind], suggestMapping(importFields[kind], sheet.headers));
};
const valid = n => ['B' + n, 'Branch ' + n, 'No 11, Main Road', 'Karnataka'];
const columns = ['Branch code', 'Branch name', 'Address', 'State'];
const receipt = () => ({ actorUserId: 'staff', orgId: 'one', existing: [], expiresAt: new Date(Date.now() + 60_000).toISOString() });
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  api.reviewAdminImport.mockResolvedValue(receipt());
  api.listBranches.mockResolvedValue({ branches: context.branches });
  api.listRoles.mockResolvedValue({ roles: context.roles });
  api.createInvitation.mockResolvedValue({ invitation: { id: 'new' } });
});

it('keeps original row numbers, corrects 7 of 100 and skips every replay', () => {
  const rows = Array.from({ length: 97 }, (_, i) => valid(i));
  const records = mapped('branches', [columns, ...rows.map((r,i) => i < 90 ? r : r.slice(0,3)), ...rows.slice(1,4)]);
  const current = { branches: [] };
  const save = data => {
    const result = reviewRows('branches', data, current);
    current.branches.push(...result.filter(r => r.state === 'ready').map(r => r.body));
    return result;
  };
  const first = save(records);
  expect(current.branches).toHaveLength(90);
  expect(first.filter(r => r.state === 'skipped')).toHaveLength(3);
  const errors = first.filter(r => r.state === 'issue');
  expect(errors).toHaveLength(7);
  expect(errors[0].reason).toBe('Enter the state.');
  const fixed = mapped('branches', [['Original row', ...columns], ...errors.map(r => [r.number, ...rows[r.number - 2]])]);
  expect(fixed[0].number).toBe(92);
  save(fixed);
  expect(current.branches).toHaveLength(97);
  expect(save(records).every(r => r.state === 'skipped')).toBe(true);
  expect(new Set(current.branches.map(b => b.branchCode)).size).toBe(97);
});

it('refuses duplicate headers, mismatched mappings, inactive branches, outside roles and administrators', () => {
  expect(() => readGrid([['ID', 'id'], ['a', 'b']])).toThrow(/heading/);
  expect(() => mapSheet(readGrid([columns, valid(1)]), importFields.branches, { state: 'Address', city: 'Address' })).toThrow(/different/);
  const records = mapped('invitations', [['Email', 'Branch code', 'Company role'],
    ['a@example.test', 'E', 'Owner'], ['b@example.test', 'W', 'Viewer'], ['c@example.test', 'E', 'Foreign'], ['d@example.test', 'E', 'Viewer']]);
  expect(reviewRows('invitations', records, context).map(r => r.state)).toEqual(['issue','issue','issue','ready']);
});

it('preserves codes from an Excel sheet, rejects formulas and validates warehouse details', async () => {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([[...columns, 'Branch type', 'Warehouse code', 'Warehouse name'], ['001', ...valid(1).slice(1), 'Both','001-W','Stock']]);
  XLSX.utils.book_append_sheet(workbook, sheet, 'Branches');
  const file = { name: 'branches.xlsx', arrayBuffer: async () => XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) };
  const data = await readSheet(file);
  const fields = importFields.branches;
  const [row] = reviewRows('branches', mapSheet(data, fields, suggestMapping(fields, data.headers)), context);
  expect(row.body).toMatchObject({ branchCode: '001', branchType: 'BOTH', warehouse: { code: '001-W', state: 'Karnataka' } });
  sheet.A2 = { t: 'n', v: 2, f: '1+1' };
  await expect(readSheet(file)).rejects.toThrow(/formulas/);
});

const upload = text => fireEvent.change(screen.getByLabelText(/Choose a CSV/), { target: { files: [new File([text], 'import.csv')] } });
const button = name => screen.getByRole('button', { name });
const open = () => render(<AdminImport kind="invitations" orgId="one" companyName="Client" onChange={vi.fn()} onClose={vi.fn()} />);
it('waits for review and confirmation, then sends only new branch-scoped invitations and checks download permission again', async () => {
  open();
  upload('Email,Branch code,Company role\none@example.test,E,Viewer\nONE@example.test,E,Viewer\nbad,E,Viewer');
  await screen.findByText(/Match columns/);
  fireEvent.click(button('Review rows'));
  await screen.findByText('Review changes');
  expect(api.createInvitation).not.toHaveBeenCalled();
  expect(button('Send invitations (1)')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Send invitations (1)'));
  await screen.findByText('Import results');
  expect(api.createInvitation).toHaveBeenCalledTimes(1);
  expect(api.createInvitation).toHaveBeenCalledWith({ reviewedBy: 'staff', createOnly: true, accountRole: 'MEMBER', email: 'one@example.test', grants: [{ orgId: 'one', roleIds: ['viewer'], branchIds: ['east'] }] });
  api.reviewAdminImport.mockRejectedValueOnce(Object.assign(new Error('Access ended'), { status: 403 }));
  fireEvent.click(button('Download corrections (1)'));
  await screen.findByRole('alert');
  expect(csv).not.toHaveBeenCalled();
  fireEvent.click(button('Download corrections (1)'));
  await waitFor(() => expect(csv).toHaveBeenCalledOnce());
  expect(csv.mock.calls[0][0].rows).toMatchObject([{ number: 4, email: 'bad' }]);
});

it('keeps the mapping in this company only and stops after a lost response', async () => {
  open();
  upload('Login,Branch code,Company role\none@example.test,E,Viewer\ntwo@example.test,E,Viewer');
  await screen.findByText(/Match columns/);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Login' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Review rows'));
  await screen.findByText('Review changes');
  expect(localStorage.getItem('clor.columns.one.invitations')).toContain('Login');
  expect(localStorage.getItem('clor.columns.one.invitations')).not.toContain('example.test');
  expect(localStorage.getItem('clor.columns.two.invitations')).toBeNull();
  api.createInvitation.mockRejectedValueOnce(new Error('Offline'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Send invitations (2)'));
  await screen.findByText('Import results');
  expect(api.createInvitation).toHaveBeenCalledTimes(1);
  expect(button('Download corrections (2)')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('Import stopped at row 2. This invitation may already have been sent.');
});

it('blocks a stale preview when a different operator tries to save it', async () => {
  open();
  upload('Email,Branch code,Company role\none@example.test,E,Viewer');
  await screen.findByText(/Match columns/);
  fireEvent.click(button('Review rows'));
  await screen.findByText('Review changes');
  api.reviewAdminImport.mockResolvedValueOnce({ ...receipt(), actorUserId: 'other' });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Send invitations (1)'));
  expect(await screen.findByRole('alert')).toHaveTextContent('company or sign-in changed');
  expect(api.createInvitation).not.toHaveBeenCalled();
});

it('blocks unsafe text and oversized files', () => {
  const records = mapped('branches', [columns, ['BAD', '=SUM(A1)', 'Road', 'Kerala']]);
  expect(reviewRows('branches', records, context)[0].state).toBe('issue');
  expect(() => readGrid([columns, ...Array.from({ length: 501 }, (_,i) => valid(i))])).toThrow(/500/);
});

const reviewInvites = async content => {
  upload('Email,Branch code,Company role\n' + content);
  await screen.findByText(/Match columns/);
  fireEvent.click(button('Review rows'));
  await screen.findByText('Review changes');
};
const confirmSend = async n => {
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Send invitations (' + n + ')'));
  await screen.findByText('Import results');
};

it('edits just a rejected row, keeps the first creation and requires another confirmation', async () => {
  open();
  await reviewInvites('first@example.test,E,Viewer\nsecond@example.test,E,Owner');
  await confirmSend(1);
  fireEvent.click(button('Correct row 3'));
  fireEvent.change(screen.getByLabelText('Company role'), { target: { value: ' Viewer ' } });
  fireEvent.click(button('Check correction'));
  await screen.findByText('Review changes');
  expect(button('Created 1')).toBeVisible();
  expect(button('Ready 1')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('Download corrections (1)'));
  await waitFor(() => expect(csv).toHaveBeenCalledOnce());
  expect(csv.mock.calls[0][0].rows).toMatchObject([{ number: 3, email: 'second@example.test', role: 'Viewer' }]);
  expect(button('Send invitations (1)')).toBeDisabled();
  expect(api.createInvitation).toHaveBeenCalledTimes(1);
  await confirmSend(1);
  expect(button('Created 2')).toBeVisible();
  expect(api.createInvitation.mock.calls.map(([input]) => input.email)).toEqual(['first@example.test', 'second@example.test']);
});

it('keeps a ready invitation ahead of an edited duplicate and clears previous consent', async () => {
  open();
  await reviewInvites('bad,E,Viewer\nsecond@example.test,E,Viewer');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Correct row 2'));
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'SECOND@example.test' } });
  fireEvent.click(button('Check correction'));
  await screen.findByText('Review changes');
  expect(button('Skipped 1')).toBeVisible();
  expect(button('Send invitations (1)')).toBeDisabled();
  expect(api.createInvitation).not.toHaveBeenCalled();
});

it('reconciles a lost reply before continuing and skips the email that actually succeeded', async () => {
  open();
  await reviewInvites('first@example.test,E,Viewer\nsecond@example.test,E,Viewer');
  api.createInvitation.mockRejectedValueOnce(new Error('offline'));
  await confirmSend(2);
  expect(button('Unprocessed 2')).toBeVisible();
  expect(screen.getByText(/This check makes no changes/)).toBeVisible();
  api.reviewAdminImport.mockResolvedValueOnce({ ...receipt(), existing: ['first@example.test'] });
  fireEvent.click(button('Recheck unfinished rows'));
  await screen.findByText('Review changes');
  expect(screen.getByText(/Recheck complete. 1 skipped, 1 ready/)).toBeVisible();
  expect(button('Skipped 1')).toBeVisible();
  expect(button('Send invitations (1)')).toBeDisabled();
  await confirmSend(1);
  expect(api.createInvitation.mock.calls.map(([input]) => input.email)).toEqual(['first@example.test','second@example.test']);
});

it('checks role identity again before submit and stops a stale batch before its first write', async () => {
  open();
  await reviewInvites('first@example.test,E,Viewer');
  api.listRoles.mockResolvedValue({ roles: [{ id: 'new-viewer', name: 'Viewer' }] });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Send invitations (1)'));
  expect(await screen.findByRole('alert')).toHaveTextContent('directory or access changed');
  expect(api.createInvitation).not.toHaveBeenCalled();
  expect(button('Send invitations (1)')).toBeDisabled();
});

it('keeps edits on a failed recheck and lets the operator cancel without applying them', async () => {
  open();
  await reviewInvites('bad,E,Viewer');
  fireEvent.click(button('Correct row 2'));
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.test' } });
  api.reviewAdminImport.mockRejectedValueOnce(new Error('Disconnected'));
  fireEvent.click(button('Check correction'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Disconnected');
  expect(screen.getByLabelText('Email')).toHaveValue('new@example.test');
  fireEvent.click(button('Discard edit'));
  expect(screen.getByText(/Row 2 · bad/)).toBeVisible();
  expect(api.createInvitation).not.toHaveBeenCalled();
});

it('keeps an unsaved correction when leaving is cancelled, even after the row passed review', async () => {
  const close = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    render(<AdminImport kind="invitations" orgId="one" companyName="Client" onChange={vi.fn()} onClose={close} />);
    await reviewInvites('bad,E,Viewer');
    fireEvent.click(button('Correct row 2'));
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'fix@example.test' } });
    fireEvent.click(button('Check correction'));
    await screen.findByText('Review changes');
    for (const label of ['Choose another file', 'Cancel']) {
      fireEvent.click(button(label));
      await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Download corrections/)));
      confirm.mockClear();
      expect(screen.getByText(/fix@example.test/)).toBeVisible();
    }
    expect(close).not.toHaveBeenCalled();
    expect(api.createInvitation).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(button('Choose another file'));
    expect(await screen.findByLabelText(/Choose a CSV/)).toBeEnabled();
  } finally { confirm.mockRestore(); }
});
