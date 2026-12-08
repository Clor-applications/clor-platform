-- Kept apart from the table so the test setup, which builds tables with
-- `db push`, can apply it on its own: the row policy, and the one-open-request
-- index that `db push` cannot express.
CREATE UNIQUE INDEX IF NOT EXISTS "CmpReopenRequest_one_pending" ON "CmpReopenRequest"("orgId", "kind", "subjectId") WHERE "status" = 'PENDING';
ALTER TABLE "CmpReopenRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CmpReopenRequest" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CmpReopenRequest";
CREATE POLICY tenant_isolation ON "CmpReopenRequest"
  USING (
    current_setting('clor.org_id', true) IS NULL
    OR current_setting('clor.org_id', true) = ''
    OR "orgId" = current_setting('clor.org_id', true)
  )
  WITH CHECK (
    current_setting('clor.org_id', true) IS NULL
    OR current_setting('clor.org_id', true) = ''
    OR "orgId" = current_setting('clor.org_id', true)
  );
