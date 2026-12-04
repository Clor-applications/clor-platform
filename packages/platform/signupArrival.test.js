import { describe, expect, it, vi } from 'vitest';
import { prepareSignupArrival } from './signupArrival';

describe('new-company arrival on a product host', () => {
  it('drops the previous local identity before the API cookie restores the company in the URL', () => {
    const storage = { removeItem: vi.fn() };
    const history = { state: null, replaceState: vi.fn() };
    prepareSignupArrival(new URL('https://books.clor.in/o/1234567890/?signup=complete&open=invoices'), history, storage);
    expect(storage.removeItem).toHaveBeenCalledWith('token');
    expect(storage.removeItem).toHaveBeenCalledWith('activeOrgId');
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/o/1234567890/?open=invoices');
  });

  it.each([
    'https://app.clor.in/o/1234567890/?app=accounting&signup=complete',
    'https://people.clor.in/o/1234567890/',
    'https://people.clor.in/start?signup=complete',
  ])('leaves the current session in place at %s', (url) => {
    const storage = { removeItem: vi.fn() };
    prepareSignupArrival(new URL(url), {}, storage);
    expect(storage.removeItem).not.toHaveBeenCalled();
  });
});
