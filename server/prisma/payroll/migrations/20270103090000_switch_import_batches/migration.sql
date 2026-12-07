-- The move-to-CLOR undo record and step progress.
-- Additive: one new table and one nullable column. No data is changed.

-- AlterTable
ALTER TABLE "PayrollSetting" ADD COLUMN "switchState" JSONB;

-- CreateTable
CREATE TABLE "PayrollImportBatch" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdIds" JSONB NOT NULL,
    "updated" JSONB NOT NULL,
    "linkedPeopleBatchId" TEXT,
    "actorUserId" TEXT NOT NULL,
    "actorAccess" TEXT NOT NULL,
    "actorGrantId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),
    "undoneByUserId" TEXT,
    "undoneByAccess" TEXT,
    "undoneByGrantId" TEXT,

    CONSTRAINT "PayrollImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PayrollImportBatch_accountId_orgId_createdAt_idx" ON "PayrollImportBatch"("accountId", "orgId", "createdAt");
