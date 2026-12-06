export const APP_FLOW_ROLES = ['screen', 'backend', 'database'];

export function graphifyHref(view = 'flows', values = {}) {
  return '/explore?' + new URLSearchParams({ view: 'graphify', graph: view, ...values });
}

export const featuredDocuments = [
  ['People', 'Leave policy and design decisions', 'docs/people/design-v1/TIME-LEAVE-DECISIONS.md'],
  ['Attendance', 'Attendance screens and navigation', 'docs/ui/ATTENDANCE_NAVIGATION.md'],
  ['Payroll / Books', 'Payroll and the accounting boundary', 'docs/PAYROLL-ARCHITECTURE.md'],
  ['Engineering', 'Engineering Console specification', 'docs/console/CONSOLE-SPEC.md'],
  ['Infrastructure', 'CLOR on AWS', 'deploy/aws/README.md'],
];

const step = (role, name, detail, path) => ({ role, name, detail, source: { path } });
const LEAVE_ROLES = ['screen', 'backend', 'backend', 'database', 'screen'];

export function platformDiagrams(data) {
  return [
    {
      id: 'leave',
      title: 'Submit a leave request',
      description: 'From the employee’s screen to their updated request status.',
      steps: data.leave.slice(0, 5).map(({ title, ...rest }, index) => ({ name: title, role: LEAVE_ROLES[index], ...rest })),
      walkthrough: 'guide',
    },
    {
      id: 'payroll',
      title: 'Post payroll to Books',
      description: 'Follow the handoff from time inputs to the accounting journal.',
      steps: [
        step('handoff', 'Attendance inputs', 'Approved time inputs can be made available to Payroll when the connection is enabled.', 'docs/people/research/ATTENDANCE-TO-PAYROLL-CUSTOMER-RESEARCH-2026-11-25.md'),
        step('backend', 'Payroll run', 'Payroll applies pay rules and produces the employee results in its own database.', 'server/prisma/payroll/schema.prisma'),
        step('handoff', 'Journal posting', 'Posting passes accounting totals to Books and records the journal reference in Payroll.', 'docs/PAYROLL-ARCHITECTURE.md'),
        step('database', 'Accounting journal', 'The resulting journal belongs to Books, where it is included in the accounts.', 'server/prisma/schema.prisma'),
      ],
    },
    {
      id: 'console',
      title: 'Open the Engineering Console',
      description: 'Follow a Console request from the web page to platform services.',
      steps: [
        step('screen', 'Console screen', 'The signed-in staff member opens a page at console.clor.in.', 'console/web/src/App.jsx'),
        step('handoff', 'Web delivery', 'Cloudflare forwards Console API requests to the Console server.', 'console/web/functions/api/[[path]].js'),
        step('backend', 'Console server', 'The server checks the member’s access and makes the requested platform reads.', 'console/api/src/app.ts'),
        step('database', 'Operational records', 'Console’s database stores membership and engineering audit history.', 'console/api/migrations/001_init.sql'),
      ],
    },
  ];
}

export const notebooks = [
  {
    id: 'leave',
    title: 'People leave',
    summary: 'Understand the employee request, company rules, and what an approver sees.',
    diagram: 'leave',
    chapters: [
      { title: 'Follow the employee', detail: 'Start in My Leave. Choose a leave type and dates, review the request, then follow how CLOR shows its status.', view: 'guide', label: 'Open the screen walkthrough' },
      { title: 'Read the policy decisions', detail: 'Check how balances, leave types and approvals are intended to work.', path: 'docs/people/design-v1/TIME-LEAVE-DECISIONS.md', label: 'Read leave policy' },
      { title: 'Find the saved request', detail: 'Open the People database structure and inspect the LeaveRequest table.', path: 'server/prisma/people/schema.prisma', line: 964, revision: 'guide', label: 'Open the LeaveRequest table' },
    ],
  },
  {
    id: 'payroll',
    title: 'Payroll to Books',
    summary: 'Trace how pay results become an entry in the accounts.',
    diagram: 'payroll',
    chapters: [
      { title: 'Find where pay is calculated', detail: 'Review the services that calculate and manage payroll runs.', path: 'server/src/services/payroll', label: 'Browse Payroll services' },
      { title: 'Understand what crosses between apps', detail: 'See why Payroll keeps employee pay details while Books owns the journal.', path: 'docs/PAYROLL-ARCHITECTURE.md', label: 'Read the accounting handoff guide' },
      { title: 'Find the posting record', detail: 'Look for PayrollPosting in the Payroll database structure. It records the link to the accounting entry.', path: 'server/prisma/payroll/schema.prisma', label: 'Open Payroll tables' },
    ],
  },
  {
    id: 'console',
    title: 'Console operations',
    summary: 'Find the operating instructions, live checks, and release history.',
    diagram: 'console',
    chapters: [
      { title: 'Read the deployment guide', detail: 'Review where CLOR runs and how releases and backups are managed on AWS.', path: 'deploy/aws/README.md', label: 'Read the AWS guide' },
      { title: 'Check service health', detail: 'Open Monitoring & fixes to see the latest Console health checks and available follow-up actions.', href: '/monitoring', label: 'Open Monitoring & fixes' },
      { title: 'Review release history', detail: 'Check the latest release, its progress, and available release actions.', href: '/releases', label: 'Open Releases' },
    ],
  },
];
