import { apiFetch } from '@platform/http';
import { getPolicy } from '@platform/admin/security';

// Account administrators may be allowed to coordinate work without company settings access.
export async function setupDetails(org) {
  async function check(read) {
    try { return await read(); }
    catch (error) {
      if (error?.status === 403) return { restricted: true };
      throw error;
    }
  }
  const [profile, policy] = await Promise.all([
    check(() => org ? apiFetch(`/orgs/${encodeURIComponent(org)}/company-profile`, { skipWarehouseHeader: true }) : null),
    check(getPolicy),
  ]);
  return { profile: profile?.company, policy: policy?.policy,
    profileRestricted: !!profile?.restricted, policyRestricted: !!policy?.restricted };
}

const apps = {
  accounting: {
    name: 'Books', path: 'customers/setup-check', screen: 'customers', title: 'Check customers in Books',
    read: data => data?.hasCustomer,
    empty: 'No active customer is visible online. Check the original device for unsynced customers before adding one.',
    restricted: 'Ask someone with access to Customers in Books to check the list.',
    result: () => 'At least one active customer is saved online in your view.',
  },
  people: {
    name: 'People', path: 'people/overview', screen: 'employees', title: 'Check employees in People',
    read: data => data?.headcount,
    empty: 'No current employees are visible to you. Ask HR to check the list before adding or importing employees. A staff invitation only gives sign-in access.',
    restricted: 'Ask someone with access to Employees in People to check the directory.',
    result: count => `People shows ${count} current ${count === 1 ? 'employee' : 'employees'} in your view.`,
  },
  attendance: {
    name: 'Attendance', path: 'attendance/setup-check', screen: 'records', title: 'Check attendance records',
    read: data => data?.hasRecord,
    empty: 'You have no visible attendance records for today or earlier. Check the date, team and reader before recording a day.',
    restricted: 'Ask someone with access to Attendance records to check the first recorded day.',
    result: () => 'You can see at least one attendance record dated today or earlier.',
  },
  payroll: {
    name: 'Payroll', path: 'payroll/overview', screen: 'overview', title: 'Check payroll profiles',
    read: data => data?.overview?.people?.inPayroll,
    empty: 'No employee is in payroll. Ask the payroll administrator to check profiles and holds before adding anyone.',
    restricted: 'Ask the payroll administrator to check the people included in payroll.',
    result: count => `${count} ${count === 1 ? 'person is' : 'people are'} in payroll. Check salaries separately before running payroll.`,
  },
};

// Reuse the current Home request for People and Payroll. The setup list keeps only the check result.
export function appReader(orgId) {
  const pending = new Map();
  return path => {
    if (!pending.has(path)) pending.set(path, Promise.resolve().then(() =>
      apiFetch(`/orgs/${encodeURIComponent(orgId)}/${path}`, { skipWarehouseHeader: true })));
    return pending.get(path);
  };
}

export async function appChecks(subscriptions, allowed, read) {
  const entries = Object.entries(apps).filter(([key]) => subscriptions.includes(key));
  const checks = await Promise.all(entries.map(async ([app, config]) => {
    if (!allowed?.includes(app)) return [app, { state: 'restricted' }];
    try {
      const value = config.read(await read(config.path));
      const flag = app === 'attendance' || app === 'accounting';
      if (flag ? typeof value === 'boolean' : Number.isInteger(value) && value >= 0) {
        return [app, { state: 'ready', count: Number(value) }];
      }
    } catch (error) {
      if (error?.status === 403) return [app, { state: 'restricted' }];
    }
    return [app, { state: 'failed' }];
  }));
  return Object.fromEntries(checks);
}

export function appSteps(subscriptions = [], checks = {}) {
  return Object.entries(apps).filter(([app]) => subscriptions.includes(app)).map(([app, config]) => {
    const { state = 'loading', count } = checks[app] || {};
    const text = state === 'loading' ? `Checking ${config.name}…`
      : state === 'failed' ? `Could not check ${config.name}. Retry before adding records.`
        : state === 'restricted' ? config.restricted : config.empty;
    const done = state === 'ready' && count > 0;
    return { key: app, app, screen: config.screen, title: config.title, name: config.name, state, text, done,
      result: done ? config.result(count) : null };
  });
}

export function canStart(step, canOpen, openApp) {
  if (step.state === 'restricted') return false;
  return step.app ? step.state === 'ready' && Boolean(openApp) : canOpen(step.screen);
}
