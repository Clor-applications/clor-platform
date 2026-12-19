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

it('recovery labels the email, associates validation, and sends the typed address', async () => {
  const fetch = vi.fn(async () => ({
    ok: true, status: 200, text: async () => JSON.stringify({ message: 'If an account exists, instructions were sent.' }),
  }));
  vi.stubGlobal('fetch', fetch);
  window.history.replaceState({}, '', '/signin');
  render(<AuthGate />);
  fireEvent.click(screen.getByRole('button', { name: /Forgot your password/i }));
  const email = screen.getByRole('textbox', { name: 'Email address' });
  expect(email).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Send Reset Link' }));
  expect(email).toHaveAccessibleDescription('Please enter your email address');
  expect(fetch).not.toHaveBeenCalled();

  fireEvent.change(email, { target: { value: 'RECOVERY@example.com' } });
  fireEvent.submit(email.closest('form'));
  await screen.findByText('If an account exists, instructions were sent.');
  expect(fetch).toHaveBeenCalledWith('https://api.clor.in/api/auth/forgot-password', expect.objectContaining({
    body: JSON.stringify({ email: 'recovery@example.com' }),
  }));
});

it('lets the recipient use their reset token and enter a new password', async () => {
  const fetch = vi.fn(async () => ({
    ok: true, status: 200, text: async () => JSON.stringify({ message: 'Password reset.' }),
  }));
  vi.stubGlobal('fetch', fetch);
  window.history.replaceState({}, '', '/signin?token=synthetic-reset-token');
  render(<AuthGate />);
  const password = await screen.findByLabelText('New password', { exact: true });
  const confirmation = screen.getByLabelText('Confirm new password', { exact: true });

  fireEvent.change(password, { target: { value: 'example-strong-password' } });
  fireEvent.change(confirmation, { target: { value: 'a-different-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Passwords do not match');
  expect(fetch).not.toHaveBeenCalled();

  fireEvent.change(confirmation, { target: { value: 'example-strong-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
  await screen.findByText('Password reset.');
  expect(fetch).toHaveBeenCalledWith('https://api.clor.in/api/auth/reset-password', expect.objectContaining({
    body: JSON.stringify({ token: 'synthetic-reset-token', password: 'example-strong-password' }),
  }));
});

it('names the sign-in fields and legal links, focuses each failed field and exposes the password toggle state', () => {
  window.history.replaceState({}, '', '/signin');
  render(<AuthGate />);
  const submit = screen.getByRole('button', { name: 'Sign In', exact: true });
  const email = screen.getByRole('textbox', { name: 'Email Address' });
  const password = screen.getByLabelText('Password', { exact: true });
  fireEvent.click(submit);
  expect(email).toHaveFocus();
  expect(email).toHaveAttribute('aria-invalid', 'true');
  expect(email).toHaveAccessibleDescription('Please enter your email address');

  fireEvent.change(email, { target: { value: 'invalid-email' } });
  fireEvent.click(submit);
  expect(email).toHaveAccessibleDescription('Please enter a valid email address');

  fireEvent.change(email, { target: { value: 'test@example.test' } });
  fireEvent.click(submit);
  expect(password).toHaveFocus();
  expect(password).toHaveAccessibleDescription('Please enter your password');

  const toggle = screen.getByRole('button', { name: 'Show password' });
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(password).toHaveAttribute('type', 'text');
  expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', 'https://clor.in/legal/terms');
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', 'https://clor.in/legal/privacy');
});
