import { apiFetch, API_BASE } from '@platform/http';
import { branchId, requireOrgId as orgId } from '@platform/context';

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

/* ---- Shared documents ---- */

/** A file as data:<mime>;base64,… (the server proves the type from the bytes). */
const asDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('The file could not be read. Choose it again.'));
    r.readAsDataURL(file);
  });
/* Browsers often call a CSV application/vnd.ms-excel or nothing: name it for what it is. */
const withCsvType = (dataUrl, file) => (/\.csv$/i.test(file.name) ? dataUrl.replace(/^data:[^;]*;/, 'data:text/csv;') : dataUrl);

export async function shareEngagementDocument(e, docId, file) {
  const dataUrl = withCsvType(await asDataUrl(file), file);
  return post(`${client()}/${id(e)}/documents/${id(docId)}`, { file: dataUrl, fileName: file.name });
}

/**
 * Saves a shared file under its own name. apiFetch reads text and a file is
 * bytes, so this asks with the same headers itself (as Attendance's payroll
 * export does).
 */
async function saveFile(path, fallbackName) {
  let token = '';
  try { token = String(localStorage.getItem('token') || '').trim(); } catch { /* private window */ }
  const res = await fetch(`${API_BASE}${path}`, { credentials: 'include', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'x-org-id': orgId(), ...(branchId() ? { 'x-branch-id': branchId() } : {}) } });
  if (!res.ok) {
    let message = 'Could not download the file.';
    try { message = (await res.json())?.error || message; } catch { /* not JSON */ }
    throw Object.assign(new Error(message), { status: res.status });
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const downloadEngagementDocument = (e, docId, name) => saveFile(`${client()}/${id(e)}/documents/${id(docId)}`, name || 'document');
export const downloadFirmDocument = (e, docId, name) => saveFile(`${firm()}/${id(e)}/documents/${id(docId)}`, name || 'document');

/* The firm board (server: services/firmBoard.ts). */
export const getFirmBoard = () => apiFetch(`/orgs/${encodeURIComponent(orgId())}/firm-board`, opts);
export const remindClient = (e) => post(`${firm()}/${id(e)}/remind`);
