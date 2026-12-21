-- CreateTable
CREATE TABLE "CompanySetupWork" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "ownerId" TEXT,
    "issue" TEXT,
    "ticketId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanySetupWork_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanySetupWork_orgId_step_key" ON "CompanySetupWork"("orgId", "step");

-- AddForeignKey
ALTER TABLE "CompanySetupWork" ADD CONSTRAINT "CompanySetupWork_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;
