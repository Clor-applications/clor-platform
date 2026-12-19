import { dateWords } from '@ui/utils/dates';

// A calculated or reviewed run still needs work. Confirmed stages use the
// positive tone. Draft and cancelled runs use the ordinary neutral tone.
const TONES = {
  CALCULATED: 'info',
  REVIEW: 'info',
  APPROVED: 'pos',
  LOCKED: 'pos',
  PAID: 'pos',
  POSTED: 'pos',
};

export const payRunStatusTone = (status) => TONES[status] || 'neutral';

export function payRunDateText(run) {
  if (run.status === 'CANCELLED') return 'Cancelled';
  if (run.payment?.paidCount) {
    const date = run.payment.lastPaymentDate;
    if (run.payment.unpaidCount) return date ? `Partly paid · last payment ${dateWords(date)}` : 'Partly paid';
    return date ? `Paid on ${dateWords(date)}` : 'Paid';
  }
  return run.payrollDate ? `Scheduled for ${dateWords(run.payrollDate)}` : 'No payment date';
}
