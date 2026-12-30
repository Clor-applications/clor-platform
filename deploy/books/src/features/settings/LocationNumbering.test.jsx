import { SettingsBranches } from '../admin/SettingsBranches';
import { createBranch, updateBranch } from '../../api/admin';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import NumberingSeriesDesigner from './NumberingSeriesDesigner';
import { NUMBERING_VOUCHER_DEFS, locationDefaults, getVoucherSeries, nextFreeVoucherNumber,
  bumpCompanyNextNumber, selectVoucherSeries, formatVoucherNumberPreview } from '../../utils/docSettings';

const branches = [{ id: 'ho', branchCode: 'HO', branchName: 'Head Office' }, { id: 'a', branchCode: 'A', branchName: 'North' }];
const base = { id: 1, docSettings: {
  numberingByBranch: { ho: { invoice: { prefix: 'IN/', separator: '/', digits: 3, nextNumber: 50 } } },
  numberingSeries: { invoice: [{ id: 'local', branchId: 'a', name: 'Local', prefix: 'ALT-', nextNumber: 4 }] },
} };
const defaults = locationDefaults(base, 'ho');
const company = { ...base, docSettings: { ...base.docSettings, numberingByBranch: { ...base.docSettings.numberingByBranch, a: defaults } } };
const db = { companies: [company], branches };

describe('Location document numbering', () => {
  it('matches the creation preview for every document and advances only this location', () => {
    for (const { key } of NUMBERING_VOUCHER_DEFS) {
      const number = nextFreeVoucherNumber({ db, company, voucherKey: key, branchId: 'a' });
      expect(number).toBe(formatVoucherNumberPreview({ ...defaults[key], branchCode: 'A' }));
      expect(number).toContain('A');
    }
    const [updated] = bumpCompanyNextNumber({ db, companyId: 1, voucherKey: 'invoice', usedNumber: 'IN/A/001', branchId: 'a' });
    expect(nextFreeVoucherNumber({ db, company: updated, voucherKey: 'invoice', branchId: 'a' })).toBe('IN/A/002');
    expect(updated.docSettings.numberingByBranch.ho.invoice.nextNumber).toBe(50);
  });
  it('limits additional series and selections to their location', () => {
    const selected = selectVoucherSeries(company, 'invoice', 'local', 'a');
    expect(getVoucherSeries(selected, 'invoice', 'ho')).toHaveLength(1);
    expect(nextFreeVoucherNumber({ db, company: selected, voucherKey: 'invoice', branchId: 'a' })).toBe('ALT-4');
    expect(nextFreeVoucherNumber({ db, company: selected, voucherKey: 'invoice', branchId: 'ho' })).toBe('IN/050');
  });
  it('filters previews and saves new series against the chosen location', () => {
    const setDb = vi.fn();
    render(<NumberingSeriesDesigner db={db} currentCompany={company} branches={[...branches].reverse()} setDb={setDb} />);
    expect(screen.getByRole('heading', { name: 'Transaction series' })).toBeInTheDocument();
    expect(screen.getByLabelText('Location')).toHaveValue('ho');
    expect(screen.queryByText('Company defaults')).toBeNull();
    expect(screen.getByText('IN/050')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'a' } });
    expect(screen.getByText('IN/A/001')).toBeTruthy();
    fireEvent.click(screen.getByText('New series'));
    fireEvent.change(screen.getByLabelText('Series name'), { target: { value: 'Counter' } });
    fireEvent.click(screen.getByText('Save series'));
    const saved = setDb.mock.calls[0][0](db).companies[0];
    expect(getVoucherSeries(saved, 'invoice', 'a').at(-1).name).toBe('Counter');
    expect(getVoucherSeries(saved, 'invoice', 'ho')).toHaveLength(1);
  });
});

vi.mock('../../api/admin', () => ({
  listBranches: async () => ({ branches }),
  listWarehouses: async () => ({ warehouses: [{ id: 'wh', branchId: 'a', name: 'North Store', code: 'NS' }] }),
  updateBranch: vi.fn(async () => ({})),
  createBranch: vi.fn(async () => ({ branch: branches[1] })),
}));
vi.mock('../../components/pickers/PopupSelect', () => ({
  default: ({ label, onChange }) => <button type="button" onClick={() => onChange('Karnataka')}>{label}</button>,
}));

it('explains automatic numbering and uses only the series returned on creation', async () => {
  const setDb = vi.fn();
  const { container } = render(<SettingsBranches orgId="org" company={base} setDb={setDb} />);
  fireEvent.click(await screen.findByText('Create Location'));
  const form = container.querySelector('.branch-create-form');
  const change = (field, value) => fireEvent.change(field, { target: { value } });
  change(form.querySelector('input'), 'A');
  change(form.querySelector('select'), 'SERVICE');
  fireEvent.click(screen.getByText('State *'));
  expect(screen.queryByText('First number')).toBeNull();
  expect(screen.getByRole('note').textContent).toMatch(/Head Office default format/);
  expect(screen.queryByText('Transaction series')).toBeNull();
  expect(form.querySelector('[name="includeLocation"]')).toBeNull();
  createBranch.mockRejectedValueOnce(new Error('Location unavailable'));
  fireEvent.submit(form);
  await screen.findByText('Location unavailable');
  expect(setDb).not.toHaveBeenCalled();
  createBranch.mockResolvedValueOnce({ branch: branches[1], series: [{
    id: 'sa', branchId: 'a', docType: 'INVOICE', isDefault: true, isActive: true, nextNumber: 1,
    formatJson: JSON.stringify({ prefix: 'IN/', includeBranchCode: true, branchCode: 'A' }),
  }] });
  fireEvent.submit(form);
  await vi.waitFor(() => expect(setDb).toHaveBeenCalledTimes(1));
  const saved = setDb.mock.calls[0][0]({ companies: [base, { id: 2 }] });
  expect(createBranch.mock.calls.at(-1)[1]).not.toHaveProperty('numbering');
  expect(saved.companies[0].docSettings.numberingByBranch.a.invoice).toMatchObject({ serverId: 'sa', nextNumber: 1 });
  expect(saved.companies[1]).toEqual({ id: 2 });
});

it('uses the creation layout when editing without reinitialising location settings', async () => {
  const { container } = render(<SettingsBranches orgId="org" company={base} setDb={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Head Office' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  const editor = container.querySelector('form.branch-create-form');
  expect(editor.querySelector('input').readOnly).toBe(true);
  expect([...editor.querySelectorAll('.branch-editor-section-title')].map(el => el.textContent))
    .toEqual(['Address', 'GST & Contact', 'Warehouse']);
  expect(screen.queryByText(/include location in the default/i)).toBeNull();
  fireEvent.change(screen.getByDisplayValue('Head Office'), { target: { value: 'Changed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(screen.getByDisplayValue('Head Office')).toBeTruthy();
});

it('shows the linked warehouse without numbering controls in Edit Location', async () => {
  render(<SettingsBranches orgId="org" company={base} setDb={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'North' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(await screen.findByDisplayValue('North Store')).toBeTruthy();
  expect(screen.queryByRole('note')).toBeNull();
  expect(screen.queryByText('Transaction series')).toBeNull();
  expect(screen.queryByText(/include location in the default/i)).toBeNull();
});

it('uses the current location address for a trading warehouse unless a separate one is chosen', async () => {
  const { container } = render(<SettingsBranches orgId="org" company={base} setDb={vi.fn()} />);
  fireEvent.click(await screen.findByText('Create Location'));
  const change = (field, value) => fireEvent.change(field, { target: { value } });
  change(screen.getByLabelText(/^Type/), 'TRADING');
  expect(screen.getByText(/A warehouse is required/)).toBeTruthy();
  change(screen.getByLabelText(/^Warehouse Code/), 'wh');
  change(screen.getByLabelText(/^Warehouse Name/), 'Main');
  change(screen.getByLabelText(/^Address Line 1/), 'First Road');
  fireEvent.click(screen.getByText('State *'));
  fireEvent.click(screen.getByLabelText('Use location address'));
  expect(screen.getAllByLabelText(/^Address Line 1/)).toHaveLength(2);
  fireEvent.click(screen.getByLabelText('Use location address'));
  change(screen.getByLabelText(/^Address Line 1/), 'Second Road');
  fireEvent.submit(container.querySelector('form.location-form'));
  await vi.waitFor(() => expect(createBranch.mock.calls.at(-1)[1].warehouse).toMatchObject({
    code: 'WH', name: 'Main', addressLine1: 'Second Road', state: 'Karnataka',
  }));
});

it('shares the location layout and type labels between view and edit', async () => {
  const { container } = render(<SettingsBranches orgId="org" company={base} setDb={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'North' }));
  const body = container.querySelector('.location-body');
  expect(body.disabled).toBe(true);
  expect(screen.getByDisplayValue('Service & Trade')).toBeTruthy();
  expect(await screen.findByDisplayValue('North Store')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(container.querySelector('.location-body')).toBe(body);
  expect(body.disabled).toBe(false);
  expect([...body.querySelector('select').options].map(o => o.text)).toEqual(['Select type', 'Service', 'Trade', 'Service & Trade']);
});

it('opens text-only location actions by right click and keyboard', async () => {
  const { container } = render(<SettingsBranches orgId="org" company={base} setDb={vi.fn()} />);
  const row = (await screen.findByRole('button', { name: 'North' })).closest('tr');
  expect(screen.queryByText('Actions')).toBeNull();
  fireEvent.contextMenu(row);
  for (const name of ['Edit', 'Mark inactive', 'Delete']) {
    expect((await screen.findByRole('button', { name })).querySelector('svg')).toBeNull();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(container.querySelector('form.location-form')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
  expect(await screen.findByRole('button', { name: 'Delete' })).toBeTruthy();
});

it('keeps Edit separate from Save and refreshes the saved location', async () => {
  const refresh = vi.fn();
  const { container } = render(<SettingsBranches orgId="org" company={base} setDb={vi.fn()} onBranchesChanged={refresh} />);
  fireEvent.click(await screen.findByRole('button', { name: 'North' }));
  const edit = screen.getByRole('button', { name: 'Edit' });
  fireEvent.click(edit);
  expect(edit.isConnected).toBe(false);
  expect(container.querySelector('.location-body').disabled).toBe(false);
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.change(screen.getByDisplayValue('North'), { target: { value: 'North Office' } });
  fireEvent.change(screen.getByLabelText(/^Address Line 1/), { target: { value: 'Main Road' } });
  fireEvent.click(screen.getByText('State *'));
  updateBranch.mockResolvedValueOnce({ branch: { ...branches[1], branchName: 'North Office' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(screen.getByDisplayValue('North Office')).toBeTruthy();
  expect(container.querySelector('.location-body').disabled).toBe(true);
});

it('changes the preview and saves a new series only at the drawer location', () => {
  const setDb = vi.fn();
  render(<NumberingSeriesDesigner db={db} currentCompany={company} branches={branches} setDb={setDb} />);
  fireEvent.click(screen.getByText('New series'));
  const location = screen.getAllByLabelText('Location').at(-1);
  expect(location.value).toBe('ho');
  fireEvent.change(location, { target: { value: 'a' } });
  expect(screen.queryByLabelText('Separator')).toBeNull();
  expect(screen.getByText('INS2A001')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Series name'), { target: { value: 'North counter' } });
  fireEvent.click(screen.getByText('Save series'));
  const updated = setDb.mock.calls[0][0](db).companies[0];
  expect(getVoucherSeries(updated, 'invoice', 'a').at(-1)).toMatchObject({ name: 'North counter', branchId: 'a', separator: '' });
  expect(getVoucherSeries(updated, 'invoice', 'ho').some(x => x.name === 'North counter')).toBe(false);
});

it('warns only when the complete invoice number exceeds 16 characters', () => {
  render(<NumberingSeriesDesigner db={db} currentCompany={company} branches={branches} setDb={vi.fn()} />);
  fireEvent.click(screen.getByText('New series'));
  const set = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  set('Custom text 1', '');
  set('Number of digits', '16');
  expect(screen.getByText('0000000000000001')).toBeTruthy();
  expect(screen.queryByText(/GST Rule 46/)).toBeNull();
  set('Custom text 2', 'X');
  expect(screen.getByText(/17 characters.*GST Rule 46/)).toBeTruthy();
});

it('previews compact month-first series dates', () => {
  const today = new Date();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const yyyy = String(today.getFullYear());
  for (const [dateFormat, expected] of [['mmyy', mm + yyyy.slice(-2)], ['mmyyyy', mm + yyyy]]) {
    expect(formatVoucherNumberPreview({ prefix: 'IN', dateFormat, digits: 4 })).toBe(`IN-${expected}-0001`);
  }
});

it.each([['2026-03-31', '2526'], ['2026-04-01', '2627']])('previews compact FY on %s', (date, fy) => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(date + 'T12:00:00'));
    expect(formatVoucherNumberPreview({ prefix: 'IN', dateFormat: 'fycompact' })).toBe(`IN-${fy}-1`);
  } finally {
    vi.useRealTimers();
  }
});

it('limits the next number and preserves it for correction when reducing digits', () => {
  render(<NumberingSeriesDesigner db={db} currentCompany={company} branches={branches} setDb={vi.fn()} />);
  fireEvent.click(screen.getByText('New series'));
  const digits = screen.getByLabelText('Number of digits');
  const next = screen.getByLabelText('Starting / next number');
  const change = (node, value) => fireEvent.change(node, { target: { value } });
  change(digits, '7');
  change(next, '1234567');
  change(next, '12345678');
  expect(next.value).toBe('1234567');
  change(digits, '4');
  expect(next.value).toBe('1234567');
  expect(screen.getByText('Save series').disabled).toBe(true);
  change(next, '1234');
  expect(screen.getByText('Save series').disabled).toBe(false);
});

it('moves the financial year before the prefix in the live series preview', () => {
  render(<NumberingSeriesDesigner db={db} currentCompany={company} branches={branches} setDb={vi.fn()} />);
  fireEvent.click(screen.getByText('New series'));
  fireEvent.change(screen.getByLabelText('Custom text 1'), { target: { value: 'RETAIL' } });
  fireEvent.change(screen.getByLabelText('Date format'), { target: { value: 'fycompact' } });
  fireEvent.click(screen.getByRole('button', { name: 'Move Financial year up' }));
  expect(screen.getByText(/^\d{4}RETAIL/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Move Financial year up' }).disabled).toBe(true);
});

it('uses the compact series header and closes with Cancel', () => {
  render(<NumberingSeriesDesigner db={db} currentCompany={company} branches={branches} setDb={vi.fn()} />);
  fireEvent.click(screen.getByText('New series'));
  expect(screen.getByText('Save series').closest('.ui-drawer-header')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByText('Save series')).toBeNull();
});

it('shows the series location in its own column', () => {
  render(<NumberingSeriesDesigner db={db} currentCompany={company} branches={branches} setDb={vi.fn()} />);
  expect(screen.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Series', 'Location', 'Next number', 'Format', 'Status']);
  expect(screen.getByRole('cell', { name: 'Head Office' }).cellIndex).toBe(1);
});
