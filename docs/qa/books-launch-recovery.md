# Books launch fixes and recovery

## Release pair

| Component | Local candidate | Fallback |
| --- | --- | --- |
| Platform API and shared web | integration/launch-quicko-20270101, application code at 54a2fcf5 | API 713592aad, platform main cc6ed992e adds only release notes |
| Books standalone worker | integration/books-quicko-20270101 at 0728600 in the standalone checkout | d51a7ea |
| Database | No schema or migration change in this patch | Keep the database and intervening writes |

Check the release identifiers again immediately before deploying. The platform's Books copy and standalone Books have separate development histories. For books.clor.in use the standalone worker. Keep its source in its own repository. The integration branches include the Quicko changes at 27f42c5f0 and 4b7bf6c. Run hosted CI against the final combined revisions before release.

## Combined local verification on 1 January 2027

| Check | Result |
| --- | --- |
| Platform web | 5,194 tests passed across 673 files |
| Standalone Books | 2,056 tests passed across 277 files |
| Platform Books copy | 152 tests passed across the 17 CI files and three regression suites |
| API | 202 tests passed across all 14 change-related files plus the route manifest and reconciliation suites |
| Builds and static checks | Three web builds, server build, TypeScript, console separation and route inventory passed. Platform lint passed with 339 warnings. Books lint excludes the archived ZIP source and backup Vite configuration. |
| Local download pages with live manifests | Books and Accounting selected Accounting 1.0.4, Payroll selected Payroll 1.0.4 and Attendance selected Attendance 2.6.1. No binary was installed. |

Provider checks used simulated responses. No provider onboarding, live GST verification or filing was performed. GSTR-2B matching uses the selected month and GSTIN. Duplicate supplier invoice keys or split files now stop the comparison. Review the completeness of the Books data separately before relying on a match.

## Local API rehearsal

With the platform dependencies and generated Prisma clients ready, set PGADMIN_URL to the local test PostgreSQL administrator URL ending in /postgres. Run `scripts/qa/books-rollback.sh` from the repository root. The script exports the committed API revisions into temporary directories. It checks for dependency, shared-code and schema differences and uses the test runner's disposable database. It never switches production services.

On 1 January 2027, the local automated drill against 713592aad and the candidate passed. It stocked ten units, sold two for ₹20 and retried the same checkout through the old API and the candidate. Both returned the original invoice, payment, allocation and journal IDs. Cash was ₹20 and stock was eight. No new postings appeared, entries balanced, the journal chain tip stayed unchanged and an unrelated user received 403. The expanded test run took about 52 seconds including setup. This measures a test run, not service restoration time.

### Optional standalone client check

Set BOOKS_CHECKOUT to the absolute path of a trusted standalone checkout and run the same command. The script extracts the committed client modules into the temporary directory. It uses the previous POS client against the previous API and then checks the saved reference against the current API using the new client. The local run with Books b0648f1 passed. The subsequent 0728600 commit changed only lint configuration.

The original receipt was recovered. The ₹20 zero-rate sale appeared in both the JSON and workbook models for GSTR-1 and GSTR-3B. The GSTR-3B snapshot also returned the purchase bill. This test exercises the client libraries with simulated browser storage over local HTTP. It does not switch deployed assets or exercise a browser cache.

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
