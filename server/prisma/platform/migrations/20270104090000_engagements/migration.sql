-- Client-approved engagements (additive): a CA firm's piece of work in a client company.
CREATE TABLE IF NOT EXISTS "Engagement" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "firmAccountId" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "apps" TEXT,
    "periodFrom" TIMESTAMP(3),
    "periodTo" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "note" TEXT,
    "approvedByUserId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "endedByUserId" TEXT,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,
    "renewalOfId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Engagement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Engagement_orgId_status_idx" ON "Engagement"("orgId", "status");
CREATE INDEX IF NOT EXISTS "Engagement_firmAccountId_status_idx" ON "Engagement"("firmAccountId", "status");
-- One open engagement per firm per company.
CREATE UNIQUE INDEX IF NOT EXISTS "Engagement_one_open_per_firm" ON "Engagement"("orgId", "firmAccountId") WHERE "status" IN ('REQUESTED', 'ACTIVE');

CREATE TABLE IF NOT EXISTS "EngagementMember" (
    "id" TEXT NOT NULL,
    "engagementId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "addedByUserId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedByUserId" TEXT,
    CONSTRAINT "EngagementMember_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EngagementMember_engagementId_fkey" FOREIGN KEY ("engagementId") REFERENCES "Engagement"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "EngagementMember_engagementId_userId_key" ON "EngagementMember"("engagementId", "userId");
CREATE INDEX IF NOT EXISTS "EngagementMember_orgId_idx" ON "EngagementMember"("orgId");

CREATE TABLE IF NOT EXISTS "EngagementChange" (
    "id" TEXT NOT NULL,
    "engagementId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "askedByUserId" TEXT NOT NULL,
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EngagementChange_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EngagementChange_engagementId_fkey" FOREIGN KEY ("engagementId") REFERENCES "Engagement"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "EngagementChange_engagementId_status_idx" ON "EngagementChange"("engagementId", "status");
CREATE INDEX IF NOT EXISTS "EngagementChange_orgId_idx" ON "EngagementChange"("orgId");

CREATE TABLE IF NOT EXISTS "EngagementDocument" (
    "id" TEXT NOT NULL,
    "engagementId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fileId" TEXT,
    "uploadedByUserId" TEXT,
    "uploadedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EngagementDocument_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EngagementDocument_engagementId_fkey" FOREIGN KEY ("engagementId") REFERENCES "Engagement"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "EngagementDocument_engagementId_idx" ON "EngagementDocument"("engagementId");
CREATE INDEX IF NOT EXISTS "EngagementDocument_orgId_idx" ON "EngagementDocument"("orgId");

ALTER TABLE "OutsideAccess" ADD COLUMN IF NOT EXISTS "engagementId" TEXT;
CREATE INDEX IF NOT EXISTS "OutsideAccess_engagementId_idx" ON "OutsideAccess"("engagementId");
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "engagementId" TEXT;
CREATE INDEX IF NOT EXISTS "AuditLog_engagementId_idx" ON "AuditLog"("engagementId");
