# Admin Centre, Ops and Console completion record

The goal stays open until each workflow works for the intended role and there is evidence for the release in use. Track implementation, a local check, review, release and signed-in verification separately. A passing build only establishes that the code builds.

## Inventory

Source inventory at 8a650c6e on 28 December 2026 UTC. The 92 entries (16 Console, 48 Ops and 28 Admin Centre) include secondary screens and tabs. Visibility depends on role. Keep the route lists aligned with console/web/src/App.jsx, packages/ops/opsRoutes.jsx and apps/admin/manifest.jsx. An inventory entry means a route exists.

| Portal | Areas to exercise |
| --- | --- |
| Console | Daily overview, Platform control, Notifications, Monitoring & fixes, Explore, Integrations, Agent skills, Knowledge base, Releases, Pull requests, Audit log, Members, Your sign-in, Overview, Change timeline, Release health. Also check sign-in, authenticator setup and code entry. |
| Ops | Overview, My work, Workflows, Insights, Accounts, Companies, Users, Subscriptions, Renewals, Tickets, Saved replies, Trials, Demo requests, Demo pricing, Explore links, Platform checks, Background jobs, Plugins and integrations, Broken connections, Access refused, AI Workspace, Feature switches, Alerts, Status page, Announcements, Email addresses, Email templates, Email log, Text messages, Staff audit log, Access requests, Approvals, Data breaches, Staff and roles, Pricing, Custom plans, Offers, Invoices, Proformas, TDS certificates, Vendor documents, Payments, Subscription credits, Tax, Invoice settings, App catalogue, Sample company, Forms on clor.in. |
| Admin Centre | Home, Company activity, Inbox, Support, Companies, Branches, Company setups, Company profile, Apps, Integrations, Automations, Email notifications, Members, Roles, Outside access, Invitations, Permissions, Support access, Plan & seats, Usage, Invoices, Single sign-on, Sign-in rules, Audit log, Keys & tokens, Account settings, Data & closing, Close company. |

### AI Workspace checks

- [x] **Local owner and Viewer walkthrough after #779.** At five widths, Support had no settings control, the client and Support were denied by the service, and the retired company route was absent. In a disposable account the Ops owner could save verified test consent once with limits of 7 per day and 2 per ticket. Reopening preserved both and left the global pause intact. Console explained consent without reading a ticket. The service rejected a status check on a changed draft.
- [ ] With a practice company, verify [staff-only settings](../platform/AI-WORKSPACE.md) and daily limits in Ops → Customers → Accounts → Overview → Support draft settings. Verify the company’s consent before any change. Compare with the global Support reply assistant. Confirm that client administrators cannot open settings and only the Ops owner can edit them. Use separate test tickets for off, paused, expired and daily limit states. Verify that selecting a draft leaves the public conversation unchanged until a person sends a reply.
- [ ] In Console, try “Suggest reply missing” and “Customer success” as a Viewer. Explain who can act, prepare a private note without sending it and confirm the next check. Verify that a reported charge or exposure of another company’s records takes priority.
- [ ] In Ops, check the Customer success lists as Sales and Support. Verify that a refused trial is absent before pagination and still visible in Accounts. Confirm the next step with the existing owner before recording a follow-up. Repeat with internal assistants disabled.

## Blueprint and review audit, 27 December 2026 UTC

The 12 journeys in the portal blueprint map to the checks below. First-shift usability is a separate acceptance condition. The numbers identify the original reviews, including work integrated in the combined release. A review number alone does not prove a workflow passed.

| Journey | Review references | Repeatable exercise |
| --- | --- | --- |
| Work due today | #658, #690, #691, #697, #700 | [Ownership, queues and overdue work](../qa/ops-workload.md), [competing plans and completed replies](../qa/ops-workload.md#complete-a-reply-without-losing-the-next-promise) |
| Demo to subscription | #659, #662, #663, #684, #687, #693, #707, #729 | [Free trial and demo](../qa/ops-demo-to-trial.md), [quote handoff](../qa/trial-quote-handoff.md), [expired offers](../qa/ops-quote-recheck.md) |
| Client onboarding | #661, #679, #681, #694, #699, #703 | Resume setup after a change of owner and confirm a first record in each subscribed app. |
| Support to resolution | #664, #682, #696, #700, #701, #704 | [Resolution across portals](../qa/support-resolution.md) and [private screenshots](../qa/support-screenshot.md) |
| Sync and recovery | #665, #705 | [Disconnected devices, queues and replay](../qa/sync-recovery.md) |
| Release verification | #666, #686, #698, #730 | [Versions, owner decisions and signed-in checks](../qa/console-release-evidence.md) |
| People and permissions | #668, #697, #699 | [Client access changes](../qa/admin-access-changes.md) |
| Imports and exports | #669, #685, #702 | [Batch recovery](../qa/admin-batch-imports.md) and [filtered exports](../qa/ops-filtered-exports.md) |
| Invoice to payment | #670, #706 | [Payment review](../qa/ops-payment-review.md) and the linked client support request |
| Renewals and follow-up | #671, #688, #690 | [Charge and follow-up](../qa/renewal-follow-up.md) |
| Automation rules | #672, #673 | [Staff alerts](../qa/staff-alert-automations.md), custom scope, pause, retry and opt-outs |
| Reports and saved views | #674, #675, #676, #677, #678, #684 | [Branch activity](../qa/admin-audit-reports.md), [saved views](../qa/ops-demo-views.md), [source records](../qa/ops-insight-records.md), [Console activity](../qa/console-activity-review.md) |
| First shift | #660, #680, #683, #689, #692, #695, #701, #704 | [First-time operator](../qa/console-first-shift.md), followed by an observed shift with keyboard and screen reader |

- **Review history.** The 49 open portal reviews from #658 through #707 exclude dependency review #667. For the 73 distinct non-merge commits since dbdb268c, 46 match a stable patch ID in #708. Of the other 27 with matching subjects, 11 have identical added and removed lines by file and 16 have edits from integration. The reviewed head a36f12bf and squash d5f055fc have the same Git tree. Keep the individual reviews open for disposition. Do not merge the stack again. GitHub reports conflicts on #619 for Books invoice checks in Console. Review #711 separately for subscription and Ops changes alongside its Books tax work.
- **Production.** #729 reached the shared service and platform at 19a93132. See #731, [AWS](https://github.com/Clor-applications/clor-platform/actions/runs/51993293932) and [web review](https://github.com/Clor-applications/clor-platform/actions/runs/52106679316). Ops Overview, Demo requests and Explore links were opened as an Owner. Filtering and clearing closed states worked. No eligible records were available for a conversion or resend. Admin Centre still needs a signed-in walkthrough.
- **Console.** #730 merged at e625c273 and [checks passed](https://github.com/Clor-applications/clor-platform/actions/runs/52129356192). Console has a separate service and Pages project. Verify the membership migration, service and web version in order before hosted tests. The last observed Pages version was af552f6.
- **Local follow-up.** Daily overview and the private shift note now distinguish an unknown version, unconfirmed publication, partial rollout and outstanding tests. Verify these messages with a Viewer after review and release. No changes to production access or customer data are needed for the local exercise.

### Verification of the follow-up

- [x] 443 Console web tests across 16 files and 938 Admin Centre and Ops web tests across 90 files passed. The Console build, separation from the customer bundle and lint on changed JavaScript passed.
- [x] 206 service tests across 19 files passed on disposable local PostgreSQL. Coverage included Ops quote and demo scheduling, grant approvals, ownership and ticket handover, renewal, invitations, branch report delivery, access changes, support, setup, automation, billing reminders and connector queues. Provider delivery and TallyPrime replay remain open.
- [x] In the built local Console, a simulated Viewer saw the warning with zero of five matching apps. Enter moved focus to **What customers can use**. The handover withheld the note when the service omitted the preview flag. With complete responses it included the pending apps and omitted excluded destinations. No horizontal page overflow at 320, 390 or 1440 pixels on Daily overview, the expanded handover or Releases.
- [x] The partial release warning and inventory merged in #732 at b8d9b5d5.
- [ ] Publish the Console follow-up. Verify both Console versions, sign in as authorised staff and repeat the exercise against real status. Use a test environment for deliberate faults.

### Portal checks on 27 December 2026 UTC

- [x] **Console #733.** Tested role-specific help, account confirmation and recovery in 461 local tests. Local browser checks covered all 16 Owner routes and the 15 routes each for Viewer and Engineer at 320, 390 and 1440 pixels using simulated responses. Repeat the [first shift](../qa/console-first-shift.md) with a new operator and assistive technology.
- [x] **Ops #734.** Tested refusal, account mismatch, rechecking permissions and preserving drafts during a temporary outage. Local results include 945 Admin Centre and Ops tests, 26 service tests and a simulated browser exercise at the same three widths. Repeat [workload handover](../qa/ops-workload.md) with approved staff.
- [x] **Admin Centre.** Added the [account sign-in report checks](../qa/admin-audit-reports.md). On a separate branch, 943 Admin Centre and Ops tests passed, including clearing Usage on a company or viewer change. The 16 security tests covered India midnight, more than 200 events, repeated members and permission denials. A fresh platform migration matched the schema. Both charts exposed accessible tables and keyboard values in the local browser. Moving the clipping boundary outside the table removed 26 pixels of page overflow at 320 pixels. Also checked 390 and 1440 pixels.
- [ ] **Hosted verification.** Record GitHub results and the release versions separately. Verify the platform service and database before the customer web release. Console requires its own service, membership migration and web publication. No local exercise establishes production behaviour or closes a journey below.

### Ops account review, 28 December 2026 UTC

- [x] Locally reproduced a suspended subscription inflating the Overview count. Verified the account lists, trial preview, completed India dates, trial contact choice and retry with disposable records and simulated screens.
- [ ] Run the [weekly onboarding and daily trial checks](../qa/ops-overview-accounts.md) with authorised staff after publishing the service and then the platform web app. Observe a new operator explaining who needs help before acting.

### Combined portal review, 28 December 2026 UTC

The integrated review on top of bea4460c includes #752 through #771 and #775 through #777. The proposals overlap. Review the combined behaviour before choosing what to merge. The additional setup check is in 47f9c0b0. [Review #778](https://github.com/Clor-applications/clor-platform/pull/778) now includes #780, #781 and #782 on 8a650c6e. Review invitation delivery, payment evidence and the reminder schedule together. Do not apply those changes twice.

| Decision | Who and when | What to check before acting |
| --- | --- | --- |
| Does a finished setup need an answer? | Assigned account administrator, daily during setup | [Read the matching reply](../qa/setup-responsibility.md#completed-checks-with-an-outstanding-reply), check the task and mark it solved only when it works. |
| Is a quiet queue trustworthy? | Sales or Support lead, at the start of each shift | [Check the last scheduled run](../qa/staff-alert-automations.md) and check the underlying enquiries if the result is late. |
| Can the administrator safely end sign-in? | Client administrator, at every permanent departure | [Confirm the assignments and recipient](../qa/admin-access-changes.md#when-somebody-leaves). If interrupted, check both sign-in and work before deciding whether anything remains. |
| Can the next operator rely on the shift note? | Outgoing Console operator, before handover | [Refresh the decision and ticket list](../qa/console-first-shift.md#hand-over-a-shift) before copying. Keep private customer details out. |

- [x] A local browser opened a reply with five simulated checks complete. With a real local company, Ops reply and database, one save survived a lost response. Escape returned focus. The destination matched the original ticket. A fresh visit after resolution hid the shortcut. The isolated component ran at 320, 390, 768, 1024 and 1440 pixels. At phone widths the full shell uses Home for setup.
- [x] The web suite passed 5,331 tests. The Console service passed 149 tests. The isolated support handover passed. Both services and both front ends built, the web builds stayed separate and the route inventory reported no violations.
- [x] At 268067478 the combined tree passed 5,364 web tests, 127 targeted platform service tests and 149 Console service tests locally. These results precede the departure changes.
- [ ] Check the integrated GitHub results and owner review. Verify the nine platform migrations already on main since fa60063f, snapshot and release controls before switching traffic. Release the server before the platform. Verify Console independently.
- [ ] Repeat the decisions above with approved accounts on the published versions. Check a first-time Console operator and the actual scheduled worker. Keep external messages and payments confined to approved test destinations.

## Acceptance checklist

For every row, verify role restrictions, keyboard and mobile layouts, empty results, loading, unavailable data and recovery. Respect company and branch scope on every read, action and export. Use disposable data for actions with side effects.

- [ ] **Console for a new operator.** A first-time viewer can locate an alert, explain its possible customer impact, identify the owner, prepare a safe handover and check recovery. Every page has plain-language help. Confirm the experience with a non-technical operator.
- [x] **Local incident handover.** [Recheck before copying](../qa/console-first-shift.md#recheck-an-incident-before-copying) covers a second Engineer-linked ticket, privacy, an interrupted read and keyboard recovery. Repeat with a new operator on the released Console.
- [x] **Local shift handover.** [Review a changed shift](../qa/console-first-shift.md#hand-over-a-shift) covers a completed owner decision, an extra ticket, a missing source returning and access loss before copying. A new operator still needs to check this on the hosted Console.
- [ ] **Work due today.** PR #658 covers My work and customer context. Check competing assignments, next action, due time, named handoff and automatic removal on completion.
- [ ] **Trial or guided demo to subscription.** PR #659 covers the two entry paths, matching an existing trial and tracking sign-ups. Carry an agreed dated quote into approval and conversion. Recheck changes, eligibility, quantity, tax and renewal. Two previews consume nothing, a repeated conversion creates one subscription.
- [ ] **Client onboarding.** Resume setup for a two-branch client. A Books-only account skips attendance setup. Repeating a step creates no duplicate invitations. Check the first successful app task.
- [x] **Local client takeover.** Checked the invitation list, stopped and pending delivery, competing starts and replacements, template use and the Accountant role. Checked browser requests and server acceptance separately with a disposable account.
- [ ] **Hosted client takeover.** [Verify the firm and client roles](../qa/setup-app-tasks.md#a-firm-invites-a-client-to-take-ownership) with a controlled mailbox and an existing sign-in. Complete the first real app task and confirm that a first-time Viewer can guide the client without receiving a link.
- [ ] **Support to resolution.** Preserve one client-visible reference across portals. A consented request can be escalated and verified. Two clients can share a service incident without seeing each other. Support approves the customer update. A failed retest keeps the case open.
- [x] **Local Console ticket search.** Verified Viewer lookup beyond the latest 50 records, exact references, separate engineering and customer outcomes, missing links and interrupted checks with test accounts.
- [ ] **Hosted Console ticket search.** Repeat [the Viewer exercise](../qa/support-resolution.md#find-an-engineering-update-by-ticket-number) after service and web deployment. Confirm first-time staff can identify the right incident, find the next update time and check the customer outcome through Support.
- [ ] **Sync and recovery.** Show the last success, pending work and correction path. Confirm that replaying a disconnected batch twice adds no duplicates. Keep Tally replay open until tested in a disposable TallyPrime company.
- [x] **Local attendance review.** With an open company warning and a reader still in contact, check the date in India, open the customer from Broken connections and refresh. Verified the read-only view at 320, 390 and 1440 pixels with sample data. Service tests cover suspended accounts, resolved warnings and company boundaries.
- [ ] **Hosted attendance review.** Support checks open alerts daily and before payroll. Confirm the original warning date in Admin Centre and Ops. Ask the attendance administrator to check the shift and compare the original reader log with the register. Keep discrepancies with Support. Confirm the next eligible check clears the warning. A reader checking in alone cannot establish attendance. Verify the separate Console guide with a first-time operator.
- [x] **Local app updates.** Reproduced a waiting update hidden by a later success. Checked the Admin Centre warning, Ops customer list, limited visibility for unavailable accounts and Viewer guidance during an outage with local data.
- [ ] **Hosted app updates.** Follow the [missing update check](../qa/sync-recovery.md#a-change-is-missing-in-another-app) with test roles and a controlled receiver after the platform and Console releases. Confirm the original change appears once.
- [ ] **Release verification.** Compare target and live evidence for the API, platform including Ops and Admin Centre, standalone Books, Console, website and connectors. Distinguish deliberate exclusions, partial release and unknown status. Require signed-in workflow proof and owner approval where applicable.
- [x] **Local departure review.** Verified changed assignments with the same count, changed companies, a lost response and a failed status check. At five widths the Members screen used a disposable account and the Viewer guide used controlled read-only responses. A fresh check found one completed departure and the earlier session was refused. Interrupting the outer transaction after People committed left sign-in active. The obsolete review failed, the next confirmed save moved zero more items and one departure was recorded. In this pass 1,822 interface tests and 58 service tests passed.
- [x] **Local receiving colleague.** [Check the handover](../qa/admin-access-changes.md#if-clor-refuses-the-receiving-colleague) with a read-only colleague and a different team. Revoking the role in company two stopped the transfer in both companies. A permitted colleague used their own sign-in to update both attendance items. A separate HR desk exercise reached resolution. Console Viewer found the refusal guidance and prepared a private note at five widths.
- [ ] **Hosted departure review.** Verify the receiving colleague can work in each company, including the permissions needed for People. Check a second session, actual directory sync and a first-time Console handover.
- [ ] **People and permissions.** Preview gained and lost rights across roles and branches. Protect the last administrator, reassign open work and check old links, exports and expired invitations.
- [ ] **Imports and exports.** Preview mappings and identify errors by original row. Test 90 valid, 7 invalid and 3 duplicate rows. Fixing 7 yields 97 unique records, replay adds none. Recheck download access and spreadsheet safety.
- [x] **Local file recovery.** [Two tabs and a lost confirmation](../qa/admin-batch-imports.md#two-tabs-and-a-lost-confirmation) covers a real browser CSV round trip, review after a lost response and duplicate-free replay. The service check uses two different administrators and a captured invitation. Members and Branches recheck the whole filtered list before saving a file.
- [ ] **Hosted file review.** Confirm the deployed versions and approved operator permissions. Observe correction, review and export on disposable data. Verify delivery separately with an authorised recipient.
- [ ] **Invoice to payment.** Reconcile receipts and payments. A duplicate event followed by an older failure leaves the invoice settled with one receipt.
- [x] **Local invoice replay.** [Payment follow-up](../qa/ops-payment-review.md#a-failed-attempt-appears-after-payment) covered a signed payment, duplicate success and late failed attempt. One receipt and paid period remained. Rechecking closed the resolved alert. Another test kept four unresolved attempts among 505, including a different account and incomplete data. The read-only account timeline and payments list distinguish attempts from settlement.
- [ ] **Hosted payment check.** Verify the scheduled run, provider evidence, invoice access and a first-time operator handover on the approved versions using controlled accounts and a test provider.
- [ ] **Renewal follow-up.** Explain the next charge and discount expiry. Respect opt-outs and stop reminders after payment, cancellation or refusal.
- [ ] **Automation rules.** Preview scope, delay, actions and exclusions. Verify pause, safe retries, skipped reasons and history including an invitation accepted before its reminder.
- [x] **Local invitation reminders.** [Delivery and follow-up](../qa/workspace-reminder-controls.md#check-invitation-email-delivery) tested at five browser widths with captured email. Five planned, one accepted before posting, four unique notices after replay. Pausing stopped the rule. Read-only Ops refreshed from three issues to two. Console Viewer checked six answers and a private handover.
- [ ] **Hosted invitation check.** Verify the matched releases with approved test accounts, role boundaries and a test inbox. Ask a new operator to handle a missing link and confirm the outcome unaided. Keep posted reminders separate from actual receipt.
- [ ] **Reports and saved views.** Match counts, detail and export for one branch and date range. Show reporting time zone and data freshness. Check delivery and revoked access.
- [x] **Local report delivery.** [Check a changed schedule](../qa/activity-delivery.md#verify-a-changed-schedule-and-a-missing-confirmation). With an administrator and a reader in a disposable company, the 52 results and all 52 exported record IDs matched across two pages. The old and new report had different fields. One write survived a lost confirmation. Running the job twice posted one new notification. A reader could view the report without exporting it. Revocation removed the report and blocked both links. Tested at 320, 390, 768, 1024 and 1440 pixels. The selected accessibility checks covered the report controls at 390 and 1440. The local run passed 1,784 portal web tests and 32 selected service tests.
- [ ] **Hosted report delivery.** After release, observe the 9 am India schedule with approved recipients. Verify the first check date, notification, activity count and any delay in Ops. Ask a new Console operator to explain an unconfirmed older link. Confirm changed access is enforced when opening each link.

### Automatic invoice reminders

- [x] **Invoice reminder review, local.** [Billing checks the proposed days](../qa/renewal-follow-up.md#review-automatic-invoice-reminders-before-changing-them) and original start date. The local browser showed one match then zero after editing, refused another operator’s stale change, checked an interrupted save without repeating it and paused the schedule. A read-only operator could not change it. The Console Viewer found the shared schedule, prioritised a possible charge or privacy incident and prepared a private handover. No external delivery.
- [ ] **Hosted invoice reminder review.** After owner review, publish the service, platform and separate Console update. Repeat the read-only review with approved accounts and a first-time Viewer. Check a scheduled job, retry decisions and actual delivery only in an isolated practice environment with captured mail. Never switch the global production schedule for a test.

### Support handover across the three portals

- [x] **Local engineering handover.** Exercised the Admin Centre and Ops endpoints with disposable PostgreSQL and the Console test service. Two consented tickets shared an incident. A failed client check stayed open while the other client confirmed success. Verified expiry, focus and recovery separately on both interfaces.
- [ ] **Hosted engineering handover.** [Repeat with authorised roles](../qa/support-resolution.md#check-a-handover-before-it-expires) after both releases. Check private delivery, customer responses, the connection between services and an interrupted confirmation.

## Evidence and release boundaries

- Verify the Console service and web build separately from Ops and Admin Centre. Never treat a login page or a public check as an authenticated journey.
- Keep customer notes and credentials out of engineering handovers. A case reference does not grant customer access. Keep release decisions with the designated owner.

### Console operator guidance, 20 December 2026

- [x] **Implemented locally.** Daily overview, in-page instructions for all 16 signed-in screens, searchable definitions, role-specific directions and a copy-only handover. Separate missing information from a confirmed check, practice from current results and a publication record from service health. Read status is private to a member on the current browser.
- [x] **Automated checks.** 76 Console web tests and 96 service tests passed, including the disposable PostgreSQL store. Type check, production build and separation from the customer app passed. Web lint reported seven existing warnings about development refresh and no errors.
- [x] **Local browser.** Built Console with the local sample service in Chrome. Owner opened all 16 signed-in routes. Viewer and Engineer each opened Daily overview, Monitoring, Releases and Platform control. At 320, 390, 768 and 1280 pixels the guide opened by keyboard and no page, main area or guide overflowed sideways. Automated checks for WCAG 2 A, AA and 2.1 AA on the 16 desktop Owner screens with the guide open reported no violations. A human usability and accessibility review remains open.
- [x] **Local incident exercise.** A Viewer copied a practice handover. An Engineer opened the incident, recorded investigation and a proposed fix, and was prevented from closing while the warning was active. The Viewer reopened that incident from the overview. The copied message excluded the engineer’s name and notes. A simulated failed refresh removed the active result and a retry restored it.
- [ ] **Operator walkthrough.** With a first-time Viewer, ask which client tasks might fail, who to contact, which reference to send and how to confirm recovery. Verify the answer against the linked incident and a successful retest by support. Observe keyboard-only and screen-reader use.
- [ ] **Review and release.** Review Console service and web changes together. Roll out the service first, then the web build. The approval request now includes the destinations shown to the owner. Older clients will be asked to refresh when attempting an approval. Check the configured Pages project read permissions and the production record with an authorised account.
- [ ] **Live verification.** Confirm the deployed versions, sign in with approved staff accounts, check read-only journeys and compare actual service and site versions. Do not create an incident, change access or approve a release to test the screen in production.

### First sign-in and staff access, 21 December 2026 UTC

- [x] The sign-in page explains which enabled account to use. A new operator can choose the invitation code directly, add the authenticator on the same phone or scan from a second device, and leave setup if they picked the wrong account. The code prompt shows the remaining wait after repeated failures. A failed sign-out hides account details and offers a retry.
- [x] Members supports search and refresh. An owner sees whether phone setup is complete, sees the current and proposed permissions together and gets identity checks before resetting a password or authenticator. Access changes are unavailable after a failed refresh until the list loads again.
- [x] Passed 87 Console web tests and 96 service tests, including the disposable PostgreSQL store. Type checks, web build and customer bundle separation passed. Lint on touched web files reported six existing development refresh warnings and no errors.
- [x] Chrome with two disposable accounts. An owner invited a Viewer, cancelled a role change, refreshed the filtered list after setup and reset the authenticator. The Viewer set up a replacement phone and reached Daily overview. Members was hidden and the service rejected the Viewer before and after recovery. Also checked interrupted sign-out, retry, a refused reused code and a fresh code. No sideways page scrolling at 320, 390, 768 or 1280 pixels across 14 screen states. Automated accessibility checks at 390 and 1280 found no violations on those states.
- [ ] Observe a first-time staff member using their own approved phone app. Check the real identity providers, approved recovery procedure and signed-in roles after owner review and release. The local sign-in used passwords and test phone codes. No production access was changed.
