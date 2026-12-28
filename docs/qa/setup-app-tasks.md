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

## A firm invites a client to take ownership

Use disposable firm and client accounts and a captured mailbox. This invitation creates a company when accepted. The ordinary setup checklist opens a company the person already uses.

1. In **Admin Centre → Company setups**, save roles and lists. As the firm’s administrator, choose **Start a client**. Confirm the right company, recipient and settings. Explain that acceptance gives the sender outside access as an Accountant. Two simultaneous starts with the same company and email must leave one invitation and one message. Confirm the client owns the new account and the firm has only Accountant access.
2. Fail the invitation list. Check that the waiting count goes away, a new start and template deletion are disabled and **Refresh invitations** reads the list without sending. A setup stays available for pending or incomplete work.
3. Compare waiting, stopped, unknown and accepted email results. An accepted email is a handoff to the email service. Confirm actual receipt separately. A pre-release invitation without a matching numbered message can show an unknown result. Ask Support to check the latest message before replacing a link.
4. In **Ops → Email log**, confirm Support cannot manually compete with a pending retry. With a stopped attempt, a retry must check whether the link still applies. For an expired or replaced link, confirm nothing leaves the capture mailbox. Test automatic retry after cancellation too. A message already in transit cannot be recalled.
5. Check the company and address before replacing the link. Escape must return to the original control. Lose the response and check the refreshed list. A competing resend or cancellation from another tab must stop on the old version. Reload older tabs after release. Never share a takeover link in a ticket.
6. Test a removed administrator, a disabled sign-in and a missing saved setup. The firm can cancel an unusable invitation. Check that the client cannot accept it and that no second company is created.
7. With an existing client, check a wrong account and a sign-in limited to one company. Neither may create a company. Have the correct account owner accept in two tabs. Confirm one company and no second login. Repeat an ordinary member invitation with an existing sign-in. The previous company, branch and warehouse must stay out of both acceptance requests, including after session refresh.
8. As a Console Viewer, search for “client setup link expired”. Check that Support can reach the email log with separate Ops access. A report of another company’s records must still go to the privacy response. Confirm ownership and the correct company with the client before closing.

Release the service before platform web. Refresh Admin Centre before resending or cancelling. Verify Console web separately. Review any custom takeover email wording for the Accountant role. No new database fields are needed.

## Check an app role against an active branch

Use a disposable Books-only company. Do not alter a real client's restrictions for a test.

1. Give an existing active member Head office membership and an Accountant role limited to East. Confirm the member cannot check customers at either branch. Repeat with a role profile. Having an assigned app is insufficient.
2. As the account administrator, open setup on Home and via the shortcut. The team step stays complete. The access check should open the existing member in the current company. Compare Branches with Roles by branch. Opening the page must leave access and invitations unchanged.
3. With two affected people, follow the count to the filtered Members list. Change companies and confirm the affected count follows the filter. Export as an authorised administrator. The branch check column should describe only the selected company. Change membership before the next export and confirm a stale list prompts a refresh.
4. In Console as a Viewer, search for “check branch access”. Try the missing branch, wrong role and no warning options. Prepare a private Support note without the search text. This must send nothing and change no permissions.
5. Confirm which office is intended. Assign only the required East membership. As the member, open East and save one test customer. Check Head office still refuses the Books task. Reopen setup and confirm both the access and customer checks are complete. Compare invitations with the initial list.
6. Deactivate East. Expect the mismatch again. Remove the remaining active membership and check for the missing branch warning. Keep disabled sign-in separate. Recheck the exact task after a correction, since one working app cannot prove every permission.

Local coverage on 28 December used the setup shortcut and Members in a browser, a direct fixture change to membership, and a customer saved through the service. It covered 320, 390, 768, 1024 and 1440 pixels. The Console exercise used simulated services. Hosted sign-in, Home navigation, the branch editor and customer form remain separate checks.
