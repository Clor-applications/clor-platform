ALTER TABLE "OpsWhatsAppMessage"
  ADD COLUMN "replyRouteEnc" TEXT,
  ADD COLUMN "replyUntil" TIMESTAMP(3),
  ADD COLUMN "replyStatus" TEXT;
CREATE INDEX "OpsWhatsAppMessage_replyUntil_idx" ON "OpsWhatsAppMessage"("replyUntil");
