# Support recovery across Admin Centre, Ops and Console

## What each person does

1. In **Admin Centre → Help and support**, describe the problem, choose the app and add the error code if available. Keep passwords, financial details and private employee information out of the ticket. Sharing a limited engineering report is optional. You can change that choice on the ticket.
2. In **Ops → Tickets**, take the ticket. Check the client's message. If engineering help is needed and the client agreed, choose the problem type and **Prepare handover**. Copy the code privately to the engineer handling this issue. It lasts ten minutes. Generating the code does not deliver it. A fresh code is needed after expiry. If sharing is off, ask the client to review **Engineering reports** on the ticket.
3. In **Console → Monitoring & fixes**, an engineer or owner opens **Link a support ticket**, pastes the code and selects **Review ticket**. Compare the report time, app and problem with an open incident before linking it. If no incident fits, leave the report unlinked and investigate with Support. A Viewer can follow the incident and identify its owner.
4. The engineer records the work and checks the original task on test data. If the task still fails, continue investigating. Record the successful check and confirm that the service warning has cleared. Closing an incident leaves each client's ticket with Support. Tell Support the outcome privately for each ticket.
5. In Ops, write safe steps for the client. Use **Ask client to check**, read the preview and confirm. Never ask a client to repeat a payment or submit a record again just to check whether it worked.
6. The client opens the ticket and chooses **It works now** or **Still not working**. They can include a note or send a question instead. A failure keeps the ticket active in My work. Support sends another check after the next fix. A successful check marks that ticket solved.

## Release checks

Apply the platform migration in `20270110090000_support_recovery` before updating the platform API. Roll out both APIs before the corresponding web builds. Verify the existing CLOR signing and verification keys are paired between the platform and the matching Console environment. Keep keys and handover codes out of logs, screenshots and review notes.

Use two disposable customer accounts, Support, a Viewer and an Engineer. Use a test mailbox and a simulated alert for the exercise.

- Start with sharing off. Confirm that preparing a report is refused. Enable it, prepare a code, then stop future reports. New requests must fail. An existing code can be used until expiry. Linked reports remain in the incident history.
- A report contains only a ticket number, app, problem type, opening time and optional error code. Confirm no other client identifier, message, staff note or account access travels with it. A handover cannot sign anyone in.
- Link two distinct reports to one incident. Reject a duplicate link, an expired handover and an attempt by a Viewer. Check each client sees only their own conversation. Record the task and result before closing the incident.
- Switch between a private note and a public reply. Their drafts must remain separate. Cancel the customer check preview once and ensure nothing is sent. After sending, refresh both screens and report a failure. Attempt to close using a stale Ops tab. The ticket must stay active. Check again and confirm success for only one client.
- Check keyboard focus, long labels, mobile layout and error recovery. Record versions, environment and observed outcomes separately. Do not open a real incident or contact a customer for a release test.
