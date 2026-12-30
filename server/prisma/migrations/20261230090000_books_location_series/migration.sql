ALTER TABLE "NumberSeries" ADD COLUMN "formatJson" TEXT;

CREATE TABLE "StockNumberClaim" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "orgId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "docType" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "StockNumberClaim_orgId_docType_number_key" ON "StockNumberClaim"("orgId","docType","number");
CREATE UNIQUE INDEX "StockNumberClaim_orgId_branchId_docType_userId_requestId_key" ON "StockNumberClaim"("orgId","branchId","docType","userId","requestId");
