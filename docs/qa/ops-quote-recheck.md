# Changed quotes in Ops

Use a disposable company, a trial and a published price of ₹900 per month before GST. Give the trial a saved quote with a 20% discount for two months. Turn off GST in this test fixture. Keep the company and all offer settings separate from live customers.

## Staff walkthrough

1. As Billing, end the offer after the quote is saved. Open Demo requests and the linked request. Choose **Review subscription**. Check for the reason, ₹720 changing to ₹900, and ₹180 more per month. Repeat the check. The trial, approval queue and redemption count must stay unchanged.
2. Choose **Preview updated price**. Confirm the same plan, three users, monthly billing and no offer. Review the differences. Enter a future end date in India. **Replace quote** should stay unavailable until the client agreement box is checked. Check it, then change the date or quantity. Confirm that a new agreement is required.
3. Save a replacement only after the client agrees. Saving alone must leave the trial in place. Review the replacement as Billing, check apps and access, enter a reason and start the subscription once. Verify ₹900 per month and zero uses of the expired offer. Opening the old quote again must fail. With the renewal changes in #671, sign in as the owner and verify the same amount in Admin Centre under Billing.
4. Repeat with an expired quote and an available offer. **Compare current price** can show the same amount. Starting the subscription still requires a new quote. When a plan or period disappears, the calculator must wait for a choice. Sample prices must never enable a save.
5. Check an unavailable offer, changed tax, a pending decision, a second approver and a changed trial. Sales can save a replacement. Only Billing or a super admin can start a subscription. Never approve your own request. If a price check fails, retry or reopen the request. If a sale is uncertain, check the account and Approvals before trying again.

## Open the right decision from Overview

1. Use two test companies with the same deal summary. As Finance, request the first change. Have another staff member request the second. In **Overview → Approvals waiting**, verify each company, requester and expiry in India. Repeat in a browser set to another time zone.
2. Your own request needs a second reviewer. Only the other request should offer **Mine**. This marks who is following up. It never changes the plan or authorises a decision. Support and read-only staff should see who can review the change.
3. Use Enter to open the second request. Check its company, terms, reason and expiry. Check that **Overview** takes you back. Reopen the original link after the other reviewer decides or the request expires. Confirm the final status and no repeat action.
4. In an isolated test, simulate a timeout after a submission. Expect a check of that same request. If the check fails, select **Check status again**. Confirm the original change was submitted only once and that a different request cannot appear as the result.

## Approval and recovery

Use a second disposable trial. Keep the monthly list price at ₹900, set a 40% offer for two months with no GST and use a 20% approval limit. Use distinct Sales, Billing and second reviewer accounts.

1. Have Billing review the saved quote and request approval. Open **Check approvals** from the quote as Sales. Confirm the exact request opens with no decision buttons. The requester can withdraw but cannot approve. Check the link in the test notification too.
2. As a different Billing reviewer, compare the apps, ₹900 list price, ₹360 discount and ₹540 monthly total with the quote. Check the later price and when the trial will end. Confirm the same terms remain visible in the approval dialog.
3. Simulate a missing reply after saving. Use **Check status again**. A status check only reads the decision. Confirm one change to the subscription and one use of the offer. If the result is still unclear, check the customer's subscription and contact the Billing lead before taking further action.
4. Test a deal that requests an invoice draft. Interrupt the result update after the draft is created. The plan must remain approved. Check Invoices for the customer and period before drafting anything. Never repeat the plan change to produce an invoice.
5. Race two reviewers, withdraw a pending request, change an offer and let a grant expire during the write. The competing action must leave no extra plan changes or offer uses. For a failed request, check the current subscription and agree any new terms with the customer before asking again.

## A quote or offer ends before the decision

Use the disposable trial and a 40% discount for two months on the ₹900 plan. Keep mail in the test service.

1. Save a quote valid through tomorrow in India. Have Billing ask for approval. Compare the deadline in Overview, the saved quote, Approvals and the confirmation. Expect 11:59 pm India time on the final day, even with the device set to Los Angeles. Only a different authorised reviewer can approve.
2. Repeat with an earlier offer end. Leave the decision open across that time. Confirm **Approve** is disabled, any draft note is preserved and the page stops prompting for an authenticator code. Close the review and use **Check current status**. Verify zero change requests, a trial still in progress and zero redemptions. Expiry must release the account for a new quote.
3. Agree a new quote with an available offer. Approve once before the new deadline. Check ₹540 per month, ₹900 after the offer, one redemption and no payment or invoice. For a customer already holding the offer, confirm the end of enrolment for new customers does not shorten the normal decision window.
4. During a local pricing test, change the discount, duration, end time or available places between preview and redemption. Confirm the service rolls back the entire sale, including its claim on the quote. Ask Billing to check current terms before submitting again.

The earlier deadline applies to new requests. Previously stored requests retain their deadline. If the offer changes later, use Approvals to withdraw an unusable pending request and agree the new terms. Publish the service before the web app.

## Can Sales still use the last place?

Sales checks before each quote. Billing controls the terms. A price preview and a saved quote leave the place available to someone else. The final subscription check decides who receives it.

1. In a disposable environment, publish a sample Books Starter plan for ₹300 per month with GST off. Create WINTER15 for 15% off the first two monthly bills. Give it a limit of two, with one already taken. Add a paused code and more than 300 newer archived codes. Use separate Sales and Billing sign-ins.
2. In Ops → Offers, refresh. Find the older code under **In force**. Check the remaining place and the cutoff in India time. A last day of 29 December in UTC means use it before 5:30 am on 30 December in India. Compare with the editor. Search for the paused offer from another tab. Follow the matching count to **Paused**. Check that a preview is unavailable. Clear the search and page through **Over**.
3. Interrupt a refresh. The previous offer and preview should be absent until a successful retry. Choose **Try again** and preview WINTER15. Verify ₹255 per month, ₹300 after the offer, one place still available and no subscription change.
4. With Billing A, open **Pause**. With Billing B, change the name and save. Confirming the old pause should leave the new offer active. Close the review, refresh and compare. Repeat with a price change on an unused code and with an archive request. For simultaneous edits to one version only one may succeed. Sales and read-only operators cannot change an offer.
5. In Console, ask a new Viewer to find “offer changed”. Have them explain **Changed while saving** and **In force**, then prepare a Billing note. Keep customer details, search text and codes out of the handover. Ask separately about a double charge and a different company's records. Those issues take priority.

Publish the platform service before Ops. Staff should reload previously open tabs before editing. The previous web client cannot send the time of the reviewed change. Verify the Console release separately. Use approved practice records for hosted checks and never change a live promotion as a test.

## Release and recovery

Review after #662. Release the API before the web client. There is no new migration. The earlier API can refuse a comparison for an expired quote or unavailable offer. If the comparison is incorrect, pause conversions and restore the previous client and API. Review any completed sale with Billing using the account code and audit log. Reverting the software does not reverse a subscription.
