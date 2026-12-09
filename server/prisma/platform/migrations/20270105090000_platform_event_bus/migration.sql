-- The platform event bus (docs/platform/PLUGINS-PLAN.md, step 2). New tables only.
CREATE TABLE "PlatformOutboxEvent" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "subjectId" TEXT,
  "sourceKey" TEXT,
  "correlationId" TEXT,
  "payload" JSONB NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3),
  "lastError" TEXT,
  "deliveredAt" TIMESTAMP(3),
  "parkedAt" TIMESTAMP(3),
  CONSTRAINT "PlatformOutboxEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformOutboxEvent_sourceKey_key" ON "PlatformOutboxEvent"("sourceKey");
CREATE INDEX "PlatformOutboxEvent_status_nextAttemptAt_occurredAt_idx" ON "PlatformOutboxEvent"("status", "nextAttemptAt", "occurredAt");
CREATE INDEX "PlatformOutboxEvent_orgId_name_occurredAt_idx" ON "PlatformOutboxEvent"("orgId", "name", "occurredAt");

CREATE TABLE "PlatformEventDelivery" (
  "id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "handler" TEXT NOT NULL,
  "deliveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformEventDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformEventDelivery_eventId_handler_key" ON "PlatformEventDelivery"("eventId", "handler");
