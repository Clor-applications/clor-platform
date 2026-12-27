# Plugins: platform plan (steps 1–2)

Status: proposal, 8 Dec 2026. Not built.

## Why

Compliance, Analytics and POS should be sold as add-ons to the apps a company
already has, not as new apps. A plugin adds screens, cards and jobs to host apps
(Books, People, Payroll, Attendance, Admin centre) without the host importing
it, and without the plugin editing host code or host tables.

First-party only for now. Every plugin is built in this repository the way an
outside developer would have to build it, so the boundary can be opened later.
A public marketplace (sandboxing, review, revenue share) is out of scope.

## What already exists (do not rebuild)

| Piece | Where | Use for plugins |
|---|---|---|
| App manifests, shell never imports screens | `packages/shell/registry.js`, `apps/*/manifest.jsx` | Plugin manifest has the same shape plus `contributes` |
| One app shown inside another | `packages/platform/includedApps.js` | Precedent for merging one manifest into another |
| Subscription ceiling on every API call | `server/src/middleware/rbac.ts` (`appsForModule`, `appStanding`), `server/src/services/subscriptions.ts` | Same check, keyed by plugin code; same 402 answers and lapsed read-only rule |
| Edit log with before/after values (Rule 3(1)) | `server/src/middleware/auditMutations.ts`, `services/auditTrail.ts`, `services/auditDiff.ts` | Stays in core and free. Compliance plugin reads it |
| Transactional outbox with retries and parking | `server/src/services/people/outbox.ts`, People `OutboxEvent` | Pattern for the platform event bus |
| POS checkout and day close | `server/src/routes/posCheckout.ts`, `posDayClose.ts`, `docs/POS_ACCOUNTING_INTEGRITY_DESIGN.md` | POS plugin wraps this; Books developer owns it |
| Chart kit | `packages/ui/src/components/charts/kit` | Analytics screens |

## Step 1: entitlement and UI slots

### 1a. Plugin as a plan line

- Add plugin codes (`compliance`, `analytics`, `pos`) to the plan catalogue next
  to app codes. A plugin declares `requires: [appCode, ...]`; it can be bought
  only with at least one of them, and lapses with them.
- Server: `appsForModule` gains plugin modules (`COMPLIANCE`, `ANALYTICS`, `POS`)
  mapped to plugin codes. No new middleware; the existing ceiling answers
  `APP_NOT_SUBSCRIBED` / `SUBSCRIPTION_LAPSED` for plugins too.
- Outside access: `req.tenant.outsideApps` must also list plugins a client
  company allows (an auditor firm gets `compliance` and nothing else).
- Ops: plugins appear on plans and prices in ops.clor.in like apps
  (staff ops stay in the UI, no scripts).
- Admin centre → Billing: plugins listed under the app they extend, with the
  same prorated add-now behaviour as apps.

### 1b. Plugin manifest

```js
// plugins/compliance/manifest.jsx
export const compliancePlugin = {
  id: 'compliance',
  name: 'Compliance',
  icon: ShieldCheck,
  requires: ['accounting', 'people', 'payroll'],   // any one
  permissions: ['compliance.view', 'compliance.auditor', 'compliance.lock'],
  contributes: {
    nav:        [{ slot: 'admin.rail', group: 'Compliance', items: [...] }],
    screens:    { auditPack: AuditPack, periodLocks: PeriodLocks },
    homeCards:  [{ slot: 'admin.home', component: ComplianceDue }],
    recordTabs: [{ slot: 'accounting.voucher', label: 'Edit log', component: VoucherEditLog }],
    settings:   [{ slot: 'admin.settings', label: 'Period locks', screen: 'periodLocks' }],
  },
};
```

### 1c. Slots declared by hosts

Hosts name the places a plugin may add to; the shell merges contributions for
plugins the company has. A plugin cannot add anywhere a host did not declare.

| Slot | Host | Notes |
|---|---|---|
| `<app>.rail` | every app | a rail group, placed after the host's own |
| `<app>.home` | every app | Home cards; host Home layout decides order |
| `<app>.reports` | every app | report list entries |
| `<app>.settings` | every app | settings pages |
| `accounting.voucher`, `accounting.invoice` | Books | record tabs (agree with Books developer) |
| `people.employee` | People | record tabs |
| `payroll.run` | Payroll | record tabs |

Shell change: `subscribedApps` returns apps with merged `nav`/`screens`;
a new `pluginsFor(subscriptions)` lists plugins whose `requires` are met.
Screen keys are namespaced (`compliance:auditPack`) so they never clash with
host keys. Plugin screens load lazily (`lazyScreens`) so a company without the
plugin downloads nothing.

Design: plugin screens follow `DESIGN.md` and the host app's primary colour.
A plugin has no colour of its own.

### 1d. Server side of a plugin

```
plugins/<id>/server/
  routes.ts    mounted under /api/plugins/<id>, behind rbac module <ID>
  jobs.ts      registered with jobRegistry, skipped for companies without it
  events.ts    handlers for the platform event bus (step 2)
plugins/<id>/prisma/   own tables, prefixed (cmp_, anl_, pos_); never alters host tables
```

Plugins read host data only through published read services
(`services/read/accounting.ts`, `services/read/people.ts`, ...), never by
importing host Prisma models. That keeps hosts free to change their schema.

### Step 1 done when

- A dummy `hello` plugin, bought on a test plan, shows a rail item, a Home card
  and an employee tab in People; unbought, its API answers 402 and the shell
  shows nothing; lapsed, it reads but refuses changes.
- Tests: entitlement (bought / not / lapsed / outside access), manifest merge,
  slot refusal for undeclared slots.

## Step 2: platform event bus

Generalise People's outbox into one platform outbox.

- Table `PlatformOutboxEvent` (platform DB): id, accountId, orgId, name
  (versioned, `accounting.voucher.posted.v1`), subject id, payload, status,
  attempts, nextAttemptAt, lastError. Written in the same transaction as the
  change.
- Worker: same lease, back-off and parking as `people/outbox.ts`. People's
  outbox keeps working; its events are forwarded, then it is folded in later.
- Delivery records per handler (`eventId + handler`), so a redelivered event has
  one effect.
- Handlers are registered by plugins and called only for companies that have
  the plugin.
- Parked events visible in Ops with retry.

First event catalogue (hosts emit; only what the three plugins need):

| Event | Host | Used by |
|---|---|---|
| `accounting.voucher.posted.v1`, `.edited.v1`, `.cancelled.v1` | Books | Compliance, Analytics |
| `accounting.period.closed.v1`, `.reopened.v1` | Books | Compliance |
| `accounting.invoice.issued.v1` | Books | Analytics |
| `pos.sale.completed.v1`, `pos.day.closed.v1` | Books POS | Analytics |
| `payroll.run.approved.v1`, `payroll.run.paid.v1` | Payroll | Compliance, Analytics |
| `people.employee.*` (existing) | People | Analytics |
| `filing.acknowledged.v1` | GST / Payroll compliance | Compliance |

Books events need the Books developer's agreement; emit from Books services in
the same transaction, nothing else changes there.

### Step 2 done when

- Events above written transactionally; a crash test loses none.
- Duplicate delivery has one effect (test).
- A handler that keeps failing is parked and shown in Ops.

### Step 2 status (9 Dec 2026)

Built: `PlatformOutboxEvent` and `PlatformEventDelivery` (platform DB, row
security), `server/src/services/events/bus.ts` (emit in the caller's
transaction, handlers by stable id with an optional plugin code, per-handler
delivery records, the same back-off and parking as People), People's events
forwarded with a unique source key (`services/events/peopleForward.ts`), and
parked events on Ops → Background jobs with Retry. Tests:
`server/src/__tests__/platformEventBus.test.ts`.

Not yet: the hosts emitting. Books events wait for the Books developer.
Payroll lives in its own database, so its events need a Payroll outbox
forwarded the way People's is; build that with the first plugin that uses them.

## After steps 1–2

1. **Compliance:** period locks with reason and approver, auditor portal (reuse
   client-approved engagements for time-limited auditor access), audit packs
   (3CD, GSTR-9/9C working, edit-log report), proof of filing, labour inspection
   kit. The basic edit log stays in core and free: charging for a legal
   requirement reads badly to auditors.
2. **Analytics:** daily summary tables fed by events, chart kit screens, saved
   reports, export.
3. **POS:** last and heaviest (offline queue, printers, scanners, tablet screen).
   Built on existing POS routes; fix the integrity findings in
   `docs/POS_ACCOUNTING_INTEGRITY_DESIGN.md` first, with the Books developer.

## Compliance, first piece (9 Dec 2026)

Built: period locks with a second approver. With Compliance on, a locked
payroll period or a closed attendance month cannot be reopened directly
(`REOPEN_NEEDS_APPROVAL`); someone asks under Admin center → Compliance →
Period locks with a reason, and a different person who could have reopened
it approves (and it reopens) or refuses with a note. Requests are kept
(`CmpReopenRequest`) as the auditor's record. Server:
`services/compliance/reopen.ts`, `routes/compliance.ts`; screen:
`packages/plugins/compliance/`. Plugins can now be subscription items
(`setSubscription`), and the shell adds entitled plugins to a company's apps.

## Compliance, GST returns (25 Dec 2026)

Built: Admin center → Compliance → GST returns. For each GSTIN it lists the
GSTR-1 and GSTR-3B that are due (monthly, or quarterly under QRMP), checks the
period's sales documents for what the portal rejects, and keeps the proof of
each filing: ARN, date and receipt, with the receipt's SHA-256. A wrong record is
withdrawn with a reason, never edited. Notices go out in CLOR seven and three
days before a due date and once after it. Server: `services/compliance/gstReturns.ts`,
`routes/complianceGst.ts`. CLOR does not file: that needs a GST Suvidha
Provider. There is no risk score. Payroll's PF, ESI and TDS deadlines and their
proof stay in People → Compliance.

Next for Compliance: Books periods (with the Books developer), auditor portal,
audit packs. Decided (owner, 9 Dec 2026): always two people.
The owner may not approve their own request, not even with a second factor; a
company with one approver adds a second before it can reopen.

## Switched on by hand, before it is sold (25 Dec 2026)

Ops → a customer → Subscription → Change apps lists add-ons under the apps.
Staff who may change plans can put Compliance on a plan that has Books, Payroll
or People, or take it off, with a reason. It has no price, so on an active plan
it waits in Approvals for a second person, like any app given free; on a trial
of up to 90 days it is set at once.

- `grantable` in `server/src/constants/pluginCatalog.ts` says which add-ons
  staff may give. `available` still says what is sold: none yet.
- A new deal keeps an add-on on a running plan beside an app it works with. One
  given on a trial ends with the trial, because it was never approved for good.

## Open questions

- Does POS stay inside Books for existing Books customers, with the plugin only
  as a price line? Ask the owner and Books developer.
- Plugin prices and whether any is bundled into a plan.
- Folder: `plugins/` at the root (proposed) or `apps/` with a `kind: 'plugin'` flag.

## Analytics, first piece (9 Dec 2026)

**Built: People → Analytics → Workforce.** For companies whose subscription has
Analytics (`analytics` in `PLUGIN_CATALOG`), the People rail gets an Analytics
group with one screen, Workforce.

- **Table.** `AnaPeopleMonth` (platform database): one row per company and
  month with headcount at the month's end, joiners, leavers and the same by
  department (`byDepartment`, JSON). Migration pair
  `20270107090000_analytics_people_months` and `…_rls` (fail-closed policy,
  applied in the test setup).
- **Rebuild.** `services/analytics/workforce.ts` reads People's employees and
  their `EmploymentEpisode` stints, so a rejoin is a leaver in one month and a
  joiner in a later one. A person with no episode row counts as one stint from
  `firstJoiningDate` (or `dateOfJoining`) to `dateOfLeaving`. Counting matches
  People's own Headcount & attrition report: the end date is the last working
  day, so a person whose last day is the month's last day is in that month's
  closing headcount. Department is today's: a transfer does not move past
  months.
- **Events.** Handler `analytics.workforce` on the platform bus (plugin
  `analytics`) rebuilds a company's 24 months on `people.employee.created`,
  `updated`, `separated`, `rejoined`, `transferred` and
  `people.employment.changed`. The screen also rebuilds when a month is missing
  or older than a day.
- **API.** `GET /orgs/:orgId/analytics/workforce?months=6|12|24` (months,
  totals, attrition = leavers in the window over the average month-end
  headcount, one decimal; departments with headcount now and joiners and
  leavers over the window) and `GET …/workforce.csv`
  (`month,headcount,joiners,leavers`). Gated by `appGate(['analytics'])`; needs
  People Employees view and the whole company in view.
- **Screen.** `packages/plugins/analytics/Workforce.jsx`: count line, four key
  figures, a line for the headcount trend, bars for joiners against leavers,
  the department table, 6/12/24-month chips and Export CSV.
- **Tests.** `server/src/__tests__/analyticsWorkforce.test.ts`,
  `packages/plugins/analytics/Workforce.test.jsx`.

**Next.**
1. Books revenue by month, once Books emits `accounting.voucher.posted.v1` and
   `accounting.invoice.issued.v1` (agree with the Books developer).
2. Payroll cost by month and department, once Payroll writes its outbox
   (`payroll.run.approved.v1` / `paid.v1`).
3. Saved reports: a chosen set of figures and filters kept per company, and a
   monthly email of them.
4. Department history from People's employment events, so a transfer moves the
   months it covers.
