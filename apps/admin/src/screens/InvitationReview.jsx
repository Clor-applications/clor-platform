import React, { useEffect, useRef, useState } from 'react';
import Modal from '@ui/components/ui/Modal';
import { dayTimeText } from '@ui/utils/errorWords';
import { resendInvitation } from '@platform/admin/account';
import { invitationDeliveryLabel } from '@platform/admin/invitationDelivery';
import { ROLE_LABEL } from './invitationRoles';

const ready = r => Number.isSafeInteger(r.sendCount) && r.sendCount > 0;

export default function InvitationReview({ rows, onClose, onFinish }) {
  const [selected, setSelected] = useState(() => new Set(rows.filter(ready).map(r => r.id)));
  const [progress, setProgress] = useState('');
  const running = useRef(false);
  const cancel = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const chosen = rows.filter(r => selected.has(r.id));
  const send = async () => {
    if (running.current || !chosen.length) return;
    running.current = true;
    const sent = [], problems = [];
    let completed = 0;
    for (const r of chosen) {
      if (!active.current || cancel.current) break;
      setProgress('Sending ' + (completed + 1) + ' of ' + chosen.length + '…');
      completed++;
      try {
        const result = await resendInvitation(r.id, r.sendCount);
        const fresh = result?.invitation;
        if (fresh?.id !== r.id || fresh.sendCount !== r.sendCount + 1) throw new Error();
        if (fresh.delivery === 'sent') sent.push(r.email);
        else problems.push(r.email + ' · ' + invitationDeliveryLabel(fresh.delivery));
      } catch (e) {
        const known = [400, 401, 403, 404, 409].includes(e?.status);
        problems.push(r.email + ' · ' + (known
          ? e.status === 409 ? 'The invitation or access changed. Review the latest details with an administrator.'
            : 'Request refused. Check the address and your permissions.'
          : 'Result unknown. Check the latest time and delivery status before trying again.'));
        if (!known || e.status === 401 || e.status === 403) break;
      }
    }
    if (active.current) onFinish({ sent, problems, skipped: chosen.length - completed });
  };
  return <Modal title="Review invitations" maxWidthClass="max-w-[560px]" onClose={onClose} busy={!!progress}
    footer={<div className="flex flex-wrap justify-end gap-2">
      {progress ? <>
        <span role="status">{progress}</span>
        {chosen.length > 1 && <button type="button" className="ws-btn ws-btn--quiet" onClick={() => {
          cancel.current = true;
          setProgress('Finishing the current email…');
        }}>Stop after this email</button>}
      </> : <>
        <button type="button" className="ws-btn ws-btn--quiet" onClick={onClose}>Cancel</button>
        <button type="button" className="ws-btn ws-btn--primary" disabled={!chosen.length} onClick={send}>
          Send {chosen.length} new {chosen.length === 1 ? 'link' : 'links'}
        </button>
      </>}
    </div>}>
    <div className="ws-invite-review grid gap-3 text-sm" style={{ overflowWrap: 'anywhere' }}>
      <p>Each selected person gets a new link for 7 days. Their previous link stops working. Roles and company access stay the same.</p>
      {rows.some(r => !ready(r)) && <p role="alert">Some details are missing. Close and refresh Invitations to check those addresses.</p>}
      {rows.map(r => <label key={r.id} className="flex items-start gap-3 border-t py-3">
        <input type="checkbox" className="mt-1" checked={selected.has(r.id)} disabled={!!progress || !ready(r)}
          aria-label={'Send to ' + r.email} onChange={e => {
            const next = new Set(selected);
            if (e.target.checked) next.add(r.id);
            else next.delete(r.id);
            setSelected(next);
          }} />
        <span className="grid min-w-0 gap-1">
          <strong>{r.email}</strong>
          <span>{ROLE_LABEL[r.accountRole] || 'Check role'} · {r.companyNames || 'Check companies'}</span>
          <span>{r.status === 'EXPIRED' ? 'Expired' : 'Waiting to join'}{r.lastSentAt ? ' · Last request ' + dayTimeText(r.lastSentAt) + ' IST' : ''}</span>
          <span>{invitationDeliveryLabel(r.delivery)}</span>
        </span>
      </label>)}
    </div>
  </Modal>;
}
