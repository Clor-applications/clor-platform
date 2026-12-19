export const GUIDE_GROUPS = [
  {
    title: 'Attendance devices',
    text: 'Get punches from the reader at the gate into CLOR.',
    guides: [
      { slug: 'readers', title: 'Connecting readers', text: 'Set up biometric and face readers, and enrol employees on them.', for: ['attendance'] },
      { slug: 'connector', title: 'The on-site connector', text: 'Install the connector for readers on your network and for Tally.', for: ['attendance', 'books'] },
    ],
  },
  {
    title: 'Bringing your data',
    text: 'Move from what you use today, or keep it in step while you do.',
    guides: [
      { slug: 'tally', title: 'Payroll entries in Tally', text: 'Export a journal as XML or send it through the on-site connector.', for: ['payroll', 'books'] },
      { slug: 'hr-tools', title: 'HR tools', text: 'Connect greytHR, Keka or Zoho People.', for: ['attendance'] },
    ],
  },
  {
    title: 'Sign-in and users',
    text: 'Let your identity provider decide who gets in.',
    guides: [
      { slug: 'sso', title: 'Single sign-on', text: 'Sign in through Google Workspace, Microsoft Entra ID or another identity provider.', for: [] },
      { slug: 'scim', title: 'Directory sync (SCIM)', text: 'Keep users in step with your identity provider.', for: [] },
    ],
  },
];
