-- Saved column mappings for the move-to-CLOR import (people, register, ytd).
-- Additive: one new table. No data is changed.

-- CreateTable
CREATE TABLE "SwitchMapping" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mapping" JSONB NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SwitchMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SwitchMapping_orgId_kind_name_key" ON "SwitchMapping"("orgId", "kind", "name");

-- CreateIndex
CREATE INDEX "SwitchMapping_accountId_orgId_idx" ON "SwitchMapping"("accountId", "orgId");
