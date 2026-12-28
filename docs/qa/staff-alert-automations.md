# Staff checks and attendance recovery

## First shift

Open Ops → Alerts → Staff automations. Both checks start off. Read the last check time and result. If a check failed or the time is unexpectedly old, check the work manually and ask an owner to investigate. A blank alert list cannot prove every office is up to date.

- **First contact due** covers new demo enquiries without an account or active provisioning. Future follow-ups, booked demos and saved quotes are skipped. The owner can restrict this to unassigned enquiries. Open the enquiry, check who is handling it and read the latest conversation before calling. Record contact or arrange a follow-up. A claim in Alerts only tells colleagues who is investigating.
- **Delayed attendance** covers active connectors at active companies. Open the customer's Connections and compare the last queue report with the next one. A contact time alone does not confirm delivery. If the count stops falling, several companies report trouble or pay is about to be calculated, involve Engineering now. Keep the connector running. Never clear a queue or resend the file as a test.
- Choose **Recovery guide** to open Console → Integrations → Attendance records waiting. The link contains only the guide selection. Ask Support for the observation and choose it in Console. The handover copies the problem category and recommended next step for a private ticket. The guide cannot read a customer queue or close a case. For a new zero, the office should verify a new punch appears once, reconcile the affected period and review rejections. Ask Support to record the evidence before closing the case.

## Owner controls

In Staff automations choose **Set up check**. Set 10 to 10,080 whole minutes. First contact defaults to 240 minutes for Sales and can go to Support. Attendance defaults to 60 minutes for Support. Choose whether to include outdated reports that last showed records waiting. The threshold applies to waiting age and report age. A current count without an oldest time cannot establish the waiting age. An existing warning stays open for an active connector if its evidence is missing, inconsistent or stale.

Preview the number of alerts that would open, continue or close. Review the first five examples and exclusion counts. Any edit requires a fresh preview in Ops. Publishing changes the rule for all matching records. The next ten-minute cycle checks again. No customer contact, mail, import, payment or device change occurs. A change of responsible team clears previous acknowledgements on continuing alerts.

Only a platform owner can preview or change rules. Publishing, pausing and retrying require a recent identity check. Readers see results. A pause closes the rule's alerts immediately and keeps the underlying work intact. Review and publish again to resume. Closing an alert does not confirm the customer's problem was fixed.

The history shows 24 recent checks and ten versions per rule. The latest failed check can be retried individually while its version remains enabled. A retry reads current records. Concurrent retries or edits are rejected if another operation came first. Refresh before retrying. If the service keeps failing, ask Engineering to check Background jobs and the audit log.

## Release and verification

Depends on the queue report fields and Connections screens from #665. No new database migration for this change. Release the API, Ops and Console builds separately. Replace all old alert workers before enabling either rule. Older workers do not recognise staff check keys and may close those alerts. Pause both checks before rolling back. Do not delete settings or alert history.

Use approved disposable records for the following checks.

1. Try reader and customer access. Verify owner confirmation, a stale version and competing saves. Contact a lead between preview and the next run. Confirm it is omitted. Check assignment, future follow-up, scheduled demo, saved quote and transfer to a different team.
2. Compare a fresh old queue with an outdated positive count and a missing count. Keep the existing alert on uncertain evidence. A fresh zero clears the queue warning. Check the register separately. Confirm there is no staff check email and no duplicate alert.
3. Simulate a failed read and two retries. Confirm one successful retry and one conflict. Verify pause, resume, actor history and no changes to unrelated alerts.
4. Test Console as a viewer with alarm access missing, practice data, clipboard denied and a shared incident. Check that changing the observation resets the confirmations. Inspect keyboard navigation, mobile layout and handover contents.
5. Before live acceptance, check the scheduled worker at expected volume, real connector reporting and the customer register with authorised staff. Verify the deployed API, web app and Console versions and sign in to each. Keep real employee data out of screenshots and tickets.

## Check concurrent threshold changes

Use an isolated environment. Alert thresholds affect all companies. Release the service first and reload old Ops tabs. The server refuses a save from an older tab that cannot identify the settings an owner reviewed. No database migration is needed.

1. Open **Alerts → Configure alert thresholds** as two different platform owners. Keep both tabs on the same starting values. Verify that Support can read the rules but cannot change thresholds.
2. Change the email count in one tab and the trial reminder window in the other. Save both at once. One change should take effect with a single history entry. The other owner should see their draft alongside the current values. **Use current thresholds** should load the saved settings without sending a change.
3. Simulate a lost save response followed by an unavailable alert list. Confirm that saving stays disabled. Select **Check current thresholds**. If the saved values match the draft, the page should explain that no further save is needed. Otherwise compare the values before editing again. Neither outcome should send a second save.
4. Use the keyboard at 320, 390 and 1440 pixels. Check the recovery button takes focus, fields stay within their columns and the page fits without horizontal scrolling.

5. Repeat while the threshold read is deliberately slow. Move focus to the settings heading before the reply. Focus should stay there. Collapse the section and confirm a late reply never moves focus inside it.

The automated checks are in `packages/ops/alerts.test.jsx` and `server/src/__tests__/opsAlerts.test.ts`.

## A rule failed or stopped reporting

Start on **Ops → Overview → Needs you today**. An empty alert list can coexist with a failed check. **Review staff checks** opens the current rules. The 20-minute warning allows two normal ten-minute intervals. It is independent of the waiting time set for enquiries or queued records.

1. With a disposable company, enable a rule. Check that it can wait for its first result. Leave the screen open, then return after two intervals with no scheduled result. An overdue result should prompt a fresh read. A failed run should appear immediately on the next read, even if no alerts opened.
2. Choose **Check alert schedule**. Check the alert job and use **Return to staff checks**. An on-time job can still contain a failed rule. If the result remains overdue or the job is unavailable, tell the engineer on duty the rule name and time. Check the original work with the named team. Verify the attendance register before payroll. Check ownership and contact history before calling an enquirer.
3. Only an Ops owner can retry a failed rule. A missing scheduled result alone must never trigger a retry. Even after a successful manual retry, verify a new scheduled result for the current version. An older version cannot clear this warning. Paused rules should have no late warning.
4. Interrupt the settings read. Verify that open alerts stay visible and an unsaved rule stays disabled until a good read. A missing settings response must not look like two disabled rules.
5. As a Console Viewer, search **staff checks**. Choose the reported result and prepare a private note. Confirm no customer data or search words appear in the link or note. Check a reported double charge and a wrong-company report take priority.

Release the platform service before Ops. Console guidance ships separately. No rule, schedule, company preference or database structure changes on release. After deployment, verify with an approved staff account and a real scheduled run. Do not pause production rules for this exercise.
