# Admin Centre reminder review

## Before publishing

In **Admin Centre → Apps → Automations → Access**, choose **Review settings**. An editor of the company profile can preview and publish these rules. A reader sees how the rule works and whether it is running. Preview and activity contain company details and are restricted to editors.

- **Unanswered invitations** tells the sender when an invitation has waited for the selected number of days. If the sender is no longer available the owner is told. The invited person receives no message.
- **Outside access ending** tells the selected owner or company members when an accountant’s access is close to ending. If no selected person remains available, the owner is told. The rule cannot extend or grant access.

Both rules post to the bell inside CLOR. Enter 1 to 30 days. Choose **Preview notices** and check the company, number of notices, recipients and wording. The count is per recipient. The preview shows up to ten examples and counts previously posted, muted and exhausted notices separately. Changing a choice clears the preview.

**Publish version** saves the settings and turns on the morning check. A preview does not send anything. A morning check uses current records, so its total can change. **Pause rule** stops further delivery until an editor publishes again. It leaves previously posted notices in place. If someone else changes the rule, reload the latest settings and review them before publishing.

## If a notice is missing

1. Open **Activity**. Check the intended recipient, invitation or access record, time in India, version and reason. The panel shows the latest outcome per recipient and event, up to 50 recent records, the last ten rule changes and previous daily posting totals.
2. For **Skipped**, read the reason. An accepted invitation, a new send, an access extension or a pause can make an earlier notice unnecessary. Never resend an invitation or change access simply to clear a skipped notice.
3. For **Failed**, check the recipient first. **Review retry** shows who would receive it. **Retry this notice** checks the record and current rule, then attempts only that delivery. A paused or changed rule cannot be restarted by retrying. A second click cannot repeat an already posted notice.
4. After three attempts, stop and ask Support to review the company, rule, version and time. Do not share invitation links or passwords. Confirm recovery by checking the activity and the intended recipient’s bell.

## Verification and recovery for maintainers

Use disposable companies and simulated failures. Preview an invitation for one company and check another company and a profile reader cannot read or retry it. Accept the invitation between selection and posting. Check the skipped reason and an empty bell. Repeat with an extension to outside access, a changed rule and a pause. Try a duplicate retry, a muted recipient and a failed send. Check that a manual retry leaves the daily scheduler free to process other people.

Run the server suites for module automations, the registry, People automations, invitations, outside access, notifications and tenant boundaries. Run Admin Centre and shared automation web tests. Check the mobile preview, confirmation, activity and paused state with a keyboard. Verify database policy coverage and the route inventory.

Apply the two additive platform migrations `20270111110000_workspace_reminders` and `20270111110100_workspace_reminders_rls` before the matched server and Admin Centre build. Existing rules keep their settings. An older client can still use the original save endpoint. Keep older schedulers out of service while deploying. If recovery is needed, pause the affected rules first, retain the event records and company protections, and reconcile any interrupted deliveries before restarting. Skips and successes for earlier events remain useful even when recovering a deployment.
