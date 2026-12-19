-- Engagements belong to the client company: the same company policy OutsideAccess uses.
-- The firm side reads across companies only through outsideTenant (services/engagements.ts).
ALTER TABLE "Engagement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Engagement" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Engagement";
CREATE POLICY tenant_isolation ON "Engagement"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "EngagementMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EngagementMember" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "EngagementMember";
CREATE POLICY tenant_isolation ON "EngagementMember"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "EngagementChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EngagementChange" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "EngagementChange";
CREATE POLICY tenant_isolation ON "EngagementChange"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
ALTER TABLE "EngagementDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EngagementDocument" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "EngagementDocument";
CREATE POLICY tenant_isolation ON "EngagementDocument"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
