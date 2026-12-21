# Check a CLOR invoice payment

## What to tell the customer

Open Admin Centre → Invoices and select the invoice number. **Payment under review** means CLOR is checking the payment. Ask the customer to wait and keep the bank reference. They can contact support with the invoice number. Never ask them to pay a second time, share a password or send an authentication code.

A paid invoice shows the receipt number, amount received, payment date and any tax withheld. Select **Print or save as PDF** for a copy. The receipt stays on that invoice. This workflow does not send a separate receipt email.

## What Finance should do

1. In Ops → Payments, open **Needs Finance review**. Select **Review payment** and **Assign to me**. Check the customer's name, invoice and bank or provider record. Billing permission and identity confirmation are required for changes.
2. If the provider omitted information, check the original transaction and compare the payment link, customer, date, currency, amount and reference. Use **Confirm exact payment** only for the full amount in INR. Record what you checked and send it for approval.
3. If the company, currency or amount conflicts, or the reference is already in use, keep collection paused. Escalate to the Finance lead with the invoice number and payment reference. If there is no unique link, no customer invoice is changed. Locate the original account before contacting anyone.
4. Use **Close without applying payment** only after independently resolving the funds and confirming the old payment link can no longer collect. This does not refund money or cancel the old link at the provider. Approval removes the hold on the linked invoice, clears its saved link and lets collection resume.
5. A different billing operator reviews the evidence, records the result and approves or returns the proposal. Returning it leaves the hold in place. After approval, check the invoice and subscription. A paid invoice for extra seats keeps those seats. A paused or cancelled plan requires a separate access decision.

## Bank transfers and short payments

In Ops → Invoices, open the issued invoice and choose **Mark paid**. Enter the bank reference, date, cash received and any tax withheld. Check the totals. If CLOR agreed to accept less, enter the reason and choose **Request approval**. A second person checks the agreement in Payments. Approval waives the difference and records only the cash received. A return lets Finance add evidence and resubmit. For incorrect figures, resolve the first entry with Finance before recording a correction. Refer excess payments to Finance.

## If a check stops

In the Payments log select **Processing**. Refresh after two minutes. Use **Retry** on the original row if offered. Failed attempts also appear under **Failed**. Retry checks the original event without requesting another charge. If a review changed while open, reload the log and read the latest decision. Escalate repeated failures to the platform operator with the event time and invoice number.

## Release checks

- Apply the additive platform database migration before the API and web changes. Do not roll back to an API that ignores holds while reviews remain open.
- Use disposable accounts, a test provider and separate billing operators. Replay a signed payment twice, then send an older failure. Confirm one receipt and one paid period. Try competing approvals, a reused reference, conflicting amounts, a missing currency and an unknown link.
- Check the customer's account and a different account. Confirm payment options, reminders and overdue notices stay off for held invoices. Verify a read-only operator cannot act or read the evidence. Confirm receipts print and that a return leaves collection paused.
- Verify real provider callbacks, previously issued links, message delivery, subscription access and the deployed application separately. Local simulated provider responses do not establish those results.
