import { nextCheck, alertImpact, serviceName, incidentReading, releaseOverview, reviewNotifications, updateTime, linkedTickets, supportSummary } from './operatorStatus';
import { publicationAlerts, publicationFollowUp, publicationPath, webDecision } from './publicationStatus';

const services = {
  api: 'Shared service', tests: 'Software tests', backup: 'Database backup', security: 'Security checks',
  migration: 'Database changes', web: 'App screens', site: 'Website', staging: 'Test environment',
  pulls: 'Proposed changes', waiting: 'Changes waiting for publication',
};
const progress = { OPEN: 'Open', INVESTIGATING: 'Investigating', FIX_IN_PROGRESS: 'Fix in progress' };
const time = at => Number.isFinite(at) && at > 0 ? updateTime(at) : 'time unknown';
const number = id => Number.isSafeInteger(id) && id > 0 ? ' #' + id : '';
// The API generates UUIDs. Never paste ticket text, request details, staff
// names, repository titles or arbitrary identifiers into a shift note.
const reference = id => typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) ? new URL('/monitoring?incident=' + id, window.location.origin).href : 'Check the incident reference in Console';

function followUp(contact, now) {
  if (!contact?.available || !Number.isFinite(contact.nextAt)) return 'Ask the engineer on duty to confirm who is handling this and when to check back.';
  return contact.overdue || contact.nextAt <= now
    ? 'Update overdue since ' + time(contact.nextAt) + '. Ask the contact in Monitoring now. Escalate to the shift lead if there is no reply.'
    : 'Team update by ' + time(contact.nextAt) + '. Open the incident to see who is handling it.';
}

function serviceWork(feed, now, review) {
  const readings = feed?.reachable && Array.isArray(feed.alarms) ? feed.alarms : [];
  const open = feed?.incidents?.filter(item => item.step !== 'VERIFIED') || [];
  const work = [];
  for (const alarm of readings.filter(item => item.state === 'ALARM')) {
    if (review.changedWarnings.has(alarm.id) || open.some(item => incidentReading(item, alarm) === 'ALARM')) continue;
    const separate = open.some(item => item.alarmId === alarm.id);
    work.push('Urgent · ' + serviceName(alarm.id) + ' · ' + time(alarm.changedAt) + '\n' +
      alertImpact(alarm.id, 'ALARM') + (separate ? ' A different incident for this service is still open. Compare start times.' : '') +
      ' Ask the engineer on duty to check for an existing record now.');
  }
  const items = open.filter(item => !review.changed.has(item.id)).map(item => {
    const alarm = readings.find(a => a.id === item.alarmId);
    const state = incidentReading(item, alarm);
    const label = state === 'ALARM' ? 'Urgent' : state === 'OK' ? 'Check recovery' : 'Warning status unknown';
    const contact = item.contact;
    const due = !contact?.available || contact.overdue || !(contact.nextAt > now);
    return {
      priority: state === 'ALARM' ? 0 : due ? 1 : 2,
      text: [label + ' · ' + serviceName(item.alarmId) + ' · Started ' + time(item.detectedAt),
        state === 'OK' && 'Warning cleared ' + time(alarm.changedAt) + '. Check for existing records before repeating a save or payment.',
        'Incident · ' + (Object.hasOwn(progress, item.step) ? progress[item.step] : 'Check progress') + '\n' + reference(item.id),
        alertImpact(item.alarmId, state), supportSummary(linkedTickets(item)), followUp(contact, now)].filter(Boolean).join('\n'),
    };
  });
  work.push(...items.sort((a, b) => a.priority - b.priority).map(item => item.text));
  return work;
}

export function shiftNote(feed, overview, release, started, now = Date.now(), inbox) {
  const review = reviewNotifications(feed, release, inbox);
  const work = serviceWork(feed, now, review);
  if (review.urgent || review.incident) {
    work.unshift((review.urgent ? 'Urgent · Service warning' : 'Incident update') +
      ' · Notifications and Daily overview differ. Refresh and ask the engineer on duty to confirm the affected task, contact and next update.');
  }
  if (review.ticketsDiffer) {
    work.push('Linked tickets differ between Notifications and Monitoring. Refresh and ask Support to check every linked ticket before reporting recovery.');
  }
  const missing = [];
  if (!feed?.reachable || !feed.alarms?.length || feed.alarms.some(a => !['OK', 'ALARM'].includes(a.state))) missing.push('service warnings');
  if (!Array.isArray(feed?.incidents)) missing.push('open incidents');
  if (inbox === null || inbox?.incomplete) missing.push('notifications');
  if (review.platform) {
    work.push('A saved platform check needs attention. Open Notifications and confirm the effect on clients with engineering.');
  }
  const rows = overview?.rows || [];
  const checks = rows.filter(row => row.key !== 'waiting' && row.key !== 'pulls');
  const valid = row => row.checkedAt && ['ok', 'warn', 'bad'].includes(row.tone);
  const backup = checks.find(row => row.key === 'backup');
  if (!backup || !valid(backup)) work.push('Backup status unknown. ' + nextCheck({ key: 'backup', tone: 'none' }));
  if (!['api', 'backup', 'security', 'tests'].every(key => checks.some(row => row.key === key && valid(row))) ||
      checks.some(row => !valid(row))) missing.push('platform checks');
  for (const row of checks.filter(row => valid(row) && row.tone !== 'ok')) {
    const name = Object.hasOwn(services, row.key) ? services[row.key] : 'Platform check';
    if (row.key === 'api' && row.tone === 'bad') {
      work.unshift('Urgent · The shared service failed a check at ' + time(row.checkedAt) + '. Ask engineering to check affected apps now. Avoid repeating payments or saves.');
    } else if (['backup', 'tests', 'security'].includes(row.key)) {
      work.push(name + ' needs review. Checked ' + time(row.checkedAt) + '. ' + nextCheck(row));
    } else {
      work.push(name + (row.tone === 'bad' ? ' needs engineering attention.' : ' needs review.') + ' Check the latest result in Overview.');
    }
  }
  if (!Array.isArray(overview?.failedPulls) || rows.some(row => row.key === 'pulls' && !valid(row))) missing.push('proposed changes');
  else if (overview.failedPulls.length) {
    const refs = overview.failedPulls.map(row => number(row.number)).filter(Boolean);
    work.push('Failed checks on proposed changes' + refs.join(',') + '. Ask the authors to review them in Pull requests.');
  }
  const alerts = publicationAlerts(release?.evidence);
  const follow = release && !alerts.length && publicationFollowUp(release.evidence);
  if (follow) alerts.push(follow);
  const web = webDecision(release?.evidence);
  if (web && !alerts.some(alert => alert.row === web.row && web.row.status === 'MIXED')) alerts.push(web);
  if (alerts.length) {
    work.push([...alerts.map(alert => alert.title + ' · ' + alert.detail), new URL(publicationPath, window.location.origin).href].join('\n'));
  }
  const status = releaseOverview(release);
  if (review.approval) {
    work.push('Notifications and Releases disagree about pending decisions. Ask the designated owner to check GitHub before acting.');
  }
  if (!status) missing.push('release status');
  else if (!review.approval) {
    if (status.needsReview) missing.push('full change list');
    if (status.waiting) {
      for (const run of release.runs.filter(row => row.status === 'waiting')) {
        work.push('Release decision' + number(run.id) + ' is waiting. Contact the designated owner. Check Releases before taking any action.');
      }
    } else if (release.next !== 'NOTHING' || status.needsReview) work.push('Release · ' + status.next[1]);
  }
  return [
    'CLOR · Private shift handover · Loaded ' + time(started),
    missing.length && 'Could not confirm ' + missing.join(', ') + '. Refresh Daily overview and ask the team to check missing results.',
    ...work,
    !work.length && !missing.length && inbox?.events?.length ? 'Review outstanding work in Notifications before reporting recovery.' :
    !work.length && !missing.length && 'No urgent work appeared in these checks. Ask Support about outstanding client reports.',
    'Refresh Console when you take over. Confirm the original task with Support before reporting recovery. Please acknowledge the handover privately.',
  ].filter(Boolean).join('\n\n');
}
