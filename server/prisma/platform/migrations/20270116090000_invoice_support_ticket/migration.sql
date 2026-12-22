-- Leave ordinary and older tickets unlinked. Free text cannot prove an invoice match.
ALTER TABLE "SupportTicket" ADD COLUMN "billingInvoiceId" TEXT;
CREATE INDEX "SupportTicket_accountId_billingInvoiceId_status_idx"
    ON "SupportTicket" ("accountId", "billingInvoiceId", "status");
