import { API_BASE } from '@platform/http';

// The device id is already public in the employee's session list. It only
// selects a session: proof is the HttpOnly cookie on the API host.
const KEY = 'clor.portal.session';
const LEGACY = 'clor.portal.token';
const native = () => Boolean(globalThis.Capacitor?.isNativePlatform?.()) ||
  location.protocol === 'capacitor:' || location.origin === 'https://localhost';
let sessionId = '';
let bearer = '';
let loaded = false;
let migration;
let revision = 0;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    sessionId = localStorage.getItem(KEY) || '';
    if (!sessionId) bearer = localStorage.getItem(LEGACY) || '';
    localStorage.removeItem(LEGACY);
  } catch { /* No storage: keep only this page's session. */ }
}

export function hasPortalSession() {
  load();
  return Boolean(sessionId || bearer);
}

export function rememberPortalSession(result) {
  loaded = true;
  revision++;
  const previous = sessionId;
  sessionId = result?.sessionId || '';
  // Old servers and native shells use bearer auth. Never persist that token.
  bearer = sessionId ? '' : result?.token || '';
  try {
    localStorage.removeItem(LEGACY);
    if (sessionId) localStorage.setItem(KEY, sessionId);
    else if (localStorage.getItem(KEY) === previous) localStorage.removeItem(KEY);
  } catch { /* Storage unavailable. */ }
}

// A different employee signing in on another tab must not silently switch
// the author of a partially completed form.
export function watchPortalSession(onEnd) {
  function changed(event) {
    if (event.key !== KEY && event.key !== null) return;
    if (event.storageArea !== localStorage || !sessionId || event.newValue === sessionId) return;
    revision++;
    sessionId = '';
    bearer = '';
    onEnd();
  }
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

// A browser applies Set-Cookie before JS can discard a stale response. Order
// sign-out and sign-in across tabs, or at least on this page on older browsers.
let pendingCookieChange;
function changeCookie(send) {
  if (navigator.locks?.request) return navigator.locks.request('clor.portal.cookie', send);
  const request = pendingCookieChange ? pendingCookieChange.then(send, send) : send();
  pendingCookieChange = request;
  return request.finally(() => {
    if (pendingCookieChange === request) pendingCookieChange = undefined;
  });
}

async function migrate(old) {
  const res = await changeCookie(() => fetch(`${API_BASE}/portal/session-cookie`, {
    method: 'POST', credentials: 'include',
    headers: { Authorization: `Bearer ${old}`, 'X-Portal-Session': 'migrate' },
  }));
  if (bearer !== old) throw new DOMException('Session changed', 'AbortError');
  // A rejected credential cannot be used for a second, possibly mutating request.
  // Keep compatibility with older API releases that do not have this endpoint.
  if (res.status === 401 || res.status === 403) {
    rememberPortalSession(null);
    return res;
  }
  if (!res.ok && res.status !== 404) throw new Error('Cannot restore employee session');
  if (res.ok) {
    const result = await res.json();
    if (bearer !== old) throw new DOMException('Session changed', 'AbortError');
    if (!result.sessionId) throw new Error('Missing employee session');
    rememberPortalSession(result);
  }
}

export async function portalFetch(path, options = {}) {
  load();
  const login = path === '/login' || path === '/activate';
  if (!login && bearer && !native() && path !== '/signout') {
    migration ??= migrate(bearer).finally(() => { migration = undefined; });
    const rejected = await migration;
    if (rejected) return rejected.clone();
  }
  const headers = { ...options.headers };
  if (login && !native()) headers['X-Portal-Session'] = 'start';
  else if (!login && sessionId) headers['X-Portal-Session'] = sessionId;
  else if (!login && bearer) headers.Authorization = `Bearer ${bearer}`;
  const started = revision;
  const send = () => fetch(`${API_BASE}/portal${path}`, { ...options, headers, credentials: 'include' });
  const changesCookie = !native() && (login || path === '/signout' || path === '/password');
  const response = await (changesCookie ? changeCookie(send) : send());
  // A request from the previous employee must not clear or update a new login.
  if (!login && path !== '/signout' && revision !== started) throw new DOMException('Session changed', 'AbortError');
  return response;
}
