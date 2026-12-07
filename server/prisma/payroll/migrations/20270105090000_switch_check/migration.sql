-- The move-to-CLOR first-run check: a payroll run can be the switch's unpaid test run, and carries the comparison.
-- Additive: two new columns with defaults. No data is changed.

-- AlterTable
ALTER TABLE "PayrollRun" ADD COLUMN "switchTest" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PayrollRun" ADD COLUMN "switchCheck" JSONB;
