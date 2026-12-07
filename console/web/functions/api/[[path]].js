/**
 * console.clor.in/api/* -> the Console API on the AWS server (deploy/aws).
 *
 * The same arrangement as api.clor.in (deploy/cloudflare/api-proxy):
 * Cloudflare forwards to the server's own address. Here it is a
 * Pages Function on the Console's own address, so the page and its API are one
 * origin: the session cookie is first-party and nothing crosses sites.
 *
 * X-Forwarded-For is OVERWRITTEN with Cloudflare's verified client address.
 * x-console-edge carries CONSOLE_EDGE_SECRET; the API refuses requests without
 * it, which closes the server's direct address.
 *
 * ORIGIN is in wrangler.toml; the secret is set once with
 *   wrangler pages secret put CONSOLE_EDGE_SECRET --project-name clor-console
 */
const EXPLAIN_PATH = '/api/releases/health/explain';
const AI_PATHS = new Set([EXPLAIN_PATH, '/api/releases/health', '/api/integrations']);
const MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
const CHECKS = {
  alarms: 'Open Monitoring & fixes to review the current API alarms.',
  request: 'Use Find request in Monitoring & fixes if you have a failed request ID.',
  traffic: 'Review the request counts, server errors, and response times in Release Health.',
  timeline: 'Use Change timeline to compare the recorded go-live time with recent alerts.',
};
const OUTCOMES = {
  VERIFIED: 'The recorded release met the Console’s verification checks.',
  MONITORING: 'The after-release comparison is still collecting evidence.',
  ATTENTION: 'The release health checks need attention.',
  UNAVAILABLE: 'The Console could not verify the release from the available evidence.',
};
const INSTRUCTIONS = [
  'Choose one to three useful next checks for this API release. Reply only with a JSON array of keys, for example ["alarms","traffic"].',
  `Available checks: ${JSON.stringify(CHECKS)}`,
  'The trafficState describes the comparison data. An alarm state of ALARM means the threshold is firing. Suggest request lookup only if there are server errors.',
].join(' ');

const aiReply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const aiUnavailable = () => aiReply({ error: 'An AI explanation is unavailable right now. You can still review the release checks on this page.' }, 503);

function selectedChecks(response) {
  if (typeof response !== 'string' || !response.trim()) return [];
  const keys = JSON.parse(response.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
  return Array.isArray(keys) ? [...new Set(keys.filter((key) => typeof key === 'string' && Object.hasOwn(CHECKS, key)))].slice(0, 3) : [];
}

async function explainRelease(response, ai) {
  try {
    const { evidence, live } = await response.json();
    if (!evidence || !Object.hasOwn(OUTCOMES, evidence.status) || !Array.isArray(evidence.concerns) || !Number.isFinite(live?.at) || typeof live.revision !== 'string') return aiUnavailable();
    const summary = JSON.stringify(evidence);
    if (summary.length > 2000) return aiUnavailable();

    const answer = await ai.run(MODEL, {
      messages: [{ role: 'system', content: INSTRUCTIONS }, { role: 'user', content: summary }],
      max_tokens: 80,
      temperature: 0,
    });
    const checks = selectedChecks(answer?.response);
    if (!checks.length) return aiUnavailable();
    const overview = [OUTCOMES[evidence.status], ...evidence.concerns].join(' ');
    const steps = checks.map((key, index) => `${index + 1}. ${CHECKS[key]}`).join('\n');
    return aiReply({ text: `${overview}\n\nSuggested checks\n${steps}`, live });
  } catch (error) {
    if (Number(error?.code) === 3036 || /\b3036\b|daily free allocation/i.test(error?.message || '')) {
      return aiReply({ error: 'Today’s free AI allowance has been used. It resets daily at 5:30 am IST.', code: 'AI_DAILY_LIMIT' }, 429);
    }
    return aiUnavailable();
  }
}

export async function onRequest({ request, env }) {
  if (!env.ORIGIN) return Response.json({ error: 'The Console server is not set up yet.' }, { status: 503 });
  const inUrl = new URL(request.url);
  const target = new URL(inUrl.pathname + inUrl.search, env.ORIGIN);

  const headers = new Headers(request.headers);
  const clientIp = request.headers.get('CF-Connecting-IP');
  if (clientIp) headers.set('X-Forwarded-For', clientIp);
  else headers.delete('X-Forwarded-For');
  headers.set('X-Forwarded-Host', inUrl.host);
  headers.set('X-Forwarded-Proto', 'https');
  headers.delete('Host');
  headers.delete('x-console-edge'); // never trust a client-supplied value
  headers.delete('x-console-workers-ai');
  if (env.CONSOLE_EDGE_SECRET) headers.set('x-console-edge', env.CONSOLE_EDGE_SECRET);
  // Set the deployment flag only after confirming the account is on Workers Free.
  const workersAi = AI_PATHS.has(inUrl.pathname) && env.CONSOLE_EDGE_SECRET && env.CONSOLE_WORKERS_AI_FREE === '1' && typeof env.AI?.run === 'function';
  if (workersAi) headers.set('x-console-workers-ai', '1');

  const hasBody = !['GET', 'HEAD'].includes(request.method);
  try {
    const response = await fetch(target, { method: request.method, headers, body: hasBody ? request.body : undefined, redirect: 'manual' });
    const evidence = response.headers.get('x-console-ai-evidence') === '1';
    if (evidence) {
      if (!workersAi || !response.ok || inUrl.pathname !== EXPLAIN_PATH || request.method !== 'POST') return aiUnavailable();
      return explainRelease(response, env.AI);
    }
    if (workersAi && inUrl.pathname === EXPLAIN_PATH && request.method === 'POST' && response.ok) return aiUnavailable();
    return response;
  } catch {
    return Response.json({ error: 'The Console server is not answering.' }, { status: 502 });
  }
}
