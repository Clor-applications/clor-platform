import { getAccessToken, setAccessToken } from '@platform/accessToken';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ options: vi.fn(), start: vi.fn(), pending: vi.fn(), confirm: vi.fn() }));
vi.mock('@platform/auth', () => ({
  signupOptions: (...args) => api.options(...args),
  signupStart: (b) => api.start(b),
  signupPending: (t) => api.pending(t),
  signupConfirm: (b) => api.confirm(b),
}));

import Start from './Start';
import { appOf, forgetStartLink, isStartPath } from './startLink';
import { pickOption } from '@ui/components/ui/pickOption';

const OFFER = {
  apps: [
    { code: 'accounting', name: 'Books' },
    { code: 'people', name: 'People' },
    { code: 'attendance', name: 'Attendance' },
    { code: 'payroll', name: 'Payroll' },
  ],
  trialDays: 14,
  planCode: null,
  linkHours: 24,
};

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.options.mockResolvedValue(OFFER);
  forgetStartLink();
});

describe('Start a free trial', () => {
  it('knows its address and the site’s product slugs', () => {
    expect(isStartPath('/start')).toBe(true);
    expect(isStartPath('/start/')).toBe(true);
    expect(isStartPath('/signup')).toBe(false);
    expect(appOf('books')).toBe('accounting');
    expect(appOf('People')).toBe('people');
    expect(appOf('projects')).toBe('');
  });

  it('keeps Payroll trial sign-up available and names the signed-in session on its continuation', async () => {
    window.history.replaceState(null, '', '/start?app=payroll');
    const onSignIn = vi.fn();
    const { rerender } = render(<Start onHome={() => {}} onSignIn={onSignIn} />);
    expect(await screen.findByRole('heading', { name: 'Sign up for Payroll' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    rerender(<Start onHome={() => {}} onSignIn={onSignIn} signedIn={{ name: 'Viewer' }} />);
    expect(screen.getByText(/signed in as Viewer/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Payroll' }));
    expect(onSignIn).toHaveBeenCalledWith('payroll');
  });

  it('asks for the email, says the days and that no card is taken, sends the link for the app the pricing button named, then says check your mail', async () => {
    window.history.replaceState(null, '', '/start?app=books');
    api.start.mockResolvedValue({ ok: true });
    render(<Start onHome={() => {}} onSignIn={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Sign up for Books' })).toBeInTheDocument();
    expect(await screen.findByText(/14 days free, no card\./)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: ' Asha@Rao.in ' } });
    fireEvent.click(screen.getByRole('button', { name: /Send me the link/ }));
    await waitFor(() => expect(api.start).toHaveBeenCalledWith({ email: 'asha@rao.in', app: 'accounting', plan: undefined, website: undefined }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText(/We sent a link to asha@rao.in/)).toBeInTheDocument();
    /* It can be sent again, once. */
    fireEvent.click(screen.getByRole('button', { name: 'Send it again' }));
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: 'Sent again' })).toBeDisabled();
  });

  it('keeps a pricing offer with its product and only passes the product to guided demos', async () => {
    window.history.replaceState(null, '', '/start?app=books&plan=books-plus');
    api.start.mockResolvedValue({ linkHours: 12 });
    render(<Start />);
    await screen.findByText(/14 days free/);
    expect(api.options).toHaveBeenCalledWith('accounting', 'books-plus');
    expect(screen.getByRole('link', { name: 'Request a guided demo' })).toHaveAttribute('href', 'https://clor.in/demo?app=books');
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'test@example.com' } });
    api.options.mockResolvedValue({ ...OFFER, trialDays: 21 });
    await pickOption(screen.getByLabelText('Product to try first'), 'People');
    await screen.findByText(/21 days free/);
    expect(api.options).toHaveBeenLastCalledWith('people', undefined);
    expect(screen.getByRole('link', { name: 'Request a guided demo' })).toHaveAttribute('href', 'https://clor.in/demo?app=people');
    fireEvent.click(screen.getByRole('button', { name: /Send me the link/ }));
    await screen.findByText(/12 hours/);
    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ email: 'test@example.com', app: 'people', plan: undefined }));
  });

  it('offers a retry for temporary failures without losing the private link and updates the end date as products change', async () => {
    window.history.replaceState(null, '', '/start?t=retry-0123456789abcdef');
    api.pending.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      ...OFFER, app: 'people', email: 'test@example.com', daysBySelection: { people: 21, 'payroll,people': 7, 'accounting,payroll,people': 0 },
    });
    render(<Start />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findByText(/trial runs 21 days/);
    expect(window.location.search).toBe('');
    expect(api.pending).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Payroll' }));
    expect(screen.getByText(/trial runs 7 days/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Books' }));
    expect(screen.getByRole('button', { name: /Open People/ })).toBeDisabled();
    expect(screen.getByText(/This selection has no free trial/)).toBeInTheDocument();
  });

  it('never substitutes a generic offer for a product that is unavailable', async () => {
    window.history.replaceState(null, '', '/start?app=books');
    api.options.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ...OFFER, apps: OFFER.apps.slice(1) });
    render(<Start />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Send me the link/ })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Request a guided demo' })).toHaveAttribute('href', 'https://clor.in/demo?app=books');
  });

  it('shows the server’s refusal for an email that already signs in, and offers sign in', async () => {
    window.history.replaceState(null, '', '/start');
    api.start.mockRejectedValue(Object.assign(new Error('Somebody already signs in to CLOR with this email. Sign in instead, or use another address.'), { status: 409, code: 'EMAIL_TAKEN' }));
    const onSignIn = vi.fn();
    render(<Start onHome={() => {}} onSignIn={onSignIn} />);
    expect(await screen.findByRole('heading', { name: 'Sign up for CLOR' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'asha@rao.in' } });
    fireEvent.click(screen.getByRole('button', { name: /Send me the link/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody already signs in to CLOR with this email');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalled();
  });

  it('opens the mailed link: the token leaves the address, the email is confirmed, Books asks for the state, People includes Attendance, and Open CLOR makes the account and opens the app', async () => {
    window.history.replaceState(null, '', '/start?t=mail-token-0123456789abcdef');
    api.pending.mockResolvedValue({ email: 'asha@rao.in', app: 'accounting', apps: OFFER.apps, trialDays: 14, planCode: null, expiresAt: '2026-11-11T00:00:00Z' });
    api.confirm.mockResolvedValue({ token: 'access-token', activeOrgId: 'o1', app: 'accounting', apps: ['accounting', 'people', 'attendance'], trialEndsAt: '2026-11-24T00:00:00Z', trialDays: 14 });
    const replace = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, replace, search: original.search, pathname: original.pathname } });
    try {
      render(<Start onHome={() => {}} onSignIn={() => {}} />);
      expect(await screen.findByRole('heading', { name: 'Set up your company' })).toBeInTheDocument();
      expect(api.pending).toHaveBeenCalledWith('mail-token-0123456789abcdef');
      expect(window.history.state).toBeNull();
      expect(screen.getByText(/asha@rao.in is confirmed\. Your trial runs 14 days, no card\./)).toBeInTheDocument();

      expect(screen.getByRole('radio', { name: 'Regular company' })).toBeChecked();
      fireEvent.click(screen.getByRole('radio', { name: 'CA firm' }));
      expect(screen.getByText(/Each client grants access separately/)).toBeVisible();

      /* Books is ticked from the link, so the state is asked. */
      const books = screen.getByRole('checkbox', { name: /Books/ });
      expect(books).toBeChecked();
      expect(screen.getByLabelText('State of your head office')).toBeInTheDocument();
      /* Without Books the state question goes away. */
      fireEvent.click(books);
      expect(screen.queryByLabelText('State of your head office')).not.toBeInTheDocument();
      fireEvent.click(books);

      /* People ticks Attendance and says so. */
      fireEvent.click(screen.getByRole('checkbox', { name: /People/ }));
      const attendance = screen.getByRole('checkbox', { name: /Attendance/ });
      expect(attendance).toBeChecked();
      expect(attendance).toBeDisabled();
      expect(screen.getByText('People includes Attendance, so both are on.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Open Books/ })).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Asha Rao' } });
      fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Rao Textiles' } });
      /* A password is chosen here, so the owner can sign in again and set up the authenticator. */
      fireEvent.click(screen.getByRole('button', { name: /Open Books/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Choose a password of at least 8 characters');
      fireEvent.change(screen.getByLabelText('Choose a password'), { target: { value: 'rao-textiles-2026' } });
      fireEvent.click(screen.getByRole('button', { name: /Open Books/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Choose the state of your head office');
      expect(api.confirm).not.toHaveBeenCalled();
      await pickOption(screen.getByLabelText('State of your head office'), 'Karnataka');
      fireEvent.click(screen.getByRole('button', { name: /Open Books/ }));
      await waitFor(() =>
        expect(api.confirm).toHaveBeenCalledWith({ token: 'mail-token-0123456789abcdef', accountType: 'CA_FIRM', ownerName: 'Asha Rao', companyName: 'Rao Textiles', apps: ['accounting', 'people'], state: 'Karnataka', password: 'rao-textiles-2026' }),
      );
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/?app=accounting'));
      expect(localStorage.getItem('token')).toBeNull();
      expect(getAccessToken()).toBe('access-token');
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
      setAccessToken('');
    }
  });

  it('asks for the GSTIN, optional: typing one fills its state, a wrong one is refused, and it goes with the account', async () => {
    window.history.replaceState(null, '', '/start?t=mail-token-0123456789abcdef&app=people');
    api.pending.mockResolvedValue({ email: 'asha@rao.in', app: 'people', apps: OFFER.apps, trialDays: 14, planCode: null, expiresAt: '2026-11-11T00:00:00Z' });
    api.confirm.mockResolvedValue({ token: 'access-token', activeOrgId: 'o1', app: 'people', apps: ['people', 'attendance'], trialEndsAt: '2026-11-24T00:00:00Z', trialDays: 14 });
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, replace: vi.fn(), search: original.search, pathname: original.pathname } });
    try {
      render(<Start onHome={() => {}} onSignIn={() => {}} />);
      await screen.findByRole('heading', { name: 'Set up your company' });
      const books = screen.getByRole('checkbox', { name: /Books/ });
      if (books.checked) fireEvent.click(books);
      if (!screen.getByRole('checkbox', { name: /People/ }).checked) fireEvent.click(screen.getByRole('checkbox', { name: /People/ }));
      /* Without Books and without a GSTIN, no state is asked. */
      expect(screen.getByLabelText(/GSTIN/)).toBeInTheDocument();
      expect(screen.queryByLabelText('State of your head office')).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Asha Rao' } });
      fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Rao Textiles' } });
      fireEvent.change(screen.getByLabelText('Choose a password'), { target: { value: 'rao-textiles-2026' } });
      fireEvent.change(screen.getByLabelText(/GSTIN/), { target: { value: '29abcde1234' } });
      fireEvent.click(screen.getByRole('button', { name: /Open People/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Check the GSTIN');
      expect(api.confirm).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText(/GSTIN/), { target: { value: '29abcde1234f1z5' } });
      expect(screen.getByLabelText('State of your head office')).toHaveTextContent('Karnataka');
      expect(screen.getByText('Taken from the GSTIN.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Open People/ }));
      await waitFor(() =>
        expect(api.confirm).toHaveBeenCalledWith(expect.objectContaining({ apps: ['people'], state: 'Karnataka', gstin: '29ABCDE1234F1Z5' })),
      );
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
      setAccessToken('');
    }
  });

  it('says a link has ended, in plain words, with a way to start again', async () => {
    window.history.replaceState(null, '', '/start?t=old-token-0123456789abcdef');
    api.pending.mockRejectedValue(Object.assign(new Error('This link has ended.'), { status: 410, code: 'LINK_ENDED' }));
    render(<Start onHome={() => {}} onSignIn={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'This link has ended' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Start again/ }));
    expect(await screen.findByRole('heading', { name: 'Sign up for CLOR' })).toBeInTheDocument();
  });
});
