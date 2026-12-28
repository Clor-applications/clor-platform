# Admin Centre spreadsheet checks

Open **Branches → Import branches** or **Invitations → Import invitations**. Pick the company first. Use a disposable company and a test mail sink for these checks.

## Prepare the file

- Download the CSV template. Use comma-separated CSV or a single-sheet XLSX file with up to 500 data rows, 50 columns and 2 MB. Paste formulas as values. Format codes as text to keep leading zeros.
- For branches, include a unique branch code, branch name, address and state. The defaults are Service, India and unregistered GST. For Trading or Both include a warehouse code and name. Its address matches the branch. Review GST registration separately before trading.
- For invitations, use the email address, one active branch code and one company role per person. Each invitation grants a member that role at that branch. A company administrator who also manages the account must review it. Use individual invitations for broader access.
- Match the headings and review ignored columns. Optionally remember the column names for this company on this browser. Keep personal information out of column headings.

## Check, save and recover

1. Review the counts and filter to each group. Existing branches, members and prior invitations stay unchanged. Check skipped entries separately. An earlier invitation may have expired or been withdrawn.
2. Confirm the ready rows. Saving creates branches with access for the creator or sends real invitations. Stop after the current row if something looks wrong. Completed changes remain in effect.
3. Select **Correct row** for a rejected row. Change its fields and select **Check correction**. Review the result before confirming again. You can also download the remaining rows and fix the file. Keep the original row column.
4. After a lost connection, select **Recheck unfinished rows**. The last row may have succeeded. Existing records are skipped. A new confirmation is required. If the company or sign-in changed, close the panel and start again in the correct company.
5. Select a result group and download the rows shown. These files are assembled in the open tab. Every download checks current permission and records the requesting person, scope and time in the account audit. A review expires in one minute. Already downloaded files stay on the device. Handle them as private company data.
6. Withdraw an invitation from Invitations if it is still pending. Review accepted access in Members. Review a branch before deactivating it. There is no bulk undo or restore.

## Return after closing the panel

Use the same browser, account and company. Choose the original file with the same columns and select **Review rows**. Confirm the counts in **Previous import**. Rows already created or skipped are left out. The current directory is checked again. Select **Review entire file** to review all original rows, including those left out on a previous attempt. Existing records stay unchanged.

The browser can remember completed row positions for up to ten imports. It uses a fingerprint of the mapped rows, company, import type and reviewer to recognise a file. Entries expire after seven days and are cleared on a subsequent progress save. Progress excludes email addresses, branch data, file names and confirmation choices. Edits made in the panel are temporary. Download the corrections before closing to keep those edits. If storage is unavailable or the file changes, review the full file again.

## Acceptance checks

Use 90 valid branches, seven missing states and three repeated codes. Create 90, download seven corrections with original numbers, fill in their states, create seven, then replay the first file. Verify 97 unique branches and zero new writes on replay. Repeat with two operators submitting the same code and the same invitation simultaneously. The existing invitation link must remain valid.

Check a suspended operator and a changed company before downloads. Change a member's access after loading the page and confirm that stale Members and Branches exports stop. Try a malformed sheet, empty file, formula, repeated heading and a lost reply. Inspect results on mobile and desktop with keyboard navigation. Check real message delivery separately with approved test recipients.

## Branch code checks

Enter a branch manually with spaces around its code. Check that the saved code keeps its spelling without the spaces. Try to import the same code in uppercase and then enter it again in lowercase. Both attempts should leave the first branch unchanged. Submit a manual creation and spreadsheet import of the same new code together. Only one should succeed. Underscores and percent signs in branch codes are literal characters.

### Local exercise on 27 December 2026 UTC

A temporary test combined the Admin Centre mapping and review functions with the signed-in branch routes and a disposable PostgreSQL database. The first pass created 90 branches, identified seven missing states on spreadsheet rows 92–98 and skipped three repeats. Correcting those seven rows brought the number of new branches to 97. The original 100 rows all skipped on replay. The saved list, including identifiers and timestamps, was unchanged. The service tests also covered simultaneous submissions, invitation replay and download authorisation.

Repeat with a file in the deployed interface and two approved operators. The local exercise used synthetic data, two parallel requests from one owner and a test mailer. No external invitation delivery was tested.

### Two tabs and a lost confirmation

Run `npm run e2e -- --no-deps admin-branch-import.spec.ts` against the disposable local test database described in [the browser test guide](../../e2e/README.md). The scenario creates its own owner and company at each width. It is disabled on staging. Never run the fault simulation on a customer account.

1. In Branches, check the 100-row file and select **Needs correction** with the keyboard. Confirm only the 90 ready branches. Download the seven corrections. Their original numbers must be 92 through 98. Leave a second tab on the directory with those 90 additions and the existing head office.
2. Fill the missing states and submit the corrections. The test drops the first response after the service receives it. Expect a warning for row 92. Choose **Recheck unfinished rows**. The first branch already exists. Check that one row is skipped and six are ready. Saving those six requires a new confirmation.
3. Review the original file again. All 100 rows should be skipped. There should be no create action.
4. Choose **Export** in the older tab. Expect no download and a refreshed list showing the change from 91 to 98. Review it and export again. The CSV must contain the head office and each of the 97 imported codes once.
5. For the manual Members check, change a role or add a matching member in another authorised session. Confirm that the old list refreshes before export. Change the search during a slow download check. The earlier file must never appear.

A separate service test in `accountInvitations.test.ts` signs in an owner and a second administrator. Both review and submit the same branch and the same invitation. Check one creation, one duplicate refusal, one captured invitation and a preview restricted to the intended role and branch. Delivery to a real mailbox still needs a separate check.

Repeat the full journey at 320, 768 and 1024 pixels in addition to the standard 390 and 1440 pixel projects. Use the phone profile at 320 and desktop at tablet widths. During setup, check that the full company name wraps and the Open button remains reachable. At tablet widths, choose Settings on the rail and verify that its screen list stays open after navigation. Cancelling a prompt to leave unsaved edits must keep the current screen.
