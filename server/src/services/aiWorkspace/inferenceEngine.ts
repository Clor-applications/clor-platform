// The only model process reachable from the worker is the installed loopback
// server. It has no CLOR credentials or database dependencies.
import { z } from 'zod';
import { modelRequest, validResult, type Job } from './inferenceProtocol.js';

const count = z.number().int().nonnegative().max(10_000_000);
const usage = z.object({ total_tokens: count.optional(), prompt_tokens: count.optional(), completion_tokens: count.optional() });
export function reportedTokens(value: unknown) {
  const parsed = usage.safeParse(value);
  if (!parsed.success) return null;
  const { total_tokens, prompt_tokens, completion_tokens } = parsed.data;
  const total = total_tokens ?? (prompt_tokens != null && completion_tokens != null ? prompt_tokens + completion_tokens : 0);
  return total > 0 && total <= 10_000_000 ? total : null;
}

export async function localCompletion(job: Job, model: string, port: string) {
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new Error('Invalid local port');
  const response = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6500),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(modelRequest(job, model)),
  });
  if (!response.ok) throw new Error('Local model unavailable');
  const body = await response.json() as { usage?: unknown; choices?: { message?: { content?: string }; finish_reason?: string }[] };
  const choice = body.choices?.[0];
  const text = choice?.message?.content?.trim() || '';
  return { tokens: reportedTokens(body.usage),
    text: choice?.finish_reason === 'stop' && text.length <= 400 && validResult(job, text) ? text : null };
}
