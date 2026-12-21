// Explain potential impact without assuming that an alert proves a customer outage.
const effects = {
  'clor-api-errors': 'More actions than usual are failing. Some clients may be unable to load or save their work.',
  'clor-api-silent': 'The service has stopped reporting activity. Clients may still be working. Ask an engineer to check directly.',
  'clor-server-down': 'The shared service missed a check. Several apps may have trouble signing in or saving changes.',
  'clor-server-busy': 'The shared service is busy. Clients may see long waits or timeouts.',
  'clor-db-busy': 'The system storing records is busy. Searches and updates may be slower than usual.',
  'clor-db-disk-low': 'Space for new records is running low. Ask engineering to check capacity before saving is affected.',
  'clor-db-memory-low': 'The system storing records is short of working memory. Reports and searches may slow down.',
  'clor-db-connections-high': 'Many apps are accessing records at once. New requests may have to wait.',
};

// Use neutral names because cleared checks also appear in history.
const checks = {
  'clor-api-errors': 'Failed actions in CLOR apps',
  'clor-api-silent': 'Updates from CLOR apps',
  'clor-server-down': 'App availability',
  'clor-server-busy': 'App response times',
  'clor-db-busy': 'Work waiting on shared records',
  'clor-db-disk-low': 'Space for new records',
  'clor-db-memory-low': 'Memory for reports and searches',
  'clor-db-connections-high': 'Simultaneous access to records',
};

export function serviceName(id, fallback = 'Service check') {
  return Object.hasOwn(checks, id) ? checks[id] : fallback;
}

export function checkTitle(alarm, id = alarm?.id) {
  return serviceName(id, alarm?.title || id || 'Service check');
}

// A service can raise another warning before its previous incident is closed.
// Match the same episode as the notifications service. A missing start time is inconclusive.
export function incidentReading(incident, alarm) {
  if (!incident || !alarm || alarm.id !== incident.alarmId ||
      !Number.isFinite(incident.detectedAt) || !Number.isFinite(alarm.changedAt)) return null;
  if (alarm.state === 'ALARM' && alarm.changedAt === incident.detectedAt) return 'ALARM';
  if (alarm.state === 'OK' && alarm.changedAt > incident.detectedAt) return 'OK';
  return null;
}

export function alertImpact(id, state) {
  if (state === 'OK') return 'The warning has cleared. Ask support to confirm the original task works before reporting recovery.';
  if (state !== 'ALARM') return 'The current warning level is unknown. Check again with the engineer on duty before reporting recovery.';
  return Object.hasOwn(effects, id) ? effects[id] : 'Client impact is unknown. Ask the engineer on duty to investigate.';
}

const services = {
  api: 'The shared service loads and saves information across CLOR apps.',
  tests: 'These checks look for problems in proposed software. A failure can delay an update even while clients work normally.',
  backup: 'A backup is a recovery copy. A failed attempt needs investigation even when the apps are working.',
  security: 'These checks look for risks in the software. A failed check alone does not confirm that client data was exposed.',
  migration: 'This checks changes to how information is stored. Ask engineering to investigate a failure before publishing.',
  web: 'This tracks publication of the platform screens. Check the version on the affected site and test after signing in.',
  site: 'This tracks publication of the public website. Check the page a visitor actually sees.',
  staging: 'This is the test environment. Its status is separate from the live customer service.',
  pulls: 'These are proposed changes still under review. An engineer can investigate any failed tests.',
  waiting: 'This shows accepted changes waiting for publication. An owner decides when to release them.',
};

export function checkMeaning(key) {
  return Object.hasOwn(services, key) ? services[key] : 'Ask the engineer responsible for this check what it covers.';
}

export function nextCheck(row) {
  if (!row.checkedAt || row.tone === 'none') return 'Refresh the check. If the result is still missing, ask engineering to confirm it directly.';
  if (row.tone === 'ok') return 'This check passed. If a client still has trouble, record the failing step and time for support.';
  if (row.key === 'api') return 'Check app availability and contact the engineer on duty now. Avoid repeating payments or other changes.';
  if (row.tone === 'warn') return 'Review the details below. If the check is running, wait for the result before making a decision.';
  return 'Share the check name and time with the engineer on duty. Wait for a successful repeat check before reporting recovery.';
}

const releaseSteps = {
  NOTHING: ['No release waiting', 'No shared service update is waiting. Check each changed site separately.'],
  TESTS: ['Tests needed', 'An engineer needs to test the proposed update.'],
  TESTS_RUNNING: ['Tests running', 'Wait for the results before preparing a test copy.'],
  STAGE: ['Ready to prepare', 'An engineer can prepare a test copy without moving customers.'],
  RELEASE: ['Ready for owner review', 'The test copy is ready. An owner decides when to move customers.'],
  BUSY: ['Release in progress', 'Open Releases for the current step.'],
};

// The release desk and the first instruction must agree, even during a partial refresh.
export function releaseOverview(release) {
  if (!release?.reachable || !Object.hasOwn(releaseSteps, release.next) || !Array.isArray(release.runs)
    || release.runs.some(run => !run?.status || !run.id)) return null;
  const busy = release.runs.some(run => run.status !== 'completed');
  if (busy !== (release.next === 'BUSY')) return null;
  const list = release.waiting;
  const needsReview = !list?.since || !list.complete || (!list.empty && !list.pulls?.length);
  const next = needsReview && !busy
    ? ['Check the change list', 'Ask the owner to compare versions on GitHub before confirming what changed for clients.']
    : releaseSteps[release.next];
  return { next, needsReview, waiting: release.runs.find(run => run.status === 'waiting') };
}

// The service records who opened the incident. A later step can be
// recorded by another operator, and request attachments are not handoffs.
export function openedBy(incident) {
  return incident?.owner?.trim() ? 'Opened by ' + incident.owner.trim() : 'Opening staff member unknown';
}

export function updateTime(at) {
  return new Date(at).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  }) + ' IST';
}

export function contactSummary(contact) {
  if (!contact) return '';
  if (!contact.available) return 'The current contact could not be confirmed.';
  const due = contact.overdue || Date.now() >= contact.nextAt;
  return `Handling this · ${contact.name}. ${due ? 'Update overdue since' : 'Next update by'} ${updateTime(contact.nextAt)}.`;
}

export function contactAdvice(contact) {
  if (!contact.available) return 'Ask the engineer on duty to take over. If nobody replies, tell your shift lead now.';
  if (contact.mine) return 'Update the team privately, then set the next update time. Ask another engineer to take over before you leave.';
  return (contact.overdue || Date.now() >= contact.nextAt
    ? 'Ask for an update privately now. If nobody replies, tell your shift lead.'
    : 'Check back then. If clients are blocked, contact this person privately now.');
}

export function shiftAdvice(overview, alarms, releases, role, notifications) {
  const feed = alarms.error || alarms.loading ? null : alarms.data;
  const status = overview.error || overview.loading ? null : overview.data;
  const release = releases.error || releases.loading ? null : releases.data;
  const rows = status?.rows || [];
  const alarm = feed?.reachable && feed.alarms?.find(a => a.state === 'ALARM');
  const incidents = feed?.incidents?.filter(item => item.step !== 'VERIFIED') || [];
  const api = rows.find(r => r.key === 'api');
  const preview = Boolean(overview.data?.preview || alarms.data?.preview || releases.data?.preview || releases.data?.evidence?.preview || notifications?.data?.preview);
  const advice = (title, detail, href, action, tone = 'warn') => ({ title, detail, href, action, tone, preview });
  if (alarm) {
    const incident = incidents.find(item => incidentReading(item, alarm) === 'ALARM');
    const contact = incident?.owner?.trim() || 'the engineer on duty';
    return advice('Check a service warning now', alertImpact(alarm.id, alarm.state) + (preview
      ? ` Practice only. ${incident ? openedBy(incident) + '. ' : ''}Keep this example here.`
      : !Array.isArray(feed.incidents) ? ' Ask the engineer on duty to check for an existing incident. The list is unavailable.'
      : incident?.contact ? ' ' + contactSummary(incident.contact) + ' ' + contactAdvice(incident.contact)
      : ` Ask ${contact} who is investigating and when to check again.`),
    incident ? `/monitoring?incident=${encodeURIComponent(incident.id)}` : `/monitoring?alarm=${encodeURIComponent(alarm.id)}`, 'View warning', 'bad');
  }
  if (notifications?.events.some(event => event.kind === 'ALARM' || event.alarmState === 'ALARM')) {
    return advice('Check a warning in Notifications', 'Open the warning now. Refresh Daily overview to check its latest status.', '/notifications', 'Review warning', 'bad');
  }
  if (api?.tone === 'bad') return advice('Check whether clients can work', nextCheck(api), '/control?task=health', 'Check apps', 'bad');
  if (overview.loading || alarms.loading || releases.loading) return advice('Checking for urgent work…', 'Wait for current results before making a decision.', null, null, 'none');
  if (overview.expired || alarms.expired || releases.expired) return advice('Refresh before sharing an update',
    'This page has been open for five minutes. Select Refresh. If results are still missing, ask the engineer on duty to check directly.', null, null);
  const followUp = feed?.reachable && !preview && incidents.find(({ contact }) =>
    contact && (!contact.available || contact.overdue || Date.now() >= contact.nextAt));
  if (followUp) return advice('Follow up on an open incident', contactSummary(followUp.contact) + ' ' + contactAdvice(followUp.contact),
    '/monitoring?incident=' + encodeURIComponent(followUp.id), 'Open incident');
  if (incidents.length) return advice('Follow up on an open incident', 'Check who recorded the last step. Confirm who is investigating and ask Support to verify the original task.', '/monitoring', 'Review incidents');
  const failed = rows.find(r => r.tone === 'bad');
  if (failed) return advice(`${failed.name} needs attention`, checkMeaning(failed.key) + ' Ask engineering to review the result.', '/overview', 'Review checks');
  if (!feed?.reachable || !Array.isArray(feed.incidents) || !feed.alarms?.length || feed.alarms.some(a => a.state !== 'OK')) {
    return advice('Some warnings could be missing', 'Refresh alerts. If they remain unavailable, ask engineering to check the service directly.', '/monitoring', 'Check alerts');
  }
  if (!['api', 'backup', 'security', 'tests'].every(key => rows.some(r => r.key === key && r.checkedAt && ['ok', 'warn'].includes(r.tone)))
    || rows.some(r => !r.checkedAt || !['ok', 'warn'].includes(r.tone)) || !Array.isArray(status?.failedPulls)) {
    return advice('Some results are missing', 'Open the checks and review unavailable results before reporting that everything is working.', '/overview', 'See checks');
  }
  if (status.failedPulls.length) return advice('Ask the change author to review failed checks', checkMeaning('tests'), '/pulls', 'See proposals');
  const update = releaseOverview(release);
  if (!update) return advice('Update status is unknown', 'Ask the owner to confirm the last successful publication. Avoid starting a second update.', '/releases', 'Check updates');
  const { waiting } = update;
  if (waiting) return advice('An update is waiting for review', role === 'OWNER'
    ? 'Confirm the version, destination and effect on clients. Leave it waiting if anything is unclear.'
    : 'Notify the designated owner. You can follow the decision here.', `/releases?run=${waiting.id}`, 'See decision');
  if (update.needsReview) return advice('Check the change list',
    'Console could not confirm the full list. Ask the owner to compare versions on GitHub before reporting what changed.', '/releases', 'Review changes');
  if (rows.some(r => r.tone === 'warn')) return advice('Review pending checks', 'Some results still need review. Check their time and status before reporting completion.', '/overview', 'Review checks');
  if (notifications?.loading) return advice('Checking notifications…', 'Wait for the latest warnings and decisions.', null, null, 'none');
  if (notifications?.error || notifications?.data?.incomplete) return advice('Some notifications may be missing', 'Refresh Notifications and confirm outstanding work with your shift lead.', '/notifications', 'Review messages');
  if (notifications?.events.length) return advice('Review open work in Notifications', 'Check recent warnings, saved platform checks and decisions before handing over.', '/notifications', 'Review messages');
  return advice('No urgent issue reported', 'Check new messages and client reports. These checks cannot confirm every signed-in task.', '/notifications', 'Review messages', 'ok');
}
