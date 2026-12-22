import { canStart } from './setupChecks';

// Completion comes from the underlying app. An administrator can still need
// help with the result, even after the app has recorded the first entry.
export function setupFollowUp(steps, data, canOpen, openApp) {
  const mine = [];
  const follow = [];
  const replies = new Set();
  let next;
  for (const step of steps || []) {
    const row = data?.steps.find(item => item.step === step.key);
    const reply = row?.ticket?.status === 'WAITING';
    const missingOwner = row && !row.ownerId && !step.done;
    const needsHelp = row?.issue || reply || missingOwner;
    if (reply) replies.add(row.ticket.id);
    if (needsHelp) follow.push(step);
    if (row && row.ownerId === data.me && (!step.done || needsHelp)) mine.push(step);
    if (step.done || needsHelp || !canStart(step, canOpen, openApp)) continue;
    if (data && row?.ownerId !== data.me) continue;
    next ??= step;
  }
  return { mine, follow, replies, next };
}

export function followUpText(row, done) {
  if (!row) return null;
  if (row.ticket?.status === 'WAITING') return 'CLOR replied. Read the reply and check the original step before confirming it works.';
  if (!row.ownerId && !done) return 'The previous administrator is unavailable. Choose someone to take over.';
  if (!row.issue) return null;
  if (done) return 'This check passed. Verify the result, then clear the problem if it is fixed.';
  if (row.ticket?.status === 'OPEN') return 'Support has your request. Add any updates to the same ticket.';
  if (row.ticket) return 'The ticket ended. Check the result before clearing the problem or asking for more help.';
  return 'Saved inside your company. Review the problem before asking CLOR for help.';
}
