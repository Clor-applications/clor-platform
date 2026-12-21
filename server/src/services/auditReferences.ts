import type { Request } from 'express';
import { PermissionAction } from '../constants/enums.js';
import { authorize } from '../middleware/rbac.js';
import { payrollPrisma } from '../utils/payrollPrisma.js';
import { peoplePrisma } from '../utils/peoplePrisma.js';
import { prisma } from '../utils/prisma.js';
import { ownDocsWhere } from './access.js';
import { teamScope } from './people/scope.js';

type Reference = { id: string; entities: string[]; label: string };
type SourceRow = { id: string; label: string; employeeId?: string | null };

/** Resolve record labels using the source screen's read grants and company scope. */
export async function auditReferences(req: Request, lookup: { query: string; app?: string } | { entries: { entity: string; entityId: string }[] }, reportBranches?: string[]): Promise<Reference[]> {
  const { accountId, orgId } = req.tenant!;
  const allowedBranchIds = req.tenant!.allowedBranchIds.filter(id => !reportBranches || reportBranches.includes(id));
  const company = { accountId, orgId };
  const query = 'query' in lookup ? lookup.query : '';
  const entries = 'entries' in lookup ? lookup.entries : null;
  const app = 'app' in lookup ? lookup.app : undefined;
  if ((!entries && (query.length < 2 || app === 'company' || app === 'attendance-only')) || (entries && !entries.length)) return [];
  const scope = await teamScope(req);
  const personFilter = scope.all ? {} : { in: scope.ids };
  const may = async (module: string, resource: string) => !(await authorize(req, module, PermissionAction.VIEW, resource));
  const maySeeEmployees = await may('PEOPLE', 'Employees');
  const matchingEmployees = query && maySeeEmployees ? await peoplePrisma.employee.findMany({
    where: { ...company, id: personFilter, anonymisedAt: null, code: { contains: query, mode: 'insensitive' } }, select: { id: true }, take: 100,
  }) : [];
  const employeeIds = matchingEmployees.map((employee) => employee.id);
  const search = { contains: query, mode: 'insensitive' as const };
  const byId = (ids: string[]) => entries ? { id: { in: ids } } : {};
  const byEmployee = employeeIds.length ? { employeeId: { in: employeeIds } } : null;
  const payrollBranch = { OR: [{ branchId: null }, { branchId: { in: allowedBranchIds } }] };
  const booksScope = { ...company, branchId: { in: allowedBranchIds }, ...ownDocsWhere(req) };
  const invoiceReferences = async (ids: string[]) => ids.length && await may('SALES', 'Invoices') ? await prisma.invoice.findMany({
    where: { ...booksScope, id: { in: ids } }, select: { id: true, number: true },
  }) : [];
  const add = async (entities: string[], module: string, resource: string, find: (ids: string[]) => Promise<SourceRow[]>): Promise<Array<SourceRow & { entities: string[] }>> => {
    if (app && (app === 'accounting' ? !['SALES', 'PURCHASE'].includes(module) : app === 'attendance' ? module !== 'PEOPLE' : module.toLowerCase() !== app)) return [];
    const ids = entries ? [...new Set(entries.filter((entry) => entities.includes(entry.entity)).map((entry) => entry.entityId).filter(Boolean))] : [];
    if ((entries && !ids.length) || !(await may(module, resource))) return [];
    return (await find(ids)).map((row) => ({ ...row, entities }));
  };
  const rows = (await Promise.all([
    add(['CREDIT_NOTE', 'ACCOUNTING_CREDIT_NOTE'], 'SALES', 'Credit Notes', async (ids) => {
      const notes = await prisma.creditNote.findMany({ where: { ...booksScope, ...byId(ids), ...(query ? { number: search } : {}) }, select: { id: true, number: true, againstDocId: true }, take: 200 });
      const invoices = new Map((await invoiceReferences(notes.flatMap((note) => note.againstDocId ? [note.againstDocId] : []))).map((invoice) => [invoice.id, invoice.number]));
      return notes.map((note) => ({ id: note.id, label: [note.number, invoices.get(note.againstDocId || '')].filter(Boolean).join(' · ') }));
    }),
    add(['RECEIPT', 'PAYMENT', 'ACCOUNTING_PAYMENT'], 'SALES', 'Receipts', async (ids) => {
      const receipts = await prisma.payment.findMany({ where: { ...booksScope, ...byId(ids), direction: 'RECEIPT', ...(query ? { number: search } : {}) },
        select: { id: true, number: true, allocations: { where: { docType: 'INVOICE' }, select: { docId: true } } }, take: 200 });
      const invoices = new Map((await invoiceReferences(receipts.flatMap((receipt) => receipt.allocations.map((allocation) => allocation.docId)))).map((invoice) => [invoice.id, invoice.number]));
      return receipts.map((receipt) => ({ id: receipt.id, label: [receipt.number, ...new Set(receipt.allocations.map((allocation) => invoices.get(allocation.docId)).filter(Boolean))].join(' · ') }));
    }),
    add(['PAYROLL_RUN'], 'PAYROLL', 'Payroll Runs', async (ids) => (await payrollPrisma.payrollRun.findMany({
      where: { ...company, ...payrollBranch, ...byId(ids), ...(query ? { number: search } : {}) }, select: { id: true, number: true }, take: 200,
    })).map(({ id, number }) => ({ id, label: number }))),
    add(['PAYROLL_LOAN'], 'PAYROLL', 'Payroll Loans', async (ids) => (await payrollPrisma.payrollLoan.findMany({
      where: { ...company, ...byId(ids), AND: [payrollBranch, { employeeId: personFilter }, ...(query ? [{ OR: [{ number: search }, ...(byEmployee ? [byEmployee] : [])] }] : [])] },
      select: { id: true, number: true, employeeId: true }, take: 200,
    })).map(({ id, number, employeeId }) => ({ id, label: number, employeeId }))),
    add(['PEOPLE_POLICIE', 'PEOPLE_POLICY'], 'PEOPLE', 'Policies', async (ids) => (await peoplePrisma.policy.findMany({
      where: { ...company, ...byId(ids), ...(query ? { title: search } : {}) }, select: { id: true, title: true }, take: 200,
    })).map(({ id, title }) => ({ id, label: title }))),
    add(['PEOPLE_DESK'], 'PEOPLE', 'HR Cases', async (ids) => (await peoplePrisma.deskRequest.findMany({
      where: { ...company, ...byId(ids), employeeId: personFilter, status: { not: 'MOVED' }, ...(query ? { OR: [{ subject: search }, ...(byEmployee ? [byEmployee] : [])] } : {}) },
      select: { id: true, subject: true, employeeId: true }, take: 200,
    })).map(({ id, subject, employeeId }) => ({ id, label: subject, employeeId }))),
    add(['PEOPLE_REQUEST', 'ApprovalRequest'], 'PEOPLE', 'Approvals', async (ids) => {
      if (!(await may('PEOPLE', 'Requests'))) return [];
      const result = await peoplePrisma.approvalRequest.findMany({
        where: { ...company, ...byId(ids), subjectEmployeeId: personFilter, requestType: { not: 'LEAVING' },
          ...(query ? { OR: [{ title: search }, { subjectEmployeeId: { in: employeeIds } }] } : {}) },
        select: { id: true, title: true, subjectEmployeeId: true }, take: 200,
      });
      return result.map(({ id, title, subjectEmployeeId }) => ({ id, label: title, employeeId: subjectEmployeeId }));
    }),
    add(['PEOPLE_DATA_REQUEST'], 'PEOPLE', 'Employees', async (ids) => !scope.all || (query && !byEmployee) ? [] : (await peoplePrisma.dataRequest.findMany({
      where: { ...company, ...byId(ids), ...(query && byEmployee ? byEmployee : {}) }, select: { id: true, employeeId: true }, take: 200,
    })).map(({ id, employeeId }) => ({ id, label: '', employeeId }))),
    add(['PEOPLE_TASK', 'ChecklistTask'], 'PEOPLE', 'Employees', async (ids) => (await peoplePrisma.checklistTask.findMany({
      where: { ...company, ...byId(ids), employeeId: personFilter, kind: { notIn: ['LEAVING', 'LEAVING_WITHDRAWN'] },
        ...(query ? { OR: [{ title: search }, ...(byEmployee ? [byEmployee] : [])] } : {}) },
      select: { id: true, title: true, employeeId: true }, take: 200,
    })).map(({ id, title, employeeId }) => ({ id, label: title, employeeId }))),
  ])).flat();
  const relatedIds = [...new Set(rows.flatMap((row) => row.employeeId ? [row.employeeId] : []))];
  const employees = maySeeEmployees && relatedIds.length ? await peoplePrisma.employee.findMany({ where: { ...company, id: { in: relatedIds }, anonymisedAt: null }, select: { id: true, code: true } }) : [];
  const codeOf = new Map(employees.map(({ id, code }) => [id, code]));
  return rows.map(({ id, label, employeeId, entities }) => ({ id, label: [label, codeOf.get(employeeId || '')].filter(Boolean).join(' · '), entities }));
}
