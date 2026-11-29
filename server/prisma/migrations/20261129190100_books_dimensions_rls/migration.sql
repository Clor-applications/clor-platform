ALTER TABLE "AccountingDimension" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AccountingDimension" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AccountingDimension"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "CentreGroup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CentreGroup" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "CentreGroup"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "DimensionSetting" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DimensionSetting" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DimensionSetting"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "DimensionRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DimensionRule" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DimensionRule"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "JournalLineAllocation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "JournalLineAllocation" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "JournalLineAllocation"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));

