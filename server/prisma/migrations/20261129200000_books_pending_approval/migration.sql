CREATE TABLE "PendingApprovalDoc" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "dataJson" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PendingApprovalDoc_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PendingApprovalDoc_accountId_orgId_branchId_docType_idx" ON "PendingApprovalDoc"("accountId", "orgId", "branchId", "docType");
