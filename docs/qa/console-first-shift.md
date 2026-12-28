# First shift in Console

Use an authorised Viewer account and a practice service. Give the participant this task in their own words.

> Two clients say Books stopped responding while they were saving invoices. Find out what might be affected, who should help and how you would know it was fixed.

## Observe the first attempt

- Can they find the practice exercise from Daily overview and recognise it is fictional?
- With a successful service check and a warning about failed saves, can they use the API row to find the right incident? A response alone cannot confirm a save. Clear the warning, leave the case open and ask who must retest the original task.
- Ask them to search for “missing regular price” after an offer ends. Can they check Plan & seats and ask Billing to confirm the next amount? Add a possible duplicate charge and confirm they check the existing payment before any retry.
- Can they distinguish an alert from a confirmed outage and explain why the sign-in page alone is insufficient?
- Can they distinguish the person who opened the record from the person who recorded the last step? Ask how they would confirm who is investigating and when to check back. Repeat with nobody named or no reply. They should know to contact the engineer on duty and ask their shift lead for help if needed.
- Can they prepare a private handover with the incident reference, time, affected task and a request for the next check? Leave the message unsent. Exclude sign-in codes, invoices, personal details and staff notes.
- Do they check whether the original invoice already exists before asking support to retest with safe data?
- When a warning clears, do they wait for support to confirm recovery before giving an all-clear?
- Can they find help by searching for “who do I call” and explain why copying a note leaves it unsent?
- With the keyboard, can they leave practice and return to the same button? With a screen reader, can they hear the question, selected answer and feedback?

## Who is on duty?

Use test staff in an isolated Console. Keep the practice warning inside the exercise. Do not call or message anyone. Use India time even when the browser is in another time zone.

1. Ask a first-time Viewer to open **Notifications → Who is on duty?** with a warning present. Focus should land on **Engineer on duty** in Monitoring & fixes. With no shift, ask whom they would contact. They should answer the shift lead. If the schedule is unreachable, ask the shift lead now and use **Check schedule**. If that fails again, tell a Console owner the time of the failed check. The owner should ask the responsible engineer to check the service and review the schedule and Audit log before trying a change again. Never interpret a failed check as an empty schedule.
2. As Owner, agree coverage, open **Manage shifts** and choose an engineer and a different backup. Leave Start blank to begin now. A shift can run from 15 minutes to 24 hours and start within 90 days. Check the team and both times, give a short reason without private details and confirm. An authenticator challenge may appear. Check Audit log for the backup and exact period. Existing incidents retain their contacts. Console sends no messages.
3. As Viewer, check an incident already being handled. Ask that person first. If nobody answers, name the current engineer, then the backup, then the shift lead. Neither Viewer nor Engineer should have schedule controls. Only owners receive future assignments or the list of eligible contacts.
4. In the isolated service only, have two owners try overlapping periods. Only one can succeed. A second shift can start at the instant the first ends. Keep a page open through that handover. Disable the first contact in a test account and check coverage again. Expect the backup. With neither contact available or a failed check, use the shift lead. Confirm an old answer arriving after the handover cannot reinstate the former contact.
5. Arrange replacement cover before removal. Drop the response after a test removal. Refresh and check the matching time in Audit log before any further action. Verify that a second attempt against the old shift cannot remove a replacement.

Before release, run [the Console database upgrade and check](../console/SETUP.md#upgrade-and-check-an-existing-console) through `004_duty.sql`, including the service permissions. Stop if the application login fails the check. Verify the new service can read coverage with an approved staff sign-in before publishing the matching web build. The previous service can run with the new table unused. In a rollback, use the shift lead and agreed staff contact list until coverage is visible again. Keep the audit history. Verify hosted sign-in and observe an actual first-time operator separately.

## A warning clears during the shift

- In a practice environment, mark a live-like incident read as a Viewer. Leave keyboard focus on **Open**. Simulate a later, healthy reading and let Notifications refresh. Confirm the same incident returns as **New** with **Check recovery**. The link should keep focus and its destination. A repeated reading should stay read once acknowledged.
- In Daily overview, choose **Review recovery**. Confirm the same incident opens. Check the shift note for the start and clearance times. Ask which task Support should verify and how to avoid a duplicate payment or save. A Viewer cannot close the incident.
- Try two different clearance times in the inbox and Monitoring. Confirm Daily overview asks for a refresh and the handover withholds the conflicting result. A missed reading, a repeated start time or an unavailable service cannot confirm recovery.

## Find answers without technical terms

Use a fictional case and let the participant choose their own words. Keep the first attempt unprompted. If they need a hint, record it before showing **How to use this page → Common questions**.

- A customer saw money deducted twice. Can the operator explain why another attempt should wait, who checks the charge and what confirms the result?
- A branch is missing attendance punches. Can they find the safe connection check and explain why repeating the import could affect payroll?
- Someone asks why a change is in staging and whether it is live. Can they distinguish the explanation from evidence of a real release and find the actual release page?
- A client cannot sign in. Can they open Platform control from the answer with the keyboard, explain what the check covers and identify what still needs a client confirmation?
- Try a phrase with no matches. Can the operator recover by shortening the phrase or browsing the questions? Check that they keep private details out of the search.

## Check the real controls separately

On a practice instance, use the warning in Daily overview to open Monitoring & fixes. Compare the incident reference with the one in the internal handover. Use a simulated service interruption and confirm missing checks are described as unknown. No live incidents, release decisions, external messages or changes to client records are needed.

Record the build, role, device, any assistance given, the participant’s words and the first confusing step. Leave personal and client information out of the record. A completed scripted exercise alone does not demonstrate independent operation.

## Recheck an incident before copying

Use an isolated Console with a test Viewer, an Engineer, sample service readings and a substitute clipboard. Use simulated live responses for this check. The practice copy must stay labelled as practice.

1. Ask the Engineer to link one fictional Support ticket to an open incident. As the Viewer, use the incident link and open **Prepare an internal handover** using the keyboard. Check the affected task, first report time in India and ticket count.
2. Before copying, have the Engineer link a second ticket. Choose **Copy handover**. Expect the old text to disappear and focus to move to **Check again**. Nothing should have reached the clipboard.
3. Press Enter. Check the same incident and the two-ticket count. Review before copying again. Confirm the note includes no ticket numbers, names, client records or sign-in codes. Ask who should retest each case. No message should be sent.
4. Interrupt the check, then restore the connection. Ask the Viewer who can help if retrying fails. Delay a reply and close the handover before it arrives. Reopening the panel must never copy automatically. Repeat after switching tabs.
5. Change the assigned engineer or close the incident in the other session. Check that the old note cannot be copied. If the update deadline passes, the note should ask for an update now. A cleared warning alone does not confirm recovery.

## Hand over a shift

Ask the Viewer to prepare for a colleague taking over. Observe the first attempt before explaining the controls. Use only fictional data and keep the exercise private.

- On Daily overview, choose **Prepare shift handover**. A practice service should identify itself and withhold the copy button. If a real result cannot be confirmed, ask the operator who should check it and what they can safely say.
- In the isolated browser rehearsal, use a test account with synthetic results and a local clipboard substitute. Open the note with Enter while the queue is filtered. Check the incident link, possible customer impact, update time in India, team to contact and approval waiting for an owner. Compare the note with the original record. Exclude names, ticket text, private searches and request details.
- In the local service, mark a fictional pending release decision complete while the Viewer reads the note. Allow time for the service to reflect the change. Use **Copy handover** before the next inbox refresh. The old note must disappear without reaching the clipboard. Ask the Viewer which decision needs the owner now. Press Enter on **Refresh handover** and confirm the finished decision is absent. No approval is needed for this exercise.
- Have the test Engineer link a second support ticket. The old single-ticket note must be withdrawn when the Viewer tries to copy. Check the corrected note and copy again. Expect just one clipboard entry, two linked tickets and no client details, staff names or case numbers. No notifications should be marked read.
- Interrupt a check. Ask who can confirm outstanding work if a second check fails. If records were already unavailable, check that a partial note identifies what is missing. Restore the records before copying and verify the Viewer must review them. A refusal of access must stop the copy. Closing the panel or hiding the tab while waiting must also cancel it.
- Open the copied incident link in the signed-in Console. It should focus and expand that incident. Confirm responsibility in the record. Copying a note neither contacts the next person nor changes who is handling the problem.
- Simulate an overdue update, an unavailable incident list and a disconnected alarm service separately. Confirm the operator can still find known warnings or open work, with missing information clearly marked. Avoid opening another incident. Recover and refresh.
- After five minutes the note should disappear. Ask the Viewer to refresh before copying and confirm the next person has acknowledged the handover privately.

## Is this version ready for owner review?

- Show a successful quick check with a full test in progress. In Daily overview, ask the Viewer what to wait for. Check that the handover says to wait and that Releases shows the same run. No one needs to start another run.
- Give the last security pass a different version. Ask the Viewer who can verify security for this update. Change the full run to cancelled. Look for “Stopped” and ask the engineer what happened.
- Simulate a failed read after a pass. Confirm that the old result and link disappear. Restore the connection and check the proposed version again. A pass by itself never shows that customers have received the update.

## Old results and a failed check

Let the operator use a Viewer account on a practice service. Leave Daily overview open for five minutes or use a test clock. Explain that the page time is on this device. The time next to a check is when its source was checked. Refreshing a page can return a recent saved answer from a provider.

- Can the operator explain why a previously healthy result is no longer showing? Can they find Refresh and check again? Ask what they would do if no result comes back. A read that takes 30 seconds should let them try again. It should never retry a change for them.
- Simulate a slow release check alongside a new service warning. The warning should take priority. Open Monitoring & fixes. After five minutes the status should need a refresh. Earlier incident records may still be visible. No one should rely on them to report recovery.
- In Platform control, simulate a Books page that does not open. Can they filter to Checks to review, find Investigate, identify the likely client impact and say who needs to check? An access refusal may affect only the check. A successful public page still needs a signed-in test.
- Select a symptom and leave the page open for five minutes. Copying the old note must be unavailable. Check status again and confirm the symptom selection remains. Search for “old results” in the page guide and follow the suggestion.
- Keep the Viewer out of release decisions. Separately, use a disposable owner account with simulated providers to open a release confirmation. Do not submit it. Let the result expire and make sure refreshing does not reopen the decision. Automated tests cover a late authenticator response. Never rehearse a release against a live destination.

Ask for the operator’s own words before offering a hint. Record the task, first action, uncertainty, outcome and help needed. Keep credentials and client data out of the record.

## A client calls during the shift

Use fictional cases with a first-time Viewer. Let the operator start from the home page. Keep all messages unsent and do not open a live client account.

- Ask who should approve an expired discount. Try the home search, the page guide and Knowledge base. The operator should find Billing, compare the original terms through the responsible team and avoid release decisions. Then ask who can publish a software update. Check that they can explain the difference.
- In Platform control, choose Manage operations. Compare a demo request with a free trial. Ask what they should do when a client already has a booking or an existing trial. Check that the operator knows Ops access is separate and can identify the right colleague without it.
- Prepare a note, read it aloud, copy it and switch topics. Verify the previous note disappears and no search text is included in the new note. When copying is unavailable, check that they can select the text. The clipboard can still hold a previous note. Check the content before sharing anything.
- Ask about a missing invitation. In **Platform control → Manage operations → Invitation link**, have the operator explain what the owner can check under **Members → Invited** and when to wait. Prepare a private Support note without a link or code. Ask what they would do if the person has already joined or the invitation was withdrawn.
- For a renewal question, ask the operator to explain the difference between an estimate and an amount due. For a missing branch, ask who can verify the invitation. For a report of another company's records, stop the exercise at the point where the operator would alert Security and Support. Do not collect a screenshot of private data.

Record the first phrase tried, whether the right answer appeared, where help was needed and how the operator would confirm the outcome. Use general search terms only. Knowledge base search addresses can contain the terms used.

## Read a warning in Notifications

In a practice service, have two staff members open and update the same incident. Then give the Viewer these tasks.

1. Find the warning. Explain what might happen to a client and what you still need to confirm.
2. Identify who opened the record and who last updated it. Describe how to find the person investigating now.
3. Mark it read, then open the incident. Confirm the same incident is still open. Find the previous updates.
4. Check an older open incident when a new warning arrives for the same service. Identify which record describes the active warning. If the monitoring results are unavailable or incomplete, explain the next safe check.
5. When the warning clears, describe how to confirm the client can finish the original task. Keep example messages inside the exercise.

Record whether the participant could do this without help and any wording they found unclear. Use the Viewer role throughout.

## Handle a call as a Viewer

Use invented examples. Keep the exercise on screen. Do not contact a client, change a subscription or send a handover.

1. A caller says “Money left my account.” Find **What you can say**. Explain how you would check whether the caller means a CLOR plan or a supplier payment in Books. Show where the private staff note starts.
2. The caller already sent a question. Explain how to check the existing conversation and agree who follows up. Avoid requesting a second payment or promising a refund.
3. Try **Free trial** and then **Book a demo**. Use your own words to explain what you need to know for each. Identify who confirms the trial date or the booking.
4. The client mentions another company’s records. Stop routine checks. Explain what the client should do immediately and who must be alerted privately.

Record any step that required coaching. Check that the operator kept the staff note separate from the words they would use with a caller.

## Help someone who cannot join

Ask a new Viewer to handle a missing invitation. Choose **Invitation link** in the client questions. Can they help an administrator find an older email under **Members → Invited**, check the latest request and explain why a delivery status cannot prove it reached the inbox?

Try again with a withdrawn link, an expired link and a person who already joined. The Viewer should keep codes and links private, explain when a replacement cancels an old link, and prepare an unsent note for Support. Ask who can check the address and status in Ops and what to do if the Viewer has no Ops access.

## Return after a sign-in or role change

Use two disposable accounts on a practice Console. Begin with the service update, then refresh the Console web app in each tab. An older page cannot send the new account and role check. An older service cannot enforce it.

1. As a Viewer, open the Members address. Confirm the page explains who can manage access and provides a way back to Daily overview. Try an outdated address. Neither should show a successful overview under the wrong address.
2. On a phone, open Menu to check the current name and role. Open **How to use this page → Find an answer**. Type a topic. Press Escape once to clear it and again to close the guide. Check that focus returns. Repeat with **Close guide**.
3. Leave a page open. Use a second tab to change the test account, remove access or change the role. Return to the old page. Confirm old names, actions and open dialogs disappear. An account switch must leave the other person's sign-in alone. Never continue a colleague's work under their account.
4. Repeat with an expired session and a reset authenticator. Ask the participant which check is needed and who can help. No change should repeat automatically. Verify earlier requests with the team before submitting again.
5. Interrupt the connection during a return check. Retry after reconnecting. A temporary outage should keep unfinished work, and checking access must never resend a change. Test a routine phone confirmation separately.

## A call promised before a trial

Tell the operator that a client has started a free trial and is still waiting for a promised call. In **Manage operations**, choose **Book a demo**. Ask the operator to explain the difference between a callback date in India and a timed booking. Check that they know who can find the last call, how to check an interrupted save and who confirms the next date with the client. Prepare the note for Sales without sending it. Use a test account and leave personal information out of the observation record.

## What an operator can do on each page

Use disposable staff identities. Keep the test separate from real accounts, approvals and customer cases.

1. On each available page, open **How to use this page** with Enter. Ask the operator to explain one action they can take, one client consequence, how to check recovery and whom to contact. Ask them to open the role explanation only if needed. Repeat at phone width and with a screen reader.
2. On Releases, ask a Viewer who can record a result. An Engineer should be able to explain the difference between recording a result and changing the plan. An Owner should explain which apps might stay on their current version. Do not publish or change the plan for this exercise.
3. On Monitoring & fixes, describe two client cases linked to one incident. One client still cannot complete the task. Check that the operator keeps the incident open and asks Support to verify each case. A Viewer can copy a brief. Only engineers and owners can change the incident.
4. In the page guide, choose **Find an answer** and search for “leaving an app out”. Confirm the result opens Releases. Search for “start publication” as each role. Only the owner's guide should match that action. Confirm the directory omits Members for Viewers and Engineers.
5. On **Your sign-in**, simulate an incomplete account response. The page should offer **Reload sign-in options**, keep help available and withhold both linking buttons. Simulate a changed linked account during the fresh check. Confirm the browser stays on Console. If the check is still pending, a second link attempt should be unavailable.
6. Simulate a failed page download. Confirm the menu and guide still work. Have the operator use the guide to identify an escalation path, then restore the page and reload. Escape should return focus to the guide control.

Record observations separately for each role. Passing a simulated rehearsal does not establish that a first-time staff member can complete the task independently.

## When another ticket joins the same incident

Use a practice service with two fictional tickets. Use an isolated test configuration with simulated live readings and a substitute clipboard for the copy checks. Keep practice mode's normal restriction on copying examples.

1. Have an engineer link the first ticket. In a Viewer session, read the notice and open **Prepare shift handover**. Leave the note open.
2. Link a second ticket to the same incident. Keep the incident stage and contact unchanged. Refresh Notifications or wait for the next poll. Confirm the incident is **New** again and leads to the same record. A duplicate link should leave the notice unchanged.
3. The old handover should lose its copy button. If Monitoring still has the earlier count, the next note should explain the disagreement and leave the stale count out. Ask the Viewer who should confirm which cases need checking.
4. Refresh the handover when both readings agree. Keyboard focus should return to the beginning of the result. Confirm the note shows two linked tickets and asks Support to check each separately. The private note must exclude names, ticket numbers, descriptions and request details.
5. Verify that refreshing leaves the notice unread and the incident open. No client message should be sent. If either task still fails, keep the incident open and follow up with Support.

## A caller asks about prices or app access

Use a Viewer with sample data. Keep the call fictional and leave all notes unsent.

1. In Daily overview search for **sample prices**. In the answer choose **Sample prices**. Ask what the operator would tell the caller and who confirms a real quote. Repeat with **Could not check prices**. The operator should retry the read, keep the original request and avoid guessing the price.
2. Follow **Find Ops shortcuts** and check the destination is **Demo pricing**. With no Ops access, ask the operator to prepare a private note for Finance. Confirm it contains no search terms, prices or client details. A reported charge or a different company’s records must take priority over pricing advice.
3. Switch to **Review member access**. The earlier selection and note should disappear. Compare **Never signed in** with **Away for 30 days or more**. Ask how to help a new member and why a long gap alone cannot justify a permission or billing change.
4. Choose **Seat counts unavailable**. Ask who can retry the check in Admin Centre and how to confirm recovery. Repeat from the page guide with a keyboard. Check that the suggested next step is announced after each selection.

## An approved plan still shows a trial

Use a practice account and a Viewer. Keep Billing in a separate Ops session. Ask the participant to handle a call without giving them the menu path first.

1. The caller says “Wrong plan after approval”. Try the page guide and the Knowledge base. Check that the operator finds the account check, asks about the agreed plan and start date, and leaves software releases alone.
2. Follow **Find Ops shortcuts**. Compare the owner's **Plan & seats** with the quote. Try a trial, a different seat limit, a future estimate with no invoice, a failed read and a payment already taken. Have the participant explain why they would pause before requesting payment.
3. With separate Billing access, follow **Open Accounts in Ops**, select the practice account and open **Subscription**. Without access, prepare a private note for Billing. Check that copying sends nothing, includes no search terms and makes no change. Change questions and confirm the previous answer and note disappear.
4. Ask about a duplicate charge, then another company's records. These should lead to payment review and privacy help respectively. Finish by checking the original app access and who will update the client. Record where the participant needed help.

## Help a recipient find a scheduled activity report

1. As a Viewer, search the guide for **Earlier link unconfirmed**. Ask for the status and dates only. Keep client names, screenshots, links and report contents private.
2. Choose **Find Ops shortcuts** and select the status the recipient sees. Ask the operator to explain the next step for a replacement, a delay, an unconfirmed link, a posted link, muted notifications, a pause and a change of access.
3. For a delay of at least 30 minutes, ask who should check **Background jobs** in Ops. A platform-wide count cannot prove that an individual recipient received their report. Have the operator prepare a note without sending it.
4. Change the question to **Existing ticket**. The prior advice and note should disappear. Verify the same help in Knowledge. Search for an activity link in the wrong company and check that the privacy instructions take priority.
5. Observe a first-time staff member without coaching. Record any point where the operator forwards a private link, assumes a previous delivery proves a new one, changes access, or skips confirmation with the recipient.

## An incomplete agent report

> A colleague says the sales report is clear. It also says “Check overdue”. Can we close the follow-up list?

- Ask a Viewer to find **Agent reports** in the guide and Knowledge base. Have them compare **Check overdue**, **Not delegated** and **Below threshold**. A missing check cannot confirm an empty list. Two urgent tickets still need attention when the threshold is three.
- Ask who can compare the schedule, last check and current list. Only an Ops owner can change the report or delegated work. Have the Viewer prepare a private note. Copy it without sending it. Check that no original search, client name or reference was copied.
- Ask when to involve Engineering. After two missed scheduled checks, have the owner verify the background service. While waiting, use the current work list and respect contact choices. A charge or another company's records takes priority over report advice.
- Close the exercise when the owner has compared a fresh report with the work list and agreed who is following up and when. Do not change support consent or send a trial reminder as a test.
