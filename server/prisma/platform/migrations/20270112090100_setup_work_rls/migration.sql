ALTER TABLE "CompanySetupWork" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanySetupWork" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CompanySetupWork";
CREATE POLICY tenant_isolation ON "CompanySetupWork"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
