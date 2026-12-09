-- Kept apart from the tables so the test setup, which builds tables with
-- `db push`, can apply the policy on its own. Fail-closed: the bypass
-- setting, or a row of the named company; nothing when no company is set.
ALTER TABLE "PlatformOutboxEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformOutboxEvent" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "PlatformOutboxEvent";
CREATE POLICY tenant_isolation ON "PlatformOutboxEvent"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "PlatformEventDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformEventDelivery" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "PlatformEventDelivery";
CREATE POLICY tenant_isolation ON "PlatformEventDelivery"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
