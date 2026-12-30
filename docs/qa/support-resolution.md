# Support recovery across Admin Centre, Ops and Console

## What each person does

1. In **Admin Centre → Help and support**, describe the problem, choose the app and add the error code if available. Keep passwords, financial details and private employee information out of the ticket. Sharing a limited engineering report is optional. You can change that choice on the ticket.
2. In **Ops → Tickets**, take the ticket. Check the client's message. If engineering help is needed and the client agreed, choose the problem type and **Prepare handover**. Copy the code privately to the engineer handling this issue. It lasts ten minutes. Generating the code does not deliver it. A fresh code is needed after expiry. If sharing is off, ask the client to review **Engineering reports** on the ticket.
3. In **Console → Monitoring & fixes**, an engineer or owner opens **Link a support ticket**, pastes the code and selects **Review ticket**. Compare the report time, app and problem with an open incident before linking it. If no incident fits, leave the report unlinked and investigate with Support. A Viewer can follow the incident and identify its owner.
4. The engineer records the work and checks the original task on test data. If the task still fails, continue investigating. Record the successful check and confirm that the service warning has cleared. Closing an incident leaves each client's ticket with Support. Tell Support the outcome privately for each ticket.
5. In Ops, write safe steps for the client. Use **Ask client to check**, read the preview and confirm. Never ask a client to repeat a payment or submit a record again just to check whether it worked.
6. The client opens the ticket and chooses **It works now** or **Still not working**. They can include a note or send a question instead. A failure keeps the ticket active in My work. Support sends another check after the next fix. A successful check marks that ticket solved.

### A second ticket arrives during recovery

Open one incident in two signed-in sessions. Use an Engineer and an Owner. With a first ticket linked and the fix in progress, have the Engineer check the task with test data. Select the confirmation next to that ticket and record the result. In the other session link a second report before the Engineer submits.

- The incident must stay open. After refresh the new report needs its own check. Keep the result already entered available to the Engineer.
- Check the second task, update the result and submit after the service recovers. A Viewer should see both checked tickets in the history with no controls for closing the incident.
- Confirm Console sends no client reply. Support checks each case with its own client in Ops. A successful engineering check alone cannot close the client’s ticket.

## When the link confirmation is missing

1. In **Monitoring & fixes**, choose **Check incident**. This reads the record without submitting anything. A support ticket must match the ticket number on the selected incident. For a request, both its ID and the time of the matching operation must agree.
2. If the link is confirmed, use **Open incident** to check the entry. Linking a report does not resolve the incident or notify the client.
3. If the check fails or the entry is missing, ask the engineer on duty to confirm the record before trying again. **Leave unconfirmed** clears this review without undoing any link. Request a fresh code from Support if needed.
4. In a practice environment, interrupt each confirmation, make the first read fail and check again. Confirm one link attempt per item. A different incident, ticket or request time must never confirm the link. Change the search range or request ID and check that the previous evidence disappears. Repeat using the keyboard at phone width.

## A promised call and a client reply

Use an approved trial company, a Support operator and a read-only colleague. Keep real clients and contact details out of the test.

1. Record that the client declined regular contact. Check that a trial ending soon generates no invitation to call. A later extension must keep that decision for the new trial end date.
2. In Admin Centre, request one callback from Billing. In Ops, open the billing ticket and choose **Plan one callback**. Enter the agreed time in India. Save once. If the result is unclear, choose **Check latest ticket** and compare the owner, action and deadline.
3. Leave **Keep the next step with Support** selected and choose **Send reply**. The client should see **With CLOR**. Check that the ticket stays out of **Needs your reply**. The client must see neither the private task nor the staff owner. A lost confirmation followed by **Retry same reply** should leave one public message.
4. When Support genuinely needs an answer, clear that choice and send a question. The client should see **Waiting for you**. Either way, the scheduled task stays in **My work**. When overdue, it should appear in Support alerts. The read-only colleague can view the ticket but cannot act on it.
5. Leave **It is solved** open in Admin Centre. Change the planned time in Ops. The old client view must require a refresh before it can remove that task. Choose **Keep open** when a call is still expected.
6. After the call, confirm the outcome with the client. Resolve the test ticket and check that its deadline and alert clear on the next run. Verify the original refusal, subscription and reminder preferences still apply.

Deploy the service before the web clients. An older Admin Centre tab must reload before resolving a ticket with a scheduled task. Use the latest Ops version to send confirmations so that they stay with Support.

## Release checks

Apply the platform migration in `20270110090000_support_recovery` before updating the platform API. Roll out both APIs before the corresponding web builds. After the Console service update, an older page cannot close an incident with linked tickets. Reload the updated Console and check each task. Verify the existing CLOR signing and verification keys are paired between the platform and the matching Console environment. Keep keys and handover codes out of logs, screenshots and review notes.

Use two disposable customer accounts, Support, a Viewer and an Engineer. Use a test mailbox and a simulated alert for the exercise.

- Start with sharing off. Confirm that preparing a report is refused. Enable it, prepare a code, then stop future reports. New requests must fail. An existing code can be used until expiry. Linked reports remain in the incident history.
- A report contains only a ticket number, app, problem type, opening time and optional error code. Confirm no other client identifier, message, staff note or account access travels with it. A handover cannot sign anyone in.
- Link two distinct reports to one incident. Reject a duplicate link, an expired handover and an attempt by a Viewer. Check each client sees only their own conversation. Record the task and result before closing the incident.
- Switch between a private note and a public reply. Their drafts must remain separate. Cancel the customer check preview once and ensure nothing is sent. After sending, refresh both screens and report a failure. Attempt to close using a stale Ops tab. The ticket must stay active. Check again and confirm success for only one client.
- Check keyboard focus, long labels, mobile layout and error recovery. Record versions, environment and observed outcomes separately. Do not open a real incident or contact a customer for a release test.

## Find a ticket that already exists

Use a disposable account with one old ticket waiting for the client and 101 newer resolved tickets. Include the old reference in a different subject. Use a second account, an ordinary member and staff with read-only access.

1. On Admin Centre Home, choose **Reply**. One waiting ticket should open directly. With several waiting, the action should show the waiting list. Verify the count across all pages.
2. Open **Support**, choose **All**, go to the last page and open the oldest ticket. Return to the same page by keyboard. Change the page size, search a subject and then search the complete ticket number. The exact reference should return only that ticket. Search while **Resolved** is selected and use **Check all statuses** to restore a hidden result.
3. Verify that a member sees only their own tickets, including in counts. Switch accounts and repeat the search. Withdraw access during a refresh and check the old results disappear. A temporary connection failure should label any retained results and offer a retry.
4. In Ops search the same number from the top bar and open it with Enter. Check **Tickets → All statuses** too. Verify a private staff note stays out of Admin Centre. Solved tickets can reopen on a reply. Closed tickets require a new question referencing the old number if help is still needed.
5. In Console choose **Manage operations → Existing ticket**. Explain the status and next action to the caller. Prepare the note for Support and check that the search text and customer details stay out. No message should be sent.

## Find an engineering update by ticket number

1. In a disposable environment, link T-72 and T-721 to one open incident. Link T-72 to an older verified incident too. Add 50 newer unrelated verified records. Keep a second test ticket unlinked. Use a Viewer, an Engineer and private sample data.
2. From **Daily overview → Find by ticket**, enter T-72. Repeat from the page guide under **Existing ticket**. Check that the guide opens a blank field. No ticket number should appear in the URL. Confirm the two records appear with the open investigation first. The search result must omit T-721, notes and error codes. Use **Open incident in a new tab** for the current record. Check that the Viewer can read progress without editing it.
3. Check the handling person and next update against the active incident. If there is no confirmed contact, ask the engineer on duty, then the shift lead. Check a disconnected alarm feed. Ticket history alone cannot prove service health. A service test cannot confirm a client reply. Ask Support to check the same ticket in Ops.
4. Test the unlinked number, a failed read, a slow response after changing the number and a five-minute-old result. Only a successful empty check may say there is no linked incident. Check that practice records cannot give instructions to contact real staff. Confirm that nobody has received a message and ticket ownership has stayed the same.

Deploy the Console service before its web interface. This lookup uses the existing incident history, with a maximum of 50 exact matches. Older results give a summary. Only records also available in the current incident list have an open link.

## Recover a lost ticket confirmation

Apply the platform migration `20270117090000_support_submissions`, then deploy the updated platform API before the web apps. Older clients can still send, but only a request carrying its original reference can recover the earlier result. Use a disposable account and a test mailbox or simulated mail. Keep customer text, images, phone numbers and sign-in details out of the test record.

1. In Admin Centre, create a ticket. Drop the response after the server saves it. Check the subject, screenshot and consent controls are locked. Try to close, then choose **Stay here** and press Enter on **Retry same ticket**. Check for one ticket and one opening message. Try Help and **Call me** separately.
2. Reply on that ticket. Lose the confirmation, refresh the conversation, then select **Retry same reply**. Confirm the original message appears once. Repeat after a staff update. The later status must survive. A genuinely new reply needs a fresh review of any changes.
3. In Ops, try a private note, a public reply, **Ask client to check** and **Send and mark solved** on suitable test tickets. Drop each confirmation. The retry must preserve the original action and recipient. Check one entry in the staff activity log and at most one reply email per public reply. Check the test inbox separately. Private notes must be absent from the client conversation and email.
4. Remove a screenshot or withdraw access between attempts. Confirm a retry cannot restore the image or reveal a restricted conversation. Verify a second author can send independently.
5. In Console, open **Manage operations → Existing ticket**. Ask the operator to guide a caller who lost confirmation. The retry option works while the original form remains open. After closing, check **Admin Centre → Support → All** for the existing conversation before starting over. Ask Support to verify missing history and access.
