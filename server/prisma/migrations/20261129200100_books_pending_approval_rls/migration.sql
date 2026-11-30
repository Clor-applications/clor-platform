ALTER TABLE "PendingApprovalDoc" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PendingApprovalDoc" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "PendingApprovalDoc"
  USING (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''))
  WITH CHECK (current_setting('clor.bypass', true) = 'on' OR "orgId" = NULLIF(current_setting('clor.org_id', true), ''));
