-- CreateTable
CREATE TABLE "SupportScreenshot" (
    "ticketId" TEXT NOT NULL,
    "image" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportScreenshot_pkey" PRIMARY KEY ("ticketId")
);

-- AddForeignKey
ALTER TABLE "SupportScreenshot" ADD CONSTRAINT "SupportScreenshot_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
