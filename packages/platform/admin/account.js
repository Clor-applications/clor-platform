import { apiFetch } from '@platform/http';

/** Workspace → the account itself (W-1): the caller's account role, its members, role changes. */
const opts = { skipWarehouseHeader: true };

export const getAccountMe = () => apiFetch('/account/me', opts);
export const listAccountMembers = () => apiFetch('/account/members', opts);
export const setAccountRole = (userId, role, stepUpToken) =>
  apiFetch(`/account/members/${encodeURIComponent(userId)}/role`, {
    method: 'PUT',
    body: { role },
    ...(stepUpToken ? { headers: { 'x-step-up': stepUpToken } } : {}),
    ...opts,
  });

/* W-3: invitations, from the account's side. */
export const listInvitations = ({ view, email, q, page, pageSize } = {}) => {
  const filters = new URLSearchParams(Object.entries({ view, email, q, page, pageSize }).filter(([, value]) => value != null && value !== ''));
  return apiFetch('/account/invitations' + (filters.size ? '?' + filters : ''), opts);
};
export const createInvitation = (body) => apiFetch('/account/invitations', { method: 'POST', body, ...opts });
export const resendInvitation = (id, reviewedSendCount) => apiFetch(`/account/invitations/${encodeURIComponent(id)}/resend`, { method: 'POST', body: { reviewedSendCount }, ...opts });
export const revokeInvitation = (id, reviewedSendCount) => apiFetch(`/account/invitations/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: { reviewedSendCount }, ...opts });

/* W-3: the invited person's side, before they belong to any company (no company headers). */
export const previewInvitation = (token) => apiFetch('/invitations/preview', { method: 'POST', body: { token }, skipAuth: true });
export const acceptInvitationNew = (token, fullName, password) => apiFetch('/invitations/accept', { method: 'POST', body: { token, fullName, password }, skipAuth: true });
export const acceptInvitationSignedIn = (token) => apiFetch('/invitations/accept-signed-in', { method: 'POST', body: { token }, skipCompanyHeaders: true });

/* W-4: the account's people. */
export const memberDirectory = () => apiFetch('/account/members/directory', opts);
export const accountPeople = ({ download = false } = {}) => apiFetch(download ? '/account/people?download=1' : '/account/people', opts);
export const memberAccess = (userId) => apiFetch(`/account/members/${encodeURIComponent(userId)}/access`, opts);
export const suspendMember = (userId) => apiFetch(`/account/members/${encodeURIComponent(userId)}/suspend`, { method: 'POST', body: {}, ...opts });
export const reinstateMember = (userId) => apiFetch(`/account/members/${encodeURIComponent(userId)}/reinstate`, { method: 'POST', body: {}, ...opts });
export const removeMemberFromCompany = (userId, orgId) =>
  apiFetch(`/account/members/${encodeURIComponent(userId)}/companies/${encodeURIComponent(orgId)}`, { method: 'DELETE', ...opts });

/* W-7.2: the account's own audit. */
export const accountAudit = (filters = {}) => {
  const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
  return apiFetch(`/account/audit${q.toString() ? `?${q}` : ''}`, opts);
};
export const signOutMember = (userId) => apiFetch(`/account/members/${encodeURIComponent(userId)}/sign-out`, { method: 'POST', body: {}, ...opts });

/* W-7.3: the account's own name. */
export const renameAccount = (name) => apiFetch('/account', { method: 'PATCH', body: { name }, ...opts });

/* Help and support (Ops plan P1): this person's tickets to CLOR, or the whole account's for owners and admins. */
export const listTickets = async (filters = {}) => {
  const page = await apiFetch('/support/tickets/search', { ...opts, method: 'POST', body: filters });
  if (!Array.isArray(page?.tickets) || page.page !== (filters.page ?? 0) || page.pageSize !== (filters.pageSize ?? 25)
    || !Number.isSafeInteger(page.total) || page.total < 0 || typeof page.wholeAccount !== 'boolean'
    || !['OPEN', 'WAITING', 'SOLVED', 'CLOSED'].every(k => Number.isSafeInteger(page.counts?.[k]) && page.counts[k] >= 0)) {
    throw new Error('Could not confirm the ticket list.');
  }
  return page;
};
const screenshotPath = id => `/support/tickets/${encodeURIComponent(id)}/screenshot`;
export const getTicketScreenshot = id => apiFetch(screenshotPath(id), { skipWarehouseHeader: true });
export const removeTicketScreenshot = id => apiFetch(screenshotPath(id), { method: 'DELETE', skipWarehouseHeader: true });
export const getTicket = (id) => apiFetch(`/support/tickets/${encodeURIComponent(id)}`, { skipWarehouseHeader: true }).then((r) => r?.ticket);
export const openTicket = (body) => apiFetch('/support/tickets', { method: 'POST', body, skipWarehouseHeader: true }).then((r) => r?.ticket);
export const replyTicket = (id, body, receipt) => apiFetch(`/support/tickets/${encodeURIComponent(id)}/reply`, { method: 'POST', body: { body, ...receipt }, skipWarehouseHeader: true })
  .then(r => r?.replayed ? { ...r.ticket, replayed: true } : r?.ticket);
export const ticketSharing = (id, body) => apiFetch(`/support/tickets/${encodeURIComponent(id)}/engineering-consent`, { method: 'POST', body, skipWarehouseHeader: true }).then(r => r.ticket);
export const ticketCheck = (id, body) => apiFetch(`/support/tickets/${encodeURIComponent(id)}/check`, { method: 'POST', body, skipWarehouseHeader: true })
  .then(r => r?.replayed ? { ...r.ticket, replayed: true } : r?.ticket);
export const ticketSolved = (id, reviewedAt) => apiFetch(`/support/tickets/${encodeURIComponent(id)}/solved`, { method: 'POST', body: { reviewedAt }, skipWarehouseHeader: true }).then((r) => r?.ticket);
