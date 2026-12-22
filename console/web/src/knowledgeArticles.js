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
    viewer: {
      summary: 'An error reference helps the engineer find out whether the last action went through.',
      steps: [
        ['Look at the error message', 'A request ID is a reference for one attempt. Only engineers and owners can look it up. If no reference appears, note the app, screen, time and time zone.'],
        ['Ask before repeating the action', 'Ask the engineer on duty to check the reference in Monitoring & fixes. Use the existing private case. Never paste the reference into article search.'],
      ],
      verify: 'Ask Support to confirm whether the change was saved. Wait for that answer before asking the client to try again.',
      note: 'Please check the failed action in the existing case. Did it go through, and what can the client safely do next?',
      links: [['Check existing incidents', '/monitoring']],
    },
    id: 'find-a-request', category: troubleshoot, area: 'Console', title: 'Find what happened to a request',
    summary: 'Use the request ID shown with a CLOR error to identify the failed operation.',
    keywords: 'logs cloudwatch HTTP 400 401 403 404 500 error API failed screen reference',
    steps: [
      ['Capture the reference', 'Note the app, screen, time and time zone, expected result, and the request ID shown with the error.'],
      ['Search the request', 'Engineers and owners can paste the ID into Find request in Monitoring & fixes. Choose the range that covers the failure. If several operations match, select the one with the right time and result.'],
      ['Record the evidence', 'Attach the matching operation to an open incident. Include what you expected to happen in the issue report. The release appears when the logs identify it.'],
    ],
    verify: 'Repeat the same workflow with test data. Check the result on screen and record the reference from any new error.',
    links: [['Find request', '/monitoring?focus=request'], ['See app maps', '/explore']], related: ['outage', 'books-save'],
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
    verify: 'You land back on console.clor.in and can open Daily overview.',
    links: [['Your sign-in settings', '/sign-in']], related: ['admin-centre', 'ops-portal'],
  },
  {
    viewer: {
      summary: 'People may be unable to open an app or save their work. A warning alone cannot tell you who is affected.',
      steps: [
        ['Check the affected task', 'Ask which screen failed and when. In Platform control, choose Check health. A page can open even when a task after sign-in fails. If a check is missing, the result is unknown.'],
        ['Find who is helping', 'Open Monitoring & fixes. Look for the matching warning and an incident, the team’s record of the problem. Check who is handling it and when the next update is due.'],
        ['Escalate if clients are blocked', 'Ask the engineer on duty now if several clients are blocked or a service check fails. If nobody responds, contact your shift lead. For one client, keep the same Support ticket.'],
      ],
      verify: 'A cleared warning is only one check. Ask Support to confirm the original task works before telling the client it is fixed. An engineer or owner closes the incident.',
      note: 'Please check the affected tasks and confirm who is handling the problem. When should Support expect the next update?',
      links: [['Check platform health', '/control?task=health'], ['Check existing incidents', '/monitoring']],
    },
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
    viewer: {
      summary: 'A lost reply can make a saved invoice look missing. Trying again could create two invoices.',
      steps: [
        ['Check for a saved invoice first', 'Ask the client to open the invoice list in the same company and period. If the invoice is there, reopen it and check the result. Do not ask them to create it again.'],
        ['If the result is unclear', 'Ask Support to check access and whether the invoice was created or updated. An engineer can check the error reference. Leave invoice details in Books.'],
      ],
      verify: 'The client can find and reopen the intended invoice once. If two appear, ask Support to investigate before anyone deletes or changes either one.',
      note: 'Please check whether the Books invoice was already saved. Confirm the result and advise on the next step before anyone retries.',
      links: [['Open the Books map', '/explore?app=books'], ['Check existing incidents', '/monitoring']],
    },
    id: 'books-save', category: troubleshoot, area: 'Books', title: 'A Books invoice won’t save',
    summary: 'Work out whether the issue affects a particular invoice, user, or company.',
    keywords: 'sales transaction invoice posting GST permission 403 draft document error',
    steps: [
      ['Check scope and access', 'Confirm the selected company and whether the person can create or edit invoices. Record which invoice action failed and the on-screen message.'],
      ['Look up the failed operation', 'Capture the request ID and time. Search for it in Monitoring & fixes and identify whether creating or updating the invoice failed. Attach the result when there is an open incident.'],
      ['Recreate safely', 'Use a test company and a sample invoice. Record the steps that produce the same error. If the screen lost its response, check whether the original invoice already exists before trying the save again.'],
    ],
    verify: 'The sample invoice saves once, appears in the invoice list, and can be reopened.',
    links: [['Find request', '/monitoring?focus=request'], ['Open the Books map', '/explore?app=books']], related: ['books', 'find-a-request'],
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
    viewer: {
      summary: 'A failed test can delay an update while customers keep using their current version.',
      steps: [
        ['Read the latest result', 'In Releases, check which step failed and when. Staging leaves clients on the current service but can change the live database. Waiting for approval means someone still needs to decide.'],
        ['Check for customer impact', 'If customers cannot work, contact the engineer on duty now. Otherwise, ask the engineer to check the failed step. Only an owner can approve the move to customers.'],
      ],
      verify: 'Ask the owner which version is live. Confirm the affected task with Support before announcing a fix. Passing tests alone cannot confirm a release.',
      note: 'Please check the failed release step. Which version are customers using, is anyone blocked, and when can we check again?',
      links: [['Open Releases', '/releases'], ['Check platform health', '/control?task=health']],
    },
    id: 'release-failure', category: troubleshoot, area: 'Releases', title: 'A test, staging run, or release failed',
    summary: 'Find the first failed step and verify the same change before publishing.',
    keywords: 'deployment build CI GitHub Actions rollback smoke tests failed red staging approval',
    steps: [
      ['Identify the change', 'In Releases, compare the commit being checked with the current production revision. Open the run and record its first failed step and error summary.'],
      ['Verify the candidate', 'Check the backup for the exact release and review any database changes already applied. Repeat the checks for the same version. Use an approved test company for the affected workflow.'],
      ['Review before publishing', 'Only an owner can approve a run. Check the live version and any open incidents with the owner before requesting another run.'],
    ],
    verify: 'The required checks pass, the expected revision is serving, and the affected workflow is healthy.',
    links: [['Open Releases', '/releases'], ['Open release guide', '/control?task=release']], related: ['outage', 'engineering-console'],
  },
  {
    id: 'backup-check', category: troubleshoot, area: 'Platform', title: 'The database backup is overdue or missing',
    summary: 'Find the last recovery time, protect recent work and tell the right person.',
    keywords: 'backup snapshot restore recovery point failed database release rollback',
    steps: [
      ['Check the time', 'Open Overview and choose Database backup. The reported time shows how far recovery can go. Last checked tells you when Console asked. An overdue check can mean recent work is harder to recover, even while clients are working normally.'],
      ['Tell the team', 'Choose Check again. If the time is still missing or overdue, tell the engineer on duty and the release owner now. Ask them to pause the release. Share the times privately. Do not restore data or ask clients to enter work again.'],
      ['Separate the decisions', 'Staging can change the live database. A release snapshot is a copy made for that version. The general backup check cannot prove that copy exists. Rolling back the shared service leaves the database and web pages unchanged.'],
    ],
    verify: 'Ask the engineer to confirm the latest recovery time, the backup for this release and the result of a restore test. The owner decides whether to continue. Ask Support to verify any affected client work.',
    links: [['Open Overview', '/overview'], ['Check Releases', '/releases']], related: ['release-failure', 'outage'],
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
    viewer: {
      summary: 'Check urgent work, find who is helping and pass on what the next person needs.',
      steps: [
        ['Start with Daily overview', 'Read the message at the top of the page. Check Notifications for changes. If a check is unavailable, ask the shift lead to confirm outstanding work.'],
        ['Check a warning', 'In Monitoring & fixes, match the time and service to an existing incident. Tell the engineer on duty if clients cannot work. Only an engineer or owner can record progress here.'],
        ['Before changing shifts', 'Tell the next person which task is affected, who is helping and when to check again. For a release decision, contact a Console owner.'],
      ],
      verify: 'The next person can find the same warning and knows who will follow up. Use your private staff channel and confirm someone received the handover.',
      note: 'Please confirm who is following up on the current warning, which tasks are affected and when to check again.',
      links: [['Open Daily overview', '/'], ['Open Notifications', '/notifications'], ['Check existing incidents', '/monitoring']],
    },
    id: 'engineering-console', category: guide, area: 'Console', title: 'Operate and release from Console',
    summary: 'Know where to start for alarms, incidents, platform maps, and production releases.',
    keywords: 'operations dashboard owner engineer viewer deployment code browsers graph knowledge',
    steps: [
      ['Check health', 'Use Platform control for app and API health. Monitoring & fixes shows CloudWatch alarms and the incidents the team is tracking.'],
      ['Investigate and verify', 'Open an incident, attach relevant requests, and record the fix being tried. Use the recovery check to confirm the alarm is normal before closing.'],
      ['Prepare a change', 'Check tests in Releases before staging. Only an owner can approve a run or request a move to customers.'],
    ],
    links: [['Open Platform control', '/control'], ['Open Monitoring & fixes', '/monitoring'], ['Open Releases', '/releases']], related: ['architecture', 'release-failure'],
  },
];

export function guideForRole(article, role) {
  if (role !== 'ENGINEER' && role !== 'OWNER' && article.viewer) return { ...article, ...article.viewer };
  if (role === 'OWNER' && article.id === 'release-failure') {
    return { ...article, steps: [...article.steps, ['Before you approve', 'Check the exact run and destinations in GitHub. Confirm the database changes and recovery plan with the engineer. Approval cannot be undone here and could move customers. If the version or target changed, stop and review the new run.']] };
  }
  return article;
}

export function suggestedGuides(query) {
  const calls = clientMatches(query);
  if (calls.length) return calls.map(q => q.id);
  const words = helpWords(query);
  if (/\b(backups?|snapshots?|recovery point|database recovery)\b/.test(words)) return ['backup-check'];
  if (staffLogin.test(words)) return ['sign-in'];
  if (/\b(app|site|website|system|platform|clor|server|service)\b.*\b(down|slow|unavailable|not responding)\b|\boutage\b/.test(words)) return ['outage'];
  if (/\b(release|staging|deployment|build)\b.*\b(failed|failure)\b|\bfailed (release|deployment|build)\b/.test(words)) return ['release-failure'];
  if (/\brequest (id|reference)\b/.test(words)) return ['find-a-request'];
  if (/\b(use console|start with console|new to console)\b/.test(words)) return ['engineering-console'];
  return [];
}

export const knowledgeHref = (id) => `/knowledge${id ? `?${new URLSearchParams({ guide: id })}` : ''}`;

export function incidentGuide(alarmId, evidence = []) {
  const id = evidence.some(({ request }) => /Books invoice/.test(request?.operation)) ? 'books-save'
    : alarmId === 'clor-api-errors' ? 'find-a-request' : 'outage';
  return knowledgeArticles.find((article) => article.id === id);
}
