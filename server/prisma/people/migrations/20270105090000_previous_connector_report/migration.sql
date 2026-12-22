-- A missing earlier report remains unknown until this connector sends another.
ALTER TABLE "SiteAgent"
  ADD COLUMN IF NOT EXISTS "previousQueueAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "previousLines" INTEGER;
