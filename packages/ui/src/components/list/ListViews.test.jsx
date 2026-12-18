import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ListViews from './ListViews';

const fields = { status: [['all', 'All'], ['active', 'Active']], order: [['date', 'Newest'], ['name', 'Name A–Z']] };
const value = { status: 'active', order: 'name', account: 'restricted', q: 'private', page: 8 };
const key = 'clor.list-views.v1.test';
const open = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Views' }));
  return within(screen.getByRole('dialog', { name: 'Saved views' }));
};

afterEach(() => sessionStorage.removeItem(key));

it('saves only supported choices, restores them after remount and removes the view', () => {
  const onApply = vi.fn();
  const first = render(<ListViews scope="test" value={value} fields={fields} onApply={onApply} />);
  fireEvent.click(open().getByRole('button', { name: /Save current view/ }));
  expect(JSON.parse(sessionStorage.getItem(key))).toEqual([{ status: 'active', order: 'name' }]);
  first.unmount();
  render(<ListViews scope="test" value={{ status: 'all', order: 'date' }} fields={fields} onApply={onApply} />);
  fireEvent.click(open().getByRole('button', { name: 'Active · Name A–Z' }));
  expect(onApply).toHaveBeenCalledWith({ status: 'active', order: 'name' });
  const menu = open();
  fireEvent.click(menu.getByRole('button', { name: /Remove Active/ }));
  expect(menu.queryByText('Active · Name A–Z')).toBeNull();
  fireEvent.click(menu.getByText('Reset view'));
  expect(onApply).toHaveBeenLastCalledWith({ status: 'all', order: 'date' });
});

it('discards retired filters and strips unrelated keys from stored views', () => {
  sessionStorage.setItem(key, JSON.stringify([null, value, { status: 'retired', order: 'date' }]));
  const apply = vi.fn();
  render(<ListViews scope="test" value={value} fields={fields} onApply={apply} />);
  const menu = open();
  expect(menu.getAllByRole('button', { name: /Remove/ })).toHaveLength(1);
  fireEvent.click(menu.getByRole('button', { name: 'Active · Name A–Z' }));
  expect(apply).toHaveBeenCalledWith({ status: 'active', order: 'name' });
});

it('keeps working if storage is unreadable or the browser refuses a save', () => {
  sessionStorage.setItem(key, '{invalid');
  render(<ListViews scope="test" value={value} fields={fields} onApply={vi.fn()} />);
  const menu = open();
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('disabled'); });
  try {
    fireEvent.click(menu.getByRole('button', { name: /Save current view/ }));
    expect(menu.getByRole('alert')).toHaveTextContent('Check browser storage');
    expect(menu.queryByRole('button', { name: /Remove/ })).toBeNull();
  } finally { set.mockRestore(); }
});
