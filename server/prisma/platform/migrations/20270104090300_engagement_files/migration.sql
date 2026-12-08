-- Documents a client shares with its CA firm on an engagement (additive).
ALTER TABLE "EngagementDocument" ADD COLUMN IF NOT EXISTS "fileName" TEXT;
ALTER TABLE "EngagementDocument" ADD COLUMN IF NOT EXISTS "mime" TEXT;
ALTER TABLE "EngagementDocument" ADD COLUMN IF NOT EXISTS "size" INTEGER;
ALTER TABLE "EngagementDocument" ADD COLUMN IF NOT EXISTS "sha256" TEXT;
ALTER TABLE "EngagementDocument" ADD COLUMN IF NOT EXISTS "data" BYTEA;
ALTER TABLE "EngagementDocument" ADD COLUMN IF NOT EXISTS "storageKey" TEXT;
