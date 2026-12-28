# Console release verification

Use **Console → Releases → What customers can use**. A successful build, an approval and a published version answer different questions. A green public site check still needs someone to try the changed task. Use an approved test company. Never send a message, post an invoice or move customers during this check.

## First shift exercise

Use a Viewer and simulated results. Keep the service healthy and give Ops a different version from the other four platform apps. Leave an owner review waiting.

1. From **Daily overview**, check that the first action names Ops. The release desk should count four matching apps. Open **Which apps are live?** with the keyboard. The help search for “is it live?” should reach the same heading, **What customers can use**.
2. Check that the Ops warning and owner review are both visible. Open **Platform apps** and identify the different version. A successful version check still needs a signed-in task result.
3. Simulate an unreachable Ops page, then an Ops page with a broken script and the right version number. Neither counts as a match. The first needs verification. The second needs an engineer. An active service alarm still comes first.
4. On a local test fixture with handover enabled, verify that the handover keeps both the problem and the pending decision. Check that private notes, staff names and GitHub links stay out. Practice mode must keep copying disabled.
5. Leave the overview open for five minutes. Check that the count disappears until you refresh.

## When an update looks slow

Ask a Viewer to search for “slow after the update”. Open Release health. Compare the release time with the first report and ask whether the two events prove a cause. In practice mode, no one should be contacted.

- Show a responding service with a warning about failed actions. The Viewer should recognise that saving may fail and follow the warning to Monitoring. Repeat with an Engineer and an Owner. Check who investigates and who decides whether to pause further releases.
- Try low traffic, incomplete timing data and a failed refresh. None justifies an all-clear. Leave the page open for five minutes. Previous advice should disappear until a fresh check succeeds.
- With a verified service, follow Check published pages. Ask Support to check for an existing record before safely repeating the affected task after sign-in.

## What to check

1. Match the target with the reviewed commit. A main branch change limited to the release record uses the associated release tag. If the service and the release record disagree, ask Engineering to check the traffic and rollback history.
2. Check the shared service, then expand Platform apps to compare Admin Centre, Ops, People, Payroll and Attendance. Check standalone Books, Console and the public website separately. Open the matching GitHub run when available. Check its destinations and whether publishing was skipped. Only the designated owner may approve production.
3. If **Partial** appears, give the release owner the affected address, version and time. Keep the release open. **Unknown** means evidence is missing. Ask Engineering to check the address directly. Older builds may lack a version marker.
4. Viewers can inspect the evidence. An engineer or owner signs in with the intended role and tries the changed task. Record the outcome and a brief description without personal information. For the public website, check the page and links in a private window. The result is a manual report. A sign-in page or a background public check cannot record a successful task.
5. Only an owner may exclude an unchanged destination, with a reason. This changes the checklist only. A failed or mixed deployment cannot be excluded. If an on-site connector is required, leave it open. Ask the office administrator to confirm the installed version and last sync. This page has no installation feed.
6. After a failure, send the details to Engineering. Follow the recovery instructions in that row. Check the affected destination again. API rollback does not restore the website, on-site software or the previous database schema. Review the audit log for earlier decisions.

## When GitHub shows only part of an update

Use a Viewer in a practice environment. Check **Daily overview**, **Pull requests** and **Releases** without starting an update.

- Open a draft with 409 changed files. If only 100 are available, the row should say **Partial list**. Open the row to see both numbers. Ask the owner to read the full comparison on GitHub. A passing test only describes the test result.
- Compare a change titled “Check the calendar (#656)” with one called “Merge pull request #660” followed by a description. Look for both numbers and readable titles. A saved change without a number should still prompt a review.
- Simulate a partial comparison without any proposal titles. Ask the participant what could be missing and who can verify it. A failed refresh or missing release record should leave the result unknown.
- Try a complete comparison where only the release record changed. Check that the list clears. Verify the actual destinations separately before telling a client what they can use.

## When the service updates first

Use a Viewer with simulated results. Keep alarms clear and mark standalone Books as intentionally unchanged.

1. Set the shared service to the target and all five platform apps to the previous version. With no decision waiting, Daily overview should say **Only part of the update is confirmed**. Follow **See release checks** by keyboard and confirm the count is zero of five.
2. Add a waiting owner decision. It should take priority on Daily overview. The private handover should include both the decision and the pending platform apps. It should omit the excluded Books release, staff names and release notes.
3. Remove the decision and omit the publication response while leaving other results healthy. Confirm **Release version unknown**, open the unavailable details and refresh. No outage or successful release should be inferred.
4. Match the planned versions and leave a task untested. Confirm **The update still needs testing**. Supply the final successful check, refresh and confirm the message clears. Verify the original client task with Support before reporting recovery.

## Admin Centre shows a different version

**Decision for each release and shift change** — Can Support tell clients the new task is available? The Viewer checks the evidence. The release owner reviews the web files. The web team publishes only approved destinations. A tester with the right access checks the task.

1. Set the shared service, Ops, People, Attendance and Payroll to the target. Keep Admin Centre on a different version, with a matching web review waiting. From Daily overview check **4 of 5**, **Check Admin Centre** and **See web review**. Follow the link with Enter. Check the target and the exact GitHub review. A separate Books-only review must never be presented as approval for Admin Centre.
2. Open **Platform apps**. Confirm the address is app.clor.in. The web team checks the page version and its linked script there. A successful upload to the shared Pages project or a text file alone cannot confirm the separate Admin Centre Worker. A Viewer cannot record a pass or change the plan.
3. Prepare a private shift handover. Replace the web review with another waiting review of the same version, then try copying immediately. Check that Console stops the copy and offers **Refresh handover**. A fresh note should identify Admin Centre and the responsible team without copying GitHub links, version numbers or staff names.
4. Simulate approval without changing the page. Confirm Console still points to the web team. Once the page matches, check that the version warning clears. Verify a real sign-in and the changed task on the intended company before reporting success. Keep Books, Console and connectors separate.

### Check the separate Admin Centre package

The shared Pages upload serves ops.clor.in. The static Worker configured in
`deploy/books/platform-worker.jsonc` serves app.clor.in, including its alternate
Ops links. Check the approved **platform-frontend** archive for the intended
main revision. A Books-only run cannot provide it. Compare the archive digest
with GitHub and both page stamps with the requested revision. The archive
contains `index.html`, `ops.html`, the release text file and the same hashed
scripts. The Pages controls `_worker.js` and `_routes.json` must be absent.
Keep the original archive and the previous Worker version for recovery.

With a private local copy, open the addresses below with JavaScript disabled
first. Then enable it and repeat with a fresh signed-out browser.

| Path on app.clor.in | Expected result |
| --- | --- |
| `/` | Admin Centre title and preview, then the client sign-in |
| `/ops` and `/ops/` | Ops title and preview with the same version, then staff sign-in |
| `/ops/forgot-password` | Ops preview and the password recovery screen without submitting a request |
| `/ops-info` | Admin Centre preview because the path is outside Ops |

Confirm the original query and fragment survive. Check that preview URLs
exclude both. Verify that the People invitation redirects still reach the
intended service with synthetic links. Stop on a different version, a script
returning HTML, or an incorrect sign-in page. The release owner reviews the
files before the web team publishes to the approved address. Recheck the
actual address and the signed-in task afterwards. The Books and Console
destinations have separate checks.

## Local regression checks

Run the Console API suite with an isolated test database, then the Console web suite. From a clean checkout build the platform, standalone Books, Console and the website. Check that the HTML head of each includes the corresponding clor-release marker with the full commit. A modified checkout or archive must not claim a verified commit.

Use simulated cloud and GitHub responses and local build files for browser rehearsal. Assign an older version to Ops alone. Confirm **Partial**, an Ops warning and the matching web review. A Books-only run must never be offered for Ops. Try an HTML response in place of the script and an empty script. Both must show a problem. With a Viewer, check that no result or scope buttons are present. With an Engineer, record a task result. With an Owner, exclude and restore an unchanged connector. Verify that no publish action ran. Repeat at phone and desktop widths.

## Limits

A marker identifies the source of the served HTML. The entry script check samples the beginning of the response. Neither proves every file is current or that a signed-in task works. The Console page and Console service have separate versions. The page marker comes from HTML. The service reads its own build stamp. Test real hosting, signed-in tasks and office installations during the approved release. Keep those results separate from local rehearsal.

## Can staff use the updated Console?

1. As a Viewer, open **Releases → What customers can use**. Expand **Console page** and **Console service**. A matching page with an unknown or older service must leave the update unconfirmed. Ask Engineering to check sign-in and the shift schedule. Keep a working owner session open.
2. In a private test release, load a previous service response without its version. Repeat with a short version and then the matching full version. Confirm that an incomplete version offers no pass. Verify an older tab still renders its original rows. Refresh it before making a decision.
3. Check the duty schedule as a Viewer. Verify the actual agreed contacts and absence of editing controls. An engineer can record the result, and only a release owner can leave a known older version unchanged. If staff cannot confirm coverage, use the shift lead.
4. While the engineer reviews a result, change the test service and leave the page unchanged. Saving the old result must fail. Repeat by changing only the page. Keep both old entries in history and require fresh checks for the new combination.
