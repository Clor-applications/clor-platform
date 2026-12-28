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

// A browser can change its session in another tab. Bind protected calls to
// what this tab displayed and retire the entire view on a definitive refusal.
// STEP_UP, CONNECT_GITHUB and per-action ROLE refusals stay on their own forms.
let activeView;
const interruptions = new Set(['SIGN_IN', 'SIGN_IN_CODE', 'NOT_A_MEMBER', 'ENROL', 'ACCOUNT_CHANGED', 'ROLE_CHANGED']);

export function watchConsoleAccess(me, onStop) {
  const view = { member: me.id, role: me.role, enrolled: me.authenticator, needsCode: me.needsCode, onStop, stopped: false };
  activeView = view;
  return () => {
    if (activeView === view) activeView = undefined;
  };
}

function interrupt(view, code) {
  if (!view || view !== activeView || view.stopped) return;
  view.stopped = true;
  view.onStop(code);
}

async function call(method, path, body, signal) {
  const view = activeView;
  const leaving = path === '/auth/sign-out';
  if (view?.stopped && !leaving) throw new ApiError('Check your Console access before continuing.', 409);
  const headers = method === 'GET' ? {} : { 'content-type': 'application/json', 'x-console': '1' };
  if (view?.member) headers['x-console-view'] = view.member + ':' + view.role;
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      credentials: 'include',
      signal,
      headers,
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
  if (view && !leaving && (view !== activeView || view.stopped)) {
    throw new ApiError('This page is no longer current. Check the latest result before repeating a change.', 409);
  }
  if (!res.ok) {
    if ([401, 403, 409].includes(res.status) && interruptions.has(data?.code)) interrupt(view, data.code);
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
  // Also recognise a changed account during a rolling service update.
  if (view?.member && path === '/me' && data?.id) {
    const change = data.id !== view.member ? 'ACCOUNT_CHANGED'
      : data.role !== view.role ? 'ROLE_CHANGED'
        : view.enrolled && !data.authenticator ? 'ENROL'
          : !view.needsCode && data.needsCode ? 'SIGN_IN_CODE' : null;
    if (change) {
      interrupt(view, change);
      throw new ApiError('Check your Console access before continuing.', 409, change);
    }
  }
  return data;
}

export const signInUrl = `${BASE}/api/auth/github`;
export const clorSignInUrl = `${BASE}/api/auth/clor`;
/* Both need a code entered in the last five minutes; the API sends the browser back with ?signin=code-first otherwise. */
export const connectGithubUrl = `${BASE}/api/auth/github?connect=1`;
export const linkClorUrl = `${BASE}/api/auth/clor?link=1`;

const reviewedPull = ({ headSha, base, baseSha }) => ({ headSha, base, baseSha });

// A stalled sign-in request must leave a way to check the outcome.
// Aborting the wait does not undo a change the service already received.
function signInRequest(method, path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  return call(method, path, body, controller.signal).finally(() => clearTimeout(timer));
}

// A lost response can follow a successful dispatch. Never resend on a timeout,
// or treat an empty response from a proxy as a successful release.
async function releaseCommand(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const result = await call('POST', '/releases/' + path, body, controller.signal);
    if (result?.ok === true) return result;
  } catch (error) {
    if (error.status === 409 && !error.code) error.code = 'REVIEW_CHANGED';
    if (error.status > 0 && error.status < 500) throw error;
  } finally {
    clearTimeout(timer);
  }
  throw new ApiError('We could not confirm the request. Do not send it again. Ask the release owner to check GitHub Actions for the version and time, then check Releases again.', 0, 'RELEASE_UNCONFIRMED');
}

export const api = {
  me: signal => call('GET', '/me', undefined, signal),
  signInOptions: () => signInRequest('GET', '/auth/options'),
  passwordSignIn: (email, password) => signInRequest('POST', '/auth/password', { email, password }),
  passwordSetup: (email, code, password) => signInRequest('POST', '/auth/password/setup', { email, code, password }),
  signOut: () => signInRequest('POST', '/auth/sign-out'),
  setupAuthenticator: () => signInRequest('POST', '/two-factor/setup'),
  enableAuthenticator: (code) => signInRequest('POST', '/two-factor/enable', { code }),
  stepUp: (code) => signInRequest('POST', '/step-up', { code }),
  overview: () => call('GET', '/overview'),
  control: () => call('GET', '/control'),
  platformChecks: () => call('GET', '/platform-checks'),
  explore: () => call('GET', '/explore'),
  exploreRepository: (revision = 'main') => call('GET', `/explore/repository?${new URLSearchParams({ revision })}`),
  exploreFile: (path, revision) => call('GET', `/explore/file?${new URLSearchParams({ path, revision })}`),
  duty: () => call('GET', '/monitoring/duty'),
  changeDuty: body => call('POST', '/monitoring/duty', body),
  incidents: () => call('GET', '/monitoring/incidents'),
  findTicket: code => call('POST', '/monitoring/ticket-lookup', { code }),
  supportReport: (handover, incidentId) => call('POST', '/monitoring/support-report', { handover, incidentId }),
  findRequest: (id, window) => call('POST', '/monitoring/request-lookup', { id, window }),
  attachRequest: (incidentId, evidence) => call('POST', `/monitoring/incidents/${incidentId}/requests`, { evidence }),
  trackIncident: (alarmId, detectedAt) => call('POST', '/monitoring/incidents', { alarmId, detectedAt }),
  confirmContact: (id, reviewedEvents, minutes) => call('POST', `/monitoring/incidents/${id}/contact`, { reviewedEvents, minutes }),
  advanceIncident: (id, step, note, reviewedTickets) => call('PATCH', `/monitoring/incidents/${id}`, { step, note, reviewedTickets }),
  releases: async ({ handover } = {}) => {
    const release = await call('GET', handover ? '/releases?handover=1' : '/releases');
    const proof = release?.evidence;
    if (!proof?.rows?.some(row => row.id === 'console')) return release;
    // The API sends this separately so older tabs can still render their known rows.
    const service = proof.consoleService?.id === 'consoleService' ? proof.consoleService : null;
    const rows = proof.rows.flatMap(row => row.id === 'console' ? [row, service || {
      id: 'consoleService', live: null, matched: false, status: 'UNKNOWN', hosts: [], history: [],
    }] : [row]);
    const status = !service && ['CHECK', 'CHECKED'].includes(proof.status) ? 'PARTIAL' : proof.status;
    return { ...release, evidence: { ...proof, rows, status } };
  },
  recordReleaseCheck: (body) => call('POST', '/releases/evidence', body),
  releaseHealth: () => call('GET', '/releases/health'),
  explainRelease: () => call('POST', '/releases/health/explain'),
  integrations: () => call('GET', '/integrations'),
  notifications: () => call('GET', '/notifications'),
  runSteps: (id) => call('GET', `/releases/runs/${id}`),
  runTests: sha => releaseCommand('tests', { sha }),
  stage: sha => releaseCommand('stage', { sha }),
  release: (reason, review) => releaseCommand('go', { reason, ...review }),
  approve: (id, environments) => releaseCommand(`runs/${id}/approve`, { environments }),
  rollback: (revision, reason, serving) => releaseCommand('rollback', { revision, reason, serving }),
  pulls: () => call('GET', '/pulls'),
  pullFullTests: (p) => call('POST', `/pulls/${p.number}/full-tests`, reviewedPull(p)),
  pullMerge: (p) => call('POST', `/pulls/${p.number}/merge`, reviewedPull(p)),
  pullClose: (p, reason) => call('POST', `/pulls/${p.number}/close`, { ...reviewedPull(p), reason }),
  audit: (q = {}) => call('GET', `/audit?${new URLSearchParams(q)}`),
  members: () => call('GET', '/members'),
  addMember: (m) => call('POST', '/members', m),
  changeMember: (id, m) => call('PATCH', `/members/${id}`, m),
};
