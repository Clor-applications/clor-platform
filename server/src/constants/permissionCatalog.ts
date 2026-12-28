import { PermissionAction } from './enums.js';

/**
 * The permission catalog: the single source of truth for what can be granted.
 *
 * Shape mirrors ERPNext's Role Permission Manager — a module holds resources
 * (ERPNext calls them DocTypes), and each resource declares which actions are
 * meaningful for it. A report has no CREATE; a voucher has no APPROVE unless it
 * runs through an approval step.
 *
 * The API serves this to the UI so the permission matrix is rendered from server
 * truth rather than a hardcoded client list that can drift.
 */

export type FieldDef = {
  key: string;
  label: string;
  /** 0 = ordinary. Above 0 requires a rule granting at least this level. */
  permLevel: number;
};

export type ResourceDef = {
  key: string; // subModule value stored on Permission
  label: string;
  description?: string;
  actions: string[];
  /** Fields worth restricting individually. Anything unlisted is level 0. */
  fields?: FieldDef[];
};

export type ModuleDef = {
  key: string; // module value stored on Permission
  label: string;
  description?: string;
  resources: ResourceDef[];
};

const A = PermissionAction;

// Common action sets, named so the intent is readable at each call site.
const DOCUMENT = [A.VIEW, A.CREATE, A.EDIT, A.DELETE, A.EXPORT];
const DOCUMENT_APPROVAL = [A.VIEW, A.CREATE, A.EDIT, A.DELETE, A.APPROVE, A.EXPORT];
const MASTER = [A.VIEW, A.CREATE, A.EDIT, A.DELETE];
const REPORT = [A.VIEW, A.EXPORT];
const SETTING = [A.VIEW, A.EDIT];

export const PERMISSION_CATALOG: ModuleDef[] = [
  {
    key: 'SALES',
    label: 'Sales',
    description: 'Customer-facing documents and collections',
    resources: [
      {
        key: 'Invoices',
        label: 'Invoices',
        actions: DOCUMENT,
        // Pricing and settlement are held above the ordinary level: a clerk may
        // raise an invoice without being able to discount it or mark it paid.
        fields: [
          { key: 'discount', label: 'Discount', permLevel: 1 },
          { key: 'paidAmount', label: 'Amount paid', permLevel: 1 },
          { key: 'status', label: 'Status', permLevel: 1 },
        ],
      },
      { key: 'Receipts', label: 'Receipts', actions: DOCUMENT },
      { key: 'Estimates', label: 'Estimates / Quotes', actions: DOCUMENT },
      { key: 'Credit Notes', label: 'Credit Notes', actions: DOCUMENT_APPROVAL },
      /*
       * These two have had routes for a while and no entry here, which meant
       * nobody could be granted them deliberately — the authorisation
       * middleware quietly created and granted them when the org creator first
       * hit one. Now that a denial is a denial, an endpoint that guards a
       * resource must have that resource in this catalogue.
       */
      { key: 'Sales Orders', label: 'Sales Orders', actions: DOCUMENT_APPROVAL },
      { key: 'Delivery Challans', label: 'Delivery Challans', actions: DOCUMENT },
      // The till count at the end of a POS day. Viewing it and doing it are
      // separate rights on purpose: the owner reads the over/short figure that
      // the cashier produces.
      { key: 'POS Day Close', label: 'POS Day Close', actions: [A.VIEW, A.CREATE, A.EXPORT] },
    ],
  },
  {
    key: 'PURCHASE',
    label: 'Purchases',
    description: 'Vendor documents and payments',
    resources: [
      { key: 'Bills', label: 'Bills', actions: DOCUMENT },
      { key: 'Payments', label: 'Payments', actions: DOCUMENT_APPROVAL },
      { key: 'Purchase Orders', label: 'Purchase Orders', actions: DOCUMENT_APPROVAL },
      { key: 'Debit Notes', label: 'Debit Notes', actions: DOCUMENT_APPROVAL },
    ],
  },
  {
    key: 'INVENTORY',
    label: 'Inventory',
    description: 'Stock on hand and its movements',
    resources: [
      { key: 'Stock Adjustment', label: 'Stock Adjustment', actions: DOCUMENT_APPROVAL },
      { key: 'Stock Transfer', label: 'Stock Transfer', actions: DOCUMENT_APPROVAL },
      { key: 'Inter-branch transfer', label: 'Inter-branch Transfer', actions: DOCUMENT_APPROVAL },
    ],
  },
  {
    key: 'ACCOUNTING',
    label: 'Accounting',
    description: 'The general ledger and its entries',
    resources: [
      {
        key: 'Ledger',
        label: 'General Ledger',
        description: 'Post and reverse journal entries; lock periods',
        actions: [A.VIEW, A.CREATE, A.EDIT, A.APPROVE, A.EXPORT],
      },
      { key: 'Journal Entries', label: 'Journal Entries', actions: DOCUMENT },
      { key: 'Chart of Accounts', label: 'Chart of Accounts', actions: MASTER },
    ],
  },
  {
    key: 'CASHBANK',
    label: 'Cash & Bank',
    resources: [
      { key: 'Cash & Bank', label: 'Cash & Bank', actions: DOCUMENT },
      { key: 'Bank Transactions', label: 'Bank Transactions', actions: DOCUMENT },
    ],
  },
  {
    key: 'EXPENSES',
    label: 'Expenses',
    resources: [{ key: 'Expenses', label: 'Expenses', actions: DOCUMENT_APPROVAL }],
  },
  {
    key: 'MASTERS',
    label: 'Master Data',
    description: 'Reference data shared across documents',
    resources: [
      { key: 'Customers', label: 'Customers', actions: MASTER },
      { key: 'Vendors', label: 'Vendors', actions: MASTER },
      { key: 'Items', label: 'Items', actions: MASTER },
      { key: 'GST Rates', label: 'GST Rates', actions: MASTER },
      { key: 'Units of Measure', label: 'Units of Measure', actions: MASTER },
      { key: 'Salesmen', label: 'Salesmen', actions: MASTER },
      { key: 'Cost Centers', label: 'Cost & profit centres', actions: MASTER },
      { key: 'Centre Rules', label: 'Centre allocation rules', actions: [A.VIEW, A.CREATE, A.EDIT] },
      {
        key: 'Masters',
        label: 'Units, categories, price lists & groups',
        description: 'The six reference lists shared by every document',
        actions: MASTER,
      },
      {
        key: 'Company/Branch setup',
        label: 'Company, Branch & Warehouse',
        description: 'Create and edit branches and warehouses',
        actions: MASTER,
      },
    ],
  },
  {
    key: 'REPORTS',
    label: 'Reports',
    resources: [
      { key: 'Trial Balance', label: 'Trial Balance', actions: REPORT },
      { key: 'Profit & Loss', label: 'Profit & Loss', actions: REPORT },
      { key: 'Centre Analysis', label: 'Cost centre reports', actions: REPORT },
      { key: 'Balance Sheet', label: 'Balance Sheet', actions: REPORT },
      { key: 'Cash Flow', label: 'Cash Flow', actions: REPORT },
      { key: 'Sales Reports', label: 'Sales Reports', actions: REPORT },
      { key: 'Purchase Reports', label: 'Purchase Reports', actions: REPORT },
      { key: 'Inventory Reports', label: 'Inventory Reports', actions: REPORT },
      { key: 'Expense Reports', label: 'Expense Reports', actions: REPORT },
      { key: 'Receipt Reports', label: 'Receipt Reports', actions: REPORT },
      { key: 'Payment Reports', label: 'Payment Reports', actions: REPORT },
      { key: 'Ledger Reports', label: 'Ledger Summary & Group Summary', actions: REPORT },
      { key: 'Outstanding Registers', label: 'Outstanding Receivables & Payables', actions: REPORT },
      { key: 'GSTR-1', label: 'GSTR-1', actions: REPORT },
      { key: 'GSTR-3B', label: 'GSTR-3B', actions: REPORT },
      { key: 'GST Reports', label: 'Other GST Reports', actions: REPORT },
      { key: 'TDS Reports', label: 'TDS Reports', actions: REPORT },
      { key: 'TCS Reports', label: 'TCS Reports', actions: REPORT },
    ],
  },
  {
    key: 'SETTINGS',
    label: 'Settings',
    description: 'Administration. Grant with care.',
    resources: [
      { key: 'Users', label: 'Users', actions: MASTER },
      { key: 'Roles', label: 'Roles & Permissions', actions: MASTER },
      { key: 'Company Profile', label: 'Company Profile', actions: SETTING },
      {
        key: 'AI Workspace', label: 'AI Workspace', actions: SETTING,
        description: 'Assign company-wide. View support draft activity and settings. Edit to manage consent and daily limits.',
      },
      { key: 'Tax Settings', label: 'Tax Settings', actions: SETTING },
      { key: 'Document Numbering', label: 'Document Numbering', actions: SETTING },
      { key: 'Document Templates', label: 'Document Templates', actions: SETTING },
      { key: 'Centre Settings', label: 'Cost & profit centre settings', actions: SETTING },
      {
        key: 'Company data',
        label: 'Company Data Export',
        description:
          'Take a copy of everything this company holds. Deliberately separate from Company Profile: ' +
          'somebody who may correct an address should not thereby be able to walk out with the customer list.',
        actions: [A.VIEW, A.EXPORT],
      },
      {
        key: 'Credentials',
        label: 'Credentials & API Keys',
        description:
          'The keys and tokens other systems use to reach this company: API keys, connectors, readers, directory sync. ' +
          'Directory-sync tokens also need Users, since they add people.',
        actions: [A.VIEW, A.CREATE, A.EDIT],
      },
      {
        key: 'Audit trail',
        label: 'Audit Trail',
        description: 'Read who changed what. There is nothing to grant beyond viewing: the trail cannot be edited.',
        actions: [A.VIEW, A.EXPORT],
      },
    ],
  },
  {
    key: 'PEOPLE',
    label: 'People',
    description: 'The staff directory: employee files, org structure and notes',
    resources: [
      ...['Announcements', 'Events', 'HR Cases', 'Assets', 'Benefits'].map((key) => ({ key, label: key, description: `${key} register`, actions: MASTER })),
      /* Talent (TALENT-DECISIONS.md): what each right now covers. Managers set goals, review and keep one-on-ones for their own team without Edit. */
      { key: 'Recruitment', label: 'Recruitment', description: 'Job openings, candidates, interviews and hires (Create alone asks for an opening; Edit opens it)', actions: MASTER },
      { key: 'Performance', label: 'Performance', description: 'Goals, review cycles, calibration and improvement plans (Edit is HR: cycles and final ratings)', actions: MASTER },
      { key: 'Learning', label: 'Learning', description: 'Trainings, who attends, certificates and renewals', actions: MASTER },
      {
        key: 'Employees',
        label: 'Employees',
        description: 'Employee files: personal and work details, tags, photo',
        actions: [A.VIEW, A.CREATE, A.EDIT, A.DELETE, A.EXPORT],
      },
      {
        key: 'Org Structure',
        label: 'Org structure',
        description: 'Departments, job positions and roles, employee and work types',
        actions: MASTER,
      },
      {
        key: 'Employee Notes',
        label: 'Employee notes',
        description: 'HR notes on a person\'s file',
        actions: MASTER,
      },
      {
        key: 'Documents',
        label: 'Documents',
        description: 'Files on a person\'s record. VIEW opens what the person can see; HR-only files need HR-only documents too; EDIT also opens restricted ones. A role kept to its own team opens only what the person can see, and no payslip but the holder\'s own',
        actions: MASTER,
      },
      {
        key: 'HR-only Documents',
        label: 'HR-only documents',
        description: 'Files marked HR only (offer letters, contracts, salary letters), company-wide, together with Documents VIEW. A read-only role goes without it',
        actions: [A.VIEW],
      },
      {
        key: 'Confidential Documents',
        label: 'Confidential documents',
        description: 'Files marked confidential (medical, disciplinary, legal). Only this grant opens them',
        actions: MASTER,
      },
      {
        key: 'Approvals',
        label: 'Approval rules',
        description: 'Who decides what, in which order, by when. Editing a rule writes a new version',
        actions: MASTER,
      },
      {
        key: 'Requests',
        label: 'Requests',
        description: 'Act on requests routed to you: approve, reject, ask for more, or withdraw your own',
        actions: [A.VIEW, A.CREATE, A.APPROVE],
      },
      {
        key: 'Lifecycle',
        label: 'Joining, changes and leaving',
        description: 'Invites before day one, joining and leaving plans, probation, changes and leaving',
        actions: [A.VIEW, A.CREATE, A.EDIT, A.APPROVE],
      },
      {
        key: 'Private Cases',
        label: 'Private cases',
        description: 'Take in a POSH complaint or a grievance and set up the committee. Opening a case needs more: being named on it. Company admins do not see cases unless named',
        actions: [A.VIEW, A.CREATE, A.EDIT],
      },
      {
        key: 'Privacy',
        label: 'Privacy',
        description: 'Who viewed what (statutory details, confidential documents, private-case opens as counts), the retention schedule and legal hold, the deletion review, and time-limited auditor access to named evidence',
        actions: [A.VIEW, A.EDIT, A.DELETE],
      },
      {
        key: 'Policies',
        label: 'Policies',
        description: 'The policy library: versions with effective dates, who each applies to, acceptance and reminders. Publishing follows the approval rule',
        actions: [A.VIEW, A.CREATE, A.EDIT, A.APPROVE],
      },
      {
        key: 'Expenses',
        label: 'Expenses and advances',
        description: 'Everyone\'s expense claims, advances and salary advances: see them and the reports (View), pay and settle them and set the categories (Edit), export for Books (Export). People always see their own; approvers see what waits on them',
        actions: [A.VIEW, A.EDIT, A.EXPORT],
      },
      {
        key: 'Statutory Details',
        label: 'Statutory details',
        description: 'Identifiers and statutory category: PAN, UAN, ESIC and bank from Payroll, Aadhaar (last four), passport, work permit. Shown masked; a full value needs Full identifiers',
        actions: [A.VIEW, A.EDIT],
      },
      {
        key: 'Full Identifiers',
        label: 'Full identifiers',
        description: 'Show a full PAN, UAN, ESIC, bank account, passport or work permit number, one at a time, with an authenticator code; every one is logged. Without it they stay masked',
        actions: [A.VIEW],
      },
    ],
  },
  {
    key: 'ATTENDANCE',
    label: 'Attendance',
    description: 'Shifts, holidays, daily attendance, corrections, overtime and leave',
    resources: [
      {
        key: 'Attendance Records',
        label: 'Attendance records',
        description: 'Everyone\'s days: mark, correct, validate (Approve) and export',
        actions: [A.VIEW, A.CREATE, A.EDIT, A.DELETE, A.APPROVE, A.EXPORT],
      },
      {
        key: 'Attendance Requests',
        label: 'Attendance requests',
        description: 'Missed punch, work from home, on duty and permission hours people ask for; Approve to decide, change or cancel them',
        actions: [A.VIEW, A.CREATE, A.APPROVE],
      },
      {
        key: 'Shifts',
        label: 'Shifts and assignments',
        description: 'Working patterns and who works which',
        actions: MASTER,
      },
      {
        key: 'Holidays',
        label: 'Holidays',
        description: 'The company\'s holiday calendar',
        actions: MASTER,
      },
      {
        key: 'My Attendance',
        label: 'My attendance',
        description: 'Clock in and out, see one\'s own days and leave, ask for a correction or time off',
        actions: [A.VIEW, A.CREATE],
      },
      {
        key: 'Leave Types',
        label: 'Leave types',
        description: 'Kinds of leave, paid or unpaid, and the days a year each gives',
        actions: MASTER,
      },
      {
        key: 'Attendance Devices',
        label: 'Biometric readers',
        description: 'Add readers by serial number, send them staff, match reader IDs to employees',
        actions: MASTER,
      },
      {
        key: 'Attendance Integrations',
        label: 'API keys and webhooks',
        description: 'Keys outside systems use to read attendance or send punches, and webhooks CLOR sends events to',
        actions: MASTER,
      },
      {
        key: 'Employee Portal',
        label: 'Employee portal and phone punch',
        description: 'Give employees portal activation codes, allow punching from a phone, and set the work sites (geofences) it works inside',
        actions: MASTER,
      },
      {
        key: 'Leave Requests',
        label: 'Leave requests and balances',
        description: 'Everyone\'s leave: apply on someone\'s behalf, Approve, cancel, set balances (Edit)',
        actions: [A.VIEW, A.CREATE, A.EDIT, A.APPROVE, A.EXPORT],
      },
    ],
  },
  {
    key: 'PAYROLL',
    label: 'Payroll',
    description: 'Salaries, statutory deductions and what they post to the books',
    resources: [
      {
        key: 'Salary Structures',
        label: 'Salary structures',
        description: 'Reusable salary templates and the components on them',
        actions: MASTER,
      },
      {
        key: 'Salary Assignments',
        label: 'Salary assignments',
        description: 'What an individual is paid, and from when',
        actions: MASTER,
        /*
         * Seeing that somebody has a salary is not the same as seeing the
         * figure. A payroll clerk preparing a run needs the list; only a
         * payroll manager needs the amounts. The same reasoning the invoice
         * resource already uses for discount and settlement.
         */
        fields: [
          { key: 'annualCtc', label: 'Salary amount', permLevel: 1 },
          { key: 'monthlyCtc', label: 'Monthly salary', permLevel: 1 },
        ],
      },
      {
        key: 'Salary Revisions',
        label: 'Salary revisions',
        description: 'Proposed raises, and approving them',
        actions: DOCUMENT_APPROVAL,
      },
      {
        key: 'Payroll Runs',
        label: 'Pay runs',
        description: 'Preparing, calculating, reviewing and approving a payroll',
        actions: DOCUMENT_APPROVAL,
      },
      {
        key: 'Salary Slips',
        label: 'Salary slips',
        description: 'Payslips and how each figure on them was reached',
        actions: [A.VIEW, A.EXPORT],
      },
      {
        key: 'Payroll Adjustments',
        label: 'Payroll adjustments',
        description: 'One-off bonuses, arrears and recoveries',
        actions: DOCUMENT_APPROVAL,
      },
      {
        key: 'Payroll Loans',
        label: 'Loans and advances',
        description: 'Money lent to staff and recovered from pay',
        actions: DOCUMENT_APPROVAL,
      },
      {
        key: 'Payroll Payments',
        label: 'Salary payments',
        description: 'Bank advice, payment files and marking salaries paid',
        actions: [A.VIEW, A.CREATE, A.EDIT, A.EXPORT],
      },
      {
        key: 'Payroll Posting',
        label: 'Payroll posting',
        description: 'Writing the payroll journal into the ledger',
        actions: [A.VIEW, A.CREATE],
      },
      {
        key: 'Employee Payroll Profile',
        label: 'Employee payroll details',
        description: 'Bank account, PAN, UAN and the statutory numbers',
        actions: MASTER,
        /*
         * A bank account number and a PAN are the two fields payroll holds
         * that are worth stealing. They are masked for everybody and revealed
         * only at this level, separately from the ordinary profile.
         */
        fields: [
          { key: 'bankAccountNumber', label: 'Bank account number', permLevel: 1 },
          { key: 'pan', label: 'PAN', permLevel: 1 },
          { key: 'taxDetails', label: 'Tax declaration details', permLevel: 1 },
        ],
      },
      {
        key: 'Payroll Settings',
        label: 'Payroll settings',
        description: 'Components, pay groups, periods, ledger mapping and statutory rules',
        actions: SETTING,
      },
      {
        key: 'Payroll Reports',
        label: 'Payroll reports',
        description: 'Salary register, cost summaries and statutory returns',
        actions: REPORT,
      },
    ],
  },
];

/** Flat list of every grantable permission, as (module, subModule, action). */
/** Field definitions for a resource, or an empty list. */
export const fieldsFor = (module: string, resource: string): FieldDef[] => {
  const mod = PERMISSION_CATALOG.find((m) => m.key === module);
  return mod?.resources.find((r) => r.key === resource)?.fields || [];
};

export const flattenCatalog = () => {
  const rows: Array<{ module: string; subModule: string; action: string }> = [];
  for (const m of PERMISSION_CATALOG) {
    for (const r of m.resources) {
      for (const a of r.actions) {
        rows.push({ module: m.key, subModule: r.key, action: a });
      }
    }
  }
  return rows;
};

/** `MODULE::Resource::ACTION` — the wire format used by the UI and /auth/me. */
export const permKey = (module: string, subModule: string | null, action: string) =>
  `${module}::${subModule || ''}::${action}`;

/** Guards writes: a role may only be granted permissions that exist in the catalog. */
const CATALOG_KEYS = new Set(flattenCatalog().map((r) => permKey(r.module, r.subModule, r.action)));
export const isKnownPermission = (module: string, subModule: string | null, action: string) =>
  CATALOG_KEYS.has(permKey(module, subModule, action));

/**
 * Preset role templates, equivalent to ERPNext's stock roles. Each lists the
 * permissions granted; anything not listed is denied.
 */
export type RolePreset = {
  label: string;
  description: string;
  /** Seeded role type: ADMIN | ACCOUNTANT | SALES | CUSTOM. */
  roleType: string;
  /** Odoo's "own documents only": reads are limited to rows the holder created. */
  ownDocumentsOnly?: boolean;
  /** The team heading the role picker files it under. */
  group: string;
  grants: Array<[string, string, string[]]>;
};

/*
 * The preset list follows the tiers the established products use, so a
 * business moving from them finds the roles it expects:
 *
 *   Odoo       — per app: User (own documents) / User (all documents) /
 *                Administrator; Accounting: Billing / Accountant / Adviser.
 *   ERPNext    — Manager / User per module, plus Auditor, HR & Payroll.
 *   QuickBooks — Reports only.
 *   Zoho Books — Admin, Staff, custom roles.
 *
 * "User" raises and edits; "Manager" additionally approves, deletes, exports
 * and maintains the module's masters. Every grant is a catalogue row, so a
 * preset can only ever hand out something a route actually checks.
 */
const USER = [A.VIEW, A.CREATE, A.EDIT];
const USER_EXPORT = [A.VIEW, A.CREATE, A.EDIT, A.EXPORT];
const READ = [A.VIEW, A.EXPORT];
// Branch/warehouse lists are reference data every document form needs.
const REFERENCE_DATA: Array<[string, string, string[]]> = [
  ['MASTERS', 'Company/Branch setup', [A.VIEW]],
  ['MASTERS', 'Items', [A.VIEW]],
  ['MASTERS', 'GST Rates', [A.VIEW]],
  ['MASTERS', 'Units of Measure', [A.VIEW]],
];

/*
 * What Viewer goes without (owner, 8 Nov 2026): read-only employee records, but no confidential or HR-only file,
 * no full identifier, nobody's privacy work or confidential case. (Payroll, statutory reports included, is left out
 * of Viewer as a whole; see the preset.)
 */
const VIEWER_WITHOUT = new Set([
  'PEOPLE::Confidential Documents',
  'PEOPLE::HR-only Documents',
  'PEOPLE::Full Identifiers',
  'PEOPLE::Privacy',
  'PEOPLE::Private Cases',
]);

export const ROLE_PRESETS: Record<string, RolePreset> = {
  ADMIN: {
    label: 'Administrator',
    group: 'Administration',
    description: 'Full access to every module, including users and roles',
    roleType: 'ADMIN',
    grants: PERMISSION_CATALOG.map((m) => [m.key, '*', ['*']] as [string, string, string[]]),
  },

  // ---- Accounting (Odoo: Billing / Accountant / Adviser) ----
  BILLING: {
    label: 'Billing Clerk',
    group: 'Accounting',
    description: 'Raise invoices, receipts and estimates; no ledger, no purchases',
    roleType: 'CUSTOM',
    grants: [
      ['SALES', 'Invoices', USER],
      ['SALES', 'Receipts', USER],
      ['SALES', 'Estimates', USER],
      ['SALES', 'Delivery Challans', USER],
      ['MASTERS', 'Customers', USER],
      ...REFERENCE_DATA,
    ],
  },
  ACCOUNTANT: {
    label: 'Accountant',
    group: 'Accounting',
    description: 'Full books and reporting; no user or role administration',
    roleType: 'ACCOUNTANT',
    grants: [
      ['SALES', '*', USER_EXPORT],
      ['PURCHASE', '*', USER_EXPORT],
      ['ACCOUNTING', '*', USER_EXPORT],
      ['CASHBANK', '*', USER_EXPORT],
      ['EXPENSES', '*', USER_EXPORT],
      ['INVENTORY', '*', [A.VIEW]],
      ['MASTERS', '*', USER],
      ['REPORTS', '*', READ],
      ['SETTINGS', 'Company Profile', [A.VIEW]],
      ['SETTINGS', 'Tax Settings', [A.VIEW]],
    ],
  },
  ACCOUNTS_MANAGER: {
    label: 'Accounts Manager',
    group: 'Accounting',
    description: 'Everything an Accountant does, plus approvals, deletions, tax and numbering settings',
    roleType: 'ACCOUNTANT',
    grants: [
      ['SALES', '*', ['*']],
      ['PURCHASE', '*', ['*']],
      ['ACCOUNTING', '*', ['*']],
      ['CASHBANK', '*', ['*']],
      ['EXPENSES', '*', ['*']],
      ['INVENTORY', '*', [A.VIEW, A.APPROVE, A.EXPORT]],
      ['MASTERS', '*', ['*']],
      ['REPORTS', '*', READ],
      ['SETTINGS', 'Company Profile', [A.VIEW]],
      ['SETTINGS', 'Tax Settings', [A.VIEW, A.EDIT]],
      ['SETTINGS', 'Document Numbering', [A.VIEW, A.EDIT]],
      ['SETTINGS', 'Document Templates', [A.VIEW, A.EDIT]],
      ['SETTINGS', 'Audit trail', READ],
    ],
  },

  // ---- Sales (Odoo: own documents / all documents / administrator) ----
  SALES_REP: {
    label: 'Sales Representative',
    group: 'Sales',
    description: 'Raise sales documents, but see only the ones they raised themselves',
    roleType: 'SALES',
    ownDocumentsOnly: true,
    grants: [
      ['SALES', '*', USER],
      ['MASTERS', 'Customers', USER],
      ['INVENTORY', '*', [A.VIEW]],
      ...REFERENCE_DATA,
    ],
  },
  SALES: {
    label: 'Sales User',
    group: 'Sales',
    description: 'Raise sales documents and see customers; no purchase or ledger access',
    roleType: 'SALES',
    grants: [
      ['SALES', '*', USER],
      ['MASTERS', 'Customers', USER],
      ['INVENTORY', '*', [A.VIEW]],
      ['REPORTS', 'Sales Reports', [A.VIEW]],
      ...REFERENCE_DATA,
    ],
  },
  SALES_MANAGER: {
    label: 'Sales Manager',
    group: 'Sales',
    description: 'All sales documents with approval, deletion and export; customers and salesmen',
    roleType: 'SALES',
    grants: [
      ['SALES', '*', ['*']],
      ['MASTERS', 'Customers', ['*']],
      ['MASTERS', 'Salesmen', ['*']],
      ['INVENTORY', '*', [A.VIEW]],
      ['REPORTS', 'Sales Reports', READ],
      ['REPORTS', 'GSTR-1', READ],
      ...REFERENCE_DATA,
    ],
  },

  // ---- Purchase (ERPNext: Purchase User / Purchase Manager) ----
  PURCHASE: {
    label: 'Purchase User',
    group: 'Purchase',
    description: 'Record bills and purchase orders and pay vendors; no sales or ledger access',
    roleType: 'CUSTOM',
    grants: [
      ['PURCHASE', 'Bills', USER],
      ['PURCHASE', 'Purchase Orders', USER],
      ['PURCHASE', 'Payments', USER],
      ['EXPENSES', 'Expenses', USER],
      ['MASTERS', 'Vendors', USER],
      ['INVENTORY', '*', [A.VIEW]],
      ...REFERENCE_DATA,
    ],
  },
  PURCHASE_MANAGER: {
    label: 'Purchase Manager',
    group: 'Purchase',
    description: 'All purchase documents with approval, deletion and export; debit notes and vendors',
    roleType: 'CUSTOM',
    grants: [
      ['PURCHASE', '*', ['*']],
      ['EXPENSES', '*', ['*']],
      ['MASTERS', 'Vendors', ['*']],
      ['INVENTORY', '*', [A.VIEW]],
      ['REPORTS', 'GSTR-3B', READ],
      ...REFERENCE_DATA,
    ],
  },

  // ---- Inventory (Odoo: User / Administrator) ----
  STORE: {
    label: 'Store Keeper',
    group: 'Inventory',
    description: 'Stock movements for the branches and warehouses assigned to the user',
    roleType: 'CUSTOM',
    grants: [
      ['INVENTORY', '*', USER],
      ['SALES', 'Invoices', [A.VIEW]],
      ['SALES', 'Delivery Challans', USER],
      ['PURCHASE', 'Bills', [A.VIEW]],
      ...REFERENCE_DATA,
    ],
  },
  STORE_MANAGER: {
    label: 'Store Manager',
    group: 'Inventory',
    description: 'All stock movements with approval and deletion; maintains items and units',
    roleType: 'CUSTOM',
    grants: [
      ['INVENTORY', '*', ['*']],
      ['SALES', 'Invoices', [A.VIEW]],
      ['SALES', 'Delivery Challans', ['*']],
      ['PURCHASE', 'Bills', [A.VIEW]],
      ['PURCHASE', 'Purchase Orders', [A.VIEW]],
      ['MASTERS', 'Items', ['*']],
      ['MASTERS', 'Units of Measure', ['*']],
      ['MASTERS', 'Company/Branch setup', [A.VIEW]],
      ['MASTERS', 'GST Rates', [A.VIEW]],
    ],
  },

  // ---- People (ERPNext HRMS: HR User / HR Manager; owner, 8 Nov 2026) ----
  /*
   * Aligned with ERPNext HRMS's stock doctype permissions (PR body: the mapping table), additively: what ERPNext
   * gives HR User on Department, Designation, Leave Type, Attendance, Shift Type and Assignment, Job Opening,
   * Appraisal, Training Event, Employee Grievance and Expense Claim is here too. Two things differ on purpose:
   * HR User does not approve leave (the owner's decision; ERPNext lets it submit a Leave Application), and
   * deciding attendance requests and deleting attendance stay with HR Manager and the person's manager.
   */
  HR_USER: {
    label: 'HR User',
    group: 'People',
    description: 'Keep employee files, documents and notes, attendance, shifts and leave types up to date, and raise leave; HR Manager approves leave',
    roleType: 'CUSTOM',
    grants: [
      ['PEOPLE', 'Employees', USER_EXPORT],
      ['PEOPLE', 'Org Structure', USER],
      ['PEOPLE', 'Employee Notes', USER],
      ['PEOPLE', 'Documents', USER],
      ['PEOPLE', 'HR-only Documents', [A.VIEW]],
      ['PEOPLE', 'Statutory Details', [A.VIEW]],
      ['PEOPLE', 'Full Identifiers', [A.VIEW]],
      ['PEOPLE', 'Requests', [A.VIEW, A.CREATE, A.APPROVE]],
      ['PEOPLE', 'Lifecycle', [A.VIEW, A.CREATE, A.EDIT]],
      ['PEOPLE', 'Policies', [A.VIEW, A.CREATE, A.EDIT]],
      ['PEOPLE', 'Recruitment', USER],
      ['PEOPLE', 'Performance', USER],
      ['PEOPLE', 'Learning', [A.VIEW, A.EDIT]],
      ['PEOPLE', 'HR Cases', USER],
      ['PEOPLE', 'Expenses', [A.VIEW]],
      /* Leave is HR's (founder, 22 Oct 2026): People's leave screens are gated on these (review R-12). Raising and
         correcting leave, never approving it: HR Manager approves (owner, 8 Nov 2026). */
      ['ATTENDANCE', 'Leave Requests', [A.VIEW, A.CREATE, A.EDIT]],
      ['ATTENDANCE', 'Leave Types', USER],
      ['ATTENDANCE', 'Holidays', [A.VIEW]],
      ['ATTENDANCE', 'Attendance Records', [A.VIEW, A.CREATE, A.EDIT, A.EXPORT]],
      ['ATTENDANCE', 'Shifts', USER],
      /* Their own leave and check-in (People audit, 30 Oct 2026, gap 3): VIEW alone showed the buttons and the
         server refused them. HR Manager and Team Manager carry the same; migration 20261102090000 fixes old roles. */
      ['ATTENDANCE', 'My Attendance', [A.VIEW, A.CREATE]],
      /* Attendance requests (work from home, on duty, missed punch) are Time & Leave's too. */
      ['ATTENDANCE', 'Attendance Requests', [A.VIEW, A.CREATE]],
    ],
  },
  HR_MANAGER: {
    label: 'HR Manager',
    group: 'People',
    description: 'Everything in People: employee files, confidential documents, policies, privacy requests and confidential cases; approves leave',
    roleType: 'CUSTOM',
    grants: [
      ['PEOPLE', 'Employees', ['*']],
      ['PEOPLE', 'Org Structure', ['*']],
      ['PEOPLE', 'Employee Notes', ['*']],
      ['PEOPLE', 'Documents', ['*']],
      ['PEOPLE', 'HR-only Documents', ['*']],
      ['PEOPLE', 'Confidential Documents', ['*']],
      ['PEOPLE', 'Statutory Details', ['*']],
      ['PEOPLE', 'Full Identifiers', ['*']],
      ['PEOPLE', 'Approvals', ['*']],
      ['PEOPLE', 'Requests', ['*']],
      ['PEOPLE', 'Lifecycle', ['*']],
      ['PEOPLE', 'Expenses', ['*']],
      /* Owner, 8 Nov 2026: policies, privacy requests (Privacy controls: retention, deletion review, auditor access) and confidential cases. */
      ['PEOPLE', 'Policies', ['*']],
      ['PEOPLE', 'Privacy', ['*']],
      ['PEOPLE', 'Private Cases', ['*']],
      ...['Announcements', 'Events', 'Recruitment', 'Performance', 'Learning', 'HR Cases', 'Assets', 'Benefits'].map((key) => ['PEOPLE', key, ['*']] as [string, string, string[]]),
      /* Leave, holidays and the employee app are HR's too (review R-12). HR Manager approves leave (owner, 8 Nov 2026). */
      ['ATTENDANCE', 'Leave Requests', ['*']],
      ['ATTENDANCE', 'Leave Types', ['*']],
      ['ATTENDANCE', 'Holidays', ['*']],
      ['ATTENDANCE', 'My Attendance', [A.VIEW, A.CREATE]],
      ['ATTENDANCE', 'Employee Portal', ['*']],
      ['ATTENDANCE', 'Attendance Requests', ['*']],
      /* In a business of one to twenty, HR runs attendance (audit 7 Nov 2026, #4): everyone's days, the muster
         roll and month close (Records), and shifts, as ERPNext's HR Manager has Attendance and Shift Type /
         Assignment. Readers stay with the Attendance Manager. Migration 20261121090000_attendance_role_grants
         gives roles still exactly the old template the same. */
      ['ATTENDANCE', 'Attendance Records', ['*']],
      ['ATTENDANCE', 'Shifts', ['*']],
    ],
  },
  TEAM_MANAGER: {
    label: 'Team Manager',
    group: 'People',
    description: 'Their own team only: the people who report to them, the documents those people can see themselves (never HR-only files or payslips), joining and leaving tasks, and their goals, reviews and improvement plans; no statutory details',
    roleType: 'CUSTOM',
    ownDocumentsOnly: true,
    grants: [
      ['PEOPLE', 'Employees', [A.VIEW]],
      ['PEOPLE', 'Documents', [A.VIEW]],
      ['PEOPLE', 'Org Structure', [A.VIEW]],
      ['PEOPLE', 'Requests', [A.VIEW, A.CREATE, A.APPROVE]],
      ['PEOPLE', 'Lifecycle', [A.VIEW, A.EDIT]],
      ['PEOPLE', 'Policies', [A.VIEW]],
      /* Goals, reviews and improvement plans for their own team (People Talent): every manager save there needs
         Performance VIEW, and the services decide whom a manager may act on. Edit stays HR's (cycles, final ratings). */
      ['PEOPLE', 'Performance', [A.VIEW]],
      ['ATTENDANCE', 'Leave Requests', [A.VIEW, A.APPROVE]],
      ['ATTENDANCE', 'Attendance Requests', [A.VIEW, A.APPROVE]],
      ['ATTENDANCE', 'My Attendance', [A.VIEW, A.CREATE]],
      /* Their team today: who is in, late or not in (audit #3). Read only, and team-scoped on every Records
         route (ownDocumentsOnly); the company-wide reports and month close refuse a team-scoped role. */
      ['ATTENDANCE', 'Attendance Records', [A.VIEW]],
    ],
  },
  COMPLIANCE_OFFICER: {
    label: 'Compliance Officer',
    group: 'People',
    description: 'Obligations, proof, policy reads and statutory details: read the people records, change the compliance work',
    roleType: 'CUSTOM',
    grants: [
      ['PEOPLE', 'Employees', [A.VIEW, A.EXPORT]],
      ['PEOPLE', 'Org Structure', [A.VIEW]],
      ['PEOPLE', 'Documents', [A.VIEW]],
      ['PEOPLE', 'HR-only Documents', [A.VIEW]],
      ['PEOPLE', 'Statutory Details', [A.VIEW]],
      ['PEOPLE', 'Full Identifiers', [A.VIEW]],
      ['ATTENDANCE', 'Employee Portal', [A.VIEW]],
      ['SETTINGS', 'Audit trail', [A.VIEW, A.EXPORT]],
    ],
  },
  IT_ADMIN: {
    label: 'IT Administrator',
    group: 'People',
    description: 'Joiner, mover and leaver tasks for IT, and the assets register; no personal or statutory details',
    roleType: 'CUSTOM',
    grants: [
      ['PEOPLE', 'Employees', [A.VIEW]],
      ['PEOPLE', 'Lifecycle', [A.VIEW, A.EDIT]],
      ['PEOPLE', 'Policies', [A.VIEW]],
      ['PEOPLE', 'Requests', [A.VIEW, A.APPROVE]],
      ['PEOPLE', 'Assets', ['*']],
    ],
  },
  EXTERNAL_AUDITOR: {
    label: 'External Auditor',
    group: 'Read-only',
    description: 'Read the audit trail, and only the documents named in a time-limited audit grant (PRV-06); nothing personal, nothing editable',
    roleType: 'CUSTOM',
    grants: [
      /* No Documents grant: that opened every employee-visible and HR-only file. Documents come through an AuditorGrant only. */
      ['SETTINGS', 'Audit trail', [A.VIEW, A.EXPORT]],
    ],
  },

  // ---- Attendance ----
  EMPLOYEE_SELF_SERVICE: {
    label: 'Employee (self-service)',
    group: 'Attendance',
    description: 'Clock in and out, see their own attendance and leave, ask for corrections and time off',
    roleType: 'CUSTOM',
    grants: [['ATTENDANCE', 'My Attendance', [A.VIEW, A.CREATE]]],
  },
  ATTENDANCE_MANAGER: {
    label: 'Attendance Manager',
    group: 'Attendance',
    description: 'Run attendance: shifts, holidays, everyone\'s days, validation, overtime, requests and leave',
    roleType: 'CUSTOM',
    grants: [
      ['ATTENDANCE', 'Attendance Records', ['*']],
      ['ATTENDANCE', 'Attendance Requests', ['*']],
      ['ATTENDANCE', 'Shifts', ['*']],
      ['ATTENDANCE', 'Holidays', ['*']],
      ['ATTENDANCE', 'My Attendance', ['*']],
      ['ATTENDANCE', 'Leave Types', ['*']],
      ['ATTENDANCE', 'Leave Requests', ['*']],
      ['ATTENDANCE', 'Attendance Devices', ['*']],
      ['ATTENDANCE', 'Attendance Integrations', ['*']],
      ['ATTENDANCE', 'Employee Portal', ['*']],
      ['PEOPLE', 'Employees', [A.VIEW]],
    ],
  },

  // ---- Payroll (ERPNext: HR User / HR Manager) ----
  PAYROLL_USER: {
    label: 'Payroll User',
    group: 'Payroll',
    description: 'Prepare payroll: structures, assignments, runs and adjustments; no approval or posting',
    roleType: 'CUSTOM',
    grants: [
      ['PAYROLL', 'Salary Structures', USER],
      ['PAYROLL', 'Salary Assignments', USER],
      ['PAYROLL', 'Salary Revisions', USER],
      ['PAYROLL', 'Payroll Runs', USER],
      ['PAYROLL', 'Salary Slips', READ],
      ['PAYROLL', 'Payroll Adjustments', USER],
      ['PAYROLL', 'Payroll Loans', USER],
      ['PAYROLL', 'Employee Payroll Profile', USER],
      ['PAYROLL', 'Payroll Settings', [A.VIEW]],
      ['PAYROLL', 'Payroll Reports', [A.VIEW]],
      ['MASTERS', 'Company/Branch setup', [A.VIEW]],
    ],
  },
  PAYROLL_MANAGER: {
    label: 'Payroll Manager',
    group: 'Payroll',
    description: 'Run, approve, pay and post payroll; payroll settings and reports',
    roleType: 'CUSTOM',
    grants: [
      ['PAYROLL', '*', ['*']],
      ['MASTERS', 'Company/Branch setup', [A.VIEW]],
    ],
  },

  // ---- Read-only (ERPNext: Auditor; QuickBooks: Reports only) ----
  AUDITOR: {
    label: 'Auditor',
    group: 'Read-only',
    description: 'Read and export every book, document, report and the audit trail, and the employee list with joining and leaving dates; no employee documents or identifiers; change nothing',
    roleType: 'CUSTOM',
    grants: [
      /* Owner, 8 Nov 2026: read-only People, the list with joining and leaving dates; no documents, no identifiers. */
      ['PEOPLE', 'Employees', READ],
      ['PEOPLE', 'Org Structure', [A.VIEW]],
      ['SALES', '*', READ],
      ['PURCHASE', '*', READ],
      ['INVENTORY', '*', READ],
      ['ACCOUNTING', '*', READ],
      ['CASHBANK', '*', READ],
      ['EXPENSES', '*', READ],
      ['MASTERS', '*', [A.VIEW]],
      ['REPORTS', '*', READ],
      ['SETTINGS', 'Company Profile', [A.VIEW]],
      ['SETTINGS', 'Tax Settings', [A.VIEW]],
      ['SETTINGS', 'Company data', READ],
      ['SETTINGS', 'Audit trail', READ],
    ],
  },
  REPORTS_ONLY: {
    label: 'Reports Only',
    group: 'Read-only',
    description: 'Financial and GST reports, nothing else',
    roleType: 'CUSTOM',
    grants: [['REPORTS', '*', READ]],
  },
  VIEWER: {
    label: 'Viewer',
    group: 'Read-only',
    description: 'Read-only across the product, except salaries; employee records included, but no confidential or HR-only documents, and PAN, Aadhaar, UAN and bank stay masked',
    roleType: 'CUSTOM',
    /*
     * Not Payroll (audit 7 Nov 2026, #8): read-only there is every payslip, CTC,
     * report and full PAN. Somebody who should see salaries is given a Payroll
     * role, on purpose. Existing Viewer roles: platform migration 20261107100100_viewer_without_payroll.
     * In People, not the resources VIEWER_WITHOUT names (owner, 8 Nov 2026); migration
     * 20261116090000_people_role_templates_erpnext.
     */
    grants: PERMISSION_CATALOG.filter((m) => m.key !== 'PAYROLL').flatMap((m) =>
      m.resources
        .filter((r) => r.actions.includes(A.VIEW) && !VIEWER_WITHOUT.has(`${m.key}::${r.key}`))
        .map((r) => [m.key, r.key, [A.VIEW]] as [string, string, string[]])
    ),
  },
};

/**
 * The picker heading for a role: its stock preset's team when it is one,
 * Administration for any other ADMIN role (the auto-created Owner), and
 * Custom for everything an organisation made itself.
 */
export const roleGroup = (role: { name: string; roleType: string }) => {
  const preset = Object.values(ROLE_PRESETS).find((p) => p.label.toLowerCase() === String(role.name).toLowerCase());
  if (preset) return preset.group;
  return role.roleType === 'ADMIN' ? 'Administration' : 'Custom';
};

/** Expands a preset's wildcards into concrete catalog rows. */
export const expandPreset = (presetKey: string) => {
  const preset = ROLE_PRESETS[presetKey];
  if (!preset) return [];

  const out: Array<{ module: string; subModule: string; action: string }> = [];
  for (const [moduleKey, resourceKey, actions] of preset.grants) {
    const mod = PERMISSION_CATALOG.find((m) => m.key === moduleKey);
    if (!mod) continue;
    const resources = resourceKey === '*' ? mod.resources : mod.resources.filter((r) => r.key === resourceKey);
    for (const r of resources) {
      const wanted = actions.includes('*') ? r.actions : r.actions.filter((a) => actions.includes(a));
      for (const a of wanted) out.push({ module: mod.key, subModule: r.key, action: a });
    }
  }
  return out;
};

/**
 * How a role named after a stock template stands against that template today (owner, 8 Nov 2026). A migration that
 * changes a template brings along only the roles nobody changed; a role someone did change is left as it is, and
 * this says so on the roles screen: what the template now has that the role lacks, and what the role has besides.
 * Null for a role not named after a template (the Owner, a role made here) or one that is branch-only.
 */
export const templateDrift = (role: { name: string; branchId?: string | null }, held: Iterable<string>) => {
  if (role.branchId) return null;
  const entry = Object.entries(ROLE_PRESETS).find(([key, p]) => key !== 'ADMIN' && p.label.toLowerCase() === String(role.name).toLowerCase());
  if (!entry) return null;
  const [key, preset] = entry;
  const want = new Set(expandPreset(key).map((r) => permKey(r.module, r.subModule, r.action)));
  const have = new Set([...held].filter((k) => CATALOG_KEYS.has(k)));
  const missing = [...want].filter((k) => !have.has(k)).sort();
  const extra = [...have].filter((k) => !want.has(k)).sort();
  return { key, label: preset.label, matches: !missing.length && !extra.length, missing, extra };
};
