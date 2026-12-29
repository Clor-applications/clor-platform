CREATE TABLE "OpsAgentFollowUp" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "agentId" TEXT NOT NULL,
  "queue" TEXT NOT NULL,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "version" INTEGER NOT NULL DEFAULT 1,
  "runs" INTEGER NOT NULL DEFAULT 0,
  "firstCount" INTEGER,
  "lastCount" INTEGER,
  "lastCheckedAt" TIMESTAMP(3),
  "escalatedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "outcome" TEXT
);
CREATE INDEX "OpsAgentFollowUp_closedAt_dueAt_idx" ON "OpsAgentFollowUp"("closedAt", "dueAt");
CREATE UNIQUE INDEX "OpsAgentFollowUp_open_key" ON "OpsAgentFollowUp"("agentId", "queue") WHERE "closedAt" IS NULL;
