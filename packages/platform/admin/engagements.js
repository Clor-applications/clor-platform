import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/** Client-approved engagements (server: routes/engagements.ts). */
const opts = { skipWarehouseHeader: true };
const client = () => `/orgs/${encodeURIComponent(orgId())}/engagements`;
const firm = () => `/orgs/${encodeURIComponent(orgId())}/firm-engagements`;
const post = (url, body = {}) => apiFetch(url, { method: 'POST', body, ...opts });
const id = (v) => encodeURIComponent(v);

/* The client company's side. */
export const listEngagements = () => apiFetch(client(), opts);
export const approveEngagement = (e) => post(`${client()}/${id(e)}/approve`);
export const declineEngagement = (e, reason) => post(`${client()}/${id(e)}/decline`, { reason });
export const endEngagement = (e, reason) => post(`${client()}/${id(e)}/end`, { reason });
export const removeEngagementPerson = (e, userId) => post(`${client()}/${id(e)}/people/${id(userId)}/remove`);
export const decideEngagementChange = (e, changeId, approve) => post(`${client()}/${id(e)}/changes/${id(changeId)}/${approve ? 'approve' : 'decline'}`);

/* The CA firm's side, from its own company. */
export const listFirmEngagements = () => apiFetch(firm(), opts);
export const requestEngagement = (body) => post(firm(), body);
export const changeEngagementTeam = (e, body) => post(`${firm()}/${id(e)}/team`, body);
export const renewEngagement = (e, endsAt) => post(`${firm()}/${id(e)}/renew`, { endsAt });
