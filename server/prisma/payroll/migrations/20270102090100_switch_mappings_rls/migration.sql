-- Tenant isolation on saved switch mappings, same policy as Employee.

ALTER TABLE "SwitchMapping" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SwitchMapping" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SwitchMapping";
CREATE POLICY tenant_isolation ON "SwitchMapping"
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

