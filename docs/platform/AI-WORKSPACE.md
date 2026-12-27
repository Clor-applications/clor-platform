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

Use **Ops → Platform → AI Workspace → Turn off for everyone** to block further requests and reviews. A company can also withdraw consent independently. Already copied text stays in the normal reply editor. Staff can continue replying manually. Re-enable only after verifying opt-in, a fresh preview and the separate manual send step on a test ticket.
