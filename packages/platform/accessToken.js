// A reload must prove the session again using the API's HttpOnly cookie.
// The marker only tells the public landing page to attempt that check.
const marker = 'clor.session';
let bearer = '';
let version = 0;

export const getAccessToken = () => bearer;

export function setAccessToken(value) {
  bearer = String(value || '').trim();
  version++;
  try {
    localStorage.removeItem('token');
    localStorage.removeItem('refreshToken');
    if (bearer) localStorage.setItem(marker, '1');
    else localStorage.removeItem(marker);
  } catch {
    // Storage can be disabled. This page can still use its in-memory token.
  }
}

export function hasSessionHint() {
  try {
    // Discard old web credentials without using them as proof of identity.
    const legacy = Boolean(localStorage.getItem('token'));
    localStorage.removeItem('token');
    localStorage.removeItem('refreshToken');
    if (legacy) localStorage.setItem(marker, '1');
    return Boolean(bearer || legacy || localStorage.getItem(marker));
  } catch {
    return Boolean(bearer);
  }
}

if (typeof window !== 'undefined') {
  hasSessionHint();
  window.addEventListener('storage', (event) => {
    if ((event.key !== marker && event.key !== null) || event.newValue !== null || event.storageArea !== localStorage) return;
    bearer = '';
    version++;
    window.dispatchEvent(new CustomEvent('auth:session-expired'));
  });
}

// One rotation per page. Another tab may rotate the same cookie first, in
// which case the API returns 409 while the browser receives the winning cookie.
let pending;
export async function refreshSession(apiBase) {
  const started = version;
  if (pending?.version === started) return pending.promise;
  const run = async () => {
    let token;
    try {
      for (const wait of [0, 150, 400, 1000]) {
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
        if (version !== started) break;
        const response = await fetch(`${apiBase}/auth/refresh`, { method: 'POST', credentials: 'include' });
        if (response.status === 409) continue;
        if (response.ok) token = (await response.json())?.token;
        break;
      }
    } catch {
      // The caller handles a failed restore.
    }
    // An old request must neither revive a signed-out tab nor clear a new login.
    if (version !== started) throw new DOMException('Session changed', 'AbortError');
    if (!token) return null;
    setAccessToken(token);
    return bearer;
  };
  const promise = run().finally(() => {
    if (pending?.promise === promise) pending = undefined;
  });
  pending = { version: started, promise };
  return promise;
}
