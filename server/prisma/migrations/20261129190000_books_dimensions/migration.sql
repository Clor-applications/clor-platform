-- CreateTable
CREATE TABLE "AccountingDimension" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "parentId" TEXT,
    "branchId" TEXT,
    "branchIdsJson" TEXT,
    "groupId" TEXT,
    "sharedKey" TEXT,
    "responsibleUserId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountingDimension_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CentreGroup" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "parentGroupId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CentreGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DimensionSetting" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "headerAllocation" BOOLEAN NOT NULL DEFAULT true,
    "lineAllocation" BOOLEAN NOT NULL DEFAULT true,
    "multipleAllocations" BOOLEAN NOT NULL DEFAULT false,
    "automaticRules" BOOLEAN NOT NULL DEFAULT false,
    "defaultDimensionId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DimensionSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DimensionRule" (
    "id" TEXT NOT NULL,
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
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DimensionRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLineAllocation" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "journalLineId" TEXT NOT NULL,
    "dimensionId" TEXT NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "source" TEXT NOT NULL,
    "sourceLineKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalLineAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountingDimension_accountId_orgId_kind_isActive_idx" ON "AccountingDimension"("accountId", "orgId", "kind", "isActive");

-- CreateIndex
CREATE INDEX "AccountingDimension_orgId_parentId_idx" ON "AccountingDimension"("orgId", "parentId");

-- CreateIndex
CREATE INDEX "AccountingDimension_orgId_sharedKey_idx" ON "AccountingDimension"("orgId", "sharedKey");

-- CreateIndex
CREATE UNIQUE INDEX "AccountingDimension_orgId_kind_name_key" ON "AccountingDimension"("orgId", "kind", "name");

-- CreateIndex
CREATE INDEX "CentreGroup_accountId_orgId_idx" ON "CentreGroup"("accountId", "orgId");

-- CreateIndex
CREATE INDEX "CentreGroup_orgId_parentGroupId_idx" ON "CentreGroup"("orgId", "parentGroupId");

-- CreateIndex
CREATE UNIQUE INDEX "CentreGroup_orgId_name_key" ON "CentreGroup"("orgId", "name");

-- CreateIndex
CREATE INDEX "DimensionSetting_accountId_orgId_idx" ON "DimensionSetting"("accountId", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "DimensionSetting_orgId_kind_key" ON "DimensionSetting"("orgId", "kind");

-- CreateIndex
CREATE INDEX "DimensionRule_accountId_orgId_kind_isActive_priority_idx" ON "DimensionRule"("accountId", "orgId", "kind", "isActive", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "DimensionRule_orgId_kind_name_key" ON "DimensionRule"("orgId", "kind", "name");

-- CreateIndex
CREATE INDEX "JournalLineAllocation_accountId_orgId_dimensionId_idx" ON "JournalLineAllocation"("accountId", "orgId", "dimensionId");

-- CreateIndex
CREATE INDEX "JournalLineAllocation_journalLineId_idx" ON "JournalLineAllocation"("journalLineId");

-- CreateIndex
CREATE UNIQUE INDEX "JournalLineAllocation_journalLineId_dimensionId_key" ON "JournalLineAllocation"("journalLineId", "dimensionId");

-- AddForeignKey
ALTER TABLE "AccountingDimension" ADD CONSTRAINT "AccountingDimension_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "AccountingDimension"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountingDimension" ADD CONSTRAINT "AccountingDimension_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "CentreGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CentreGroup" ADD CONSTRAINT "CentreGroup_parentGroupId_fkey" FOREIGN KEY ("parentGroupId") REFERENCES "CentreGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLineAllocation" ADD CONSTRAINT "JournalLineAllocation_journalLineId_fkey" FOREIGN KEY ("journalLineId") REFERENCES "JournalLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLineAllocation" ADD CONSTRAINT "JournalLineAllocation_dimensionId_fkey" FOREIGN KEY ("dimensionId") REFERENCES "AccountingDimension"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Preserve existing cost-centre identifiers consumed by the payroll adapter.
-- Keep OrgMaster records in place; no cross-database foreign keys are introduced.
SET clor.bypass = 'on';
INSERT INTO "CentreGroup" ("id", "accountId", "orgId", "name", "createdAt")
SELECT 'legacy-centres:' || "orgId", MIN("accountId"), "orgId", 'Existing centres', CURRENT_TIMESTAMP
FROM "OrgMaster" WHERE "kind" = 'COST_CENTER' GROUP BY "orgId";
INSERT INTO "AccountingDimension" ("id", "accountId", "orgId", "kind", "name", "groupId", "sharedKey", "isActive", "createdByUserId", "createdAt", "updatedAt")
SELECT "id", "accountId", "orgId", 'COST_CENTRE', "name", 'legacy-centres:' || "orgId", "id", "isActive", COALESCE("createdByUserId", 'system'), "createdAt", "updatedAt"
FROM "OrgMaster" WHERE "kind" = 'COST_CENTER';
INSERT INTO "AccountingDimension" ("id", "accountId", "orgId", "kind", "name", "groupId", "sharedKey", "isActive", "createdByUserId", "createdAt", "updatedAt")
SELECT 'profit:' || "id", "accountId", "orgId", 'PROFIT_CENTRE', "name", 'legacy-centres:' || "orgId", "id", "isActive", COALESCE("createdByUserId", 'system'), "createdAt", "updatedAt"
FROM "OrgMaster" WHERE "kind" = 'COST_CENTER';
SET clor.bypass = 'off';
