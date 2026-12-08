CREATE TABLE "BillingCreditEntry" (
  "id" TEXT PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "invoiceId" TEXT UNIQUE,
  "reason" TEXT NOT NULL,
  "operatorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingCreditEntry_kind_amount_check" CHECK (
    ("kind" = 'GRANT' AND "amount" > 0 AND "invoiceId" IS NULL) OR
    ("kind" = 'REMOVE' AND "amount" < 0 AND "invoiceId" IS NULL) OR
    ("kind" = 'INVOICE' AND "amount" < 0 AND "invoiceId" IS NOT NULL)
  )
);

CREATE INDEX "BillingCreditEntry_accountId_createdAt_idx" ON "BillingCreditEntry" ("accountId", "createdAt");

CREATE FUNCTION billing_credit_entry_refuse_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Billing credit entries are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER billing_credit_entry_append_only BEFORE UPDATE OR DELETE ON "BillingCreditEntry"
FOR EACH ROW EXECUTE FUNCTION billing_credit_entry_refuse_change();
