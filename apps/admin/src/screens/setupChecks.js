// Use the same permission-filtered overview on Home and in the sidebar.
// An unavailable count never means that the directory is empty.
export function peopleCheck(overview, error) {
  if (Number.isInteger(overview?.headcount) && overview.headcount >= 0) return { state: 'ready', count: overview.headcount };
  return { state: error?.status === 403 ? 'restricted' : 'failed' };
}

export function canStart(step, canOpen, openApp) {
  return step.app ? step.state === 'ready' && Boolean(openApp) : canOpen(step.screen);
}
