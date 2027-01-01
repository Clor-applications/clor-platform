import { getAccessToken } from './accessToken';
import { API_BASE, apiFetch } from './http';

const base = () => {
  const orgId = String(localStorage.getItem('activeOrgId') || '').trim();
  if (!orgId) throw new Error('Select a company first.');
  return `/orgs/${encodeURIComponent(orgId)}/attachments`;
};

export const listAttachments = (target) => apiFetch(`${base()}?${new URLSearchParams(target)}`, { skipWarehouseHeader: true });
export const addAttachment = (body) => apiFetch(base(), { method: 'POST', body, skipWarehouseHeader: true });
export const removeAttachment = (id) => apiFetch(`${base()}/${encodeURIComponent(id)}`, { method: 'DELETE', skipWarehouseHeader: true });

export async function downloadAttachment(attachment) {
  const path = `${base()}/${encodeURIComponent(attachment.id)}/file`;
  const request = () => fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${getAccessToken() || ''}`,
      'x-org-id': localStorage.getItem('activeOrgId') || '',
      'x-branch-id': localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '',
    },
  });
  let response = await request();
  if (response.status === 401) {
    await apiFetch(`${base()}?${new URLSearchParams({ entityType: attachment.entityType, entityId: attachment.entityId, branchId: attachment.branchId })}`, { skipWarehouseHeader: true });
    response = await request();
  }
  if (!response.ok) throw new Error(`Could not download ${attachment.name} (${response.status}).`);
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = attachment.name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
