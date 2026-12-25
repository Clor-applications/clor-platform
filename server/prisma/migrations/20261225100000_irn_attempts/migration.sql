-- When an e-invoice registration was started, so two requests never register the same document at once.
ALTER TABLE "Invoice" ADD COLUMN "irnAttemptAt" TIMESTAMP(3);
ALTER TABLE "CreditNote" ADD COLUMN "irnAttemptAt" TIMESTAMP(3);
-- A credit note's IRN can be cancelled within 24 hours, as an invoice's can.
ALTER TABLE "CreditNote" ADD COLUMN "irnCancelledAt" TIMESTAMP(3);
ALTER TABLE "CreditNote" ADD COLUMN "irnCancelReason" TEXT;
