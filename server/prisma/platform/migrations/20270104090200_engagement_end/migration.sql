-- Engagement end date (additive): when the 7-day reminder went, and the end-of-work summary.
ALTER TABLE "Engagement" ADD COLUMN IF NOT EXISTS "reminderSentAt" TIMESTAMP(3);
ALTER TABLE "Engagement" ADD COLUMN IF NOT EXISTS "summary" JSONB;
