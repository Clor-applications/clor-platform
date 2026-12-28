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
- With 26 qualifying leads, check the first 25 and the last one separately. Hand one to a colleague and refresh. Counts beside each menu choice use the other filters. Marking a lead **Not a fit** clears its dates. Starting a trial keeps its promised callback.
- Clear filters, reload, return from a lead and open a link with different filters. The saved name stays out of the URL. The date, source, columns and list choices can be part of a link. A recipient's own account determines who “My” refers to.
- Try the same list with another operator, a changed role and a deactivated staff account. Operators with read-only access can filter once. They cannot save. A person without staff access cannot open the list.
- Save concurrently in two windows. The second window must reload before it overwrites a newer version. Interrupt loading and check that the user can retry. Confirm there is no silent switch from a personal default to everyone's list.
- Each operator can keep up to 12 views per role. The service stores their labels, filters and optional column keys. It does not store a snapshot of leads. Removing the operator deletes their settings.

## Callbacks after a trial starts

1. On a test request, save a callback and a timed demo. Create a trial. On a second request, link an existing trial after checking the owner. Check the callback date in **My work**, the account, the demo list and the filtered export. With new requests also waiting, use the separate callback shortcut on Overview.
2. Check the last call and the trial notes before calling. Older dates may be left over from before account setup. Verify that the client still needs a call. Hand the request to a colleague and check both the booking and the callback moved.
3. Choose **Record call result**. **No answer** requires another date. **Spoke to client** can finish the callback or set another date. **No call needed** clears this callback only. Check the result in **What the team did**. The staff note must stay out of the filtered export. Check that the demo time, reminders, access and billing stay unchanged.
4. Have a colleague change the date while the form is open. Also interrupt a reply after saving. Choose **Check latest history** before retrying. Confirm one entry per saved result and no messages sent. A read-only operator can check the result but cannot change it.

## Check a call after an interrupted save

Use a disposable request and a second authorised staff member. Leave outbound delivery off. Give the request an overdue callback, a booked demo and a linked trial with its own follow-up. Record the booking time and duration, both owners and both callback dates.

1. Record **No answer**, a new date in India and a short staff note. Lose the response after the service saves it. Choose **Check latest history**. The original operator must see **Saved call checked** with the right date. Check that the entry appears once. A second check only reads the request.
2. Open another callback in two sessions. Have a colleague save the same result, note and date first. The second operator should see who recorded it and their own draft beside the history. Check that email, phone and another save are unavailable. Compare the entries, agree who will call, then choose **Discard draft and reload**. The colleague’s result must remain.
3. Fail the history read, then choose **Check again**. Retain the draft on a temporary failure. Remove the details if access is revoked. If an old history entry lacks the original version or the appointment was edited, keep the result unconfirmed.
4. If the save was acknowledged but another edit replaced it before the refresh, verify the warning, compare the earlier date with the current one and choose **Use latest request**. Verify a stopped trial stays stopped. The call result must leave the booking and the trial follow-up untouched. Check the staff note stays out of the export.
5. As a Console Viewer, search for **call result unconfirmed**. Choose **Another person recorded it**. Explain why a second call could upset the client and who will check the outcome. Prepare a note for Sales. The search text and client details must stay out of the copy. Verify no message was sent.

Publish the service before the Ops update. Only new call entries record the request version before and after the change. Prior entries remain visible for manual review. Publish the Console guide separately.

## Release order

Apply the additive platform migration `20270114090000_operator_demo_views` before the API. Verify the operator routes before publishing the shared web app. On rollback, restore the older web app first and leave the new table intact. Check an approved signed-in Sales user and a read-only user after publication.
