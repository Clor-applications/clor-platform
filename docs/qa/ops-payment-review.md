# Check a CLOR invoice payment

## What to tell the customer

Open Admin Centre → Invoices and select the invoice number. **Payment under review** means CLOR is checking the payment. Ask the customer to wait and keep the bank reference. They can contact support with the invoice number. Never ask them to pay a second time, share a password or send an authentication code.

A paid invoice shows the receipt number, amount received, payment date and any tax withheld. Select **Print or save as PDF** for a copy. The receipt stays on that invoice. This workflow does not send a separate receipt email.

## When the customer returns from an online payment

1. **Payment not confirmed** or **Payment status unavailable** means the result is still uncertain. **Check payment status** reads the original transaction and can record a payment already received. It does not ask for money. A Finance review is a separate state.
2. If the customer sees a debit or a pending transaction, stop. If the provider shows zero received and the customer confirms they did not pay, **I checked and did not pay** reveals the online option. The server checks the page again before reusing it. A replacement requires confirmation that the older page is closed.
3. Choose **Ask about this payment**. Support checks invoice access again. Open the linked ticket, even if the subject changed or it left the recent list. A reply reopens a solved ticket. A closed ticket is final. Owners and account administrators can follow the account’s tickets. Billing administrators can follow their own. Check for earlier requests made without the invoice link before opening a new one.
4. Select **Prepare billing ticket**, review the invoice and edit the message. Leave out card details, bank statements and sign-in codes. Choose **Send to CLOR** once. If another request arrived first, choose **Review ticket**. Read the conversation before sending any reply. Only the draft message carries over.
5. In Ops → Tickets, open the same ticket and compare **Linked invoice** with the client’s invoice. Ask Billing to check the original invoice and provider record. An empty review queue alone cannot establish whether the customer paid. Follow up through that ticket and confirm the receipt and balance.

## What Finance should do

1. In Ops → Payments, open **Needs Finance review**. Select **Review payment** and **Assign to me**. Check the customer's name, invoice and bank or provider record. Billing permission and identity confirmation are required for changes.
2. If the provider omitted information, check the original transaction and compare the payment link, customer, date, currency, amount and reference. Use **Confirm exact payment** only for the full amount in INR. Record what you checked and send it for approval.
3. If the company, currency or amount conflicts, or the reference is already in use, keep collection paused. Escalate to the Finance lead with the invoice number and payment reference. If there is no unique link, no customer invoice is changed. Locate the original account before contacting anyone.
4. Use **Close without applying payment** only after independently resolving the funds and confirming the old payment link can no longer collect. This does not refund money or cancel the old link at the provider. Approval removes the hold on the linked invoice, clears its saved link and lets collection resume.
5. A different billing operator reviews the evidence, records the result and approves or returns the proposal. Returning it leaves the hold in place. After approval, check the invoice and subscription. A paid invoice for extra seats keeps those seats. A paused or cancelled plan requires a separate access decision.

## A failed attempt appears after payment

1. **Support** asks the account owner to check the invoice number, status and receipt in Admin Centre. Ask whether there was a second debit. Keep the existing ticket open if any debit is unexplained. Never request a bank statement, a sign-in code or another payment.
2. **Billing** opens the warning in Ops → Alerts. The Payments log opens for that account. The alert counts unresolved attempts received in the previous 24 hours. The log also shows older attempts and attempts for invoices that were later paid. Select **Refresh log** to recheck. Times are in India time.
3. **Failed attempts** means the provider reported an unsuccessful try. **Attempt only** records that try. Change **Show** to **Everything** to compare other events on the account. Match the invoice number, amount and receipt. **Could not apply** means CLOR could not process an update. Money may still have moved. Never infer the current balance from either message alone.
4. If the invoice says **Paid**, open it to confirm the receipt. Never collect again. For **Cancelled**, ask Billing about any debit. For **Finance review**, keep collection paused. If no invoice matches, investigate the original provider record. A missing or unclear reference requires a person to check it.
5. **Console** operators can select **Payment problem → Paid but an attempt failed**. Prepare a private Billing note and agree a follow-up time with the client. Billing checks both debits if reported. A receipt alone cannot rule out a separate charge.
6. At the next alert check, matching paid and cancelled invoices drop out. Unmatched attempts or a different open invoice can keep the account warning active. The payment history remains available. A cleared warning alone cannot confirm receipt.

### Local replay and hosted acceptance

In a disposable company with a simulated provider, submit an unsuccessful attempt, then the signed success twice, then an earlier failure for the same invoice. Recheck Alerts, account activity, Invoices and payments, the Payments log and the Admin Centre receipt. Expect one receipt, one paid period, no new collection and no active warning for this invoice. Check the same roles with an unmatched attempt, a different account, a cancelled invoice and a Finance hold. A read-only operator can inspect the records without recording or retrying a payment.

Repeat after release only with approved test accounts and a test provider. Verify the real scheduled alert check, customer and staff permissions, and an unaided handover. Keep duplicate debits open until independently reconciled.

## When an invoice email might already be on its way

1. In Ops → Invoices, open the invoice and confirm the company, amount and recipient. If a customer says they paid, check Payments with Finance before asking them to pay again.
2. If you lost the confirmation, select **Check email history**. If history is unavailable, use **Try again** there. Both controls read the record without sending a message. A missing reply does not mean the message failed.
3. **Queued** or **Next try** means the system can still send the message. Wait until the time shown in India time and check again. **Sent** means the mail service accepted it. It does not confirm the customer read it.
4. For **Stopped**, confirm the invoice is open, the payment is clear of review and the billing address is current. Respect contact preferences. For a failed attempt without a scheduled retry, have the email log checked before requesting a new copy. Escalate unresolved delivery to the billing lead with the invoice number and attempt time.
5. Only staff with billing access and a fresh identity check can send. **Send again** requests another copy. **Send reminder** asks the customer to pay. Stopping automatic reminders leaves those manual actions separate. A payment under review, paid invoice or cancelled invoice stops further payment requests.

## Bank transfers and short payments

In Ops → Invoices, open the issued invoice and choose **Mark paid**. Enter the bank reference, date, cash received and any tax withheld. Check the totals. If CLOR agreed to accept less, enter the reason and choose **Request approval**. A second person checks the agreement in Payments. Approval waives the difference and records only the cash received. A return lets Finance add evidence and resubmit. For incorrect figures, resolve the first entry with Finance before recording a correction. Refer excess payments to Finance.

## If a check stops

In the Payments log select **Processing**. Refresh after two minutes. Use **Retry** on the original row if offered. Failed attempts also appear under **Failed**. Retry checks the original event without requesting another charge. If a review changed while open, reload the log and read the latest decision. Escalate repeated failures to the platform operator with the event time and invoice number.

## Provider checks for maintainers

Use a test account for the provider in use. Compare the stored link identifier with the provider reply and check the currency and amount received. After cancelling, read the page again before allowing a replacement. See [Razorpay payment link cancellation](https://razorpay.com/docs/api/payments/payment-links/cancel-standard/) and [Cashfree payment link cancellation](https://www.cashfree.com/docs/api-reference/payments/latest/payment-links/cancel-payment-link). A missing or unrecognised reply should leave payment options paused.

## Release checks

- In a test company, interrupt the confirmation after requesting a reminder. Refresh history, including a failed read. Verify only one request was made. Try simultaneous requests from two staff sessions and confirm only one reminder is recorded.
- Before a scheduled retry, change the billing recipient, stop automation, place a payment under review, mark the invoice paid or cancel it in separate cases. Confirm the outdated request is stopped. Check a requested invoice copy separately from reminder preferences.

- Apply the payment review and invoice support ticket migrations before the API and web changes. Do not roll back to an API that ignores holds while reviews remain open.
- Use disposable accounts, a test provider and separate billing operators. Replay a signed payment twice, then send an older failure. Confirm one receipt and one paid period. Try competing approvals, a reused reference, conflicting amounts, a missing currency and an unknown link.
- Check the customer's account and a different account. Confirm payment options, reminders and overdue notices stay off for held invoices. Verify a read-only operator cannot act or read the evidence. Confirm receipts print and that a return leaves collection paused.
- Simulate an unavailable page, a cancelled request that still shows an active page, zero received, an interrupted browser return and a later success. No second link should be issued while the first result is uncertain. Test account billing access separately from company editing rights. Change the subject, send twice concurrently and verify one linked question and one original message. Confirm the number in Ops, recovery of the unsent message, access after a role change and the final receipt.
- Verify real provider callbacks, previously issued links, message delivery, subscription access and the deployed application separately. Local simulated provider responses do not establish those results.

## Compare the invoice lists before contacting a client

1. In a test company, compare an issued invoice just before its deadline, exactly at the deadline and just after. Overview, My work, the Billing group in Workload report and Invoices should agree on when it becomes overdue. The invoice becomes overdue only after the due time. Day counts use the calendar in India.
2. Create a payment link using a test provider. The invoice remains outstanding until payment is confirmed. Check that Overview and My work tell staff to check with Finance before asking for another payment. Open the same invoice by number. Do not send a reminder.
3. Repeat with a payment on hold and a paid invoice. Neither belongs in overdue work. A read-only operator can open the invoice without being able to send a reminder. Changing the browser time zone must not change the date or the outstanding amount.
