# Company setup checks for subscribed apps

Use disposable companies and a signed-in account administrator. Check Home → Company setup and the Setup shortcut on another Admin Centre page. Home already has a checklist and should load the checks once.

| App | What completes its check | What to verify |
| --- | --- | --- |
| Books | At least one active customer visible online | Open Customers from the checklist. Check for a customer saved only on the original device before creating one. An invisible first customer must never hide a permitted later customer from this check. |
| People | One current employee in the permitted directory | An invitation alone cannot complete this step. |
| Attendance | One record dated today or earlier within the permitted team | A future record and a different team’s record do not count. A previous day still counts. |
| Payroll | One employee included in payroll according to Payroll overview | A hold alone is insufficient. Salary review and running payroll remain separate. |

1. Start with Books only. Confirm the other three app tasks are absent. Open Customers and check the current company before adding data.
2. Enable the other apps. Check the empty guidance and create a test payroll employee and a past attendance record. Reload Admin Centre and verify the four checks.
3. With restricted customer and team access, confirm the two new checks return only true or false. Confirm an administrator cannot read another company's checks. Remove app access. Expect directions to ask the responsible person and no shortcut into that app.
4. Simulate an unavailable app or incomplete response. Retry the check. Confirm an unavailable result never prompts someone to enter a duplicate.
5. Check 320, 390, 768 and 1280 pixel layouts, keyboard operation, and that the two setup entry points give the same answer.

These checks show visible work in the current company. They do not certify payroll accuracy, attendance approval or readiness to bill. Publish the service changes first. Verify the existing Customers link across hosts after the platform web release. The standalone Books build is unchanged.

## Review sign-in and app access during setup

Use a disposable Books-only company with two branches and a separate company on the same account. Check both **Home → Company setup** and the setup shortcut on another page. Use an owner or administrator who can see Members.

1. Add a second member to the first company with Books access. Switch off this test person's sign-in while keeping their account membership and role. Refresh setup. The invitation step should recognise the existing person. The access step must explain that sign-in is off.
2. Open **Check app access for active members**. With one issue, the person's existing record should open. Confirm the message explains why an invitation or role change cannot restore sign-in. Opening the record must leave access, roles and invitations unchanged.
3. Add a different active member without an app role. Refresh setup. Expect separate counts for unavailable sign-ins and missing roles. Open Members and confirm the selected company filter. Check the appropriate branch for each person. A person only in the second company must be absent. A suspended account membership must not add a missing role.
4. Restore the test sign-in and check again. The remaining issue should open the other person's record. Give that test person a permitted role for the intended branch, refresh and confirm the access step clears. Check branch permissions separately by signing in as that person. Never restore intentionally disabled access to complete a checklist.
