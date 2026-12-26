# Ops demo to paid subscription

Use a disposable company and a test mail outbox. Run the server checks in `demoRequests.test.ts`, `explore.test.ts` and `opsSavedQuotes.test.ts`. The browser checks in `demoRequests.test.jsx` and `explore.test.jsx` cover both places where staff can send links.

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
