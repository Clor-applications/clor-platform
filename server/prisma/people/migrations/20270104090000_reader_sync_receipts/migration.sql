-- Older connectors and imports may have no queue or source counts.
ALTER TABLE "AttendanceDevice" ADD COLUMN IF NOT EXISTS "lastReadAttemptAt" TIMESTAMP(3);
ALTER TABLE "SiteAgent"
  ADD COLUMN IF NOT EXISTS "queueReportedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "pendingLines" INTEGER,
  ADD COLUMN IF NOT EXISTS "oldestQueuedAt" TIMESTAMP(3);
ALTER TABLE "IngestRun"
  ADD COLUMN IF NOT EXISTS "sourceCount" INTEGER,
  ADD COLUMN IF NOT EXISTS "setAside" INTEGER,
  ADD COLUMN IF NOT EXISTS "invalidTimes" INTEGER,
  ADD COLUMN IF NOT EXISTS "conflictingIds" INTEGER,
  ADD COLUMN IF NOT EXISTS "replayed" BOOLEAN;
CREATE INDEX IF NOT EXISTS "IngestRun_at_rejected_idx" ON "IngestRun" ("at", "rejected");
CREATE INDEX IF NOT EXISTS "ReaderEvent_orgId_deviceId_sourceEventId_idx" ON "ReaderEvent" ("orgId", "deviceId", "sourceEventId");
