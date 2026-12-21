-- CreateTable
CREATE TABLE "OperatorDemoViews" (
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "settings" JSONB NOT NULL,

    CONSTRAINT "OperatorDemoViews_pkey" PRIMARY KEY ("userId","role")
);

-- AddForeignKey
ALTER TABLE "OperatorDemoViews" ADD CONSTRAINT "OperatorDemoViews_userId_fkey" FOREIGN KEY ("userId") REFERENCES "PlatformOperator"("userId") ON DELETE CASCADE ON UPDATE CASCADE;
