/** Reviewed against this commit. Repository browsing has its own, current GitHub revision. */
export const guideRevision = '3bcaa6e0fb4d371f0898e64316ca7bbb26d82331';

const source = (path: string, line?: number) => ({ path, line, kind: path.split('/').at(-1)?.includes('.') ? 'file' : 'folder' });
const layer = (name: string, detail: string, path: string) => ({ name, detail, source: source(path) });

export const exploreGuide = {
  guideRevision,
  products: [
    {
      id: 'people', name: 'People', purpose: 'Employee records, organisation structure, leave, and HR workflows.',
      layers: [
        layer('People screens', 'Employees and HR teams work in the People app. My Leave uses a screen shared with Attendance.', 'apps/people/src/screens.js'),
        layer('People and leave APIs', 'The backend loads employee records and runs company rules for workflows such as leave.', 'server/src/routes/people.ts'),
        layer('People database', 'Stores employees, leave, attendance records, and related HR data.', 'server/prisma/people/schema.prisma'),
      ],
    },
    {
      id: 'attendance', name: 'Attendance', purpose: 'Clock-ins, shifts, timesheets, and employee self-service.',
      layers: [
        layer('Attendance screens', 'Employees and managers view punches, working time, and shifts.', 'apps/attendance/src/screens.js'),
        layer('Attendance API', 'Processes time and shift requests and looks up the relevant employee and workplace.', 'server/src/routes/attendance.ts'),
        layer('People database', 'Stores punches, shifts, and time records alongside employee records.', 'server/prisma/people/schema.prisma'),
      ],
    },
    {
      id: 'payroll', name: 'Payroll', purpose: 'Pay setup, payroll runs, payslips, and accounting handoff.',
      layers: [
        layer('Payroll screens', 'Payroll teams configure pay, open pay runs, and review results.', 'apps/payroll/src/screens.js'),
        layer('Payroll services', 'Calculate and manage pay from setup and available inputs.', 'server/src/services/payroll'),
        layer('Payroll database', 'Stores payroll profiles, pay structures, runs, and employee results.', 'server/prisma/payroll/schema.prisma'),
      ],
    },
    {
      id: 'books', name: 'Books', purpose: 'Invoices, bills, inventory, and financial reporting.',
      layers: [
        layer('Books screens', 'Users record and review sales, purchases, stock, and accounts.', 'apps/accounting/src'),
        layer('Accounting backend', 'Handles accounting requests, applies business rules, and writes accounting records.', 'server/src/app.ts'),
        layer('Books database', 'Stores invoices, ledger entries, inventory, and other accounting records.', 'server/prisma/schema.prisma'),
      ],
    },
    {
      id: 'admin', name: 'Admin Centre', purpose: 'Company setup, users, roles, and access to CLOR products.',
      layers: [
        layer('Admin screens', 'Company administrators manage their workspace and access.', 'apps/admin/src/screens.jsx'),
        layer('Platform API', 'Routes account, workspace, and role changes through the central API.', 'server/src/app.ts'),
        layer('Platform database', 'Stores accounts, organisations, permissions, and subscription records.', 'server/prisma/platform/schema.prisma'),
      ],
    },
    {
      id: 'ops', name: 'Ops Portal', purpose: 'CLOR staff manage customer support and day-to-day platform operations.',
      layers: [
        layer('Ops screens', 'Staff use customer, ticket, billing, and support workflows.', 'packages/ops'),
        layer('Operations API', 'Serves staff workflows with permissions for each operation.', 'server/src/app.ts'),
        layer('Platform database', 'Stores customer accounts and operational records used across the workspace.', 'server/prisma/platform/schema.prisma'),
      ],
    },
    {
      id: 'console', name: 'Engineering Console', purpose: 'CLOR staff review platform health, code changes, and releases.',
      layers: [
        layer('Console screens', 'Staff use Overview and Releases, review pull requests, and manage Console access.', 'console/web/src/App.jsx'),
        layer('Console API', 'Reads GitHub and cloud information and handles authorised engineering actions.', 'console/api/src/app.ts'),
        layer('Console database', 'Records Console members and audit events.', 'console/api/migrations/001_init.sql'),
      ],
    },
  ],
  leave: [
    { title: 'Open My Leave in People', detail: 'People opens the shared My Leave screen from Attendance. The employee picks a leave type and dates and can review the request before sending it.', source: source('apps/attendance/src/screens/MyLeave.jsx', 406) },
    { title: 'Send the request to CLOR', detail: 'The screen submits the form through the Attendance API client using the active company. CLOR checks that the signed-in user can create their own leave request.', source: source('apps/attendance/src/api/attendance.js', 104) },
    { title: 'Check the company’s leave rules', detail: 'The backend resolves the employee, validates the request, and checks policy, dates, available balance, and overlapping requests.', source: source('server/src/routes/leave.ts', 1252) },
    { title: 'Save the request and decide who reviews it', detail: 'The People database stores the request and status. It can be approved under the leave rules or wait for an approver, depending on company policy.', source: source('server/prisma/people/schema.prisma', 964) },
    { title: 'Show the result in My Leave', detail: 'My Leave reports the outcome and reloads the request list. Employees can return to the screen to see the latest status.', source: source('apps/attendance/src/screens/MyLeave.jsx', 429) },
    { title: 'See how CLOR tests this journey', detail: 'The employee leave browser tests show how CLOR verifies the flow in a test environment.', source: source('e2e/tests/employee-leave.spec.ts') },
  ],
  endpoints: [
    { product: 'People / Attendance', name: 'List my leave', method: 'GET', path: '/api/orgs/:orgId/attendance/me/leave', permission: 'Signed-in employee with permission to view their own leave', result: 'Leave types, balances, and requests for the selected year.', source: source('server/src/routes/leave.ts', 3770) },
    { product: 'People / Attendance', name: 'Preview a leave request', method: 'POST', path: '/api/orgs/:orgId/attendance/me/leave/preview', permission: 'Signed-in employee with permission to request leave', result: 'Proposed dates and any problems CLOR found before saving.', source: source('server/src/routes/leave.ts', 2883) },
    { product: 'People / Attendance', name: 'Submit a leave request', method: 'POST', path: '/api/orgs/:orgId/attendance/me/leave', permission: 'Signed-in employee with permission to request leave', result: 'The saved request or an explanation of why it could not be saved.', example: { request: { days: 1, leaveTypeName: 'Casual leave', status: 'PENDING' } }, source: source('server/src/routes/leave.ts', 3825) },
    { product: 'People / Attendance', name: 'Approve a leave request', method: 'POST', path: '/api/orgs/:orgId/attendance/leave/requests/:id/approve', permission: 'An authorised leave approver for the request', result: 'The decision and the updated request status.', source: source('server/src/routes/leave.ts', 2027) },
  ],
  stores: [
    layer('Platform', 'Accounts, companies, permissions, subscriptions, and platform activity.', 'server/prisma/platform/schema.prisma'),
    layer('People', 'Employee records, time, leave, and HR workflows.', 'server/prisma/people/schema.prisma'),
    layer('Payroll', 'Pay configuration, payroll runs, and employee pay results.', 'server/prisma/payroll/schema.prisma'),
    layer('Books', 'Invoices, ledger, bank transactions, and inventory.', 'server/prisma/schema.prisma'),
    layer('Engineering Console', 'Console memberships and engineering audit history.', 'console/api/migrations/001_init.sql'),
  ],
  leaveModels: [
    { name: 'Employee', reference: 'Employee ID', source: source('server/prisma/people/schema.prisma', 36) },
    { name: 'Leave request', reference: 'Dates, status, and review history', source: source('server/prisma/people/schema.prisma', 964) },
    { name: 'Leave type', reference: 'Leave type ID', source: source('server/prisma/people/schema.prisma', 754) },
  ],
  assets: [
    layer('Website brand library', 'CLOR logos, favicon, and product sharing images.', 'website/public/brand'),
    layer('Shared CLOR mark', 'The CLOR mark component used in product and Console screens.', 'packages/ui/src/components/brand/ClorMark.jsx'),
    layer('Console images', 'Console icon and staff sign-in illustrations.', 'console/web/public'),
    layer('Cloudflare web delivery', 'How the Console forwards requests to its backend.', 'console/web/functions/api/[[path]].js'),
    layer('AWS deployment', 'EC2, PostgreSQL on RDS, backups, CloudWatch, and release instructions.', 'deploy/aws/README.md'),
    layer('Background jobs', 'The API wakes recurring work and registers background jobs at startup.', 'server/src/index.ts'),
    layer('Pipeline definitions', 'Build, test, release, and rollback workflows.', '.github/workflows'),
  ],
};

// Publish paths only. Sensitive configuration and hidden working files stay out of the catalogue.
export function visibleRepoPath(path: string) {
  const parts = path.split('/');
  return parts.every((part, index) => part.length > 0 && (part[0] !== '.' || (index === 0 && part === '.github')))
    && !/\.(?:pem|p12|pfx|key|env|jks|keystore)$/i.test(path)
    && !parts.some((part) => /^(?:credentials|secrets?|id_rsa|id_ed25519)(?:[._-]|$)/i.test(part));
}
