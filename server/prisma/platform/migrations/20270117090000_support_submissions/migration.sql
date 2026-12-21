-- Existing messages have no submission ID. PostgreSQL permits multiple NULLs.
ALTER TABLE "SupportMessage"
  ADD COLUMN "submissionId" TEXT,
  ADD COLUMN "submissionHash" TEXT;
CREATE UNIQUE INDEX "SupportMessage_authorUserId_submissionId_key"
  ON "SupportMessage" ("authorUserId", "submissionId");
