import { describe, expect, it } from 'vitest';
import { attendanceDestination, attendanceEntry } from './attendanceEntry';

const url = (path = '/') => new URL('https://attendance.clor.in' + path);
const org = { orgId: 'one', org: { code: '4831920657' } };
const data = { user: { id: 'user' }, orgs: [org], attendancePeopleOrgId: 'one' };
const destination = (location, session = data) => attendanceDestination(location, attendanceEntry(location), session);

describe('Attendance startup', () => {
  it('keeps company, screen and filters without sending a session to the other origin', () => {
    expect(destination(url())).toBe('https://people.clor.in/o/4831920657/');
    expect(destination(url('/o/4831920657/?open=today&s.month=2026-12')))
      .toBe('https://people.clor.in/o/4831920657/?open=attendance&s.month=2026-12');
  });

  it.each(['/#/portal', '/#/legal/terms', '/start', '/signin', '/invite?token=abc', '/?reset=abc', '/?share=abc', '/?verify=abc', '/?sso=ok'])(
    'leaves %s with its own handler', path => expect(attendanceEntry(url(path))).toBeNull()
  );

  it('rechecks the address after restoration, including a portal opened in the meantime', () => {
    expect(attendanceDestination(url('/#/portal'), '', data)).toBeNull();
    expect(attendanceDestination(url('/o/4831920657/'), '', data)).toBeNull();
    expect(attendanceEntry(new URL('https://people.clor.in/'))).toBeNull();
  });

  it('waits for an unambiguous, active company and an explicit server response', () => {
    const multi = { ...data, orgs: [org, { orgId: 'two', org: { code: '1111111111' } }] };
    expect(destination(url(), multi)).toBeNull();
    expect(destination(url('/o/1111111111/'), multi)).toBeNull();
    expect(destination(url('/o/4831920657/'), multi)).toBe('https://people.clor.in/o/4831920657/');
    for (const change of [
      { user: null }, { twoFactorSetupRequired: true }, { explore: {} }, { attendancePeopleOrgId: undefined },
      { orgs: [{ ...org, supportGrant: {} }] }, { orgs: [{ ...org, org: { ...org.org, archivedAt: '2026-01-01' } }] },
    ]) expect(destination(url(), { ...data, ...change })).toBeNull();
  });
});
