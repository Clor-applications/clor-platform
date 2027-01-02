import { z } from 'zod';

export const isMobile = (value: string) => /^[0-9]{10}$/.test(value);
export const mobileField = z.string().refine(value => value === '' || isMobile(value),
  'Enter exactly 10 digits for the mobile number.').nullish();
export const emailField = z.string().trim().max(200).email('Enter a valid email address.')
  .refine(value => !value.split('@').pop()?.split('.').some(label => label.endsWith('-') || label.length > 63),
    'Enter a valid email address.').or(z.literal('')).nullish();
