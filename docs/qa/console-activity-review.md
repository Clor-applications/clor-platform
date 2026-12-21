# Reading Console history

Open Access and history → Audit log. Choose the first and last day in India time and select Show dates. The last day is included. A timestamp tells you when the newest entries were checked. Refresh starts again with the newest entries in that range.

Search by action, person, reason or reference. The search, counts, sorting and failure filter cover the entries loaded so far. Select Load earlier entries until you have the period you need. Each request adds up to 200 entries. An empty search while more entries are available is inconclusive.

Open the row for its meaning, possible customer impact, next check and internal reference. A request is written before work starts. A later failure can refer to the same attempt. Check the matching run and the affected task with the responsible engineer. Keep private notes and technical details inside Console. For an unexpected access change, alert the owner promptly.

## Checks before release

- Release the Console service before its web build. The older service cannot confirm date filtering. No schema changes. No customer app or production action is required.
- Sign in as a Viewer. Check that dates at midnight and the last second of the day are included. Confirm an entry older than 200 records can be found. Remove access between pages and verify existing rows disappear on the next denied read.
- Open a failed request, a recorded request, an access change and a practice result. Ask a new operator what changed, who could be affected, what evidence is missing and whom to contact. Repeat with an owner. Verify no action is triggered by reading history.
- On a narrow screen and keyboard, check date entry, search, paging, focus after closing details and recovery after a dropped connection. Verify the live build and the worker version separately from these local checks.
