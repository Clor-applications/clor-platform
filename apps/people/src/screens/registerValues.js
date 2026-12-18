import { formatDate } from '@ui/components/ui/DatePicker';

/* The server sends the register as stored (MALE, 2023-12-31); the page says it as it is read (Female, 31 Dec 2023). The CSV keeps the stored form. */
const GENDER_WORD = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other', NON_BINARY: 'Non-binary', PREFER_NOT_TO_SAY: 'Not said' };

export const showRegisterValue = (v) => {
  const s = v == null ? '' : String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return formatDate(s);
  if (GENDER_WORD[s]) return GENDER_WORD[s];
  return s;
};
