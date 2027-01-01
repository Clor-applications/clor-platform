import { apiFetch } from '@platform/http';

/**
 * Admin center → Company setups (start-from-setup plan, U5 and U6). Setups and
 * client starts belong to the caller's own account, so no company headers go.
 */
const opts = { skipBranchHeader: true, skipWarehouseHeader: true };

export const listSetups = () => apiFetch('/accounts/setups', opts);
export const saveSetup = (body) => apiFetch('/accounts/setups', { method: 'POST', body, ...opts });
export const renameSetup = (id, name) => apiFetch(`/accounts/setups/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name }, ...opts });
export const deleteSetup = (id) => apiFetch(`/accounts/setups/${encodeURIComponent(id)}`, { method: 'DELETE', ...opts });

export const startClient = (setupId, body) => apiFetch(`/accounts/setups/${encodeURIComponent(setupId)}/start`, { method: 'POST', body, ...opts });
export const listClientStarts = () => apiFetch('/accounts/client-starts', opts);
export const resendClientStart = (id) => apiFetch(`/accounts/client-starts/${encodeURIComponent(id)}/resend`, { method: 'POST', body: {}, ...opts });
export const cancelClientStart = (id) => apiFetch(`/accounts/client-starts/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {}, ...opts });

/* The client's side, from the emailed link: public, the token is the key. */
export const previewClientStart = (token) => apiFetch('/company-starts/preview', { method: 'POST', body: { token }, skipAuth: true });
export const acceptClientStartNew = (token, fullName, password) => apiFetch('/company-starts/accept', { method: 'POST', body: { token, fullName, password }, skipAuth: true });
export const acceptClientStartSignedIn = (token) => apiFetch('/company-starts/accept-signed-in', { method: 'POST', body: { token }, skipAuth: true });

export const getFirmDirectory = () => apiFetch('/account/ca-workspace');
