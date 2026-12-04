import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AuthGate from './AuthGate';

vi.mock('../features/marketing/LandingPage', () => ({
  default: ({ onSignIn }) => <button onClick={onSignIn}>Open sign-in</button>,
}));
vi.mock('../api/http', () => ({ API_BASE: 'https://api.clor.in/api' }));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('signs in through the platform challenge and keeps the refresh cookie', async () => {
  const response = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
  const fetch = vi.fn()
    .mockResolvedValueOnce(response({ twoFactorRequired: true, challenge: 'test-challenge', methods: ['APP'] }))
    .mockResolvedValueOnce(response({ token: 'test-token', activeOrgId: 'books-test', activeBranchId: 'branch-test' }));
  vi.stubGlobal('fetch', fetch);
  const onAuth = vi.fn();
  render(<AuthGate onAuth={onAuth} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open sign-in' }));
  fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'test@example.com' } });
  fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'example-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In', exact: true }));

  fireEvent.change(await screen.findByLabelText('Verification code'), { target: { value: '123456' } });
  expect(onAuth).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
  await waitFor(() => expect(onAuth).toHaveBeenCalledWith('test-token'));
  expect(fetch).toHaveBeenNthCalledWith(1, 'https://api.clor.in/api/auth/login', expect.objectContaining({ credentials: 'include' }));
  expect(fetch).toHaveBeenNthCalledWith(2, 'https://api.clor.in/api/auth/login/two-factor', expect.objectContaining({
    credentials: 'include', body: JSON.stringify({ challenge: 'test-challenge', code: '123456' }),
  }));
  expect(localStorage.getItem('activeOrgId')).toBe('books-test');
});
