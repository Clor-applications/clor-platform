# AI Workspace pilot

Support drafts are off by default. The pilot runs inside the existing platform server. It uses local English template matching and needs no external model, network service or API key.

## Enable for one test company

1. Apply both AI Workspace platform migrations in order, including the row-level policies. Deploy the API before enabling either control.
2. An Ops owner opens **Platform → AI Workspace** and chooses **Allow support drafts**. The existing operator verification applies.
3. A company profile editor opens **Admin Centre → Apps → AI Workspace**, enables suggestions and saves a daily limit. The default is 20 drafts per company. The allowed range is 1–50. Usage resets at midnight in India.
4. On an open company ticket whose last public message came from a customer, a Support operator opens **Suggest reply**. The reply field must be empty. Try **Discard**, then request a new suggestion and choose **Use in reply**. Confirm the reply is editable and no message has been sent.
5. Review the activity counters in Ops and the last ten outcomes in Admin Centre. Check another company without consent has no suggestion button.

## Limits and review

- Matching reads only the latest public customer message. Unknown or ambiguous topics use a clarification prompt. The service has no tool for sending a reply or changing a customer record.
- Only the requesting operator can use or discard the preview. It expires after 15 minutes. A change to the ticket or either setting invalidates it. A retry for the same pending preview does not spend another slot.
- Usage counts new previews, including discarded ones. Ops counts creation and decision events on their respective IST dates. Choosing a draft for editing does not establish delivery.
- Agent history holds identifiers, timestamps, a template key and decisions. The audit log and platform events omit message text. Customer communications remain in the existing ticket system.

## Pause and recover

Use **Ops → Platform → AI Workspace → Turn off support drafts** to block further requests and reviews. A company can also withdraw consent independently. Already copied text stays in the normal reply editor. Staff can continue replying manually. Re-enable only after verifying opt-in, a fresh preview and the separate manual send step on a test ticket.

## Founder, Sales and Finance pilot

An Ops owner can enable **Internal Ops assistants** under **Platform → AI Workspace**. The control defaults to off and is independent of the company support assistant. These tools read CLOR's staff queues, demo requests and subscription invoices. They have no access to company accounting documents through these routes.

| Role | Available in AI Workspace |
| --- | --- |
| Owner | Daily briefing, both queues and the enable or pause control |
| Sales | Demo follow-ups |
| Billing | Overdue invoice reminders |

The briefing compares live counts with the first successful scheduled snapshot on or after 08:30 IST. The existing job runner wakes `ops.morningBrief` on a five-minute interval when the server is active. On a sleeping instance the next scheduler wake can be later. Only the latest snapshot is retained. There is no outbound digest. Priority is determined by the first non-empty queue in the order shown on screen.

Sales shows up to eight new or due enquiries without a booked demo, saved quote or provisioning activity. Drafts never include price terms. Finance shows up to eight overdue invoices without a payment review, a reminder hold or a reminder already recorded today. It checks the recipient, opt-outs and applicable renewal policies on preview and approval. The list can include records that become ineligible at review time. The founder count includes overdue invoices even if reminders are paused.

Each staff member has 30 internal previews per IST day across both queues. A preview expires after 15 minutes. Approval rechecks the operator, source revision, switch and exact text. A decision can succeed only once. Copy approval records permission to copy, not delivery. Staff should confirm the recipient and latest payment status before contacting a customer. Neither assistant sends messages, marks invoices paid, records reminders or changes follow-up dates.

### Optional local generation

The default is template wording. To use a model, run a local-only chat completion server in the API's network namespace. Set `OPS_AI_LOCAL_MODEL` to the installed model alias and `OPS_AI_LOCAL_PORT` to the loopback port (default 11434). Restart the API. The adapter uses POST to `http://127.0.0.1:<port>/v1/chat/completions`, refuses redirects and has a 6.5 second timeout. Keep cloud routing disabled on the model server. No provider token or model installation is bundled.

Only a predefined writing instruction goes to inference. The model never receives raw messages, customer identifiers, amounts or queue totals. The server supplies the verified invoice details separately. Failed or rejected suggestions use a template. Generic phrases are cached per task and model for an hour, with a one-minute retry window after failure. The screen labels the wording source on each preview. Clear the model setting and restart to return to templates.

### Acceptance checks

- In a test environment, enable internal assistants and verify a Sales operator only has the Sales queue. Check the inverse for Billing. Verify Support cannot call the internal dashboard.
- Preview a reminder and put the invoice under payment review. Approval must now fail. Repeat with a closed demo request and a paused switch.
- Approve a fresh preview once. Confirm no email, payment or sales transition occurred. A second decision on the same preview must fail.
- Check morning and current totals as owner. Refreshing the page should change only the live numbers. Verify the actual snapshot time after the scheduled wake.
