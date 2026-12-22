import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FilteredExport } from './FilteredExport';

const first = { id: 'a', name: '  =1+2', phone: '+911234567890' };
const last = { id: 'b', name: 'Kumar, "A"', phone: '\t@SUM(1)' };
const data = { total: 2, page: 1, pageSize: 1 };
const load = vi.fn(), refresh = vi.fn(), blob = vi.fn();
const view = { data, load, refresh, visible: [last], subject: 'users', columns: [['Name', 'name'], ['Phone', 'phone']], fileName: 'users' };
const review = () => fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

const start = () => {
  review();
  expect(screen.getByRole('dialog', { name: 'Export 2 users?' })).toHaveTextContent('Name, Phone');
  fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = blob.mockReturnValue('blob:test');
    static revokeObjectURL = vi.fn();
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('reviews the full count and protects spreadsheet cells across pages, including phone prefixes', async () => {
  load.mockResolvedValue({ rows: [first, last] });
  render(<FilteredExport {...view} />);
  start();
  await waitFor(() => expect(blob).toHaveBeenCalledOnce());
  const text = await new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsText(blob.mock.calls[0][0]);
  });
  expect(text).toContain("'  =1+2,'+911234567890");
  expect(text).toContain('"Kumar, ""A"""');
  expect(text).toContain("'\t@SUM(1)");
});

it('never silently truncates or offers an empty download', () => {
  const { rerender } = render(<FilteredExport {...view} data={{ ...data, total: 5001 }} />);
  expect(screen.getByRole('status')).toHaveTextContent('5,000');
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<FilteredExport {...view} data={{ ...data, total: 0 }} visible={[]} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  ['incomplete', [first]], ['duplicate', [last, last]], ['changed order', [last, first]],
  ['changed record', [first, { ...last, updatedAt: '2026-12-20' }]], ['old server', undefined],
])('rejects %s and offers to refresh', async (_, rows) => {
  load.mockResolvedValue({ rows });
  render(<FilteredExport {...view} />);
  start();
  fireEvent.click(await screen.findByRole('button', { name: 'Refresh results' }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(blob).not.toHaveBeenCalled();
});

it('allows cancellation and explains a permission refusal', async () => {
  load.mockRejectedValue({ status: 403 });
  render(<FilteredExport {...view} />);
  review();
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  expect(cancel).toHaveFocus();
  fireEvent.click(cancel);
  expect(load).not.toHaveBeenCalled();
  start();
  expect(await screen.findByRole('alert')).toHaveTextContent(/permissions/);
  expect(blob).not.toHaveBeenCalled();
});

it('discards a late response after changing filters or leaving the page', async () => {
  let finish;
  load.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const { unmount } = render(<FilteredExport {...view} />);
  start();
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  unmount();
  await act(async () => finish({ rows: [first, last] }));
  expect(blob).not.toHaveBeenCalled();
});

it('cancels an old review and clears a pending export when the open list changes', async () => {
  const { rerender } = render(<FilteredExport {...view} />);
  review();
  rerender(<FilteredExport {...view} data={{ ...data }} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  let finish;
  load.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  start();
  rerender(<FilteredExport {...view} data={{ ...data }} />);
  expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  await act(async () => finish({ rows: [first, last] }));
  expect(blob).not.toHaveBeenCalled();
});

it('allows just this page without accepting changed subscription values', async () => {
  load.mockResolvedValueOnce({ rows: [{ ...last, name: 'Renamed' }] }).mockResolvedValueOnce({ rows: [last] });
  render(<FilteredExport {...view} allowPage />);
  for (const n of [1, 2]) {
    review();
    fireEvent.click(screen.getByLabelText(/This page only/));
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(n));
    expect(load).toHaveBeenLastCalledWith('page');
    if (n === 1) {
      expect(await screen.findByRole('alert')).toHaveTextContent(/Refresh/);
      expect(blob).not.toHaveBeenCalled();
    }
  }
  await waitFor(() => expect(blob).toHaveBeenCalledOnce());
});

it('keeps a single page available above the all-pages limit', async () => {
  render(<FilteredExport {...view} allowPage data={{ ...data, total: 5001 }} />);
  review();
  expect(screen.getByLabelText(/All matching/)).toBeDisabled();
  expect(screen.getByLabelText(/This page only/)).toBeChecked();
});
