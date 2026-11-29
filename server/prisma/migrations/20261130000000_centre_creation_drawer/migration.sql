CREATE TABLE "CentreGroup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CentreGroup_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CentreGroup_orgId_name_key" ON "CentreGroup"("orgId", "name");
CREATE INDEX "CentreGroup_accountId_orgId_idx" ON "CentreGroup"("accountId", "orgId");

ALTER TABLE "AccountingDimension" ADD COLUMN "branchIdsJson" TEXT;
ALTER TABLE "AccountingDimension" ADD COLUMN "groupId" TEXT REFERENCES "CentreGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AccountingDimension" ADD COLUMN "sharedKey" TEXT;
CREATE INDEX "AccountingDimension_orgId_sharedKey_idx" ON "AccountingDimension"("orgId", "sharedKey");
