ALTER TABLE "WorkspaceReminder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkspaceReminder" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "WorkspaceReminder";
CREATE POLICY tenant_isolation ON "WorkspaceReminder"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
