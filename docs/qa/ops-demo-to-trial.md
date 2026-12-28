# Ops demo to paid subscription

Use a disposable company and a test mail outbox. Run the server checks in `demoRequests.test.ts`, `explore.test.ts` and `opsSavedQuotes.test.ts`. The browser checks in `demoRequests.test.jsx` and `explore.test.jsx` cover both places where staff can send links.

## Check prices before quoting

Use disposable test prices and a test company only. Never publish practice amounts on the live site.

1. With no published price book, open Overview as Sales. Find the warning under Money and open Demo pricing. Confirm it names Finance or an Ops owner. Open pricing from a client request or offer and verify no estimate appears until you choose Sample prices. Practice must never save a quote or apply an offer.
2. As Finance, follow **Open price books**. Prepare a draft. Check the plan, billing period, amounts and tax. Confirm the warning remains while the book is a draft. Publish the test version in the isolated environment and refresh Overview and Demo pricing. The warning should clear and the client quote should use the published version.
3. Confirm Support and read-only operators have no publishing task. Simulate a failed price lookup and check that Sales can still see callbacks and retry pricing. A failed lookup must never say there is no price book.

## Close and reopen a request

1. Open the same enquiry as two Sales operators. Open **Create account** in one window. In the other, save **Not a fit**.
2. Try to finish the old form. The request should reload without creating an account or sending a setup email.
3. Check **Demo requests** and **Explore links**. Neither screen should offer another link. Existing access keeps its expiry. Use **End access** if access should stop now.
4. If the client wants to continue, change the status to **Contacted**. Save the change. Confirm the trial and pricing actions return only after the save succeeds.

## Check the handoff

1. Submit a public demo enquiry. In Sales, save a quote with a discount above the approval limit and start an assisted trial.
2. In Billing, review the saved quote and submit it for approval. Confirm the company remains on trial and the requester cannot approve it.
3. Have another reviewer approve it. Check that the same company is active, the original quote shows the decision and the offer was used once. A repeated approval must leave those results unchanged.

Release the server before the web update. No database migration is needed. If a trial was created before the fix, check the existing account and setup email history before taking further action.

## Replace a trial setup link

Use **Trials** with a disposable sign-up and intercepted mail. Run `signup.test.ts` and `trials.test.jsx`. Deploy the server first and reload any open Ops tabs. An older tab without the reviewed sign-up version must be refused until refreshed.

1. As Support or Billing, open the same pending sign-up in two tabs. Verify the email, expiry and last attempt in India time. A read-only operator must have no resend action. Check that a send requires fresh identity verification.
2. Choose **Send link again** using the keyboard. Check the address and the warning about the previous link. Focus starts on **Cancel**. Cancel and verify that the original link still opens setup and the mail count is unchanged.
3. Confirm **Replace and send** from both tabs against the same version. Only one replacement should reach the test outbox. The original link should stop working. The other tab must ask for a refresh. Verify that an older sign-up for the same email, an account already made and a setup in progress cannot be replaced.
4. Simulate mail failure and then a lost response after the server records the attempt. Neither should claim delivery. Choose **Refresh sign-ups**. Expect a read with no second send. Focus should move to the updated status, or to search if the row is gone. Check mail history for a retry before taking any further action.

## Before contacting a trial client

Sales checks the assigned work each morning and again before a call. Use separate Sales and Support operators, a disposable trial account, a confirmed linked request and a second unlinked request with the same email.

1. Book a timed demo and a callback for the linked request. Use Renewals to arrange a trial follow-up. Check both dates in Trials and My work. The demo callback and trial follow-up can belong to different people. Agree who will call. A booking remains a separate appointment.
2. In Renewals, search for the account, open the follow-up and choose **Review demo callback**. Verify the company and latest call result. Return through **Renewals**. The applied search, filter and page should remain within the current signed-in session. Do not put the search into the address.
3. Leave Demo requests open while the other operator records a refusal under Renewals. Choose **Check contact status**. Verify the stopped notice and confirm the demo booking and callback dates stayed intact. Only return a call the client specifically requested. Close a redundant callback with **Record call result → No call needed**. Leave trial reminders off.
4. Check My work, Trials, the demo list and a fresh demo CSV. Confirm the unlinked request never inherits the other record’s warning. Hide the owner column and check the file omits staff names, account identifiers and private notes. Changing the trial contact choice on a visible row between review and download must require a refresh even when the demo record did not change.
5. Interrupt the status check, including both automatic retries. Confirm the previous contact links and call action cannot be used until the check succeeds. Repeat with a draft date, a read-only operator and a changed trial period. Verify that a refresh neither sends a message nor reopens a follow-up. A real trial extension carries the same refusal into its new date. A separate period must not inherit an old refusal.
6. In Console help, search for a missed demo callback and a declined trial callback. Ask the operator to explain the decision, the owner and how to verify the latest status. Verify all actions by keyboard at phone and desktop widths.

Publish the service before the web client and release Console separately. No schema change or automatic contact is part of this update.
