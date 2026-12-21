-- CreateTable
CREATE TABLE "WorkspaceReminder" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "subjectId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retriedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkspaceReminder_orgId_rule_updatedAt_idx" ON "WorkspaceReminder"("orgId", "rule", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceReminder_orgId_recipientId_dedupeKey_key" ON "WorkspaceReminder"("orgId", "recipientId", "dedupeKey");
