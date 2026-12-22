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
