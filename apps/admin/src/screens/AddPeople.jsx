import React, { useState } from 'react';
import { PermissionButton } from '@ui/permissions/ActionGuard';
import { notify } from '@ui/components/ui/notify';
import { useInvitationForm } from './useInvitationForm';
import { useCompanyUserForms } from './companyUserForms';
import { WsDrawer, askDiscard } from './wsKit';

const NO_DIRECTORY = [];

export default function AddPeople({ tenant, companies, canInvite, onClose, onAdded }) {
  const [method, setMethod] = useState(canInvite ? 'invite' : 'password');
  const inviting = method === 'invite';

  const invitation = useInvitationForm({
    tenant, companies, open: inviting, close: onClose,
    onSent: (message) => {
      notify.success(message);
      onAdded();
      onClose();
    },
  });
  const company = useCompanyUserForms(tenant?.id, {
    directory: NO_DIRECTORY,
    allowStaffLogin: true,
    createOnOpen: !canInvite,
    onCancel: onClose,
    onChanged: () => {
      onClose();
      return onAdded();
    },
  });

  const dirty = inviting ? invitation.dirty : company.panelDirty;
  const busy = inviting ? invitation.busy : company.busy;
  const methodLocked = busy || company.hasCreatedUser;
  const changeMethod = async (next) => {
    if (next === method || methodLocked || !(await askDiscard(dirty))) return;
    if (next === 'password') company.openCreate('username');
    else company.close();
    setMethod(next);
  };

  return (
    <WsDrawer
      open
      title="Add people"
      description={inviting ? 'They choose their own password. The invitation link expires in 7 days.' : 'Give the person their sign-in details and temporary password.'}
      onClose={() => {
        onClose();
        if (company.hasCreatedUser) onAdded();
      }}
      dirty={Boolean(dirty)}
      busy={busy}
      widthClass="ws-member-drawer w-[min(30rem,100vw)]"
      actions={inviting ? invitation.actions : company.drawer.actions}
    >
      {canInvite ? (
        <div className="ws-tabs" role="group" aria-label="How to add this person">
          <button type="button" className="ws-tab" aria-pressed={inviting} disabled={methodLocked} onClick={() => changeMethod('invite')}>Invite by email</button>
          <PermissionButton permission="SETTINGS::Users::CREATE" className="ws-tab" aria-pressed={!inviting} disabled={methodLocked} onClick={() => changeMethod('password')}>Create with a password</PermissionButton>
        </div>
      ) : null}
      <div className="mt-4">{inviting ? invitation.body : company.drawer.body}</div>
    </WsDrawer>
  );
}
