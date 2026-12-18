export const ROLES = [
  ['MEMBER', 'Member', 'Access comes from company roles.'],
  ['ADMIN', 'Administrator', 'Adds companies and invites people.'],
  ['BILLING_ADMIN', 'Billing admin', 'Can see the account, its plan and billing.'],
];

export const ROLE_LABEL = Object.fromEntries(ROLES.map(([k, l]) => [k, l]));
