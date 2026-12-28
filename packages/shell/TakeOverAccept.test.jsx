import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = { previewClientStart: vi.fn(), acceptClientStartNew: vi.fn(), acceptClientStartSignedIn: vi.fn() };
vi.mock('@platform/admin/setups', () => ({
  previewClientStart: (...a) => api.previewClientStart(...a),
  acceptClientStartNew: (...a) => api.acceptClientStartNew(...a),
  acceptClientStartSignedIn: (...a) => api.acceptClientStartSignedIn(...a),
}));
const session = { user: null, signIn: vi.fn(), signInWithCode: vi.fn(), signOut: vi.fn() };
vi.mock('@platform/auth', () => ({ loginTwoFactorSms: vi.fn() }));
vi.mock('./session', () => ({ useSession: () => session }));
vi.mock('./AuthLayout', () => ({ default: ({ title, subtitle, children }) => <div><h1>{title}</h1><p>{subtitle}</p>{children}</div> }));

import TakeOverAccept from './TakeOverAccept';

const START = { email: 'owner@bharat.in', companyName: 'Bharat Stores', startedBy: 'Meera', firmName: 'Meera & Co', hasLogin: false };

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  session.user = null;
  session.signIn.mockReset().mockResolvedValue({});
  api.previewClientStart.mockResolvedValue(START);
  api.acceptClientStartNew.mockResolvedValue({ accepted: true });
  api.acceptClientStartSignedIn.mockResolvedValue({ accepted: true });
  delete window.location;
  window.location = { replace: vi.fn(), assign: vi.fn() };
});

/* U6: the client's door to the company their accountant started. */
describe('taking over a company', () => {
  it('says who set up which company, then makes the client’s login and takes it over', async () => {
    render(<TakeOverAccept token="t1" />);
    expect(await screen.findByText(/Meera of Meera & Co set up Bharat Stores for you on CLOR/)).toBeInTheDocument();
    expect(screen.getByText(/starts a trial.*outside access as an Accountant/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ravi' } });
    fireEvent.change(screen.getByLabelText('Choose a password'), { target: { value: 'Sunrise#Ledger42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create my account' }));
    await waitFor(() => expect(api.acceptClientStartNew).toHaveBeenCalledWith('t1', 'Ravi', 'Sunrise#Ledger42'));
    expect(session.signIn).toHaveBeenCalledWith({ email: 'owner@bharat.in', password: 'Sunrise#Ledger42' });
    expect(window.location.replace).toHaveBeenCalledWith('/');
  });

  it('lets the client, signed in with that address, take it over with one click', async () => {
    session.user = { email: 'Owner@bharat.in' };
    api.previewClientStart.mockResolvedValue({ ...START, hasLogin: true });
    render(<TakeOverAccept token="t2" />);
    expect(await screen.findByText(/existing account.*outside access as an Accountant/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Take over Bharat Stores' }));
    await waitFor(() => expect(api.acceptClientStartSignedIn).toHaveBeenCalledWith('t2'));
  });

  it('says plainly when the link no longer works', async () => {
    api.previewClientStart.mockRejectedValue(new Error('This link has expired. Ask your accountant to send it again.'));
    render(<TakeOverAccept token="t3" />);
    expect(await screen.findByText('This link has expired. Ask your accountant to send it again.')).toBeInTheDocument();
  });
});
