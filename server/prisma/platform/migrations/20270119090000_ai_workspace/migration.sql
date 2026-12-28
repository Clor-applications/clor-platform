-- CreateTable
CREATE TABLE "AgentDefinition" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "dailyLimit" INTEGER NOT NULL DEFAULT 20,
    "updatedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentRun" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "subjectUpdatedAt" TIMESTAMP(3) NOT NULL,
    "sourceMessageId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "templateKey" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentActionApproval" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentActionApproval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentDefinition_orgId_key_key" ON "AgentDefinition"("orgId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "AgentDefinition_orgId_id_key" ON "AgentDefinition"("orgId", "id");

-- CreateIndex
CREATE INDEX "AgentRun_orgId_agentId_startedAt_idx" ON "AgentRun"("orgId", "agentId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentRun_orgId_id_key" ON "AgentRun"("orgId", "id");

-- CreateIndex
CREATE INDEX "AgentActionApproval_orgId_status_idx" ON "AgentActionApproval"("orgId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AgentActionApproval_orgId_runId_key" ON "AgentActionApproval"("orgId", "runId");

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_orgId_agentId_fkey" FOREIGN KEY ("orgId", "agentId") REFERENCES "AgentDefinition"("orgId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentActionApproval" ADD CONSTRAINT "AgentActionApproval_orgId_runId_fkey" FOREIGN KEY ("orgId", "runId") REFERENCES "AgentRun"("orgId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
