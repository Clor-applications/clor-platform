-- The move-to-CLOR salary step: a per-assignment component amount and the stored register.
-- Additive: two new tables. No data is changed.

-- CreateTable
CREATE TABLE "SalaryAssignmentAmount" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "componentCode" TEXT NOT NULL,
    "monthlyAmount" DECIMAL(65,30) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalaryAssignmentAmount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SwitchRegister" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "rows" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SwitchRegister_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalaryAssignmentAmount_assignmentId_componentId_key" ON "SalaryAssignmentAmount"("assignmentId", "componentId");
CREATE INDEX "SalaryAssignmentAmount_accountId_orgId_assignmentId_idx" ON "SalaryAssignmentAmount"("accountId", "orgId", "assignmentId");
CREATE UNIQUE INDEX "SwitchRegister_orgId_key" ON "SwitchRegister"("orgId");
CREATE INDEX "SwitchRegister_accountId_orgId_idx" ON "SwitchRegister"("accountId", "orgId");
