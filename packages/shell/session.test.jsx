import { setAccessToken } from '@platform/accessToken';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const { me, featuresFor } = vi.hoisted(() => ({ me: vi.fn(), featuresFor: vi.fn() }));
vi.mock('@platform/auth', async (importOriginal) => ({
  ...await importOriginal(),
  featuresFor, billingFor: async () => ({}),
  login: vi.fn(), loginTwoFactor: vi.fn(), logout: vi.fn(), me, setFeature: vi.fn(), setupCompany: vi.fn(), signup: vi.fn(),
}));
vi.mock('../platform/appHosts', () => ({ appFromHost: () => null }));
import { SessionProvider, useSession } from './session';
function Probe() {
  const session = useSession();
  return <><output data-testid="company">{session.tenant?.id || ''}</output><output data-testid="denied">{session.deniedCode || ''}</output><button onClick={() => session.setTenantId('second')}>Switch company</button></>;
}
const payload = { user: { id: 'qa-user' }, activeOrgId: 'first', orgs: [{ orgId: 'first', org: { name: 'First', code: 'FRST-C100' } }, { orgId: 'second', org: { name: 'Second', code: 'SCND-C100' } }] };
/* Each test is a fresh tab at a bare address: this tab's choice (sessionStorage) and the address both start empty. */
beforeEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  setAccessToken('qa-token');
  me.mockReset().mockResolvedValue(payload);
  featuresFor.mockReset().mockResolvedValue({ features: { people: true } });
});
describe('company selection across reloads', () => {
  it('restores staff identity without reading the customer plan or features', async () => {
    render(<SessionProvider companyAddress={false} staffOnly><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('company').textContent).toBe('first'));
    expect(me).toHaveBeenCalledTimes(1);
    expect(featuresFor).not.toHaveBeenCalled();
  });
  it('loads initial app settings once per company and re-reads them after a change', async () => {
    render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('company').textContent).toBe('first'));
    expect(featuresFor.mock.calls.map(([org]) => org)).toEqual(['first']);
    fireEvent.click(screen.getByRole('button', { name: 'Switch company' }));
    await waitFor(() => expect(featuresFor).toHaveBeenCalledTimes(2));
    await act(async () => { window.dispatchEvent(new Event('clor:features-changed')); });
    expect(featuresFor.mock.calls.map(([org]) => org)).toEqual(['first', 'second', 'second']);
  });
  it('restores a switched company after remount instead of jumping to the first', async () => {
    const view = render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('company').textContent).toBe('first'));
    fireEvent.click(screen.getByRole('button', { name: 'Switch company' }));
    expect(screen.getByTestId('company').textContent).toBe('second');
    view.unmount();
    render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('company').textContent).toBe('second'));
  });
  it('ignores a remembered company the user no longer belongs to', async () => {
    localStorage.setItem('clor.tenant.qa-user', 'foreign');
    render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('company').textContent).toBe('first'));
  });
});

describe('the company in the address (A-26)', () => {
  it('restores an existing session on a company link from another app', async () => {
    setAccessToken('');
    window.history.replaceState(null, '', '/o/SCND-C100/?app=accounting');
    render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('company').textContent).toBe('second'));
  });

  it('opens the company the address names, over the one this browser used last', async () => {
    localStorage.setItem('clor.tenant.qa-user', 'first');
    window.history.replaceState(null, '', '/o/scnd-c100/');
    render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('company').textContent).toBe('second'));
  });

  it('writes the company into a bare address, and switching is a new history entry', async () => {
    render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(window.location.pathname).toBe('/o/FRST-C100/'));
    const before = window.history.length;
    fireEvent.click(screen.getByRole('button', { name: 'Switch company' }));
    await waitFor(() => expect(window.location.pathname).toBe('/o/SCND-C100/'));
    expect(window.history.length).toBe(before + 1);
  });

  it('opens no company for a code that is not one of yours', async () => {
    window.history.replaceState(null, '', '/o/ZZZZ-C999/');
    render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('denied').textContent).toBe('ZZZZ-C999'));
    expect(screen.getByTestId('company').textContent).toBe('');
  });

  it("keeps this tab's company when another tab switched since", async () => {
    sessionStorage.setItem('clor.tab.tenant.qa-user', 'first');
    localStorage.setItem('clor.tenant.qa-user', 'second');
    render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('company').textContent).toBe('first'));
  });
});

describe('a new company starts with the apps picked (B2)', () => {
  it('sends the picked apps with the company and switches nothing else on afterwards', async () => {
    const auth = await import('@platform/auth');
    auth.setupCompany.mockClear();
    auth.setFeature.mockClear();
    auth.setupCompany.mockResolvedValue({ company: { orgId: 'first' }, branch: { id: 'b1' } });
    /* A button that runs createCompany from inside the provider, so the test needs no handle on the session. */
    function Make() {
      const { tenant, createCompany } = useSession();
      return (
        <button type="button" data-testid="make" data-tenant={tenant?.id || ''} onClick={() => createCompany({ name: 'First', state: 'Karnataka', apps: ['attendance'] })}>
          make
        </button>
      );
    }
    render(<SessionProvider><Make /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('make').dataset.tenant).toBe('first'));
    screen.getByTestId('make').click();
    await waitFor(() => expect(auth.setupCompany).toHaveBeenCalled());
    expect(auth.setupCompany).toHaveBeenCalledWith(expect.objectContaining({ companyName: 'First', state: 'Karnataka', apps: ['attendance'] }));
    expect(auth.setFeature).not.toHaveBeenCalled();
  });
});


it('loads the selected products after the first company clears authenticator setup', async () => {
  const gated = { ...payload, twoFactorSetupRequired: true };
  me.mockResolvedValue(gated);
  featuresFor.mockRejectedValue(Object.assign(new Error('Set up your authenticator'), { code: 'TWO_FACTOR_SETUP_REQUIRED' }));
  function Launcher() {
    const { tenant, twoFactorSetupRequired, recheckTwoFactor } = useSession();
    return twoFactorSetupRequired
      ? <button onClick={() => recheckTwoFactor()}>Continue after setup</button>
      : <output data-testid="apps">{tenant?.subscriptions?.join(',')}</output>;
  }
  render(<SessionProvider><Launcher /></SessionProvider>);
  const finish = await screen.findByRole('button', { name: 'Continue after setup' });
  expect(featuresFor).not.toHaveBeenCalled();
  me.mockResolvedValue(payload);
  featuresFor.mockResolvedValue({ features: { people: true, attendance: true, payroll: true } });
  fireEvent.click(finish);
  expect(await screen.findByTestId('apps')).toHaveTextContent('accounting,people,attendance,payroll');
});

function openSupportCompany(expiresAt) {
  window.history.replaceState(null, '', '/o/SCND-C100/');
  me.mockResolvedValue({
    ...payload,
    orgs: [payload.orgs[0], { ...payload.orgs[1], supportGrant: { scope: 'READ_ONLY', expiresAt } }],
  });
  return render(<SessionProvider><Probe /></SessionProvider>);
}

it('closes a revoked support company when its tab regains focus and on reload', async () => {
  const view = openSupportCompany(new Date(Date.now() + 60_000).toISOString());
  await waitFor(() => expect(screen.getByTestId('company')).toHaveTextContent('second'));
  me.mockResolvedValue({ ...payload, orgs: [payload.orgs[0]] });
  /*
   * Focus again on each retry: on a slow runner the first focus can land
   * before the support check is listening, or while an earlier check is
   * still in flight, and the session only re-checks on the next event.
   */
  await waitFor(() => {
    fireEvent(window, new Event('focus'));
    expect(screen.getByTestId('denied')).toHaveTextContent('SCND-C100');
  });
  expect(screen.getByTestId('company')).toBeEmptyDOMElement();
  view.unmount();
  render(<SessionProvider><Probe /></SessionProvider>);
  await waitFor(() => expect(screen.getByTestId('denied')).toHaveTextContent('SCND-C100'));
  expect(screen.getByTestId('company')).toBeEmptyDOMElement();
});

it('closes support access when its expiry passes in an open tab', async () => {
  vi.useFakeTimers();
  try {
    await act(async () => {
      openSupportCompany(new Date(Date.now() + 2_000).toISOString());
    });
    expect(screen.getByTestId('company')).toHaveTextContent('second');
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(screen.getByTestId('denied')).toHaveTextContent('SCND-C100');
    expect(screen.getByTestId('company')).toBeEmptyDOMElement();
  } finally {
    vi.useRealTimers();
  }
});
