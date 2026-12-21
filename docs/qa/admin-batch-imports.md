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
3. Download corrections before closing. Fix only those rows and upload that file. Keep the original row column. A lost connection may mean the last row already succeeded. Check the directory first. Repeating a completed import skips existing records.
4. Select a result group and download the rows shown. These files are assembled in the open tab. Every download checks current permission and records the requesting person, scope and time in the account audit. A review expires in one minute. Already downloaded files stay on the device. Handle them as private company data.
5. Withdraw an invitation from Invitations if it is still pending. Review accepted access in Members. Review a branch before deactivating it. There is no bulk undo or restore.

## Acceptance checks

Use 90 valid branches, seven missing states and three repeated codes. Create 90, download seven corrections with original numbers, fill in their states, create seven, then replay the first file. Verify 97 unique branches and zero new writes on replay. Repeat with two operators submitting the same code and the same invitation simultaneously. The existing invitation link must remain valid.

Check a suspended operator and a changed company before downloads. Change a member's access after loading the page and confirm that stale Members and Branches exports stop. Try a malformed sheet, empty file, formula, repeated heading and a lost reply. Inspect results on mobile and desktop with keyboard navigation. Check real message delivery separately with approved test recipients.
