ALTER TABLE "OpsCallReplay" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OpsCallReplay" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "OpsCallReplay";
CREATE POLICY tenant_isolation ON "OpsCallReplay"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
