// A pending link can exist before an email leaves CLOR. The account count
// includes other companies, so only the current grant can advance setup.
export function invitationCheck(tenantId, { pendingHere, pendingDeliveryHere, invitations } = {}) {
  const rows = (invitations || []).filter(i => i.status === 'PENDING'
    && (i.grants || i.companies || []).some(grant => grant.orgId === tenantId));
  const pending = pendingHere ?? rows.length > 0;
  if (!pending) return { pending: false };
  const counts = pendingDeliveryHere || (rows.length ? {
    stopped: rows.filter(i => i.delivery === 'stopped').length,
    waiting: rows.filter(i => i.delivery === 'waiting').length,
    sent: rows.filter(i => i.delivery === 'sent').length,
    unknown: rows.filter(i => !['sent', 'waiting', 'stopped'].includes(i.delivery)).length,
  } : null);
  const params = { status: pendingDeliveryHere ? 'DELIVERY' : 'PENDING' };
  if (counts?.stopped) return {
    pending, params, tone: 'warn',
    title: counts.stopped === 1 ? '1 invitation email stopped' : counts.stopped + ' invitation emails stopped',
    text: 'Check the address and ask Support to check delivery before resending.',
  };
  if (counts?.unknown) return {
    pending, params, title: 'Delivery unconfirmed for ' + counts.unknown + (counts.unknown === 1 ? ' invitation' : ' invitations'),
    text: 'Check with the recipient before requesting another link.',
  };
  if (counts?.waiting) return {
    pending, params, title: counts.waiting === 1 ? '1 invitation email queued' : counts.waiting + ' invitation emails queued',
    text: 'Wait for delivery. Refresh invitations before taking any further action.',
  };
  if (counts?.sent) return { pending, sent: true };
  return { pending, params: { status: 'PENDING' }, title: 'Email status unconfirmed', text: 'Check the latest email status in Invitations before sending again.' };
}
