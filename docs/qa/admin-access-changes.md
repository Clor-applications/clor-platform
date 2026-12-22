# Transfer a colleague or hand over their work

Use Admin Centre → Members. Run these checks with disposable users and companies. Keep a second administrator signed in.

## Find an older invitation

1. Use a test account with more than 200 invitations. Leave one early invitation open, include one expired link and invite a colleague to a second company. Compare the account total on Home with **Members → Invited**. Only the open company's own invitations count toward its setup step.
2. Go to the last page by keyboard. Check that focus reaches the new page number. Search for the oldest email, then try part of an address containing a plus sign or underscore. Clear the search and select **Not joined yet** to include expired links.
3. On a page with several open links, check that the review names only the visible recipients. Type a different search and check that resending stays unavailable until the search runs. A failed refresh must prevent resending. When permission is removed, refresh and check that the old addresses and controls disappear.
4. In **Ops → Customers → Accounts → Users**, search for the same address. Try **Waiting to join**, **Expired links** and **Clear filters**. An account administrator can check the full history of joined and withdrawn invitations in Admin Centre. The read-only staff role cannot replace a link.

## Replace a missing invitation

1. Open **Members → Invited** as the account owner. Search for one address. Confirm that no other recipient appears. A missing address should leave the list empty until you choose **Clear search** or leave the exact-address view with **Show all**.
2. Review the latest request time, company, role and email status before selecting **Resend**. A successful handoff to the email service does not prove inbox delivery. If delivery is pending, check again later. Never ask for a link or code.
3. With several open invitations, choose **Review recipients**. Uncheck one address and confirm the remaining count. A new link lasts seven days and replaces the previous one. Stop partway through and confirm that skipped links still work.
4. While the review is open, have authorised Support staff open **Ops → Customers → Users** and replace one of the same links. The old review must leave the new link intact. Confirm a single replacement email and compare both lists. Check that readers cannot send and that a withdrawn invitation stays withdrawn on retry.
5. Interrupt a response and check the status before acting again. If refresh fails, old rows must remain unavailable for resending until the latest list loads. Check a retired branch and a sender who lost permission. Ask the current administrator to review access before inviting again.

For release, update the service first and refresh both portals. Older tabs cannot confirm which invitation they reviewed. Older email records may show unconfirmed delivery. Verify the newest link with an approved test mailbox after release.

## Move to another branch

1. Open the person in their company and choose **Roles by branch**. Check the current company and their other branch and warehouse assignments.
2. Choose the new branch, role and any warehouse roles. Review the locations and permissions under **Review access changes**. Expand the lists for the full set. The preview compares role assignments. The company subscription, directory rules and outside access can further limit what the person can open.
3. Save and reopen the person. In their existing session check the branch picker, warehouses, old saved links and company exports. Verify access at the new location. If the page says someone else changed access, reopen it and review the new assignments before saving.
4. To reverse a mistake, restore the original locations and roles with a fresh review. Ask the directory administrator to correct the source if the directory manages them. The most recent directory activity is historical.

## When somebody leaves

- For a temporary pause, suspend the account membership. Reinstating it restores the existing assignments. Check them first.
- For a guest, end the outside access in the relevant company. Their own account stays with them. Check that an expired or replaced invitation fails, and a past or ended agreement no longer opens the company.
- For a permanent departure, open **Mark as left**. Confirm the reason and last working day. Saving ends sign-in immediately, including when entering a later date. Check every company this person can open before proceeding.
- Review waiting approvals, HR desk requests and attendance exceptions. Choose an active colleague who belongs to every company with open work and can handle it. Check their People permissions. If the replacement would approve their own request, choose somebody else or reassign that request first.
- Leave the email option clear unless a shared address will pass to another person. Check that a different active owner and an administrator for each company remain available.
- After saving, verify the original sign-in stops, the new assignee can act on the work, and the history still names the original person. Review automations they created separately.
- If saved in error, reactivate only after confirming the identity, available seat and email. Reassign work separately. Reactivation does not move work back.

## Release checks

People and sign-in records commit separately. If saving is interrupted, check both the open work and sign-in status before retrying. A retry moves work still assigned to the departing colleague. Escalate any disagreement to support with company, time, person and affected work references. Never send credentials or invitation links.

Check permission refresh with two API workers, including a second open tab and downloads. Measure sign-in and dashboard query load with concurrent users. Exercise actual directory changes and the separate-store failure case in an approved test environment before release.
