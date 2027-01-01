// In dev, Vite proxies `/api` to the backend (see vite.config.js).
// Use a relative default to avoid CORS/mixed-content issues that often show up as "Failed to fetch".
// Exported so callers that must bypass apiFetch — a file download, where the
// response is CSV rather than JSON — still hit the same origin.
export const API_BASE = import.meta.env?.VITE_API_BASE || '/api';

import { getAccessToken as getToken, setAccessToken, refreshSession } from './accessToken';

function endSession(message) {
  setAccessToken('');
  const err = new Error(message || 'Your session has expired. Please sign in again.');
  err.status = 401;
  err.sessionExpired = true;
  window.dispatchEvent(new CustomEvent('auth:session-expired'));
  return err;
}

function getOrgId() {
  return String(localStorage.getItem('activeOrgId') || '').trim();
}

function getBranchId() {
  return String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
}

function getWarehouseId() {
  return String(localStorage.getItem('activeWarehouseId') || '').trim();
}

/**
 * What to tell someone when the reply is not JSON.
 *
 * A failure that never reaches the server comes back as somebody else's error
 * page — Cloudflare's, a proxy's — and the first 300 characters of it used to
 * be handed to the user as the message. Trying to save a purchase order and
 * being shown `<!doctype html> <!--[if lt IE 7]>` says nothing about the order
 * and nothing about what to do next.
 *
 * The page body is still logged for whoever is debugging; it is just not the
 * thing on screen.
 */
function describeHttpFailure(status, text, method = 'GET') {
  const raw = String(text || '').trim();
  const isHtml = /^\s*<(!doctype|html|head|body)/i.test(raw);

  if (isHtml || !raw) {
    if (raw) console.error(`Non-JSON ${status} response from the API:`, raw.slice(0, 500));
    if (status === 502 || status === 503 || status === 504) {
      return `The server could not be reached (${status}). It may be restarting — try again in a moment.`;
    }
    if (status >= 500) return method === 'GET'
      ? `The server could not load this data (${status}). Please retry.`
      : `The server could not complete that (${status}). Nothing was saved.`;
    return `Request failed (${status}).`;
  }

  return raw.slice(0, 300);
}

export async function apiFetch(
  path,
  {
    method = 'GET',
    body,
    headers,
    skipBranchHeader = false,
    skipWarehouseHeader = false,
    /*
     * For the routes a customer follows rather than a user calls.
     *
     * A shared invoice link is opened by somebody with no account here, and the
     * one thing that must not happen is a stale session in that browser turning
     * a public request into an authenticated one against a company they are
     * not in.
     */
    skipAuth = false,
    isRetry = false,
    transientRetryCount = 0,
  } = {}
) {
  let token = skipAuth ? '' : getToken();
  // A new app host shares the refresh cookie but has no local bearer token.
  // /auth/me requires a bearer, so avoid a guaranteed 401 before restoring.
  if (path === '/auth/me' && method === 'GET' && !skipAuth && !isRetry && !token && !new Headers(headers).has('authorization')) {
    token = await refreshSession(API_BASE);
    if (!token) throw endSession();
    isRetry = true;
  }
  const orgId = getOrgId();
  const branchId = getBranchId();
  const warehouseId = getWarehouseId();

  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      // The refresh cookie is scoped to /api/auth; including credentials is
      // what lets refresh and logout see it at all.
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(!skipAuth && orgId ? { 'x-org-id': orgId } : {}),
        ...(!skipAuth && !skipBranchHeader && branchId ? { 'x-branch-id': branchId } : {}),
        ...(!skipAuth && !skipWarehouseHeader && warehouseId ? { 'x-warehouse-id': warehouseId } : {}),
        ...(headers || {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    // Reads are safe to repeat. During local startup the web server can become
    // ready a moment before the API/SQLite connection; one brief retry avoids
    // turning that harmless race into a persistent dashboard error banner.
    if (method === 'GET' && transientRetryCount < 2) {
      await new Promise((resolve) => setTimeout(resolve, transientRetryCount === 0 ? 250 : 750));
      return apiFetch(path, {
        method, body, headers, skipBranchHeader, skipWarehouseHeader, skipAuth, isRetry,
        transientRetryCount: transientRetryCount + 1,
      });
    }
    /* What a person can act on: their connection, and the fact that the
       work is not lost. The environment variable that used to be named here
       means nothing to whoever is looking at the screen — and this string is
       shown to them, not logged. The cause carries the technical detail. */
    const err = new Error('Could not reach the server. Check your connection — anything you have entered is still here.');
    err.cause = e;
    throw err;
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (res.status === 401 && !skipAuth && !isRetry) {
    // The access token is short-lived by design. Try one silent refresh before
    // treating this as a sign-out.
    const refreshed = await refreshSession(API_BASE);
    if (refreshed) {
      return apiFetch(path, { method, body, headers, skipBranchHeader, skipWarehouseHeader, skipAuth, isRetry: true, transientRetryCount });
    }
    throw endSession(data?.error);
  }

  if (res.status === 401 && !skipAuth) {
    throw endSession(data?.error);
  }

  if (!res.ok) {
    if (method === 'GET' && transientRetryCount < 2 && [500, 502, 503, 504].includes(res.status)) {
      await new Promise((resolve) => setTimeout(resolve, transientRetryCount === 0 ? 250 : 750));
      return apiFetch(path, {
        method, body, headers, skipBranchHeader, skipWarehouseHeader, skipAuth, isRetry,
        transientRetryCount: transientRetryCount + 1,
      });
    }
    const err = new Error(data?.error || describeHttpFailure(res.status, text, method));
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}
