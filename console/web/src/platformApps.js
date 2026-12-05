import { BookOpen, Building2, CalendarClock, ClipboardCheck, FileText, Headset, ReceiptText, Rocket, ShieldCheck, UserPlus, Users, Wallet } from 'lucide-react';

import peopleCover from '../../../website/public/people/people-hr-700.webp?url';
import attendanceCover from '../../../website/public/people/attendance-reader-700.webp?url';
import payrollCover from '../../../website/public/people/payroll-payslip-560.webp?url';
import booksCover from '../../../website/public/people/books-invoice-560.webp?url';
import peopleExample from '../../../docs/people/design-v1/evidence/access/hr-my-leave-after-390.png?url';
import attendanceExample from '../../../docs/people/design-v1/evidence/access/manager-my-attendance-1440.png?url';
import payrollExample from '../../../docs/people/design-v1/evidence/expenses-advances/B16-desktop-payroll-adjustments.png?url';
import booksExample from '../../../website/films/books/public/app/invoice.webp?url';

/** Public CLOR product artwork and example workflows. Operational status comes from Overview. */
export const PLATFORM_APPS = [
  {
    id: 'people', name: 'People', icon: Users, cover: peopleCover, example: peopleExample,
    summary: 'Employee records and leave', handoff: 'Employee records',
    url: 'https://people.clor.in/', exampleLabel: 'My leave screen',
    workflow: ['Create employee records', 'Set company policies', 'Manage leave and HR requests'],
  },
  {
    id: 'attendance', name: 'Attendance', icon: CalendarClock, cover: attendanceCover, example: attendanceExample,
    summary: 'Clock-ins, shifts, and time', handoff: 'Time and leave inputs',
    url: 'https://attendance.clor.in/', exampleLabel: 'My attendance screen in People',
    workflow: ['Clock in or out', 'Review time and exceptions', 'Close the attendance period'],
  },
  {
    id: 'payroll', name: 'Payroll', icon: Wallet, cover: payrollCover, example: payrollExample,
    summary: 'Pay runs and payslips', handoff: 'Pay runs',
    url: 'https://payroll.clor.in/', exampleLabel: 'Payroll adjustments screen',
    workflow: ['Review pay inputs', 'Calculate and approve pay', 'Issue payslips'],
  },
  {
    id: 'books', name: 'Books', icon: ReceiptText, cover: booksCover, example: booksExample, logoId: 'accounting',
    summary: 'Invoices, payments, and accounts', handoff: 'Payroll journal',
    url: 'https://books.clor.in/', exampleLabel: 'Example tax invoice',
    workflow: ['Record an invoice', 'Record the payment', 'Review the ledger and reports'],
  },
  {
    id: 'admin', name: 'Admin Centre', icon: Building2, summary: 'Company setup, roles, and access',
    url: 'https://app.clor.in/',
    workflow: ['Invite a member', 'Assign roles and apps', 'Member opens their workspace'],
    workflowIcons: [UserPlus, ShieldCheck, Building2],
  },
  {
    id: 'ops', name: 'Ops Portal', icon: Headset, summary: 'Customer support and daily operations',
    url: 'https://ops.clor.in/',
    workflow: ['Open a customer ticket', 'Investigate the issue', 'Reply and resolve'],
    workflowIcons: [Headset, ClipboardCheck, FileText],
  },
  {
    id: 'console', name: 'Engineering Console', icon: Rocket, summary: 'Platform health, reviews, and releases',
    url: '/',
    workflow: ['Run automated checks', 'Review the change', 'Approve and release'],
    workflowIcons: [ClipboardCheck, BookOpen, Rocket],
  },
];
