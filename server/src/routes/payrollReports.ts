import { Router } from 'express';

import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { payrollPrisma } from '../utils/payrollPrisma.js';
import { peoplePrisma } from '../utils/peoplePrisma.js';
import { PAYROLL_MODULE, PAYROLL_RESOURCE, payrollRouteOk } from '../services/payroll/guards.js';
import { PAYABLE_RUN, snapshotPerson } from '../services/payroll/payment.js';
import { round2 } from '../utils/money.js';
import { buildFilings } from '../services/payroll/filings.js';
import { employerFor, form24q, taxYear } from '../services/payroll/form16.js';
import { BSR, ISO_DAY, MONTH, SERIAL, challansFor, inYear, tdsMonths, type ChallanRow } from '../services/payroll/tdsChallans.js';
import { recordAudit } from '../services/auditTrail.js';
import { todayIst } from '../utils/istDate.js';
import { isWageCycle } from '../services/payroll/run.js';

/**
 * Payroll reports.
 *
 * Every report here is read from payslips, which are immutable. A report that
 * recomputed from today's structures and rates would answer a different
 * question each time it was run, and "what did we pay in March" has exactly one
 * right answer. So nothing in this file calculates anything — it reads what was
 * calculated, and arranges it.
 *
 * The consequence worth knowing: a report of a month nobody has run is empty,
 * not estimated. That is the honest answer.
 */
export const payrollReportsRouter = Router();
payrollReportsRouter.use(requireAuth, requireTenantContext);

const RESOURCE = PAYROLL_RESOURCE.reports;

/**
 * The payslips a report covers, with who they belong to.
 *
 * Scoped by period rather than by run, because "March" is the question people
 * ask; a month can have more than one run — monthly staff and weekly labour —
 * and a report that showed only one of them would be quietly incomplete.
 */
async function slipsFor(orgId: string, periodIds: string[]) {
  if (!periodIds.length) return { slips: [], people: new Map<string, { name: string; code: string; department: string | null }>() };

  const slips = await payrollPrisma.salarySlip.findMany({
    where: { orgId, periodId: { in: periodIds }, status: { not: 'CANCELLED' }, run: { status: { in: PAYABLE_RUN } } },
    include: { lines: true, run: { select: { number: true, status: true } } },
    orderBy: { number: 'asc' },
  });

  const ids = [...new Set(slips.map((s) => s.employeeId))];
  const directory = ids.length
    ? await peoplePrisma.employee.findMany({ where: { orgId, id: { in: ids } }, select: { id: true, name: true, code: true, department: true } })
    : [];
  const byId = new Map(directory.map((e) => [e.id, { name: e.name, code: e.code || '', department: e.department || null }]));

  /* A person who has left the directory is still on the payslips that paid
     them, and the payslip recorded who they were. */
  const people = new Map<string, { name: string; code: string; department: string | null }>();
  for (const slip of slips) {
    const live = byId.get(slip.employeeId);
    if (live) {
      people.set(slip.employeeId, live);
      continue;
    }
    const snap = snapshotPerson(slip.employeeSnapshotJson);
    people.set(slip.employeeId, { name: snap.name || 'Unknown employee', code: snap.code, department: null });
  }

  return { slips, people };
}

/** Which months a report covers: one named period, or every period in a range. */
async function resolvePeriods(orgId: string, query: any) {
  const periodId = String(query.periodId || '').trim();
  const from = String(query.from || '').trim();
  const to = String(query.to || '').trim();

  const periods = await payrollPrisma.payrollPeriod.findMany({
    where: {
      orgId,
      ...(periodId ? { id: periodId } : {}),
      ...(from ? { endDate: { gte: from } } : {}),
      ...(to ? { startDate: { lte: to } } : {}),
    },
    orderBy: { startDate: 'asc' },
    select: { id: true, name: true, startDate: true, endDate: true, frequency: true },
  });

  return periods;
}

payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/periods',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;
    const [periods, approved] = await Promise.all([
      resolvePeriods(orgId, {}),
      payrollPrisma.payrollRun.findMany({ where: { orgId, status: { in: PAYABLE_RUN } }, distinct: ['periodId'], select: { periodId: true } }),
    ]);
    const approvedPeriods = new Set(approved.map((run) => run.periodId));
    periods.reverse();
    const today = todayIst();
    const defaultPeriod = periods.find((p) => approvedPeriods.has(p.id)) || periods.find((p) => p.startDate <= today) || periods[periods.length - 1];
    res.json({ periods, defaultPeriodId: defaultPeriod?.id || '' });
  }
);

/**
 * The salary register: one row per person, one column per component.
 *
 * The report a payroll manager opens first and the one an auditor asks for.
 * Columns are built from the components that actually appear, in payslip order,
 * rather than from a fixed list — a company that added a component last month
 * should see it this month without anybody editing a report.
 */
payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/register',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;

    const periods = await resolvePeriods(orgId, req.query);
    const { slips, people } = await slipsFor(orgId, periods.map((p) => p.id));

    /* Component order is the payslip's, so the register reads the way a
       payslip does rather than alphabetically. */
    const order = new Map<string, { code: string; name: string; type: string; displayOrder: number }>();
    for (const slip of slips) {
      for (const line of slip.lines) {
        if (!order.has(line.componentCode)) {
          order.set(line.componentCode, {
            code: line.componentCode,
            name: line.componentName,
            type: line.type,
            displayOrder: line.displayOrder,
          });
        }
      }
    }
    const columns = [...order.values()].sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));

    const rows = slips.map((slip) => {
      const person = people.get(slip.employeeId)!;
      const amounts: Record<string, number> = {};
      for (const line of slip.lines) {
        amounts[line.componentCode] = round2((amounts[line.componentCode] || 0) + Number(line.amount));
      }
      return {
        slipId: slip.id,
        slipNumber: slip.number,
        runNumber: slip.run.number,
        runStatus: slip.run.status,
        employeeId: slip.employeeId,
        employeeName: person.name,
        employeeCode: person.code,
        department: person.department,
        amounts,
        grossEarnings: Number(slip.grossEarnings),
        totalDeductions: Number(slip.totalDeductions),
        employerContributions: Number(slip.employerContributions),
        netPay: Number(slip.netPay),
        employerCost: Number(slip.employerCost),
        paymentStatus: slip.paymentStatus,
      };
    });

    const totals = {
      headcount: people.size,
      grossEarnings: round2(rows.reduce((t, r) => t + r.grossEarnings, 0)),
      totalDeductions: round2(rows.reduce((t, r) => t + r.totalDeductions, 0)),
      employerContributions: round2(rows.reduce((t, r) => t + r.employerContributions, 0)),
      netPay: round2(rows.reduce((t, r) => t + r.netPay, 0)),
      employerCost: round2(rows.reduce((t, r) => t + r.employerCost, 0)),
      amounts: Object.fromEntries(
        columns.map((c) => [c.code, round2(rows.reduce((t, r) => t + (r.amounts[c.code] || 0), 0))])
      ),
    };

    res.json({ periods, columns, rows, totals });
  }
);

/**
 * What is owed to each statutory scheme, and by whom.
 *
 * Read from the payslip lines that carry a scheme, so the return agrees with
 * what was actually deducted rather than with what today's rates would say.
 */
payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/statutory',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;

    const periods = await resolvePeriods(orgId, req.query);
    const { slips, people } = await slipsFor(orgId, periods.map((p) => p.id));

    /* The mapping from a component to a scheme lives on the component, and a
       payslip line names the component — so the scheme is looked up once. */
    const componentIds = [...new Set(slips.flatMap((s) => s.lines.map((l) => l.componentId)))];
    const components = componentIds.length
      ? await payrollPrisma.salaryComponent.findMany({
          where: { orgId, id: { in: componentIds } },
          select: { id: true, statutoryScheme: true },
        })
      : [];
    const schemeOf = new Map(components.map((c) => [c.id, c.statutoryScheme]));

    const profiles = await payrollPrisma.employeePayrollProfile.findMany({
      where: { orgId, employeeId: { in: [...new Set(slips.map((s) => s.employeeId))] } },
      select: { employeeId: true, uan: true, pan: true, esiNumber: true, pfNumber: true },
    });
    const byProfile = new Map(profiles.map((p) => [p.employeeId, p]));

    const schemes = new Map<string, { scheme: string; employee: number; employer: number; rows: any[] }>();

    for (const slip of slips) {
      const person = people.get(slip.employeeId)!;
      const profile = byProfile.get(slip.employeeId);
      for (const line of slip.lines) {
        const scheme = schemeOf.get(line.componentId);
        if (!scheme) continue;
        const amount = Number(line.amount) || 0;
        if (amount <= 0) continue;

        const bucket = schemes.get(scheme) || { scheme, employee: 0, employer: 0, rows: [] };
        const isEmployer = line.type === 'EMPLOYER_CONTRIBUTION';
        if (isEmployer) bucket.employer = round2(bucket.employer + amount);
        else bucket.employee = round2(bucket.employee + amount);

        const existing = bucket.rows.find((r) => r.employeeId === slip.employeeId);
        const row =
          existing ||
          {
            employeeId: slip.employeeId,
            employeeName: person.name,
            employeeCode: person.code,
            /* The identifiers a return actually asks for. */
            uan: profile?.uan || '',
            pan: profile?.pan || '',
            esiNumber: profile?.esiNumber || '',
            pfNumber: profile?.pfNumber || '',
            wage: 0,
            employee: 0,
            employer: 0,
          };
        if (!existing) bucket.rows.push(row);
        if (isEmployer) row.employer = round2(row.employer + amount);
        else row.employee = round2(row.employee + amount);
        row.wage = Number(slip.grossEarnings);

        schemes.set(scheme, bucket);
      }
    }

    res.json({
      periods,
      schemes: [...schemes.values()].map((s) => ({ ...s, total: round2(s.employee + s.employer), count: s.rows.length })),
    });
  }
);

/**
 * What changed since last month, per person.
 *
 * The report that finds the mistakes. A payroll where one person's pay moved
 * forty percent is either a promotion somebody knows about or an error nobody
 * does, and both are worth a second look before the money leaves.
 */
payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/variance',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;

    const periods = await resolvePeriods(orgId, req.query);
    const { slips, people } = await slipsFor(orgId, periods.map((p) => p.id));

    /* The threshold is a question, not a rule: below it a change is ordinary,
       above it somebody looks. Five percent by default. */
    const requestedThreshold = Number(req.query.threshold ?? 5);
    const threshold = Number.isFinite(requestedThreshold) && requestedThreshold >= 0 ? requestedThreshold : 5;
    const byPeriod = new Map(periods.map((period) => [period.id, period]));
    const latestEndDate = periods.reduce((latest, p) => p.endDate > latest ? p.endDate : latest, '');
    const historyPeriods = slips.length ? await payrollPrisma.payrollPeriod.findMany({
      where: { orgId, endDate: { lt: latestEndDate } },
      select: { id: true, name: true, endDate: true, frequency: true },
      orderBy: [{ endDate: 'desc' }, { startDate: 'desc' }],
    }) : [];
    const history = historyPeriods.length ? await payrollPrisma.salarySlip.findMany({
      where: {
        orgId, periodId: { in: historyPeriods.map((p) => p.id) }, employeeId: { in: [...people.keys()] },
        status: { not: 'CANCELLED' }, run: { status: { in: PAYABLE_RUN } },
      },
      select: { employeeId: true, periodId: true, netPay: true },
    }) : [];
    const groups = new Map<string, { slipId: string; slipNumber: string; employeeId: string; periodId: string; netPay: number }>();
    const netByEmployeePeriod = new Map<string, number>();
    const key = (s: { employeeId: string; periodId: string }) => `${s.employeeId}:${s.periodId}`;
    for (const slip of history) netByEmployeePeriod.set(key(slip), round2((netByEmployeePeriod.get(key(slip)) || 0) + Number(slip.netPay)));
    for (const slip of slips) {
      const id = key(slip);
      const group = groups.get(id) || { slipId: slip.id, slipNumber: slip.number, employeeId: slip.employeeId, periodId: slip.periodId, netPay: 0 };
      group.netPay = round2(group.netPay + Number(slip.netPay));
      groups.set(id, group);
    }

    const rows = [...groups.values()]
      .map(({ slipId, slipNumber, employeeId, periodId, netPay }) => {
        const person = people.get(employeeId)!;
        const period = byPeriod.get(periodId)!;
        const previousPeriod = historyPeriods.find((p) => isWageCycle(p.frequency) === isWageCycle(period.frequency) && p.endDate < period.endDate && netByEmployeePeriod.has(key({ employeeId, periodId: p.id })));
        const previous = previousPeriod ? netByEmployeePeriod.get(key({ employeeId, periodId: previousPeriod.id }))! : null;
        const change = previous == null ? null : round2(netPay - previous);
        return {
          slipId,
          slipNumber,
          employeeId,
          employeeName: person.name,
          employeeCode: person.code,
          periodName: period.name,
          previousPeriodName: previousPeriod?.name || null,
          previousNetPay: previous,
          netPay,
          change,
          percent: previous && change !== null ? round2((change / previous) * 100) : null,
          isNew: previous == null,
        };
      })
      .filter((r) => r.isNew || (r.percent != null && Math.abs(r.percent) >= threshold))
      .sort((a, b) => Math.abs(b.percent ?? 0) - Math.abs(a.percent ?? 0));

    res.json({ periods, threshold, rows, count: rows.length, totalSlips: groups.size });
  }
);

/**
 * What payroll cost, by department.
 *
 * Grouped from the staff directory rather than from anything payroll stores,
 * because a department is a fact about a person and payroll has no business
 * keeping its own copy of one.
 */
payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/cost',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;

    const periods = await resolvePeriods(orgId, req.query);
    const { slips, people } = await slipsFor(orgId, periods.map((p) => p.id));

    const groups = new Map<string, { department: string; employees: Set<string>; gross: number; deductions: number; net: number; employerCost: number }>();
    for (const slip of slips) {
      const department = people.get(slip.employeeId)?.department || 'Not in a department';
      const bucket = groups.get(department) || { department, employees: new Set<string>(), gross: 0, deductions: 0, net: 0, employerCost: 0 };
      bucket.employees.add(slip.employeeId);
      bucket.gross = round2(bucket.gross + Number(slip.grossEarnings));
      bucket.deductions = round2(bucket.deductions + Number(slip.totalDeductions));
      bucket.net = round2(bucket.net + Number(slip.netPay));
      bucket.employerCost = round2(bucket.employerCost + Number(slip.employerCost));
      groups.set(department, bucket);
    }

    const rows = [...groups.values()].map(({ employees, ...row }) => ({ ...row, headcount: employees.size })).sort((a, b) => b.employerCost - a.employerCost);

    res.json({
      periods,
      rows,
      totals: {
        headcount: rows.reduce((t, r) => t + r.headcount, 0),
        gross: round2(rows.reduce((t, r) => t + r.gross, 0)),
        deductions: round2(rows.reduce((t, r) => t + r.deductions, 0)),
        net: round2(rows.reduce((t, r) => t + r.net, 0)),
        employerCost: round2(rows.reduce((t, r) => t + r.employerCost, 0)),
      },
    });
  }
);

/**
 * The month's statutory files: the PF ECR, the ESIC contribution rows and the
 * professional tax counts per state (services/payroll/filings.ts). One pay
 * period at a time, because each return is for one month.
 */
payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/filings',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;
    const periodId = String(req.query.periodId || '').trim();
    if (!periodId) return res.status(400).json({ error: 'Choose a pay period.' });
    const period = await payrollPrisma.payrollPeriod.findFirst({ where: { orgId, id: periodId }, select: { id: true, name: true, startDate: true, endDate: true } });
    if (!period) return res.status(404).json({ error: 'No such pay period.' });
    res.json({ period, ...(await buildFilings(orgId, period)) });
  }
);

/**
 * Salary TDS for a financial year: Form 16 Part B per person (or everybody,
 * for the Q4 salary details), and Form 24Q Annexure I for a quarter
 * (services/payroll/form16.ts).
 */
const FY = /^\d{4}-\d{2}$/;

payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/form16',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;
    const fy = String(req.query.fy || '');
    if (!FY.test(fy)) return res.status(400).json({ error: 'Choose a financial year, like 2026-27.' });
    const employeeId = req.query.employeeId ? String(req.query.employeeId) : undefined;
    const [people, employer] = await Promise.all([taxYear(orgId, fy, employeeId), employerFor(orgId)]);
    res.json({ financialYear: fy, employer, people });
  }
);

payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/24q',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;
    const fy = String(req.query.fy || '');
    const quarter = Number(req.query.quarter);
    if (!FY.test(fy) || ![1, 2, 3, 4].includes(quarter)) return res.status(400).json({ error: 'Choose a financial year and a quarter.' });
    const [data, employer, challans] = await Promise.all([form24q(orgId, fy, quarter), employerFor(orgId), challansFor(orgId, fy)]);
    /* Each row carries the challan(s) that deposited its month's tax, as the return's deductee rows ask. */
    const byMonth = new Map<string, ChallanRow[]>();
    for (const c of challans) byMonth.set(c.month, [...(byMonth.get(c.month) || []), c]);
    const rows = data.rows.map((r) => {
      const mine = byMonth.get(String(r.paymentDate).slice(0, 7)) || [];
      return { ...r, bsrCode: mine.map((c) => c.bsrCode).join('; '), challanSerial: mine.map((c) => c.challanSerial).join('; '), depositDate: mine.map((c) => c.depositDate).join('; ') };
    });
    const noChallan = [...new Set(data.rows.map((r) => String(r.paymentDate).slice(0, 7)))].filter((m) => !byMonth.has(m)).sort();
    res.json({ financialYear: fy, quarter, employer, ...data, rows, noChallan });
  }
);

/**
 * Salary TDS deposits (round 27 pick): a row per month of the year with the
 * tax deducted, the challans recorded against it and what is left to deposit.
 */
payrollReportsRouter.get(
  '/orgs/:orgId/payroll/reports/tds-challans',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { orgId } = req.tenant!;
    const fy = String(req.query.fy || '');
    if (!FY.test(fy)) return res.status(400).json({ error: 'Choose a financial year, like 2026-27.' });
    res.json({ financialYear: fy, ...(await tdsMonths(orgId, fy, todayIst())) });
  }
);

const SETTINGS_EDIT = requirePermission(PAYROLL_MODULE, PermissionAction.EDIT, PAYROLL_RESOURCE.settings);

payrollReportsRouter.post('/orgs/:orgId/payroll/tds-challans', SETTINGS_EDIT, async (req, res) => {
  if (!(await payrollRouteOk(req, res))) return;
  const { accountId, orgId } = req.tenant!;
  const b = req.body || {};
  const fy = String(b.financialYear || '');
  const month = String(b.month || '');
  const bsrCode = String(b.bsrCode || '').replace(/\s+/g, '');
  const challanSerial = String(b.challanSerial || '').replace(/\s+/g, '');
  const depositDate = String(b.depositDate || '');
  const amount = round2(Number(b.amount));
  const note = String(b.note || '').trim().slice(0, 200) || null;
  if (!FY.test(fy) || !MONTH.test(month) || !inYear(fy, month)) return res.status(400).json({ error: 'Choose a month of the financial year.' });
  if (!BSR.test(bsrCode)) return res.status(400).json({ error: 'The BSR code is the bank branch’s 7 digits, on the challan.' });
  if (!SERIAL.test(challanSerial)) return res.status(400).json({ error: 'The challan serial number is up to 5 digits.' });
  if (!ISO_DAY.test(depositDate) || Number.isNaN(Date.parse(depositDate))) return res.status(400).json({ error: 'Give the date the tax was deposited.' });
  if (depositDate < `${month}-01`) return res.status(400).json({ error: 'A deposit cannot be dated before the month it pays for.' });
  if (depositDate > todayIst()) return res.status(400).json({ error: 'The deposit date cannot be in the future.' });
  if (!(amount > 0) || amount > 1e10) return res.status(400).json({ error: 'Give the amount deposited.' });
  const clash = await payrollPrisma.payrollTdsChallan.findFirst({ where: { orgId, bsrCode, challanSerial, depositDate, deletedAt: null }, select: { id: true } });
  if (clash) return res.status(409).json({ error: 'That challan is already recorded.' });
  const row = await payrollPrisma.payrollTdsChallan.create({
    data: { accountId, orgId, financialYear: fy, month, bsrCode, challanSerial, depositDate, amount, note, createdByUserId: req.auth!.userId },
  });
  await recordAudit(req, { entity: 'PAYROLL_TDS_CHALLAN', entityId: row.id, action: 'CREATE', message: `TDS challan ${bsrCode}/${challanSerial} of ${depositDate} recorded for ${month}`, metadata: { month, amount } });
  res.status(201).json({ id: row.id });
});

payrollReportsRouter.delete('/orgs/:orgId/payroll/tds-challans/:id', SETTINGS_EDIT, async (req, res) => {
  if (!(await payrollRouteOk(req, res))) return;
  const { orgId } = req.tenant!;
  const row = await payrollPrisma.payrollTdsChallan.findFirst({ where: { orgId, id: String(req.params.id), deletedAt: null } });
  if (!row) return res.status(404).json({ error: 'No such challan.' });
  await payrollPrisma.payrollTdsChallan.update({ where: { id: row.id }, data: { deletedAt: new Date() } });
  await recordAudit(req, { entity: 'PAYROLL_TDS_CHALLAN', entityId: row.id, action: 'DELETE', message: `TDS challan ${row.bsrCode}/${row.challanSerial} removed from ${row.month}`, metadata: { month: row.month } });
  res.json({ ok: true });
});
