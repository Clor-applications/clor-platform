import { useEffect, useRef, useState } from 'react';
import { api } from './api';

const actions = {
  AUTHENTICATOR_SET_UP: 'Set up a sign-in code',
  GITHUB_LINKED: 'Connected a GitHub account',
  CLOR_LOGIN_LINKED: 'Connected a CLOR sign-in',
  PASSWORD_SET: 'Set a password',
  DUTY_ADDED: 'Scheduled an on-call shift',
  DUTY_REMOVED: 'Removed an on-call shift',
  MEMBER_ADDED: 'Added a member',
  MEMBER_CHANGED: 'Changed a member',
  FULL_TESTS_STARTED: 'Run all checks',
  RELEASE_CHECK: 'Recorded a release check or decision',
  RELEASE_STAGED: 'Prepare a release',
  RELEASE_STARTED: 'Publish a release',
  RELEASE_APPROVED: 'Approve a release',
  ROLLED_BACK: 'Restore a previous service version',
  PR_FULL_TESTS: 'Check a proposed change',
  PR_MERGED: 'Accept a proposed change',
  PR_CLOSED: 'Close a proposed change',
};
const destinations = { api: 'Shared service', platform: 'Platform apps', website: 'Website', books: 'Books', console: 'Console page', consoleService: 'Console service', connector: 'On-site connectors' };
const results = { FAILED: 'Task failed', PASSED: 'Task passed', UNCHANGED: 'Left unchanged', INCLUDE: 'Included again' };
const base = e => e.action.replace(/_FAILED$/, '');
const request = key => key !== 'RELEASE_CHECK' && /^(RELEASE_|PR_|FULL_TESTS_|ROLLED_BACK)/.test(key);
export const failed = e => e.action.endsWith('_FAILED') || (e.action === 'RELEASE_CHECK' && e.detail?.result === 'FAILED');
export const auditTime = value => new Date(value).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
}) + ' IST';

export function words(e) {
  const key = base(e), d = e.detail;
  if (e.action === 'RELEASE_CHECK' && results[d?.result]) {
    return (d.preview ? 'Practice · ' : '') + (destinations[d.destination] || 'Release') + ' · ' + results[d.result];
  }
  const label = actions[key] || 'Other Console activity';
  return (failed(e) ? 'Failed · ' : request(key) ? 'Request · ' : '') + label;
}

export function nextCheck(e, role) {
  const key = base(e);
  if (key === 'DUTY_ADDED' || key === 'DUTY_REMOVED') {
    const d = e.detail;
    const shift = Number.isSafeInteger(d?.start) && Number.isSafeInteger(d?.end)
      ? auditTime(d.start) + ' to ' + auditTime(d.end) + '. Backup contact ' + (d.hasBackup ? d.backup || 'unavailable' : 'shift lead') + '. ' : '';
    return [(d?.preview ? 'Practice only. ' : '') + shift + 'This changes who staff should call. Existing incident contacts stay in place.',
      'Check Engineer on duty in Monitoring & fixes. Confirm coverage with the shift lead. Console sends no messages.'];
  }
  if (key === 'RELEASE_CHECK') {
    if (e.detail?.preview) return ['This was a practice check. It says nothing about live customers.', 'Use Releases to check the live version before updating a client.'];
    if (failed(e)) return ['Someone could not finish the selected task. Other tasks may still work.', 'Tell the release owner which task failed. Check the same task again after a fix before confirming recovery.'];
    if (e.detail?.result === 'PASSED') return ['One task worked for the person who checked it.', 'Match the version in Releases and check all affected tasks before saying the release is complete.'];
    return ['This records a decision about what to include. It does not confirm a change went live.', 'Check the destination and version in Releases with the release owner.'];
  }
  if (request(key)) {
    const impact = key === 'RELEASE_STAGED'
      ? 'Staging can change the live database while customers use the current service. Ask the engineer which steps ran.'
      : key.startsWith('PR_') || key === 'FULL_TESTS_STARTED'
      ? 'This concerns preparation or testing. It does not show that customers received a change.'
      : 'Customers may still be on the previous version. The live result needs checking.';
    const where = key.startsWith('PR_') ? 'Pull requests' : 'Releases';
    return [impact, (failed(e) ? 'Do not repeat the request. ' : 'The request was recorded before work began. ') +
      'Check ' + where + ' for the same reference and any later failure. Ask the engineer responsible to confirm the outcome.'];
  }
  if (/^(MEMBER_|AUTHENTICATOR_|GITHUB_|CLOR_LOGIN_|PASSWORD_)/.test(key)) {
    return ['A staff member’s ability to sign in or manage Console may have changed.',
      (role === 'OWNER' ? 'Check the current role and access in Members.' : 'Ask a Console owner to check the member’s current access.') +
      ' Report any unfamiliar change immediately. Never ask for a password or sign-in code.'];
  }
  return ['Customer impact is unknown.', 'Give the entry number and time to a Console owner for review. Leave settings unchanged.'];
}

export function useAuditReview() {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const sequence = useRef(0);
  async function load(range = {}, previous = null, older = false) {
    const ticket = ++sequence.current;
    setState({ data: previous, error: null, loading: true });
    try {
      const result = await api.audit(older ? { ...range, before: previous.next } : range);
      if (ticket !== sequence.current) return;
      if (!Array.isArray(result?.events) || ((older || range.from || range.to) && !result.checkedAt)) {
        throw new Error('The service cannot confirm these dates. Refresh or ask an engineer to check the Console version.');
      }
      const events = older ? previous.events.concat(result.events) : result.events;
      if (older && (new Set(events.map(e => e.id)).size !== events.length || result.next === previous.next)) {
        throw new Error('The history changed. Refresh before checking older entries.');
      }
      setState({ data: { ...result, range, events, checkedAt: older ? previous.checkedAt : result.checkedAt }, loading: false, error: null });
    } catch (error) {
      if (ticket !== sequence.current) return;
      const denied = [401, 403].includes(error.status);
      setState({ data: denied ? null : previous, range, loading: false, error, older: older && !denied });
    }
  }
  function invalidate() { sequence.current++; }
  useEffect(() => {
    load();
    return invalidate;
  }, []);
  return { ...state, apply: range => load(range), reload: () => load(state.data?.range || state.range, state.data),
    more: () => load(state.data.range, state.data, true) };
}
