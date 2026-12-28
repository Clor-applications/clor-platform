# Checking Ops figures

Open Ops → Overview → Insights. Choose three, six or twelve months. The current month is included through the time shown. Dates use India time. Amounts are in rupees.

- Select the chart total or a monthly number to see its source records. New accounts include trial sign-ups. Collections count payments against invoices and exclude voided invoices and wallet settlements. Cancellations count actions in Ops. A customer may have more than one cancellation.
- Select a plan, state or app figure to review the matching subscriptions. Paying accounts are active with a positive monthly price. Annual prices are divided by twelve. Only active paid subscriptions contribute money. A bundle contributes one account to each included app, so app counts cannot be added for a distinct customer count. Its price is divided across apps to the nearest paisa. Check Unassigned when a priced plan has no app.
- Open a customer or invoice to investigate. Download monthly CSV saves the visible monthly series. Download all records in the side panel saves the entire selected group across pages. These are internal staff files. Keep them in the approved staff workspace.
- The service checks staff access and the records again on each page and before download. If a record changes, refresh Insights and open the figure again. The report is a current view. Refresh for new activity.

## Check a missing regular price

Billing checks **Ops → Insights → Review prices** each day and before quoting. The count covers active and overdue plans across all accounts even if Subscriptions is filtered. Only accounts whose offer has already ended without a regular price appear here. Check upcoming expiries in [Renewal follow-ups](renewal-follow-up.md).

1. With disposable records, use two expired offers with a missing regular price, one active and one overdue. Give another active account a confirmed regular price of ₹0. Keep outbound messages off.
2. As read-only Ops staff, open **Subscriptions → Review prices in Insights → Review prices**. Confirm the two matching accounts, their plan names, states and offer end dates in India time. **Open customer** should open the matching subscription. Ask Billing to confirm the agreed rate and check existing invoices and payments before contacting anyone.
3. In **By app**, open the revenue for an app on both active plans. In the downloaded file the unknown amount should be blank with **Confirm regular price** in **Price check**. The zero contribution should read `0.00`. A zero contribution alone says nothing about add-ons, tax or an outstanding bill.
4. Leave the panel open. Have Billing correct both missing rates to ₹1,200.01 a month. The old download should stop. Refresh Insights and confirm both accounts leave the list. Only the eligible active account adds ₹1,200.01 to monthly recurring revenue. Also try correcting a missing rate to a confirmed zero. The old list must expire even though the total stays the same.
5. As a first-time Console Viewer, search for **MRR**. Explain the blank, prepare an unsent Billing note and identify how to check recovery. The shortcut should lead to Insights with separate Ops access. Switch to **Missing or sample prices** and verify that this points to Demo pricing. A reported charge or privacy issue takes priority over these routine checks.

Publish the platform service before Ops. The Console guidance is a separate web update. This change requires no new database migration. Confirm the actual service and web versions before repeating the exercise with approved accounts.

## Verification

Use disposable accounts and a staff viewer. Compare a group of 103 invoice payments of ₹1.17 to the monthly total of ₹120.51. Confirm the second page has three rows, and download from that page. Confirm all 103 invoice references are unique and sum to ₹120.51. Correct one payment to ₹1.18. The old export should stop. Refresh for ₹120.52. Revoke staff access before loading another page and check denial. Check that a customer account cannot open a staff report.

Also check wallet credit, voided invoices, future payments, a yearly bundle with spare paise and a paid subscription missing its app. Check the month labels at 320 and 390 pixels. Open the customer from the plan group. Close the panel during a download to cancel it.

## Rollout

Release service before platform web. No database migration. Check the report with approved staff and expected production volumes before general use. Group versions are computed from source records on each request. Full exports walk the pages and assemble a file in the browser. Check latency and memory for large exports. Customer labels are looked up when a page opens.
