-- Additive foundation for company-scoped cost and profit dimensions.
CREATE TABLE "AccountingDimension" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "parentId" TEXT,
    "branchId" TEXT,
    "responsibleUserId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AccountingDimension_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AccountingDimension_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "AccountingDimension" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "DimensionSetting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "headerAllocation" BOOLEAN NOT NULL DEFAULT true,
    "lineAllocation" BOOLEAN NOT NULL DEFAULT true,
    "multipleAllocations" BOOLEAN NOT NULL DEFAULT false,
    "defaultDimensionId" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DimensionSetting_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "DimensionRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "effectiveFrom" TEXT,
    "effectiveTo" TEXT,
    "criteriaJson" TEXT NOT NULL DEFAULT '{}',
    "allocationJson" TEXT NOT NULL DEFAULT '[]',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DimensionRule_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "JournalLineAllocation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "journalLineId" TEXT NOT NULL,
    "dimensionId" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "source" TEXT NOT NULL,
    "sourceLineKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "JournalLineAllocation_journalLineId_fkey" FOREIGN KEY ("journalLineId") REFERENCES "JournalLine" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "JournalLineAllocation_dimensionId_fkey" FOREIGN KEY ("dimensionId") REFERENCES "AccountingDimension" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "AccountingDimension_accountId_orgId_kind_isActive_idx" ON "AccountingDimension"("accountId", "orgId", "kind", "isActive");
CREATE INDEX "AccountingDimension_orgId_parentId_idx" ON "AccountingDimension"("orgId", "parentId");
CREATE UNIQUE INDEX "AccountingDimension_orgId_kind_code_key" ON "AccountingDimension"("orgId", "kind", "code");
CREATE INDEX "DimensionSetting_accountId_orgId_idx" ON "DimensionSetting"("accountId", "orgId");
CREATE UNIQUE INDEX "DimensionSetting_orgId_kind_key" ON "DimensionSetting"("orgId", "kind");
CREATE INDEX "DimensionRule_accountId_orgId_kind_isActive_priority_idx" ON "DimensionRule"("accountId", "orgId", "kind", "isActive", "priority");
CREATE UNIQUE INDEX "DimensionRule_orgId_kind_name_key" ON "DimensionRule"("orgId", "kind", "name");
CREATE INDEX "JournalLineAllocation_accountId_orgId_dimensionId_idx" ON "JournalLineAllocation"("accountId", "orgId", "dimensionId");
CREATE INDEX "JournalLineAllocation_journalLineId_idx" ON "JournalLineAllocation"("journalLineId");
CREATE UNIQUE INDEX "JournalLineAllocation_journalLineId_dimensionId_key" ON "JournalLineAllocation"("journalLineId", "dimensionId");
