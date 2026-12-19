-- Run with psql -X -v account_id=... -v org_id=... -v branch_id=... -f reviewStatementPayments.sql
-- Use an approved read-only connection. Compare these candidates with bank evidence
-- before retrying a payment. Similar amounts and dates alone do not prove a match.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT set_config('clor.org_id', :'org_id', true) AS review_org \gset
WITH pending AS (
  SELECT *
  FROM accounting."BankBookEntry"
  WHERE "accountId" = :'account_id' AND "orgId" = :'org_id' AND "branchId" = :'branch_id'
    AND source = 'STATEMENT' AND "linkedPaymentId" IS NULL
    AND "contraLedgerAccountId" IS NULL AND NOT reconciled
), candidates AS (
  SELECT b.id AS statement_id, b.date AS statement_date, b.direction, b.amount,
         p.id AS payment_id, p.number AS voucher, p.date AS voucher_date,
         p.reconciled AS voucher_reconciled,
         COALESCE(NULLIF(lower(trim(b.reference)), '') = lower(trim(p."instrumentRef")), false) AS reference_agrees
  FROM pending b
  LEFT JOIN accounting."Payment" p
    ON p."accountId" = b."accountId" AND p."orgId" = b."orgId" AND p."branchId" = b."branchId"
   AND p."ledgerAccountId" = b."ledgerAccountId" AND p.amount = b.amount AND p.status = 'POSTED'
   AND ((b.direction = 'IN' AND p.direction = 'RECEIPT') OR (b.direction = 'OUT' AND p.direction = 'PAYMENT'))
   AND (p.date = b.date OR NULLIF(lower(trim(b.reference)), '') = lower(trim(p."instrumentRef")))
   AND NOT EXISTS (
     SELECT 1 FROM accounting."BankBookEntry" used
     WHERE used."accountId" = p."accountId" AND used."orgId" = p."orgId" AND used."linkedPaymentId" = p.id
   )
)
SELECT *, count(payment_id) OVER (PARTITION BY statement_id) AS voucher_candidates,
       CASE WHEN payment_id IS NOT NULL THEN count(*) OVER (PARTITION BY payment_id) END AS possible_statements
FROM candidates
ORDER BY statement_date, statement_id, voucher;
ROLLBACK;
