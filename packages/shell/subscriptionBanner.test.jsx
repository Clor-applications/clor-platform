import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SubscriptionBanner } from './Shell.jsx';

afterEach(cleanup);
const working = { restricted: true, inGoodStanding: true, status: 'trialing' };

describe('the strip under the top bar', () => {
  it('says nothing while there is nothing to say', () => {
    const { container } = render(<SubscriptionBanner billing={working} onOpen={() => {}} />);
    expect(container.innerHTML).toBe('');
  });
  it('counts a trial down and opens the plans', () => {
    const open = vi.fn();
    render(<SubscriptionBanner billing={{ ...working, notice: { kind: 'trial', text: 'Your free trial ends on 5 January 2027, in 11 days.', invoiceId: null } }} onOpen={open} />);
    expect(screen.getByRole('status').textContent).toMatch(/in 11 days/);
    fireEvent.click(screen.getByRole('button', { name: 'See plans' }));
    expect(open).toHaveBeenCalledWith('billing', {});
  });
  it('opens the unpaid invoice', () => {
    const open = vi.fn();
    render(<SubscriptionBanner billing={{ ...working, status: 'active', notice: { kind: 'unpaid', late: false, text: 'Invoice CLOR/26-27/0004 is due by 1 January 2027.', invoiceId: 'i4' } }} onOpen={open} />);
    expect(screen.getByRole('status').className).not.toMatch(/ui-billing-strip/);
    fireEvent.click(screen.getByRole('button', { name: 'Open invoice' }));
    expect(open).toHaveBeenCalledWith('invoices', { invoice: 'i4' });
  });
  it('is a warning only once the invoice is late', () => {
    render(<SubscriptionBanner billing={{ ...working, status: 'active', notice: { kind: 'unpaid', late: true, text: 'Invoice CLOR/26-27/0004 was due on 1 January 2027.', invoiceId: 'i4' } }} />);
    expect(screen.getByRole('status').className).toMatch(/ui-billing-strip/);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('gives the reason once the account is read-only', () => {
    render(<SubscriptionBanner billing={{ restricted: true, inGoodStanding: false, status: 'active', reason: 'Your paid period ended on 1 December 2026.' }} />);
    expect(screen.getByRole('status').textContent).toBe('Your paid period ended on 1 December 2026.');
  });
});
