# Connection recovery

## Start with a customer report

1. In Admin Centre open **Apps → Integrations**. Search for the office or reader by name. Expand **Connection details**. Refresh reads status only.
2. Compare the last contact, the last successful read and the last new punch saved. A reader can answer with no new punches. A resend can add punches while the reader is still offline. All times in the receipt use India time.
3. For an access refusal, ask the administrator to check permissions in the connected service. Never request passwords or tokens. For a silent reader, check its power and internet. Keep the office computer on. Preserve the reader log and the connector queue.
4. Compare the queue report time and oldest waiting time. Unknown means the device did not supply the figure. A previous zero does not establish the current queue size. Wait for a fresh report.
5. For the displayed batch, new plus repeats plus rejected must equal punch lines. Add records set aside to compare with the reported source total. Resent totals cover queued punch lines only. Do not sum retries. A saved punch may still need a person assigned or a clock correction before payroll.
6. Ask the attendance administrator to check rejected records in the original log. Confirm a fresh punch appears once in attendance. If anything is missing, keep the case open and give Support the office, time and totals. Keep employee data out of Console.

## Staff checks

In **Ops → Broken connections**, select a connection type, expand the row and open the customer. Refresh Connections after the office checks. A rejection stays in the review list for seven days, including after a later successful batch. This history alone cannot say whether it has been corrected. A file import does not need a heartbeat.

In **Console → Integrations**, choose the reported problem. For several companies with the same symptom, check existing incidents and ask the engineer on duty to investigate. Console shows access to monitoring tools. Confirm the customer task separately through Support.

For an unconfirmed payment, invoice or Tally entry, ask Finance to check the reference at both ends. Do not resubmit based on a timeout. No control on these status pages sends money or posts a voucher.

## Release and verification

- Apply the additive People migration before the API. Check index creation time and locks on production-sized reader history in a rehearsal. Deploy the API before the platform web app. Release the Console web app separately.
- Existing connectors can send queue counts. Oldest waiting time and retained vendor references on resend require a separately versioned, signed connector rollout. Do not replace an installed connector during this check. Historical batches can lack fields and existing spool files can lack references.
- Use an approved test office and a disposable company. Disconnect after a batch is read, lose the reply twice after saving, then reconnect. Compare source totals, stored punches, rejected reasons and the next live read. Verify one web notification per new punch. Simulate denied access, restored access, a reused source reference and an invalid date. Verify isolation with another company and a non-staff account.
- Local tests cover the file queue, simulated lost replies and API requests. A physical reader, signed upgrade, live notification delivery, TallyPrime double import and production sign-in each need separate evidence. Respect the connector storage and request limits during testing.
