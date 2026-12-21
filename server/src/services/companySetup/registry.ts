import type { AreaModule } from './types.js';
import { appsArea } from './areas/apps.js';
import { rolesArea } from './areas/roles.js';
import { listsArea } from './areas/lists.js';
import { leaveArea } from './areas/leave.js';
import { holidaysArea } from './areas/holidays.js';
import { payArea } from './areas/pay.js';

/**
 * Every setup area, in apply order (KTD2): switches and roles, then People's
 * lists, holidays and leave, then pay. The Books areas (chart of accounts,
 * number series, e-invoice settings, masters, parties and items: U7) join this
 * list with `offered: false` until the Books developer agrees, then after pay.
 */
export const AREAS: AreaModule[] = [appsArea, rolesArea, listsArea, holidaysArea, leaveArea, payArea];

export const areaByKey = new Map(AREAS.map((a) => [a.key, a]));

/** The areas the picker shows. */
export const offeredAreas = () => AREAS.filter((a) => a.offered);

/** What the picker shows for each offered area (U4): plain label, one line, and whether it starts unticked from the sample (R5). */
export const pickerAreas = () =>
  offeredAreas().map((a) => ({ key: a.key, label: a.label, description: a.description, sampleDefaultOff: Boolean(a.sampleDefaultOff) }));

/** Keys that are not offered areas; empty when every key is one. */
export function unknownAreas(keys: unknown): string[] {
  const offered = new Set(offeredAreas().map((a) => a.key));
  return (Array.isArray(keys) ? keys : []).map(String).filter((k) => !offered.has(k));
}

/** The given keys, known and offered only, in apply order. */
export function orderAreas(keys: unknown): string[] {
  const want = new Set(Array.isArray(keys) ? keys.map(String) : []);
  return AREAS.filter((a) => a.offered && want.has(a.key)).map((a) => a.key);
}

/**
 * Tables that hold a company's records, never its setup (R4, KTD8). No area may
 * name one; a test holds every area's `tables` against this list.
 */
export const RECORD_TABLES = new Set([
  'accounting.Invoice',
  'accounting.InvoiceItem',
  'accounting.Bill',
  'accounting.Voucher',
  'accounting.VoucherLine',
  'accounting.LedgerEntry',
  'accounting.JournalEntry',
  'accounting.Payment',
  'accounting.StockLedger',
  'accounting.Document',
  'people.Employee',
  'people.LeaveRequest',
  'people.LeaveAllocation',
  'people.LeaveAdjustment',
  'people.LeaveYearEnd',
  'people.LeaveBlock',
  'people.AttendanceDay',
  'people.AttendancePunch',
  'people.AttendanceRecord',
  'people.EmployeeDocument',
  'people.Document',
  'payroll.PayrollRun',
  'payroll.Payslip',
  'payroll.PayslipLine',
  'payroll.EmployeeSalary',
  'payroll.SalaryComponentEmployee',
  'payroll.BankDetail',
  'platform.CompanySetupWork',
  'platform.SupportTicket',
  'platform.SupportMessage',
  'platform.SupportGrant',
  'platform.User',
  'platform.Session',
  'platform.Credential',
  'platform.AuditLog',
  'platform.StoredFile',
]);

/**
 * The prefixes that mark a record table wherever it lives: anything about an
 * employee (an employee type is a list, not a record), a payslip or run, attendance punches or days, balances, files.
 */
export const RECORD_PATTERNS = [/^Employee(?!Type$)/, /Employee$/, /Payslip/, /PayrollRun/, /Attendance(Day|Punch|Record|Log)/, /Leave(Request|Allocation|Adjustment|Balance)/, /Invoice/, /Voucher/, /Ledger(Entry|Line)/, /Document/, /File/, /Bank/];
