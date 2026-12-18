import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PermissionContext } from '@ui/permissions/context';
import { GstRegistrationsSettings } from './AccountingSettingsView';

const editPermission = 'SETTINGS::Tax Settings::EDIT';
const viewPermission = 'SETTINGS::Tax Settings::VIEW';
const asUser = (key) => ({ permissions: new Set([key]), can: (permission) => permission === key });
const company = { id: 1, name: 'QA Company' };

it('keeps GST enable read-only for a Viewer and available to an authorized editor', () => {
  const setDb = vi.fn();
  const db = { companies: [company] };
  const screenFor = (role) => (
    <PermissionContext.Provider value={asUser(role)}>
      <GstRegistrationsSettings db={db} setDb={setDb} currentCompany={company} />
    </PermissionContext.Provider>
  );
  const { rerender } = render(screenFor(viewPermission));
  const enable = screen.getByRole('button', { name: 'Enable GST' });
  expect(enable).toBeDisabled();
  fireEvent.click(enable);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(setDb).not.toHaveBeenCalled();
  rerender(screenFor(editPermission));
  expect(enable).toBeEnabled();
  fireEvent.click(enable);
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
});
