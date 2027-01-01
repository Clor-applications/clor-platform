# Audit 2 rollout for People and Attendance

This rollout covers the seven original findings and six follow-up items. The combined change requires two People database migrations. Use an isolated environment and synthetic employees for the first run.

## Before switching versions

1. Review outstanding grievances, open breaches, active holds and reader queues with their owners. Record counts and case IDs in the approved system. Keep biometric payloads and employee details out of logs and tickets.
2. Confirm the backup and restore procedure, then drain old API instances, reader handlers and jobs. Old readers of the queue cannot interpret the new references. Avoid mixed versions during the transition.
3. Generate the People client from the updated schema during the build. Apply `20270106150000_privacy_controls` and then `20270106160000_optional_permissions` through the existing People migration process with access to every affected tenant. Check the changed row counts against the inventory before starting the new workers.
4. Start the matching API, worker and web builds. Verify that the retention job and mail retry worker run. If the cutover fails, pause processing and roll forward. Reverting the application cannot recover stripped biometric payloads or restore the old deadlines.

## What employees and operators need to know

- Tell employees before cutover that they must opt in separately to optional phone location and biometric copying. Confirm that they can access the employee portal and have another attendance option. Under My data, open the notice, acknowledge it, then choose each permission. HR must enable the option first. Both require a verified adult date of birth. Consent records identify the person, purpose, decision, notice version, English notice language, source and time.
- The second migration retires every existing server template. This prevents an earlier copy from becoming active again. Check holds and record counts before running cleanup. Cleanup removes eligible retired records outside holds. A retired slot cannot accept a new template until it is cleared. Verify fresh enrolment or a new reader upload after opt-in. Physical readers retain their own enrolments.
- Employee field coordinates now appear inside Attendance. Automatic address lookup and outbound map links for punch locations are removed. Site configuration still uses maps. Employee downloads include retained attendance days, field addresses, attempts, corrections, leave and privacy requests. Other records remain available through HR.
- Staff Ops shows completion only when every affected customer has an administrator and all targeted sends succeeded. Check and retry reconciles existing outbox jobs. Review earlier Ops incidents against delivery evidence separately. Historical completion flags are unchanged.
- The shared privacy notice describes the current sign-in history default of no automatic deletion and a minimum of 366 days if configured. Confirm the actual setting with the operator. No retention schedule is changed by that wording.

## Checks after the migrations

| Area | Expected result |
| --- | --- |
| Phone punches | The shared web card asks for a location only on user action. A minor or employee with phone punching disabled leaves no coordinates or accuracy in refusal logs. Test both employee entry points. |
| Biometric copies | Missing or invalid dates of birth, minors, unmatched IDs, leavers and withdrawn consent block transfers. Offer a non-biometric attendance option. Re-enable copying only with appropriate authorisation. Test a new authorised transfer on two compatible readers. |
| Reader backlog | Legacy biometric commands awaiting delivery or acknowledgement are cancelled. Historical payloads are stripped unless held. Check pending work after hold release and the next cleanup. For transfers already received by a physical reader, follow the device removal procedure and verify the result separately. |
| Legal holds | An active People hold blocks employee anonymisation and company deletion. Check the last completed closure step before an authorised retry after release. |
| Breach register | Review old open cases before using Notify. Legacy aggregate counts cannot identify who was contacted. Record verified alternate contact with a reference. Confirm both Board timestamps and every recipient before closing. A successful mail send records transport acceptance only. Verify final delivery and filings separately. |
| Location retention | Check the configured period (395 days by default, minimum 366). After cleanup, confirm expired addresses, coordinates and accuracy are gone from unheld punches and attempts. Review organisations missing attendance settings separately. |
| Grievances | A pending grievance is due no later than 30 days after creation. Check for newly overdue cases immediately. Earlier deadlines remain unchanged. Verify the updated employee notice and acknowledgement. |

## Remaining operational evidence

Keep separate evidence for device removal, map and mail providers, backup expiry and restore, translated notices, policy approvals and the deployed retention settings. Passing local tests alone does not establish compliance or prove that historical copies have been removed.

## First AWS release

Use Go with web publishing enabled during the agreed maintenance window. Stage alone and API-only mode cannot complete this transition. Confirm the verified RDS snapshot in the release log. The release checks the current revision and candidate image, then stops the ticker, preview and API before applying migrations. Requests can fail during this pause across all apps. The same host command checks readiness and starts the new version. Later compatible releases use the usual rolling procedure.

If the command stops after the pause, check the release log, running containers and migration state immediately. Keep pre-consent handlers stopped. A failed migration may need database recovery before a retry. A failed readiness check needs a corrected build. Verify the actual serving version and the web deployment separately. Do not restore an old application image against upgraded data.
