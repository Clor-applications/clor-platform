import { APP_NAMES } from './opsTools';

// People also opens Attendance. Compare access first, then label only the
// difference. Otherwise dropping People could imply Attendance also ends.
export function accessApps(apps = []) {
  return [...new Set(apps.includes('people') ? [...apps, 'attendance'] : apps)];
}

export const appList = codes => codes.map(code => APP_NAMES[code] || code).join(', ');
