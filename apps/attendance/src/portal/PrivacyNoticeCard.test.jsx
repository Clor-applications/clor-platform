import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PrivacyNoticeCard } from './EmployeePortal';
import { getPrivacyNotice, grantConsent, readPrivacyNotice } from './portalApi';

vi.mock('./portalApi', async (original) => ({
  ...await original(), getPrivacyNotice: vi.fn(), grantConsent: vi.fn(), readPrivacyNotice: vi.fn(),
}));

it('keeps reading the notice separate from granting a single purpose', async () => {
  const notice = { version: 'test.v2', sections: [] };
  const permissions = { PHONE: { available: true }, BIOMETRIC: { available: true } };
  getPrivacyNotice.mockResolvedValueOnce({ read: false, notice, permissions }).mockResolvedValueOnce({
    read: true, notice, permissions: { ...permissions, PHONE: { available: true, granted: true } },
  });
  readPrivacyNotice.mockResolvedValue({ read: true });
  grantConsent.mockResolvedValue({ ok: true });
  render(<PrivacyNoticeCard guard={(p) => p} always />);
  fireEvent.click(screen.getByRole('button', { name: /read the privacy notice/i }));
  expect(await screen.findByRole('button', { name: /allow location/i })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: /I have read this/i }));
  await screen.findByText('You have read this version.');
  expect(grantConsent).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /allow location/i }));
  await screen.findByText(/allowed location/i);
  expect(grantConsent).toHaveBeenCalledExactlyOnceWith('PHONE', notice.version);
  expect(screen.getByRole('button', { name: /allow encrypted/i })).toBeEnabled();
});
