// Keep handovers free of names, URLs and notes supplied by the release history.
const destinations = {
  api: 'Shared service', platform: 'Platform apps', books: 'Standalone Books',
  website: 'Public website', console: 'Console page', consoleService: 'Console service', connector: 'On-site connectors',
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

// Web reviews are separate from the service runs in release.runs. Only a
// matching platform review can explain a delay on a platform address.
export function webDecision(evidence) {
  if (!evidence?.target) return null;
  const waiting = id => evidence.rows?.find(row => row.id === id && row.review?.status === 'waiting' &&
    !row.matched && row.status !== 'UNCHANGED');
  const row = waiting('platform') || waiting('books');
  if (!row) return null;
  const files = row.id === 'books' ? 'Standalone Books files' : 'Web files';
  return {
    row, title: files + ' need owner review',
    detail: 'Ask the release owner to check the listed files on GitHub. Confirm which sites should change. Approval alone does not update them.',
  };
}

function onlyAdminDiffers(row, target) {
  const hosts = row.hosts || [];
  return Object.keys(apps).every(id => {
    const results = hosts.filter(host => host.id === id);
    const host = results[0];
    return results.length === 1 && host.status === 'OK' && host.sha && (host.sha === target) === (id !== 'admin');
  });
}

export function mixedAdvice(row, target) {
  const review = row.review;
  if (review?.status === 'waiting') {
    return 'Ask the release owner to review the web files on GitHub. After publication, recheck the affected sites and test the changed task before telling clients it is ready.';
  }
  if (review?.status === 'completed' && review.conclusion !== 'success') {
    return 'Ask the web team why the review stopped. Confirm the plan with the release owner before trying again.';
  }
  if (onlyAdminDiffers(row, target)) return 'Ask the web team to check app.clor.in. Admin Centre is published separately. Recheck the page and test the changed task before announcing the update.';
  return 'Ask the web team to compare the app versions before announcing the update.';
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
      detail: `Check ${name}. ${mixedAdvice(row, evidence.target)}`,
    };
    return {
      row, title: row.status === 'FAILED' ? 'A task failed during testing' : 'A release check failed', tone: 'bad',
      detail: `Tell the engineer on duty which check failed for ${name} and when. Retest after the fix.`,
    };
  });
}

// An incomplete rollout is a follow-up, not evidence of a service outage.
// Keep this behind active warnings, missing health checks and owner decisions.
export function publicationFollowUp(evidence) {
  if (!evidence?.target || !evidence.rows?.length ||
      !['CHECKED', 'CHECK', 'UNCONFIRMED', 'PARTIAL'].includes(evidence.status)) return {
    title: 'Release version unknown',
    detail: 'Refresh Releases. If the version is still missing, ask the release owner which update to check before telling clients it is ready.',
  };
  if (evidence.status === 'PARTIAL') {
    const pending = Object.entries(destinations)
      .filter(([id]) => evidence.rows.some(row => row.id === id && ['DIFFERENT', 'UNKNOWN'].includes(row.status)))
      .map(([, name]) => name);
    return {
      title: 'Only part of the update is confirmed',
      detail: (pending.length ? 'Check with the release owner about ' + pending.join(', ') + '. ' : 'Check the plan with the release owner. ') +
        'Some clients may still see the previous version. Confirm which apps should change and test the affected task before announcing the update.',
    };
  }
  if (evidence.status === 'CHECK') return {
    title: 'The update still needs testing',
    detail: 'Ask the release owner to confirm the remaining tests. A version match alone cannot tell you whether clients can finish their work.',
  };
  if (evidence.status === 'UNCONFIRMED' && evidence.rows.some(row => row.status !== 'UNCHANGED')) return {
    title: 'Publication is unconfirmed',
    detail: 'Ask the release owner whether this update is planned. Avoid starting it again or telling clients it is ready.',
  };
  return null;
}
