# Company activity by branch

## Review one month

1. In Admin Centre open Security → Audit log → This company. Choose a branch and choose dates. The reporting day starts at midnight in India. A change belongs to the branch recorded on the event.
2. The count includes every matching event. Click the total to focus the list. Click a change type, record or app in the summary to review those events at the same cut-off time. Most active describes people in the rows loaded so far. Refresh to include newer changes.
3. Open Saved view and CSV columns. Save a default for this company and sign-in on this device. Pick a rolling range to move it forward automatically. Use fixed dates for a particular month. Search text and people cannot be included in a saved view or copied link.
4. To share the filters, choose one branch and copy its link privately. The recipient must have access to the same company and branch. The report is read again on open. The link does not contain records or grant access. Use Show my available branches if the original view no longer opens.
5. To download, choose columns and Export. Every selected branch requires both view and export permissions. A recheck happens on every page. If access changes or the count cannot be verified, refresh before trying again. No partial file is produced. Keep sensitive documents and even filtered downloads private. Names may appear in several fields.

## Checks

- Use a disposable company with two branches. Enter records just outside February and exactly on each boundary. Include equal timestamps and at least 201 matching changes. Compare the report count, filters, drill-down, saved default, copied link and rows in the CSV. No event from the other branch should appear.
- With a second user, grant membership in both branches and permission to read activity in only one. Confirm names, filter options, totals and search results are limited accordingly. Try export without export permission. Check both the page and the direct request.
- Remove a branch assignment after opening the link with a warm permission cache. Retry the link, the next page, filter options and a pending download. Confirm the old rows disappear on refusal. Verify a link for a different company cannot fall back to that company's full view.
- Check the phone layout, keyboard controls, retry, an empty filter and clipboard refusal. A viewer should still be able to read when exporting is unavailable.

## Rollout

Release the platform API before the web app. No new database migration. Existing document callers retain UTC date filtering. The reporting screen requests whole Indian days. Existing masking rules still apply. Verify response times for large companies and browser memory on large downloads, then repeat with approved signed-in users. This change does not send scheduled messages.

## Events with no recorded branch

Some employee app approvals have no branch on the original event. Leave Branch at All available to review them. These entries show “No branch recorded” only for readers with company-wide audit permission and access to every branch. Export also requires company-wide export permission. A single branch report always excludes them.

Verify the original manager is named on an approval in the employee app. Remove access to a branch and check that unassigned events disappear from the report, search results, filter choices and downloads. If company permissions change during export, discard the incomplete file even when the branch list stays the same.
