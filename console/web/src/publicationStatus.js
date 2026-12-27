// Keep handovers free of names, URLs and notes supplied by the release history.
const destinations = {
  api: 'Shared service', platform: 'Platform apps', books: 'Standalone Books',
  website: 'Public website', console: 'Console', connector: 'On-site connectors',
};
const apps = { admin: 'Admin Centre', people: 'People', payroll: 'Payroll', attendance: 'Attendance', ops: 'Ops Portal' };

export const publicationPath = '/releases?focus=publication';

export function platformSummary(evidence) {
  const row = evidence?.rows?.find(r => r.id === 'platform');
  if (!row || row.status === 'UNCHANGED' || !evidence.target) return null;
  const ids = Object.keys(apps);
  const hosts = row.hosts || [];
  const unknown = [];
  let matched = 0;
  for (const id of ids) {
    const results = hosts.filter(host => host.id === id);
    const host = results[0];
    if (results.length !== 1 || host.status !== 'OK' || !host.sha) unknown.push(apps[id]);
    else if (host.sha === evidence.target) matched++;
  }
  const count = `${matched} of ${ids.length} platform apps match the target version.`;
  return unknown.length ? count + ' Could not verify ' + unknown.join(', ') + '.' : count;
}

function affected(row, target) {
  const name = Object.hasOwn(destinations, row.id) ? destinations[row.id] : 'Release';
  if (row.id !== 'platform' || row.status === 'FAILED') return name;
  const sites = (row.hosts || []).filter(host => Object.hasOwn(apps, host.id) &&
    (row.status === 'FAULT' ? ['ASSET', 'WRONG_APP'].includes(host.status) : host.status !== 'OK' || host.sha !== target));
  return sites.map(host => apps[host.id]).join(', ') || name;
}

// A task failure or a broken page needs attention even while another run awaits approval.
export function publicationAlerts(evidence) {
  const rows = evidence?.rows || [];
  const failures = rows.filter(r => r.status === 'FAULT' || r.status === 'FAILED');
  const mixed = rows.filter(r => r.status === 'MIXED');
  const missing = rows.find(r => r.id === 'platform' && r.status === 'UNKNOWN');
  if (!failures.length && missing && evidence.target) return [{
    row: missing, title: 'Some app versions are unknown', tone: 'warn',
    detail: 'Ask the web team to check the missing versions. A missing result alone does not mean the app is down.',
  }];
  return [...failures, ...mixed].map(row => {
    const name = affected(row, evidence.target);
    if (row.status === 'MIXED') return {
      row, title: 'Platform apps show different versions', tone: 'warn',
      detail: `Check ${name}. Ask the web team to compare the app versions before announcing the update.`,
    };
    return {
      row, title: row.status === 'FAILED' ? 'A task failed during testing' : 'A release check failed', tone: 'bad',
      detail: `Tell the engineer on duty which check failed for ${name} and when. Retest after the fix.`,
    };
  });
}
