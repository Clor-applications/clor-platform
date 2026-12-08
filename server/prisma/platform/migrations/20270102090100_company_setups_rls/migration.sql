-- Kept apart from the tables so the test setup, which builds tables with
-- `db push`, can apply the policy on its own.
-- Saved setups and starts belong to an account, not to one company, so there
-- is no clor.org_id to compare. Fail-closed: only code that says why it reads
-- across companies (outsideTenant, clor.bypass) sees them; the service checks
-- the caller's account itself (services/companySetup).
ALTER TABLE "CompanySetup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanySetup" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_scoped ON "CompanySetup";
CREATE POLICY account_scoped ON "CompanySetup"
  USING (current_setting('clor.bypass', true) = 'on')
  WITH CHECK (current_setting('clor.bypass', true) = 'on');
ALTER TABLE "CompanyStart" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanyStart" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_scoped ON "CompanyStart";
CREATE POLICY account_scoped ON "CompanyStart"
  USING (current_setting('clor.bypass', true) = 'on')
  WITH CHECK (current_setting('clor.bypass', true) = 'on');
