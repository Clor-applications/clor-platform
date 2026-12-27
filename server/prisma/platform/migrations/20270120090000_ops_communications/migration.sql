-- CreateTable
CREATE TABLE "OpsCallReplay" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "attestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fingerprint" TEXT NOT NULL,
    "contentEnc" TEXT NOT NULL,

    CONSTRAINT "OpsCallReplay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpsWhatsAppMessage" (
    "id" TEXT NOT NULL,
    "providerKey" TEXT NOT NULL,
    "senderHint" TEXT NOT NULL,
    "textEnc" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "handledAt" TIMESTAMP(3),
    "handledBy" TEXT,

    CONSTRAINT "OpsWhatsAppMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OpsCallReplay_orgId_ticketId_recordedAt_idx" ON "OpsCallReplay"("orgId", "ticketId", "recordedAt");

-- CreateIndex
CREATE INDEX "OpsCallReplay_expiresAt_idx" ON "OpsCallReplay"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "OpsCallReplay_ticketId_fingerprint_key" ON "OpsCallReplay"("ticketId", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "OpsWhatsAppMessage_providerKey_key" ON "OpsWhatsAppMessage"("providerKey");

-- CreateIndex
CREATE INDEX "OpsWhatsAppMessage_handledAt_receivedAt_idx" ON "OpsWhatsAppMessage"("handledAt", "receivedAt");

-- CreateIndex
CREATE INDEX "OpsWhatsAppMessage_expiresAt_idx" ON "OpsWhatsAppMessage"("expiresAt");

-- AddForeignKey
ALTER TABLE "OpsCallReplay" ADD CONSTRAINT "OpsCallReplay_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
