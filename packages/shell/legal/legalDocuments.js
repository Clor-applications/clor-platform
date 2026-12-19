import { PrivacyNotice, TermsOfService, StorageNotice, AccessibilityStatement } from './documents.jsx';

export const DOCUMENTS = {
  privacy: {
    title: 'Privacy notice',
    summary: 'What this service collects, why, who else sees it, how long it is kept, and your rights.',
    Body: PrivacyNotice,
  },
  terms: {
    title: 'Terms of service',
    summary: 'The agreement for using CLOR.',
    Body: TermsOfService,
  },
  cookies: {
    title: 'Cookies and browser storage',
    summary: 'Everything this site keeps in your browser, and why none of it needs a consent banner.',
    Body: StorageNotice,
  },
  accessibility: {
    title: 'Accessibility',
    summary: 'The standard we work to, what we know falls short, and how to tell us.',
    Body: AccessibilityStatement,
  },
};
