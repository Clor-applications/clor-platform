import { appFromHost, hostForApp } from '../platform/appHosts';
import { orgCodeFromPath, withoutOrgPath } from './orgUrl';
import { includedForward } from './includedForward';

// Only a normal web visit. Password links, signup, the public portal, mobile
// wrappers and other special routes must stay with their existing handlers.
export function attendanceEntry(location) {
  const { hostname, pathname, search, hash } = location;
  if (appFromHost(hostname) !== 'attendance' || !hostForApp('people', hostname)) return null;
  if (withoutOrgPath(pathname) !== '/' || hash) return null;
  for (const key of new URLSearchParams(search).keys()) {
    if (key !== 'open' && !key.startsWith('s.')) return null;
  }
  return orgCodeFromPath(pathname);
}

// This hint is only for navigation. People restores its own session and reads
// access, features and billing again. Never pass a token between origins.
export function attendanceDestination(location, requested, data) {
  if (requested == null || requested !== attendanceEntry(location) || !data?.user?.id ||
      data.twoFactorSetupRequired || data.explore || !data.attendancePeopleOrgId) return null;
  const memberships = data.orgs || [];
  if (!requested && memberships.length !== 1) return null;
  const match = memberships.find(m => m.orgId === data.attendancePeopleOrgId);
  if (!match?.org?.code || match.supportGrant || match.org.archivedAt) return null;
  if (requested && requested !== match.org.code.toUpperCase()) return null;
  return includedForward(location, ['people'], { code: match.org.code });
}
