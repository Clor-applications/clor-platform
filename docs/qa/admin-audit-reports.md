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

## Check account sign-ins separately from admin changes

Use a disposable account with permission to view sign-in history. Home counts successful sign-ins over 30 India calendar days including today. Usage counts each identified member once within each of four consecutive seven-day periods ending today. The labels mark each period's first day. These totals cover all companies in the account. Neither chart is a branch activity report.

1. Record more than 200 successes across a month. Include a repeat member, an unsuccessful attempt and a different account. Check the total on Home and the four separate counts on Usage. A success without a member ID only contributes to Home.
2. Check the last millisecond before midnight in India and midnight itself with the device set to a different time zone. Confirm the day labels, freshness time and recent admin activity agree with the audit log.
3. Use Tab and the arrow keys to read the values. Check the table with a screen reader and confirm the page fits at 320, 390 and 1440 pixels.
4. Check a new account with no recorded activity. Interrupt a request and retry. An incomplete response must show an error. A successful empty response must say there were no recorded sign-ins.
5. Switch from an owner to a billing administrator in another company. The previous directory and counts should disappear immediately. Billing access alone does not show the weekly chart. Verify that a signed-out request, a mismatched company and a user without security viewing rights cannot read the report.

Publish the platform database update and service before the customer web app. Check the reporting index is valid and compare the account totals with the authorised event source. Keep the original event detail screen available for investigation.
