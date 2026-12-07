import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const resend = vi.fn();
vi.mock('@platform/auth', () => ({ resendVerification: (...a) => resend(...a) }));
const session = { user: null, createCompany: vi.fn(), signOut: vi.fn() };
vi.mock('./session', () => ({ useSession: () => session }));
vi.mock('./GatePage', () => ({
  default: ({ title, subtitle, children }) => <div><h1>{title}</h1><p>{subtitle}</p>{children}</div>,
}));

/* A native select stands in for the searchable menu, which has its own tests. */
vi.mock('@ui/components/ui/SelectField', () => ({ SelectField: ({ children, ...p }) => <select {...p}>{children}</select> }));

import CompanySetup from './CompanySetup';

beforeEach(() => {
  resend.mockReset();
  session.createCompany.mockReset();
  session.signOut.mockReset();
});

/* R2: no company before the owner's email is proved. */
describe('company setup waits for email proof', () => {
  it('shows Check your email for an unproved owner and sends a new link', async () => {
    session.user = { email: 'asha@example.com', emailVerifiedAt: null };
    resend.mockResolvedValue({ sent: true });
    render(<CompanySetup />);
    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText(/We sent a link to asha@example.com/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Company name')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(await screen.findByRole('status')).toHaveTextContent('A new link is on its way to asha@example.com.');
    expect(resend).toHaveBeenCalledTimes(1);
  });

  it('asks for the company when the address is proved', () => {
    session.user = { email: 'asha@example.com', emailVerifiedAt: '2026-12-07T10:00:00Z' };
    render(<CompanySetup />);
    expect(screen.getByLabelText('Company name')).toBeInTheDocument();
  });

  it('switches to Check your email when the server refuses with EMAIL_NOT_PROVED', async () => {
    session.user = { email: 'asha@example.com' };
    session.createCompany.mockRejectedValue(Object.assign(new Error('Prove your email first.'), { code: 'EMAIL_NOT_PROVED' }));
    render(<CompanySetup />);
    fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Rao Textiles' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'Karnataka' } });
    fireEvent.click(screen.getByRole('button', { name: /continue|next/i }));
    const create = await screen.findByRole('button', { name: /Open Rao Textiles/ });
    fireEvent.click(create);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument());
  });
});
