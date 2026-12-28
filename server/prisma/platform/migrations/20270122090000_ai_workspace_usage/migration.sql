CREATE TABLE "OpsAiUsage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "agent" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "tokens" INTEGER,
  "ratePaise" INTEGER
);
CREATE INDEX "OpsAiUsage_at_idx" ON "OpsAiUsage"("at");
