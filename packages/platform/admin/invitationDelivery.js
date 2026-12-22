// Shared by Admin Centre and Ops. Provider handoff cannot prove inbox receipt.
export function invitationDeliveryLabel(delivery) {
  switch (delivery) {
    case 'sent': return 'Sent to the email service';
    case 'waiting': return 'Delivery pending. Check again before resending.';
    case 'stopped': return 'Email stopped. Check the address and ask Support to check delivery.';
    default: return 'Delivery unconfirmed. Check with the recipient.';
  }
}
