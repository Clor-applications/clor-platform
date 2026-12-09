-- Analytics plugin: workforce figures per company and month. New table only.
CREATE TABLE "AnaPeopleMonth" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "headcount" INTEGER NOT NULL,
  "joiners" INTEGER NOT NULL,
  "leavers" INTEGER NOT NULL,
  "byDepartment" JSONB NOT NULL,
  "builtAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AnaPeopleMonth_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AnaPeopleMonth_orgId_month_key" ON "AnaPeopleMonth"("orgId", "month");
