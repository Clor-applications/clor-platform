-- Existing assignments stay with their owner until supervision is explicitly enabled.
ALTER TABLE "OpsAiTask"
  ADD COLUMN "watchingAt" TIMESTAMP(3),
  ADD COLUMN "escalateAt" TIMESTAMP(3),
  ADD COLUMN "escalatedAt" TIMESTAMP(3),
  ADD COLUMN "outcome" TEXT;
