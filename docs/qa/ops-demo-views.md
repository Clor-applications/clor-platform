# Personal demo lists in Ops

## Staff walkthrough

1. Open **Demo requests** and choose **My overdue follow-ups**. Calls due today stay out of this list until the next day in India. The oldest late call appears first.
2. Choose **Manage view**. Select the dates to check, choose columns and pick **Apply once**. Check the count and date range. Clear the filters to return to everyone’s requests.
3. Enter a short name without client details. Check **Open this view by default** and save. The sign-in confirmation for staff changes still applies. Reopen Demo requests after signing in. The first page should show the latest matches.
4. Open a scheduled demo from another page. Its link takes priority over the default. Return to the list and select the saved view again. Change the name or columns using **Update view**. Remove it after testing. The leads and appointments should remain.
5. Choose **My demos awaiting an outcome**. This list uses start times that have passed. Check with the host before recording a successful meeting.

## Checks before release

Use disposable staff accounts and leads. No real client needs to be contacted.

- Verify the first and last minutes of an India date and the first minute of the following day. Test the date received, follow-up date and demo date independently. The selected range includes the start and end days. Leave both empty to keep the overdue list current.
- With 26 qualifying leads, check the first 25 and the last one separately. Hand one to a colleague and refresh. Counts beside each menu choice use the other filters. A closed lead should disappear from overdue calls.
- Clear filters, reload, return from a lead and open a link with different filters. The saved name stays out of the URL. The date, source, columns and list choices can be part of a link. A recipient's own account determines who “My” refers to.
- Try the same list with another operator, a changed role and a deactivated staff account. Operators with read-only access can filter once. They cannot save. A person without staff access cannot open the list.
- Save concurrently in two windows. The second window must reload before it overwrites a newer version. Interrupt loading and check that the user can retry. Confirm there is no silent switch from a personal default to everyone's list.
- Each operator can keep up to 12 views per role. The service stores their labels, filters and optional column keys. It does not store a snapshot of leads. Removing the operator deletes their settings.

## Release order

Apply the additive platform migration `20270114090000_operator_demo_views` before the API. Verify the operator routes before publishing the shared web app. On rollback, restore the older web app first and leave the new table intact. Check an approved signed-in Sales user and a read-only user after publication.
