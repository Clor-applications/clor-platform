// Delivery and cancellation must recognise the same payment requests.
// Receipts and credit notes do not ask customers to pay.
export const ASKING_TEMPLATES = [
  'billing.invoice_issued', 'billing.invoice_reminder', 'billing.invoice_overdue',
  'billing.renewal_invoice', 'billing.payment_failed',
];
