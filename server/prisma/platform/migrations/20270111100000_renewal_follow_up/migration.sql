-- AlterTable
ALTER TABLE "EmailOutbox" ADD COLUMN     "reminderKey" TEXT;

-- CreateTable
CREATE TABLE "BillingReminderPreference" (
    "accountId" TEXT NOT NULL,
    "trials" BOOLEAN NOT NULL DEFAULT true,
    "renewals" BOOLEAN NOT NULL DEFAULT true,
    "fromHour" INTEGER NOT NULL DEFAULT 9,
    "untilHour" INTEGER NOT NULL DEFAULT 19,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingReminderPreference_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "RenewalFollowUp" (
    "accountId" TEXT NOT NULL,
    "cycle" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "contactAt" TIMESTAMP(3),
    "nextAt" TIMESTAMP(3),
    "refusedAt" TIMESTAMP(3),
    "note" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RenewalFollowUp_pkey" PRIMARY KEY ("accountId","cycle")
);

-- CreateIndex
CREATE INDEX "RenewalFollowUp_accountId_contactAt_idx" ON "RenewalFollowUp"("accountId", "contactAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailOutbox_reminderKey_key" ON "EmailOutbox"("reminderKey");
