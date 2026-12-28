# Renewal follow-up and reminder checks

## For Sales and Finance

Open **Ops → Customers → Renewals** or **Subscriptions → Renewal follow-ups**. Start with **Assigned to me**. Look at **Needs review** before calling a customer about a change in price or access. Dates and contact hours use India time.

1. In **Offers ending**, find the account by company name or account code. Open **View follow-up**. Check the plan, offer end date, next amount, GST, last contact and recent billing emails.
2. **Assign to me** makes you responsible. **Take over follow-up** replaces the previous owner. Confirm with that person first. A stale change is refused. Close the panel and refresh to see who owns it.
3. After a conversation, choose **Record a conversation**, enter the next date and a short note, and save. This records your work. It sends no message. Keep passwords, payment credentials and personal documents out of notes.
4. If the customer declines, record why and close the follow-up. This stops reminders for this period. It leaves the plan and invoices unchanged. Only reopen from **Declined** when the customer asks. Their saved email choices still apply.
5. For a payment under review, open the invoice and ask Finance to check the existing payment. Avoid a second payment request. For paused access, ask Support to check the account. If the plan or price is unclear, inspect the subscription before quoting any amount.
6. When payment advances the period, refresh and check that the old work is gone. Cancellation also removes it. A later billing period has a new follow-up. The most recent contact date can come from a previous period.

Sales, Billing and super administrators can change follow-ups after a fresh identity check. Other staff with access can inspect the list. Each change records the operator, account and period. The email history shows the five most recent relevant billing messages, including attempts and any next retry. A sent status confirms handoff to the mail service. Confirm actual receipt separately.

## When a client needs more trial time

1. Sales can open the customer's **Subscription**. Billing can also open **Trials**. Check the company and current end time in India. Choose **Extend trial**, enter 1 to 90 whole days and check the estimated end. A trial that has expired starts counting the extra days from confirmation.
2. Use a reason the client can read in their security activity. Keep staff notes in the follow-up. Confirm once. There is no charge. The current trial keeps its assigned person, callback, reminder choices and any decision to decline. A later paid renewal has its own follow-up.
3. If the result is unclear or another colleague changed the plan, choose **Review latest trial**. Compare the saved date before trying again. If another follow-up already uses that date, ask Billing to check both records. Do not choose a different date just to bypass the warning.
4. Ask the owner to refresh **Admin Centre → Billing → Plan & seats**. Check the time and the app together. Contact Support if the dates disagree or access fails.

For release, update the service first and refresh old Ops tabs. The service requires the end date and plan version that were reviewed. Check two open forms, an interrupted reply, a cancellation during review, a refused callback and a conflicting date on a disposable account. Confirm a single extension moves app access and the callback together. Check that the owner cannot read the private follow-up note.

## From My work

Sales, Billing and super administrators can also choose **Trials and renewals** in My work. Use **Overdue** for missed dates or **Due or overdue** to include today. Staff see the same work in the customer account. The displayed date is the agreed next contact, or the next relevant expiry when no contact is planned. The last contact date may be from an earlier period.

- Use **Take follow-up** to assign an unclaimed task to yourself. Check the owner again if another person claimed it first. A claim sends no message.
- Open the task to see the current renewal, contact history, reminder choices and any payment hold. If it changed or closed, refresh before calling. Staff notes stay inside the detail panel.
- Test with two staff accounts and a practice trial. Record a call for today, confirm the same owner and date in Renewals and My work, then decline in one window while the other is open. Opening the stale task must require a refresh. Check that the task disappears and no one contacts the customer.
- A saved callback can remain open outside the usual date window while its period is unchanged. A new cycle starts with a separate decision. An invoice payment check remains a separate action.

Release the service before the web update. Earlier clients do not request the extra rows. Restore the previous web build first if needed. This change adds no migration. A rollback leaves recorded follow-ups in place.

## For account owners

Open **Admin Centre → Billing → Plan & seats**. Check the end date of the free trial or the next billing period. The estimate includes active add-ons and GST. The offer must still apply when the next period starts. Once an invoice is issued its saved amount takes precedence. Open its number to see the document. If the figure looks wrong, contact Support with that number before paying.

Under **Change reminder settings**, choose trial and renewal emails separately. Set an earlier start and a later end between 9 am and 7 pm India time. The end hour is excluded. **Save reminders** changes the whole billing account. If another owner saved first, reload their choices before editing. Billing readers can see settings. Only an owner with the required company settings access can save them.

The earliest date is an estimate. Trial emails use seven, three and one day before expiry and one final step after expiry. Payment reminders follow the Finance schedule and cap. These choices concern reminders. Issued invoices are separate billing documents. No text or WhatsApp messages are sent by this workflow.

## When the regular price is missing

**Billing checks daily and before issue.** Open **Ops → Renewals → Needs review**. A fixed-term offer must still be valid when the next period starts. An offer ending at that instant has expired. If the regular price is missing, leave the draft unissued. Keep the plan, reminder preferences and any refusal unchanged. Verify the agreement and date with the person who authorised the deal. Never substitute the last discount, a zero price or just the paid add-ons.

1. In **Invoice settings → Renewal invoices**, find the row marked **Regular price missing**. Review the subscription from that row. Finish or undo unsaved renewal settings before leaving. Confirm who is responsible for the price correction and check whether a numbered invoice already exists. If it does, check that invoice and any payment in progress with Finance. Do not create another one.
2. The account owner can open **Admin Centre → Billing → Plan & seats → Ask Billing to check the price**. Check earlier tickets and reply on the same one if possible. After a failed search, retry first. **Prepare price question** opens an editable, unsent request. Only the owner should decide whether to send it. A billing reader should ask the account owner.
3. In Console, search **renewal price needs confirmation**. Ask which heading appears, distinguish the estimate from an issued invoice, and prepare the Billing note without copying customer information. A possible duplicate payment or another company's records require immediate separate review.
4. After Billing confirms the terms, choose **Refresh prices**. Check the period, subscriber, add-ons and tax. Automatic invoicing may already have issued the renewal. Check the saved result before taking further action.

### Rehearse before release

Use disposable identities, an isolated billing worker and captured mail. Never remove a real customer's price for testing.

- Set a ₹900.01 offer to finish at renewal. Leave the regular price unset and add ₹200 of paid extras. Neither the ₹1,100.01 estimate nor an add-on-only invoice should appear. Check the same hold for a ₹0 promotion. Run the scheduler twice and try the manual action. Expect no invoice, credit use, email or period advance.
- Start with a draft and remove the regular price in the test fixture before issue. Confirm the action fails and the draft retains no number. Restore the original agreed price, run the worker and check the same draft was issued exactly once. A changed amount needs another review.
- With the offer still valid by one millisecond, check the current discount applies. Restore the regular price to ₹1,200.01 at expiry. The expected subtotal with the add-on is ₹1,400.01. Confirm the issued invoice remains visible on later reads even if the plan record changes.
- Recheck the same account at phone and desktop widths, including a billing reader, the account owner, read-only Ops, Billing and a first-time Console Viewer. Confirm actual provider delivery separately in an approved test inbox. Publish the service before the web clients and verify Console separately. A rollback of the service can reintroduce the incorrect estimate. Keep affected renewals under Billing review until the guard is restored.

## When a renewal says Check payment

A link means the client could start paying. Only a confirmed payment settles the invoice. A Finance hold is a separate result. A link alone leaves the reminder schedule and the client’s contact choices unchanged.

1. Use an issued renewal on a disposable account. Open **My work** and **Renewals** as Sales. Create a test payment link before opening the follow-up. Reopen the row to check the current invoice. After refresh, find **Check payment** in both lists and in **Needs review**. Ask Finance to check that invoice before contacting the customer. Keep any refusal in place.
2. As the account owner, open **Admin Centre → Billing → Plan & seats**. Make an unsaved reminder edit. Open the same renewal invoice and choose **Check payment status**. If money left the account or the result is uncertain, wait for Billing. A Console Viewer can find these steps under the payment question and **Check payment**.
3. Simulate successful settlement. Check one receipt, the new billing period, the unchanged reminder draft and removal of the old work. Confirm there was no new payment request. Repeat with a Finance hold and a cancelled invoice. Neither should suggest collecting payment. Verify a different account cannot open the invoice.

## Checks before release

Use a disposable account, captured email and simulated payments. Keep customer delivery disabled.

- Create a yearly plan with an offer ending exactly when the period ends. Compare both portals, including an add-on, to the renewal invoice. Check the exact invoice link as the owner and confirm a different account cannot open it.
- Race two claims. Only one should succeed. Try a stale save, a reader write, an update without identity confirmation, a declined period, a paused account and a cancelled plan.
- Check reminders before, inside and after the chosen hours. Repeat the same trial step concurrently. Confirm just one email. Check the forecast after a step is sent, after the cap and after opt-out.
- Queue a failed message, then change the recipient, settle the invoice or turn off reminders. A retry must stop. A retry outside the window waits without consuming a delivery attempt. Check the email log before any manual resend.
- Check loading, retry, no matches and read-only access. Exercise the list, drawer, settings and invoice at 320, 390, 768 and 1280 pixels with keyboard and screen reader.

Run the platform web tests for `packages/ops` and `apps/admin`. In the isolated server test environment run `renewalWork`, `trialReminders`, `invoiceReminders`, `invoiceEmail`, `billingAuto`, `emailRetry`, `selfServeApps`, `billingInvoices`, `opsWorkQueue`, `accountHealth`, `billingOperator` and `accountOverview`. Check server types, route inventory and the production web build.

## When the trial countdown changes before delivery

Use a disposable trial and captured test emails. Keep the account, the recipient's own delivery choices and the staff callback agreement separate.

1. Set the end six days and 18 hours ahead of a test run in the permitted window. Capture the message showing seven days left. Make that delivery fail. One minute later the countdown is still accurate. After 24 hours the same seven-day schedule step applies, but the rendered countdown is wrong.
2. Retry the old row. It should stop without another delivery attempt or retry date. A repeat must remain stopped. The next three-day step can still send once. An extension, cancellation, different owner or refusal must not revive that old email.
3. In **Ops → Renewals**, find the account and open **View follow-up → Recent billing emails** as a read-only staff member. Confirm the reason for a stale countdown. The date marked Created is when the message was prepared. The history must not expose the recipient, raw delivery error or email content.
4. In **Admin Centre → Billing → Plan & seats**, check the advance estimate. Stop advance notices for the test recipient while leaving the account preference enabled. Only the after-trial notice should remain. Stop that notice too. Confirm that delivery is unavailable and the end date stays visible. A different recipient's choices must have no effect. Confirm that an unavailable owner never produces a promised date.
5. As a Console Viewer, search for “trial countdown”. Compare **Countdown changed** with **After trial ends**. Prepare a private note for Billing. Check that copying it sends nothing and excludes the original search. A reported debit or another company's records takes priority.
6. After release, use an approved test inbox to verify the scheduled worker and the real retry interval. Compare the last email time, current trial end and contact choices before closing. A sent status alone cannot confirm receipt.

## Checking a trial conversion in two sessions

1. As the account owner, keep **Plan & seats** open on a trial. In Ops, have Sales request a three-seat Books Starter plan for ₹900 per month with 40% off for two periods and no GST in the test fixture. A different authorised person approves it once.
2. Return to the same customer tab and use the keyboard to choose **Refresh billing**. Check the active plan, the new seat limit, the renewal date, ₹540 for the next period and the later ₹900 estimate. Check the current invoice balance separately. An estimate alone must never prompt a payment.
3. Delay the invoice response and fail the plan or directory read. Old payment prompts, trial details and seat totals must disappear. Restore service and try again. Remove billing access and confirm documents and reminder controls disappear.
4. Edit the reminder hours, collapse the form and try to refresh. The page must explain why it is waiting and retain the edit. Cancel or finish the edit, then check again. Refreshing must never approve a plan, apply an offer again or send a reminder.

## Review automatic invoice reminders before changing them

**Billing or the Ops owner** checks the schedule before each change. In **Ops → Invoice settings → Reminders**, check the saved switch and original start date. For one invoice, use that invoice’s controls instead. A customer’s email choices are in **Admin Centre → Billing → Plan & seats**.

1. Set the days and limit, then choose **Review schedule**. This checks the proposed schedule without sending an email or changing settings. Review the date in India and counts by scheduled step. A missed step can qualify one day late. The first switch-on excludes existing invoices. Restarting keeps the original start time, including qualifying invoices issued during the pause.
2. Confirm that the count and timing make sense. An invoice may still be held back by payment, contact hours, recipient preferences or delivery issues. For 2,000 matches, the review covers one run. Later runs can reach more invoices. **Cancel review** leaves the saved rules alone. Editing any field clears the review.
3. **Save reminders** applies the schedule across CLOR. **Pause reminders** stops automatic reminders. Already sent mail cannot be recalled. Invoice copies and manually requested reminders have separate controls. Never send a copy to test the schedule.
4. If another person changed the rules or the invoices changed, **Reload schedule** and check the new settings before deciding. If the save lost its confirmation, **Check saved schedule** reads back the saved rules without writing again. Both checks replace unsaved edits. If the check fails, leave the change on hold.
5. Check **Invoices → Email history** after the next run. A stopped attempt must stay stopped if its scheduled day has been removed. Ask Billing to investigate a missing email or a reported second debit before contacting the client. A Console Viewer can search **Invoice settings** and prepare a private note without changing the schedule.

### Practice company verification

Use captured mail and disposable accounts only. With a previously paused schedule, set one unpaid invoice due in five days. Change the proposed reminder from five days to four. Expect one match then zero. Replace the matched invoice with another at the same count before saving. Expect a fresh review. Check a competing change from a second session, an interrupted save, inability to read back the settings, pausing and a read-only session. Confirm no preview created mail. Repeat with a declined renewal, a cancelled plan and the account’s renewal emails turned off. Remove the selected step before sending and before retrying a failed email. Confirm neither attempt goes through. Verify an unchanged, eligible step separately.

The platform service must be released before the web app. Refresh older Ops tabs because the service requires the reviewed reminder schedule on save. This update adds no database migration. Publish the Console guidance separately. When rolling back, pause automatic email jobs and queued retries before restoring an older service. Check pending messages and contact choices before restarting.

## Rollout and recovery

This change depends on the payment review branch. Apply the additive platform migration `20270111100000_renewal_follow_up` after its dependencies, then deploy the matching server and web app. Keep one version of the reminder workers active. Confirm the account choices and queued emails before enabling delivery. Retain the audit trail and unique email keys. If rollback is needed, pause outbound reminder jobs and retries first. Older workers cannot enforce the new choices. Revert the app and server while retaining the additive data. Reconcile pending messages against current choices and payment status before restarting.

## A shift change with two callbacks

Sales checks **My work → Needs handover** when a colleague leaves a shift or loses access. Finance handles the same renewal checks. A trial or renewal has one owner for its current period. A linked demo has its own host. Moving one leaves the other in place.

Use a disposable company, a Sales operator, a Finance colleague and a previous host. Keep external delivery disabled. Simulate lost responses only in the local test service.

1. Give the previous host a trial follow-up and a separate demo callback for yesterday, plus a timed demo for tomorrow. Remove the previous host’s staff access. Check all three rows. The two callbacks should flag the shared date. The booking shows its own time and duration. Check the latest conversation and client contact choices. Agree who will make the call before either person acts.
2. On the trial, choose **Review handover → Hand over follow-up**. For work without an owner use **Choose owner**. Select Finance and choose **Review owner**. Check the company, period, original date in India and new name. **Keep editing** returns to the choice. **Confirm owner** leaves the overdue date, staff note, previous contact, reminders, bill and booking unchanged. It sends no message. Tell the new owner directly.
3. Lose the response after saving. Choose **Check saved owner**. A changed period, changed date, newer version, refusal or different owner must not show success. Check Open follow-ups and Declined before calling. If two staff compete on the same version, expect one owner change. A recipient who lost sign-in, authenticator or role access cannot receive it. A read-only operator and Support cannot assign renewals.
4. Open the booked demo and change **Looked after by**. Check the new host, time, duration and callback date before saving. If interrupted, choose **Check saved handover**. Verify the host and dates before acting. A mismatch keeps the draft available for comparison. Only discard it after review. On a clash keep the original booking and agree on another host or time.
5. Ask the new owner to confirm the three rows under **Assigned to me**. An empty handover list cannot confirm a call happened. Record the outcome separately. Rehearse with a paid renewal and no linked demo too. Compare the Admin Centre renewal, reminder preferences and issued invoice before and after. No staff notes or names should appear there.
6. Repeat after the customer declines. The trial or renewal must stay out of open work. Check the separate demo request before returning a specifically requested call. In Console, search **Trial needs handover** and try **Both** and **Declined**. Have a Viewer explain why handing over work does not authorise another call.

Release the platform service before Ops. Publish Console guidance separately. The transfer action uses the existing period record. It adds no new scheduled jobs or billing operations.
