-- Tenant isolation on the salary step's tables, same policy as Employee.

ALTER TABLE "SalaryAssignmentAmount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalaryAssignmentAmount" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SalaryAssignmentAmount";
CREATE POLICY tenant_isolation ON "SalaryAssignmentAmount"
  USING (
    current_setting('clor.org_id', true) IS NULL
    OR current_setting('clor.org_id', true) = ''
    OR "orgId" = current_setting('clor.org_id', true)
  )
  WITH CHECK (
    current_setting('clor.org_id', true) IS NULL
    OR current_setting('clor.org_id', true) = ''
    OR "orgId" = current_setting('clor.org_id', true)
  );

ALTER TABLE "SwitchRegister" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SwitchRegister" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SwitchRegister";
CREATE POLICY tenant_isolation ON "SwitchRegister"
  USING (
    current_setting('clor.org_id', true) IS NULL
    OR current_setting('clor.org_id', true) = ''
    OR "orgId" = current_setting('clor.org_id', true)
  )
  WITH CHECK (
    current_setting('clor.org_id', true) IS NULL
    OR current_setting('clor.org_id', true) = ''
    OR "orgId" = current_setting('clor.org_id', true)
  );
