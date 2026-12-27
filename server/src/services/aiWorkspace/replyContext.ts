// Only recognised product labels enter customer-facing wording. Never echo a
// free-text field or supply customer data to the optional wording model.
const labels = new Map([
  ['accounting', 'Books'], ['people', 'People'], ['payroll', 'Payroll'],
  ['attendance', 'Attendance'], ['projects', 'Projects'], ['workspace', 'Workspace'],
]);

export function products(codes: string[]) {
  const apps = [...new Set(codes.flatMap(code => labels.get(code) ?? []))];
  return apps.length ? 'CLOR ' + new Intl.ListFormat('en', { type: 'conjunction' }).format(apps) : '';
}

export function salesOpening(status: string, apps: string[]) {
  const product = products(apps) || 'CLOR';
  if (status === 'DEMO_DONE') return 'Thank you for taking the time to explore ' + product + ' in the demo.';
  if (status === 'CONTACTED') return 'I’m following up on your enquiry about ' + product + '.';
  return 'Thank you for your interest in ' + product + '.';
}

export function supportOpening(number: number, app: string | null) {
  const product = products(app ? [app] : []);
  return 'Thanks for reaching out' + (product ? ' about ' + product : '') + '. I’m following up on ticket T-' + number + '.';
}
