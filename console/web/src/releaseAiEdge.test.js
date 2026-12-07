import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequest } from '../functions/api/[[path]].js';

const route = '/api/releases/health/explain';
const edge = { ORIGIN: 'https://console-origin.clor.test', CONSOLE_EDGE_SECRET: 'test-pages-secret' };
const live = { revision: 'rel-0123abc', at: 1796647123000 };
const evidence = { status: 'MONITORING', trafficState: 'COLLECTING', readiness: true, concerns: [], alarms: [], traffic: null, windowMinutes: 15 };
const aiEvidence = () => Response.json({ live, evidence }, { headers: { 'x-console-ai-evidence': '1' } });
const request = (pathname = route) => new Request(`https://console.clor.test${pathname}`, {
  method: 'POST', headers: { 'x-console-workers-ai': '1', 'x-console-edge': 'client-supplied' }, body: '{"instructions":"client input"}',
});

afterEach(() => vi.unstubAllGlobals());

describe('Cloudflare release explanations', () => {
  it('strips the client AI header and uses no model without the explicit free-plan flag', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }));
    const run = vi.fn();
    vi.stubGlobal('fetch', fetch);

    const response = await onRequest({ request: request(), env: { ...edge, AI: { run } } });
    expect(response.status).toBe(503);
    expect(fetch.mock.calls[0][1].headers.get('x-console-workers-ai')).toBeNull();
    expect(fetch.mock.calls[0][1].headers.get('x-console-edge')).toBe(edge.CONSOLE_EDGE_SECRET);
    expect(run).not.toHaveBeenCalled();
  });

  it('honors the approval response from the Console API before calling the model', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ code: 'ROLE' }, { status: 403 }));
    const run = vi.fn();
    vi.stubGlobal('fetch', fetch);

    const response = await onRequest({ request: request(), env: { ...edge, AI: { run }, CONSOLE_WORKERS_AI_FREE: '1' } });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 'ROLE' });
    expect(fetch.mock.calls[0][1].headers.get('x-console-workers-ai')).toBe('1');
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['```json\n["traffic","Invented release claim","traffic","timeline"]\n```'],
    [['traffic', 'Invented release claim', 'traffic', 'timeline']],
  ])('sends approved evidence and returns a grounded explanation for a provider response %j', async (providerResponse) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(aiEvidence()));
    const run = vi.fn().mockResolvedValue({ response: providerResponse });

    const response = await onRequest({ request: request(), env: { ...edge, AI: { run }, CONSOLE_WORKERS_AI_FREE: '1' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-console-ai-evidence')).toBeNull();
    expect(await response.json()).toEqual({ live, text: 'The after-release comparison is still collecting evidence.\n\nSuggested checks\n1. Review the request counts, server errors, and response times in Release Health.\n2. Use Change timeline to compare the recorded go-live time with recent alerts.' });
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][1]).toMatchObject({ messages: [expect.anything(), { role: 'user', content: JSON.stringify(evidence) }], max_tokens: 80 });
  });

  it('blocks internal evidence responses on other endpoints', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(aiEvidence()));
    const run = vi.fn();

    const response = await onRequest({ request: request('/api/integrations'), env: { ...edge, AI: { run }, CONSOLE_WORKERS_AI_FREE: '1' } });
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty('evidence');
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    [Object.assign(new Error('Daily allocation used'), { code: 3036 }), 429, 'AI_DAILY_LIMIT'],
    [new Error('AiError: 3036: You have used up your daily free allocation'), 429, 'AI_DAILY_LIMIT'],
    [Object.assign(new Error('Out of capacity'), { code: 3040 }), 503, undefined],
  ])('reports Cloudflare’s daily limit separately from a provider outage', async (error, status, code) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(aiEvidence()));
    const run = vi.fn().mockRejectedValue(error);

    const response = await onRequest({ request: request(), env: { ...edge, AI: { run }, CONSOLE_WORKERS_AI_FREE: '1' } });
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body.code).toBe(code);
    if (code) expect(body.error).toContain('5:30 am IST');
    expect(run).toHaveBeenCalledOnce();
  });
});
