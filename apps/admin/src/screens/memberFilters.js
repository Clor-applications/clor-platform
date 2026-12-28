export const companiesIn = (person, companyId) => companyId ? person.companies.filter((c) => c.orgId === companyId) : person.companies;

/** W-7.1: who holds power here — an account owner or administrator, or an administrator of a company. */
export const isPrivileged = (m) => m.accountRole === 'OWNER' || m.accountRole === 'ADMIN' || m.companies.some((c) => c.isAdmin);

export function filterMembers(members, { q = '', status = '', companyId = '', app = '', role = '', risk = '', auth = '' }) {
  const needle = q.trim().toLowerCase();
  return members.filter((m) => {
    if (risk === 'branch' && !companiesIn(m, companyId).some(c => c.branchIssue)) return false;
    if (risk === 'privileged' && !isPrivileged(m)) return false;
    if (risk === 'no2fa' && !(isPrivileged(m) && m.authenticator === false && m.status === 'ACTIVE')) return false;
    if (needle) {
      const names = companiesIn(m, companyId).flatMap((c) => (c.roles || []).map((r) => r.name));
      if (![m.name, m.email, m.username, m.code, ...names].join(' ').toLowerCase().includes(needle)) return false;
    }
    if (status && m.status !== status) return false;
    /* Anybody without an authenticator, not only administrators: the company's rule asks it of admins, but an owner wants to see everyone. */
    if (auth === 'none' && m.authenticator !== false) return false;
    if (auth === 'on' && m.authenticator !== true) return false;
    if (role && (role === 'outside' ? m.home !== 'outside' : m.accountRole !== role)) return false;
    if (companyId && !m.companies.some((c) => c.orgId === companyId)) return false;
    if (app && !m.companies.some((c) => (companyId ? c.orgId === companyId : true) && c.apps.includes(app))) return false;
    return true;
  });
}
