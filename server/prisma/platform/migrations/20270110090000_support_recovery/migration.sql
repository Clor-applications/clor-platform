-- Existing tickets have neither consent nor an outstanding customer check.
ALTER TABLE "SupportTicket"
  ADD COLUMN "engineeringConsentAt" TIMESTAMP(3),
  ADD COLUMN "handoverAt" TIMESTAMP(3),
  ADD COLUMN "checkState" TEXT,
  ADD COLUMN "checkRequestedAt" TIMESTAMP(3),
  ADD COLUMN "checkedAt" TIMESTAMP(3);
