import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ opsMe: vi.fn(), opsStartTwoFactor: vi.fn(), opsEnableTwoFactor: vi.fn() }));
vi.mock('./api', () => ({
  opsMe: () => api.opsMe(),
  opsHome: async () => ({ ticketsOpen: 7, newDemos: 3, alertsOpen: 0, trialsEnding: 5 }),
  opsMySupportGrants: async () => ({ grants: [{ id: 'g1', state: 'PENDING' }, { id: 'g2', state: 'ACTIVE' }] }),
  opsStartTwoFactor: (p) => api.opsStartTwoFactor(p),
  opsEnableTwoFactor: (code) => api.opsEnableTwoFactor(code),
}));
/* Each screen has its own tests; here they only say which one is open. */
vi.mock('./Home', () => ({ Home: ({ go }) => <div><h1>Home screen</h1><input aria-label="Draft" /><button type="button" onClick={() => go('emailLog', { status: 'FAILED' })}>Failed emails</button></div> }));
vi.mock('./Customers', () => ({ Customers: ({ initialStatus }) => <h1>Customers screen {initialStatus}</h1>, CustomerPage: ({ id, tab, back, backLabel }) => <><h1>Customer {id} {tab}</h1><button onClick={back}>Return to {backLabel}</button></> }));
vi.mock('./Staff', () => ({ Staff: () => <h1>Staff screen</h1> }));
vi.mock('./Email', () => ({ EmailAddresses: () => <h1>Addresses screen</h1>, EmailTemplates: () => <h1>Templates screen</h1>, EmailLog: ({ initialStatus }) => <h1>Log screen {initialStatus}</h1> }));
vi.mock('./AppCatalogue', () => ({ AppCatalogue: () => <h1>Catalogue screen</h1> }));
vi.mock('./AuditLog', () => ({ AuditLog: () => <h1>Audit screen</h1> }));
vi.mock('./AccessRequests', () => ({ AccessRequests: () => <h1>Access requests screen</h1> }));
vi.mock('./DemoRequests', () => ({ DemoRequests: () => <h1>Demo screen</h1>, DemoRequestDetail: ({ id, quote, back }) => <><h1>Demo detail</h1>
  <button type="button" onClick={() => quote({ request: id })}>Check price</button>
  <button type="button" onClick={back}>Back to my list</button></> }));
vi.mock('./DemoPricing', () => ({ DemoPricing: ({ initial, go }) =>
  <button type="button" onClick={() => go('demos', {}, initial.request)}>Return to demo</button> }));
vi.mock('./Explore', () => ({ ExploreLinks: () => <h1>Links screen</h1>, SampleCompany: () => <h1>Sample screen</h1> }));
vi.mock('./Trials', () => ({ Trials: ({ openSubscription }) => <div><h1>Trials screen</h1><button type="button" onClick={() => openSubscription('a9')}>Paid plan stand-in</button></div> }));
vi.mock('./Pricing', () => ({ Pricing: () => <h1>Pricing screen</h1> }));
vi.mock('./Payments', () => ({ Payments: ({ openCustomer }) => <div><h1>Payments screen</h1><button type="button" onClick={() => openCustomer('a7')}>Payer stand-in</button></div> }));
vi.mock('./Settings', () => ({ Settings: () => <h1>Tax screen</h1> }));
vi.mock('./Invoices', () => ({ Invoices: () => <h1>Invoices screen</h1>, InvoicePage: ({ id }) => <h1>Invoice {id}</h1> }));
vi.mock('./InvoiceSettings', () => ({ InvoiceSettings: () => <h1>Invoice settings screen</h1> }));
vi.mock('./Health', () => ({ Health: ({ request }) => <h1>Health screen {request}</h1> }));
vi.mock('./Tickets', () => ({ Tickets: () => <h1>Tickets screen</h1>, TicketPage: ({ id }) => <h1>Ticket {id}</h1> }));
vi.mock('./Alerts', () => ({ Alerts: () => <h1>Alerts screen</h1> }));
vi.mock('./Announcements', () => ({ Announcements: () => <h1>Announcements screen</h1> }));
vi.mock('./Offers', () => ({ Offers: () => <h1>Offers screen</h1> }));
vi.mock('./CustomPlans', () => ({ CustomPlans: () => <h1>Custom plans screen</h1>, units: (u, n) => `${n} ${u}`, unitName: (u) => u, UNIT: {} }));
vi.mock('./Deals', () => ({ Subscriptions: () => <h1>Subscriptions screen</h1>, DealDrawer: () => null }));
vi.mock('./Lists', () => ({ Organisations: () => <h1>Organisations screen</h1>, Users: () => <h1>Users screen</h1>, Denials: ({ account }) => <h1>Denials screen {account}</h1>, FeatureSwitches: () => <h1>Switches screen</h1> }));
vi.mock('./OpsSearch', () => ({ OpsSearch: ({ go }) => <button type="button" onClick={() => go('health', { request: 'req-12345678' })}>Search stand-in</button> }));
const session = vi.hoisted(() => ({ value: { user: { id: 'u1' }, restoring: false, signOut: vi.fn() } }));
vi.mock('../shell/session', () => ({ useSession: () => session.value }));
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,' } }));
vi.mock('../shell/SignIn', () => ({
  default: ({ onForgot }) => <><p>Sign in form</p><button onClick={onForgot}>Forgot password?</button></>,
}));

import OpsConsole from './OpsConsole';
import { NAV, SCREENS, parseRoute, routeHash } from './opsRoutes';

beforeEach(() => {
  api.opsMe.mockReset();
  api.opsStartTwoFactor.mockReset();
  api.opsEnableTwoFactor.mockReset();
  session.value = { user: { id: 'u1' }, restoring: false, signOut: vi.fn() };
  window.history.replaceState(null, '', '/ops');
});

describe('the operator console', () => {
  it('has a screen behind every menu item', () => {
    /* A menu item with no screen opens nothing (a "Gateways" item once shipped that way). */
    const keys = NAV.flatMap((g) => g.items.map(([key]) => key));
    expect(keys.filter((k) => typeof SCREENS[k] !== 'function')).toEqual([]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('asks a signed-out visitor to sign in', () => {
    session.value = { user: null, restoring: false };
    render(<OpsConsole />);
    expect(screen.getByText('Sign in form')).toBeInTheDocument();
    expect(document.title).toBe('Sign in · CLOR Ops');
  });

  it('opens staff password recovery from sign-in and keeps it open on reload', () => {
    session.value = { user: null, restoring: false };
    const view = render(<OpsConsole />);
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(screen.getByRole('button', { name: 'Email me a reset link' })).toBeEnabled();
    expect(window.location.pathname).toBe('/ops/forgot-password');
    view.unmount();
    render(<OpsConsole />);
    expect(screen.getByRole('textbox', { name: 'Email address' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Sign in form')).toBeInTheDocument();
  });

  it.each(['/ops', '/ops/forgot-password'])('opens and reloads a policy document from %s', (path) => {
    session.value = { user: null, restoring: false };
    window.history.replaceState(null, '', path);
    const view = render(<OpsConsole />);
    window.history.replaceState(null, '', path + '#/legal/accessibility');
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(screen.getByRole('heading', { name: 'Accessibility' })).toBeInTheDocument();
    view.unmount();
    render(<OpsConsole />);
    expect(screen.getByRole('heading', { name: 'Accessibility' })).toBeInTheDocument();
    window.history.replaceState(null, '', path);
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(path.endsWith('/forgot-password') ? screen.getByRole('heading', { name: 'Reset your password' }) : screen.getByText('Sign in form')).toBeInTheDocument();
  });

  it('opens staff recovery even when the current session belongs to a customer', async () => {
    api.opsMe.mockRejectedValue(Object.assign(new Error('This is for CLOR staff only.'), { code: 'OPERATOR_ONLY' }));
    render(<OpsConsole />);
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot staff password?' }));
    expect(screen.getByRole('button', { name: 'Email me a reset link' })).toBeEnabled();
    expect(session.value.signOut).not.toHaveBeenCalled();
  });

  it('turns away a customer with a plain page', async () => {
    api.opsMe.mockRejectedValue(Object.assign(new Error('This is for CLOR staff only.'), { code: 'OPERATOR_ONLY' }));
    render(<OpsConsole />);
    expect(await screen.findByText('This page is for CLOR staff')).toBeInTheDocument();
  });

  it('says a server failure at the gate as that, with Try again, and opens once it answers', async () => {
    /* A 503 is not "you are not staff". */
    api.opsMe.mockRejectedValueOnce(Object.assign(new Error('The server is busy. Try again in a minute.'), { status: 503 }));
    api.opsMe.mockResolvedValue({ role: 'SUPPORT', user: { id: 'u1', fullName: 'Asha Rao' } });
    render(<OpsConsole />);
    expect(await screen.findByText('The staff console did not open')).toBeInTheDocument();
    expect(screen.queryByText('This page is for CLOR staff')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Home screen')).toBeInTheDocument();
    expect(api.opsMe).toHaveBeenCalledTimes(2);
  });

  it('keeps "not staff" for the server’s own refusal, with no Try again', async () => {
    api.opsMe.mockRejectedValue(Object.assign(new Error('This is for CLOR staff only.'), { status: 403, code: 'OPERATOR_ONLY' }));
    render(<OpsConsole />);
    expect(await screen.findByText('This page is for CLOR staff')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('lets an operator without an authenticator set one up right there, then opens the console', async () => {
    api.opsMe.mockRejectedValueOnce(Object.assign(new Error('Set one up'), { code: 'TWO_FACTOR_SETUP_REQUIRED' }));
    api.opsStartTwoFactor.mockResolvedValue({ secret: 'ABCDEF', uri: 'otpauth://totp/x' });
    api.opsEnableTwoFactor.mockResolvedValue({ enabled: true, recoveryCodes: ['AAAA-BBBB', 'CCCC-DDDD'] });
    render(<OpsConsole />);
    expect(await screen.findByText('Set up your authenticator')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Set up an authenticator app/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'my-password' } });
    fireEvent.click(screen.getByRole('button', { name: /Set up an authenticator app/ }));
    fireEvent.change(await screen.findByLabelText('Code from the app'), { target: { value: '123456' } });
    expect(api.opsStartTwoFactor).toHaveBeenCalledWith('my-password');
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText('AAAA-BBBB')).toBeInTheDocument();
    expect(api.opsEnableTwoFactor).toHaveBeenCalledWith('123456');
    api.opsMe.mockResolvedValue({ user: { id: 'u1', fullName: 'Asha' }, role: 'SUPER_ADMIN' });
    fireEvent.click(screen.getByRole('button', { name: /Open the console/ }));
    expect(await screen.findByRole('button', { name: /Asha/ })).toBeInTheDocument();
  });

  it('shows the staff bar, the menu in groups, names the role, and keeps Staff and roles for the owner', async () => {
    api.opsMe.mockResolvedValue({ user: { id: 'u1', fullName: 'Asha' }, role: 'SUPPORT' });
    render(<OpsConsole />);
    expect(await screen.findByRole('button', { name: 'A · Asha · Support' })).toBeInTheDocument();
    expect(screen.getByRole('note', { name: 'Staff console' })).toHaveTextContent('CLOR Ops · internal · every action is logged with your name and a reason');
    expect(screen.getByRole('heading', { name: 'Home screen' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Staff console' });
    const menu = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menu);
    expect(menu).toHaveAttribute('aria-controls', nav.id);
    expect(within(nav).getByRole('button', { name: 'Overview' })).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(menu).toHaveFocus();
    const hash = window.location.hash;
    fireEvent.click(screen.getByRole('link', { name: 'Skip to main content' }));
    expect(window.location.hash).toBe(hash);
    expect(screen.getByRole('main')).toHaveFocus();
    expect([...nav.querySelectorAll('.ops-group-label')].map((n) => n.textContent)).toEqual(['Customers', 'Sales', 'AI Workspace', 'Platform', 'Messages', 'Trust', 'Billing', 'Product']);
    expect([...nav.querySelectorAll('.ops-nav-label')].map((b) => b.textContent.trim())).toEqual([
      'Overview', 'My work', 'Workflows', 'Insights', 'Accounts', 'Companies', 'Users', 'Subscriptions', 'Renewals', 'Tickets', 'Saved replies', 'Trials', 'Demo requests', 'Demo pricing', 'Explore links', 'My AI team', 'Platform checks', 'Background jobs', 'Plugins and integrations', 'Broken connections', 'Access refused', 'Feature switches', 'Alerts', 'Status page', 'Announcements', 'Email addresses', 'Email templates', 'Email log', 'Text messages', 'Staff audit log', 'Access requests', 'Approvals', 'Data breaches', 'Pricing', 'Custom plans', 'Offers', 'Invoices', 'Proformas', 'TDS certificates', 'Vendor documents', 'Payments', 'Subscription credits', 'Tax', 'Invoice settings', 'App catalogue', 'Sample company', 'Forms on clor.in',
    ]);
    expect(screen.queryByRole('button', { name: /Staff and roles/ })).toBeNull();
    /* There is no Gateways entry: the gateways are the Providers tab of Payments. */
    expect(within(nav).queryByRole('button', { name: /Gateways/ })).toBeNull();
    /* Counts sit on work that is waiting (open tickets, new demo requests, access requests), never on totals. */
    await waitFor(() => expect(within(nav).getByRole('button', { name: /Tickets/ })).toHaveTextContent('Tickets7'));
    expect(within(nav).getByRole('button', { name: /Demo requests/ })).toHaveTextContent('Demo requests3');
    expect(within(nav).getByRole('button', { name: /Access requests/ })).toHaveTextContent('Access requests1');
    /* Nothing open shows no count, and the lists of everything show none either. */
    expect(within(nav).getByRole('button', { name: /^Alerts/ })).toHaveTextContent(/^Alerts$/);
    for (const name of [/^Accounts/, /^Companies/, /^Users/, /^Trials/]) expect(within(nav).getByRole('button', { name }).querySelector('.ops-nav-count')).toBeNull();
    /* The rail opens a section's first page and marks where you are. */
    const rail = screen.getByRole('navigation', { name: 'Sections' });
    expect(within(rail).getByRole('button', { name: 'AI Workspace' })).toBeInTheDocument();
    expect(within(nav).queryByRole('button', { name: 'Create agent' })).toBeNull();
    fireEvent.click(within(rail).getByRole('button', { name: 'Trust' }));
    expect(screen.getByRole('heading', { name: 'Audit screen' })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: 'Trust' })).toHaveAttribute('data-current');
    /* Beside the rail the panel shows the open section's groups only (ops.css hides the rest); the phone sheet shows all. */
    expect([...nav.querySelectorAll('.ops-group[data-here] .ops-group-label')].map((n) => n.textContent)).toEqual(['Trust']);
    /* Keyboard users can skip both bars and the menu. */
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#ops-main');
    /* Sign out sits in the avatar's menu. */
    const profile = screen.getByRole('button', { name: 'A · Asha · Support' });
    fireEvent.keyDown(profile, { key: 'ArrowDown' });
    const signOut = await screen.findByRole('menuitem', { name: /Sign out/ });
    fireEvent.keyDown(signOut, { key: 'Escape' });
    await waitFor(() => expect(profile).toHaveFocus());
    fireEvent.click(profile);
    fireEvent.click(await screen.findByRole('menuitem', { name: /Sign out/ }));
    expect(session.value.signOut).toHaveBeenCalled();
  });

  it('opens the owner on Staff and roles, follows the address, and goes where Home sends it', async () => {
    api.opsMe.mockResolvedValue({ user: { id: 'u1', fullName: 'Ravi' }, role: 'SUPER_ADMIN' });
    window.history.replaceState(null, '', '/ops#/customers/a1/users');
    render(<OpsConsole />);
    expect(await screen.findByRole('heading', { name: 'Customer a1 users' })).toBeInTheDocument();
    expect(document.title).toBe('Accounts · CLOR Ops');
    expect(screen.getByRole('button', { name: 'R · Ravi · Owner' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Staff and roles/ }));
    expect(screen.getByRole('heading', { name: 'Staff screen' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/staff');
    expect(document.title).toBe('Staff and roles · CLOR Ops');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Staff console' })).getByRole('button', { name: /^Overview$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Failed emails' }));
    expect(screen.getByRole('heading', { name: 'Log screen FAILED' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/emailLog?status=FAILED');
    expect(document.title).toBe('Email log · CLOR Ops');
  });

  it('sends anybody but the owner from Staff and roles back Home', async () => {
    api.opsMe.mockResolvedValue({ user: { id: 'u1', fullName: 'Asha' }, role: 'SALES' });
    window.history.replaceState(null, '', '/ops#/staff');
    render(<OpsConsole />);
    expect(await screen.findByRole('heading', { name: 'Home screen' })).toBeInTheDocument();
    expect(document.title).toBe('Overview · CLOR Ops');
    expect(screen.getByText(/Only an Ops owner can manage staff/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }));
    expect(window.location.hash).toBe('#/home');
    expect(screen.queryByText(/Only an Ops owner/)).toBeNull();
  });

  it('opens an account on its Subscription tab from Trials, and an account from a payment', async () => {
    api.opsMe.mockResolvedValue({ user: { id: 'u1', fullName: 'Ravi' }, role: 'BILLING' });
    window.history.replaceState(null, '', '/ops#/trials');
    render(<OpsConsole />);
    fireEvent.click(await screen.findByRole('button', { name: 'Paid plan stand-in' }));
    expect(screen.getByRole('heading', { name: 'Customer a9 subscription' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/customers/a9/subscription?from=trials');
    fireEvent.click(screen.getByRole('button', { name: 'Return to Trials' }));
    expect(window.location.hash).toBe('#/trials');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Staff console' })).getByRole('button', { name: /^Payments/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Payer stand-in' }));
    expect(screen.getByRole('heading', { name: 'Customer a7 overview' })).toBeInTheDocument();
  });

  it.each([
    ['from=my-work', '#/my-work'],
    ['from=account&account=a1&via=my-work', '#/customers/a1?from=my-work'],
    ['view=scheduled&source=Website', '#/demos?view=scheduled&source=Website'],
  ])('returns to the original work context after checking prices for %s', async (filters, expected) => {
    api.opsMe.mockResolvedValue({ user: { id: 'u1', fullName: 'Ravi' }, role: 'SALES' });
    window.history.replaceState(null, '', '/ops#/demos/d1?' + filters);
    render(<OpsConsole />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check price' }));
    expect(window.location.hash).toBe('#/demoPricing?request=d1');
    fireEvent.click(screen.getByRole('button', { name: 'Return to demo' }));
    expect(window.location.hash).toBe('#/demos/d1?' + filters);
    fireEvent.click(screen.getByRole('button', { name: 'Back to my list' }));
    expect(window.location.hash).toBe(expected);
  });

  it.each([
    'from=my-work',
    'from=account&account=a1&via=my-work',
    'view=mineOverdue&status=CONTACTED&source=Website&dateBy=followUp&from=2026-12-01&to=2026-12-31&hide=users&page=2',
  ])('restores the right demo after reloading pricing with %s', async filters => {
    api.opsMe.mockResolvedValue({ user: { id: 'u1', fullName: 'Ravi' }, role: 'SALES' });
    window.history.replaceState(null, '', '/ops#/demos/d1?' + filters + '&search=private&note=private');
    const first = render(<OpsConsole />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check price' }));
    expect(window.location.hash).toBe('#/demoPricing?request=d1');
    expect(JSON.stringify(window.history.state)).not.toContain('private');
    first.unmount();
    render(<OpsConsole />);
    fireEvent.click(await screen.findByRole('button', { name: 'Return to demo' }));
    expect(window.location.hash).toBe('#/demos/d1?' + filters);
  });

  it.each([['u2', 'SALES'], ['u1', 'SUPPORT']])('does not restore the pricing return path when staff identity or role changes to %s %s', async (id, role) => {
    api.opsMe.mockResolvedValue({ user: { id: 'u1', fullName: 'Ravi' }, role: 'SALES' });
    window.history.replaceState(null, '', '/ops#/demos/d1?from=account&account=a1');
    const first = render(<OpsConsole />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check price' }));
    first.unmount();
    session.value.user.id = id;
    api.opsMe.mockResolvedValue({ user: { id, fullName: 'Kavi' }, role });
    render(<OpsConsole />);
    fireEvent.click(await screen.findByRole('button', { name: 'Return to demo' }));
    expect(window.location.hash).toBe('#/demos/d1');
  });

  it('reads and writes addresses', () => {
    expect(parseRoute('#/customers/a1/users?x=1')).toEqual({ page: 'customers', id: 'a1', tab: 'users', params: { x: '1' } });
    expect(parseRoute('')).toEqual({ page: 'home', id: '', tab: '', params: {} });
    expect(routeHash({ page: 'customers', params: { status: 'overdue', q: '' } })).toBe('#/customers?status=overdue');
  });
});

describe('staff access on a shared device', () => {
  const owner = { role: 'SUPER_ADMIN', user: { id: 'u1', fullName: 'First Owner' } };
  const reader = { role: 'READ_ONLY', user: { id: 'u2', fullName: 'Next Reader' } };

  it('clears the previous screen and ignores late replies when the signed-in person changes', async () => {
    window.history.replaceState(null, '', '/ops#/staff');
    api.opsMe.mockResolvedValueOnce(owner);
    const ui = render(<OpsConsole />);
    expect(await screen.findByText('Staff screen')).toBeVisible();
    let finish;
    api.opsMe.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.focus(window);
    expect(api.opsMe).toHaveBeenCalledTimes(2);
    let second;
    api.opsMe.mockReturnValueOnce(new Promise(resolve => { second = resolve; }));
    session.value = { ...session.value, user: { id: 'u2' } };
    ui.rerender(<OpsConsole />);
    expect(screen.queryByText('Staff screen')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Staff console' })).toBeNull();
    await act(async () => second(reader));
    await act(async () => finish(owner));
    expect(screen.getByText('Home screen')).toBeVisible();
    expect(screen.queryByText('Staff screen')).toBeNull();
    expect(screen.queryByRole('button', { name: /First Owner/ })).toBeNull();
  });

  it.each([reader, { ...owner, user: null }, { ...owner, role: 'UNKNOWN' }])('withholds the menu for an unconfirmed staff identity or role (%#)', async record => {
    api.opsMe.mockResolvedValueOnce(record).mockResolvedValueOnce(owner);
    render(<OpsConsole />);
    expect(await screen.findByText(/could not confirm your staff account/i)).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Staff console' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Home screen')).toBeVisible();
  });

  it('handles a downgrade on return without displaying private link details', async () => {
    window.history.replaceState(null, '', '/ops#/staff/private-person?note=private-case');
    api.opsMe.mockResolvedValueOnce(owner).mockResolvedValueOnce({ ...reader, user: owner.user });
    render(<OpsConsole />);
    expect(await screen.findByText('Staff screen')).toBeVisible();
    fireEvent.focus(window);
    fireEvent.focus(window);
    expect(await screen.findByText(/Only an Ops owner can manage staff/)).toBeVisible();
    expect(api.opsMe).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Staff screen')).toBeNull();
    expect(screen.queryByRole('button', { name: /Staff and roles/ })).toBeNull();
    expect(document.body).not.toHaveTextContent(/private-person|private-case/);
    expect(document.title).toBe('Overview · CLOR Ops');
  });

  it('hides a draft when the check is offline, restores it to the same role and discards it on a role change', async () => {
    api.opsMe.mockResolvedValueOnce(owner).mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce({ ...owner }).mockResolvedValueOnce({ ...owner, role: 'READ_ONLY' });
    render(<OpsConsole />);
    fireEvent.change(await screen.findByLabelText('Draft'), { target: { value: 'unfinished' } });
    fireEvent.focus(window);
    await screen.findByText('Check your staff access');
    expect(screen.getByText(/Your work is hidden/)).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('textbox', { name: 'Draft' })).toHaveValue('unfinished');
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue(''));
  });

  it('removes the staff workspace when access is revoked in another session', async () => {
    api.opsMe.mockResolvedValueOnce(owner).mockRejectedValueOnce({ code: 'OPERATOR_ONLY', status: 403 });
    render(<OpsConsole />);
    await screen.findByText('Home screen');
    fireEvent.focus(window);
    expect(await screen.findByText('This page is for CLOR staff')).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Staff console' })).toBeNull();
  });
});
