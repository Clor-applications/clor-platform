import { clientHelpHref, clientMatches, clientQuestions, helpWords, staffLogin } from './clientQuestions';

const guide = 'Platform guides';
const troubleshoot = 'Troubleshooting';

export const knowledgeArticles = [
  ...clientQuestions.map(question => ({
    id: question.id, title: question.title, category: troubleshoot, area: question.team,
    summary: (question.id.startsWith('staff-') ? 'Staff help · ' : 'Client call · ') + question.label, keywords: question.workspace, question,
    steps: [['Check first', question.first], ['Who can help', question.contact]],
    verify: question.verify, links: [['Find Ops shortcuts', clientHelpHref(question)]],
    related: [question.relatedGuide || 'ops-portal', 'admin-centre'],
  })),
  {
    id: 'find-a-request', category: troubleshoot, area: 'Console', title: 'Find what happened to a request',
    summary: 'Use the request ID shown with a CLOR error to identify the failed operation.',
    keywords: 'logs cloudwatch HTTP 400 401 403 404 500 error API failed screen reference',
    steps: [
      ['Capture the reference', 'Note the app, screen, time and time zone, expected result, and the request ID shown with the error.'],
      ['Search the request', 'Engineers and owners can paste the ID into Find request in Monitoring & fixes. Choose the range that covers the failure. If several operations match, select the one with the right time and result.'],
      ['Record the evidence', 'Attach the matching operation to an open incident. Include what you expected to happen in the issue report. The release appears when the logs identify it.'],
    ],
    verify: 'Repeat the same workflow with test data. Check the result on screen and record the reference from any new error.',
    links: [['Find request', '/monitoring'], ['See app maps', '/explore']], related: ['outage', 'books-save'],
  },
  {
    id: 'sign-in', category: troubleshoot, area: 'Access', title: 'Can’t sign in to Console',
    summary: 'Check the Console address, staff account, and authenticator step.',
    keywords: 'login password MFA 2FA OTP GitHub browser identity redirects ops',
    steps: [
      ['Start at the Console', 'Open console.clor.in. Sign in with CLOR can send you to Ops to confirm your staff identity, then return you to Console.'],
      ['Check the account', 'Use the CLOR or GitHub account your Console owner added. Ask the owner to check your membership if the sign-in succeeds but Console denies access.'],
      ['Complete the authenticator step', 'Use the current code for CLOR Console. If the device or authenticator is unavailable, ask a Console owner to help recover access.'],
    ],
    verify: 'You land back on console.clor.in and can open the Overview for your role.',
    links: [['Your sign-in settings', '/sign-in']], related: ['admin-centre', 'ops-portal'],
  },
  {
    id: 'outage', category: troubleshoot, area: 'Platform', title: 'An app is down or responding slowly',
    summary: 'Check the app, shared API, and CloudWatch alarms before choosing a fix.',
    keywords: 'outage downtime slow latency unreachable API server EC2 database RDS alarm CloudWatch',
    steps: [
      ['Confirm the scope', 'Open Platform control → Check health. Record which apps are affected and whether the shared API and database checks are reporting a problem.'],
      ['Open the relevant incident', 'Check Monitoring & fixes for a firing alarm. Track it if there is no open incident. Capture the start time and attach a matching request if you have one.'],
      ['Check what changed', 'Compare the start time with Releases. If a change looks related, record the release and ask the incident owner to review the evidence before changing production.'],
    ],
    verify: 'Check that the affected screen responds, then use Check recovery and close on the incident so the latest alarm reading is recorded.',
    links: [['Check platform health', '/control?task=health'], ['Open cloud alerts', '/monitoring'], ['See releases', '/releases']], related: ['find-a-request', 'release-failure', 'architecture'],
  },
  {
    id: 'books-save', category: troubleshoot, area: 'Books', title: 'A Books invoice won’t save',
    summary: 'Work out whether the issue affects a particular invoice, user, or company.',
    keywords: 'sales transaction invoice posting GST permission 403 draft document error',
    steps: [
      ['Check scope and access', 'Confirm the selected company and whether the person can create or edit invoices. Record which invoice action failed and the on-screen message.'],
      ['Look up the failed operation', 'Capture the request ID and time. Search for it in Monitoring & fixes and identify whether creating or updating the invoice failed. Attach the result when there is an open incident.'],
      ['Recreate safely', 'Use a test company and a sample invoice. Record the steps that produce the same error. If the screen lost its response, check whether the original invoice already exists before trying the save again.'],
    ],
    verify: 'The sample invoice saves once, appears in the invoice list, and can be reopened.',
    links: [['Find request', '/monitoring'], ['Open the Books map', '/explore?app=books']], related: ['books', 'find-a-request'],
  },
  {
    id: 'missing-punch', category: troubleshoot, area: 'Attendance', title: 'An attendance punch is missing',
    summary: 'Check the employee, date, punch source, and attendance record before making a correction.',
    keywords: 'clock-in biometric device reader kiosk check-in shift time timesheet missing sync',
    steps: [
      ['Locate the employee and work date', 'Confirm the company, employee, shift, time zone, and whether the punch came from a reader, the employee portal, or a phone.'],
      ['Compare the source and processed record', 'Check whether the punch source recorded it and whether Attendance shows it against the correct work date. For a reader, check its last contact and employee mapping.'],
      ['Use the correction workflow', 'If a correction is needed, follow the company’s attendance request and approval steps. Record the original time and source for the reviewer.'],
    ],
    verify: 'The employee’s attendance day and relevant timesheet show the expected punch after processing or approval.',
    links: [['Open the Attendance map', '/explore?app=attendance']], related: ['attendance', 'people'],
  },
  {
    id: 'release-failure', category: troubleshoot, area: 'Releases', title: 'A test, staging run, or release failed',
    summary: 'Find the first failed step and verify the same change before publishing.',
    keywords: 'deployment build CI GitHub Actions rollback smoke tests failed red staging approval',
    steps: [
      ['Identify the change', 'In Releases, compare the commit being checked with the current production revision. Open the run and record its first failed step and error summary.'],
      ['Verify the candidate', 'After correcting the failure, run the checks for the same candidate and test the affected workflow in staging.'],
      ['Review before publishing', 'Use the release approval step. If a live release caused an incident, compare its start time with the incident and have the owner review the available recovery options.'],
    ],
    verify: 'The required checks pass, the expected revision is serving, and the affected workflow is healthy.',
    links: [['Open Releases', '/releases'], ['Open release guide', '/control?task=release']], related: ['outage', 'engineering-console'],
  },
  {
    id: 'architecture', category: guide, area: 'Platform', title: 'How the CLOR platform fits together',
    summary: 'Follow a request from the browser through the shared API to an app’s data.',
    keywords: 'architecture backend frontend database RDS EC2 AWS Cloudflare diagram Graphify APIs folders',
    steps: [
      ['Start at the app', 'Explore shows the customer apps and staff portals. Select a product to see its screens and main workflows.'],
      ['Follow the request', 'The browser calls the shared API. The backend applies the company’s access and business rules, then reads or writes the data used by that workflow.'],
      ['Trace the parts', 'Graphify connects screens, backend routes, and data. Pages and files opens supported project files inside Console for engineers who need more detail.'],
    ],
    links: [['Open Explore', '/explore'], ['Open Graphify', '/explore?view=graphify'], ['Open pages and files', '/explore?view=repository']], related: ['engineering-console', 'find-a-request'],
  },
  {
    id: 'people', category: guide, area: 'People', title: 'People and leave',
    summary: 'How employee records, leave requests, and approvals connect.',
    keywords: 'HR employee manager leave balance approval My Leave people',
    steps: [
      ['Employee records', 'HR maintains employee records and reporting relationships in People. Check that the employee belongs to the selected company.'],
      ['Leave request', 'A person requests leave through the available self-service workflow. The app applies the company’s leave rules and routes approvals as configured.'],
      ['Result', 'Review the request status and the employee’s balance in the leave views.'],
    ],
    links: [['Open the People map', '/explore?app=people'], ['Follow a leave request', '/explore?view=guide']], related: ['attendance', 'payroll'],
  },
  {
    id: 'attendance', category: guide, area: 'Attendance', title: 'Attendance and work time',
    summary: 'Follow a punch from its source into the employee’s attendance record.',
    keywords: 'shifts punches hours device reader timesheets ESS clock-in',
    steps: [
      ['Capture time', 'Attendance accepts punches through the sources configured for the company.'],
      ['Apply time rules', 'The backend associates the punch with an employee and work date, then applies the shift and attendance rules.'],
      ['Review attendance', 'Use attendance records and timesheets to review the result. If a punch is missing, trace the source before opening a correction.'],
    ],
    links: [['Open the Attendance map', '/explore?app=attendance']], related: ['missing-punch', 'people'],
  },
  {
    id: 'payroll', category: guide, area: 'Payroll', title: 'Payroll runs and accounting handoff',
    summary: 'Follow pay setup, run inputs, results, and the connection to Books.',
    keywords: 'salary wages pay runs payslips accounting handoff Books inputs',
    steps: [
      ['Check setup and inputs', 'Confirm the company, pay period, employee pay setup, and inputs that belong to that pay run.'],
      ['Review the calculation', 'Review the run results and discrepancies before finalizing the run. Use the approved workflow for correcting inputs.'],
      ['Check the accounting handoff', 'Where the company uses the Payroll-to-Books connection, check the handoff status and confirm the accounting entries in the correct company and period.'],
    ],
    links: [['Open the Payroll map', '/explore?app=payroll']], related: ['people', 'books'],
  },
  {
    id: 'books', category: guide, area: 'Books', title: 'Books and accounting records',
    summary: 'Where invoices, bills, inventory, and accounting reports fit.',
    keywords: 'ledger journal stock customer supplier sales purchase invoices accounts GST',
    steps: [
      ['Choose the company and period', 'Books work starts in the company whose invoices, bills, stock, and reports you want to manage.'],
      ['Open the source transaction', 'Use the invoice, bill, or stock record to understand the transaction and what the user intended.'],
      ['Check the result', 'Review the linked accounting or inventory result in the correct period. If a save failed, use the request ID to identify the operation.'],
    ],
    links: [['Open the Books map', '/explore?app=books']], related: ['books-save', 'payroll'],
  },
  {
    id: 'admin-centre', category: guide, area: 'Admin Centre', title: 'Company setup and access',
    summary: 'Where company administrators manage users, roles, and app access.',
    keywords: 'organization subscription admin invite permission 403 role missing app company',
    steps: [
      ['Confirm the company', 'Check the company selected in the app. Membership and permissions can differ by company.'],
      ['Review access', 'In Admin Centre, check whether the person is active in that company and whether their role and the company’s app access cover the requested workflow.'],
      ['Verify with the affected role', 'Have the person reopen the app and check the specific screen or action they need.'],
    ],
    links: [['Open the Admin Centre map', '/explore?app=admin']], related: ['ops-portal', 'sign-in'],
  },
  {
    id: 'ops-portal', category: guide, area: 'Ops Portal', title: 'Customer support in Ops',
    summary: 'Find the customer context and hand an engineering issue to Console.',
    keywords: 'staff support ticket customer operations account service jobs',
    steps: [
      ['Start with the customer context', 'Use the staff tools in Ops to locate the account or support ticket and understand who is affected.'],
      ['Capture a reference', 'Keep the report focused on the failing action, timing, expected result, and request ID.'],
      ['Hand off the technical issue', 'Use Console to check platform health, look up the request, and track the relevant cloud incident.'],
    ],
    links: [['Open the Ops map', '/explore?app=ops'], ['Find operations shortcuts', '/control?task=operations']], related: ['find-a-request', 'admin-centre'],
  },
  {
    id: 'engineering-console', category: guide, area: 'Console', title: 'Operate and release from Console',
    summary: 'Know where to start for alarms, incidents, platform maps, and production releases.',
    keywords: 'operations dashboard owner engineer viewer deployment code browsers graph knowledge',
    steps: [
      ['Check health', 'Use Platform control for app and API health. Monitoring & fixes shows CloudWatch alarms and the incidents the team is tracking.'],
      ['Investigate and verify', 'Open an incident, attach relevant requests, and record the fix being tried. Use the recovery check to confirm the alarm is normal before closing.'],
      ['Publish a change', 'Use Releases for verification, staging, and owner approval. Explore links the product screens with their implementation.'],
    ],
    links: [['Open Platform control', '/control'], ['Open Monitoring & fixes', '/monitoring'], ['Open Releases', '/releases']], related: ['architecture', 'release-failure'],
  },
];

export function suggestedGuides(query) {
  const calls = clientMatches(query);
  if (!calls.length && staffLogin.test(helpWords(query))) return ['sign-in'];
  return calls.map(q => q.id);
}

export const knowledgeHref = (id) => `/knowledge${id ? `?${new URLSearchParams({ guide: id })}` : ''}`;

export function incidentGuide(alarmId, evidence = []) {
  const id = evidence.some(({ request }) => /Books invoice/.test(request?.operation)) ? 'books-save'
    : alarmId === 'clor-api-errors' ? 'find-a-request' : 'outage';
  return knowledgeArticles.find((article) => article.id === id);
}
