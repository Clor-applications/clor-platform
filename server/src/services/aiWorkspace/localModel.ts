import { type Attempt, metered, reportedTokens } from './meter.js';

// The provider boundary accepts a fixed task only. No prompt, customer text,
// record ID, email, amount or business metric can be forwarded by the caller.
const tasks = {
  intro: ['ask what time works for a product demo', 'What time would work for a short demo?', /\b(demo|demonstration)\b/i],
  follow: ['ask if there are questions after a product demo', 'Do you have any questions after the demo?', /\b(questions?|feedback)\b/i],
  // The sender is CLOR. Allow a status enquiry only, never a request for
  // money, proof or the status of the sender's own payment.
  payment: ['ask the recipient to confirm their payment status using the words "your payment status"',
    'Could you please confirm the payment status?',
    /^(?:Can|Could|Would) you (?:please )?(?:confirm|check) (?:(?:your|the) payment status|the status of (?:your|the) payment)\?$/],
  incidents: ['review critical alerts first', 'Check the oldest unresolved critical alert first.', /\balerts?\b/i],
  support: ['review urgent support tickets', 'Check which urgent support ticket has waited the longest.', /\btickets?\b/i],
  reviews: ['resolve payment reviews before collection', 'Resolve payment reviews before following up on invoices.', /\bpayment reviews?\b/i],
  leads: ['review due sales enquiries', 'Check the oldest sales follow-ups first.', /\b(sales|leads|enquiries)\b/i],
  invoices: ['review overdue invoices before reminders', 'Check overdue invoices before requesting payment.', /\binvoices?\b/i],
} as const;

export type Task = keyof typeof tasks;
type Suggestion = { text: string; source: 'local-model' | 'template' };
const cache = new Map<Task, { until: number; model: string; value: Promise<Suggestion> }>();

// Local models only. Never accept a client-specified model, host or cloud tag.
export function localModel() {
  const model = process.env.OPS_AI_LOCAL_MODEL?.trim() || '';
  return /^[a-z0-9][a-z0-9._:-]{0,79}$/i.test(model) && !/cloud/i.test(model) ? model : '';
}

export function suggest(task: Task): Promise<Suggestion> {
  const model = localModel();
  const fallback: Suggestion = { text: tasks[task][1], source: 'template' };
  if (!model) return Promise.resolve(fallback);
  const entry = cache.get(task);
  if (entry && entry.model === model && entry.until > Date.now()) return entry.value;
  // Coalesce concurrent calls. Only generic wording is cached, never a draft.
  const agent = task === 'payment' ? 'finance' : task === 'intro' || task === 'follow' ? 'sales' : 'founder';
  const item = { model, until: Date.now() + 3_600_000, value: metered(agent, attempt => generate(model, task, attempt)).catch(() => {
    item.until = Date.now() + 60_000;
    return fallback;
  }) };
  cache.set(task, item);
  return item.value;
}

async function generate(model: string, task: Task, attempt: Attempt): Promise<Suggestion> {
  const question = ['intro', 'follow', 'payment'].includes(task);
  const port = process.env.OPS_AI_LOCAL_PORT || '11434';
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new Error('Invalid local port');
  const response = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6500),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, stream: false, temperature: 0, max_tokens: 48,
      messages: [
        { role: 'system', content: 'Write only one short, professional English ' + (question ? 'question ending in ?' : 'instruction ending in a period') +
          ' in under twenty words. No greeting, names, figures, dates, links, job titles or promises.' },
        { role: 'user', content: tasks[task][0] },
      ],
    }),
  });
  if (!response.ok) throw new Error('Local model unavailable');
  const body = await response.json() as { usage?: unknown; choices?: { message?: { content?: string }; finish_reason?: string }[] };
  attempt.tokens = reportedTokens(body.usage);
  const choice = body.choices?.[0];
  const text = choice?.message?.content?.trim() || '';
  if (choice?.finish_reason !== 'stop' || !validWording(task, text)) {
    attempt.outcome = 'rejected';
    throw new Error('Use the reviewed wording');
  }
  return { text, source: 'local-model' };
}

export function validWording(task: Task, text: string) {
  const question = ['intro', 'follow', 'payment'].includes(task);
  return text.split(/\s+/).length < 20 && /^[A-Z][A-Za-z ,’'-]{14,145}[.?]$/.test(text) && text.endsWith('?') === question &&
    tasks[task][2].test(text) && !/\b(not|never|ignore|skip|owner|customer|password|credentials?|otp|pins?|bank|card|account|link|click|transfer|pay|discount|price|cost|fee|free|offer|guarantee|send|share|provide|call|immediately|today|tomorrow|will|must|overcharge|refund|cancel|penalty|suspend|legal)\b/i.test(text);
}

// Exercise the same fixed tasks, timeout and validation as production without
// reading records, filling the cache or recording synthetic usage in Ops.
export async function checkLocalWording() {
  const model = localModel();
  if (!model) throw new Error('Set OPS_AI_LOCAL_MODEL to a local model alias.');
  const results = [];
  for (const task of Object.keys(tasks) as Task[]) {
    const attempt: Attempt = { tokens: null, outcome: 'failed' };
    const start = performance.now();
    const suggestion = await generate(model, task, attempt).catch(() => null);
    results.push({ task, ms: Math.round(performance.now() - start), tokens: attempt.tokens,
      result: suggestion ? 'accepted' : attempt.outcome, wording: suggestion?.text ?? '' });
  }
  return results;
}
