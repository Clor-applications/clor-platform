ALTER TABLE "PaymentEvent"
  ADD COLUMN "matchedInvoiceId" TEXT,
  ADD COLUMN "review" JSONB,
  ADD COLUMN "reviewVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "settlementKey" TEXT;
CREATE UNIQUE INDEX "PaymentEvent_settlementKey_key" ON "PaymentEvent"("settlementKey");
ALTER TABLE "BillingInvoice" ADD COLUMN "paymentReviewId" TEXT;
