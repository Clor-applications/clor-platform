-- U6: a client start carries its proof link (hashed) and when it was sent. Additive columns only;
-- the table's account-scoped policy (20270102090100_company_setups_rls) covers them.
ALTER TABLE "CompanyStart" ADD COLUMN IF NOT EXISTS "tokenHash" TEXT;
ALTER TABLE "CompanyStart" ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMP(3);
ALTER TABLE "CompanyStart" ADD COLUMN IF NOT EXISTS "lastSentAt" TIMESTAMP(3);
ALTER TABLE "CompanyStart" ADD COLUMN IF NOT EXISTS "sendCount" INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS "CompanyStart_tokenHash_key" ON "CompanyStart"("tokenHash");
