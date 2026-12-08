---
title: Move your payroll to CLOR - Plan
type: feat
date: 2026-12-07
topic: hr-import
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# Move your payroll to CLOR - Plan

## Goal Capsule

- **Objective:** A company leaving greytHR, Keka or a spreadsheet partway through the financial year can bring its people, salaries and year-to-date pay into CLOR, and its first CLOR payroll run is shown to match its last payslip register before anyone approves it.
- **Means:** a guided four-step path in Payroll that reuses the employee import and the opening year-to-date import, adds salary building from a payslip register, and ends with a line-by-line check wired into run approval (KTD1–KTD6).
- **Product authority:** the owner. This plan covers the HR and payroll side only. Tally and Books import, and the GST match against filed returns, are later areas and not active scope.
- **Stop conditions:** stop and ask if a step needs a non-additive migration, or if opening Payroll routes to support grants (R13) would reach anything beyond the four switch steps.
- **Execution profile:** seven units, landed as one PR per unit or small groups, each behind CI. The owner merges and releases per the repo's release rules.

---

## Product Contract

Product Contract preservation: changed R4, R10, R12 and A3, added R13 and R14. CLOR staff were blocked from all of Payroll by the 14 Nov support-grant rule; the owner decided on 7 Dec that a client-approved support grant opens the four switch steps only. Review found the compared month was undefined; the owner decided on 7 Dec that the check re-runs the register's month as an unpaid test run.

### Summary

Add a "Move your payroll to CLOR" path with four steps: people, salaries, year-to-date, and a first-run check.
Every step reads any Excel or CSV file through one column-mapping screen.
The check compares CLOR's first run with the old system's payslip register, line by line, and every difference must be explained before approval.

### Problem Frame

CLOR sells mostly through chartered accountants. A CA moves a client to CLOR only when the client's people and pay history come along without retyping, and an owner switches only when sure the first CLOR payslips will be right.

Today the pieces exist but do not join up. The employee import (`server/src/services/importTemplates.ts`) has 20 columns and none for PAN, UAN, ESI number or bank details. There is no salary structure import, so each person's pay is keyed by hand. The opening year-to-date import (`server/src/services/payroll/openingYtd.ts`) accepts carried-over totals, but nothing proves that CLOR's numbers then agree with the old system. A month-on-month variance report exists (`server/src/services/payroll/payrollReports.ts`) but compares CLOR with itself.

### Actors

- A1. HR person or owner of the client company.
- A2. The client's CA, working through the existing outside access grant (`server/src/services/outsideAccess.ts`).
- A3. CLOR staff in Ops, working through a support grant the client approved.

### Key Decisions

- **Map any Excel, no ready-made source mappings.** Real greytHR and Keka export files are not in hand, so a generic mapper serves every source now. (session-settled: user-directed — chosen over building greytHR and Keka presets first: real export formats are unverified.) Governs R1, R2.
- **One tool for all three actors.** (session-settled: user-approved — chosen over a separate CA or Ops tool: one path to build and support.) Governs R4.
- **Support grants open the switch steps only.** (session-settled: user-directed — chosen over keeping staff out of all switch steps, or opening the People step only: staff can help a client switch without opening the rest of Payroll.) Governs R13.
- **Year-to-date as totals.** (session-settled: user-approved — chosen over month-by-month payslip history: totals are what TDS and statutory limits need, and the import already exists.) Governs R9.
- **Every line per employee is compared.** (session-settled: user-approved — chosen over net pay and statutory only, or company totals: a wrong component hides inside a correct total.) Governs R10.
- **Explain, then accept or fix.** (session-settled: user-approved — chosen over blocking approval on any difference, or a report only: real switches have legitimate differences such as rounding.) Governs R11, R12.
- **CA imports through the client's payroll grant.** (session-settled: user-approved — chosen over a new import-only access type, or no CA import: the grant already exists.) Governs R4.
- **Salaries built from the register, with suggested rules.** (session-settled: user-approved — chosen over entering structures by hand, a fixed-template upload, or matching only: the register is the file every switching company has.) Governs R7, R8.
- **The check re-runs the register's month.** (session-settled: user-approved — chosen over comparing the next real month: with the same month every line should match, so each difference is a real setup error.) Governs R10, R12, R14.
- **HR side first.** (session-settled: user-approved — chosen over starting with Tally into Books: CLOR owns this code; Books belongs to another developer.)

### Requirements

**Shared behaviour**

- R1. Every step accepts an Excel or CSV file and shows one screen where the user matches the file's columns to CLOR fields.
- R2. A column mapping can be saved by name and reused on later files and by other users of the same company.
- R3. Each step shows a preview of what will change, including rows that will fail and why, before anything is written.
- R4. HR or owner and the client's CA, through an outside access grant that includes payroll, use the same path and screens; what each can see follows the role they hold.
- R5. Each step that writes data can be undone for 24 hours after it runs, until the first run is approved.
- R13. CLOR staff on a support grant the client approved can open the four switch steps and nothing else in Payroll; switch screens never show them full PAN or bank numbers.

**Step 1: People**

- R6. The employee import gains columns for PAN, UAN, ESI number, bank account number, IFSC and account holder name, and validates their formats.

**Step 2: Salaries**

- R7. The user uploads last month's payslip register, and CLOR builds each person's salary structure from the component amounts in it.
- R8. Where components follow a pattern across people (for example basic close to 40% of gross), CLOR suggests the rule and the user confirms or rejects it before structures are saved.

**Step 3: Year-to-date**

- R9. The opening year-to-date import is the third step and reads its file through the shared mapping screen (R1).

**Step 4: First-run check**

- R10. CLOR calculates an unpaid test run for the register's month and compares every pay line for every employee with the register used in R7, listing each difference.
- R14. Year-to-date totals imported in R9 run up to the month before the register's month, so the test run does not count that month twice.
- R11. Each difference shows a likely reason, such as rounding, a missing component, or a mid-month joiner, when one can be told.
- R12. The company's first real payroll run cannot be approved until the test run has no open differences, each fixed or accepted with a note, and accepted differences stay on record with their notes.

### Key Flows

- F1. Switch in one sitting
  - **Trigger:** A1, A2 or A3 opens "Move your payroll to CLOR" for a company.
  - **Steps:** import people (R6); upload the register and confirm suggested rules (R7, R8); import year-to-date totals (R9, R14); calculate the test run and work through the check (R10–R12); run and approve the first real payroll.
  - **Outcome:** an approved first run whose differences from the old system are all explained.
- F2. Undo a step
  - **Trigger:** the user finds a mistake after a step has run.
  - **Steps:** undo the step within its window (R5); fix the file or mapping; run the step again.
  - **Covered by:** R3, R5

### Acceptance Examples

- AE1. **Covers R10, R12.** Given the test run's net pay for one employee is ₹12 lower than the register, when the check runs, then that line is listed and approval of the first real run stays blocked until the user fixes it or accepts it with a note.
- AE2. **Covers R11.** Given the difference is under ₹1 on a component, when the check lists it, then the likely reason shown is rounding.
- AE3. **Covers R8.** Given basic is 40% of gross for 180 of 200 people, when salaries are built, then CLOR suggests the 40% rule, names the 20 who differ, and saves nothing until the user decides.
- AE4. **Covers R4.** Given a CA's grant for a client does not include payroll, when the CA opens the path for that client, then it is not available to them.
- AE5. **Covers R2.** Given an HR person saved a mapping called "greytHR register", when the CA imports the next file for the same company, then that mapping can be picked.
- AE6. **Covers R13.** Given CLOR staff hold an approved support grant, when they open the switch path, then they can run steps 1 to 3, calculate the test run, and view and annotate the check; opening Pay runs or Salary structures outside the path is still refused, and only the client approves real runs.
- AE7. **Covers R5.** Given the salary step ran 30 hours ago, or the first run is already approved, when the user tries to undo it, then undo is refused with the reason.

### Success Criteria

- A company of up to about 200 people completes all four steps in one sitting, with every difference explained. The 200 figure is a working assumption, not a measured limit.

### Scope Boundaries

**Deferred for later**

- Ready-made greytHR and Keka mappings, once real export files are available.
- Tally masters and opening balances into Books, agreed with the Books developer.
- The GST match of produced returns against the last filed return.
- Month-by-month payslip history.

### Dependencies / Assumptions

- The payroll engine already supports PERCENTAGE and FORMULA components (`server/src/services/payroll/engine/calculator.ts`), so suggested rules (R8) can be saved as real rules.
- TDS already subtracts tax deducted so far (`server/src/services/payroll/statutory/engine.ts`), so imported year-to-date totals flow into tax.

### Sources / Research

- `server/src/services/importTemplates.ts` — employee import columns.
- `server/src/routes/people.ts` — employee import, dry run, `ImportBatch` undo (`IMPORT_UNDO_HOURS = 24`).
- `server/src/services/payroll/openingYtd.ts`, `server/src/routes/payrollTaxDeclarations.ts` — year-to-date import, all-or-nothing, no preview or undo today.
- `server/src/routes/payrollRuns.ts` — `transition()` approval guards, including the `statutoryWaiver` pattern.
- `server/src/middleware/supportGrantLimits.ts` — `GRANT_CLOSED` blocks `/payroll` for support grants.
- `server/src/services/outsideAccess.ts`, `server/src/middleware/rbac.ts` — CA access; rights come from the role, the grant caps apps.
- `server/src/services/hr/adapters.ts` — greytHR and Keka appear only as attendance adapters.
- `docs/ideation/2026-12-07-clor-platform-ideation.html` — idea 1 and the agreed order.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Parse in the browser, send mapped JSON rows.** The employee import already reads files with `readXlsx` (`packages/ui/src/utils/xlsx.js`) and `parseCsv` (`packages/ui/src/utils/csv.js`) and posts rows. Every step follows that, so the server never parses spreadsheets and the opening year-to-date route gains a JSON rows body beside its CSV text body.
- KTD2. **One mapping screen component, one saved-mapping table.** A shared `ColumnMapper` in `packages/ui` grows out of the mapping step in `apps/people/src/workforce/ImportEmployees.jsx` and its `guessImportColumns` seed. Saved mappings live in a new payroll-database table keyed by company, kind (`people`, `register`, `ytd`) and name. For `register`, the mapping also pairs register columns with CLOR component codes, which answers how the check matches lines when names differ.
- KTD3. **One payroll-side undo record for every step.** A new `PayrollImportBatch` table in the payroll database copies the shape of `ImportBatch` (created ids, earlier values of changed rows, `undoneAt`) with a `kind` field, plus the actor's user id and access type (member, outside access grant, support grant) for the run and the undo, each also written to the audit log. Undo follows R5. A row is restored only if its `updatedAt` still matches what the batch recorded; rows edited since are listed and left alone. The People step keeps its existing `ImportBatch` for People rows and adds a linked `PayrollImportBatch` for profile fields, because one write cannot span both databases; a linked People batch is undone only through the switch undo. Earlier-value snapshots hold no PAN or bank numbers (see KTD4) and are purged when the window closes.
- KTD4. **Bank details on existing profiles go through the maker-checker.** A new employee's first bank details are written directly. A change to bank details already on a profile becomes a pending `BankDetailChange`, the same as an edit in the UI, so the import is not a way around the bank check. Undo never writes bank fields: it cancels pending changes the batch created and clears bank fields only on profiles the batch created.
- KTD5. **The test run is an unpaid run that carries the check; the guard keys on switch state.** The test run is a `PayrollRun` marked as a switch test, which can never be approved, locked, paid or posted. The comparison result and each acceptance note are saved as JSON on it, tied to its `calculatedAt` like `statutoryWaiver`; a recalculation makes the result stale. A new guard in the approve branch of `transition()` in `server/src/routes/payrollRuns.ts` refuses approving any real run while the company's switch state has a stored register and no current, clean check. Companies that never stored a register see no change.
- KTD6. **Support grants open an explicit list of switch routes.** The client calls only `/payroll/switch/*` endpoints; they call the year-to-date import, structure preview, assignment and run-calculation code as services, never through the existing `/payroll/...` routes. In `server/src/middleware/supportGrantLimits.ts` an exception list of exact method and path pairs is checked before `GRANT_CLOSED`, with paths normalised first and `..` or encoded dot segments refused. Export patterns stay closed ahead of the exception. Switch responses mask PAN and bank numbers with the `payrollEmployees.ts` rule, and a support grant session never gets full values. (Governs R13.)
- KTD7. **Rule suggestions use the structure preview service.** The salary step groups people by the share each component takes of gross or basic, proposes a PERCENTAGE rule when most people agree within a small tolerance, and shows the result through the structure preview service before anything is saved.
- KTD8. **People outside a rule get a per-assignment component amount.** A new additive table holds a fixed amount for one component on one `SalaryAssignment`, and the calculator reads it before the structure's own rule. Chosen over one structure per distinct amount, which would make dozens of near-identical structures for a 200-person company.
- KTD9. **The stored register keeps only mapped pay columns.** PAN, bank and unmapped columns are dropped in the browser before upload. The stored register is deleted once the first real run is approved.

### High-Level Technical Design

```mermaid
flowchart TB
  F[Excel or CSV file] --> M[ColumnMapper in browser]
  S[(Saved mappings)] <--> M
  M --> P1[Step 1 People: dry run, commit]
  M --> P2[Step 2 Salaries: suggest rules, preview, commit]
  M --> P3[Step 3 Year-to-date: dry run, commit]
  P1 --> B[(PayrollImportBatch undo records)]
  P2 --> B
  P3 --> B
  P2 --> R[(Register kept for the check)]
  RUN[First payroll run calculated] --> C[Step 4 Check: compare every line]
  R --> C
  C --> J[(Result and notes on PayrollRun)]
  J --> G{Approve guard in transition}
  G -->|all fixed or accepted| A[Approved]
  G -->|open differences| X[Refused with list]
```

### Sequencing

U1 first (mapper and saved mappings), then U2 (path shell and undo record). U3, U4 and U5 can then run in any order. U6 needs U4 because it reads the stored register. U7 lands after U2 and before release of U3.

### System-Wide Impact

- **Security boundary:** U7 narrows the 14 Nov support-grant rule. The allow list must name switch paths only, and its test must prove the rest of Payroll stays closed.
- **Run approval:** U6 adds a guard to every approval, active only while a company has a stored register (KTD5).
- **Two databases:** U3 writes People and Payroll in two steps. A failure between them leaves people without profile fields; the step stays incomplete on the switch screen, naming those people, until a retry fills them.
- **Payroll engine:** KTD8 adds a per-assignment override that the calculator reads for every run, so existing calculator tests must still pass.

### Risks

- The payslip registers of greytHR and Keka are unverified. The mapper is generic (Key Decisions), and the risk is only in how well the guesses seed it.
- Suggested rules may fit poorly in companies with hand-set pay. KTD7 falls back to FIXED amounts, so structures stay correct even when no rule fits.

---

## Implementation Units

### U1. Shared column mapper and saved mappings

**Goal:** One screen to match file columns to CLOR fields, with mappings saved by name per company.

**Requirements:** R1, R2; AE5.

**Dependencies:** none.

**Files:**
- `packages/ui/src/components/ColumnMapper.jsx` (new), `packages/ui/src/components/ColumnMapper.test.jsx` (new)
- `apps/people/src/workforce/ImportEmployees.jsx`, `apps/people/src/workforce/round49.jsx`
- `server/prisma/payroll/schema.prisma`, new migration and `_rls` migration under `server/prisma/payroll/migrations/`
- `server/src/routes/payrollSwitch.ts` (new), `server/src/__tests__/payrollSwitchMappings.test.ts` (new)

**Approach:**
1. Lift the mapping step out of `ImportEmployees.jsx` into `ColumnMapper`, taking a field list and a guesser.
2. Add the saved-mapping table (KTD2) and list, save and delete routes under `/payroll/switch/mappings`.
3. Switch `ImportEmployees.jsx` to the shared component so People keeps working unchanged.

**Patterns to follow:** `ImportEmployees.jsx` mapping step; `PopupSelect`; additive migrations such as `server/prisma/payroll/migrations/20261231090000_offcycle_runs/`.

**Test scenarios:**
- A file with columns in any order maps to the right fields from the guesser.
- Saving a mapping named "greytHR register" and loading it on a second file restores every pairing.
- Covers AE5. A mapping saved by one user is listed for another user of the same company.
- A mapping from another company is never listed.
- Saving a second mapping with the same name and kind is refused.
- The People employee import still maps and imports as before.

**Verification:** the People import works through the shared mapper, and saved mappings round-trip by name.

### U2. Switch path screen and undo record

**Goal:** A four-step "Move your payroll to CLOR" screen in Payroll with progress, and the shared undo record every step uses.

**Requirements:** R4, R5; F1, F2; AE4, AE7.

**Dependencies:** U1.

**Files:**
- `apps/payroll/src/screens/MoveToClor.jsx` (new), `apps/payroll/src/screens/MoveToClor.test.jsx` (new)
- `apps/payroll/manifest.jsx`, `apps/payroll/src/screens.js`
- `server/prisma/payroll/schema.prisma`, new migration and `_rls` migration
- `server/src/routes/payrollSwitch.ts`, `server/src/services/payroll/switchUndo.ts` (new), `server/src/__tests__/payrollSwitchUndo.test.ts` (new)

**Approach:**
1. Add `PayrollImportBatch` (KTD3) and a small service to record, list and undo a batch, with the 24-hour and approved-run checks.
2. Track step progress in a JSON field on `PayrollSetting`, like `PeopleSetting.setupState`.
3. Add the screen under Settings → Setup in the manifest, link it from the setup checklist, and show each step's state, its last batch and an undo button.

**Patterns to follow:** `ImportBatch` and the undo route in `server/src/routes/people.ts`, including the compare-and-set claim; `PeopleSetting.setupState`; `server/src/routes/payrollSetup.ts`.

**Test scenarios:**
- A batch undone within 24 hours restores earlier values and deletes created rows.
- Covers AE7. Undo after 24 hours is refused with the reason.
- Covers AE7. Undo after the first run is approved is refused with the reason.
- Two undo requests at once undo the batch only once.
- A row edited after the import is left alone on undo and listed.
- The batch records who ran and who undid it, with their access type, and both appear in the audit log.
- Covers AE4. A CA whose grant lacks payroll cannot open the screen.
- A user without payroll settings rights sees the screen refused, not a blank page.

**Verification:** the screen shows four steps with live state, and undo follows R5.

### U3. People step with statutory and bank columns

**Goal:** Import people with PAN, UAN, ESI number and bank details, writing People and payroll profiles.

**Requirements:** R3, R6; KTD3, KTD4.

**Dependencies:** U1, U2.

**Files:**
- `server/src/services/importTemplates.ts`, `server/src/__tests__/importTemplates.test.ts`
- `server/src/routes/payrollSwitch.ts`, `server/src/services/payroll/switchPeople.ts` (new), `server/src/__tests__/payrollSwitchPeople.test.ts` (new)
- `server/src/routes/people.ts`
- `apps/payroll/src/screens/MoveToClor.jsx`, `apps/payroll/src/screens/MoveToClor.test.jsx`

**Approach:**
1. Add the six columns to the employee template, validated with `checkIdentifier` from `server/src/services/people/identifiers.ts`.
2. Run the existing employee import for People fields, then write profile fields to `EmployeePayrollProfile` and record a `PayrollImportBatch` linked to the People batch.
3. Route bank changes on existing profiles through `BankDetailChange` (KTD4) and say so in the preview.
4. Make the People undo route refuse a batch linked to a `PayrollImportBatch`, pointing to the switch undo (KTD3).

**Patterns to follow:** employee import dry run in `server/src/routes/people.ts`; `JoinStatutory` apply into the payroll profile; bank change flow in `server/src/routes/payrollEmployees.ts`.

**Test scenarios:**
- A row with a valid PAN, UAN, ESI number and IFSC creates the employee and fills the profile.
- A bad PAN or IFSC fails that row with a plain reason in the preview and writes nothing on commit for that row.
- A dry run writes nothing in either database.
- A new employee's bank details are saved directly.
- A changed bank account on an existing profile creates a pending bank change, not a direct edit.
- Undo removes created employees and restores earlier profile fields, cancels pending bank changes it created, and writes no bank field on existing profiles.
- Undoing a linked batch through the People import undo route is refused.
- A support grant session's preview shows masked PAN and bank numbers.
- A failure after the People write leaves a preview that names the people missing profile fields, and a retry fills them.

**Verification:** one file brings in people with statutory and bank fields, and undo reverses both databases.

### U4. Salary step from the payslip register

**Goal:** Build salary structures and assignments from last month's register, with suggested rules the user confirms.

**Requirements:** R3, R7, R8; AE3; KTD7, KTD8, KTD9.

**Dependencies:** U1, U2.

**Files:**
- `server/src/services/payroll/switchSalaries.ts` (new), `server/src/__tests__/payrollSwitchSalaries.test.ts` (new)
- `server/src/routes/payrollSwitch.ts`
- `server/prisma/payroll/schema.prisma`, new migration and `_rls` migration (stored register, per-assignment component amount)
- `server/src/services/payroll/engine/calculator.ts`, `server/src/__tests__/payrollCalculator.test.ts`
- `apps/payroll/src/screens/MoveToClor.jsx`, `apps/payroll/src/screens/MoveToClor.test.jsx`

**Approach:**
1. Map register columns to people and component codes through the `register` mapping (KTD2), and store only mapped pay columns (KTD9).
2. Suggest rules per KTD7 and return them with the people each rule does not fit.
3. On confirm, create the structure through the structure and assignment services, write per-assignment amounts for people outside a rule (KTD8), and record a `PayrollImportBatch`.
4. Teach the calculator to read the per-assignment amount before the structure rule.

**Patterns to follow:** `server/src/routes/payrollStructures.ts` create and preview; `server/src/routes/payrollAssignments.ts`, including its minimum wage check; `SalaryAssignment` new-row-per-change rule.

**Execution note:** start with tests for the rule suggestion on fixed sample registers; it is the part most likely to be wrong.

**Test scenarios:**
- Covers AE3. Basic at 40% of gross for 180 of 200 people suggests a 40% rule and names the 20 who differ.
- A component with no common share gets per-assignment amounts for everyone.
- An employee with a per-assignment amount is paid that amount, and an employee without one follows the structure rule.
- PAN and bank columns in the uploaded file are not stored.
- Nothing is saved until the user confirms.
- Confirmed structures, when previewed, reproduce each person's register amounts.
- A register row for an unknown employee code fails that row with a reason.
- A salary under the minimum wage is flagged in the preview.
- Undo removes the created structure and assignments.

**Verification:** a register produces structures whose preview matches the register for every person.

### U5. Year-to-date step with preview and undo

**Goal:** The opening year-to-date import reads mapped rows, previews changes, and can be undone.

**Requirements:** R3, R5, R9, R14.

**Dependencies:** U1, U2.

**Files:**
- `server/src/routes/payrollTaxDeclarations.ts`, `server/src/services/payroll/openingYtd.ts`
- `server/src/routes/payrollSwitch.ts`
- `server/src/__tests__/payrollOpeningYtd.test.ts` (existing or new)
- `apps/payroll/src/screens/MoveToClor.jsx`, `apps/payroll/src/screens/MoveToClor.test.jsx`

**Approach:**
1. Accept JSON rows beside the CSV text body (KTD1) and add a dry run that returns every row's result.
2. Record a `PayrollImportBatch` on commit and keep the all-or-nothing write.
3. Expose dry run and commit under `/payroll/switch/ytd` (KTD6), and require totals to run through the month before the register's month (R14).

**Patterns to follow:** `checkOpening` and the existing import route; the employee import dry run.

**Test scenarios:**
- A dry run lists every row's result and writes nothing.
- One bad row still saves nothing on commit, as today.
- The existing CSV body keeps working.
- Undo restores the earlier year-to-date figures or removes new ones.
- Totals whose last month is the register's month are refused with the reason.

**Verification:** year-to-date figures come in through the mapper with a preview and can be undone.

### U6. First-run check and approval guard

**Goal:** Calculate an unpaid test run for the register's month, compare it line by line, explain differences, and block the first real run's approval until each is fixed or accepted.

**Requirements:** R10, R11, R12; AE1, AE2, AE6; KTD5.

**Dependencies:** U4.

**Files:**
- `server/src/services/payroll/switchCheck.ts` (new), `server/src/__tests__/payrollSwitchCheck.test.ts` (new)
- `server/src/routes/payrollSwitch.ts`, `server/src/routes/payrollRuns.ts`
- `server/prisma/payroll/schema.prisma`, new migration
- `apps/payroll/src/screens/MoveToClor.jsx`, `apps/payroll/src/screens/MoveToClor.test.jsx`

**Approach:**
1. Create and calculate the test run through the run service from `/payroll/switch/check`, and refuse approve, lock, pay and post on it (KTD5).
2. Compare `SalarySlipLine` amounts with stored register rows per employee and component, using the register mapping for names.
3. Give a likely reason: rounding under ₹1, a missing component, or a mid-month joiner when `fullAmount` matches the register.
4. Save the result and notes on the test run, add the approve guard in `transition()`, and delete the stored register when the first real run is approved (KTD9).

**Patterns to follow:** `statutoryWaiver` on `PayrollRun` and its guard in `server/src/routes/payrollRuns.ts`; `PayrollCalculationTrace` for reasons.

**Test scenarios:**
- Covers AE1. A ₹12 net pay gap is listed, and approval of the first real run is refused until it is fixed or accepted with a note.
- The test run can never be approved, locked, paid or posted.
- With a stored register but no check run yet, approving a real run is refused.
- Covers AE2. A gap under ₹1 shows rounding as the likely reason.
- A joiner whose `fullAmount` matches the register shows mid-month joiner.
- A component in the register but missing in CLOR shows missing component.
- Accepting without a note is refused.
- Recalculating the run makes earlier acceptances stale, and the check runs again.
- A company that never stored a register approves runs exactly as today.
- The stored register is deleted once the first real run is approved.
- Accepted differences and notes remain readable after approval.

**Verification:** approval of a switch run is blocked until every difference is fixed or accepted, and other runs are unaffected.

### U7. Support grant access to the switch steps

**Goal:** CLOR staff on an approved support grant can use the four switch steps and nothing else in Payroll.

**Requirements:** R13; AE6; KTD6.

**Dependencies:** U2.

**Files:**
- `server/src/middleware/supportGrantLimits.ts`, `server/src/__tests__/supportGrantLimits.test.ts`
- `docs/workspace/SUPPORT_GRANTS.md`

**Approach:**
1. Add the exception list of exact switch method and path pairs, checked before `GRANT_CLOSED` (KTD6).
2. Allow the People step's identifier writes only through the switch route, not the People statutory pages.
3. Record the change and the owner's 7 Dec decision in `SUPPORT_GRANTS.md`.

**Patterns to follow:** existing `GRANT_CLOSED` patterns and their tests.

**Test scenarios:**
- Covers AE6. A support grant session can call each switch route.
- Covers AE6. The same session is refused on pay runs, structures, payslips and exports.
- A read-only grant cannot commit or undo a switch step.
- Without a grant, staff reach nothing.
- `/payroll/switchX`, `/payroll/switch/../runs` and its encoded forms are refused.
- A switch path not on the list is refused.
- Exports stay refused under `/payroll/switch/`.

**Verification:** staff on a grant complete the path, and the rest of Payroll stays closed.

---

## Verification Contract

| Check | Applies to | Done signal |
|---|---|---|
| Server tests for each new `server/src/__tests__/payrollSwitch*.test.ts` file plus `supportGrantLimits.test.ts`, `importTemplates.test.ts`, `payrollOpeningYtd` tests, against Postgres 5434 | U1–U7 | all pass |
| Existing approval guard tests: `payrollRun.test.ts`, `payrollGuards.test.ts`, `payrollRunProtection.test.ts` | U6 | still pass |
| Client tests next to each changed screen (`ColumnMapper.test.jsx`, `MoveToClor.test.jsx`, People import tests) | U1–U6 | all pass |
| Lint and the repo's CI checks, with the full-suite label before release | all | green |
| Browser test of the four steps on a sample company with a 200-row register | all | every step works and the check blocks then allows approval |
| Screens checked against `DESIGN.md` | U1–U6 | matches |

---

## Definition of Done

- Every unit's verification holds, and every test in the Verification Contract passes.
- Migrations are additive, with `_rls` companions for new tables.
- Runs without a switch check approve exactly as before.
- Support grants open only the listed `/payroll/switch/` routes, and never see full PAN or bank numbers.
- The test run is never paid, and the stored register is gone after the first real run is approved.
- No experimental or abandoned code is left in the diff.

---

## Scope notes for implementers

**Considered and not built**

- A file size or row limit on uploads. The browser already parses the file, and a 200-person register is small. Revisit if real files run to many thousands of rows.
- Background processing for large imports, for the same reason.

**Deferred to implementation**

- The exact tolerance for "most people agree" in rule suggestions (KTD7), set from test registers.
- Exact JSON shapes for the stored register and the check result.
