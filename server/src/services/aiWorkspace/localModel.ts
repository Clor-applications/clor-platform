import reviewed from './reviewedWording.json' with { type: 'json' };
import { type Attempt, metered } from './meter.js';
import { centralCompletion, inferenceAddress } from './inferenceConnection.js';
import { localCompletion } from './inferenceEngine.js';
import { report, validResult, type ReportRequest } from './inferenceProtocol.js';
import { tasks, isQuestion, validWording, type Task, type QuestionTask } from './wordingTasks.js';
export { questionTasks, validWording, type Task, type QuestionTask } from './wordingTasks.js';

// The device gets only a predefined writing instruction. Never pass through a
// record or a client prompt. Explicit provider settings override this path.
export function deviceGuide(task: QuestionTask) {
  if (process.env.OPS_AI_WORDING?.trim() || process.env.OPS_AI_LOCAL_MODEL?.trim() || centralRequested()) return null;
  return { instruction: tasks[task][0], example: tasks[task][1] };
}
type Suggestion = { text: string; source: 'server-model' | 'local-model' | 'reviewed-model' | 'template' };
const cache = new Map<Task, { until: number; model: string; value: Promise<Suggestion> }>();

const centralRequested = () => Boolean(process.env.OPS_AI_INFERENCE_IP?.trim());
export const centralEnabled = () => Boolean(!process.env.OPS_AI_WORDING?.trim() &&
  inferenceAddress() && process.env.OPS_AI_TLS_DIR?.trim());

// Local models only. Never accept a client-specified model, host or cloud tag.
export function localModel() {
  if (process.env.OPS_AI_WORDING?.trim() || centralRequested()) return '';
  const model = process.env.OPS_AI_LOCAL_MODEL?.trim() || '';
  return /^[a-z0-9][a-z0-9._:-]{0,79}$/i.test(model) && !/cloud/i.test(model) ? model : '';
}

// An invalid explicit configuration must not silently select a different model.
export function wordingSource(): Suggestion['source'] {
  const mode = process.env.OPS_AI_WORDING?.trim();
  if (mode) return mode === 'reviewed' ? 'reviewed-model' : 'template';
  if (centralRequested()) return centralEnabled() ? 'server-model' : 'reviewed-model';
  if (localModel()) return 'local-model';
  return process.env.OPS_AI_LOCAL_MODEL?.trim() ? 'template' : 'reviewed-model';
}

function offlineWording(task: Task): Suggestion {
  if (['reviewed-model', 'server-model'].includes(wordingSource()) && validWording(task, reviewed[task])) {
    return { text: reviewed[task], source: 'reviewed-model' };
  }
  return { text: tasks[task][1], source: 'template' };
}

// Recheck scheduled copy after a release or configuration change.
export function currentWording(task: Task, saved: Suggestion) {
  if (saved.source === 'server-model') return centralEnabled() && validWording(task, saved.text);
  if (saved.source === 'local-model') return Boolean(localModel()) && validWording(task, saved.text);
  // A temporary outage must not keep the next preview on saved copy for 30 minutes.
  if (centralEnabled()) return false;
  const current = offlineWording(task);
  return saved.source === current.source && saved.text === current.text;
}

const configuredModel = () => centralEnabled() ? 'central/' + inferenceAddress() : localModel();

export function suggest(task: Task): Promise<Suggestion> {
  const model = configuredModel();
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
  const central = model.startsWith('central/');
  const result = central ? await centralCompletion({ task }) :
    await localCompletion({ task }, model, process.env.OPS_AI_LOCAL_PORT || '11434');
  attempt.tokens = result.tokens;
  if (!result.text || !validWording(task, result.text)) {
    attempt.outcome = 'rejected';
    throw new Error('Use the reviewed wording');
  }
  return { text: result.text, source: central ? 'server-model' : 'local-model' };
}

export async function classifyReport(job: ReportRequest) {
  if (!centralEnabled()) return null;
  return metered('founder', async attempt => {
    const result = await centralCompletion(job);
    attempt.tokens = result.tokens;
    if (!result.text || !validResult(job, result.text)) {
      attempt.outcome = 'rejected';
      throw new Error('Unrecognised report');
    }
    const view = job.signals.includes('volume') ? 'largest' : job.signals.includes('compare') ? 'compare' : 'current';
    return { ...report.parse(JSON.parse(result.text)), view };
  }).catch(() => null);
}

// Bypass the wording cache and real usage counters for the fixed diagnostic.
export async function testCentralModel() {
  if (!centralEnabled()) return { status: 'off' };
  const attempt: Attempt = { tokens: null, outcome: 'failed' };
  const sample = await generate(configuredModel(), 'cycle', attempt).catch(() => null);
  return sample ? { status: 'accepted', question: sample.text } : { status: attempt.outcome };
}

// Exercise the same fixed tasks, timeout and validation as production without
// reading records, filling the cache or recording synthetic usage in Ops.
export async function checkLocalWording() {
  const model = configuredModel();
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
