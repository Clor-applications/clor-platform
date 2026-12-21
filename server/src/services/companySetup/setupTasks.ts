export const tasks = {
  company: 'Add company details', invite: 'Invite your team', access: 'Check app access for active members',
  secure: 'Protect admin sign-in', people: 'Check employees in People',
  accounting: 'Check customers in Books', attendance: 'Check attendance records', payroll: 'Check payroll profiles',
};

export const taskKeys = Object.keys(tasks) as (keyof typeof tasks)[];
export function setupStepKeys(apps: string[]) {
  return taskKeys.filter(step => ['company', 'invite', 'access', 'secure'].includes(step) || apps.includes(step));
}
