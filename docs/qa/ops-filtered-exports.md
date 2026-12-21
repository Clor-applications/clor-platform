# Ops list downloads

## Staff walkthrough

1. Open **Demo requests** or **Users**. Narrow the list to the people you need. An export includes every matching page, even when you have ticked just one row.
2. Choose **Export CSV**. Check the count and column names. Choose **Cancel** to leave without requesting a file. For leads, hide optional columns through **Manage view** first. Only the email or phone shown on the list is included. Private notes and messages stay out.
3. Choose **Download CSV**. Confirm your sign-in if asked. If the list changed, choose **Refresh results** and review it again. For more than 5,000 matches, narrow the filters. No partial file is offered.
4. Keep the file in an approved private location. A local copy stays on your device after access changes. Delete it when the task is finished. The server keeps an audit entry without storing a downloadable file or a link.

## Release checks

Use disposable identities and leads. Do not send anything to a customer.

- Sales, Support, Finance and staff owners can request demo exports after sign-in confirmation. Read-only staff retain their Users download and cannot request a demo download. Remove a staff member’s access after opening the list and verify that a new request fails.
- Select an India follow-up date covering 27 open leads. Start on page two. Confirm the full count, date boundary, ordering, one contact per lead and absence of hidden fields. Change a lead on the visible page or reassign it while the review is open. Refresh and try again.
- Use 51 matching users with long emails, including a name with commas and quotes. Verify both pages in name order. Test the single sign-on list with 5,001 matches. Confirm page 101 has one person and a request for the first 5,000 is refused.
- Inspect CSV values as text. Check leading spaces followed by a formula, an international phone prefix and a tab. Try a network failure, a duplicate row, leaving the page and changing filters during download. No stale or incomplete file should be created.
- Check the Staff audit log for the requester, time, count and filter settings. Search text and lead source values must stay out of the entry. It records a request for data. It cannot confirm what happened on a staff device.
- Check Cancel receives keyboard focus. Test Tab, Shift+Tab and Escape. Check the review, privacy guidance and retry controls at 320, 390, 768 and 1280 pixels.

## Deployment

Deploy the personal demo lists prerequisite first. This change needs no additional migration. Publish the API before the shared web app and check both routes with approved staff accounts. Roll back the web app first. A client running against an older API must reject a paged answer as an export.
