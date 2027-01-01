# AI Workspace pilot

Support drafts are off by default. The pilot runs inside the existing platform server. It uses local English template matching and needs no external model, network service or API key.

## Create an agent

Open **Ops → AI Workspace** from the main rail. **My AI team** is the staff inbox. Only the Ops owner sees **Agents** and **Create agent**. Sales, Support, Finance and Operations have starter profiles. The directory shows scheduled report results and the last check time.

1. Describe the job, for example “check urgent tickets and critical alerts”. **Suggest setup** recognises queue names locally. Alternatively, enter the fields by hand.
2. Select checks, first priority, flag threshold and schedule. New agents start on demand. Use the starter to preview sample data, then save with owner verification.
3. Open the agent and ask for a summary or name one of its queues. Sales, support and finance profiles can also open the existing reviewed work queues. A request never sends a message. Instructions appear as review guidance. Free text cannot run arbitrary tools.
4. To edit or pause a report, choose **Agents → Edit**. Report schedules apply to queue summaries only. Recurring responsibilities in **Delegate work**, the internal assistant switch and consent for ticket suggestions are independent controls.

The team job refreshes scheduled reports every 15 minutes when enabled. It stores the latest counts, never a ticket or customer record. Edits invalidate cached reports. Limits, scope and schedules are validated on the server. Simultaneous edits require reloading. Changes are recorded in the staff audit log without free text.

## Staff access and company consent

AI Workspace is for CLOR staff in Ops. Customer accounts, including owners and administrators, have no workspace page, assignable permission or settings API. Staff access follows the Ops roles below. The public Ask CLOR chatbot runs separately.

1. Apply the platform migrations through `20270125090000_ai_workspace_responsibilities` and deploy the API before the web app.
2. In **Ops → Customers → Accounts**, open the account overview. Only the Ops owner can open **Support draft settings** for a company. Check the company name and code before editing.
3. Verify the customer’s agreement to support suggestions outside the workspace. Check the confirmation and enter the ticket or agreement reference when enabling drafts or changing limits while enabled. Keep customer content out of this field. The server records the owner’s attestation in the Ops audit log. It does not verify the underlying agreement.
4. The Ops owner also needs to allow support drafts under **AI Workspace**. Both switches default to off. Each save requires fresh operator verification and the latest settings revision.
5. On an open ticket with a public customer message last, use **Suggest reply** in an empty editor. Try **Discard**, then **Use in reply** with a fresh suggestion. Check that nothing was sent and a company without consent has no suggestion button.

The daily company limit defaults to 20 and accepts 1–50. The optional daily ticket cap cannot exceed the company limit. Changes invalidate pending previews and preserve usage until midnight IST. The owner can review 30 days of outcomes and the ten most recent Ops setting changes without ticket content.

## Limits and review

- Matching reads only the latest public customer message. Unknown or ambiguous topics use a clarification prompt. The service has no tool for sending a reply or changing a customer record.
- Only the requesting operator can use or discard the preview. It expires after 15 minutes. A change to the ticket or either setting invalidates it. A retry for the same pending preview does not spend another slot.
- Usage counts new previews, including discarded ones. The Support activity counters count creation and decision events on their respective IST dates. Choosing a draft for editing does not establish delivery.
- Agent history holds identifiers, timestamps, a template key and decisions. The audit log and platform events omit message text. Customer communications remain in the existing ticket system.

## Pause and recover

Use **Ops → AI Workspace → Turn off support drafts** to block further requests and reviews. When a customer withdraws consent, the Ops owner must turn off suggestions for that company immediately. Disabling needs no consent reference. Already copied text stays in the normal reply editor. Staff can continue replying manually. Re-enable only after verifying opt-in, a fresh preview and the separate manual send step on a test ticket.

## Founder, Sales and Finance pilot

An Ops owner can enable **Internal Ops assistants** under **AI Workspace**. The control defaults to off and is independent of the company support assistant. These tools read CLOR's staff queues, demo requests and subscription invoices. They have no access to company accounting documents through these routes.

| Role | Available in AI Workspace |
| --- | --- |
| Owner | My AI team, daily briefing, both queues and the enable or pause control |
| Sales | Demo follow-ups and sales enquiries |
| Support | Support enquiries and ticket follow-ups |
| Billing | Overdue invoice reminders |

The briefing compares live counts with the first successful scheduled snapshot on or after 08:30 IST. The existing job runner wakes `ops.morningBrief` on a five-minute interval when the server is active. On a sleeping instance the next scheduler wake can be later. Only the latest snapshot is retained. There is no outbound digest. Priority is determined by the first non-empty queue in the order shown on screen.

Sales shows up to eight new or due enquiries without a booked demo, saved quote or provisioning activity. Drafts never include price terms. Finance shows up to eight overdue invoices without a payment review, a reminder hold or a reminder already recorded today. It checks the recipient, opt-outs and applicable renewal policies on preview and approval. The list can include records that become ineligible at review time. The founder count includes overdue invoices even if reminders are paused.

Each staff member has 30 internal previews per IST day across both queues. A preview expires after 15 minutes. Approval rechecks the operator, source revision, switch and exact text. A decision can succeed only once. Copy approval records permission to copy, not delivery. Staff should confirm the recipient and latest payment status before contacting a customer. Neither assistant sends messages, marks invoices paid, records reminders or changes follow-up dates.

### My AI team

**Ops → AI Workspace → My AI team** is the owner's daily inbox. **Enable internal assistants** starts background preparation when the API job runner is active. Pausing the assistants blocks previews and approvals immediately. Support reply permissions and communication channels remain separate.

- Every 15 minutes, `ops.ai.team` checks for critical alerts, urgent open tickets and subscription invoices awaiting payment review. The inbox links to current records and shows up to three exceptions per queue. The daily briefing contains the full counts.
- Sales checks up to eight due leads and prepares a demo invitation or a post-demo question. Finance checks up to eight overdue invoices against payment state, recipient preferences and applicable renewal rules. Ineligible reminders go on hold. Open **All follow-ups** to inspect a source or recheck eligibility.
- **Review next draft** opens the earliest prepared follow-up first. When the job has yet to run or a record has changed, an eligible draft can be prepared on demand. The server checks the current record before inserting invoice details. **Approve and copy** and **Discard** remove that record version from the owner's queue for the rest of the IST day. A source edit brings it back. The visible review count includes staff decisions and does not measure delivery.
- The latest preparation stores record references, versions, generic questions and check results. The server ignores preparations older than 30 minutes, from another IST day or from an earlier switch revision. The next paused run removes the preparation. Background work uses no operator preview allowance. Local model attempts appear in Monitoring.
- The team cannot send messages, change prices, record payment, resolve incidents or close tickets. These actions remain in the existing Ops workflows.

### Sales and support enquiries

When **Internal Ops assistants** is on, open **Ops → AI Workspace → Enquiries**. Owners can switch between Sales and Support. Each specialist sees their own queue. Both lists include work assigned to the signed-in operator and unassigned items. They refresh every minute while idle and show six items at a time. Opening a list does not spend a draft allowance.

- **Sales** lists new leads and due callbacks, excluding closed, booked, quoted or provisioning requests. **Preview sales draft** uses the demo stage and recognised CLOR products. Free-text enquiries and contact details stay out of the wording. **Approve and copy** copies a draft for editing. A reviewed lead stays available for callback planning.
- **Support** lists open tickets awaiting a reply and scheduled tasks that are due, urgent first. Tickets with future follow-ups stay in My work. **Suggest reply** requires company consent and the separate support switch. It uses the latest public customer message to select a template and includes the ticket number and recognised product. **Continue in ticket** opens the conversation. Select **Suggest reply** in the empty editor to reuse a current preview, then **Use in reply**. Sending remains a separate decision.
- **Plan follow-up** or **Reschedule** proposes a time you can edit. Sales defaults to the next calendar day in India. Support suggests 30 minutes for urgent, two hours for high and four hours for normal priority. **Save in My work** assigns the item to you and updates its deadline using the existing reviewed record version. A due support task keeps its action. No contact is recorded. Check My work before retrying an unconfirmed save.

The manager links to both queues. Its urgent ticket count covers the whole team. The Support list also includes ordinary tickets and due staff tasks, limited to your own and unassigned work.

### Public knowledge and Ask CLOR

Open **Ops → AI Workspace → Knowledge** with internal assistants enabled as an owner, Sales or Support. Search for a public topic or select a guide. The owner can also ask the AI manager a product question. Review the source and the suggested next question before replying. Search runs locally and does not read or send customer messages.

The approved answers and follow-up prompts live in `packages/platform/clorKnowledge.js`. Keep this file public. Check every change against the linked page, run the website chat and journey tests and rebuild both the website and Ops. The website can also select passages from its own product pages. The model can return only a reference number.

- For pricing, ask which product and approximately how many users. Keep the quote in Ops until terms are confirmed.
- For migration, distinguish masters and opening balances from payroll journals and historical vouchers. Confirm any unsupported scope before promising it.
- For support, establish which device or workflow is affected. Direct account issues to support. Keep passwords, identity numbers, staff records and financial files out of chat.
- For an unknown answer, offer the editable enquiry form. Only the visitor can submit their name, company and one contact method. Existing chat enquiries reach Demo requests with a bounded transcript.

### AI manager

Open **Ops → AI → My AI team** as an owner with internal assistants enabled. Ask which queues are busiest, then ask “Why that first?” to see the priority rule for the selected queues. Counts come from the Ops report. Agent conversations stay within the agent’s assigned checks.

Direct requests, product answers and refusals use local rules. When Server AI is off, the manager and agent chat can use an installed browser language model for unmatched questions. Only the question and previous queue keys go to the on-device session. The model selects queues and a report view. Ops validates both and discards the session. Invalid or slow responses lead to a clarification. On devices without a ready model, a small local example matcher handles common phrases without a download. The report labels these two paths **On-device AI** and **Local match**. Neither path sends a question to a server, saves a transcript or authorises actions.

| Request | What to expect |
| --- | --- |
| “What needs my attention?” | Look first at critical alerts, urgent tickets and payment reviews. Open the source from the report. |
| “What changed since morning?” | Compare the five queue counts against the latest morning snapshot. Onboarding, trials and renewals show activity for the IST day. |
| “Check trial follow-ups and renewals” | Review the selected categories. **Run selected checks** updates tasks for the listed, enabled agents only. Follow up with “check those again” to reuse the scope. |
| “Prepare a draft for the next lead and check overdue invoices” | Preview the next eligible Sales or Finance draft using the existing review workflow and daily allowance. A held item has no preview shortcut here. |

Asking a question can open a report or a review panel. It does not save a booking or send a message. **Run selected checks** requires owner step-up and checks both the internal switch and the permission revisions before writing. It records the selected checks in the operator audit log. A partial check leaves other agents' work and the last full check time unchanged. Use **Delegate work** to change recurring permissions. Previewing or copying a draft never sends it. Deploy the API before the Ops UI. Apply the platform migrations through the recurring responsibilities migration first.

### Customer queries, demos and marketing

After a fresh scheduled Sales check, an owner can open **Review this week’s campaign**. The dashboard rotates the featured product each Monday in India. LinkedIn, email and WhatsApp drafts use the same weekly tracking tag and separate channel identifiers. The copy comes from reviewed product information. **Customise draft** opens the standard campaign editor with its own daily tag. Pausing Sales or letting the check expire removes the suggestion at the next refresh. No recipients are selected and nothing is sent or scheduled.

Support drafts can ask focused questions about bank reconciliation, GST filing errors, payslips and stock discrepancies. These prompts use fixed wording and never include the original customer text. Company consent, individual ticket review and the existing limits still apply.

In **AI manager**, use the prompt buttons or type one of these requests. The manager recognises these requests locally and uses the signed-in owner's Ops permissions. These workflows work with Server AI off.

| Request | What happens |
| --- | --- |
| “Review customer queries” | Switch between due support and sales enquiries assigned to you or unassigned. Review the ticket or lead before using a suggested reply. Support suggestions require permission on that ticket. |
| “Show customer history” or “Show sales history” | Choose **Customer history** beside a due enquiry. Review recent activity and open a related company ticket when needed. |
| “Show WhatsApp messages” | Open the existing WhatsApp inbox. The inbox and reply switches still apply. |
| “Schedule a demo tomorrow at 3 pm” | Select a due sales enquiry and host. Check the time in IST and duration. **Confirm booking** assigns the enquiry to the host and reserves the slot in CLOR My work. No external calendar or customer invitation is created. |
| “Show tomorrow’s meetings” | See the first 25 CLOR demos for that day. Switch between today and tomorrow or open the full schedule in Demo requests. |
| “Plan a LinkedIn campaign for chartered accountants in Bangalore” | Review the product, audience and city. Try “Make it email” or switch to WhatsApp. Each draft includes a tagged demo link. Copying leaves distribution to the operator. |
| “Show marketing results” | Review enquiries, upcoming demos and linked accounts by first-visit source and CLOR campaign tag. Choose 7, 30 or 90 days including today in IST. Totals cover all groups. The table shows the top ten. Linked accounts can include trials. |

The current task stays in the open panel. **Clear task** dismisses it and leaves saved bookings intact. If a save is unconfirmed, check Demo requests before trying again. An owner can pause internal assistants to block manager bookings while keeping manual scheduling available. Deploy the API before the Ops UI so the booking checks are in place.

#### History and follow-ups

The manager rebuilds history from current Ops records when you open it. Sales shows up to ten actions for the selected request and a suggested next question where contact is allowed. Support shows the times and direction of up to ten public messages. Up to three other tickets can appear for the same account and company if they belong to you or are unassigned. Tickets without a company show no related tickets. Internal notes, message bodies and contact details stay out of the timeline. Refresh enquiries if an item changes.

After **Approve and copy** on a Sales draft, **Open approved draft in email** opens the default mail app. Verify the latest contact preference and enter the recipient from Sales. The link leaves the address blank. Ops does not track delivery through your mail app.

When booking a demo without an existing callback, select **Schedule a host follow-up** to create a task in My work on the calendar day after the demo ends in India. Confirm the date with the booking. The two changes save together. The callback stays on that date after a reschedule or cancellation, so check it in Demo requests after changes. Existing callbacks keep their date. No customer message goes out.

Use **Download .ics** after a confirmed booking or from the schedule to import a private event with a 15-minute reminder. The file includes an event ID and times, with no attendees or customer names. Later changes in Ops do not update the imported copy.

#### Google Calendar for demos

An Ops owner can compare a saved future demo with one linked Google event. Every change needs a separate choice. Scheduling a demo in CLOR leaves Google untouched.

1. Enable the Google Calendar API for a dedicated service account. Create a secondary calendar for CLOR demos and share only that calendar with the service account with **Make changes to events** access. Keep domain-wide delegation off.
2. Add `OPS_GOOGLE_CALENDAR_ID` (the secondary calendar ID ending in `@group.calendar.google.com`), `OPS_GOOGLE_SERVICE_EMAIL` (the service account email) and `OPS_GOOGLE_KEY_BASE64` to the API secret store. Use the single-line base64 encoding of the PKCS#8 PEM in the decoded `private_key` field. Keep keys out of browser settings, chat and source control. Restart the API with the new secrets.
3. Enable **Internal Ops assistants**. Ask the manager “Show Google Calendar tomorrow” or open a saved booking in **Demo requests**. Choose **Compare Google Calendar** and complete the owner verification if prompted. Check both times in IST.
4. Choose **Create Google event** for the first copy. For later changes, choose **Use CLOR time in Google** or **Use Google time in CLOR**. Check the host’s follow-up separately. If a change is unconfirmed, refresh the booking and compare again.

Each request reuses one event with an opaque ID, a private title and a 15-minute reminder. CLOR sends no customer details or guest invitations. Only the start time and duration sync. Google edits must use whole minutes and a duration of 15, 30, 45, 60, 90 or 120 minutes. CLOR rejects overlapping host demos on import. Google events with guests, recurring events and unrelated events are excluded. This view does not check personal availability or import other Google meetings. Changes and cancellations do not propagate in the background. Check the Google event separately after a cancellation. Pausing the assistants blocks further sync.

### Delegate work

Apply the platform task migration before deploying the API and Ops. In **Ops → AI Workspace → My AI team**, an owner can enable internal assistants and choose **Delegate work**. Each permission starts off. Saving runs the selected checks immediately. The job `ops.ai.assignments` then checks every 15 minutes when the API is active or woken by the scheduler. Use **Run checks now** after downtime.

| Permission | Work the team tracks |
| --- | --- |
| Onboarding | Current trials in the renewal queue opened 7–30 days ago without an active company or a sign-in at least 24 hours after the start |
| Trial follow-up | Trials due within seven days, ended within the last week or with an agreed follow-up now due |
| Renewals | Active subscriptions with renewals or offer deadlines due within seven days, overdue renewals and billing exceptions in the renewal queue |

The team skips suspended accounts, cancellations, paid renewals, declined follow-ups, disabled reminder categories, future appointments and contacts recorded within the last 24 hours. It uses platform records only. No accounting documents or customer messages are read. Saving, running and marking reviewed require owner step-up and create an audit entry.

**Daily report** shows open work now and today's creations, owner reviews and automatic closures in IST. **Ask the team** accepts fixed commands such as `show trials`, `show renewals`, `onboarding`, `all tasks`, `daily report` and `run checks`. Text stays in the browser. Only the last command requests a new check.

**Mark reviewed** dismisses that reason for that account and subscription cycle. A trial ending and a trial that has ended are different reasons. No contact, payment or plan change is recorded. Unreviewed tasks close when no longer eligible and can reopen if eligibility returns. Active checks prune closed tasks after 90 days and older reviews once they no longer match. Disabling a category closes its outstanding work. Pausing internal assistants stops checks and hides the list while preserving the selections for the next enable.

### Recurring responsibilities

After saving assignments, choose which agents can take routine cases in **Delegate work → Recurring responsibilities** and select **Save responsibilities**. This requires owner verification. The default is off for every category, including existing assignments. You can remove a responsibility without removing the underlying queue. The next successful save immediately returns outstanding cases to your review. Removing the assignment also removes its approval.

The same 15-minute worker remembers the start of supervision, escalation deadline, actual escalation time and verified outcome per task. It stores these in the platform database. It does not need an open browser or store chat transcripts. A pause stops the worker. Deadlines use elapsed time and the first successful check after a pause catches up.

| Agent | What brings work back to the owner | What counts as verified |
| --- | --- | --- |
| Onboarding | 24 hours without progress, or one day before trial expiry if sooner | An active company appears for a setup task or a user signs in after monitoring starts for an access task |
| Trial follow-up | One day before the trial ends, including any trial already inside that window | Subscription status becomes active |
| Renewals | One day before the due date, or a billing exception at any time | A paid invoice matches the same account and renewal cycle |

An agreed follow-up that is due goes directly to the owner. Escalations appear at the top of **My AI team** on the next check. There is no outbound notification. Use **Review tasks** to see the full queue. **Agent activity** lists cases under supervision and up to ten recent verified outcomes from the last seven days. Holds, cancellations and lost eligibility alone never count as verified progress. The team closes internal tasks only. It cannot change customer records, record contact or process payments.

### Sales and Finance drafts

In **Ops → AI → My AI team**, open a follow-up and choose **Draft follow-up** or **Draft reminder**. The current record determines what to ask.

- Sales uses the enquiry, selected products, user count and visitor turns in the website transcript. For quotes, it checks for product, users and billing frequency before asking for another requirement. For migrations, it checks the source and scope. Earlier Tally vouchers need separate confirmation. A completed demo uses the post-demo question. Explicit requests to stop contact in the enquiry or staff note hold the draft for staff review.
- Finance checks the invoice, renewal and reminder history. After a previous reminder it asks about questions on the invoice. The existing contact restrictions and payment checks still apply.
- The server adds verified product and invoice details. It never copies a visitor message or an internal note into the reply. No separate conversation store is created. Support ticket replies keep their own consent controls.

When no provider is configured and the browser reports a ready language model, a staff preview requests a generic instruction and an example. The browser composes one question locally. This never starts a model download. The server rechecks the source and validates the entire sentence for the current task before including it in the preview. **On-device AI** identifies accepted browser wording. A timeout, missing model or invalid sentence uses **Saved AI wording** or a template. The operator still has to approve the exact draft before copying. Nothing is sent automatically.

When Server AI is off, in **Overview → Draft review → AI diagnostics**, opening the panel checks the browser's model readiness. **Test AI** runs a fixed billing question locally, even with an empty Sales queue or a full daily preview allowance. It never requests a guide, creates a preview, downloads a model, or uses a customer record. A passing sample verifies local generation and the sample wording check only. The source shown on a real preview comes from the server. The panel distinguishes the default provider from the last Sales preview, explains fallback reasons and marks the most recent successful on-device generation as a sample or draft. These results reset when you leave the view.

Scheduled checks do not need an open browser. The saved wording was generated on a Mac with Qwen 3 4B Instruct. Neither browser generation nor saved wording adds server inference attempts in Monitoring. For rollout, publish the API before the frontend. Older clients continue to use the original preview request.

Set `OPS_AI_WORDING=template` and restart to use templates only, or `OPS_AI_WORDING=reviewed` to force saved wording even when a local model alias is present. Unknown modes use templates. Scheduled copy must match the current wording and task before reuse.

To propose replacement lines, run the check below with `--candidate` on a Mac with the model installed and `OPS_AI_WORDING` unset. It prints JSON only if every sentence passes validation. Review all lines before updating `server/src/services/aiWorkspace/reviewedWording.json` in a code review. The command never updates the running service.

### Private Server AI

With [the private inference service](../../deploy/ops-inference/README.md) configured, the API uses the same Qwen 3 4B Instruct worker for scheduled Sales and Finance preparation, on-demand drafts and founder briefing suggestions. The API sends a fixed task key and validates the returned sentence before assembling a draft. Timeouts or invalid wording fall back to saved copy, then templates. The preview shows the actual wording source. Copy approval and the separate send step still apply.

For unmatched read-only questions in **Ask your AI manager** and individual agent chats, the browser can send two to six predefined concepts such as “cash” and “owed”. The full question, previous scope and records stay out of inference. The model selects a queue. CLOR checks the selection, chooses the report view and applies the agent's existing scope. If unavailable, local matching or clarification takes over. Commands, direct matches and refusals stay with the existing rules.

**Draft review → AI diagnostics → Test server AI** exercises a fixed billing question without using a record, creating a preview or adding a usage entry. A passing sample only verifies that question. Monitoring counts live report classifications under Founder. Switching off internal assistants blocks both the sample and report requests.

### Optional live local generation

Leave `OPS_AI_WORDING` unset. To use a model, run a local-only chat completion server in the API's network namespace. Set `OPS_AI_LOCAL_MODEL` to the installed model alias and `OPS_AI_LOCAL_PORT` to the loopback port (default 11434). Restart the API. The adapter uses POST to `http://127.0.0.1:<port>/v1/chat/completions`, refuses redirects and has a 6.5 second timeout. Keep cloud routing disabled on the model server. No provider token or model installation is bundled.

Before enabling a model, run the following from the server directory in the same network namespace as the API. Use the installed local alias and port.

```sh
OPS_AI_LOCAL_MODEL=qwen3:4b-instruct OPS_AI_LOCAL_PORT=11434 node --import tsx src/scripts/checkOpsWording.ts
```

This checks the fixed prompts without reading tickets or recording test usage. Review accepted wording before activation. A rejected answer or failed request returns a nonzero exit code. The Support prompt is an internal priority check. Ticket replies still use the consent-controlled templates. A successful test on a laptop only confirms the model on that laptop.

Only a predefined writing instruction goes to inference. The model never receives raw messages, customer identifiers, amounts or queue totals. The server supplies the verified invoice details separately. Failed or rejected suggestions use a template. Generic phrases are cached per task and model for an hour, with a one-minute retry window after failure. The screen labels the wording source on each preview. Clear the model setting and restart to return to saved wording.

### Acceptance checks

- In a test environment, enable internal assistants and verify a Sales operator only has the Sales queue. Check the inverse for Billing. Verify Support cannot call the internal dashboard.
- Preview a reminder and put the invoice under payment review. Approval must now fail. Repeat with a closed demo request and a paused switch.
- Approve a fresh preview once. Confirm no email, payment or sales transition occurred. A second decision on the same preview must fail.
- Check morning and current totals as owner. Refreshing the page should change only the live numbers. Verify the actual snapshot time after the scheduled wake.

## Monitoring and local cost estimates

An Ops owner (`SUPER_ADMIN`) can open **Ops → AI Workspace → Monitoring** for today, the last seven days or the last 30 days. Each period includes today in India. Select **Refresh report** for current figures.

- Draft reviews group Support, Sales and Finance decisions by the draft's creation day. The chosen percentage divides drafts selected for editing or approved for copying by all reviewed drafts. Expired or undecided drafts are excluded from that percentage. Delivery is unverified.
- The model report counts server inference attempts for Founder, Sales and Finance. Concurrent requests sharing a single generation count once. Saved wording, cache hits and template-only requests add no attempts. Rejected wording and failed attempts still count. Measurements start when the updated server runs.
- Under **Cost settings**, enter an optional rupee rate per 1,000 combined input and output tokens and a daily warning budget. Saving requires operator verification. Both fields start blank. A zero rate explicitly records zero cost for measured tokens. Each attempt keeps its original rate. Missing rates or token counts leave estimates unknown or partial. Estimates exclude audio, hosting and other AI services. These settings have no effect on customer prices or invoices.
- The `ops.ai.monitor` job checks about every five minutes while the server is awake. A configured budget enables warnings for reaching the threshold or missing estimates today. With internal assistants enabled, it flags a missing morning snapshot after 09:00 IST or 30 minutes after enabling, whichever is later. With server inference configured it also flags three or more failures or rejected responses in the past hour.
- Warnings appear in the owner's AI Workspace and clear on a successful check once the condition resolves. A check from a previous IST day or older than 15 minutes is marked stale. Check **System health** if updates stop. These checks never contact customers or pause work.
- The job removes attempt measurements older than 90 days. They contain no prompt, response text, operator or customer identifiers. Existing operator audit retention is unchanged.

## Customer success and onboarding

An owner enables **Internal Ops assistants** in **Ops → AI Workspace → Assistants**.
Owners, Sales and Support can then open **Customer success**. The three views show at-risk and
watch accounts, stalled trials and inactive paying accounts. Suspended accounts and trials with a
recorded refusal for their current cycle are excluded before pagination. A refusal does not remove
the account from the ordinary customer list.

An urgent ticket takes precedence over a payment issue. **Review account** opens the relevant
tab. **Record follow-up** opens Notes for a staff member to write and save a note. Verify contact
preferences before reaching out. Import help is a checklist by issue. These rules use existing
platform signals and do not read company records from Books, process import files or send messages.

## Support channels pilot

Apply the platform migrations `20270120090000_ops_communications`,
`20270120090100_ops_replay_rls` and `20270121090000_ops_whatsapp_replies` in order before deploying the API. Production uses the existing
`MAIL_SECRET_KEY` for storage. Keep previous keys available through the retention window when
rotating. Only the optional local transcription service processes audio with a model. Each has an independent owner switch under
**Ops → AI Workspace → Communications**, initially off. Only Support and owners
can open these channels. Content access and changes require operator verification and are audited.

### Calls Replay

1. Enable **Calls Replay** and open a company ticket in **Ops → Tickets**. Confirm the account and
   company before uploading. The pilot accepts staff uploads only. It has no telephony integration.
2. Use **Attach a consented recording**. Choose a WAV, MP3 or Ogg audio file up to 4 MiB, enter
   the call time in IST and a reference to the consent record, then attest to consent. The operator
   verifies the consent record independently. Staff may supply a redacted transcript or generate a draft locally.
3. Verify that opening the list returns only metadata. Use **Replay** to load the audio. The player
   is removed on close. Pausing blocks new uploads and replay requests. Previously loaded copies
   cannot be recalled. To withdraw consent, remove the recording from the ticket even if paused.

### Optional local transcription

Install FFmpeg and whisper.cpp on the API host. Set absolute paths in `OPS_FFMPEG_PATH`,
`OPS_WHISPER_PATH` (whisper-cli) and `OPS_WHISPER_MODEL` (a trusted multilingual ggml model).
Restart and test with a synthetic clip. Blank paths disable transcript generation. To exercise
the full route in the server test suite, set `OPS_TEST_SPEECH` to a synthetic WAV containing
the phrase “support call” along with those three paths and run the Ops communications tests.

With Calls Replay enabled, select a recording of up to five minutes, enter the consent reference
and confirm permission for both replay and transcription. Choose **Generate transcript**.
Review and redact the editable text, then check the review box before attaching it.
The preview records an audit event but saves no recording or text to the database.
The server converts audio in a private temporary directory and removes it when the request
finishes. Use protected ephemeral storage and clear abandoned temporary files after a crash.
Each API process runs one conversion at a time. Changing the file clears consent and review.

### WhatsApp inbox

Configure the server with `OPS_WHATSAPP_APP_SECRET`, a separate `OPS_WHATSAPP_VERIFY_TOKEN`
(each at least 16 characters), and the numeric `OPS_WHATSAPP_PHONE_ID` for one CLOR number.
Configure the HTTPS callback at `/api/ops-whatsapp/webhook`. Exclude query strings and bodies
from proxy logs. The GET challenge can run before activation. Enable **WhatsApp** for signed
POST delivery. Pausing responds with HTTP 503, so previously attempted deliveries may arrive
after reopening. Configuration status checks local values only.

Use a test number to verify a signed text appears once, even after a retry. Non-text events and
messages for other phone IDs are ignored. The inbox shows the oldest 30 unhandled texts. The list shows only
the last four sender digits. With replies disabled, new texts retain no full routing number. Contact masking in text and transcripts is partial. Treat
all content as sensitive. Never infer a customer identity from the suffix. **Mark handled** clears
the stored body and reply destination and retains a duplicate check until expiry. There is no
customer matching, attachment intake or automatic ticket creation.

Use **Check intake** in the inbox to see when CLOR last accepted a new signed text.
This check reads only the status. It preserves any draft and sends nothing. The timestamp
covers the current phone configuration and inbox switch revision, and expires after 30 days.
Duplicate deliveries do not refresh it. A timestamp confirms past intake only. Verify outbound
replies separately with a test number.

### Reviewed WhatsApp replies

1. Keep **WhatsApp replies** off during inbox setup. Store a separate `OPS_WHATSAPP_ACCESS_TOKEN`
   in the server secret store and set `OPS_WHATSAPP_GRAPH_VERSION` to the version configured for
   your Meta app (format `vNN.0`). Restart the API. Test with a dedicated test number first.
2. An owner enables replies separately. Eligible texts received while both switches are on store
   the original sender number, business phone ID and message ID together in an encrypted field.
   Earlier inbox-only texts cannot be upgraded. The reply window closes 24 hours after the
   incoming message timestamp. The hourly cleanup removes expired routing data.
3. Support opens the text. For a recognised topic, **Use public answer** fills an empty reply
   with editable CLOR guidance and a source link. Matching runs in the browser. Verify the
   topic and contact preference, then select **Review reply**. Check the full wording and sender suffix
   before **Send WhatsApp reply**. The server chooses the original destination and consumes the
   reply attempt before calling Meta. There is no arbitrary recipient field or automatic retry.
4. Acceptance does not establish delivery. For a rejected or uncertain result check the provider
   before following up. Mark handled only after review. Audit entries contain the internal message
   ID and outcome. The application does not save the outgoing text.
5. Pause replies to stop new attempts. Pausing the inbox also stops replies. A request already
   submitted to Meta cannot be recalled. Reopening can restore unused, unexpired reply windows.

Both channels reject access to expired records after 30 days from the call or message timestamp.
The hourly `ops.communications.expiry` job deletes expired rows, including handled message
metadata, while the server runs. Operator audit entries follow the existing audit retention policy.

### Digital marketing team

Open **Ops → AI Workspace → My AI team → Marketing team**, or ask “Show the content calendar”. Only the owner can use the calendar while internal assistants are enabled. The calendar works independently of the Sales check and Meta. It covers this week and the next three weeks, plus the last four for review. Monday in India starts a new campaign. Each product has two alternating topics. Copy uses fixed CLOR product information and fictional examples. No external model, customer details or ad budget are required.

1. Choose the campaign week. The first suggested item uses the previous campaign for that product, prioritising linked accounts, upcoming demos and then enquiries. Paid search is excluded from this suggestion. With no results, start on LinkedIn.
2. Review the search article, landing page, LinkedIn post, checklist graphic, video script, opt-in email, paid search brief and community replies. Dates are editorial suggestions. Edit copy and save it before approval. Use public information only. Edits to a caption leave the artwork unchanged.
3. **Approve for manual use** releases the copy and any PNG for manual export. A separate operator action is needed outside CLOR to distribute anything. **I shared this manually** records that report only. **Return to draft** allows a fresh edit. The server checks the owner's step-up, assistant switch, template version and previous revision. A changed template requires a new review. Decisions are stored per week and source in platform settings. Audit entries omit the text.
4. Review enquiries, upcoming demos and linked accounts by opening each item. CLOR attributes the first tagged visit in a tab to the submitted enquiry. These are not clicks, paid conversions or revenue. Review sales enquiries to follow up. A record of manual sharing does not increase the result counts.

The calendar is generated when opened. There is no automatic publishing, recipient selection, live keyword research, ad buying or platform impressions feed.

#### Private content suggestions and handoff

The calendar always has a reviewed baseline. With the private model or a local model configured, each scheduled Sales check can prepare one alternative opening for this week or the next three. The default hook asks about a workflow. With three or more enquiries but no linked account for the previous product campaign, the suggested angle asks about friction instead. This is a planning heuristic. The model sees only fixed topic and angle identifiers. Rebuild the private worker with the API change to support this request. If the worker is absent, the calendar still works.

An owner can try an alternative in the editor without changing saved material. Edited copy must be saved and reviewed separately. The research references were checked on 2 January 2027 and do not imply current rankings, search volumes or feature comparisons. They are separate from the model and export. Recheck references before making a public comparison.

Approved articles and landing pages have local HTML previews with indexing disabled. Email drafts have no recipients and require a verified opt-in list, sender and unsubscribe mechanism before external use. Other channels offer text files and the design item offers a PNG. CLOR never submits the downloaded files or changes the state to shared on download.

**Check Google Calendar access** under the demo schedule uses an owner step-up. The API requests only the access role for the configured calendar, even on an empty day. It never writes an event. The separate compare and review process is still required to sync a demo.
