-- Kept apart from the table so the test setup, which builds tables with
-- `db push`, can apply it on its own: the row policy, fail-closed.
ALTER TABLE "AnaPeopleMonth" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AnaPeopleMonth" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "AnaPeopleMonth";
CREATE POLICY tenant_isolation ON "AnaPeopleMonth"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
