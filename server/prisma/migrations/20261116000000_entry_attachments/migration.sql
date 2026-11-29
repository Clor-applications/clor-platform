CREATE TABLE IF NOT EXISTS "EntryAttachment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mimeType" TEXT,
  "sizeBytes" INTEGER,
  "fileData" BLOB,
  "linkUrl" TEXT,
  "createdByUserId" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EntryAttachment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "EntryAttachment_accountId_orgId_branchId_entityType_entityId_idx"
  ON "EntryAttachment"("accountId", "orgId", "branchId", "entityType", "entityId");
