import { useEffect, useState } from 'react';
import { listAttachments } from '../api/attachments';
import { pendingAttachmentFiles } from './pendingAttachments';

export function emitAttachmentChange(target, count, draftKey = '') {
  window.dispatchEvent(new CustomEvent('attachments:changed', { detail: {
    orgId: String(localStorage.getItem('activeOrgId') || ''),
    entityType: target.entityType, entityId: String(target.entityId || ''),
    draftKey, count,
  } }));
}

export default function useAttachmentStatus(target, draftKey = '') {
  const [count, setCount] = useState(0);
  const entityType = target?.entityType;
  const entityId = String(target?.entityId || '');
  const branchId = String(target?.branchId || '');
  const orgId = String(localStorage.getItem('activeOrgId') || '').trim();
  useEffect(() => {
    let alive = true;
    let changed = false;
    setCount(draftKey && !entityId ? pendingAttachmentFiles(draftKey).length : 0);
    if (orgId && entityType && entityId && branchId) {
      listAttachments({ entityType, entityId, branchId })
        .then((result) => { if (alive && !changed) setCount(result.attachments?.length || 0); })
        .catch(() => {});
    }
    const onChange = (event) => {
      const detail = event.detail || {};
      if (detail.orgId !== orgId || detail.entityType !== entityType) return;
      if (entityId ? detail.entityId === entityId : detail.draftKey === draftKey) {
        changed = true;
        setCount(detail.count || 0);
      }
    };
    window.addEventListener('attachments:changed', onChange);
    return () => { alive = false; window.removeEventListener('attachments:changed', onChange); };
  }, [orgId, entityType, entityId, branchId, draftKey]);
  return count;
}
