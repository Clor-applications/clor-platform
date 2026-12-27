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

## Release and recovery

Review after #662. Release the API before the web client. There is no new migration. The earlier API can refuse a comparison for an expired quote or unavailable offer. If the comparison is incorrect, pause conversions and restore the previous client and API. Review any completed sale with Billing using the account code and audit log. Reverting the software does not reverse a subscription.
