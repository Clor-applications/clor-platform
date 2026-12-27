# Check the workload report in Ops

Use a disposable company and staff test accounts. Never contact clients or change live assignments for this exercise.

1. Open **Ops → My work**. Search for the test company and choose **Workload report**. The figures include every page matching the search and type. The work list filters below the report only change the list.
2. Find a past-due Sales callback and an overdue issued invoice. Open **Sales** and **Billing** separately. Each result should match the selected total. A ticket with no deadline cannot be overdue. A shared invoice belongs to Billing. Other work follows the current owner’s active staff role. Owners without a matching active role appear under **Other staff**. An overdue action without an assignee appears under **No owner**.
3. Open **Measured**. Check the time for each open ticket or demo lead from creation to its earliest recorded assignment or public staff reply. A staff-created lead owned at creation shows **At creation**. A private note should leave an unassigned ticket under **Awaiting an owner**. A transfer from an earlier owner with no earlier assignment or reply belongs under **Incomplete history**. These last two groups do not affect the median.
4. With only a two-minute and a ten-minute wait measured, expect six minutes. With no measurements, expect **No measured requests**. An appointment and callback for one lead can create two actions. Only one request should enter the median. Treat this as a snapshot of open work. It cannot measure historical service levels or prove that a missing event never happened.
5. Open a record and return to My work. Check the group and search. Clear the group and change the type. Refresh after another operator takes a ticket. Confirm that it leaves the waiting group. Check that closing the report restores normal work controls.
6. Repeat as read-only staff. Check that the same restrictions as My work apply, including no assignment button, protected approvals or renewal callbacks. Check a customer cannot read the report. Verify keyboard focus after choosing a group, phone layouts, and recovery after an interrupted load. A failed request must never display zero as a result.

The report adds no jobs or writes. Publish the API before enabling the new interface. The earlier web app can use the updated API without requesting the report. If a count looks wrong, note the role, time in India, work type and group. Share only a safe test reference with the team responsible for Ops.

## A shared workstation and changes in staff access

Use a disposable account for each role and an isolated test company. Keep real staff and customer records out of the exercise.

1. As an Ops owner, open **Staff and roles**. Have a second authorised test owner change the role to Read-only. Return to the first tab. After the access check, verify the previous staff list disappears, Overview opens and the notice explains who can manage access. Dismiss the notice with Enter. The address should return to Overview and focus should move to the main content.
2. Open an outdated link with a fake record reference. Confirm the notice and page title never repeat the reference. On a shared device, change the signed-in person while a check is still loading. The original person's search, work list and dialogs must disappear immediately. A delayed reply for the original person must not restore them.
3. Simulate a missing user, a different staff ID and an unknown role. Confirm that the staff menu stays unavailable. Fix the test response and use **Try again**. The allowed page should open. A confirmed refusal must clear the workspace.
4. Start a harmless draft. Return to the tab during a temporary service failure. Check that the draft and controls are hidden. Retry as the same person with the same role. Confirm the draft returns without a save. Repeat with a different role and confirm the draft is gone.
5. From **Staff and roles**, open **Review handovers**. My work should open with **Needs handover** selected. Simulate a failed list request and confirm the selection stays in place with a retry. Check the loading, error and empty states at phone width.

The server checks access on each request. The additional browser check runs when the window regains focus. It does not provide immediate notification of changes in a continuously active window.

## Demo handover when a staff member loses access

1. With two practice staff accounts, book a demo and add a separate callback. Leave the booking open in another tab.
2. Disable the host's sign-in in the test environment. Repeat with a missing authenticator. Keep their Ops role active for each check.
3. As the second staff member, open **My work → Needs handover**. Check that both dates appear. In the original tab try to move the booking or the callback. The save must stop, refresh the team and preserve the draft. Check that no new call history appears.
4. Open the saved request. The current host should be marked unavailable. Try **Record call result → No answer**. Confirm the explanation about choosing a replacement. Closing a callback or cancelling a booking must still work without assigning new work.
5. Choose a replacement with the keyboard under **Looked after by**. Keep both dates and save. Check that both entries move to the new person's My work. A stale tab must not overwrite the handover. Confirm that a booking conflict keeps the original dates and host.
