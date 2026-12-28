// Only compare the explicitly linked trial. An email match cannot establish
// that the demo contact and an account owner are the same person.
const date = value => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
export function sameCallDay(check) {
  return Boolean(check?.demo && !check.declined && check.demo === check.next);
}
export function trialNotice(check) {
  if (check?.declined) return 'Trial follow-ups stopped';
  return check?.next ? 'Trial follow-up planned for ' + date(check.next) : '';
}

export function demoNotice(check) {
  return check?.demo ? 'Demo callback scheduled for ' + date(check.demo) : '';
}

export function callbackAdvice(check) {
  if (check?.declined) return 'Only return a call the client specifically requested. Keep trial follow-ups off. Ask Sales to close any unneeded callback.';
  if (check?.next) return 'Check with the person responsible in Renewals. Agree who will call before contacting the client.';
  return 'Check the latest call result and the contact choice in Renewals before calling. A booking is separate from trial reminders.';
}
