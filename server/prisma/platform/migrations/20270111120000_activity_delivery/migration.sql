-- CreateTable
CREATE TABLE "ActivityDelivery" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "cadence" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3),
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActivityDelivery_enabled_nextAt_idx" ON "ActivityDelivery"("enabled", "nextAt");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityDelivery_orgId_branchId_creatorId_recipientId_caden_key" ON "ActivityDelivery"("orgId", "branchId", "creatorId", "recipientId", "cadence");
