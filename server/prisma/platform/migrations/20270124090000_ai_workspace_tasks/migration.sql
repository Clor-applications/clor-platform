CREATE TABLE "OpsAiTask" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "cycle" TEXT NOT NULL,
  "agent" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "reviewedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "OpsAiTask_accountId_cycle_agent_reason_key"
  ON "OpsAiTask"("accountId","cycle","agent","reason");
CREATE INDEX "OpsAiTask_closedAt_reviewedAt_dueAt_idx"
  ON "OpsAiTask"("closedAt","reviewedAt","dueAt");
