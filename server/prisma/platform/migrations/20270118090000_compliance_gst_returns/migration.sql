-- Compliance plugin: GST returns recorded as filed, and how often each GSTIN files. New tables only.
CREATE TABLE "CmpReturnFiling" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "gstin" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "period" TEXT NOT NULL,
  "arn" TEXT NOT NULL,
  "filedOn" TEXT NOT NULL,
  "proofName" TEXT,
  "proofMime" TEXT,
  "proofSize" INTEGER,
  "proofHash" TEXT,
  "proofData" BYTEA,
  "recordedById" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "withdrawnById" TEXT,
  "withdrawnAt" TIMESTAMP(3),
  "withdrawReason" TEXT,
  CONSTRAINT "CmpReturnFiling_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CmpReturnFiling_orgId_gstin_period_idx" ON "CmpReturnFiling"("orgId", "gstin", "period");
CREATE TABLE "CmpGstFrequency" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "gstin" TEXT NOT NULL,
  "effectiveFrom" TEXT NOT NULL,
  "frequency" TEXT NOT NULL,
  "setById" TEXT NOT NULL,
  "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CmpGstFrequency_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CmpGstFrequency_orgId_gstin_effectiveFrom_key" ON "CmpGstFrequency"("orgId", "gstin", "effectiveFrom");
