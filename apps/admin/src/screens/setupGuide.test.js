import { describe, expect, it } from 'vitest';
import { setupSteps } from './SetupGuide';

/* The setup guide ticks a step only from what the server holds. */
describe('setup guide', () => {
  const base = {
    tenantId: 'c1',
    overview: { companies: [{ orgId: 'c1', gstin: '' }] },
    profile: { pan: '', addressLine: '' },
    directory: { members: [{ userId: 'o', accountRole: 'OWNER', status: 'ACTIVE', authenticator: false, companies: [{ orgId: 'c1', isAdmin: true, apps: [] }] }] },
    invitations: [],
    policy: { requireAdminTwoFactor: false },
  };
  const done = (s) => Object.fromEntries(s.map((x) => [x.key, x.done]));

  it('starts with nothing done for a fresh company', () => {
    expect(done(setupSteps(base))).toEqual({ company: false, invite: false, access: true, secure: false });
  });

  it('uses the current company check separately from account-wide pending totals', () => {
    expect(setupSteps({ ...base, pendingHere: true })[1]).toMatchObject({ done: false, screen: 'invitations', params: { status: 'PENDING' } });
    expect(done(setupSteps({ ...base, pendingHere: false, invitations: [{ status: 'PENDING', grants: [{ orgId: 'c1' }] }] })).invite).toBe(false);
  });

  it.each([['stopped', 'Support'], ['waiting', 'Wait'], ['unknown', 'recipient']])('keeps %s email open after another admin joins', (state, hint) => {
    const directory = { members: [...base.directory.members, { ...base.directory.members[0], userId: 'next' }] };
    const counts = { sent: 2, stopped: 0, waiting: 0, unknown: 0, [state]: 1 };
    const step = setupSteps({ ...base, directory, pendingHere: true, pendingDeliveryHere: counts })[1];
    expect(step).toMatchObject({ done: false, screen: 'invitations', params: { status: 'DELIVERY' } });
    expect(step.text).toContain(hint);
    expect(setupSteps({ ...base, directory, pendingHere: true, pendingDeliveryHere: { ...counts, [state]: 0 } })[1]).toMatchObject({ done: true, result: expect.stringContaining('email service') });
  });

  it('ticks each step from real data', () => {
    const s = setupSteps({
      ...base,
      overview: { companies: [{ orgId: 'c1', gstin: '29ABCDE1234F1Z5' }] },
      profile: { pan: 'AABCC1234D', addressLine: '8, Main Road' },
      invitations: [{ status: 'PENDING', delivery: 'sent', grants: [{ orgId: 'c1' }] }],
      policy: { requireAdminTwoFactor: true },
    });
    expect(done(s)).toEqual({ company: true, invite: true, access: true, secure: true });
  });

  it('ignores suspended members, other companies and expired links when resuming setup', () => {
    const steps = setupSteps({
      ...base, profile: { pan: 'AABCC1234D', addressLine: '8, Main Road' },
      directory: { members: [...base.directory.members,
        { status: 'ACTIVE', companies: [{ orgId: 'c2' }] }, { status: 'SUSPENDED', companies: [{ orgId: 'c1' }] }] },
      invitations: [
        { status: 'PENDING', grants: [{ orgId: 'c2' }] },
        { status: 'EXPIRED', grants: [{ orgId: 'c1' }] },
        { status: 'PENDING' },
      ],
    });
    expect(done(steps)).toEqual({ company: true, invite: false, access: true, secure: false });
    expect(steps.some(step => step.screen === 'attendance')).toBe(false);
  });

  it('separates disabled sign-ins from missing roles and clears each check independently', () => {
    const access = (canSignIn, apps) => setupSteps({
      ...base,
      directory: { members: [
        ...base.directory.members,
        { userId: 'admin', status: 'ACTIVE', canSignIn, companies: [{ orgId: 'c1', isAdmin: true, apps: [] }] },
        { userId: 'staff', status: 'ACTIVE', canSignIn: true, companies: [{ orgId: 'c1', apps }] },
        { userId: 'suspended', status: 'SUSPENDED', canSignIn: false, companies: [{ orgId: 'c1' }] },
      ] },
    }).find(step => step.key === 'access');
    const both = access(false, []);
    expect(both.done).toBe(false);
    expect(both.params).toEqual({ companyId: 'c1' });
    expect(both.text).toMatch(/Sign-in is off for 1 member.*1 active person needs an app role/);
    expect(access(false, ['accounting']).params).toEqual({ member: 'admin' });
    expect(access(true, []).params).toEqual({ member: 'staff' });
    expect(access(true, ['accounting']).done).toBe(true);
  });

  it('flags a person in this company with no app', () => {
    const s = setupSteps({
      ...base,
      directory: { members: [...base.directory.members, { userId: 'm', accountRole: 'MEMBER', status: 'ACTIVE', companies: [{ orgId: 'c1', isAdmin: false, apps: [] }] }] },
    });
    expect(done(s).access).toBe(false);
    expect(done(s).invite).toBe(true);
  });
});
