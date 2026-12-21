ALTER TABLE "ActivityDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityDelivery" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ActivityDelivery";
CREATE POLICY tenant_isolation ON "ActivityDelivery"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
