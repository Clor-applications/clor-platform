/**
 * Why the note was raised.
 *
 * Not decoration: GSTR-1 reports credit notes in the CDNR table and the return
 * carries the reason, so a note without one is a note somebody has to classify
 * again at filing time. The codes are the ones the portal accepts.
 */
export const CREDIT_NOTE_REASONS = [
  { code: '01', label: 'Sales Return' },
  { code: '02', label: 'Post-sale discount' },
  { code: '03', label: 'Deficiency in service' },
  { code: '04', label: 'Correction in invoice' },
  { code: '05', label: 'Change in place of supply' },
  { code: '06', label: 'Finalisation of provisional assessment' },
  { code: '07', label: 'Others' },
];
