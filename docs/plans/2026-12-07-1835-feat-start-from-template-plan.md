---
title: Start your company from a setup - Plan
type: feat
date: 2026-12-07
topic: start-from-template
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# Start your company from a setup - Plan

## Goal Capsule

- **Objective:** Someone exploring the sample company can start their own trial company from its setup in one step, and a CA firm can start each new client from a setup it saved, without retyping charts, policies or roles.
- **Means:** one copy engine that takes a source company's setup (never its records) and builds a new company from it, used from two places: the Explore banner and the firm's client list.
- **Product authority:** the owner. Reverses part of the 9 Nov 2026 decision: Explore no longer offers only "Request a demo"; it also offers "Start your own company". Demo stays.
- **Stop conditions:** stop and ask if any copy would carry people, money records or another company's private data, or if trials could open before the email is proved.

---

## Product Contract

### Summary

Add "Start your own company" beside "Request a demo" in Explore, and "Save as setup" plus "Start a client from a setup" for CA firms. Both run the same copy: the person picks which setup areas come across, and a new trial company is made with them.

### Problem Frame

Explore is CLOR's warmest moment, but today it ends in a demo request with a reply promised within one working day, which the owner has to staff (`packages/shell/Explore.jsx:143-144`, `Demo.jsx:173`). CAs, the first sales channel, set up every client by hand. Both lose time to retyping a setup that already exists.

### Requirements

- **R1.** Explore shows "Start your own company" next to "Request a demo". Pressing it leads a signed-out visitor through sign-up, then the copy.
- **R2.** No trial opens until the email is proved. The open launch item (`docs/LAUNCH-CHECKLIST.md:215`, sign-up gives a full trial to an unproved email) is closed before R1 ships.
- **R3.** The copy lets the person pick setup areas with one checkbox per area. Areas: chart of accounts; tax and invoice settings; leave and holiday policies; roles; salary structures and pay components; departments, designations and grades; apps switched on; parties and items.
- **R4.** Records are never copied: invoices, bills, vouchers, ledger entries, employees, payslips, attendance, leave balances, documents and files.
- **R5.** From the sample company, parties and items are offered unticked, with a note that they are made-up examples.
- **R6.** A CA firm can save any company it works in as a named firm setup, and see, rename and delete its setups.
- **R7.** Starting a client from a setup asks for the client's company name and the client's email. The client proves the email and owns the new company and its trial; the CA joins through the client's invitation.
- **R8.** Until the client proves the email, the new company is not usable by anyone; the CA sees it as "waiting for the client".
- **R9.** A setup reflects its source company when it was saved; later changes to the source do not change companies already made.
- **R10.** The new company shows a short line saying which setup it started from and what was copied.

### Acceptance Examples

- **AE1.** A visitor in Explore presses "Start your own company", signs up, proves the email, ticks everything but parties and items, and lands in a new trial company with the sample's chart of accounts and leave policies and no employees or invoices.
- **AE2.** A CA saves client A's company as "Retail standard", starts client B from it with B's email; B proves the email, owns the company, and the CA appears as an invited member.
- **AE3.** A visitor who has not proved the email cannot reach a trial company.

### Scope Boundaries

- Not in scope: copying records (R4), moving a company between accounts, the CA firm board and engagement approvals (ideation idea 5), templates shared between firms or published by CLOR staff.
- Demo requests stay as they are.

### Success Criteria

- A visitor goes from Explore to a working trial company with no staff action.
- A CA starts a client company from a saved setup in under two minutes of their own time.

### Open Questions (for planning)

- Which tables make up each setup area across the Books, People, Payroll and platform databases, and how ids are remapped between them.
- Whether the Books areas (chart of accounts, tax settings, parties and items) need the Books developer's agreement before they are copied.
- How "CA firm" is recognised today (role, account type, or Admin center setting).

---

## Implementation Plan

### Context (verified 7 Dec 2026)

- The sample company is a real database company, "Sample Traders Pvt Ltd", built through the live API by `server/src/services/sampleCompany.ts` and `sampleCompanyData.ts`. Explore sessions run as its shared viewer, made read-only by `middleware/exploreReadOnly.ts`.
- `POST /auth/signup` (`server/src/routes/auth.ts:663`) makes the account and a trial before the email is proved (`auth.ts:734`). The proof itself exists: `User.emailVerifiedAt`, `EmailVerificationToken`, `POST /verify-email` (`auth.ts:927`). The clor.in sign-up (`routes/signup.ts:274`) already proves the email by its link.
- `createCompany` (`services/accountProvisioning.ts:117`) seeds branch, features, warehouse, owner role and the chart of accounts. Leave types, holidays and pay components are not seeded.
- No CA-firm model exists. `OutsideAccess` (platform schema :977) already links a person from another account to a company, scoped to apps, which the company can suspend or revoke. `AccountInvitation` (:913) carries invite tokens.
- `GET /orgs/:orgId/export` (`routes/dataExport.ts:260`) reads most configuration tables; there is no import or clone of a company.
- Cross-database ids are plain strings; every setup row carries `accountId`, `orgId` and often `branchId`.

### Key Technical Decisions

- **KTD1. A setup is a stored snapshot, not a live link.** Saving a setup writes one `CompanySetup` row (platform DB) with the picked areas serialised as JSON, ids kept as source ids. This gives R9 for free and lets the sample company's setup be taken once per `FILL_VERSION`.
- **KTD2. One area module per setup area**, each with `capture(orgId)` and `apply(target, data, idMap)`. The apply order follows dependencies: features and roles, then people lists (departments, designations, grades, types), holidays and leave, then pay groups, components and structures, then Books areas. An `idMap` turns source ids into new ids within one apply.
- **KTD3. The apply runs as a recorded job.** A `CompanyStart` row tracks status per area. A failed area can be retried; the new company stays marked "setting up" until every picked area is done. Nothing is copied twice.
- **KTD4. "CA firm" needs no new model.** Any account's owner or admin can save a setup from a company they reach, their own or through outside access. Setups belong to the saver's account.
- **KTD5. Client start is a pending invitation.** "Start a client" stores the company name, client email and setup in `CompanyStart` with status `waiting`, and mails the client a proof link. When the client proves it, CLOR makes the client's account (owner = client), the company, applies the setup, and grants the CA `OutsideAccess` to it. Before that no company exists, so nobody can use it (R8).
- **KTD6. Email proof gates every trial (R2).** `/auth/signup` keeps making the account, but the trial and any company setup wait for `emailVerifiedAt`. `setup-company` and the copy refuse an unproved owner with a plain message and a resend button.
- **KTD7. Books areas wait for the Books developer.** Chart of accounts, tax and invoice settings, parties and items are separate units (U7), built only after the Books developer agrees. Until then the area checkboxes for them do not show, and new companies keep the default chart from `ensureLedgerSetup`.
- **KTD8. Records stay out by construction.** Area modules list the tables they read; a test asserts no module reads a record table (invoices, vouchers, ledger entries, employees, payslips, attendance, leave balances, documents).

### Units

- **U1. Email proof before any trial.** Change signup and `setup-company` per KTD6; screens show "Check your email" with resend. Closes `LAUNCH-CHECKLIST.md:215`. Tests: an unproved owner cannot make a company or start one; the clor.in path still works.
- **U2. Setup snapshots.** `CompanySetup` table (+ `_rls` migration), area modules for platform, People and Payroll areas (KTD2), `POST/GET/PATCH/DELETE /accounts/setups`, capture from a company the caller reaches as owner or admin. Tests: capture holds no record tables (KTD8); a later change to the source leaves the setup as it was.
- **U3. Apply engine.** `CompanyStart` table, ordered apply with `idMap`, per-area status and retry (KTD3). Tests: applying the sample setup gives the same leave types, roles and structures with new ids; a failed area retries without duplicates.
- **U4. Explore "Start your own company".** Button beside "Request a demo" (`packages/shell/Explore.jsx:143`), area picker with parties and items unticked for the sample (R5), sign-up and proof, then the apply; the new company shows where it started from (R10). Tests: AE1, AE3.
- **U5. Firm setups screen.** In Admin center: list, save, rename, delete setups (R6). Tests: only owner or admin can save; another account cannot read the setup.
- **U6. Start a client from a setup.** Form with company name and client email, waiting list for the CA, proof mail, build on proof, outside access for the CA (KTD5, R7, R8). Tests: AE2; an unproved client gives nobody access.
- **U7. Books areas (after agreement).** Area modules for chart of accounts, number series, e-invoice settings (secrets never copied), masters, parties and items. Tests: ledger parent ids remap; no secret is copied.

### Verification Contract

- Server tests for each unit against Postgres 5434; web tests for the picker and screens.
- A browser walk of AE1 on a local build with a proved test email.
- `tsc`, lint and the related suites green before each PR.

### Definition of Done

- U1–U6 merged and released; U7 merged only after the Books developer agrees.
- `LAUNCH-CHECKLIST.md:215` ticked.
- AE1–AE3 pass in tests.

### Risks

- U1 changes the sign-up path for everyone; existing tests and the Explore flow depend on an immediate session.
- Copying roles must keep the permission catalog in step; roles reference catalog ids, so area modules copy by permission key, not id.
- A large chart of accounts or many structures makes the apply slow; the job record keeps it resumable.
