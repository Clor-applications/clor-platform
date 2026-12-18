ALTER TABLE "BankBookEntry"
  ADD COLUMN "statementImport" JSONB,
  ADD COLUMN "statementKey" TEXT;

CREATE UNIQUE INDEX "BankBookEntry_orgId_ledgerAccountId_statementKey_key"
  ON "BankBookEntry" ("orgId", "ledgerAccountId", "statementKey");
