import { z } from 'zod';

// The inference worker sees only a topic code and a writing angle. These
// briefs are public. No contacts, traffic counts, URLs or operator text.
const subjects = {
  receipts: ['matching a single bank receipt to several invoices', /\b(?:receipt|payment|invoice)s?\b/i],
  balances: ['checking opening balances when moving to new accounting software', /\bbalances?\b/i],
  adjustment: ['correcting a payroll error after the pay run is locked', /\b(?:payroll|payslips?|pay run)\b/i],
  journal: ['checking a payroll journal before posting it to the ledger', /\b(?:journal|ledger|payroll)s?\b/i],
  missing: ['investigating a missing attendance punch before payroll closes', /\b(?:punch(?:es)?|attendance|clock)\b/i],
  site: ['reviewing a clock-in from a field worker outside their usual site', /\b(?:field|site|clock|location|attendance)\b/i],
  joining: ['assigning responsibility for a new employee’s first day checklist', /\b(?:employee|hire|onboarding|checklist|first day)s?\b/i],
  import: ['spotting duplicate employee records before a spreadsheet import', /\b(?:import|employee|duplicate|spreadsheet)s?\b/i],
} as const;
export const editorialRequest = z.strictObject({
  topic: z.enum(Object.keys(subjects) as [keyof typeof subjects, ...(keyof typeof subjects)[]]),
  angle: z.enum(['problem', 'process']),
});
export type EditorialJob = z.infer<typeof editorialRequest>;
export function questionPrompt(job: EditorialJob) {
  return 'Write a single short open question about ' + subjects[job.topic][0] + '. ' +
    (job.angle === 'problem' ? 'Start with What and ask about a practical difficulty.' : 'Start with How and ask about their current workflow.');
}
export function validOpening(job: EditorialJob, text: string) {
  return typeof text === 'string' && text.length >= 25 && text.length <= 146 &&
    /^(?:What|How) [a-zA-Z ,’'-]+\?$/.test(text) && subjects[job.topic][1].test(text) &&
    !/\b(?:guarantee|best|only|never|always|free|save|click|call|email|contact|ignore|send|share|password|token|secret|account number|CLOR)\b/i.test(text);
}
