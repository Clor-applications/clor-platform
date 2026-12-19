export function salaryTiming(assignment, today) {
  if (assignment.status === 'CANCELLED') return 'Cancelled';
  if (assignment.effectiveFrom > today) return 'Scheduled';
  if (assignment.effectiveTo && assignment.effectiveTo < today) return 'Past';
  return 'Current';
}

export function salaryTimeline(assignments, today) {
  let current;
  let upcoming;
  for (const assignment of assignments) {
    const timing = salaryTiming(assignment, today);
    if (timing === 'Current' && (!current || assignment.effectiveFrom > current.effectiveFrom)) current = assignment;
    if (timing === 'Scheduled' && (!upcoming || assignment.effectiveFrom < upcoming.effectiveFrom)) upcoming = assignment;
  }
  return { current, upcoming };
}
