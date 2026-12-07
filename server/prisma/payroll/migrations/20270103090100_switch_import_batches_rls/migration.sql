-- Tenant isolation on move-to-CLOR undo records, same policy as Employee.

ALTER TABLE "PayrollImportBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PayrollImportBatch" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "PayrollImportBatch";
CREATE POLICY tenant_isolation ON "PayrollImportBatch"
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

