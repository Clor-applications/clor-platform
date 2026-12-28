# Scheduled company activity links

Open Admin Centre → Company activity. Choose one branch, then open Scheduled activity links. Clear the person and search filters first. Choose the app, record type, action and CSV columns. Pick a recipient and frequency, review the dates, then confirm. A new schedule starts at the next check. Replacing a paused schedule turns it back on.

The bell receives a link to the last completed Indian calendar day, Monday to Sunday week or month. Checks start from 9 am India time, every 15 minutes. A delayed worker posts only the latest completed period. No records travel in email, attachments or the link. Results may change if the underlying activity changes. A muted notification is skipped. The recipient and creator can pause future checks. Older notifications still check access on open.

## When a link is missing

1. In **Admin Centre → Company activity**, choose the branch, open **Scheduled activity links** and select **Refresh schedules**. Check the time in India and the dates. If a check is due, allow the next run. After 30 minutes it appears as delayed.
2. The recipient can select **Open report** for the dates shown. The report uses the saved filters and checks current permissions. Opening it leaves the schedule and notifications unchanged. If no period is shown, check whether the first check is still ahead or someone lost branch access.
3. For muted reports, the recipient can select **Review notification settings** and confirm **Turn on notifications**. This affects only that person's company activity alerts across the company's branches. Old links are not posted again. A paused schedule stays paused. Its creator can use **Resume saved schedule** to keep its filters, review the next date and confirm.
4. In **Console → Platform control → Manage operations**, select **Missing activity report**. Use the suggested caller wording. Keep the report private. Copying the Support note sends nothing.
5. In **Ops → Background jobs**, check **Scheduled activity reports**. The count is the number of active schedules at least 30 minutes late across the platform. It cannot identify a specific recipient. Share persistent delays and the check time privately with the engineer on duty. Confirm the next link with the recipient before closing the case.

## Recovery checks

Use a disposable branch with a second branch and records outside the date range. Mute only the recipient's company activity alerts. Run a due check and verify the other person cannot view or change that preference. Reopen the missed period, compare filters and export columns, then unmute. No replacement notification should appear. Pause and restart with different filters showing on screen. Confirm the saved filters remain. Cross a first check time during review and verify a new review is required.

Make one active check 42 minutes late. Keep another paused and one seven minutes late. Verify the Ops count increases by one for a read-only staff account. Run the delayed check and refresh. Check the count returns to the baseline and one notice opens the correct branch. Remove branch access, try both links and confirm the previous rows disappear. Test with a keyboard and screen reader. Verify the empty job history gives no assurance about delivery.

## Release order

1. Review the branch report changes in #675 first. Apply the two platform migrations together. Check that the ActivityDelivery table has forced company isolation and its tenant policy before starting the service. The table starts empty.
2. Release the service and check the activity delivery worker in job health. Release the platform web build after the service. For rollback, return the web and service to the previous versions and retain the table. Review overdue schedules before restarting the new worker.
3. Use a disposable company and approved accounts. Confirm the operator sees only themselves and the branch administrator can choose eligible internal readers. Check a blocked support session, a different company, a suspended user, muted notifications and a removed branch membership. Verify no message arrives when access is lost.
4. With two sessions, confirm a replacement or pause from an older screen asks for a reload. Check the bell link, period, filters, visible columns, export rights and pause from the recipient account. Confirm one link after a worker restart and no duplicate for the same schedule and period.
5. Check real worker timing, production-sized branch lists and time to post under load. Reviewers should confirm the retention and account deletion behavior before rollout.

## Local checks

- Service tests use temporary PostgreSQL companies, competing workers, a pause race, calendar boundaries, muted links and revoked roles. Client tests exercise review, replacement, pause, blocked search filters, errors and reload.
- The local Chrome journey uses signed-in disposable accounts, advances the delivery check to its due date and opens the actual bell link. It does not test the hosted worker clock or send customer messages.

## Verify a changed schedule and a missing confirmation

Use a disposable company with two branches. Sign in as the creator and a second person with permission to view one branch’s company activity. In Admin Centre, open Security → Audit log → This company.

1. Choose the branch and the last completed month in India. Compare the count, loaded entries, oldest entry and exported record IDs. Include entries at both ends of the month, records just outside the month and a different branch. Verify the recipient cannot export with viewing access alone.
2. Send a scheduled link for one record type using the local delivery job. Replace the schedule with a different record type and different CSV columns. Confirm the recipient, first check date, filters and column names before saving. Older notifications keep their original filters. The replacement starts with no check result.
3. Drop the response after the save reaches the service. Verify the screen checks the saved settings without repeating the write. It must check every selected recipient. A missing recipient, changed branch, wrong creator, different columns or stale replacement version should require a fresh review.
4. Run the next check twice. Expect one new private notification. Verify the dates, branch and settings in the new link. Revoke the recipient’s branch access and refresh. The report and controls should disappear. Reopening an old link must check access again.
5. If the schedule says **Earlier link unconfirmed**, ask the recipient to compare dates and filters. A previous check can also appear beside a delayed check. Never use the previous result as proof the current link arrived. In Ops, check Background jobs for delays. In Console, search for **Earlier link unconfirmed** and follow the missing report guidance. Confirm the next link with the recipient before closing the case.

Release the platform service before the Admin Centre and Ops pages. Publish Console help separately. No data migration is required for this change. An older or unavailable notification can leave a delivery unconfirmed until the next successful check.

## Two reports arrive together

Each morning the recipient can compare dates in Notifications and in Admin Centre → Inbox → Updates. A link is labelled with the dates it covers. “Remind me tomorrow” moves the notification to 9 am India time the next day. It leaves the report dates and the schedule unchanged. No email is sent.

1. Use a disposable company, an administrator and a colleague who can read this branch’s activity. Schedule daily links for the colleague. Deliver two consecutive completed days. Check the date in each title and the period each opens. Repeat using an older notification that was created before dates appeared in titles.
2. As the recipient, choose **Remind me tomorrow** on one link using the keyboard. Check the return time. In **Scheduled activity links**, refresh the branch. Confirm that **Open report** still points to that period. Only the recipient sees the reminder time. Confirm the creator cannot see it. Removing the recipient’s branch access must prevent a fresh read.
3. Lose the confirmation after the server saves. Keep focus on the message. Refresh the schedule without repeating the save. If the list also fails, **Try again** should only read. Check from another company and verify it has no reminder message from the first company.
4. Check the next morning with the recipient. Old and new links may arrive together. Compare the report dates rather than the delivery times. A late job may be showing a new period due. Never label a new period with an older reminder. An unreadable link must direct the reader to check the schedule.
5. As Support, open **Background jobs** in Ops. With zero delayed checks and no recent job, confirm the page says it cannot verify the job. Check again before escalating. Staff cannot inspect individual reminder choices. In Console as a Viewer, search for “snoozed report” and compare “Remind me tomorrow” and “Two links together”. Check that copying a Support note sends nothing and excludes the original query.

Publish the platform service before the shared notification bell, Admin Centre and Ops. Verify the independent Console web release. Confirm a real overnight return at 9 am with approved test recipients. A controlled clock and two local reports cannot establish overnight delivery.
