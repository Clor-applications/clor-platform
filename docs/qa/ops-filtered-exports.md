# Ops list downloads

## Staff walkthrough

1. Open **Demo requests** or **Users**. Narrow the list to the people you need. Check the owner and date range in India time. Use **Manage view** to hide optional demo columns.
2. In **Users**, tick only the names you need on this page. **Export CSV** then includes just those people. Choose **Clear selection** to download a page or a full list. In both lists, **This page only** is selected first when several pages match. Choose **All matching rows** only if needed. Above 5,000 matches, narrow the filters for a complete file.
3. Check the number of clients who declined trial follow-ups in the selected rows. Their records stay in the report. Keep trial calls stopped. Only return a separate call the client requested after checking the latest request and owner in Ops.
4. Choose **Download CSV**. Confirm your sign-in if asked. If the list changed, choose **Refresh results**. Recheck the selection, even if the total stayed the same. **Cancel** requests no file. A demo file contains one email or phone for each request. Hidden columns and private notes stay out.
5. Compare the row count without the heading. A page download includes its page number in the file name. Keep the file in an approved private location. Local copies remain after access changes. Delete them when the task is finished.

## A client stops trial follow-ups on another page

Use a private test account. Keep outbound delivery off.

1. Prepare 26 matching requests. Put a linked trial on the last page with a separate promised callback. Keep a Sales user on page 1. Choose **All matching rows** and leave the confirmation open.
2. Have a second staff member record the client's refusal in Renewals. Confirm the old selection. The download must stop without a file or successful export entry. Try reassignment separately with the same total. Check **Export CSV** stays unavailable until **Refresh results**.
3. Refresh and compare the selected page with all matching rows. The first 25 have no declined trial. The full 26 have one. Download the full list and then page 2 alone. Compare the final row including the stopped trial and separate callback. Check **Staff audit** and its CSV show **All matching rows** and **Page 2 only** with the correct counts. Lead sources, private notes, contact details and the list version must stay out of the recorded filters.
4. Check the last page of 5,001 matches. Page 201 contains one row. A full file must be unavailable. Revoke the operator's export permission while the confirmation is open and check the service refuses the request.
5. In Console, search **demo download** as a Viewer. Compare all five outcomes. Explain who can check the list and why a missing page or a stopped trial matters. Prepare the Sales note without sending it. Keep the search text, personal data and CSV out of the handover.

## Check the user directory before sharing a file

Support checks the directory on request. Confirm the business purpose and choose the smallest useful file. Read-only Ops staff can download users. Console alone cannot access the directory. No file grants or removes access.

1. Create 51 sample people under one filter. Give a person an older single sign-on event followed by a successful password login. Give another person a more recent failed attempt after a successful single sign-on. **Last sign-in via SSO** should include only the second of these two. Verify that unrecorded methods are labelled and SMS is distinct from an authenticator app.
2. Use separate test records for **Active**, **Never signed in**, **Suspended**, **No membership**, **Locked**, **Left** and **Deactivated**. Each list should show only that status. A person with one active membership and one suspended membership may appear as active. Check the intended company with the account owner before advising the client.
3. Sort by name. Tick the third person, then the first. Review two selected users and compare the file with the two records in list order. Check the other 49 stay out. Select all on one page and check only that page is selected. Refresh or change a filter to clear old selections.
4. Clear the ticks. Choose **All matching rows**. With the confirmation open, change the last person's account role in a second session. Keep the number of matches and first page unchanged. The download must stop without a file. Choose **Refresh results**. Compare the fresh 51-row file with the last page alone. Staff audit should distinguish selected people, page number and all rows without contact data.
5. Confirm page 101 of 5,001 can be saved alone. A full download must be unavailable until the list is narrowed. Check the complete file at 5,000. Remove staff access before confirming and check the service refuses the request.
6. As a Console Viewer, search **directory download** and check the five answers. Prepare a Support note without sending it. Keep the search, file, selected positions and personal information private.

## Release checks

Use disposable identities and leads. Do not send anything to a customer.

- Sales, Support, Finance and staff owners can request demo exports after sign-in confirmation. Read-only staff retain their Users download and cannot request a demo download. Remove a staff member’s access after opening the list and verify that a new request fails.
- Select an India follow-up date covering 27 open leads. Start on page two. Confirm the full count, date boundary, ordering, one contact per lead and absence of hidden fields. Change a lead on the visible page or reassign it while the review is open. Refresh and try again.
- Use 51 matching users with long emails, including a name with commas and quotes. Verify both pages in name order. Test the single sign-on list with 5,001 matches. Confirm page 101 has one person and a request for the first 5,000 is refused.
- Inspect CSV values as text. Check leading spaces followed by a formula, an international phone prefix and a tab. Try a network failure, a duplicate row, leaving the page and changing filters during download. No stale or incomplete file should be created.
- Check the Staff audit log for the requester, time, count and filter settings. Search text and lead source values must stay out of the entry. It records a request for data. It cannot confirm what happened on a staff device.
- Check Cancel receives keyboard focus. Test Tab, Shift+Tab and Escape. Check the review, privacy guidance and retry controls at 320, 390, 768 and 1280 pixels.

## Deployment

Deploy the personal demo lists prerequisite first. This change needs no additional migration. Publish the API before the shared web app. Older Ops tabs must refresh because they lack the selection version for both downloads. A newer tab without a matching service must withhold the download. Verify both routes with approved staff accounts and publish Console separately. Roll back the web app first. A client running against an older API must reject a paged answer as an export.
