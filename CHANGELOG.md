# Changelog

All notable changes to this project will be documented in this file.

## rel-a2db8ab - 2027-01-02

API revision `aws:a2db8ab`. Previous release `rel-109663a` (roll back there).

- #846 Books POS: link customer ledgers, payments and stock to location checkout
- #847 Release record: rel-109663a

## rel-109663a - 2027-01-02

API revision `aws:109663a`. Previous release `rel-f163fda` (roll back there).

- #845 Align employee portal sign-in and module visibility with assigned access
- #844 Release record: rel-f163fda

## rel-f163fda - 2027-01-02

API revision `aws:f163fda`. This release retired legacy biometric data. Keep pre-consent workers stopped and roll forward with a compatible build if recovery is needed. Follow the [privacy recovery procedure](docs/compliance/DPDP_AUDIT_2.md).

- #843 Integrate CLOR privacy, sessions, recovery and firm signup
- #836 Protect employee and platform sessions and enforce API database limits
- #835 Audit 2 · Enforce employee privacy, preservation and breach delivery controls
- #841 Add the owner-reviewed marketing calendar and demo calendar checks to CLOR Ops
- #842 Release record: rel-e132dd2

## rel-e132dd2 - 2027-01-02

API revision `aws:e132dd2`. Previous release `rel-5848436` (roll back there).

- #838 Honor client-specific Books statement permissions for accountants

## rel-713592a - 2027-01-01

API revision `aws:713592a`. Previous release `rel-bc2ca13` (roll back there).

- #831 Limit duplicate invoice reads to one match per uploaded group
- #829 Read the leave year of the previous workday in the portal half-day test
- #828 Keep invoice imports whole, page inventory and handle busy payment series
- #825 Connect Ops business chat, reviewed demo calendar sync and private inference
- #827 Keep inventory test dates stable across the new year
- #824 Speed up Admin Centre, Payroll, People and Attendance home screens
- #823 Reduce signed-in dashboard downloads and duplicate Ops requests
- #822 Reduce platform startup downloads and duplicate company reads
- #821 Launch active Admin Centre apps from the full card and reduce sign-in requests

## rel-a03cd7f - 2026-12-31

API revision `aws:a03cd7f`. Previous release `rel-6fc2dcf` (roll back there).

- #817 Keep the started-leave test inside one leave year and require approval
- #816 Keep Books as the destination after shared password recovery
- #815 Connect Books reminders to company automation settings
- #814 Use saved AI wording for staff Ops priorities and draft replies

## rel-db40627 - 2026-12-30

API revision `aws:db40627`. Previous release `rel-8905779` (roll back there).

- #811 Books transaction, approval, inventory and ledger fixes with the platform API

## rel-fa60063 - 2026-12-28

API revision `aws:fa60063`. Previous release `rel-19a9313` (roll back there).

[Server release](https://github.com/Clor-applications/clor-platform/actions/runs/52158541533) · [Full test run](https://github.com/Clor-applications/clor-platform/actions/runs/52148741066). AWS verified the release backup, applied the accounting and platform migrations, and switched the API to `fa60063`. The public readiness check passed for accounting, payroll, people and platform.

- #735 Admin Centre sign-in totals cover the full account history within the selected India dates.
- #736 Concurrent manual and spreadsheet saves cannot create two branches with the same code.
- #738 Payment emails recheck the invoice and recipient before delivery. Staff cannot send a second request while a retry is scheduled or in progress.
- #711 Updated GST returns, e-invoice registration and subscription standing.

## Platform web update - 2026-12-28

[Approved web build](https://github.com/Clor-applications/clor-platform/actions/runs/52159951187) `fa60063f`. Previous platform web revision `19a93132`.

- #734 Ops clears the previous workspace after staff access changes.
- #735 and #737 Admin Centre shows complete sign-in trends, uses India dates for invoice search and keeps keyboard focus on the setup confirmation.
- #738 Ops helps staff check payment email history before retrying.

At 20:28 UTC on 27 December, Admin Centre, Ops, People, Payroll and Attendance served the approved release identifier and matching entry script. Cloudflare Pages deployment `8276cc7d` and app.clor.in Worker version `3a525b3f-ef18-4e57-9ea4-5b3d06e7f797` served the shared build. Signed-in checks remain separate. Standalone Books stayed on `7f8ae89e` and the website on `d7153fd5`. Console has its own release.

## Platform web update - 2026-12-27

Web revision `19a93132`. Previous platform web revision `06695005`.
[Web approval](https://github.com/Clor-applications/clor-platform/actions/runs/52106679316). Standalone Books stayed on `7f8ae89e`.

- #729 Demo requests and Explore links now hide trial and resend actions for enquiries marked **Not a fit**. To reopen one, change its status and save. Staff can still end access on an existing link.

## rel-19a9313 - 2026-12-27

API revision `aws:19a9313`. Previous release `rel-1a1803d` (roll back there).

[Server release](https://github.com/Clor-applications/clor-platform/actions/runs/51993293932).

- #729 Ops now blocks trial setup and Explore link resends for demo requests marked **Not a fit**, even if a staff member opened the form before the request was closed. Existing links keep their original expiry.

## Platform web update - 2026-12-26

Web revision `06695005`. Previous platform web revision `9ed8ab32`.
[Web approval](https://github.com/Clor-applications/clor-platform/actions/runs/51969640086). Standalone Books stayed on its existing version.

- #726 People Home requests fewer records. It shows upcoming work anniversaries without downloading the full employee list.
- #727 After an interrupted quote save or subscription change, Ops moves keyboard focus to the button that checks the result. Checking the result does not repeat the original change.

## rel-1a1803d - 2026-12-26

API revision `aws:1a1803d`. Previous release `rel-953aaff` (roll back there).
[Server release](https://github.com/Clor-applications/clor-platform/actions/runs/51932028558).

- #726 The People overview includes upcoming anniversaries. Repeated permission and plan checks within one read request share their results.

## Platform layout update - 2026-12-26

Web revision `9ed8ab32`. Previous platform web revision `c54406fc`.
[Web approval](https://github.com/Clor-applications/clor-platform/actions/runs/51912724118).

- #724 Admin Centre, People, Payroll, Attendance and Ops use the same page layout and omit repeated captions. Standalone Books stayed on its existing version.

## rel-953aaff - 2026-12-26

API revision `aws:953aaff`. Previous release `rel-c54406f` (roll back there).

- #723 Let the sample company's build approve its own pay run
- #722 Release record: rel-c54406f

## rel-c54406f - 2026-12-26

API revision `aws:c54406f`. Previous release `rel-c7c6764` (roll back there).

- #721 Open People links for joiners and candidates on the API's address
- #720 Record the move to the faster API server
- #719 Read the live release past the blank line AWS adds
- #718 Keep the AWS label when moving the API server
- #717 Prepare the move to a faster API server
- #716 Release record: rel-c7c6764

## rel-c7c6764 - 2026-12-25

API revision `aws:c7c6764`. Previous release `rel-f1b68e5` (roll back there).

- #715 Let Ops switch the Compliance add-on on for a customer
- #714 Release record: rel-f1b68e5

## rel-f1b68e5 - 2026-12-25

API revision `aws:f1b68e5`. Previous release `rel-d7153fd` (roll back there).

- #713 Record filed GST returns with proof in the Compliance add-on
- #712 Stop Books redrawing itself when an update changed nothing

## rel-c5f4968 - 2026-12-09

API revision `aws:c5f4968`. Previous release `rel-d81ea87` (roll back there).

- #639 Analytics plugin: Workforce screen
- #638 Release record: rel-d81ea87

## rel-d81ea87 - 2026-12-09

API revision `aws:d81ea87`. Previous release `rel-c014690` (roll back there).

- #637 Compliance plugin: period locks with a second approver
- #636 Plugins step 2: platform event bus
- #635 Release record: rel-c014690
- #633 Release record: rel-52aa141

## rel-c014690 - 2026-12-08

API revision `aws:c014690`. Previous release `rel-52aa141` (roll back there).

- #629 Build Ops workflows and subscription credits
- #633 Release record: rel-52aa141

## rel-52aa141 - 2026-12-08

API revision `aws:52aa141`. Previous release `rel-0d99543` (roll back there).

- #632 Plugins step 1: entitlement and host slots
- #631 Plugins platform plan: entitlement, UI slots and event bus
- #630 Name a real rollback target at the end of an AWS release
- #628 Add diagram and scientific agent skills to Console
- #626 Release record: rel-7adea35

## rel-7adea35 - 2026-12-08

API revision `aws:7adea35`. Previous release `rel-a210fb3` (roll back there).

- #621 Start a company from the sample or a saved setup
- #624 Release record: rel-a210fb3

## rel-a210fb3 - 2026-12-08

API revision `aws:a210fb3`. Previous release `rel-478e0c7` (roll back there).

- #623 Books page layout on People, Payroll, Attendance, Admin centre and Ops

## rel-ac665fa - 2026-12-07

clor.in only: the API and the web app were not released and stay on `rel-da7a00e`. Previous release `rel-da7a00e` (roll the website back from the Cloudflare Pages project `clor`).

- #613 clor.in: futuristic site with moving, coloured section stories
- #612 Add Console request lookup and platform knowledge base
- #609 Release Console platform controls, visual Explore, and cloud incidents
- #597 Add Explore and Monitoring & fixes to CLOR Console
- #606 Release record: rel-da7a00e

## rel-da7a00e - 2026-12-06

API revision `aws:da7a00e`. Previous release `rel-a7308b7` (roll back there).

- #605 Remove 32 unused pictures from the clor.in website
- #601 Use the shared date and count helpers in sixteen server files
- #604 Release record: rel-a7308b7

## rel-a7308b7 - 2026-12-06

API revision `aws:a7308b7`. Previous release `rel-ae5cf78` (roll back there).

- #600 Remove unused packages, dead files and committed screenshots
- #599 Fix the empty Customers page in Books
- #598 Merge Books-only list and report design release
- #596 Align Books Home, navbar menus and browser branding
- #595 Use the Books analytics artwork and fix the app switcher
- #593 Enlarge the People Home HR illustration
- #592 Use the Admin Centre vector style on Books Home
- #591 Refresh the Books Home welcome card
- #590 Restore the original accountant illustration on Books sign-in
- #589 Use the Books icon family across platform navigation
- #588 Display assigned organisation and user codes in Books
- #587 Release record for rel-ae5cf78

## rel-ae5cf78 - 2026-12-05

API revision `aws:ae5cf78`. Previous release `rel-96a745d` (roll back there).

- #585 Connect product signup and align Books with the shared app header
- #584 Use the approved logos across CLOR apps
- #582 Prepare protected Books and platform frontend publication
- #581 Open Books on books.clor.in
- #570 Keep the standalone Books release in main
- #569 Add an API-only option to the protected production release
- #568 Make admin two-factor enforcement opt-in for new companies
- #566 Books: open ledger details from Chart of Accounts
- #561 Add interactive 3D and workflow motion to the CLOR website

## rel-18559ae - 2026-11-30

API revision `aws:18559ae`. Previous release `rel-afcbc79` (roll back there).

- #498 Integrate Books PostgreSQL backend and document workflows

## rel-e2bbc92 - 2026-11-24

API revision `aws:e2bbc92`. Previous release `rel-ad81ab7` (roll back there).

- #453 Release script: server command label within AWS's 100 characters
- #452 AWS alerts: e-mail when the server or the database is in trouble
- #451 Employee record: detail values no longer break over three lines
- #450 Employees: filters in force above the list; optional Work email column
- #448 People Home: your own leave, with Ask for leave
- #449 clor.in: pale blue and navy look with Switzer, orange kept as the accent
- #446 DESIGN.md: reference products for People pages
- #447 Engineering Console reads AWS and runs on the AWS server
- #445 Release and roll back from GitHub's machines, on AWS
- #444 Ops: Look up a request ID opens the API's logs on AWS
- #442 AWS: server and database setup, release script, cutover steps
- #441 Release record: rel-ad81ab7

## rel-ad81ab7 - 2026-11-23

API revision `clor-api-00164-6w4`. Previous release `rel-a7d05b9` (roll back there).

- #440 API: faster pages - bigger DB pools, job timers take turns
- #438 Release record: rel-a7d05b9
- #436 Release record: rel-1aaf520

## rel-a7d05b9 - 2026-11-23

API revision `clor-api-00162-dt9`. Previous release `rel-1aaf520` (roll back there).

- #437 Admin center and Ops Homes: big figure and ledger, rings, sign-ups switch

## rel-1aaf520 - 2026-11-22

API revision `clor-api-00161-hc9`. Previous release `rel-b9ee2e0` (roll back there).

- #435 Homes without the four tiles: ledger, day timeline, teams heat table, ring, four views

## rel-b9ee2e0 - 2026-11-22

API revision `clor-api-00160-wfv`. Previous release `rel-c49f0ba` (roll back there).

- #434 People Home: tiles with charts, arrivals, day feed, decide in place
- #433 Reels notes: keep tinted Home tiles
- #432 Fields get a 3:1 edge: --border-input #949494
- #431 One shared file field: reacting drop zone, file row, retry, stray-drop guard
- #430 Phones get 44px controls and 16px field text everywhere; UX reel notes
- #429 Long dropdowns get a search box (SelectField)
- #428 Admin center and Ops busy buttons use the shared Button; add audit doc
- #427 Busy buttons use the shared Button
- #426 Money always shows two decimals; phone calendar labels; Ops confirm waits while saving
- #425 Release record: rel-c49f0ba

## rel-c49f0ba - 2026-11-21

API revision `clor-api-00159-6j6`. Previous release `rel-2c1ac84` (roll back there).

- #424 Ops: a short payment closes an invoice only when CLOR agreed to take less
- #423 Same light accents on every app's Home
- #422 Release record: rel-2c1ac84

## rel-2c1ac84 - 2026-11-21

API revision `clor-api-00158-smj`. Previous release `rel-86f69a7` (roll back there).

- #420 One look: logo #FF5400, Ops forest, clor.in on Figtree, shared Home accents
- #418 Attendance: fix the 21 Nov audit findings
- #421 Fix shared UI audit findings: layers, focus, forms, motion, type and colour
- #417 Ops console: confirms that state the consequence, unsaved guards, retry on failed loads
- #416 Payroll: guard money actions, show failed loads, calm the screens
- #415 Fix the People audit findings (calm register)
- #414 clor.in: hash links, form safety, pricing settle, calmer motion (audit batch 6)
- #413 Admin center: audit fixes for busy states, failed loads, lost edits and motion
- #410 Admin center Home: light accents, text-link actions; GSTIN on sign-up company form
- #412 Polish pages across Admin center, Ops, Console, People, Attendance, Payroll and clor.in
- #411 UI polish across the platform, Books left as it is
- #409 Release record: rel-86f69a7
- #402 Ops Home queue: filter by whose work it is (All, Mine, Customers, Money, Support, Platform)

## rel-86f69a7 - 2026-11-20

API revision `clor-api-00157-8xt`. Previous release `rel-81c14c0` (roll back there).

- #400 Ops Home queue: take a row ("Mine") or put it away until tomorrow ("Not today")
- #408 Release record: rel-81c14c0
- #351 Release record: rel-f5a3c97
- #337 Release record: rel-f16a2ae
- #313 Release record: rel-61e7a5a

## rel-81c14c0 - 2026-11-20

API revision `clor-api-00156-c7f`. Previous release `rel-4f8ddd8` (roll back there).

- #401 Ops: a list of every customer's broken connections
- #407 copy: "needs your action" in the bell, People Home and Admin center Home
- #405 clor.in home: a proof strip after the hero and a problem section
- #406 Release record: rel-4f8ddd8

## rel-4f8ddd8 - 2026-11-20

API revision `clor-api-00155-cfk`. Previous release `rel-9788cb0` (roll back there).

- #404 feat: rename Workspace to Admin center
- #403 feat(admin): Home organised like an admin center
- #399 Release record: rel-9788cb0
- #398 style(design): clean-up after the design audit (P3)

## rel-9788cb0 - 2026-11-20

API revision `clor-api-00154-9qg`. Previous release `rel-b1417a9` (roll back there).

- #397 Design audit step 5d: Ops confirmations as dialogs
- #396 Design audit step 5c: control heights, a payslips total, one primary, ink charts
- #394 Design audit step 5b: lists on the page ground, forms without boxes
- #395 Release record: rel-b1417a9
- #389 Workspace: a member's access in words, and what to hand over before they leave
- #388 Workspace: two more automations (accountant access ending, people not signing in)
- #393 Design audit step 5a: every size on the six-step type scale

## rel-b1417a9 - 2026-11-20

API revision `clor-api-00153-q8l`. Previous release `rel-4f4ccdc` (roll back there).

- #383 Ops: incidents say who handles them and which customers they hit
- #392 Design audit step 4: two-line phone rows for wide tables
- #391 Release record: rel-4f4ccdc
- #390 Design audit step 3: Workspace Home and employee portal on the calm register
- #386 Design audit step 2: count lines instead of tiles, tags only on exception rows

## rel-4f4ccdc - 2026-11-20

API revision `clor-api-00152-7wr`. Previous release `rel-9cfa52c` (roll back there).

- #387 Workspace search finds invoices by number and invitations by address
- #384 Design audit PR D: shared approval buttons, filter chip, form part, total row, count line
- #385 Workspace: Usage page (seats per app, people not signing in, each company)
- #381 Ops: how each customer is doing, with the reasons and the next step
- #382 Design S7/S8: dates in words and money cells (Payroll first)
- #380 Design S6: app colour keeps its four jobs (no washes, white bulk and staff bars)
- #377 Ops Home: quiet paying customers, trials nobody came back to, yesterday in numbers
- #379 Calm register: shared defaults follow DESIGN.md
- #378 Release record: rel-9cfa52c

## rel-9cfa52c - 2026-11-20

API revision `clor-api-00150-ljg`. Previous release `rel-b88dcf3` (roll back there).

- #376 Calm register step 5: two-line rows on phones for wide tables (Payroll lists first)
- #375 e2e: follow the copy audit wording
- #372 Copy audit: plainer words across the platform
- #374 Calm register step 4, batch 5: no tag on a finished row in Workspace lists
- #373 Calm register step 4, batch 4: no tag on a normal row in Attendance lists
- #371 Calm register step 4, batch 3: no tag on a finished row in People lists
- #370 Calm register step 4, batch 2: no tag on a finished row in Payroll lists
- #369 Calm register step 4: status tags on exceptions only (Payroll lists first)
- #368 QA report fixes: Ops denials, home and invoicing; People cut text; Payroll 402
- #367 Money field labels drop the bracketed rupee sign
- #366 Release record: rel-8c45cd2
- #365 Calm register step 3: count line on Workspace lists and People registers
- #364 Release record: rel-b88dcf3

## rel-b88dcf3 - 2026-11-19

API revision `clor-api-00149-rnv`. Previous release `rel-8c45cd2` (roll back there).

- #363 Design audit fixes, plain wording, and the calm register design system (step 1)

## rel-8c45cd2 - 2026-11-19

API revision `clor-api-00148-p7b`. Previous release `rel-0a35d89` (roll back there).

- #362 Cancelling approved leave asks the approver first
- #361 Leave calendar: a row per person across the days, open first
- #360 Money fields show the rupee sign before the amount
- #359 Company details: one page grouped as Identity, Address, Tax numbers and Logo
- #358 Copy beside a number is the word again, not an icon
- #357 CI: end-to-end run starts beside verify and splits across three machines
- #356 Pause the Hindi choice (code kept)
- #355 Pick conflicts resolved: 8px buttons, white fields, flat cards, worded Refresh
- #353 Hindi: password box Show/Hide turns too
- #354 People: last page leftovers from the full sweep
- #352 Release record: rel-0a35d89
- #349 Workspace and People: one look across both apps

## rel-0a35d89 - 2026-11-19

API revision `clor-api-00147-n8w`. Previous release `rel-f5a3c97` (roll back there).

- #350 Payroll: statutory bonus, minimum wages, weekly wages, extra pay run; Hindi employee app

## rel-f5a3c97 - 2026-11-19

API revision `clor-api-00146-dk7`. Previous release `rel-785a0dc` (roll back there).

- #347 Customers add apps themselves: on at once, prorated invoice, renewals carry it
- #348 Release record: rel-785a0dc

## rel-785a0dc - 2026-11-19

API revision `clor-api-00145-twx`. Previous release `rel-644865e` (roll back there).

- #345 Picks rounds 66-67: labour code pay rules, billing documents, breaches, What's new
- #329 Release record: rel-128629a
- #346 Release record: rel-644865e

## rel-644865e - 2026-11-18

API revision `clor-api-00144-zdv`. Previous release `rel-f16a2ae` (roll back there).

- #343 Server picks batches 1-2 and picks rounds 51-65 (one release)
- #342 Picks rounds 56-60: forms, lists, phone app, daily HR and payroll, clear words
- #340 Rounds 46–50 picks (outside Books): documents, approvals, shifts, imports, accessibility and dues
- #338 Rounds 41–45 picks (outside Books): field staff, leave kinds, employee record, staff money, people reports
- #336 Rounds 26–40 picks (outside Books): 15 rounds combined

## rel-f16a2ae - 2026-11-18

API revision `clor-api-00143-x2z`. Previous release `rel-c2ab508` (roll back there).

- #324 Lapsed apps still read, sign-up pause covers the app's own page, export reads in pages
- #323 Books: settlement counts TDS and notes, e-invoice tied to the books, reverse charge sales, TDS/TCS limits
- #335 Round 25 picks: UAN question, registration days left
- #334 Round 24 picks: balance below zero, next employee code, split shifts, Today on a screen
- #333 Round 23 picks: tenure chart, upload limits, half-day sentence
- #332 Release record: rel-c2ab508
- #331 Round 22 picks: joined-and-left chart, Copy link, maternity return date

## rel-c2ab508 - 2026-11-18

API revision `clor-api-00142-gh5`. Previous release `rel-128629a` (roll back there).

- #330 Round 21 picks: week hours bars, Not in yet
- #325 Front-end audit fixes: double-submit guard, full pickers, paise, no dark CSS, gate page, DESIGN.md
- #318 Payroll: ESI cover on the wage rate, late approvals paid, overtime at company rates, PT on one-offs
- #328 Round 20 picks: leave form says which days off count

## rel-128629a - 2026-11-18

API revision `clor-api-00141-vhv`. Previous release `rel-c3389b8` (roll back there).

- #322 Customers add seats themselves: on at once, prorated invoice, 14 days to pay
- #327 Round 19 picks: text size in the name menu
- #326 Round 17 picks: shift card, claim steps
- #321 Round 18 picks: expense limit while typing, approver told on cancel
- #320 Round 16 picks: holiday ticks, punch place pin, Locked tag, asset icons
- #319 Round 15 picks: density switch, frozen name column, Reset
- #316 Round 14 style picks, except Books
- #303 Release record: rel-f374dd4
- #314 Round 13 style picks, except Books
- #315 Release record: rel-c3389b8

## rel-c3389b8 - 2026-11-17

API revision `clor-api-00140-77z`. Previous release `rel-61e7a5a` (roll back there).

- #311 Invoice numbers without gaps, GSTR-3B without drafts, People routes in the employee app need People

## rel-61e7a5a - 2026-11-17

API revision `clor-api-00139-4vc`. Previous release `rel-f374dd4` (roll back there).

- #310 Sign-in codes by text message, beside the authenticator app
- #306 CLOR invoices: email on issue, send again, remind, and an automatic schedule; Members sign-in column
- #312 Round 12 style picks and batch A, except Books
- #309 Jobs four at a time, seats held to what was bought, a flag for accounts with no end date
- #305 Books: a draft invoice is not in the ledger; other charges are income
- #308 Apply the owner's style picks everywhere except Books
- #307 Books: GST by the issuing branch's state, TDS yearly limit once, currency sent with a foreign invoice
- #304 Books: reports and GST returns read every page, and say so when they cannot
- #302 Books: a document whose figures disagree with its lines is refused
- #298 Security: audit findings of 17 Nov closed, with a test for each
- #299 Trial sign-up: the owner chooses a password on the setup page

## rel-f374dd4 - 2026-11-17

API revision `clor-api-00138-fmj`. Previous release `rel-51fe69e` (roll back there).

- #301 Easy access, batch 2: Ops work list, account invoices, ticket context, trials paging; Workspace role link
- #300 Payroll: gratuity part-year, encashment rule, net pay below zero, files from approved payslips
- #297 Easy access, batch 1: Workspace search and invite roles, Ops counts and honest trial convert
- #295 Ops console on the platform frame, base-ui bar menus, Workspace Home rework
- #296 Release record: rel-51fe69e

## rel-51fe69e - 2026-11-17

API revision `clor-api-00137-psx`. Previous release `rel-f92d74e` (roll back there).

- #294 Ops: Books to check lists companies still carrying an amount posted twice
- #293 Release record: rel-f92d74e

## rel-f92d74e - 2026-11-17

API revision `clor-api-00136-d7j`. Previous release `rel-0aa4225` (roll back there).

- #289 Launch checklist: add the 17 Nov audit findings
- #292 Ledger: a second reversal of a document no longer brings the first amount back
- #291 Payroll: fix the five high findings of the 17 Nov audit
- #290 Workspace: Apps, Users, Plan, Security and Settings pages in the Overview's style
- #288 Workspace Overview redesign; Books under the one platform bar
- #286 Books: wrap long panel names, empty-state text, Trial Balance header
- #285 Books audit against the 14 Nov build: Trial Balance, Settings, panel emoji, list headers
- #282 Redesign phase 1: one accent, warm paper, Instrument Sans, Lucide only
- #280 Console: GitHub connected; two fixes from the first run against real GitHub
- #279 Release record: rel-0aa4225
- #278 Release record: rel-e0df646

## rel-0aa4225 - 2026-11-15

API revision `clor-api-00134-24x`. Previous release `rel-e0df646` (roll back there).

- #276 Books: port the Books developer's 14 Nov build, new palette and split rail, audit fixes
- #277 Engineering Console: console.clor.in, Phase 1

## rel-e0df646 - 2026-11-15

API revision `clor-api-00133-vlx`. Customers were on `rel-4483a92` (`clor-api-00129-pg9`) before this release: the 14 Nov releases `rel-9883173` and `rel-75a7a55` had been moved back by hand. Roll back to `rel-75a7a55` (`clor-api-00131-wl6`) or `rel-4483a92`.

- #266 Stage 1 security: authenticator for access changes, new-company admin 2FA, one sign-in answer, SSO account reach
- #275 People: last R&D screens (07, 08, 10, 16, 22, 23, 26)
- #270 Ops console: notes and tags, status page posts, saved replies, insights, form switches
- #274 Release record: rel-75a7a55

## rel-75a7a55 - 2026-11-14

API revision `clor-api-00131-wl6`. Previous release `rel-4483a92` (roll back there).

- #267 R&D brand rebuild: shell, Workspace, Ops, People; audit fixes
- #272 Release record: rel-9883173
- #271 App icons: the pack's icon on every app subdomain, and versioned icon links
- #269 clor.in: Web Interface Guidelines fixes (header overflow, focus, images, a11y)
- #268 People outbox: log every failed delivery
- #264 LICENSE: all rights reserved, now that the repository is public
- #258 Release: roll back by revision, and stop wiping the previous tag
- #257 Release record: rel-75e6ebc
- #260 CI on GitHub's machines: the repository is public
- #265 Release record: rel-4483a92

## rel-9883173 - 2026-11-14

API revision `clor-api-00130-d9b`. Previous release `rel-4483a92` (roll back there).

- #271 App icons: the pack's icon on every app subdomain, and versioned icon links
- #269 clor.in: Web Interface Guidelines fixes (header overflow, focus, images, a11y)
- #268 People outbox: log every failed delivery
- #264 LICENSE: all rights reserved, now that the repository is public
- #258 Release: roll back by revision, and stop wiping the previous tag
- #257 Release record: rel-75e6ebc
- #260 CI on GitHub's machines: the repository is public
- #265 Release record: rel-4483a92

## rel-4483a92 - 2026-11-14

API revision `clor-api-00129-pg9`. Previous release `rel-75e6ebc` (roll back there).

- #256 Support grants: CLOR staff see a customer's company only when the customer says yes

## rel-75e6ebc - 2026-11-14

API revision `clor-api-00128-6ms`. First recorded release.

No earlier `rel-` tag to count from: these are the last pull requests merged before this release.

- #255 The brand pack: the open CL frame and its letters, everywhere
- #254 Overview panels: two lines that only read wrong on real data
- #253 Workspace Overview: show the figures the server was already sending
- #252 Workspace: write down what is actually left, before #132 is closed
- #250 Migrations run before the deploy, not inside every serving container
- #249 Checklist: Stage 0 says what actually shipped
- #248 Orange C on a blue tile, and logo file names that beat the cache
- #246 The new CLOR logo: the word drawn, with the dot in the C
- #247 Compliance proofs open again under the enforced policy
- #245 clor.in: note why www is redirected on the zone, not in _redirects
- #244 Workspace and operator sign-in pictures, and quotes in quotation marks
- #243 Workspace Integrations: what connects the company, and whether it works
- #241 clor.in rebuilt in full-width bands; sign-in pages tidied with checked quotes
- #242 Workspace Inbox: what waits on you in every app
- #240 App CSP: allow the Cloudflare analytics beacon
- #237 Release 13 Nov: PRs 222–228, 231, 232, 234–236 together
- #229 clor.in: Team page
- #221 Audit stage 1: trial emails, approval emails, plan changes, demo pipeline, clor.in CSP
- #218 Audit stage 0: timed jobs, /signup trial, People/Attendance boundary, launch checklist
- #216 Ops: nightly database copy to Delhi

## [0.0.1] - 2026-11-06

### Changed
- Brand identity updated to neon orange C-mark logo across all surfaces (favicon, PWA icons, app chrome)
- Money and amount figures now render in JetBrains Mono throughout the app (`.ui-money`, `.ui-amount`, `.ui-col-amount`, `.ui-detail-mono`, `.ui-money-lg`)
- People app uses Pitaya Coral (#FF1356) accent; Workspace uses Blaze Orange (#FF5400)
- Logo is now the ribbon-arc C-mark icon paired with LOR in Inter 900 — together they read "CLOR"

### Removed
- Old oxblood/marigold CLOR wordmark SVG paths (`clorPaths.js`) retired
- Legacy brand kit files (`public/brand/`, `public/logo.svg`, `public/logo-stacked.svg`, `public/clor-logo.png`) removed
