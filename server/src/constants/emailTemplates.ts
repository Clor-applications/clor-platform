/**
 * Email templates and the notification events that use them.
 *
 * Bodies are plain text with `{{merge}}` fields. Plain text first, deliberately:
 * it always renders, it never lands in a spam filter for being image-heavy, and
 * an HTML variant can be layered on later without changing the send path.
 */

export type TemplateDef = {
  key: string;
  label: string;
  description: string;
  subject: string;
  body: string;
  /** Merge fields available, for the settings screen to document. */
  fields: string[];
  /** Transactional mail is always sent; it cannot be switched off. */
  transactional?: boolean;
  /**
   * Who signs it (services/mailer.ts adds the line): "— CLOR" for CLOR's own mail, "— {{orgName}}" for mail a
   * company sends its people and candidates, nothing for Books' own and CLOR staff's internal mail. Default 'clor'.
   */
  signOff?: 'clor' | 'company' | 'none';
};

export const EMAIL_TEMPLATES: TemplateDef[] = [
  {
    key: 'reports.scheduled',
    label: 'Scheduled report',
    description: 'A report somebody asked to receive by email on a schedule (Attendance → Reports).',
    subject: '{{reportTitle}} — {{period}}',
    body: `{{reportTitle}} for {{period}} from {{companyName}}.
{{summary}}
The full table is in this message; open {{appUrl}} for the report with filters and export.
To stop these, ask whoever set the schedule up under Attendance → Reports → Scheduled.`,
    fields: ['reportTitle', 'period', 'companyName', 'summary', 'appName', 'appUrl'],
    /* Its sender always sent it as transactional (services/attendance/reportSchedules.ts): somebody asked for it, and the schedule is its off switch. Listing it among the company's switches offered one that did nothing. */
    transactional: true,
  },
  {
    key: 'auth.verify_email',
    label: 'Verify your email',
    description: 'Sent when someone signs up, and when they ask for a new link.',
    subject: 'Confirm your email for CLOR',
    body: `Hello {{userName}},

Confirm this address to finish setting up your {{appName}} account:

{{verifyUrl}}

This link works once, for 24 hours. If you did not create an account, ignore this message.`,
    fields: ['userName', 'appName', 'verifyUrl', 'email'],
    transactional: true,
  },
  {
    key: 'auth.password_reset',
    label: 'Password reset',
    description: 'Sent when a password reset is requested.',
    subject: 'Reset your CLOR password',
    body: `Hello {{userName}},

Use this link to set a new password:

{{resetUrl}}

This link works once, for 30 minutes. If you did not ask for this, ignore this email: your password has not changed.`,
    fields: ['userName', 'appName', 'resetUrl'],
    transactional: true,
  },
  {
    key: 'auth.authenticator_removed',
    label: 'Authenticator removed by CLOR support',
    description: 'Sent when CLOR support takes a lost authenticator app off a person’s sign-in.',
    subject: 'Your CLOR authenticator app was removed',
    body: `Hello {{userName}},

CLOR support took the authenticator app off your sign-in, as you asked. You are signed out everywhere.

Sign in with your password and set up a new authenticator: {{appUrl}}

If you did not ask for this, reset your password now and reply to this email.`,
    fields: ['userName', 'appName', 'appUrl'],
    transactional: true,
  },
  {
    key: 'platform.breach_notice',
    label: 'Data breach notice (to customer administrators)',
    description: 'Sent once by CLOR staff from Ops, Breaches, to every owner and administrator of each customer a recorded breach affects. Cannot be switched off.',
    subject: 'About your data at CLOR: {{accountName}}',
    body: `Hello {{name}},

We are writing to tell you about a security incident at CLOR that involved data of {{accountName}}.

What happened: {{what}}
When it happened: {{when}}
When we found it: {{found}}
Data involved: {{dataKinds}}
What we have done: {{stepsTaken}}
What you can do: {{stepsForCustomer}}

Reply to this email with any question. We are sorry this happened.`,
    fields: ['name', 'accountName', 'what', 'when', 'found', 'dataKinds', 'stepsTaken', 'stepsForCustomer'],
    transactional: true,
  },
  {
    key: 'billing.trial_ending',
    label: 'Trial ending (to the customer)',
    description: 'Sent to the account owner 7, 3 and 1 days before their free trial ends (billing/trialReminders.ts).',
    subject: 'Your CLOR trial ends in {{days}}',
    body: `Hello {{userName}},

The free trial for {{companyName}} ends on {{endsOn}}, in {{days}}.

After that, everything you entered stays and you can still read it, but nothing new can be added until you choose a plan. See the plans: {{plansUrl}}

Questions, or want more time? Reply to this email.`,
    fields: ['userName', 'companyName', 'days', 'endsOn', 'plansUrl', 'appUrl'],
    transactional: true,
  },
  {
    key: 'billing.trial_ended',
    label: 'Trial ended (to the customer)',
    description: 'Sent to the account owner once, when their free trial has ended and the account is read-only (billing/trialReminders.ts).',
    subject: 'Your CLOR trial has ended',
    body: `Hello {{userName}},

The free trial for {{companyName}} ended on {{endsOn}}. Your data is safe and you can still sign in and read it at {{appUrl}}.

To keep working, choose a plan: {{plansUrl}}

Reply to this email if you need more time or have a question.`,
    fields: ['userName', 'companyName', 'endsOn', 'plansUrl', 'appUrl'],
    transactional: true,
  },
  {
    key: 'billing.renewal_invoice',
    label: 'Renewal invoice (to the customer)',
    description: 'Sent to the account owner when CLOR issues the invoice for their next period, a few days before it starts (Money, Invoice settings, Renewals).',
    subject: 'CLOR invoice {{number}} for {{amount}}',
    body: `Hello {{userName}},

Your CLOR subscription renews on {{renewsOn}}. Invoice {{number}} for {{amount}} covers {{period}} and is due by {{dueOn}}.

Open it to pay online, by UPI or by bank transfer: {{billingUrl}}

Thank you for using CLOR.`,
    fields: ['userName', 'number', 'amount', 'period', 'renewsOn', 'dueOn', 'billingUrl'],
    transactional: true,
  },
  {
    key: 'billing.invoice_issued',
    label: 'Invoice (to the customer)',
    description: 'Sent to the email on the invoice, or the account owner, when CLOR staff issue an invoice or send it again (Money, Invoices; billing/invoiceEmail.ts). {{payDetails}} is the whole of how to pay: the online link when a gateway is on, then UPI and the bank account.',
    subject: 'CLOR invoice {{number}} for {{amount}}',
    body: `Hello {{userName}},

CLOR invoice {{number}} for {{amount}} is due by {{dueOn}}.

{{payDetails}}

See the invoice: {{invoiceUrl}}

Thank you for using CLOR.`,
    fields: ['userName', 'number', 'amount', 'dueOn', 'daysLate', 'payUrl', 'invoiceUrl', 'payDetails'],
    transactional: true,
  },
  {
    key: 'billing.invoice_reminder',
    label: 'Invoice reminder, before it is due (to the customer)',
    description: 'Sent when CLOR staff remind a customer of an invoice that is not yet past its due date (Money, Invoices; billing/invoiceEmail.ts).',
    subject: 'Reminder: CLOR invoice {{number}} is due by {{dueOn}}',
    body: `Hello {{userName}},

A reminder that CLOR invoice {{number}} for {{amount}} is due by {{dueOn}}.

{{payDetails}}

See the invoice: {{invoiceUrl}}

Already paid? Reply with the payment reference and we will mark it paid.`,
    fields: ['userName', 'number', 'amount', 'dueOn', 'daysLate', 'payUrl', 'invoiceUrl', 'payDetails'],
    transactional: true,
  },
  {
    key: 'billing.payment_failed',
    label: 'Online payment failed (to the customer)',
    description: 'Sent when a customer tried to pay a CLOR invoice online and the payment did not go through, at most once a day for an invoice. Goes out only while automatic reminders are on (Money, Invoice settings; billing/paymentFailed.ts).',
    subject: 'Your payment for CLOR invoice {{number}} did not go through',
    body: `Hello {{userName}},

Your online payment of {{amount}} for CLOR invoice {{number}} did not go through. The invoice is still open.

Open it to try again, or to pay by UPI or bank transfer: {{invoiceUrl}}

If money left your account, do not pay again. Reply with the payment reference and we will check it.`,
    fields: ['userName', 'number', 'amount', 'invoiceUrl'],
    transactional: true,
  },
  {
    key: 'billing.invoice_overdue',
    label: 'Invoice overdue (to the customer)',
    description: 'Sent when CLOR staff remind a customer of an invoice that is past its due date (Money, Invoices; billing/invoiceEmail.ts).',
    subject: 'CLOR invoice {{number}} is overdue',
    body: `Hello {{userName}},

CLOR invoice {{number}} for {{amount}} was due on {{dueOn}} and is {{daysLate}} overdue.

{{payDetails}}

See the invoice: {{invoiceUrl}}

Already paid? Reply with the payment reference and we will mark it paid.`,
    fields: ['userName', 'number', 'amount', 'dueOn', 'daysLate', 'payUrl', 'invoiceUrl', 'payDetails'],
    transactional: true,
  },
  {
    key: 'ops.approval_asked',
    label: 'A discount waits for approval (to CLOR staff)',
    description: 'Sent to Billing staff and the owner when a colleague sets a deal whose discount is over the limit on the Approvals page. Someone other than the person who asked must approve it.',
    subject: 'Approve a discount for {{customer}}',
    body: `Hello {{userName}},

{{askedBy}} asks to set this subscription for {{customer}}:

{{summary}}

Why: {{reason}}

It needs a second person. Approve or turn it down: {{opsUrl}}`,
    fields: ['userName', 'askedBy', 'customer', 'summary', 'reason', 'opsUrl'],
    transactional: true,
  },
  {
    key: 'ops.alerts_opened',
    label: 'New alerts (to CLOR staff)',
    description: 'Sent to CLOR staff when the alerts job finds something new for them: a failing job, stuck mail, offline readers, an overdue invoice, a waiting ticket.',
    subject: '{{headline}}',
    body: `Hello {{userName}},

{{list}}

See and acknowledge them: {{opsUrl}}`,
    fields: ['userName', 'count', 'headline', 'list', 'opsUrl'],
    transactional: true,
  },
  {
    key: 'support.ticket_reply',
    label: 'CLOR support replied to a ticket',
    description: 'Sent to the person who opened a support ticket when CLOR support answers it.',
    subject: '{{ticket}}: CLOR support replied',
    body: `Hello {{userName}},

CLOR support replied to your ticket {{ticket}}, "{{subject}}":

{{reply}}

{{solved}}

See the whole conversation: {{ticketUrl}}`,
    fields: ['userName', 'ticket', 'subject', 'reply', 'solved', 'ticketUrl', 'appName'],
    transactional: true,
  },
  {
    key: 'support.ticket_opened',
    label: 'New support ticket (to CLOR staff)',
    description: 'Sent to CLOR Support staff when a customer opens a ticket.',
    subject: '{{ticket}} from {{customer}}: {{subject}}',
    body: `Hello {{userName}},

{{customer}} opened ticket {{ticket}} ({{priority}} priority):

{{subject}}

Answer it on the operator console: {{opsUrl}}`,
    fields: ['userName', 'ticket', 'customer', 'subject', 'priority', 'opsUrl'],
    transactional: true,
  },
  {
    key: 'auth.user_invited',
    label: 'User invited',
    description: 'Sent when an administrator creates a user.',
    subject: '{{inviterName}} added you to {{orgName}} on {{appName}}',
    body: `Hello {{userName}},

{{inviterName}} has added you to {{orgName}} on {{appName}}.

Sign in here: {{appUrl}}
Your username is {{email}}.

You will be asked to set your own password on first sign-in.`,
    fields: ['userName', 'orgName', 'inviterName', 'appName', 'appUrl', 'email'],
    transactional: true,
  },
  {
    key: 'account.invited',
    label: 'Invitation to an account',
    description: 'Sent when an owner or administrator invites someone into the account (Admin center → Invitations).',
    subject: '{{inviterName}} invited you to {{accountName}} on {{appName}}',
    body: `Hello,

{{inviterName}} invited you to join {{accountName}} on {{appName}}{{companies}}.

Accept the invitation here:

{{inviteUrl}}

This link works once, until {{expiresOn}}. If you were not expecting this, ignore this email.`,
    fields: ['inviterName', 'accountName', 'appName', 'inviteUrl', 'expiresOn', 'companies'],
    transactional: true,
  },
  {
    key: 'company_start.invite',
    label: 'A company set up for you',
    description: 'Sent when a CA firm starts a client company from a saved setup (Admin center → Company setups). The client proves the email to take the company over.',
    subject: '{{caName}} set up {{companyName}} for you on {{appName}}',
    body: `Hello,

{{caName}} set up {{companyName}} for you on {{appName}}. Prove this email to take it over.

{{acceptUrl}}

Accepting gives {{caName}} outside access as an Accountant. Your account administrator can change or remove this access. This link works once, until {{expiresOn}}. If you were not expecting this, ignore this email.`,
    fields: ['caName', 'companyName', 'appName', 'acceptUrl', 'expiresOn'],
    transactional: true,
  },
  {
    key: 'account.welcome',
    label: 'Your account is ready',
    description: 'Sent to a new owner when the CLOR team creates their account (after a demo). Carries the link to set a password.',
    subject: 'Your {{appName}} account for {{companyName}} is ready',
    body: `Hello {{userName}},

Your {{appName}} account for {{companyName}} is ready, with {{apps}}.{{trialNote}}

Set your password here, then sign in with {{email}}:

{{setPasswordUrl}}

This link works once, for {{days}} days. If it no longer works, use "Forgot password" on the sign-in page.`,
    fields: ['userName', 'companyName', 'apps', 'trialNote', 'setPasswordUrl', 'email', 'days', 'appName'],
    transactional: true,
  },
  {
    key: 'account.started',
    label: 'Your trial has started',
    description: 'Sent to a new owner who started a trial from clor.in and chose a password on the setup page. Says where to sign in.',
    subject: 'Your {{appName}} account for {{companyName}} is ready',
    body: `Hello {{userName}},

Your {{appName}} account for {{companyName}} is ready, with {{apps}}.{{trialNote}}

Sign in here with {{email}} and the password you chose:

{{signInUrl}}

If you forget the password, use "Forgot password" on the sign-in page.`,
    fields: ['userName', 'companyName', 'apps', 'trialNote', 'signInUrl', 'email', 'appName'],
    transactional: true,
  },
  {
    key: 'signup.confirm',
    label: 'Confirm your email to start your trial',
    description: 'Sent when somebody starts a free trial from clor.in: the link that checks their email and opens the setup page.',
    subject: 'Your {{appName}} trial: confirm your email',
    body: `Hello,

You asked to start a free trial of {{apps}} on CLOR. Confirm this is your email and set up your company here:

{{startUrl}}

This link works once, for {{hours}} hours. No card is needed; the trial runs for {{days}} days.

If you did not ask for this, ignore this email and nothing is made.`,
    fields: ['apps', 'startUrl', 'hours', 'days', 'appName'],
    transactional: true,
  },
  {
    key: 'signup.already',
    label: 'You already have a CLOR sign-in',
    description: 'Sent when somebody asks for a free trial with an email that already signs in to CLOR. The page says the same thing either way, so nobody can use it to learn who is a customer.',
    subject: 'You already sign in to {{appName}} with this email',
    body: `Hello,

Somebody, probably you, asked to start a free trial on CLOR with this email. It already signs in to CLOR, so no new account was made.

Sign in here:

{{signInUrl}}

If you forgot your password, the sign-in page has "Forgot password?". If this was not you, ignore this email: nothing has changed.`,
    fields: ['signInUrl', 'appName'],
    transactional: true,
  },
  {
    key: 'explore.pass',
    label: 'Look around CLOR',
    description: 'Sent to somebody who asked for a demo on clor.in: a 14-day link to a sample company they can look around, read-only.',
    subject: 'Look around {{appName}} while we set up your demo',
    body: `Hello {{name}},

Thank you for asking for a demo of {{apps}}. We will call you to fix a time.

Until then, you can look around now. This link opens Sample Traders Pvt Ltd, a made-up company with a few months of invoices, pay runs, people and attendance in it. Open any screen you like; nothing you change is saved.

{{exploreUrl}}

This link works for {{days}} days, until {{expiresOn}}. Anyone with it sees the same sample company, and nothing of yours.`,
    fields: ['name', 'apps', 'exploreUrl', 'days', 'expiresOn', 'appName'],
    transactional: true,
  },
  {
    key: 'sales.demo_requested',
    signOff: 'none',
    label: 'Demo requested',
    description: 'Sent to the CLOR sales inbox when somebody asks for a demo on clor.in.',
    subject: 'Demo request: {{company}} ({{apps}})',
    body: `{{name}} from {{company}} asked for a demo.

Apps: {{apps}}
Company size: {{companySize}} employees
People who will sign in: {{users}}
City: {{city}}
Email: {{email}}
Phone: {{phone}}

{{message}}

Open it in the operator console: {{opsUrl}}`,
    fields: ['name', 'company', 'apps', 'companySize', 'users', 'city', 'email', 'phone', 'message', 'opsUrl'],
    transactional: true,
  },
  {
    key: 'people.approval_waiting',
    label: 'People: a request waits for your decision',
    description: 'Sent to each approver when a People request (job change, resignation, probation, request form, and others) reaches their step, and again if it is handed on to them or goes overdue.',
    /* Round 55: the subject starts with what to do ("Approve: Selvi's leave · due 20 Nov"). */
    subject: '{{subjectLine}}',
    body: `Hello {{userName}},

{{headline}}: {{title}}, in {{orgName}}. {{dueLine}}

Open Approvals in People to decide: {{appUrl}}`,
    fields: ['userName', 'subjectLine', 'headline', 'title', 'orgName', 'dueLine', 'appUrl'],
  },
  {
    key: 'people.approval_decided',
    label: 'People: your request was decided',
    description: 'Sent to the person who raised a People request when it is approved, rejected or sent back.',
    subject: '{{title}}',
    body: `Hello {{userName}},

{{title}}, in {{orgName}}.{{noteLine}}

See it in People: {{appUrl}}`,
    fields: ['userName', 'title', 'orgName', 'noteLine', 'appUrl'],
  },
  {
    key: 'approval.requested',
    signOff: 'none',
    label: 'Approval requested',
    description: 'Sent to holders of the approving role when a document exceeds a threshold.',
    subject: '{{docType}} {{docNumber}} needs your approval',
    body: `{{requesterName}} raised {{docType}} {{docNumber}} for {{amount}}, which is above the limit set by the rule "{{ruleName}}".

It will not post to the books until it is approved.

Review it here: {{appUrl}}`,
    fields: ['docType', 'docNumber', 'amount', 'ruleName', 'requesterName', 'appUrl', 'orgName'],
  },
  {
    key: 'approval.decided',
    signOff: 'none',
    label: 'Approval decided',
    description: 'Sent to whoever raised the document once it is approved or rejected.',
    subject: '{{docType}} {{docNumber}} was {{decision}}',
    body: `{{deciderName}} {{decision}} {{docType}} {{docNumber}} for {{amount}}.

{{comment}}

{{appUrl}}`,
    fields: ['docType', 'docNumber', 'amount', 'decision', 'deciderName', 'comment', 'appUrl'],
  },
  {
    key: 'invoice.sent',
    signOff: 'none',
    label: 'Invoice to customer',
    description: 'Sends an invoice to the customer on request.',
    subject: 'Invoice {{invoiceNumber}} from {{orgName}}',
    body: `Dear {{customerName}},

Invoice {{invoiceNumber}} dated {{invoiceDate}} for {{amount}} is attached below.

{{dueLine}}

Thank you for your business.
{{orgName}}`,
    fields: ['customerName', 'invoiceNumber', 'invoiceDate', 'amount', 'dueLine', 'orgName'],
  },
  {
    key: 'invoice.payment_reminder',
    signOff: 'none',
    label: 'Payment reminder',
    description: 'Reminds a customer about an overdue invoice.',
    subject: 'Reminder: invoice {{invoiceNumber}} is overdue',
    body: `Dear {{customerName}},

Invoice {{invoiceNumber}} for {{amount}} was due on {{dueDate}} and is showing as unpaid.

If you have already paid, please ignore this message.

{{orgName}}`,
    fields: ['customerName', 'invoiceNumber', 'amount', 'dueDate', 'orgName'],
  },
  {
    key: 'payroll.bank_change_requested',
    signOff: 'company',
    label: 'Bank details change requested',
    description: 'Sent to an employee when somebody asks to change the bank account their salary is paid into.',
    subject: 'Your salary bank account at {{orgName}} is being changed',
    body: `Hello {{employeeName}},

Somebody at {{orgName}} has asked to change the bank account your salary is paid into, to an account ending {{newAccountEnding}}.

If you asked for this, there is nothing to do: it takes effect once it is approved.

If you did not, tell HR straight away, by phone or in person, not by replying to an email. Your salary keeps going to your current account until the change is approved.`,
    fields: ['employeeName', 'orgName', 'newAccountEnding'],
    transactional: true,
  },
  {
    key: 'attendance.portal_invite',
    signOff: 'company',
    label: 'Employee portal activation',
    description: 'Sent when HR gives an employee an activation code for the employee portal.',
    subject: 'Your {{orgName}} employee app code',
    body: `Hello {{employeeName}},

{{orgName}} has set you up on the employee app: your attendance, schedule and leave{{phoneLine}}.

Open {{portalUrl}} and choose "First time? Activate", then enter:

  Company code:     {{companyCode}}
  Employee code:    {{employeeCode}}
  Activation code:  {{activationCode}}

and choose your own password. The code works once, until {{expires}}. Nobody at {{orgName}} will ever know your password.`,
    fields: ['employeeName', 'orgName', 'portalUrl', 'companyCode', 'employeeCode', 'activationCode', 'expires', 'phoneLine'],
    transactional: true,
  },
  {
    key: 'people.joined',
    label: 'Somebody joined',
    description: 'Sent to the people who manage employees when a person is added to People.',
    subject: '{{name}} joined {{orgName}}',
    body: `{{name}} ({{code}}) was added to People{{department}} by {{byName}}.
Open People to complete their file: documents, reader ID, salary, shift.`,
    fields: ['name', 'code', 'department', 'byName', 'orgName'],
  },
  {
    key: 'people.left',
    label: 'Somebody left',
    description: 'Sent to the people who manage employees when a person is marked as left.',
    subject: '{{name}} has left {{orgName}}',
    body: `{{name}} ({{code}}) was marked as left by {{byName}}.
Readers have been told; payroll may need a full and final settlement, and their login (if any) can be switched off under Settings → Users.`,
    fields: ['name', 'code', 'byName', 'orgName'],
  },
  {
    key: 'people.document_expiring',
    label: 'Document expiring',
    description: 'Sent to the people who manage employees when an employee document (permit, licence, contract) is 60, 30 or 7 days from expiry, and on the day.',
    subject: '{{title}} for {{name}} expires {{when}}',
    body: `{{name}}’s {{kind}} “{{title}}” expires on {{expiresOn}} ({{when}}).
Open People → the employee → Documents to renew it.`,
    fields: ['name', 'title', 'kind', 'expiresOn', 'days', 'when', 'orgName'],
  },
  {
    key: 'attendance.reader_alert',
    label: 'Reader alert',
    description: 'Sent to the people named under Attendance → Reader health when a reader problem starts.',
    subject: '[{{severity}}] {{title}} — {{orgName}}',
    body: `{{title}}

{{details}}

You get one message when a problem starts and one when it clears. Reader health in Attendance shows every reader and what is wrong.`,
    fields: ['orgName', 'title', 'details', 'severity'],
    transactional: true,
  },
  {
    key: 'attendance.reader_alert_cleared',
    label: 'Reader alert cleared',
    description: 'Sent when a reader problem that was alerted has cleared.',
    subject: 'Cleared: {{title}} — {{orgName}}',
    body: `This has cleared after {{openedFor}}: {{title}}`,
    fields: ['orgName', 'title', 'openedFor'],
    transactional: true,
  },
  {
    key: 'people.join_invite',
    signOff: 'company',
    label: 'Fill in your details before you join',
    description: 'Sent to someone about to join, with a link that works once and runs out in fourteen days, so they can fill in personal details and upload documents before day one.',
    subject: 'Welcome to {{orgName}} — a few details before {{joiningDate}}',
    body: `Hello {{name}},

Welcome to {{orgName}}. Before you join on {{joiningDate}}, please fill in your personal details, your PAN, PF, ESI and bank details for pay, and add copies of your ID and other documents here:
{{link}}

This link works once, until {{expiresOn}}. You see only your own details; HR checks what you send before it goes on your record.
{{message}}
If you did not expect this, ignore it.`,
    fields: ['name', 'orgName', 'joiningDate', 'link', 'expiresOn', 'message'],
    /* The link is the invite: switched off, the invite was saved as sent and the joiner never got it (lifecycle/invites.ts). HR sends it on purpose, one person at a time. */
    transactional: true,
  },
  {
    key: 'people.offer',
    signOff: 'company',
    label: 'Offer letter',
    description: 'Sent to a candidate or someone about to join, with their offer letter and a link to accept it that works until the offer runs out.',
    subject: 'Your offer from {{orgName}}: {{designation}}',
    body: `Hello {{name}},

{{orgName}} is pleased to offer you the position of {{designation}}, with a cost to the company (CTC) of {{ctc}} a year.

Read your offer letter and accept it here:
{{link}}

The offer is open until {{acceptBy}}.
{{message}}
If you did not expect this, ignore it.`,
    fields: ['name', 'orgName', 'designation', 'ctc', 'link', 'acceptBy', 'message'],
    /* The accept link is the offer: switched off, the offer was saved SENT and the candidate could never accept it (offers.ts). HR sends it on purpose, one person at a time. */
    transactional: true,
  },
  {
    key: 'people.interview',
    signOff: 'company',
    label: 'Interview set or moved',
    description: 'Sent to a candidate when an interview is set for them, and again when it is moved: the day, the time, how it is held and who they will meet.',
    subject: '{{headline}}: {{orgName}}, {{day}} at {{time}}',
    body: `Hello {{name}},

{{headline}} for the {{jobTitle}} position at {{orgName}}.

When: {{day}} at {{time}} ({{minutes}} minutes)
How: {{mode}}{{placeLine}}
You will meet: {{interviewers}}

If the time does not suit you, reply to this email and we will find another.`,
    fields: ['name', 'headline', 'jobTitle', 'orgName', 'day', 'time', 'minutes', 'mode', 'placeLine', 'interviewers'],
  },
  {
    key: 'people.candidate_not_taken',
    signOff: 'company',
    label: 'Candidate not taken forward',
    description: 'Sent to a candidate when the company decides not to go ahead with their application. Plain and kind; it gives no reason.',
    subject: 'Your application to {{orgName}}',
    body: `Hello {{name}},

Thank you for applying for the {{jobTitle}} position at {{orgName}}, and for the time you gave us.

We will not be taking your application further this time. We were glad to meet you, and we wish you well in your search.`,
    fields: ['name', 'jobTitle', 'orgName'],
  },
  {
    key: 'people.candidate_stage',
    signOff: 'company',
    label: 'Candidate application moved on',
    description: 'Sent to a candidate when HR moves their application a step forward (being looked at, to interview, to offer) or opens it again. Interviews and offers also send their own email with the details.',
    subject: 'Your application to {{orgName}}',
    body: `Hello {{name}},

An update on your application for the {{jobTitle}} position at {{orgName}}.

{{stageLine}}`,
    fields: ['name', 'jobTitle', 'orgName', 'stageLine'],
  },
  {
    key: 'people.task_assigned',
    label: 'Joining or leaving tasks for you',
    description: 'Sent once to each person given tasks on a joining, leaving or change plan, listing their tasks, each with a link that marks it done.',
    subject: '{{title}} — {{employeeName}}, due {{dueDate}}',
    body: `{{title}}
For: {{employeeName}}{{employeeCode}}
Due: {{dueDate}}
Part of: {{kind}}

When a task is done, open its link and press Mark done (each link is only for you; opening it changes nothing by itself):
{{doneLink}}

Or open People at {{appUrl}}.`,
    fields: ['title', 'employeeName', 'employeeCode', 'dueDate', 'kind', 'doneLink'],
  },
  {
    key: 'people.task_digest',
    label: 'Joining and leaving tasks due',
    description: 'Once a day, to each person with joining, leaving or change tasks due that day or late: one list, never one email per task. HR also hears about tasks three or more days late on someone else\'s name.',
    subject: 'Joining and leaving tasks for you today: {{count}}',
    body: `Due today or late:
{{lines}}
{{others}}
Open People to tick them: {{appUrl}}`,
    fields: ['count', 'lines', 'others'],
  },
  {
    key: 'people.data_breach',
    signOff: 'company',
    label: 'Personal data breach notice',
    description: 'Sent to each person a recorded personal-data breach affects (DPDP Rules, rule 7). Cannot be switched off.',
    subject: 'About your personal data at {{orgName}}',
    body: `{{orgName}} is writing to tell you about a personal-data breach that affects you.

What happened: {{description}}
When: {{when}}
Your data involved: {{categories}}
What it may mean for you: {{consequences}}
What we have done: {{mitigation}}
What you can do: {{stepsForPeople}}

Questions: {{contact}}. You can also complain to the Data Protection Board of India.`,
    fields: ['orgName', 'description', 'when', 'categories', 'consequences', 'mitigation', 'stepsForPeople', 'contact'],
    transactional: true,
  },
  {
    key: 'people.weekly_summary',
    label: 'Monday summary',
    description: 'Each Monday, to owners and HR: who is away this week, what waits for a decision, lapsing leave, and who joins or leaves.',
    subject: '{{orgName}} this week: {{headline}}',
    body: `Hello {{name}},

{{summary}}

Open it in CLOR: {{appUrl}}/{{link}}

You get this because you look after people at {{orgName}}. Your company can switch this email off in its notification settings, and you can mute it from the bell.`,
    fields: ['name', 'orgName', 'headline', 'summary', 'link', 'appName', 'appUrl'],
  },
  {
    key: 'people.absence_notice',
    signOff: 'none',
    label: 'Absence notice',
    description: 'A notice to someone absent with no leave and no word, asking them to report back or explain by a date (People → Absences). The letter is also in their documents in the employee app.',
    subject: '{{orgName}}: please report back or explain your absence by {{reportBy}}',
    body: `{{letter}}

This notice is also in your documents in the {{orgName}} employee app.`,
    fields: ['name', 'orgName', 'letter', 'reportBy', 'appName', 'appUrl'],
    transactional: true,
  },
  {
    key: 'people.automation',
    signOff: 'company',
    label: 'Automation reminder',
    description: 'A ready-made automation the company switched on (People → Settings → Automations): the joiner’s first-day plan, the exit interview reminder.',
    subject: '{{orgName}}: {{headline}}',
    body: `Hello {{name}},

{{body}}

Open the {{orgName}} employee app to see it there too.`,
    fields: ['name', 'orgName', 'headline', 'body', 'appName', 'appUrl'],
    transactional: true,
  },
  {
    key: 'ops.staff_invited',
    label: 'CLOR staff invited',
    description: 'Sent when the CLOR owner adds somebody to the operator console (ops.clor.in, Team).',
    subject: 'You have been added to the CLOR operator console',
    body: `Hello,

{{inviterName}} has added you to the CLOR operator console as {{role}}.

{{firstStep}}
Then open {{opsUrl}} and sign in. You will be asked to set up an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password) before the console opens.

If you did not expect this, reply and tell us.`,
    fields: ['inviterName', 'role', 'firstStep', 'opsUrl'],
    transactional: true,
  },
  {
    key: 'ops.sender_test',
    signOff: 'none',
    label: 'Sender address test',
    description: 'Sent from the operator console (Email, Addresses) to check a sender address works.',
    subject: 'Test from {{senderEmail}}',
    body: `This is a test from the CLOR operator console.

It was sent from {{senderEmail}}, the {{purpose}} address. If you are reading it, mail from this address arrives.`,
    fields: ['senderEmail', 'purpose'],
    transactional: true,
  },
];

export const TEMPLATE_BY_KEY = new Map(EMAIL_TEMPLATES.map((t) => [t.key, t]));

/** Notification events an organisation can switch off (transactional excluded). */
export const NOTIFICATION_EVENTS = EMAIL_TEMPLATES.filter((t) => !t.transactional).map((t) => ({
  key: t.key,
  label: t.label,
  description: t.description,
}));

/** Replaces {{field}} with its value; unknown fields collapse to an empty string. */
export function render(template: string, data: Record<string, unknown>) {
  return String(template).replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, key) => {
    const value = data[key];
    return value === undefined || value === null ? '' : String(value);
  });
}
