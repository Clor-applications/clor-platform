import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import PeriodLockSettings from './PeriodLockSettings';

const isEnabled = vi.hoisted(() => vi.fn());
vi.mock('@ui/permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled, loading: false }) }));
vi.mock('@ui/api/purchaseDocs', () => ({ hasApiSession: () => false }));

const currentCompany = { id: 1, name: 'QA Company' };
const db = { invoices: [{ id: 21, companyId: 1, date: '2026-12-03', status: 'Unpaid' }] };

it.each([
  [true, false, false, false],
  [false, true, true, false],
  [true, true, true, true],
])('requires both the feature and the relevant permission to lock a period (%s, %s, %s)', async (enabled, canEdit, canLock, writable) => {
  isEnabled.mockReturnValue(enabled);
  const setDb = vi.fn();
  render(<PeriodLockSettings db={db} setDb={setDb} currentCompany={currentCompany} canEdit={canEdit} canLock={canLock} />);
  const save = screen.getByRole('button', { name: 'Save changes' });
  const fiscal = screen.getByRole('button', { name: 'Lock year' });
  const actions = screen.getAllByRole('button', { name: 'Lock' });
  expect(actions).toHaveLength(6);
  await waitFor(() => {
    for (const action of [save, fiscal, ...actions]) {
      if (writable) expect(action).toBeEnabled();
      else expect(action).toBeDisabled();
    }
  });
});

it('keeps unsaved lock edits during a refresh and resets them on a company switch', () => {
  isEnabled.mockReturnValue(true);
  const setDb = vi.fn();
  const view = (company, data) => <PeriodLockSettings db={data} setDb={setDb} currentCompany={company} />;
  const { rerender } = render(view(currentCompany, db));
  const mode = () => screen.getByLabelText('Sales lock mode');
  fireEvent.change(mode(), { target: { value: 'AUTO' } });
  expect(mode()).toHaveValue('AUTO');

  rerender(view({ ...currentCompany }, { ...db, expenses: [] }));
  expect(mode()).toHaveValue('AUTO');

  rerender(view({ id: 2, name: 'Second Company' }, db));
  expect(mode()).toHaveValue('MANUAL');
});
