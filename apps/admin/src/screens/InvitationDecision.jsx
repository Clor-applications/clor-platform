import React, { useLayoutEffect, useRef } from 'react';
import { invitationDeliveryLabel } from '@platform/admin/invitationDelivery';
import { dayTimeText } from '@ui/utils/errorWords';
import { ROLE_LABEL } from './invitationRoles';

export default function InvitationDecision({ decision, tenant, roles, branches }) {
  const heading = useRef(null);
  useLayoutEffect(() => { heading.current.focus(); }, [decision]);
  const { record, payload, preview, mode, problem } = decision;
  const replacing = mode === 'replace';
  const open = ['PENDING', 'EXPIRED'].includes(record?.status);
  return <div className="grid gap-4 text-sm">
    <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">
      {replacing ? 'Review the existing invitation' : record ? 'Latest invitation' : 'Check before sending again'}
    </h3>
    <strong className="break-all">{payload.email}</strong>
    {problem && <p role="alert">{problem}</p>}
    {record && <>
      <div className="grid gap-1">
        <strong>{replacing ? 'Current access offered' : 'Access offered'} · {ROLE_LABEL[record.accountRole]}</strong>
        {(record.grants || []).map((grant, index) => {
          const company = record.companies?.find(c => c.orgId === grant.orgId);
          const here = tenant?.id === grant.orgId;
          const roleNames = (grant.roleIds || []).map(id => here && roles && roles.find(r => r.id === id)?.name);
          const places = (grant.branchIds || []).map(id => here && branches && branches.find(b => b.id === id));
          const scope = grant.roleScope === 'branches' ? 'Role limited to selected branches' : 'Role applies in any branch they can open';
          return <p key={index}>
            {company?.name || (here && tenant.name) || 'Company unavailable'} · {roleNames.length
              ? roleNames.map(name => name || 'Company role').join(', ') + ' · ' + scope : 'No starting app role'}
            {places.length > 0 && <span className="block">{places.every(Boolean)
              ? places.map(b => b.branchName || b.name || b.branchCode).join(', ')
              : places.length === 1 ? '1 branch' : places.length + ' branches'}</span>}
          </p>;
        })}
        <p>Last request {dayTimeText(record.lastSentAt)} IST</p>
        {open && <p>{record.status === 'EXPIRED' ? 'Link expired.' : invitationDeliveryLabel(record.delivery)}</p>}
      </div>
      {record.status === 'ACCEPTED' && <p>They have joined. Check their access in Members.</p>}
      {record.status === 'REVOKED' && <p>Invitation withdrawn. Check with the account owner before inviting again.</p>}
      {!replacing && open && <p>Check the role, company and time with the account owner. Use the newest link only. Checking here sends no email.</p>}
    </>}
    {replacing && <>
      <div className="grid gap-1"><strong>Proposed access</strong><p>{preview}</p></div>
      <p className="ws-notice">Replacing cancels the previous link and emails a new one valid for 7 days. Only the access shown under Proposed access will be offered.</p>
    </>}
  </div>;
}
