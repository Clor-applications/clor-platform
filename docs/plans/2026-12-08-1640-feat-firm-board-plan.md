---
title: Firm board — one place for a CA firm's client work
date: 2026-12-08
status: draft
builds_on: docs/plans/2026-12-08-1500-feat-client-engagements-plan.md
---

# Firm board

## Goal

A CA firm working in many client companies through engagements opens one
screen and sees what needs doing today, across every client, without opening
each company. Go-to-market is CAs first; this is the screen a firm lives in.

## What exists

- `Engagement` per (client company, firm account) with status, apps, end date,
  people, requested documents (`EngagementDocument`, uploaded or not) and
  pending changes. `listForFirm(firmAccountId)` returns all of it with the
  client's name.
- Admin center "Client work" tab (`FirmEngagements.jsx`): a table of
  engagements with "n of m shared", a new-request drawer, renew, documents.
- People keeps statutory tasks per company in `ComplianceTask` (PF ECR, ESIC,
  TDS deposit, 24Q, Form 16, PT, bonus) with `dueDate` and `status`.
- Books (GST returns) belongs to another developer and has no filing-status
  table; GST is out of scope here.

## Requirements

- **R1. Needs you now, across clients.** One list, most urgent first:
  documents a client still has not shared, requests waiting on the client,
  engagements ending within 14 days, changes waiting on the client's decision,
  and statutory tasks overdue or due within 7 days. Each line names the client,
  says what is due, and opens the right place.
- **R2. Clients table.** One row per client with an open or recently ended
  engagement: client, status tag only on exceptions, people, apps, documents
  shared (n of m), next statutory due date, engagement end. Sort by "next thing
  due". Count line under the title.
- **R3. Open the client.** A row action switches into that client company
  (the engagement already gives access) on the app the firm works in.
- **R4. Only what the engagement opens.** Statutory tasks show only for clients
  whose engagement covers People or Payroll, only while ACTIVE. Nothing from an
  ended, declined or requested engagement beyond its own terms.
- **R5. Firm staff see their own clients.** A firm person sees clients where
  they are a member; a firm administrator (Users VIEW in the firm's own company)
  sees all the firm's clients.
- **R6. Nudge the client.** "Remind client" on a missing document sends the
  client owner the existing `engagement.notice` email and bell notice, at most
  once a day per engagement.

Out of scope: GST and Books deadlines, billing clients, firm staff roles beyond
member/administrator, a separate firm table (D1 of the engagements plan holds).

## Decisions

- **D1. Board is a new firm-side tab, "Board", first in the Outside access
  group for firm accounts;** "Client work" stays as the full list and request
  drawer. Clients-only companies do not see it (no firm engagements = hidden).
- **D2. One read endpoint** `GET /orgs/:orgId/firm-board` (firm side, same
  `firmOk` guard) returns `{ needs: [...], clients: [...] }`. Built from
  `listForFirm` plus one cross-company read of `ComplianceTask` under
  `outsideTenant('firm board: statutory tasks of clients')`, limited to the
  ACTIVE engagements that cover people/payroll. No bytes, no client records.
- **D3. Ordering is computed on the server** with a pure function
  `boardNeeds(engagements, tasks, now)` so it is unit-tested without a DB.
- **D4. Membership filter (R5)** in the service: non-admin firm people get only
  engagements where they are an active member.
- **D5. Reminder throttle (R6)** uses a new nullable `Engagement.remindedAt`;
  additive migration.

## Units

- **U1. Server read.** `boardNeeds` + `firmBoard(firmAccountId, userId, isAdmin)`
  in `services/engagements.ts` (or `services/firmBoard.ts` if it passes ~150
  lines); route; route manifest entry. Tests: ordering, R4 filtering, R5
  membership, no data from non-ACTIVE engagements.
- **U2. Remind client.** `POST firm-engagements/:id/remind` with the daily
  throttle, migration for `remindedAt`, allow-list entry, test.
- **U3. Board screen.** `apps/admin/src/screens/FirmBoard.jsx` per `DESIGN.md`:
  title, count line, "Needs you" list (white card, 56px rows, tags only on
  overdue), clients table, open-client action, remind link. Manifest tab.
  Model functions in `firmBoardModel.js` with tests. Browser-tested with the
  local seed (firm with two clients, one with payroll tasks).
- **U4. Admin Home card.** For firm accounts, the Home "Needs your attention"
  shows the top three board lines and links to the board.

## Verification

- Server tests for U1/U2 against local Postgres 5434.
- Admin screen tests for model and board.
- Browser: firm sign-in sees both clients, a missing document line, an ending
  engagement, a due PF task; client sign-in cannot reach the board; remind
  sends one notice and refuses a second the same day.
- Route gate and type check clean.

## Order

Ships after the engagement screens PR. One PR: U1–U4.
