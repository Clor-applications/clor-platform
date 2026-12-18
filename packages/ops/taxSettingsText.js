import { GST_STATE_BY_CODE } from '@ui/utils/gst';

/**
 * The tax change in words, old against new, and where it applies, for the confirm before saving.
 * The server works GST out again when a draft is issued (billing/invoices.ts issueInvoice), so drafts
 * take the new settings too; invoices already issued keep theirs. Null when nothing changed.
 */
export function taxChangeWords(before, after) {
  const stateName = (c) => (c ? GST_STATE_BY_CODE[c] || c : 'none');
  const show = (v) => (v === '' || v == null ? 'none' : String(v));
  const changes = [];
  if (Boolean(before.registered) !== Boolean(after.registered)) changes.push(`GST registered: ${before.registered ? 'yes' : 'no'} → ${after.registered ? 'yes' : 'no'}`);
  if (Number(before.ratePercent) !== Number(after.ratePercent)) changes.push(`Rate: ${before.ratePercent}% → ${after.ratePercent}%`);
  if (show(before.gstin) !== show(after.gstin)) changes.push(`GSTIN: ${show(before.gstin)} → ${show(after.gstin)}`);
  if (show(before.legalName) !== show(after.legalName)) changes.push(`Legal name: ${show(before.legalName)} → ${show(after.legalName)}`);
  if (show(before.state) !== show(after.state)) changes.push(`State: ${stateName(before.state)} → ${stateName(after.state)}`);
  if (show(before.sac) !== show(after.sac)) changes.push(`SAC code: ${show(before.sac)} → ${show(after.sac)}`);
  if (!changes.length) return null;
  const effect = after.registered
    ? `From now on every quote and every invoice issued adds GST at ${after.ratePercent}%, drafts included: their tax is worked out again when they are issued.`
    : 'From now on no quote or invoice carries GST, drafts included: their tax is worked out again when they are issued.';
  return { changes, message: `${changes.join('. ')}. ${effect} Invoices already issued keep the GST they were issued with.` };
}
