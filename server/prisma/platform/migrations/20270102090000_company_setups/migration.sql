-- Start a company from a setup (additive): saved setups and the starts made from them.
CREATE TABLE IF NOT EXISTS "CompanySetup" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sourceOrgId" TEXT NOT NULL,
    "areas" JSONB NOT NULL,
    "data" JSONB NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanySetup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CompanySetup_accountId_name_key" ON "CompanySetup"("accountId", "name");
CREATE INDEX IF NOT EXISTS "CompanySetup_accountId_idx" ON "CompanySetup"("accountId");

CREATE TABLE IF NOT EXISTS "CompanyStart" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT,
    "setupId" TEXT,
    "source" TEXT NOT NULL,
    "areas" JSONB NOT NULL,
    "areaStatus" JSONB NOT NULL DEFAULT '{}',
    "idMap" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'setting_up',
    "createdByUserId" TEXT NOT NULL,
    "clientEmail" TEXT,
    "companyName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyStart_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CompanyStart_accountId_status_idx" ON "CompanyStart"("accountId", "status");
CREATE INDEX IF NOT EXISTS "CompanyStart_orgId_idx" ON "CompanyStart"("orgId");
