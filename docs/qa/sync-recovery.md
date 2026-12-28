# Connection recovery

## Start with a customer report

1. In Admin Centre open **Apps → Integrations**. Search for the office or reader by name. Expand **Connection details**. Refresh reads status only.
2. Compare the last contact, the last successful read and the last new punch saved. A reader can answer with no new punches. A resend can add punches while the reader is still offline. All times in the receipt use India time.
3. For an access refusal, ask the administrator to check permissions in the connected service. Never request passwords or tokens. For a silent reader, check its power and internet. Keep the office computer on. Preserve the reader log and the connector queue.
4. Compare the queue report time and oldest waiting time. Unknown means the device did not supply the figure. A previous zero does not establish the current queue size. Wait for a fresh report.
5. For the displayed batch, new plus repeats plus rejected must equal punch lines. Add records set aside to compare with the reported source total. Resent totals cover queued punch lines only. Do not sum retries. A saved punch may still need a person assigned or a clock correction before payroll.
6. Ask the attendance administrator to check rejected records in the original log. Confirm a fresh punch appears once in attendance. If anything is missing, keep the case open and give Support the office, time and totals. Keep employee data out of Console.

## Report missing punches from Integrations

Use a disposable company, a second company, a test reader and captured mail. With the same reader name in both companies, check that only the selected company’s figures are visible. No physical disconnection is needed for the simulated exercise.

1. In Admin Centre → Integrations → Attendance readers → Connection details, choose **Report missing punches**. Check the company, reporting branch, reader, contact and batch times in India. The reporting branch is the operator’s selected branch. It does not identify the physical location of the reader. A file import needs a different check.
2. Compare a source total of 11 with 2 set aside and 9 punch lines. Check 6 new, 2 repeats and 1 rejection. Agree to share the displayed details with Support only after checking them. Keep employee names, device passwords and punch logs out of the message. An Engineering report needs its own permission.
3. Change the totals or reporting branch before sending. Expect a fresh review, the original note and both sharing choices cleared. Another company, temporary support grant, unauthorised role or a browser-supplied replacement report must not create a case.
4. Lose the reply after saving. **Retry same request** returns the same ticket even if new punches have arrived. A different submission by the same reporter for this reader should point to their active or solved ticket without attaching another report. Open it and follow the conversation there. A closed ticket permits a new request.
5. In Ops → Support tickets, open the same ticket as Support. Compare **Reader report at opening** with current Connections and the original office log. Check the first report survives a reply. Sales and read-only staff must not see the report. Without permission, a request to prepare a handover must fail. With permission the usual short-lived Engineering report carries the reference, app, time, problem type and any error code. Keep the branch, reader, totals and customer conversation in the private ticket.
6. As a Console Viewer, search for **reader sync stopped**. Check the guidance for a delayed queue. A zero count alone cannot prove that punches arrived. Ask Support to verify the whole affected period and one fresh punch exactly once. If multiple companies are affected, check for an incident before linking another ticket.
7. In Ops, choose **Ask client to check**. Staff cannot mark a reader case solved or closed before confirmation. Report a failed check in Admin Centre. Confirm the same case remains open. Ask for another check and report success. Only after client confirmation should Support close the case. A later reply reopening the issue requires fresh confirmation.

Apply platform migration `20270126090000_support_reader_report` before the service. Existing tickets have no attachment. Publish Ops and Admin Centre after the service and Console guidance separately. For rollback leave the nullable field in place, preserve the ticket reference and ask Support to keep reader tickets open for manual client verification. Never use an older service to bypass the check.

### Confirm in the reporting company

Use two disposable companies in one account. Keep a separate test account outside it. Turn off external delivery.

1. In company A, report a missing punch from Integrations. Note the ticket number. In company B, the account owner can still read the conversation and reply. The reader report and result controls must be absent. An unrelated account cannot open the ticket.
2. Check **It is solved** and both **It works now** and **Still not working** at the service boundary. All three require access to the reader report in A. With B selected the service returns 403 and the status stays unchanged. A ticket without a reader report follows the existing support rules.
3. In A, open the original report and ask Support to request a check. Verify a failed check leaves the same ticket open. Reconcile the original log and the register before confirming the later check. Support should only then close the ticket.
4. In a local exercise, drop the response to a result. Refresh after losing permission to view the report. The retry action must disappear without another submission. Confirm the original result from the ticket history in A before attempting it again.
5. In Console, ask a first-time Viewer to help with **reader sync stopped** when the customer cannot see the check buttons. Confirm they direct the customer to the reporting company or its administrator. Keep the ticket number and avoid requesting punch logs or employee details.

Publish the platform service first, then Admin Centre. Publish the Console guidance separately. The new service returns `canConfirm: false` on a readable ticket whose reader report is unavailable in the current company or role. Older screens may still show the buttons. Refresh the page after publication. On rollback, leave the column in place and follow the manual confirmation rule above.

## Staff checks

In **Ops → Broken connections**, select a connection type, expand the row and open the customer. Refresh Connections after the office checks. A rejection stays in the review list for seven days, including after a later successful batch. This history alone cannot say whether it has been corrected. A file import does not need a heartbeat.

In **Console → Integrations**, choose the reported problem. For several companies with the same symptom, check existing incidents and ask the engineer on duty to investigate. Console shows access to monitoring tools. Confirm the customer task separately through Support.

For an unconfirmed payment, invoice or Tally entry, ask Finance to check the reference at both ends. Do not resubmit based on a timeout. No control on these status pages sends money or posts a voucher.

## Check how recent the result is

Use a test company and leave messages unsent. The five-minute limit applies to the page check. The time of the last reader report is separate. Refreshing does not make an old report current.

- In **Admin Centre → Apps → Integrations**, delay the first read for 30 seconds. Check that the page offers a retry and shows no totals. Let the retry succeed before the original reply arrives. Change companies during another refresh. The earlier company’s search and results must disappear.
- In **Ops → Plugins and integrations**, compare the number of offline readers with **Offline readers**. A reader silent for 40 minutes can appear here before it appears in the day-long outage list. The same reader can appear in both lists. Avoid adding the counts together. Check that a limited list is labelled partial.
- Fail one service check. Try again for that service and confirm that other services keep their results. Check with a restricted role that unavailable services are never requested.
- As Support, open the retry window for a test customer with failed email. Leave the window open for five minutes. **Send again** should be unavailable until you close the window, refresh and review the latest count. Do not send any messages during this test.
- With a local capture mailbox only, replace one failed message with another after opening the confirmation. Keep the count unchanged. Confirm that the retry stops, asks for a new review and sends nothing. Repeat after an automatic retry and a lost response. Refreshing must never trigger delivery. Check that the newest 50 limit is clear and that read-only staff cannot retry.
- Release the service before Ops. Older tabs without the reviewed batch will need to reload Ops. A missing or expired review must stop the send. If the result is uncertain, check **Platform → Email log** before taking any further action.
- As a Viewer in **Console → Integrations**, select **Payment or Tally entry**. After five minutes, check that the provider results disappear and the guidance remains. Fail one refresh and then recover. The selected question should stay in place.
- On a narrow phone, confirm that long service labels and results stay clear of the Open button. Try the controls with the keyboard and verify that the status can be read without relying on colour.

## Release and verification

- Apply the additive People migration before the API. Check index creation time and locks on production-sized reader history in a rehearsal. Deploy the API before the platform web app. Release the Console web app separately.
- Existing connectors can send queue counts. Oldest waiting time and retained vendor references on resend require a separately versioned, signed connector rollout. Do not replace an installed connector during this check. Historical batches can lack fields and existing spool files can lack references.
- Use an approved test office and a disposable company. Disconnect after a batch is read, lose the reply twice after saving, then reconnect. Compare source totals, stored punches, rejected reasons and the next live read. Verify one web notification per new punch. Simulate denied access, restored access, a reused source reference and an invalid date. Verify isolation with another company and a non-staff account.
- Local tests cover the file queue, simulated lost replies and API requests. A physical reader, signed upgrade, live notification delivery, TallyPrime double import and production sign-in each need separate evidence. Respect the connector storage and request limits during testing.

## An online reader with a missing attendance alert

Use an isolated test company with a recently contacted reader. Keep the device online while a company-wide missing attendance warning remains open.

1. Check **Admin Centre → Home** before the morning check, including the day after a holiday. The alert should show when it opened in India. An open alert alone cannot tell us that nobody attended today.
2. Choose **Review integrations** and search for the warning from Home. Verify **Needs attention**, the original alert date and the instruction to compare attendance records. Open **Connection details**. A healthy device can appear alongside this company warning.
3. Check that **Manage Attendance readers** opens the correct app. Compare the register with the reader log before making corrections. Escalate discrepancies to Support. Never mark people absent on the strength of the warning.
4. Verify the alert is absent from a second company. Resolve the test alert and refresh both views. Verify that the warning clears and any independent device or connector issue stays visible.
5. For a separate test, keep an open connector alert with a fresh empty queue. Only the matching connector should need attention. Resolve the alert and refresh. Keep diagnostic text and credentials out of the page.

## A change is missing in another app

Use a disposable company with a local receiving service. Leave client systems and real notifications alone.

1. Queue one update, then acknowledge a different update on the same connection. In **Admin Centre → Apps → Integrations**, check that **Webhooks** still shows one waiting. Expand the details. Compare the oldest waiting time with the later confirmation. Refresh and verify the pending count disappears only when the original update leaves the queue. A failed update still needs attention.
2. In **Ops**, open the failed update alert or select **See which customers** beside the count in Background jobs. The same list is available under **Plugins and integrations → Failed app updates**. Compare failed updates created in the last 24 hours, oldest first. Pending and successful updates are excluded. The customer’s Connections tab covers seven days. A suspended or unavailable account contributes to the total without exposing its name or link. The list covers the oldest 300 accounts. Ask Engineering for additional cases when the list is partial.
3. Check keyboard navigation, a narrow phone, a failed refresh, an old service returning the general connections list, then a verified empty result. A read-only operator can check the list. A customer cannot read the staff list. No check resends an update.
4. In **Console → Integrations** as a Viewer, choose **An update is missing in another app** while monitoring is unavailable. Find the same advice by searching for “webhook failed”. Verify that a payment issue still routes to Billing and possible exposure of another company’s data takes priority.
5. Ask the receiving administrator to confirm the original change appears exactly once. Agree when Support will follow up. An empty list, a later success or an update aging out of the window cannot confirm recovery. Escalate a shared failure to the engineer on duty. Keep the ticket open if the result is uncertain.

Publish the service before Ops and Admin Centre. Verify the Console web release separately.
