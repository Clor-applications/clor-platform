# Admin Centre, Ops and Console completion record

The goal stays open until each workflow works for the intended role and there is evidence for the release in use. Track implementation, a local check, review, release and signed-in verification separately. A passing build only establishes that the code builds.

## Inventory

Source baseline dbdb268c. Keep the route lists aligned with console/web/src/App.jsx, packages/ops/opsRoutes.jsx and apps/admin/manifest.jsx. An inventory entry means a route exists.

| Portal | Areas to exercise |
| --- | --- |
| Console | Home, Platform control, Notifications, Explore, Monitoring & fixes, Integrations, Agent skills, Knowledge base, Releases, Pull requests, Audit log, Members, Your sign-in, Overview, Change timeline, Release health. Also sign-in, authenticator setup and code entry. |
| Ops | Home, Workflows, Insights, Customers, Companies, Users, Subscriptions, Tickets, Saved replies, Trials, Demo requests, Demo pricing, Explore links, Platform checks, Background jobs, Plugins and integrations, Broken connections, Access refused, Feature switches, Alerts, Status page, Announcements, Email addresses, Email templates, Email log, Text messages, Staff audit log, Access requests, Approvals, Data breaches, Staff and roles, Pricing, Custom plans, Offers, Invoices, Proformas, TDS certificates, Vendor documents, Payments, Subscription credits, Tax, Invoice settings, Catalogue, Sample data and Forms. |
| Admin Centre | Home, Inbox, Support, Companies, Branches, Company setups, Company profile, Apps, Integrations, Automations, Email notifications, Members, Roles, Outside access, Invitations, Permissions, Support access, Billing, Usage, Invoices, Single sign-on, Sign-in rules, Audit log, Company activity, Keys & tokens, Account settings, Data & closing and Close company. |

## Acceptance checklist

For every row, verify role restrictions, keyboard and mobile layouts, empty results, loading, unavailable data and recovery. Respect company and branch scope on every read, action and export. Use disposable data for actions with side effects.

- [ ] **Console for a new operator.** A first-time viewer can locate an alert, explain its possible customer impact, identify the owner, prepare a safe handover and check recovery. Every page has plain-language help. Confirm the experience with a non-technical operator.
- [ ] **Work due today.** PR #658 covers My work and customer context. Check competing assignments, next action, due time, named handoff and automatic removal on completion.
- [ ] **Trial or guided demo to subscription.** PR #659 covers the two entry paths, matching an existing trial and tracking sign-ups. Carry an agreed dated quote into approval and conversion. Recheck changes, eligibility, quantity, tax and renewal. Two previews consume nothing, a repeated conversion creates one subscription.
- [ ] **Client onboarding.** Resume setup for a two-branch client. A Books-only account skips attendance setup. Repeating a step creates no duplicate invitations. Check the first successful app task.
- [ ] **Support to resolution.** Preserve one client-visible reference across portals. A consented request can be escalated and verified. Two clients can share a service incident without seeing each other. Support approves the customer update. A failed retest keeps the case open.
- [ ] **Sync and recovery.** Show the last success, pending work and correction path. Confirm that replaying a disconnected batch twice adds no duplicates. Keep Tally replay open until tested in a disposable TallyPrime company.
- [ ] **Release verification.** Compare target and live evidence for the API, platform including Ops and Admin Centre, standalone Books, Console, website and connectors. Distinguish deliberate exclusions, partial release and unknown status. Require signed-in workflow proof and owner approval where applicable.
- [ ] **People and permissions.** Preview gained and lost rights across roles and branches. Protect the last administrator, reassign open work and check old links, exports and expired invitations.
- [ ] **Imports and exports.** Preview mappings and identify errors by original row. Test 90 valid, 7 invalid and 3 duplicate rows. Fixing 7 yields 97 unique records, replay adds none. Recheck download access and spreadsheet safety.
- [ ] **Invoice to payment.** Reconcile receipts and payments. A duplicate event followed by an older failure leaves the invoice settled with one receipt.
- [ ] **Renewal follow-up.** Explain the next charge and discount expiry. Respect opt-outs and stop reminders after payment, cancellation or refusal.
- [ ] **Automation rules.** Preview scope, delay, actions and exclusions. Verify pause, safe retries, skipped reasons and history including an invitation accepted before its reminder.
- [ ] **Reports and saved views.** Match counts, detail and export for one branch and date range. Show reporting time zone and data freshness. Check delivery and revoked access.

## Evidence and release boundaries

- PRs #658 and #659 are separate reviews. Recheck their merge state before integration. The earlier platform release dbdb268c does not contain either change.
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
