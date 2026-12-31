import reviewed from './reviewedWording.json' with { type: 'json' };
import { type Attempt, metered, reportedTokens } from './meter.js';

// The provider boundary accepts a fixed task only. No prompt, customer text,
// record ID, email, amount or business metric can be forwarded by the caller.
const tasks = {
  intro: ['ask what time works for a product demo', 'What time would work for a short demo?',
    /^What time (?:works|would work)(?: for you)? for a (?:(?:short|product) )?demo\?$/],
  follow: ['ask if the recipient has questions about the demo', 'Do you have any questions after the demo?',
    /^Do you have any questions (?:about|after|following) the demo\?$/],
  // The sender is CLOR. Allow a status enquiry only, never a request for
  // money, proof or the status of the sender's own payment.
  payment: ['ask the recipient to confirm their payment status using the words "your payment status"',
    'Could you please confirm the payment status?',
    /^(?:Can|Could|Would) you (?:please )?(?:confirm|check) (?:(?:your|the) payment status|the status of (?:your|the) payment)\?$/],
  contacted: ['ask if a short demo would still be helpful', 'Are you still interested in a demo?',
    /^(?:Would a (?:short )?demo still be (?:useful|helpful)|Are you still interested in a demo)\?$/],
  products: ['ask which CLOR products should be included in the quote', 'Which CLOR products should the quote cover?',
    /^Which (?:CLOR )?products (?:should (?:we include in the quote|the quote (?:cover|include)|be (?:listed|included) in the quote)|would you like (?:included )?in the quote)\?$/],
  seats: ['ask how many users need access to CLOR', 'How many people will need access?',
    /^How many (?:people|users|team members) (?:will |would )?need access(?: to CLOR)?\?$/],
  cycle: ['ask if the recipient prefers monthly or annual billing', 'Would you prefer monthly or annual billing?',
    /^(?:Do|Would) you prefer monthly or (?:annual|yearly) billing\?$/],
  quoteNeeds: ['ask whether there are any other requirements for the quote', 'Are there any other requirements for the quote?',
    /^(?:Are there any (?:other|additional|specific) requirements for (?:the|this) quote|Do you have any (?:other|additional|specific) requirements for (?:the|this) quote)\?$/],
  origin: ['ask which software the recipient is moving from', 'Which software are you moving from?',
    /^(?:Which|What) (?:software|system) are you (?:moving|switching|migrating) from\?$/],
  history: ['ask if the recipient needs opening balances or the full transaction history', 'Do you need opening balances or the full transaction history?',
    /^(?:Do you (?:need|want)|Would you (?:like|prefer)) (?:just )?opening balances(?: only)? or (?:the |your )?full transaction history\?$/],
  vouchers: ['ask which voucher types and dates you need to move', 'Which voucher types and dates do you need to move?',
    /^(?:Which|What) voucher types and (?:dates|date range) do you need (?:for the move|to move|to migrate)\?$/],
  migrationDate: ['ask when the recipient plans to switch', 'When do you plan to switch?',
    /^When (?:do you plan|are you planning|would you like) to (?:switch|move|migrate)(?: to CLOR)?\?$/],
  reminder: ['ask if the recipient has questions about this invoice', 'Do you have any questions about this invoice?',
    /^Do you have any questions (?:about|regarding) (?:this|the) invoice\?$/],
  incidents: ['check the oldest unresolved critical alert first', 'Check the oldest unresolved critical alert first.',
    /^(?:Check|Review) the oldest unresolved critical alert first\.$/],
  support: ['Start with Check and keep the phrase oldest urgent support ticket.', 'Check which urgent support ticket has waited the longest.',
    /^(?:Check|Review) (?:the oldest urgent support ticket(?: first)?|which urgent support ticket has waited the longest)\.$/],
  reviews: ['Start with Check and keep the phrase payments awaiting review.', 'Resolve payment reviews before following up on invoices.',
    /^(?:(?:Check|Review) payments awaiting review|Resolve payment reviews before following up on invoices)\.$/],
  leads: ['Check the oldest sales enquiry that needs a follow-up', 'Check the oldest sales follow-ups first.',
    /^(?:Find|Review|Check) the oldest sales (?:enquiry with (?:a )?pending follow-up|follow-ups first)\.$/],
  invoices: ['Check whether overdue invoices have already been paid. Start with Check.', 'Check overdue invoices before requesting payment.',
    /^(?:Check|Verify) (?:whether overdue invoices have already been paid|overdue invoices before requesting payment)\.$/],
} as const;

export type Task = keyof typeof tasks;
export const questionTasks = ['intro', 'contacted', 'follow', 'payment', 'products', 'seats', 'cycle', 'quoteNeeds', 'origin', 'history', 'vouchers', 'migrationDate', 'reminder'] as const;
export type QuestionTask = typeof questionTasks[number];

// The device gets only a predefined writing instruction. Never pass through a
// record or a client prompt. Explicit provider settings override this path.
export function deviceGuide(task: QuestionTask) {
  if (process.env.OPS_AI_WORDING?.trim() || process.env.OPS_AI_LOCAL_MODEL?.trim()) return null;
  return { instruction: tasks[task][0], example: tasks[task][1] };
}
type Suggestion = { text: string; source: 'local-model' | 'reviewed-model' | 'template' };
const cache = new Map<Task, { until: number; model: string; value: Promise<Suggestion> }>();

// Local models only. Never accept a client-specified model, host or cloud tag.
export function localModel() {
  if (process.env.OPS_AI_WORDING?.trim()) return '';
  const model = process.env.OPS_AI_LOCAL_MODEL?.trim() || '';
  return /^[a-z0-9][a-z0-9._:-]{0,79}$/i.test(model) && !/cloud/i.test(model) ? model : '';
}

// An invalid explicit configuration must not silently select a different model.
export function wordingSource(): Suggestion['source'] {
  const mode = process.env.OPS_AI_WORDING?.trim();
  if (mode) return mode === 'reviewed' ? 'reviewed-model' : 'template';
  if (localModel()) return 'local-model';
  return process.env.OPS_AI_LOCAL_MODEL?.trim() ? 'template' : 'reviewed-model';
}

function offlineWording(task: Task): Suggestion {
  if (wordingSource() === 'reviewed-model' && validWording(task, reviewed[task])) {
    return { text: reviewed[task], source: 'reviewed-model' };
  }
  return { text: tasks[task][1], source: 'template' };
}

// Recheck scheduled copy after a release or configuration change.
export function currentWording(task: Task, saved: Suggestion) {
  if (saved.source === 'local-model') return Boolean(localModel()) && validWording(task, saved.text);
  const current = offlineWording(task);
  return saved.source === current.source && saved.text === current.text;
}

export function suggest(task: Task): Promise<Suggestion> {
  const model = localModel();
  const fallback = offlineWording(task);
  if (!model) return Promise.resolve(fallback);
  const entry = cache.get(task);
  if (entry && entry.model === model && entry.until > Date.now()) return entry.value;
  // Coalesce concurrent calls. Only generic wording is cached, never a draft.
  const agent = task === 'payment' || task === 'reminder' ? 'finance' : isQuestion(task) ? 'sales' : 'founder';
  const item = { model, until: Date.now() + 3_600_000, value: metered(agent, attempt => generate(model, task, attempt)).catch(() => {
    item.until = Date.now() + 60_000;
    return fallback;
  }) };
  cache.set(task, item);
  return item.value;
}

async function generate(model: string, task: Task, attempt: Attempt): Promise<Suggestion> {
  const question = isQuestion(task);
  const port = process.env.OPS_AI_LOCAL_PORT || '11434';
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new Error('Invalid local port');
  const response = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6500),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, stream: false, temperature: 0, max_tokens: 48,
      messages: [
        { role: 'system', content: 'Write only one short, professional English ' + (question ? 'question ending in ?' : 'instruction ending in a period') +
          ' in under twenty words. Use plain words. No greeting, names, figures, dates, links, job titles or promises.' },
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

const isQuestion = (task: Task) => questionTasks.some(key => key === task);

// Match the entire sentence. A keyword alone cannot rule out a second action.
export function validWording(task: Task, text: string) {
  return typeof text === 'string' && text.length <= 147 && tasks[task][2].test(text);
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
