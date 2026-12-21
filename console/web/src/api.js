/*
 * The Console's API, at /api on the page's own address (Cloudflare forwards it
 * to the service: functions/api/[[path]].js; on a laptop the dev server does).
 * VITE_CONSOLE_API points it elsewhere if ever needed. Every change carries
 * the X-Console header, which the API requires along with this page's origin.
 */
const BASE = (import.meta.env?.VITE_CONSOLE_API || '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      credentials: 'include',
      headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-console': '1' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    });
  } catch {
    throw new ApiError('Could not reach Console. Check your connection and refresh. If you just submitted a change, check its status before trying again.', 0);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  if (!res.ok) {
    const fallback =
      res.status === 401 ? 'You have been signed out. Sign in again.'
        : res.status === 403 ? 'Your role in the Console does not allow this. Ask an owner.'
          : res.status === 409 ? 'Someone else changed this first. Reload the page and try again.'
            : res.status === 429 ? 'Too many tries. Wait a minute and try again.'
              : `The Console server could not do that (error ${res.status}). Try again; if it keeps happening, tell engineering.`;
    const error = new ApiError(data?.error || fallback, res.status, data?.code);
    if (data?.code === 'CODE_WAIT' && Number.isInteger(data.retryAfter) && data.retryAfter > 0) error.retryAfter = data.retryAfter;
    throw error;
  }
  return data;
}

export const signInUrl = `${BASE}/api/auth/github`;
export const clorSignInUrl = `${BASE}/api/auth/clor`;
/* Both need a code entered in the last five minutes; the API sends the browser back with ?signin=code-first otherwise. */
export const connectGithubUrl = `${BASE}/api/auth/github?connect=1`;
export const linkClorUrl = `${BASE}/api/auth/clor?link=1`;

const reviewedPull = ({ headSha, base, baseSha }) => ({ headSha, base, baseSha });

export const api = {
  me: () => call('GET', '/me'),
  signInOptions: () => call('GET', '/auth/options'),
  passwordSignIn: (email, password) => call('POST', '/auth/password', { email, password }),
  passwordSetup: (email, code, password) => call('POST', '/auth/password/setup', { email, code, password }),
  signOut: () => call('POST', '/auth/sign-out'),
  setupAuthenticator: () => call('POST', '/two-factor/setup'),
  enableAuthenticator: (code) => call('POST', '/two-factor/enable', { code }),
  stepUp: (code) => call('POST', '/step-up', { code }),
  overview: () => call('GET', '/overview'),
  control: () => call('GET', '/control'),
  platformChecks: () => call('GET', '/platform-checks'),
  explore: () => call('GET', '/explore'),
  exploreRepository: (revision = 'main') => call('GET', `/explore/repository?${new URLSearchParams({ revision })}`),
  exploreFile: (path, revision) => call('GET', `/explore/file?${new URLSearchParams({ path, revision })}`),
  incidents: () => call('GET', '/monitoring/incidents'),
  supportReport: (handover, incidentId) => call('POST', '/monitoring/support-report', { handover, incidentId }),
  findRequest: (id, window) => call('POST', '/monitoring/request-lookup', { id, window }),
  attachRequest: (incidentId, evidence) => call('POST', `/monitoring/incidents/${incidentId}/requests`, { evidence }),
  trackIncident: (alarmId, detectedAt) => call('POST', '/monitoring/incidents', { alarmId, detectedAt }),
  confirmContact: (id, reviewedEvents, minutes) => call('POST', `/monitoring/incidents/${id}/contact`, { reviewedEvents, minutes }),
  advanceIncident: (id, step, note, reviewedTickets) => call('PATCH', `/monitoring/incidents/${id}`, { step, note, reviewedTickets }),
  releases: () => call('GET', '/releases'),
  recordReleaseCheck: (body) => call('POST', '/releases/evidence', body),
  releaseHealth: () => call('GET', '/releases/health'),
  explainRelease: () => call('POST', '/releases/health/explain'),
  integrations: () => call('GET', '/integrations'),
  notifications: () => call('GET', '/notifications'),
  runSteps: (id) => call('GET', `/releases/runs/${id}`),
  runTests: () => call('POST', '/releases/tests'),
  stage: () => call('POST', '/releases/stage'),
  release: (reason) => call('POST', '/releases/go', { reason }),
  approve: (id, environments) => call('POST', `/releases/runs/${id}/approve`, { environments }),
  rollback: (revision, reason) => call('POST', '/releases/rollback', { revision, reason }),
  pulls: () => call('GET', '/pulls'),
  pullFullTests: (p) => call('POST', `/pulls/${p.number}/full-tests`, reviewedPull(p)),
  pullMerge: (p) => call('POST', `/pulls/${p.number}/merge`, reviewedPull(p)),
  pullClose: (p, reason) => call('POST', `/pulls/${p.number}/close`, { ...reviewedPull(p), reason }),
  audit: (q = {}) => call('GET', `/audit?${new URLSearchParams(q)}`),
  members: () => call('GET', '/members'),
  addMember: (m) => call('POST', '/members', m),
  changeMember: (id, m) => call('PATCH', `/members/${id}`, m),
};
