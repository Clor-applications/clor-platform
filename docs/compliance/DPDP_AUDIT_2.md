# Audit 2 rollout for People and Attendance

This change covers the seven reproducible findings from the 1 January 2027 review. It requires one People database migration. Use an isolated environment and synthetic employees for the first run.

## Before switching versions

1. Review outstanding grievances, open breaches, active holds and reader queues with their owners. Record counts and case IDs in the approved system. Keep biometric payloads and employee details out of logs and tickets.
2. Confirm the backup and restore procedure, then drain old API instances, reader handlers and jobs. Old readers of the queue cannot interpret the new references. Avoid mixed versions during the transition.
3. Generate the People client from the updated schema during the build. Apply `20270106150000_privacy_controls` through the existing People migration process with access to every affected tenant. Check the changed row counts against the inventory before starting the new workers.
4. Start the matching API, worker and web builds. Verify that the retention job and mail retry worker run. If the cutover fails, pause processing and roll forward. Reverting the application cannot recover stripped biometric payloads or restore the old deadlines.

## Checks after the migration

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
