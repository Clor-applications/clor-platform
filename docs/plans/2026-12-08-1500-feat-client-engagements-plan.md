---
title: Client-approved engagements
type: feat
date: 2026-12-08
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
status: planned
builds_on: PR #621 (CA starts a client company; CA gets the Accountant role and OutsideAccess)
---

# Client-approved engagements

## Goal Capsule

- **Goal:** let a CA firm get into an existing client company through a request the client's owner approves in one tap, with a clear boundary on who, which apps, and until when.
- **Why now:** go-to-market is CAs first. Today the owner must go into Admin center and invite the CA, which is the first hurdle in every CA sale. Owners also cannot see what an outside firm did in their company, so letting one in feels risky.
- **Done when:** a CA can request, the owner can approve or decline, firm staff work under the Accountant role, every change they make is tied to the engagement, and on the end date access ends and the owner gets a summary.
- **Out of scope:** the firm board (next piece), billing between firm and client, engagement letters or e-signature, a firm's own staff roles.

## Product Contract

### Actors

- **CA (firm lead):** a user who works for a CA firm and sends requests.
- **Firm staff:** named people from the firm who work on the engagement.
- **Owner:** the client company's owner, who approves, declines and removes.

### Requirements

- **R1. Request.** The CA sends one request to an existing client company's owner by email. The request names the firm, the people, the apps, the period of work, the end date and the documents needed.
- **R2. No second sign-up path.** If the owner's email has no CLOR sign-in, the request tells the CA to use the client start from PR #621 instead.
- **R3. Approve or decline.** The owner sees everything in R1 and approves or declines in one tap. A decline tells the CA.
- **R4. Role.** On approval every named person gets the Accountant role in the client company, never Owner. Access is limited to the apps on the engagement.
- **R5. One open engagement per firm per company.** A second request from the same firm while one is open becomes a change to that engagement, which the owner approves.
- **R6. Team changes.** The firm can add or remove people on an open engagement without fresh approval; the owner is told each time. The owner can remove any person, or end the engagement, at any time.
- **R7. Audit tie.** Every change a firm person makes in the client company is recorded against the engagement.
- **R8. Documents.** The engagement carries a checklist of named documents. The owner uploads into it. Asking for more documents later is a change the owner sees. No reminders chase the owner beyond R10.
- **R9. End.** On the end date access ends for every firm person. The owner gets a summary, by app, of records added, edited and deleted, built from the audit trail. It shows only what the audit trail already records, and no field-level before and after values.
- **R10. Reminder and renewal.** Seven days before the end date both sides get a reminder. The CA can send a renewal the owner approves in one tap.
- **R11. Owner invite.** An owner who invites a firm directly creates an engagement that is already approved.
- **R12. Existing access.** Every CA who already has outside access becomes an open engagement with no end date, so the owner sees every outside firm in one list.
- **R13. One list.** The owner has one place listing every engagement with its firm, people, apps, dates, status and documents.

### Success criteria

- A CA with an existing client gets in without the owner opening Admin center.
- No firm person ever holds Owner in a client company through an engagement.
- After the end date no firm person can open the client company.
- The owner can answer "who from which firm is in my company, and until when" from one screen.

### Open questions for planning

- Where documents live after the engagement ends (kept by the client; firm loses access is the assumed default).
- How the summary handles apps whose changes the audit trail does not record yet; name the gap in the summary rather than hide it.
- How R12's migration treats outside access that is SUSPENDED or REVOKED (assumed: only ACTIVE becomes an open engagement).

### Relationship to existing code

- Builds on `OutsideAccess` (`server/src/services/outsideAccess.ts`) and the Accountant preset (`ROLE_PRESETS.ACCOUNTANT`, assigned in `server/src/services/companySetup/clientStart.ts`).

## Implementation Plan

### Key decisions

- **D1. Firm = the CA's home account.** `OutsideAccess.homeAccountId` already names the outsider's own account. An engagement belongs to one `(firmAccountId, orgId)` pair, and the one-open rule (R5) is a partial unique on that pair while status is open. No separate firm table now; the firm board adds one later if needed.
- **D2. OutsideAccess stays the gate.** The access check (`outsideAccessFor`, `closedForOutsider`, `refusalOf`) is not rewritten. An engagement owns its people's `OutsideAccess` rows: approval grants them, team changes add or revoke them, ending the engagement revokes them all. One gate, so no second path can leak access.
- **D3. Audit tie by column.** Add nullable `engagementId` to `AuditLog`. Both writers (`recordAudit` in `services/auditTrail.ts` and the generic writer in `middleware/auditMutations.ts`) set it from `req.engagementId`, which the tenant middleware fills when the signed-in user's access to this org comes from an engagement. The summary (R9) is a grouped read of `AuditLog` by `engagementId`, entity and action.
- **D4. Expiry by registered job.** A job in `services/jobRegistry.ts` runs hourly: sends the 7-day reminders (deduped with `notifyUsersOnce`), ends engagements past their end date, revokes access and writes the summary. Uses `jobLease.ts` so two API instances do not both run it.
- **D5. Documents reuse storage.** The checklist is rows on the engagement; an upload is stored with the existing document upload path and linked to its checklist row. After the end the client keeps the files and the firm loses access (open question resolved to the default).
- **D6. Old access (R12).** A one-off, additive migration script creates an open-ended, already-approved engagement for every ACTIVE `OutsideAccess` row, grouped by `(homeAccountId, orgId)`. SUSPENDED and REVOKED rows are left alone.

### Data model (platform schema, one additive migration)

- `Engagement`: `id`, `accountId`, `orgId` (client), `firmAccountId`, `requestedByUserId`, `status` (REQUESTED, ACTIVE, DECLINED, ENDED, CANCELLED), `apps` (comma list or null), `periodFrom`, `periodTo`, `endsAt` (null = open-ended), `approvedByUserId`, `approvedAt`, `endedAt`, `endedBy`, `endReason`, `renewalOfId`, timestamps. Index `(orgId, status)`, `(firmAccountId, status)`.
- `EngagementMember`: `engagementId`, `userId`, `addedByUserId`, `addedAt`, `removedAt`, `removedByUserId`. Unique `(engagementId, userId)`.
- `EngagementChange`: a pending change on an open engagement (R5, R8): `engagementId`, `kind` (TERMS, DOCUMENTS), `payload` JSON, `status` (PENDING, APPROVED, DECLINED).
- `EngagementDocument`: `engagementId`, `name`, `fileId` (null until uploaded), `uploadedByUserId`, `uploadedAt`.
- `EngagementSummary`: `engagementId`, `body` JSON (per app: added, edited, deleted counts and record links), `createdAt`.
- `AuditLog.engagementId String?` with index `(engagementId)`.

### Units

1. **U1. Schema and service core.** Migration, `server/src/services/engagements.ts`: `requestEngagement`, `approveEngagement`, `declineEngagement`, `changeTeam`, `proposeChange`, `decideChange`, `endEngagement`, `listEngagements`. Approval calls `grantOutsideAccess` per member and assigns the Accountant role the same way `letTheCaIn` does in `companySetup/clientStart.ts` (extract a shared `assignAccountant` helper there rather than copy it). Tests: request to approve grants access and Accountant only; decline grants nothing; second request from same firm becomes a change; removing a member revokes their access.
2. **U2. Routes.** `server/src/routes/engagements.ts`. Firm side under the CA's home account: create request, list own requests, change team, propose change, renew. Client side under `/orgs/:orgId/engagements`: list, approve, decline, remove person, end, decide change. Owner-only for client decisions (`ADMIN_USERS` permission, as `routes/outsideAccess.ts` uses). Add the paths to the route allow-list. If the owner's email has no sign-in, return a clear error pointing at client start (R2).
3. **U3. Audit tie.** Tenant middleware sets `req.engagementId`; both audit writers store it. Test: a change by a firm member lands with the engagement id; an owner's change does not.
4. **U4. Expiry job and summary.** Register the job (D4). Summary built from `AuditLog` grouped by entity prefix to app. Apps with no audit coverage are named in the summary as not tracked. Tests with a pinned clock: reminder once at 7 days, end at `endsAt`, access gone after, summary counts right.
5. **U5. Notices and email.** Owner gets request, team change and change-request notices; CA gets approve, decline, end and reminder. Use `sendNotice` / `notifyUsersOnce` and the mailer with `mailWords.ts` copy. One-tap approve link opens the engagement screen signed in, never approves from the email link alone.
6. **U6. Client screen (Admin center).** Replace `apps/admin/src/screens/OutsideAccess.jsx` with an Engagements list (R13): firm, people, apps, dates, status, documents. Detail drawer: approve or decline, remove person, end, change requests, document checklist with upload, summary after end. Follow `DESIGN.md`: count line, one primary action, tags only on exception rows (Waiting, Ending soon, Ended).
7. **U7. Firm screen.** In the CA's own workspace: list of client engagements, New request form (client owner email, people from the firm's own members, apps, period, end date, documents), renew button within 7 days of end. Field suggestions through the shared `SuggestInput`.
8. **U8. Migrate old access.** Script plus test for D6, run once in the release after U1 to U3 are live. Owner invite path in Admin center (R11) now creates an approved engagement instead of a bare grant.

Order: U1, U2, U3 together in one PR (no UI change, nothing reachable yet). Then U4 with U5. Then U6, U7. U8 last, after the screens exist so owners can see what it made.

### Verification

- Server tests per unit against Postgres 5434 (one test file at a time, local test recipe).
- Browser test the full path on the local stack before each UI PR: CA requests, owner approves, firm member edits an invoice, owner sees it on the engagement, clock forward past end, member is locked out, summary shows the edit.
- Check no route grants Owner to an outsider: a test sweeps every role an engagement member holds after approve and renewal.

### Risks

- **Audit coverage gaps.** Some writes may skip both audit writers; the summary would under-count. Mitigation: name untracked apps in the summary, and list the gaps found during U3 in the tracker.
- **Two gates drifting.** If engagement status and `OutsideAccess` disagree, access could outlive the engagement. Mitigation: every engagement transition updates `OutsideAccess` in the same transaction, and the expiry job also revokes any `OutsideAccess` whose engagement is ENDED.
- **Migration on live data.** U8 is additive only and skips rows already linked; safe to re-run.
