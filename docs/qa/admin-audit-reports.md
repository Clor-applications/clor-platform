# Admin Centre account audit reports

## Find and download changes

Open Admin Centre → Security → Audit log → Account as an account owner or administrator. This report covers the account across companies. For changes made inside a company, use This company. The account report does not attribute changes to a branch.

Choose a date range, result, action or person. Both dates cover the full day in India, including the last millisecond of the end date. The summary shows the number of events for those filters, how many have loaded and the time checked. Refresh starts a new report. Show older keeps the original cut-off time.

Search filters the rows on screen. Export rechecks all pages at the report cut-off, applies that search to every row and includes the selected CSV columns. A match may be on a page you have not opened. Only download records that you need. Use Stop export to cancel a pending download. After a failed check or a permission change, no partial file should appear. Reopen the report with the correct account role and refresh.

Under Default view and export columns, choose the columns to keep. Action always stays in the file. Save as default remembers the action, result, date range and columns for the signed-in person and account on this device. A rolling period moves daily. An explicit range stays fixed. The saved view excludes the selected person, search text and audit records. Remove default clears the saved preference.

## Verification

1. Use a disposable account with an owner and a regular member. Create events immediately before and after a reporting month, on its first and last milliseconds and at identical timestamps. Include over 200 matching events and one unrelated account.
2. Confirm the count, first page, next page, full CSV, first and last timestamps and unique rows. Search for a person outside the first page. Exclude Who and check that column is absent. Detail text can still contain names. Verify a pinned view after reload and isolation from another account.
3. Try reversed dates, an invalid date and a page reference from a different account. Confirm refusal. Verify an ordinary member cannot open the report. Remove access while the download is waiting, stop an export, and simulate duplicate or missing pages. Expect no file.
4. Check 320, 390, 768 and 1280 pixel layouts, keyboard operation, loading and error recovery. Repeat with authorised users on the deployed versions after approval.

## Release notes

Ship the API before the web app. The web app disables export if it cannot verify the server count. No schema changes. Each request rechecks account access. The cut-off excludes newer records and the client checks the total and event IDs before downloading. Display names reflect the current directory. Large exports use browser memory for the selected report. Check representative traffic and volume before rollout.

Saved views are local to a browser profile. Cross-device sharing, automatic delivery and branch-level reports are separate work.
