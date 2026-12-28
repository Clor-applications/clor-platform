import { publicationAlerts, publicationFollowUp, publicationPath, webDecision } from './publicationStatus';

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
  api: 'This checks whether the shared service answers. Check warnings and ask Support to verify the client’s task.',
  tests: 'These checks look for problems in proposed software. A failure can delay an update even while clients work normally.',
  backup: 'A recovery point is the latest time the database can be restored to. A recent time alone cannot confirm the backup for a particular release.',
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

const serviceAlarms = new Set(['clor-api-errors', 'clor-api-silent', 'clor-server-down', 'clor-server-busy']);

// A successful readiness probe cannot establish that a client could save their work.
export function serviceCheck(row, warnings, review) {
  if (row.key !== 'api' || row.tone !== 'ok' || row.state !== 'Working') return row;
  const response = { ...row, state: 'Responding' };
  if (!warnings) return response;
  const feed = warnings.loading || warnings.error ? null : warnings.data;
  if (!feed?.reachable || !Array.isArray(feed.alarms)) return { ...response, tone: 'none' };
  const alarm = feed.alarms.find(a => a.state === 'ALARM' && serviceAlarms.has(a.id));
  const incidents = Array.isArray(feed.incidents) ? feed.incidents : null;
  const incident = incidents?.find(item => item.step !== 'VERIFIED' && (alarm
    ? incidentReading(item, alarm) === 'ALARM'
    : serviceAlarms.has(item.alarmId)));
  if (review?.changed.has(incident?.id) || review?.changedWarnings.has(alarm?.id) || (!alarm && review?.urgent)) {
    return { ...row, state: 'Confirm status', tone: 'warn', monitor: '/monitoring' };
  }
  if (alarm || incident) {
    const target = incident ? 'incident=' + encodeURIComponent(incident.id) : 'alarm=' + encodeURIComponent(alarm.id);
    const cleared = !alarm && feed.alarms.some(a => incidentReading(incident, a) === 'OK');
    const state = alarm ? 'Warning active' : cleared ? 'Needs retest' : 'Follow-up needed';
    return { ...row, tone: 'warn', state, monitor: '/monitoring?' + target };
  }
  if (!incidents || feed.alarms.some(a => a.state !== 'ALARM' && a.state !== 'OK')) return { ...response, tone: 'none' };
  return response;
}

export function fullTestReading({ tests, testsAvailable }) {
  if (testsAvailable === false) return { state: 'Could not check', tone: 'none' };
  if (!tests) return { state: 'No result', tone: 'warn' };
  const { status, conclusion, url } = tests;
  if (status !== 'completed') return { state: status === 'in_progress' ? 'Running' : 'Queued', tone: 'warn', url };
  if (conclusion === 'success') return { state: 'Passed', tone: 'ok', url };
  if (['failure', 'timed_out'].includes(conclusion)) return { state: 'Failed', tone: 'bad', url };
  return { state: 'Stopped', tone: 'warn', url };
}

export function nextCheck(row) {
  if (row.key === 'backup') {
    if (!row.checkedAt || row.tone === 'none') return 'Select Check again. If the time is still unknown, ask the engineer on duty to verify recovery before the owner approves an update.';
    if (row.tone === 'ok') return 'For a release, ask the engineer to check the backup for that exact version. Only a successful restore test shows the copy works.';
    return 'Tell the engineer on duty and the release owner now. Recent work may be harder to recover. Ask them to pause the release and verify the backup. Do not restore data yourself.';
  }
  if (!row.checkedAt || row.tone === 'none') return 'Refresh the check. If the result is still missing, ask engineering to confirm it directly.';
  if (row.key === 'tests' || row.key === 'security') {
    if (row.tone === 'bad') return 'Tell the engineer on duty and the release owner which check failed. Pause the update until they confirm a successful check on this version.';
    if (row.tone === 'ok') return 'This check passed. The owner still needs to review any proposed release. Confirm what is live in Releases.';
    if (['Full tests stopped', 'Quick checks stopped', 'Stopped'].includes(row.state)) return 'Ask engineering why the run stopped before anyone starts another check.';
    if (['Full tests running', 'Full tests queued'].includes(row.state)) return 'Wait for the full tests in Releases. Avoid starting another run.';
    if (row.key === 'security') return 'Ask engineering to confirm the security result for this version before the owner approves an update.';
    return 'Check Releases and ask engineering to confirm the full tests for this version. Quick checks alone cannot confirm it is ready.';
  }
  if (row.tone === 'ok') return 'This check passed. If a client still has trouble, record the failing step and time for support.';
  if (row.key === 'api') return 'Check app availability and contact the engineer on duty now. Avoid repeating payments or other changes.';
  if (row.tone === 'warn') return 'Review the details below. If the check is running, wait for the result before making a decision.';
  return 'Share the check name and time with the engineer on duty. Wait for a successful repeat check before reporting recovery.';
}

const releaseSteps = {
  NOTHING: ['No shared service update waiting', 'Check each changed site separately.'],
  TESTS: ['Tests needed', 'An engineer needs to test the proposed update.'],
  TESTS_RUNNING: ['Tests running', 'Wait for the results before preparing a test copy.'],
  STAGE: ['Ready to prepare', 'An engineer can prepare this version. Customers stay on the current service, but the live database can change.'],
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

export function linkedTickets(item) {
  return item?.events?.filter(event => event.kind === 'SUPPORT').length ?? 0;
}

export function supportSummary(count) {
  if (!Number.isSafeInteger(count) || count < 1) return '';
  return count === 1
    ? '1 linked support ticket. Ask Support to confirm the original task works before closing the ticket.'
    : count + ' linked support tickets. Ask Support to check each ticket separately before reporting recovery.';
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

// Notifications poll independently of the page. Never treat a newer notification
// as confirmation of an older incident, contact or release decision.
export function reviewNotifications(feed, release, inbox) {
  const events = inbox?.events || [];
  const readings = feed?.reachable ? feed.alarms || [] : [];
  const open = (feed?.incidents || []).filter(item => item.step !== 'VERIFIED');
  const waiting = releaseOverview(release)?.waiting ? release.runs.filter(r => r.status === 'waiting') : [];
  const notices = events.filter(event => event.kind === 'INCIDENT');
  const decisions = events.filter(event => event.kind === 'APPROVAL');
  const complete = inbox?.incomplete === false;
  const incidentFor = (event, item) => event.incidentId ? event.incidentId === item.id
    : event.href === '/monitoring?incident=' + encodeURIComponent(item.id);
  const decisionFor = (event, run) => event.runId ? event.runId === run.id : event.id === 'approval:' + run.id;
  const changed = new Set();
  let urgent = false;
  let incident = false;
  let ticketsDiffer = false;
  for (const event of notices) {
    const item = open.find(row => incidentFor(event, row));
    const alarm = item && readings.find(row => row.id === item.alarmId);
    const reading = incidentReading(item, alarm);
    // An older service may omit the count. Use the incident record then.
    const mismatch = item && event.supportCount !== undefined && event.supportCount !== linkedTickets(item);
    if (mismatch) ticketsDiffer = true;
    if (item && !mismatch && event.alarmId === item.alarmId && event.alarmState === reading
      && (event.clearedAt === undefined || event.clearedAt === alarm?.changedAt)
      && (event.step === undefined || event.step === item.step)
      && (event.detectedAt === undefined || event.detectedAt === item.detectedAt)
      && ['at', 'nextAt', 'available', 'name'].every(key => event.contact?.[key] === item.contact?.[key])) continue;
    if (item) changed.add(item.id);
    incident = true;
    if (event.alarmState === 'ALARM' || reading === 'ALARM') urgent = true;
  }
  if (complete) {
    for (const item of open) {
      if (!notices.some(event => incidentFor(event, item))) {
        changed.add(item.id);
        incident = true;
        if (readings.some(alarm => incidentReading(item, alarm) === 'ALARM')) urgent = true;
      }
    }
  }
  // A warning can clear or acquire an incident between the two reads.
  const changedWarnings = new Set();
  if (complete) {
    for (const alarm of readings) {
      if (alarm.state !== 'ALARM' || open.some(item => incidentReading(item, alarm) === 'ALARM')) continue;
      if (!events.some(event => event.kind === 'ALARM' && event.alarmId === alarm.id && event.at === alarm.changedAt)) {
        changedWarnings.add(alarm.id);
        urgent = true;
      }
    }
  }
  const warning = events.some(event => event.kind === 'ALARM' && !readings.some(alarm =>
    alarm.id === event.alarmId && alarm.state === 'ALARM' && Number.isFinite(event.at) && event.at === alarm.changedAt));
  const approval = decisions.some(event => !waiting.some(run => decisionFor(event, run)))
    || (complete && waiting.some(run => !decisions.some(event => decisionFor(event, run))));
  const platform = events.some(event => event.kind === 'PLATFORM_CHECK');
  return { changed, changedWarnings, incident, ticketsDiffer, urgent: urgent || warning, approval, platform };
}

export function shiftAdvice(overview, alarms, releases, role, notifications, reviewed) {
  const feed = alarms.error || alarms.loading ? null : alarms.data;
  const status = overview.error || overview.loading ? null : overview.data;
  const release = releases.error || releases.loading ? null : releases.data;
  const rows = status?.rows || [];
  const alarm = feed?.reachable && feed.alarms?.find(a => a.state === 'ALARM');
  const incidents = feed?.incidents?.filter(item => item.step !== 'VERIFIED') || [];
  const api = rows.find(r => r.key === 'api');
  const preview = Boolean(overview.data?.preview || alarms.data?.preview || releases.data?.preview || releases.data?.evidence?.preview || notifications?.data?.preview);
  const advice = (title, detail, href, action, tone = 'warn') => ({ title, detail, href, action, tone, preview });
  const review = reviewed || reviewNotifications(feed, release, notifications?.error ? null : notifications?.data);
  if (review.urgent && !alarms.loading) return advice('Confirm a service warning now',
    'Notifications and Daily overview differ. Refresh and ask the engineer on duty to confirm the affected task and who is handling it.',
    '/notifications', 'Review warning', 'bad');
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
  if (review.incident) return advice('Confirm the latest incident update',
    'Refresh Daily overview and check Monitoring before relying on the last contact or reporting recovery.', '/monitoring', 'Review incidents');
  const followUp = feed?.reachable && !preview && incidents.find(({ contact }) =>
    contact && (!contact.available || contact.overdue || Date.now() >= contact.nextAt));
  if (followUp) return advice('Follow up on an open incident', contactSummary(followUp.contact) + ' ' + contactAdvice(followUp.contact),
    '/monitoring?incident=' + encodeURIComponent(followUp.id), 'Open incident');
  const cleared = feed?.reachable && !preview && incidents.find(item =>
    incidentReading(item, feed.alarms?.find(alarm => alarm.id === item.alarmId)) === 'OK');
  if (cleared) return advice('Check recovery with Support', checkTitle(null, cleared.alarmId) + ' · ' +
    alertImpact(cleared.alarmId, 'OK') + ' Check for an existing payment or saved record before any retry.',
    '/monitoring?incident=' + encodeURIComponent(cleared.id), 'Review recovery');
  if (incidents.length) return advice('Follow up on an open incident', 'Check who recorded the last step. Confirm who is investigating and ask Support to verify the original task.', '/monitoring', 'Review incidents');
  const alert = publicationAlerts(release?.evidence)[0];
  if (alert) return advice(alert.title, alert.detail, publicationPath, 'See release checks', alert.tone);
  const failed = rows.find(r => r.tone === 'bad');
  if (failed) return advice(`${failed.name} needs attention`, ['backup', 'tests', 'security'].includes(failed.key) ? nextCheck(failed) : checkMeaning(failed.key) + ' Ask engineering to review the result.', '/overview', 'Review checks');
  if (!feed?.reachable || !Array.isArray(feed.incidents) || !feed.alarms?.length || feed.alarms.some(a => a.state !== 'OK')) {
    return advice('Some warnings could be missing', 'Refresh alerts. If they remain unavailable, ask engineering to check the service directly.', '/monitoring', 'Check alerts');
  }
  if (!['api', 'backup', 'security', 'tests'].every(key => rows.some(r => r.key === key && r.checkedAt && ['ok', 'warn'].includes(r.tone)))
    || rows.some(r => !r.checkedAt || !['ok', 'warn'].includes(r.tone)) || !Array.isArray(status?.failedPulls)) {
    return advice('Some results are missing', 'Open the checks and review unavailable results before reporting that everything is working.', '/overview', 'See checks');
  }
  if (status.failedPulls.length) return advice('Ask the change author to review failed checks', checkMeaning('tests'), '/pulls', 'See proposals');
  if (review.approval) return advice('Confirm the release decision',
    'The waiting runs differ. Ask the designated owner to check the exact run on GitHub before taking action.', '/notifications', 'Review messages');
  const update = releaseOverview(release);
  if (!update) return advice('Update status is unknown', 'Ask the owner to confirm the last successful publication. Avoid starting a second update.', '/releases', 'Check updates');
  const { waiting } = update;
  if (waiting) return advice('An update is waiting for review', role === 'OWNER'
    ? 'Confirm the version, destination and effect on clients. Leave it waiting if anything is unclear.'
    : 'Notify the designated owner. You can follow the decision here.', `/releases?run=${waiting.id}`, 'See decision');
  const web = webDecision(release.evidence);
  if (web) return advice(web.title, web.detail, publicationPath, 'See release checks');
  if (update.needsReview) return advice('Check the change list',
    'Console could not confirm the full list. Ask the owner to compare versions on GitHub before reporting what changed.', '/releases', 'Review changes');
  const pending = rows.find(r => r.tone === 'warn' && ['tests', 'security'].includes(r.key));
  if (pending) return advice('Review pending checks', nextCheck(pending), '/overview', 'Review checks');
  if (rows.some(r => r.tone === 'warn')) return advice('Review pending checks', 'Some results still need review. Check their time and status before reporting completion.', '/overview', 'Review checks');
  if (notifications?.loading) return advice('Checking notifications…', 'Wait for the latest warnings and decisions.', null, null, 'none');
  if (notifications?.error || notifications?.data?.incomplete) return advice('Some notifications may be missing', 'Refresh Notifications and confirm outstanding work with your shift lead.', '/notifications', 'Review messages');
  if (notifications?.events.length) return advice('Review open work in Notifications', 'Check recent warnings, saved platform checks and decisions before handing over.', '/notifications', 'Review messages');
  const follow = publicationFollowUp(release.evidence);
  if (follow) return advice(follow.title, follow.detail, publicationPath, 'See release checks', 'warn');
  return advice('No urgent issue reported', 'Check new messages and client reports. These checks cannot confirm every signed-in task.', '/notifications', 'Review messages', 'ok');
}
