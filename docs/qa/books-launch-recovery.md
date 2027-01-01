# Books launch fixes and recovery

## Release pair

| Component | Local candidate | Fallback |
| --- | --- | --- |
| Platform API and shared web | fix/launch-20270101, application code at 9c246b57 | API 713592aad, platform main cc6ed992e adds only release notes |
| Books standalone worker | fix/books-launch at b4e27fd in the standalone checkout | d51a7ea |
| Database | No schema or migration change in this patch | Keep the database and intervening writes |

Check the release identifiers again immediately before deploying. The platform's Books copy and standalone Books have separate development histories. For books.clor.in use the standalone worker. Keep its source in its own repository. Resolve parallel changes before release and run CI on the combined revision. A clean Git merge check does not test that combination.

## Local API rehearsal

With the platform dependencies and generated Prisma clients ready, set PGADMIN_URL to the local test PostgreSQL administrator URL ending in /postgres. Run `scripts/qa/books-rollback.sh` from the repository root. The script exports the committed API revisions into temporary directories. It checks for dependency, shared-code and schema differences and uses the test runner's disposable database. It never switches production services.

On 1 January 2027, the local automated drill against 713592aad and the candidate passed. It stocked ten units, sold two for ₹20 and retried the same checkout through the old API and the candidate. Both returned the original invoice, payment, allocation and journal IDs. Cash was ₹20 and stock was eight. No new postings appeared, entries balanced, the journal chain tip stayed unchanged and an unrelated user received 403. The expanded test run took about 52 seconds including setup. This measures a test run, not service restoration time.

## Staging and rollback

1. Record the operator, approving release owner, current artifact IDs, database migration level and start time. Use a disposable tenant in staging. Deploy the API before either web client. Check that the new read endpoints work under the intended roles.
2. Repeat a cash sale in the browser. Interrupt the response and reload the tab. Confirm the receipt number before taking any further payment. Independently check any card or UPI transaction at the terminal. The tab retains an opaque attempt reference for up to 24 hours. Closing the tab or clearing storage can remove it.
3. Rehearse the reverse switch with writes paused. Check pending sales and hold imports and GST downloads during the switch. Restore the known matching web artifacts separately. The AWS rollback command switches only the API. Preview its plan with `scripts/release-aws.sh --rollback 713592a`. Do not use stale clients to process partial imports or recover payments.
4. Check the original IDs, cash, stock, journal counts, role restrictions, release IDs and readiness before resuming. Switch forward and repeat the checks. If anything disagrees, preserve the records, keep affected actions paused and repair forward. Record elapsed recovery time and the owner's decision.

## Remaining acceptance

- Reconcile actual opening balances, bank statement and close with the customer. Verify representative Tally data and multi-client access separately.
- Verify GST exports against a reconciled nonzero period including credit notes, ITC, adjustments and advances. Monthly exports require access to every branch of the registration. Quarterly periods and sources over 25,000 rows are blocked. No portal filing was attempted.
- Confirm public download headers and app identity after deployment. Test installation on supported devices. The accounting hostname needs a separate DNS check if it is advertised.
- Confirm the live recurring invoice job. Record approval before enabling wider access.
