import { editorialRequest, questionPrompt, validOpening } from './marketingQuestions.js';
// Shared by the API and the isolated model host. The wire format has no field
// for a prompt, account, record, model name, tools or completion settings.
import { z } from 'zod';
import { tasks, isQuestion, validWording, type Task } from './wordingTasks.js';

const signals = z.enum(['cash', 'owed', 'received', 'verify', 'buyer', 'walkthrough', 'help', 'waiting',
  'unavailable', 'service', 'access', 'first', 'free', 'ending', 'contract', 'volume', 'workload', 'compare']);
export const reportRequest = z.object({
  signals: z.array(signals).min(2).max(6).refine(list => new Set(list).size === list.length),
}).strict();
export type ReportRequest = z.infer<typeof reportRequest>;
export const inferenceRequest = z.union([
  z.object({ task: z.enum(Object.keys(tasks) as Task[]) }).strict(), reportRequest, editorialRequest,
]);
export type Job = z.infer<typeof inferenceRequest>;
const queue = z.enum(['sales', 'support', 'finance', 'reviews', 'incidents', 'onboarding', 'trial', 'renewal', 'all']);
export const report = z.object({ queue }).strict();
export const completion = z.object({
  text: z.string().max(400).nullable(), tokens: z.number().int().positive().max(10_000_000).nullable(),
}).strict();

export function validResult(job: Job, text: string) {
  if ('topic' in job) return validOpening(job, text);
  if ('task' in job) return validWording(job.task, text);
  try {
    const result = report.parse(JSON.parse(text));
    const relevant: Record<typeof result.queue, ReportRequest['signals']> = {
      sales: ['buyer', 'walkthrough'], finance: ['cash', 'owed'], support: ['help'], reviews: ['received', 'verify'],
      incidents: ['service', 'unavailable'], onboarding: ['first', 'access'], trial: ['free'], renewal: ['contract'], all: ['workload'],
    };
    return relevant[result.queue].some(signal => job.signals.includes(signal));
  } catch { return false; }
}

export function modelRequest(job: Job, model: string) {
  const defaults = { model, stream: false, temperature: 0, max_tokens: 48 };
  if ('topic' in job) return { ...defaults, messages: [
    { role: 'system', content: 'Only one plain English question, under twenty words, ending in a question mark. No names, numbers, advice, links or claims.' },
    { role: 'user', content: questionPrompt(job) },
  ] };
  if ('task' in job) return { ...defaults, messages: [
    { role: 'system', content: 'Write only one short, professional English ' + (isQuestion(job.task) ? 'question ending in ?' : 'instruction ending in a period') +
      ' in under twenty words. Use plain words. No greeting, names, figures, dates, links, job titles or promises.' },
    { role: 'user', content: tasks[job.task][0] },
  ] };
  return { ...defaults, response_format: { type: 'json_object' }, messages: [
    { role: 'system', content: 'Classify business concepts. Return only JSON {"queue":"..."}. ' +
      'Choose one queue: sales (buyers/product tours), support (help requests), finance (cash owed), reviews (verify receipts), ' +
      'incidents (service unavailable), onboarding (first access), trial (free access ending or free period), renewal (paid contracts expiring), ' +
      'all (general workload), unknown (ambiguous). Free ending means trial.' },
    { role: 'user', content: job.signals.map(s => s === 'free' ? 'free evaluation' : s).join(', ') },
  ] };
}
