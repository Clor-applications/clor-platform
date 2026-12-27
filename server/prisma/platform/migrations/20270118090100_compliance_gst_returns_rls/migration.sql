-- Kept apart from the tables so the test setup, which builds tables with
-- `db push`, can apply it on its own: the row policies, and the
-- one-current-record index that `db push` cannot express.
CREATE UNIQUE INDEX IF NOT EXISTS "CmpReturnFiling_one_current" ON "CmpReturnFiling"("orgId", "gstin", "kind", "period") WHERE "withdrawnAt" IS NULL;
ALTER TABLE "CmpReturnFiling" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CmpReturnFiling" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CmpReturnFiling";
CREATE POLICY tenant_isolation ON "CmpReturnFiling"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "CmpGstFrequency" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CmpGstFrequency" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CmpGstFrequency";
CREATE POLICY tenant_isolation ON "CmpGstFrequency"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
