import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AuthGate from './AuthGate';

vi.mock('../features/marketing/LandingPage', () => ({
  default: ({ onSignIn, signupUrl }) => <><button onClick={onSignIn}>Open sign-in</button><a href={signupUrl}>Sign up</a></>,
}));
vi.mock('../api/http', () => ({ API_BASE: 'https://api.clor.in/api' }));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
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


it('links signup from the Books landing and opens the login form directly at /signin', () => {
  const landing = render(<AuthGate />);
  expect(screen.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', 'https://app.clor.in/start?app=books');
  landing.unmount();
  window.history.replaceState({}, '', '/signin');
  render(<AuthGate />);
  expect(screen.getByPlaceholderText('Enter your password')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', 'https://app.clor.in/start?app=books');
});

it('opens the verified Books signup at the direct /signup address', () => {
  const original = window.location;
  const replace = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...original, pathname: '/signup', replace } });
  try {
    render(<AuthGate />);
    expect(replace).toHaveBeenCalledWith('https://app.clor.in/start?app=books');
  } finally {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  }
});


it('opens sign-in for a signed-out private dashboard link and keeps its destination', () => {
  window.history.replaceState({}, '', '/#/dashboard');
  render(<AuthGate />);
  expect(screen.getByPlaceholderText('Enter your password')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Request a Books demo' })).toHaveAttribute('href', 'https://clor.in/demo?app=books');
  expect(screen.getByRole('link', { name: 'About Books' })).toHaveAttribute('href', 'https://clor.in/products/books');
  const artwork = screen.getByRole('img', { name: /accountant reviews invoices/i });
  expect(artwork.getAttribute('src')).toContain('signin-books-960');
  expect(artwork.getAttribute('srcset')).toContain('signin-books-1536');
  expect(window.location.hash).toBe('#/dashboard');
});
