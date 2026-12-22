export function activityLabel(kind) {
  return { 'HR connection': 'Last attempt', 'E-invoice': 'Last verification', 'Single sign-on': 'Last use' }[kind] || 'Last contact';
}
