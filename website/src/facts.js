/*
 * Facts the site states in more than one place: the Integrations and Security
 * pages (pages/Pages.jsx) show them, and the chat answers from them
 * (chat/assistant.js). Plain data, so both read the same words.
 */
import { SITE } from './site.js';

/** [name, what it does, the product it belongs to or null]. */
export const INTEGRATIONS = [
  ['Biometric and face readers', 'ZKTeco and eSSL over their cloud push protocol, Hikvision and Matrix readers, and others through the on-site connector.', 'attendance'],
  ['Tally', 'Keep Tally in step while you move, through the on-site connector, and import masters and opening balances.', 'books'],
  ['HR tools', 'Send punches to greytHR, Keka or Zoho People, and bring employees across from them.', 'attendance'],
  ['Single sign-on', 'Sign in with your company’s identity provider over SAML or OpenID Connect.', null],
  ['Directory sync (SCIM)', 'Add, change and remove users from your identity provider automatically.', null],
  ['API and webhooks', 'Read employees and attendance, send punches, and get told when things happen, with keys you create and can revoke.', 'attendance'],
  ['UPI payment links', 'A link on each invoice that your customer pays by UPI; the payment is recorded against the invoice.', 'books'],
  ['GST e-invoice and e-way bill', 'Generate the IRN and e-way bill from the invoice itself.', 'books'],
];

/** [heading, what CLOR does]. */
export const SECURITY = [
  ['Each company kept apart', 'Every company’s records carry its identity, and the database itself refuses a query that does not name the company it is for. A mistake in one screen cannot show one company another’s data.'],
  ['Sign-in', 'Passwords stored only as strong hashes, lockout after repeated failures, authenticator apps, and single sign-on with your own identity provider.'],
  ['A second check for what matters most', 'Closing a company, opening payroll figures and changing bank details can need a fresh authenticator code or a second person’s approval.'],
  ['Who did what', 'Changes to records, roles and access are written to an audit trail in plain words, with who made them and when.'],
  ['Keys and tokens', 'API keys and connector tokens are stored only as hashes, can be paused, rotated or revoked, and expire.'],
  ['Where it runs', `${SITE.hosting}, served through Cloudflare.`],
  ['Your data is yours', 'Export a company’s data at any time. Closing a company gives a notice period before anything is deleted.'],
];

/** How an accountant works in a client's books (the accounting firms page). */
export const FIRM_STEPS = [
  ['Accept the invitation', 'Your client opens Access → Invitations in Admin Centre, selects a role and invites your email address. For a fixed engagement, they can set an end date under Outside access.'],
  ['Open the right company', 'Choose the client from your company menu. Review their invoices, bills and tax records inside their own workspace.'],
  ['Keep a clear audit trail', 'Changes carry your name in the client’s audit trail. The client can adjust permissions or end the engagement at any time.'],
];
export const FIRM_PLANNED = 'A dedicated firm account, client-approved engagements and staff assignments are in development. Today, each accountant works through individual client invitations.';
