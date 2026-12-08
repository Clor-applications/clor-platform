-- Compliance plugin: reopen requests for closed periods. New table only.
CREATE TABLE "CmpReopenRequest" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "subjectLabel" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "requestedById" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "decidedById" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionNote" TEXT,
  CONSTRAINT "CmpReopenRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CmpReopenRequest_orgId_status_requestedAt_idx" ON "CmpReopenRequest"("orgId", "status", "requestedAt");
CREATE INDEX "CmpReopenRequest_orgId_kind_subjectId_idx" ON "CmpReopenRequest"("orgId", "kind", "subjectId");
-- One open request per period (also in the policy migration, for the test setup).
CREATE UNIQUE INDEX IF NOT EXISTS "CmpReopenRequest_one_pending" ON "CmpReopenRequest"("orgId", "kind", "subjectId") WHERE "status" = 'PENDING';
