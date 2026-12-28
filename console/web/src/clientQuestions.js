const paymentWords = /\b(payments?|paid(?! leave| time off)|charged|double charge|duplicate charge|finance review|invoice (?:is |still )?(?:under review|unpaid)|unpaid invoice|deducted|debited|two debits|money (?:left|went out of) (?:my |the |our )?(?:bank|account)|upi (?:is )?(?:pending|failed)|refund|receipt missing|missing receipt|receipt total|tax withheld|invoice waiver)\b/;
const renewalOfferWords = /\b(after (?:the |my )?(?:offer|discount)|(?:offer|discount) (?:ends?|ended|expires?|expired)|covered by (?:the )?offer|offer covers|fully covered|free month|zero bill|100 off|100 percent off|0 bill|(?:regular (?:plan )?|renewal )price (?:is )?(?:missing|blank|unavailable)|missing (?:regular (?:plan )?|renewal )price|renewal price needs confirmation|confirm (?:my |the )?renewal price)\b/;
const missingPlan = /\b(refresh billing|(?:wrong|old) plan|(?:where is|wheres) (?:my |our |the )?new plan|(?:plan|upgrade|subscription) (?:is |has |did |does )?(?:not (?:changed?|show(?:ing)?|applied|updated?)|missing|unchanged))\b/;
const stillTrial = /\b(still (?:on |a |shows? |showing |says |seeing )?(?:a )?(?:free )?trial|trial (?:is )?still (?:showing|active)|trial after (?:approval|upgrade))\b/;
const approvalContext = /\b(plan|subscription|approved|approval|upgrad(?:e|ed|ing)|quote)\b/;
const booksWords = /\b(books|vendor|supplier|sales invoice)\b/;

// Only fixed wording and Ops destinations. Never put the operator's search
// text, case history or client details into a link or a copied handover.
export const webhookHelp = {
  title: 'An update is missing in another app',
  match: /\b(webhooks?|failed app updates?)\b|\b(leave|punch|attendance|update|sync)\b.*\b(another|other|external|connected) app\b/,
  id: 'client-webhook', label: 'Missing app update', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
  caller: 'Which change did you expect to see in the other app, and when? Please pause before sending it again. We only need the type of change and time.',
  first: 'A webhook tells another app about a change, such as approved leave. Ask the company admin to open Admin Centre → Apps → Integrations → Webhooks and expand Connection details. If an update is waiting, CLOR may try again. Do not resend it.',
  contact: 'Ask Support to check Ops → Plugins and integrations → Failed app updates for the past 24 hours. A missing reply can mean the change already happened. An empty list cannot confirm delivery. Keep employee details, links and passwords private.',
  verify: 'Have the other app’s administrator confirm the original change appears exactly once. A later success may belong to another update. Keep the ticket open if uncertain. If several companies are affected, check existing incidents and alert the engineer on duty.',
  note: 'Please check the original update with the receiving administrator. Confirm whether it is waiting, failed or recorded once. Agree when Support will follow up. No resend requested.',
};

export const clientQuestions = [
  {
    urgent: true, title: 'A client sees another company’s records',
    match: /\b((?:wrong|another|different|other) (?:companys?|companies)|another business|(?:other|different|another) clients? (?:records|invoices?|tickets?|data|payments?)|someone elses|data leak|wrong client|wrong account)\b/,
    id: 'client-privacy', label: 'Wrong company', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Please stop using that screen. Leave the records closed and avoid taking screenshots. Which app were you using, and when did this happen?',
    first: 'Ask the client to stop using that screen. Do not open more records or ask for screenshots. Note the app and time.',
    contact: 'Alert the security lead and Support immediately through the private incident channel. Do not wait for more reports.',
    verify: 'Wait for the security lead to confirm access is safe. Support should check the correct company with the client before they resume.',
    note: 'Urgent. A client may have seen another company’s information. Please involve the security lead immediately and confirm who is handling this.',
  },
  {
    title: 'A CLOR payment looks missing or duplicated',
    match: paymentWords,
    id: 'client-payment', label: 'Payment problem', team: 'Billing', workspace: 'Payments', destination: 'payments',
    path: '/monitoring',
    caller: 'Please hold off on paying again. Was this for your CLOR plan or a transaction you recorded in Books? Please keep your bank details and codes private.',
    first: 'Ask the client to pause. Do not ask them to pay again. Check whether this was for a CLOR plan or a sale in Books. Never ask for a card number, bank statement or sign-in code.',
    contact: 'For a plan, ask Billing to check Ops → Payments → Payments log. Clear filters and compare the invoice and receipt with the payment provider’s record. Failed attempts shows unsuccessful tries. Could not apply means CLOR could not process an update and money may have moved. If Mark paid lost its confirmation, Billing can select Check payment status. This only reads the invoice. A missing entry alone does not mean payment failed. Do not enter the transfer again. For a Books sale, contact Support.',
    verify: 'Ask Support to keep updates in the same ticket. If the client already sent a question, have them check the conversation before sending another. Agree who will follow up and when. Billing must confirm each charge and the balance. The amount paid excludes subscription credits, tax withheld by the client (TDS) and any difference CLOR agreed to waive. Do not promise a refund.',
    note: 'Please check the original CLOR payment and any repeat charge against the invoice and provider record. Confirm the balance and who will update the client. No payment or refund is requested.',
  },
  {
    title: 'A payment in Books looks wrong',
    match: booksWords,
    id: 'client-books-payment', label: 'Payment in Books', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Please leave the original entry as it is. Was it a sale, a purchase or a bank entry? We need to check whether it was already recorded.',
    first: 'Ask the client to pause. Do not repeat the payment or enter a second receipt. Check whether the issue is a sale, a purchase or a bank entry.',
    contact: 'Ask Support to check the original record in the right company with the client. Keep bank statements, card details and sign-in codes out of the handover.',
    verify: 'Have Support confirm the payment appears once against the correct record and the balance agrees. Leave any correction to the authorised person for that company.',
    note: 'Please check the original Books entry and any matching payment before advising a retry. Confirm the balance and who will update the client. No change to the CLOR plan is requested.',
  },
  {
    title: 'A branch or invitation import stopped',
    match: /\b(import(?:ing|s)?|upload(?:ing|ed)?|csv|xlsx|spreadsheet|recheck unfinished rows|download corrections|correct row|skipped rows)\b/,
    id: 'client-import', label: 'Import branches or invitations', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Are you adding branches or inviting people in Admin Centre? Please leave the panel open. Which step or row number stopped? Keep the file and email addresses private.',
    first: 'For these two imports, open Branches or Invitations in Admin Centre. If you edited a row, choose Check correction. Use Download corrections before leaving to keep edits. Use Recheck unfinished rows if a reply went missing. Check the directory before repeating anything.',
    contact: 'After a reload, choose the same file and columns and select Review rows. This browser may remember completed positions for seven days. Use Needs correction to fix a row. Skipped can mean it already exists. If the company, role or sign-in changed, ask the administrator to review access.',
    verify: 'Confirm the company and every ready row, including rows hidden by a filter. Only the authorised person should continue. Creating branches gives them access. Sending invitations emails each ready person. Compare the directory with the result before closing.',
    note: 'Please check the company, import step, row counts and whether the directory already changed. Confirm the remaining rows with the administrator before any retry. No spreadsheet or personal data is attached.',
  },
  webhookHelp,
  {
    title: 'A Tally import may have run twice',
    match: /\btally(?:prime)?\b.*\b(import|export|sync|duplicate|duplicated|twice|vouchers?|retry)\b|\b(import|export|sync|duplicate|duplicated|vouchers?)\b.*\btally(?:prime)?\b/,
    id: 'client-tally', label: 'Tally import or repeat voucher', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Please pause before importing again. Did the file come from CLOR or from Tally? Did the totals change? Please keep the file and financial details private.',
    first: 'A voucher is a transaction record. A repeated import could count the same transaction twice. Ask the authorised accountant to compare the company, date range and number of records before and after the import.',
    contact: 'If records are missing, repeated or unclear, ask Support and the accountant to check the original result. Tell them which app received the file and when. Do not ask the client to retry, delete entries or restore a backup.',
    verify: 'Keep the case open until the accountant confirms that each expected transaction appears once and balances agree. Testing a repeat import belongs in a disposable test company.',
    note: 'Please check the original Tally transfer with the authorised accountant. Confirm the direction, time, counts and whether balances agree. Do not repeat or reverse the transfer.',
  },
  {
    title: 'Check a missing price in monthly revenue',
    match: /\b(review prices|check prices|confirm regular price|monthly (?:recurring )?revenue|mrr|insights prices?|prices? in insights|revenue in insights)\b/,
    id: 'staff-insight-rates', label: 'Review prices in Insights', team: 'Billing', workspace: 'Insights', destination: 'insights',
    caller: 'Is the price blank, zero or different from the invoice? Keep the customer name and amounts out of Console.',
    first: 'Monthly recurring revenue (MRR) estimates what active paid plans bring in each month. Billing checks Ops → Insights → Review prices daily and before quoting. A missing rate after an offer ends can leave revenue understated.',
    contact: 'With separate Ops access, choose Open customer to check the plan and offer end date. Ask Billing to confirm the agreed rate, invoices and payments. A Viewer cannot change prices in Console.',
    verify: 'Refresh Insights after Billing confirms the rate. Check the account leaves Review prices. Overdue plans still contribute nothing to monthly revenue. If the warning remains, ask Support to check the update.',
    note: 'Please check Review prices in Ops Insights. Confirm the agreed rate, offer end date and existing invoices before contacting the client. Refresh the report and confirm the outcome in the existing case.',
    advice: {
      label: 'What does Insights show?',
      hint: 'Choose the wording on screen. This leaves the plan unchanged.',
      choices: {
        'Confirm regular price': 'The offer ended and the regular price is missing. Treat the blank amount as unknown. Keep the draft on hold and ask Billing to check the agreement.',
        'Zero amount': 'A zero contribution to revenue does not prove the invoice is free. Check the plan status, add-ons and tax with Billing before quoting.',
        'Records changed': 'Discard the old selection. Refresh Insights and check the accounts again before downloading. Keep the file private.',
        'Price still missing': 'Check the time of the last refresh and ask Support to verify the saved change with Billing. Keep the existing case open.',
      },
    },
  },
  {
    title: 'Check subscription prices and missing rows',
    match: /\b(next plan estimate|next plan price|plan price rises|renewal estimate)\b|\b(subscriptions?|renewals?|plans?)\b.*\b(export|download|csv|spreadsheet)\b|\b(export|download|csv|spreadsheet)\b.*\b(subscriptions?|renewals?|plans?)\b/,
    id: 'staff-export', label: 'Download subscriptions', team: 'Billing', workspace: 'Subscriptions', destination: 'subscriptions',
    caller: 'Are you checking a price or missing rows? Which tab and page did you use? Keep names, prices and the file private.',
    first: 'Each day, Billing checks Ops → Subscriptions → Renews in 30 days. Compare Now with Next plan. If the price rises, check when the offer ends. Choose Check renewal beside the customer. It opens a read-only check. An estimate can change. Verify the invoice before quoting a total.',
    contact: 'Console cannot download the list. With separate Ops access, check the search, time in India and result count. Choose Export CSV. With several pages, This page only is selected first.',
    verify: 'Compare the number of rows with your selection, excluding the heading. CLOR records who requested the file. A download changes no plans, collects no payment and sends no message.',
    note: 'Please check the subscription tab, selected page, expected count and price at renewal in Ops. Confirm any invoice before contacting the customer. No customer details or file are attached.',
    advice: {
      label: 'What needs checking in Subscriptions?',
      hint: 'Choose what you see in Ops. Keep customer information out of Console.',
      choices: {
        'Price rises': 'An offer that ends on or before renewal can change the next plan price. Both plan prices exclude add-ons and GST. Billing must check the invoice and any payment in progress before contacting the customer.',
        'Blank or zero estimate': 'A blank is not zero. Check the status and date. A trial or plan may be ending. For an active plan with no estimate, ask Billing to confirm the price. Even a zero plan price can leave paid add-ons.',
        'Fewer rows than expected': 'Check the tab and search. All matching rows includes up to 5,000 subscriptions. Narrow the search for larger lists. The heading does not count as a subscription.',
        'List changed': 'Choose Refresh results. Check the prices and dates again. A change on a different page can stop the full download even when the total stays the same.',
        'Download unavailable': 'Refresh Subscriptions. If access is refused, ask a team lead to check your Ops permissions. Never borrow a sign-in. If the issue continues, contact Support.',
      },
    },
  },
  {
    title: 'A user directory download looks incomplete',
    match: /\b(users?|directory)\b.*\b(export|download|csv|spreadsheet)\b|\b(export|download|csv|spreadsheet)\b.*\b(users?|directory)\b|\b(directory status|user status filter|directory sign in|directory filters|directory selection)\b/,
    id: 'staff-users-export', label: 'Download the user directory', team: 'Support', workspace: 'Users', destination: 'users',
    caller: 'Did you tick names, choose one page or ask for every match? Please keep names, email addresses and the file private.',
    first: 'With separate Ops access, open Users. Check the search, filters and time in India. Tick only the people you need. Export CSV then includes just those people. Console cannot download the file.',
    contact: 'For a wider list, choose Clear selection. With several pages, This page only is selected first. All matching rows covers up to 5,000 people. Narrow the filters for larger lists.',
    verify: 'Compare the selected count with the file, excluding the heading. One person may belong to several companies. A download changes no permissions. Report unexpected access privately to the security lead.',
    note: 'Please check the directory filters, selected people count, page and operator permissions in Ops. No names, search text or file are attached.',
    advice: {
      label: 'What needs checking in Users?',
      hint: 'Compare the list and file without sharing personal details.',
      choices: {
        'Fewer rows than expected': 'Check for ticked names and the page number. Clear selection before choosing a wider list. Count each person once, even if they belong to several companies.',
        'Active or suspended': 'Active means a recorded sign-in and at least one active account membership, with no current sign-in lock. Suspended means all memberships are suspended. Ask the account owner to check access to the specific company.',
        'Sign-in looks different': 'Single sign-on uses the most recent successful sign-in on record. A previous sign-in may have been different. Method not recorded means there is no reliable answer. SMS and an authenticator app are separate ways to verify a sign-in.',
        'List changed': 'Choose Refresh results and check the names and roles again. A role or address can change while the total stays the same. Select the people again before downloading.',
        'Download unavailable': 'Refresh Users. If access is refused, ask a team lead to check your Ops permissions. Never borrow a sign-in. If access is correct and the problem continues, ask Support to check the update.',
      },
    },
  },
  {
    title: 'A demo request download has missing rows',
    match: /\b(demos?|leads?)\b.*\b(export|download|csv|spreadsheet)\b|\b(export|download|csv|spreadsheet)\b.*\b(demos?|leads?)\b/,
    id: 'staff-demo-export', label: 'Download demo requests', team: 'Sales', workspace: 'Demo requests', destination: 'demos',
    caller: 'Did you need the page on screen or every matching request? Please keep the file and contact details private.',
    first: 'Ask an authorised Sales colleague to open Ops → Demo requests. Check the owner, dates in India time and visible columns. Choose Export CSV. With multiple pages, This page only is selected first.',
    contact: 'Choose All matching rows only if needed. Check the selected count and any stopped trial follow-ups before downloading. Private notes and hidden columns stay out. Console cannot download the list.',
    verify: 'Compare the selected count with the file, excluding the heading. Check the latest contact choice in Ops before calling. Downloading a file does not contact anyone.',
    note: 'Please check the demo filters, selected pages, visible columns and contact choices in Ops. Confirm permission before another download. No file or client details are attached.',
    advice: {
      label: 'What happened with the demo download?',
      hint: 'Ask for the selected row count. Keep the file on an approved device.',
      choices: {
        'Only one page arrived': 'Check the page number in the file name. If Sales needs the full list, choose All matching rows and check the total before downloading.',
        'More than 5,000 requests': 'Narrow the dates or choose a smaller group. A single page is only part of the list. Do not report it as the full total.',
        'List changed': 'Choose Refresh results. A different request, owner or trial contact choice can change the file even when the total stays the same. Review the selection again.',
        'Trial follow-ups stopped': 'Do not restart trial calls. Ask Sales to check whether the client separately requested a demo callback before returning it.',
        'Download unavailable': 'Ask Sales to refresh the list and check their Ops role. Read-only staff cannot export demo requests. If the problem continues, tell Support when the check failed.',
      },
    },
  },
  {
    title: 'The client has not received a company takeover link',
    match: /\b(start a client|client setup (?:link|email|invitation)|company setups|take ?over (?:email|link|invitation)|client company invitation)\b/,
    id: 'client-company-start', label: 'Client takeover email', team: 'Support', workspace: 'Email log', destination: 'emailLog',
    caller: 'Did your accountant invite you to take ownership of a new company, or send a checklist for one you already use? Please keep the email link, sign-in codes and passwords private.',
    first: 'Accepting creates the company and gives the person who invited them outside access as an Accountant. Ask the firm’s owner or administrator to refresh Admin Centre → Company setups → Client companies. Check the company and address privately. For a checklist, use Company setup on Home.',
    contact: 'If the email is waiting, let CLOR finish. Ask Support to check the latest attempt in the Ops email log. An accepted email can still be in spam. For a stopped or expired link, agree who will follow up. Only the firm should issue a replacement. The old link then stops working.',
    verify: 'Confirm the firm sees Taken over and the client can open the right company. If setup is incomplete, keep the ticket open and ask Support to check the original company. Do not start a second company or ask for the link.',
    note: 'Please check the latest client takeover email with the firm and confirm who will follow up. Check whether the company already exists before replacing any link. No second invitation requested.',
  },
  {
    title: 'A setup step is stuck or the assignment notice is missing',
    match: /\b(set ?up (?:step|problem|assignment|notice|ticket|help|request|follow up)|(?:stuck|blocked) (?:in |on )?(?:company )?set ?up|(?:company set ?up|onboarding|checklist) (?:is )?(?:stuck|blocked)|my open steps|assign(?:ed|ing)? (?:a |the )?set ?up step)\b/,
    id: 'client-setup-step', label: 'Blocked setup step', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Please open Company setup on Home in Admin Centre. Which step needs help? Can you see a person responsible or a ticket number? You can keep the details private.',
    first: 'Ask the account administrator to check the company and open Follow-up. For an assignment, check All steps and the name beside Responsible. A missing notice does not mean the assignment failed. Ask the person directly to check My open steps.',
    contact: 'Save problem keeps it inside the company. To ask CLOR, use Manage → Review support request and check what will be shared. If the response was lost, reload assignments and check Support for a linked ticket before sending again.',
    verify: 'Ask Support to find the existing ticket in Ops. If CLOR replied, read it and retry the original step. Clear the problem only after it works. Clearing it leaves the ticket open if it was open.',
    note: 'Please check the existing setup ticket and latest reply in Ops. Confirm who is following up and when. Ask the administrator to verify the original step before closing the case. No change to access is requested.',
  },
  {
    title: 'A client cannot open company setup',
    match: /\b(company set ?up|set up (?:a |my |the )?company|set ?up (?:link|instructions|checklist)|onboarding|workspace set ?up)\b/,
    id: 'client-setup', label: 'Company setup', team: 'Sales', workspace: 'Demo requests', destination: 'demos',
    caller: 'Are you signed in to the company you want to set up? In Admin Centre, open Home and look for Company setup. Which step can you see?',
    first: 'The link opens a checklist. It gives no extra access. Ask the account owner or administrator to sign in and check the company code on their own screen. Never ask for a password or sign-in code.',
    contact: 'If the link is missing or the code differs, ask Sales to check the existing demo request and prepare fresh instructions. If the trial ended, ask Billing to check the plan. Keep the existing account.',
    verify: 'Ask the owner to open Admin Centre → Home → Company setup. Check the company and apps. An app on the plan may be off for this company. Ask the administrator to check Apps before requesting a plan change. For a blocked step, check Follow-up and the existing support ticket.',
    note: 'Please confirm the company and current apps with the owner. Check the existing request and prepare setup instructions if available. Ask Billing about an expired plan. No change to access or billing is requested.',
  },
  {
    title: 'A client needs a demo or a call back',
    match: /\b(demo|demos|walkthrough|call ?back|reschedule|appointment|call result|check latest history|saved call checked)\b/,
    id: 'client-demo', label: 'Book a demo', team: 'Sales', workspace: 'Demo requests', destination: 'demos',
    caller: 'Which app is this about? Are you waiting for a call, or do you have a demo booked? What day, time and time zone did you agree on?',
    first: 'A callback is a day to get in touch, shown in India time. A demo is a guided tour booked for a specific time. A demo request alone does not create a trial.',
    contact: 'Ask Sales to check the existing request, the person responsible and the latest call result, even if the trial has started. Choose Check contact status. If trial follow-ups stopped, return only a call the client asked for. If Renewals shows another date, agree who will call. Console cannot book or place calls.',
    advice: {
      label: 'What does Sales see after recording a call?',
      hint: 'If the save was interrupted, ask Sales to choose Check latest history. This only checks the request.',
      choices: {
        'Saved call checked': 'The result matches. Ask Sales to confirm the next call date in India time, or that no further call is due. Do not record it twice.',
        'Another person recorded it': 'Even identical results can belong to different people. Pause calls. Ask the named colleague to confirm what happened and who will call next.',
        'Result unconfirmed': 'Keep the draft open. Compare it with What the team did. Choose Check again if the connection failed. Ask the Sales lead to resolve a difference before discarding the draft.',
        'Access lost': 'Ask an authorised Sales lead to check the existing request. Keep client details private. Do not create another request.',
      },
    },
    verify: 'Check the owner and next date in What the team did and My work. If the two disagree, pause calls and ask Sales to reconcile them. The booking stays separate.',
    note: 'Please check Demo requests for the latest call result and any booked demo. Resolve any duplicate or unconfirmed result before another call. Confirm who will contact the client and when. Keep the existing trial and booking unchanged unless the client asks.',
  },
  {
    title: 'Two staff members may call the same client',
    match: /\b(duplicate calls?|two (?:people|colleagues|staff members?) (?:may |might |already )?(?:calling|called|call|took|claimed)|called (?:me )?twice|overview queue|refresh queue|this row changed|not today|queue marks?|take over (?:a |this |the )?row|who is on it)\b/,
    id: 'staff-queue', label: 'Duplicate calls and queue marks', team: 'the Ops lead', workspace: 'Overview', destination: 'home',
    caller: 'I’ll ask the team to check who is handling this. Was a call already agreed, or would you prefer no more follow-ups?',
    first: 'Pause calls. In Ops → Overview, choose Refresh queue. Mine tells colleagues who is reviewing a row. It does not transfer a ticket, change a callback or approve a request.',
    contact: 'Ask the Ops lead to check the original record and last contact with the named colleague. Sales checks demo and renewal calls. Support checks tickets. Leave stopped follow-ups off.',
    advice: {
      label: 'What does the team see on Overview?',
      hint: 'A Console Viewer can explain the steps and prepare a note. Only authorised Ops staff can change a mark.',
      choices: {
        'Two people chose Mine': 'Refresh queue before acting. Ask both colleagues whether anyone already called. Agree on one person and confirm the next date on the original record.',
        'This row changed': 'Keep the current reviewer. Do not choose Take over again until the colleague confirms the handover. Only a different eligible reviewer can decide an approval.',
        'Save interrupted': 'Choose Refresh queue or Try again to read the latest result. If it still fails, leave the work with the team lead. Do not repeat the change or call.',
        'Not today': 'Only your preview hides the row until midnight in India. Choose Show them, then Bring back. Open the full list to see other work. The actual deadline stays the same.',
      },
    },
    verify: 'Confirm the original owner, one agreed next step and the customer’s contact choice. If nobody can confirm, keep the case open with the Ops lead.',
    note: 'Please pause outbound contact and check the original assignment, recent calls and contact choice. Confirm one responsible colleague and the next agreed date before any further call.',
  },
  {
    title: 'A customer has gone quiet or a trial has stalled',
    match: /\b(quiet (?:account|customer)s?|(?:customer|customers) gone quiet|stalled trials?|trials? (?:has |have )?stalled|trials nobody came back to)\b/,
    id: 'client-inactivity', label: 'Quiet accounts and stalled trials', team: 'Sales', workspace: 'Accounts', destination: 'customers',
    caller: 'Are you having trouble signing in or getting started? We can check the existing account together.',
    first: 'In Ops, open Accounts and choose Quiet accounts or Stalled trials under Status. Quiet means an active plan with no sign-in in the last 14 days. An active plan alone does not prove payment. A stalled trial is still open, started 7 to 30 days ago and had no sign-in after the first day.',
    contact: 'A gap in sign-ins does not explain why someone stopped. Ask Sales to check the owner and the latest contact choice in Renewals. If follow-ups are stopped, leave them off. Only respond to a specific help request.',
    verify: 'A Console Viewer can pass the question to Sales. If sign-in fails, ask Support to help with the existing account. Leave dates, prices and access unchanged.',
    note: 'Please check the last sign-in and the current contact choice before taking any action. No plan change or call is requested.',
  },
  {
    title: 'Did Sales receive my plan change request?',
    match: /\b(move to people|ask for another change|plan (?:change )?requests?|plan change tickets?|retry same request|change (?:my |our |the )?plan)\b/,
    id: 'client-plan-request', label: 'Plan request', team: 'Support', workspace: 'Tickets', destination: 'tickets',
    caller: 'Can you see a ticket number or a retry button? Please keep the form open while we check. Asking for a price leaves your plan unchanged.',
    first: 'For a new price, the account owner or an authorised administrator opens Billing → Plan & seats → Change plan → Ask for another change. If they already sent the request, choose Retry same request only if shown. If they see Check Support or the form is closed, check Support → All before starting again.',
    contact: 'Ask Support to find the ticket in Ops and confirm who will reply. Sales checks the price. No change to the plan or invoice is needed to answer this question. Adding seats or an app directly can create an invoice.',
    verify: 'Confirm one ticket for the request. Ask the client to open it in Support and reply there to add details. If it is missing, ask Support to check the account and access before anyone tries again.',
    note: 'Please look for the existing plan request before opening another ticket. Confirm who will respond and when. No change to access, charges or renewal is requested.',
  },
  {
    title: 'A free trial is ending or will not open',
    match: /\b(trial|trials|try for free|try it free|free access|extra free days|more free days|extend (?:my |our |the )?free period)\b/,
    id: 'client-trial', label: 'Free trial', team: 'Sales', workspace: 'Trials', destination: 'trials',
    caller: 'Which app are you trying, and when did it last open? Please keep your current account while we check the trial dates.',
    first: 'A trial gives temporary access. Ask the owner to open Admin Centre → Billing → Plan & seats and read the trial end date and time. IST means India time. Keep the same account.',
    contact: 'Ask Sales to check the app and date in Ops. If an extension was interrupted, check the latest date before anyone adds days again. Only authorised Sales or Billing staff can extend a trial. An extension is free.',
    verify: 'Ask the owner to refresh Plan & seats and open the app in the right company. If the dates disagree or access still fails, ask Support to check. Agree who will call back and when.',
    note: 'Please check the existing trial, included apps, end time in India and any extension already recorded. Keep the agreed callback and reminder choices. No subscription change is requested.',
  },
  {
    title: 'Can we rely on this agent report?',
    match: /\b(ops agents?|ai agents?|my ai team|manage agents|create agent|agent builder|agent reports?|agent checks?|scheduled agent|delegate work|not delegated|checks? flagged|check overdue|incomplete report|no current report)\b/,
    id: 'staff-agent-reports', label: 'Agent reports', team: 'the Ops owner', workspace: 'AI Workspace', destination: 'aiWorkspace',
    first: 'An agent counts work for staff to review. Only an Ops owner can open AI Workspace → Agents. Ask them to check the schedule, last check time in India and the work list before anyone contacts a client.',
    caller: 'I’ll ask the Ops owner to check the latest list and confirm who is handling it. The report itself sends nothing.',
    contact: 'A Console Viewer can explain the result and prepare a note. The Ops owner controls reports and delegated work separately. If two scheduled checks are missed, ask Engineering to check the background service. Leave client consent and support drafts unchanged.',
    verify: 'Ask the owner to confirm a new check time, compare the count with the same work list and agree who will follow up. Check contact preferences first.',
    note: 'Please compare the agent schedule and last check time with the current work list. Confirm any missing checks, the person responsible and the next review time. No permission change or client contact is requested.',
    advice: {
      label: 'What does the agent show?',
      hint: 'Choose the closest result. This guide cannot read live reports or run checks.',
      choices: {
        'No current report': 'Ask the owner to open the agent and request a summary. Scheduled reports run every 15 minutes. After 30 minutes or midnight in India, check again. On demand means someone has to ask.',
        'Check overdue': 'The delegated list may be out of date. Ask the owner to open Delegate work, choose Run checks now and ask the agent again. Review urgent work directly in the meantime.',
        'Not delegated': 'The owner has not assigned this check. It may be intentional. Leave access unchanged and review the original list with the responsible team.',
        'Below threshold': 'There may still be work. A threshold of three can hide two urgent tickets from the flagged count. Ask the owner to check the actual number and oldest due item.',
        'Paused or off': 'One paused report affects that agent. Turning off internal assistants stops the team. Confirm the intended setting with the owner. Continue checking the work list manually.',
        'Create agent': 'Only the owner can create an agent. Confirm the job, checks, first priority and threshold. Preview with sample data. Start on demand and verify the real totals before scheduling.',
      },
    },
  },
  {
    title: 'Why is a suggested support reply unavailable?',
    match: /\b(ai workspace|support draft settings|support reply assistant|suggest reply|suggested (?:support )?repl(?:y|ies)|support drafts?|draft limit|paused by clor|use in reply|discarded drafts?|chosen for editing|preview expired)\b/,
    id: 'staff-workspace', label: 'Support reply suggestions', team: 'Support', workspace: 'AI Workspace', destination: 'aiWorkspace',
    caller: 'Support can still write a reply. We’ll check the conversation before sending anything. Please keep the ticket and any private details in Support.',
    first: 'AI Workspace is for CLOR staff in Ops. Clients have no setting to change in Admin Centre. Check Ops → AI Workspace → My AI team → Support reply assistant. Ask an Ops owner to check Customers → Accounts → Overview → Support draft settings for the right company.',
    contact: 'Only an Ops owner can change the staff switch, company consent record or daily limits. The owner must verify the company’s agreement and record the ticket or agreement reference before enabling suggestions or changing active limits. A Console Viewer can explain and hand over the issue. Leave settings unchanged during checks.',
    verify: 'Ask Support to check the latest customer message and compare any suggestion with the facts. Use in reply fills the public editor. Only a separate send shares the answer.',
    note: 'Please ask the Ops owner to check consent, the staff switch and draft allowance. Check the latest ticket status. Confirm who will reply. No setting change or message is requested.',
    advice: {
      label: 'What does the support team see?',
      hint: 'Choose the closest match. This checks no live tickets and changes nothing.',
      choices: {
        'Suggest reply is missing': 'Keep any typed reply. Support or an Ops owner needs an open company ticket. Look for an empty public reply box and a customer message as the latest public entry. Private notes do not use suggestions.',
        'Off': 'Ask an Ops owner to check the company and verified consent. Leave suggestions off if consent is unclear. Support can write a reply manually. Saving changes invalidates pending previews and keeps today’s usage.',
        'Paused by CLOR': 'Ask an Ops owner when suggestions will resume. The company preference stays in place. Support can write a reply manually.',
        'Daily draft limit reached': 'Check today’s company and ticket limits. Discarded and expired previews still count. The daily allowance resets at midnight in India. Reply manually if the client is waiting.',
        'Preview expired': 'A preview lasts 15 minutes. Read the latest messages before asking for a new suggestion. Keep any existing reply.',
        'Chosen for editing': 'Check the public conversation before replying. This means a draft was selected. It may have been edited or left unsent.',
      },
    },
  },
  {
    title: 'Who needs a customer success follow-up?',
    match: /\b(customer success|at risk and watch|refresh accounts|inactive customers)\b/,
    id: 'staff-success', label: 'Customer success', team: 'Sales', workspace: 'AI Workspace', destination: 'aiWorkspace',
    caller: 'What were you trying to finish? I’ll check whether someone is already helping and when to expect an update.',
    first: 'In Ops → AI Workspace → My AI team → Customer success, choose Refresh accounts. The list suggests where to look. Choose Review account and check the latest ticket, payment or sign-in before contacting anyone.',
    contact: 'Sales, Support and Ops owners can review this list when internal assistants are enabled. Ask an Ops owner about a missing section. A Console Viewer can hand the question to Sales without contacting the client.',
    verify: 'Confirm the contact choice, who is helping and the next check time. Record follow-up opens account notes. Check what is already there before saving a note.',
    note: 'Please review the account, current contact choices and any agreed callback. Confirm who is following up and when. No new call, payment or plan change is requested.',
    advice: {
      label: 'Which list is open?',
      hint: 'Choose a list to see what to check. This does not log a call.',
      choices: {
        'At risk and watch': 'Check the reason on the account. Ask Support about open tickets and Billing about a possible payment before sending any reminder.',
        'Stalled trials': 'Check whether an owner could sign in and finish setup. Skip regular follow-ups if the client declined. Check a separately requested callback with Sales first.',
        'Inactive customers': 'Check the last sign-in and any access problem. Inactivity alone does not mean the customer wants to cancel.',
        'No accounts listed': 'Choose Refresh accounts and check the selected list. An empty page cannot confirm that every customer is fine. If a check failed, ask the shift lead to check Accounts.',
      },
    },
  },
  {
    title: 'A client is missing the invoice email',
    match: /\b(invoice email|invoice delivery|email history|did not (?:get|receive) (?:the |my )?(?:clor )?invoice|invoice (?:not received|not emailed|did not arrive)|check invoice status|issue invoice)\b/,
    id: 'client-invoice-email', label: 'Invoice email', team: 'Billing', workspace: 'Invoices', destination: 'invoices',
    caller: 'Which company and billing period is this for? Can you see the invoice under Billing in Admin Centre? I’ll check with Billing before anyone sends another copy.',
    first: 'A draft is private to staff. Issuing gives the invoice a number and makes it visible to the client. Email is a separate step. A missing email alone cannot tell us whether an invoice was issued or paid.',
    contact: 'Ask Billing to open Invoices in Ops. After a lost confirmation, choose Check invoice status. This only reads the record. Compare the number, buyer, amount and period. Check Email history and confirm the current recipient privately.',
    verify: 'If history is unavailable, try the history check again. A queued or failed message may retry. Ask Billing to check the email log before sending a copy. If the address is wrong, stop and alert Support. Never issue a replacement just to send an email.',
    note: 'Please check the invoice status, current recipient and email history. Confirm any scheduled retry and who will call back. No replacement invoice, email or payment is requested.',
  },
  {
    title: 'A new subscription stopped before confirmation',
    match: /\b(new subscription|first (?:invoice|bill)|subscription (?:interrupted|confirmation|did not save)|lost subscription confirmation)\b/,
    id: 'client-first-invoice', label: 'First invoice', team: 'Billing', workspace: 'Accounts', destination: 'customers',
    caller: 'Which company and plan did you choose? What start date and price did you agree to? I’ll ask Billing to check before we try again.',
    first: 'A plan can start before its first invoice appears. A draft is for staff to check. The client sees it only after Billing issues it. A free trial or a fully covered first period may have no invoice.',
    contact: 'Ask Billing to open Accounts in Ops, select the account and check Subscription. If the confirmation is missing and the panel is still open, choose Check current subscription. This only reads the records. Compare the plan, dates and amount. A waiting approval may be for another change.',
    verify: 'Ask Billing to check Invoices and the staff audit log if the result is unclear. Do not repeat the change or request payment. Confirm what the client can open in Admin Centre under Billing and agree who will call back.',
    note: 'Please compare the current plan, requested start date, approved price and any pending request. Check for an existing draft or issued invoice and confirm what the client should see. No new subscription, invoice or payment is requested.',
  },
  {
    title: 'The agreed plan is missing after approval',
    match: missingPlan,
    id: 'client-plan-check', label: 'Check an approved plan', team: 'Billing', workspace: 'Accounts', destination: 'customers',
    caller: 'Which plan and start date did you agree to? Let’s check what is active before changing anything or paying again.',
    first: 'Ask the account owner to check the company in Admin Centre → Billing → Plan & seats. Choose Refresh billing. If it is missing, finish any reminder edits and reopen the page. Compare the plan, seats and dates with the quote.',
    contact: 'Ask Billing to open Ops → Accounts, select the account and open Subscription. Check the approved quote and start date. A Console Viewer can pass on the question. Leave the plan, trial and invoices unchanged.',
    verify: 'Ask the owner to confirm the expected price and open the agreed app. If anything still differs, keep the same ticket open and agree who will update the client and when.',
    note: 'Please compare the approved quote, start date, seats and current subscription. Check the offer end date, tax, next bill and any existing payment. Confirm who will update the client and when. No plan change or collection is requested.',
    advice: {
      label: 'What does Plan & seats show?',
      hint: 'Choose what the owner sees. This only shows guidance.',
      choices: {
        'Free trial': 'Ask Billing to confirm the approval was applied and the start date has arrived. Do not start another plan or extend the trial to hide the difference.',
        'Active with nothing unpaid': 'An estimate is a future price. Check the offer end date and the later price. Nothing unpaid means there is no outstanding invoice shown. It does not prove a payment was received.',
        'Price or seats differ': 'Compare monthly or yearly prices before GST, then check tax, add-ons and the discount period. Compare seats bought with seats used. Ask Billing to check any difference before requesting payment.',
        'Could not load': 'Try again. If the plan or seat count stays unavailable, give Support the page and time in the same ticket. A missing amount does not mean the plan is free.',
        'Money left the account': 'Do not pay again. Ask Billing to check the original invoice and payment record. Keep bank details and sign-in codes private.',
      },
    },
  },
  {
    title: 'Can I give a client this demo price?',
    match: /\b(price books?|(?:sample|practice|missing|unavailable|no published) (?:prices?|pricing|quotes?|estimates?|plans?)|could not check (?:demo )?prices|(?:prices?|pricing) (?:missing|unavailable|wont load)|no (?:published )?price list|prices? (?:for )?practice only|no suitable plan)\b/,
    id: 'staff-prices', label: 'Missing or sample prices', team: 'Finance', workspace: 'Demo pricing', destination: 'demoPricing',
    caller: 'I’ll check the current price for your apps and billing period before giving you a figure. When would you like an update?',
    first: 'In Ops, open Demo pricing. Read the price source before discussing an amount. A sample is for practice only. Keep the existing request and callback.',
    contact: 'Finance or an Ops owner checks the price book, plan, billing period and tax. Only they can publish agreed prices. A Console role alone gives no permission to publish.',
    verify: 'Refresh prices and confirm the published plan covers the requested apps. Ask Sales to check the saved quote, offer dates and renewal price before contacting the client.',
    note: 'Please check published plans and tax in Ops. Confirm whether the requested apps and billing period are covered and who will update Sales. No price change or publication is requested.',
    advice: {
      label: 'What does Demo pricing show?',
      hint: 'Choose the wording you see in Ops. This only shows advice.',
      choices: {
        'Sample prices': 'Never send a practice estimate to a client. Ask Finance to confirm the published price before quoting.',
        'No price book published': 'Ask Finance or an Ops owner to check Pricing for a draft. Do not copy practice amounts into a quote.',
        'No suitable plan': 'A price book may exist without a plan for these apps or this period. Ask Finance to check coverage before promising a price.',
        'Could not check prices': 'Choose Refresh prices. If it fails again, tell Support when it failed and ask Finance to verify prices. Keep the original request.',
        'Published prices': 'Check the exact plan, quantity, period and tax. Confirm any discount approval separately before sharing a quote.',
      },
    },
  },
  {
    title: 'Can Sales still use this offer?',
    match: /\b(?:offer|discount|coupon)(?: code)? (?:missing|unavailable|paused|archived|changed|used up|sold out|not found|not showing)|\b(?:missing|paused|archived|expired|unavailable) (?:offer|discount code|coupon)|\b(?:offer availability|offer limit|places? left on (?:an? |the )?offer|refresh offers|all places taken)\b/,
    id: 'staff-offer', label: 'Offer availability', team: 'Billing', workspace: 'Offers', destination: 'offers',
    caller: 'Which plan and billing period did you discuss? I’ll ask Billing to check whether the discount is still available before we confirm a price.',
    first: 'A place is one use of the discount. A preview or a saved quote does not reserve one. Leave any existing subscription alone while Billing checks.',
    contact: 'Ask Sales or Billing to open Offers in Ops, choose Refresh offers and search by code. The numbers on the tabs show where it was found. Only Billing or the Ops owner can change the terms.',
    verify: 'Ask Billing to confirm the current price and deadline in India time. If an existing customer lost a discount, ask Billing to check the subscription and invoice before anyone requests payment.',
    advice: {
      label: 'What does the Offers page show?',
      hint: 'Use the latest check. Console cannot apply or restart an offer.',
      choices: {
        'In force': 'Compare the plan and billing period, places left and cutoff. Ask Sales to preview the price again. The final place can go to another customer before approval.',
        'Scheduled': 'Wait for the start time in India. Check again before quoting the discount.',
        'Paused or over': 'Do not promise it to a new customer. An existing discount can continue. Ask Billing to check the saved terms before changing anything.',
        'Changed while saving': 'Close the panel and refresh offers. Have Billing compare the new terms with the original request. Do not repeat the old change.',
        'Missing or check failed': 'Check the spelling and all four tabs. Try again. If the check still fails, give Support the time of the last successful check. Keep the original quote.',
      },
    },
    note: 'Please check offer availability in Ops. Confirm the plan, billing period, remaining places, cutoff in India time and current price. Compare any existing agreement before contacting the client. No change is requested.',
  },
  {
    title: 'The price changed or a quote needs approval',
    match: /\b(price|prices|pricing|quote|quotes|quotation|discount|offer|coupon|cost more|deal approval|another plan change|check other change|trial decision pending)\b/,
    id: 'client-quote', label: 'Price or approval', team: 'Billing', workspace: 'Demo requests', destination: 'demos',
    caller: 'Which apps did you ask for? Was the quote for users, employees or companies? How many, and was the price monthly or yearly? Billing will check the amount and any discount.',
    first: 'A quote is a proposed price. It does not start a paid plan or take payment. An employee count can differ from the number of people who sign in. If the screen stopped responding, do not repeat the action or promise a discount.',
    contact: 'Ask Billing to check the company’s demo request in Ops. If the error is still open, use Check saved quote after saving a price or Check subscription status after starting a plan or asking for approval. Both checks only read the record. Look for Latest request for this quote. A different plan change may also be waiting.',
    verify: 'Wait for Billing to confirm the price with tax, offer end date, next price and whether the trial changed. A pending discount needs a separate reviewer in Ops. If the request was turned down, withdrawn, expired or not applied, ask Billing to review the decision before anyone tries again.',
    advice: {
      label: 'What does the trial show in Ops?',
      hint: 'Ask Sales or Billing to check Trials. A Console role does not grant permission to approve a price.',
      choices: {
        'Quote awaiting approval': 'Read the deadline in India time. A second Billing reviewer or Ops owner must check this exact quote in Approvals. The person who asked cannot approve it.',
        'Another plan change': 'Open the linked demo request and choose Check other change. A separate decision is holding up this account. Do not promise the discount or submit the quote again.',
        'Deadline passed': 'Check the latest decision on the request. Ask Billing to confirm whether it went through, then recheck the current plan, price and offer before proceeding.',
      },
    },
    note: 'Please compare the saved quote with the requested apps and trial access. Check whether the quantity counts users, employees or companies. Compare today’s price, tax and discounts. Confirm the offer end date, next price, trial or paid status, any pending approval and who will contact the client.',
  },
  {
    title: 'Who takes over a demo, trial or renewal?',
    match: /\b(?:check saved (?:owner|handover)|hand over follow up|(?:demo|trial|renewal|sales|callback) (?:owner|host unavailable|needs handover|hand ?over|transfer)|(?:transfer|reassign|hand over|assign) (?:a |the )?(?:demo|trial|renewal|sales callback))\b/,
    id: 'staff-sales-owner', label: 'Change sales owner', team: 'Sales', workspace: 'My work', destination: 'my-work',
    caller: 'Did you ask for a call, book a demonstration, or agree to both? What date and time did you agree on? We will check who is handling it before anyone calls.',
    first: 'Open Ops → My work → Needs handover with Sales. A demo and its callback share a host. The same client’s trial or renewal can have a different owner. A handover does not give permission to call.',
    advice: {
      label: 'Which work is waiting?',
      hint: 'Choose what Sales can see. Console only explains the steps.',
      choices: {
        'Demo booking': 'In Demo requests, check Looked after by. Keep the agreed time, duration and callback date. If interrupted, choose Check saved handover. Ask the host about a clash before changing the time.',
        'Trial or renewal': 'Sales or Finance can choose Hand over follow-up or Choose owner. Review the name and date, then Confirm owner. If interrupted, use Check saved owner before trying again.',
        'Both': 'Check each owner and date separately. Ask them to agree who will make one call. Never move a booking just to remove a warning.',
        'Declined': 'Keep regular follow-ups off. Return only a separate call the client specifically requested. Check the booking with Sales.',
      },
    },
    contact: 'Ask Sales to confirm the named colleague. If nobody is available, ask the Sales lead for cover. Ask Finance about a payment under review. Do not ask for another payment.',
    verify: 'Ask the new owner to check Assigned to me and confirm the original dates in India. A clear handover list does not prove a call took place. Check the call result separately.',
    note: 'Please check the current owners of the booking and follow-up separately. Confirm the original dates, latest result and contact choices. Agree who will respond. No call or change to reminders requested.',
  },
  {
    title: 'A support ticket needs a new owner',
    match: /\b(needs handover|hand ?over (?:a |the )?(?:support )?ticket|assign (?:a |the )?(?:support )?ticket|ticket (?:owner|handover|needs a new owner)|reassign (?:a |the )?(?:support )?ticket|support handover|change ticket owner)\b/,
    id: 'staff-ticket-owner', label: 'Change ticket owner', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Which ticket needs attention? Has anyone already replied or agreed a call time? Keep the same ticket so the next person can see what was promised.',
    first: 'A call can still be due while you wait for a client reply. Ask Support to open Ops → My work → Needs handover and check the latest reply and time in India.',
    contact: 'In Ops, Support can open the ticket and choose Hand over ticket, or Assign ticket if nobody owns it. Choose a colleague, then Review owner and Confirm owner. This keeps the original deadline. No message is sent. Console cannot change the owner.',
    verify: 'Ask the new owner to confirm the ticket, action and time in My work → Assigned to me. If the save was interrupted, choose Check latest ticket first. If nobody is available, contact the Support lead. Never move a deadline just to clear an alert.',
    advice: {
      label: 'What does My work show?',
      hint: 'Ask Support to check the original record. Choosing here only shows guidance.',
      choices: {
        'Overdue call': 'Check the latest reply before calling. Ask the new owner to confirm the original time and respond now.',
        'No deadline': 'Assign the existing ticket. Agree the next check separately with the new owner.',
        'Demo or renewal': 'Ask Sales to check the demo or renewal, including callback dates and any request to stop calls. Keep the same record.',
        'Nobody available': 'Contact the Support lead now. Ask an Ops owner to check who has access. Keep the original deadline visible.',
      },
    },
    note: 'Please check the current ticket owner and any promised time. Confirm who will take over and when they will respond. Keep the existing ticket and deadline. No client message requested.',
  },
  {
    title: 'A client wants one billing callback',
    match: /\b((?:billing|support|one time|single|one|ticket) call ?back|(?:one|single) call|call me back|plan one callback|overdue (?:support )?call|missed support call ?back)\b/,
    id: 'client-callback', label: 'One billing callback', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Is this just one call? Which day, time and time zone work for you? Please wait for Support to confirm the time in your ticket.',
    first: 'Check the company and look for an existing ticket. If follow-ups have stopped, the owner can open Admin Centre → Billing → Plan & seats → Ask about a callback. Use the same ticket for updates. Leave Renewals closed for one call.',
    contact: 'Ask Support to open the billing ticket in Ops → Tickets. Choose Plan one callback or check the existing follow-up. Pick the person who will call and enter the agreed time in India. Review and save. Only Support can plan the call.',
    verify: 'Check the owner and time in My work. If the save is unclear, choose Check latest ticket before trying again. When confirming the call, leave Keep the next step with Support checked and use Send reply. The client sees “With CLOR”. An overdue call alert means Support should check the ticket before calling. Marking it solved removes the call.',
    note: 'Please check the existing billing ticket and agree one call with the client. Confirm the time in the ticket. Keep regular follow-ups stopped and leave reminder settings unchanged.',
  },
  {
    title: 'Billing needs to check automatic invoice reminders',
    match: /\b(review schedule|check saved schedule|reload schedule|invoice settings|automatic invoice reminders?|invoice reminder schedule|matching invoices|reminder days)\b/,
    id: 'staff-invoice-schedule', label: 'Check the invoice reminder schedule', team: 'Billing', workspace: 'Invoice settings', destination: 'invoicing',
    caller: 'Is this about one customer or the automatic emails for all CLOR customers? Has anyone already paid or reported a second charge?',
    first: 'For one customer, leave the shared schedule alone. Ask Billing to check the invoice and Email history. Account owners can check their own choices in Admin Centre → Billing → Plan & seats. Keep disputed payments with Finance.',
    contact: 'For a change across CLOR, only Billing or the owner can confirm it in Ops → Invoice settings → Reminders. Review schedule shows matching invoices for the day in India. It sends nothing. Restarting can include unpaid invoices issued since the first switch-on, even during a pause.',
    verify: 'If the list changed, choose Reload schedule and review it again. If a save was interrupted, choose Check saved schedule before trying again. Check the saved days and first start date. Matching invoices do not prove delivery. Ask Billing to check the email history after the next run.',
    note: 'Please check the saved invoice reminder schedule, first start date and affected invoices before any change. Confirm whether this concerns one account or all customers. Check for payment before any contact. No new email is requested.',
  },
  {
    title: 'Why did a trial email stop?',
    match: /\b(trial countdown|trial emails?|trial ending emails?|trial ended emails?|no trial email|stopped trial (?:email|notice)|number of days left changed|trial notice|days left (?:is |are )?wrong)\b/,
    id: 'staff-trial-mail', label: 'Stopped trial email', team: 'Billing', workspace: 'Renewals', destination: 'renewals',
    first: 'Ask the owner to open Admin Centre → Billing → Plan & seats and check the trial end date. A missing email does not extend a trial or start a paid plan.',
    caller: 'What end date do you see in Plan & seats? I can check why a notice stopped. You do not need to forward the email or share a sign-in code.',
    contact: 'Ask Billing to open Ops → Renewals → View follow-up → Recent billing emails. Confirm the current period and contact choices. A Console Viewer cannot change those choices or send a replacement.',
    verify: 'Compare the date in both apps. If the dates differ or access is blocked earlier, ask Support to investigate. Confirm who will update the owner and when.',
    note: 'Please compare the trial date, last notice and contact choices. Confirm the current end date with the owner. Leave stopped emails, callbacks and the plan unchanged.',
    advice: {
      label: 'What happened to the notice?',
      hint: 'Choose the closest description. This guide does not read client mail.',
      choices: {
        'Countdown changed': 'A delayed message would give the wrong number of days. Leave it stopped. Use the current trial date and check for a newer notice.',
        'Contact choice': 'Check the saved reminder settings with the owner. Keep them unchanged. An agreed demo callback is separate.',
        'Owner changed': 'Do not forward the previous message. Ask the current account owner to review Plan & seats.',
        'After trial ends': 'This is a notice after the trial ends. It gives no advance warning. Use the end date to plan the next step.',
        'No email expected': 'Check Plan & seats directly. Ask Billing to confirm the delivery status if the owner expected a reminder. Never promise a new email.',
      },
    },
  },
  {
    title: 'A client wants to pause reminders or resume a follow-up',
    match: /\b((?:trial|renewal|billing|payment|invoice|trial ending|renewal payment) reminders?|reminder emails?|reminder settings|check saved (?:choices|follow up)|(?:stop|pause|resume|restart|reopen|declined|decline|no more) (?:a |my |the )?(?:(?:trial|renewal) )?(?:follow ?ups?|callbacks?|calls?|reminders?)|follow ?ups? (?:have )?(?:stopped|declined)|customer asked to resume)\b/,
    id: 'client-followup', label: 'Calls and reminder emails', team: 'Billing', workspace: 'Renewals', destination: 'renewals',
    caller: 'Do you want fewer emails, a pause in calls about this trial or bill, or a callback on a particular day? We can keep your current plan.',
    first: 'For reminder emails, the account owner can open Admin Centre → Billing → Plan & seats → Change reminder settings. The hours use India time and apply to every company on the account. Check saved choices reads the latest settings after an interrupted save.',
    contact: 'If calls have stopped, the owner can choose Ask about a callback and review their tickets before sending a request. For one call, ask Support to choose Plan one callback on the billing ticket. For regular follow-ups, ask Sales or Billing to check Ops → Renewals → Declined even after a trial extension. Reopen only when the client asks to restart regular contact. For a separate demo booking, ask Sales to check Demo requests too. Choose Check contact status to refresh without calling or restarting reminders. Console cannot change contact choices.',
    verify: 'If a save was interrupted, choose Check saved follow-up before calling. Confirm the current period, owner and agreed date in My work. Reopening may restart reminder emails under the saved settings. Turning off reminders does not cancel a plan or an invoice.',
    note: 'Please check the current trial or renewal in Ops, including Declined. For a single call, use the support ticket. Confirm the client asked to restart regular contact before reopening. Check the agreed date and who will follow up. Leave the subscription and email settings unchanged.',
  },
  {
    title: 'A client wants to stop or restart renewal',
    match: /\b(cancel(?:ling|led)? (?:my |our |the |this |a )?(?:plan|subscription|trial|renewal)|stop (?:my |the |our )?(?:renewal|renewing|subscription|plan|after the trial)|renewal (?:is )?(?:off|back on)|turn (?:auto )?renewal (?:off|back on|on)|turn off (?:auto )?renewal|keep (?:my |the )?plan|resume renewal|dont renew|do not renew|reopen (?:the )?subscription|end (?:my |the )?subscription)\b/,
    id: 'client-stop', label: 'Stop or restart renewal', team: 'Billing', workspace: 'Accounts', destination: 'customers',
    caller: 'Do you want to stop the next renewal, keep the plan, or end access immediately for every company? You can leave the screen open while we check. I’ll check with Billing before anyone changes access.',
    first: 'For the end of the period, the account owner can open Admin Centre → Billing → Plan & seats → Change plan → Stop renewing. Check the date in India time. If the reply was lost, choose Check renewal status. If renewal is already off, leave it off unless the owner wants to keep the plan.',
    contact: 'Only Billing can handle immediate cancellation in Ops → Accounts → select the account → Subscription. Cancel subscription now stops access for every company immediately. Never use it just to stop renewal. A Console Viewer can explain and hand over the request.',
    verify: 'To restart before the end, the owner can choose Keep the plan and review Turn renewal back on. A cancelled or ended plan needs Billing. Check the latest status, dates and any existing invoice separately. Turning off reminders does not stop renewal.',
    note: 'Please check the current subscription, trial or period end and existing invoices. Confirm whether the owner wants to stop the next renewal, resume or end access immediately. This note does not authorise a change.',
  },
  {
    title: 'A client asks about the next bill or renewal',
    match: /\b(renew|renewing|renewal|renewals|next bill|next invoice|plan name|subscription|cancel my plan)\b/,
    id: 'client-renewal', label: 'Next bill', team: 'Billing', workspace: 'Subscriptions', destination: 'subscriptions',
    caller: 'Does Billing show an estimate for your next bill or an invoice that is due? We can check the date and amount with Billing.',
    first: 'Ask the owner to open Billing in Admin Centre. Check whether they mean the estimated next bill or an amount already due. An estimate is not a payment request. On Plan & seats, “After the offer” shows a later estimate with current add-ons and GST. Check whether the price is monthly or yearly. If the offer covers the whole period and the next estimate is ₹0, do not request payment for that period.',
    contact: 'If access stopped during a free month, ask Billing to check the access date and renewal history. Compare any paid add-ons with the actual invoice. If a payment may already have gone through, ask the client to pause.',
    verify: 'Wait for Billing to confirm the amount, date and any payment already received. Ask the owner to check the plan and balance in Admin Centre.',
    note: 'Please check the access date, discount, paid add-ons, next estimate and any issued invoice. Confirm what is due, when and whether a payment is already recorded.',
    advice: {
      label: 'What does Plan & seats show?',
      hint: 'Ask the account owner to read the heading. Keep payment and account details private.',
      choices: {
        'Renewal price needs confirmation': 'The offer ends by renewal and the regular price is missing. Never promise the old price or a free period. Ask the owner to choose Ask Billing to check the price. Look for an earlier renewal ticket before preparing a question. Nothing is sent until the owner sends it.',
        'Estimate only': 'Confirm the period and whether the price is monthly or yearly. Check add-ons and GST. An estimate can change. Wait for an issued invoice before asking for payment.',
        'Offer covers the plan': 'A covered plan can still have paid add-ons. Check the total for this period. If it is zero, do not request payment. A later estimate belongs to a different period.',
        'Invoice already issued': 'Ask Billing to check the invoice, period and any payments. Keep the original invoice. If money may have left the account, do not ask for a second payment.',
        'No confirmation yet': 'Keep one renewal ticket. Ask Billing to confirm the agreed regular price and date. Check Plan & seats again after correction. Leave any draft unissued and keep the current contact choices.',
      },
    },
  },
  {
    title: 'An accountant needs access to a client’s company',
    match: /\b(refresh access|grant access again|accountants?|auditors?|outside access|external firm|ca firm|chartered accountant|ca access)\b/,
    id: 'client-accountant', label: 'Accountant access', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Which company and app do you need? Please keep your password and codes private. Your company administrator decides what the accountant can open.',
    first: 'Ask the administrator to open Admin Centre → Users & access → Outside access → Accountants. Check the company, branch and end time in India. For a new accountant, use Add accountant with their own verified CLOR email. No invitation email goes out.',
    contact: 'After an interrupted change, ask the client to choose Refresh access and compare the requested action with the current entry. Check again reads the record without changing access. For Paused, check the date before using Resume. For Expired, a new date restores access immediately. For Ended, an administrator must check the old roles and grant access again. If unsure, leave it closed and ask Support.',
    verify: 'Use Review role to check what they may do in Members. Ask the accountant to sign in themselves and confirm the intended app works in the right company. If it fails, keep one ticket and agree when Support will call back.',
    note: 'Please check accountant access with the client administrator. Confirm the company, branch, permitted apps, role and end time in India. Leave access unchanged and confirm who will follow up.',
  },
  {
    title: 'An access reminder is missing or paused',
    match: /\b((?:invitation|invite|outside access|accountant|access) (?:rule|reminders?|automation)|reminders? (?:for |about )?(?:an? )?(?:invitation|invite|outside access|accountant|access)|unanswered invitations?|outside access ending|reminder rule|check latest notice|retry this notice|notice retry|retry a notice|refresh notices)\b/,
    id: 'client-reminder', label: 'Access reminders', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Were you expecting a reminder inside CLOR or an invitation email? Which company and reminder were you checking? Please keep the invitation link private.',
    first: 'Open Admin Centre → Automations for that company. For Unanswered invitations, CLOR reminds the sender or owner inside the app. For Outside access ending, it warns selected people. Neither rule sends an invitation or changes access.',
    contact: 'Ask someone who can edit the company profile to check the rule and Activity. Posted means the reminder appeared in CLOR. Check the invitation email separately in Members → Invited. For Skipped, read the reason. If a save stopped responding, choose Check saved rule. After an interrupted retry, choose Check latest notice. This only checks the record.',
    verify: 'For Failed, check the time and recipient. Choose Show all notices and review a retry only if offered. If the entry is missing or the limit was reached, ask Support. For a close deadline, check access directly. To resume reminders, use Review settings, preview and publish.',
    note: 'Please check the reminder with a company profile editor. Confirm the intended recipient, current version and latest notice status. Check why it was skipped or failed before retrying. Keep links and private details out of this note.',
  },
  {
    title: 'A staff alert for sales or attendance is missing',
    match: /\b(staff automations?|ops automations?|staff checks?|first contact due|lead alerts?|attendance alerts?|delayed attendance rule|automation rules?|automation failed|automation stopped running|scheduled result (?:is )?overdue|check schedule|delayed attendance check|staff alerts?)\b/,
    id: 'client-automation', label: 'Staff alert rules', team: 'Support', workspace: 'Staff automations', destination: 'alerts?section=automations',
    caller: 'Is this about a callback or a missing attendance record? When did you expect it? I’ll ask the team to check the original record.',
    first: 'Every ten minutes, enabled rules look for unanswered enquiries or delayed attendance and update staff alerts. They never call clients or resend attendance. A missing alert does not prove the work is done.',
    contact: 'In Ops, open Alerts → Staff automations. Refresh Alerts. Check the team and the last scheduled result for this version. After 20 minutes without one, ask the engineer on duty to check the schedule. Ask the named team to check enquiries or attendance manually. Only an Ops owner can change or retry a rule. Pausing closes its alerts immediately.',
    verify: 'A manual retry checks the work once. Look for a new successful Scheduled entry in Check history and versions. Confirm the original work with the team. For another failure, contact the engineer on duty. If pay is at risk, tell Support immediately.',
    note: 'Please check Staff automations in Ops. Confirm the rule, team and last scheduled result. Check the original work manually. Ask an Ops owner about a failed check and tell Engineering if it fails again or the schedule is overdue.',
    advice: {
      label: 'What does Staff automations show?',
      hint: 'Ask a colleague with Ops access to read the rule status. This guide cannot see or change alerts.',
      choices: {
        'Off or paused': 'No new alerts will appear for this rule. Pausing also closes old alerts. Ask the named team to check the work manually and an Ops owner to confirm whether the pause was intended.',
        'Waiting for the first check': 'Look at when this version was published. Checks normally run every ten minutes. If the first scheduled result is missing after 20 minutes, follow the overdue steps. Check urgent work now.',
        'Scheduled result overdue': 'Refresh Alerts and choose Check alert schedule. If still overdue, tell the engineer on duty which rule and time you saw. Ask the team to check the original records. Do not restart the service or repeat an import.',
        'Check failed': 'The alert list may be out of date. Ask an Ops owner to retry the failed check once. If it fails again, contact the engineer on duty. Check attendance before payroll or confirm who will call the client.',
        'Manual retry succeeded': 'The retry ran once. Wait for a new successful Scheduled entry for this rule in Check history and versions. Check the actual enquiry or attendance register before closing the issue.',
        'Job on time but alert missing': 'The job can run while one rule fails. Check the latest result for this version, the responsible team and what the rule includes. An enquiry with a booked demo or saved quote is skipped.',
      },
    },
  },
  {
    title: 'A client wants to withdraw an invitation',
    match: /\b(?:(?:withdraw|withdrew|withdrawing|cancel|revoke) (?:an? |the |my |this )?(?:pending )?(?:invitation|invite)|(?:invitation|invite) (?:was |is )?(?:withdrawn|withdrawal|cancelled|revoked))\b/,
    id: 'client-invite-withdraw', label: 'Withdraw an invitation', team: 'Support', workspace: 'Accounts', destination: 'customers',
    caller: 'Has the person already joined, or are you trying to stop a link they have not used? Keep links and codes private.',
    first: 'Ask the account owner or administrator to open Admin Centre → Members → Invited. Check the address, company, role and latest request time together. Only the client should decide which link to withdraw. Console cannot cancel a link.',
    contact: 'If the link is still open, choose Withdraw and compare the request number and time before confirming. This stops that link only. It leaves existing member access unchanged.',
    verify: 'If the address is wrong, tell the owner and Support immediately. Check Members for access and review any other open invitation. Do not send a replacement to test the result.',
    note: 'Please ask the account administrator to check invitation history and existing access in Members. Confirm the latest request time and status. Keep addresses, links and codes private.',
    advice: {
      label: 'What happened when the administrator tried to withdraw?',
      hint: 'Ask for the status only. This guide cannot see the invitation.',
      choices: {
        'Invitation changed': 'Someone may have replaced the link. Refresh invitations. Check the newest request with the owner before deciding again.',
        'No reply or missing row': 'Open all invitations and search by email. If you see only pending invitations, choose Show all invitations or All first. A missing pending row does not prove withdrawal. Check the request time and status before trying again.',
        'Withdrawn': 'That link has stopped working. Check for another invitation and confirm existing access in Members. If this was a mistake, the owner can invite the person again.',
        'Already joined': 'Ask the owner to check access in Members now. Withdrawing a link cannot remove a member. Escalate unexpected access to Support immediately.',
        'Access changed': 'Stop here. Ask the account owner to review the invitation. Do not ask for their password or sign-in code.',
      },
    },
  },
  {
    title: 'An invitation changed or the reply was lost',
    match: /\b(replace (?:an? |the )?(?:invite|invitation)|change (?:the )?(?:invite|invitation) (?:access|role|branch)|(?:invitation|invite) (?:changed|replacement|result unknown|wrong role)|check latest invitation)\b/,
    id: 'client-invite-change', label: 'Replace an invitation', team: 'Support', workspace: 'Accounts', destination: 'customers',
    caller: 'Did you want to change access, or did the page stop after you sent the invitation? Please keep links and sign-in codes private.',
    first: 'Ask the company administrator to choose Check latest invitation if the result is unclear. This sends no email. If the page closed, open Admin Centre → Members → Invited and look up the address. If the person already joined, check Members instead.',
    contact: 'For a change, ask the administrator to compare the old and proposed role, company and branches. Back to edit keeps the original link. Replace invitation cancels it and requests a new email with a 7-day link. Only the client should decide who gets access.',
    verify: 'If someone else changed the invitation, stop and check the latest request with the owner. Confirm the person joined the right company with the intended access. If anything looks wrong, contact Support before sending again.',
    note: 'Please confirm the latest invitation time and status with the owner. Check the intended company, role and branches before replacing a link. Keep links and sign-in codes private.',
  },
  {
    title: 'An invitation is missing or the link expired',
    match: /\b(invite|invites|invited|invitation|invitations|joining link|join link|link to join)\b/,
    id: 'client-invitation', label: 'Invitation link', team: 'Support', workspace: 'Accounts', destination: 'customers',
    caller: 'Please keep the link and sign-in code private. Which company are you joining? Does the newest email say the link has expired, or is the email missing?',
    first: 'Ask the account owner or administrator to open Admin Centre → Members → Invited. Search by email and check the latest request time. If setup changed hands, the assigned administrator can open Check invitation emails on Home. Choose Refresh invitations to check without sending another email. If they joined, check sign-in or access instead. For a withdrawn invitation, ask the administrator to review access.',
    contact: 'Support can search waiting and expired links under Customers → Accounts → Users in Ops. Choose Check email delivery to find active links with stopped, unconfirmed or pending email. Console cannot send links.',
    verify: 'Only replace a missing or expired link after checking the address. A new link lasts 7 days and cancels the old one. If the result is unclear, refresh first. Confirm the person joined the right company and branch.',
    note: 'Please check the invitation status and last email request with the account administrator. Verify the intended role and branch. Check for an existing replacement before resending. Keep links and codes private.',
    advice: {
      label: 'Which invitation status can the administrator see?',
      hint: 'Ask for the latest request time and status only. A reminder inside CLOR does not confirm the invitation email arrived.',
      choices: {
        'Email stopped': 'Ask the owner to check the address and open a Support ticket in Admin Centre. Avoid requesting another link until Support checks delivery.',
        'Delivery unconfirmed': 'Check with the recipient first. Refresh invitations and compare the latest request time. Ask Support if delivery stays unclear.',
        'Delivery pending': 'Wait for the current attempt. Refresh invitations in a few minutes. A replacement would cancel the current link.',
        'Sent to the email service': 'The service accepted the message. Ask the recipient to check spam and confirm they received the newest email.',
        'Already joined': 'Stop sending invitations. Ask the administrator to check the person’s sign-in and app access in Members.',
        'Expired or withdrawn': 'Check with the account administrator. Only replace an expired link if the person still needs access. For a withdrawn link, confirm why access was removed first.',
      },
    },
  },
  {
    title: 'An employee left and their work needs a new owner',
    match: /\b(mark(?:ed)? (?:as )?left|employee (?:has )?left|check sign in and work|hand over their work|employee departure|leaving employee|last working day|offboarding a member|handover changed|handover refused|cannot transfer the open work|outside this colleague s team|choose a colleague who can|receiving colleague cannot open)\b/,
    id: 'client-departure', label: 'Employee departure', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Is this a permanent departure, a temporary pause or a move to another company? Has anyone already tried to save? Please keep the reason, employee details and any sign-in codes private.',
    first: 'Ask the client administrator to check Admin Centre → Members → Before they leave. For a temporary pause, check suspension instead. Mark as left ends sign-in across affected companies immediately, even with a future last working day. For a guest check outside access. If sign-in must stop urgently, ask the client administrator about suspension.',
    contact: 'Only the client administrator should save. They need another administrator in every company and an active colleague with access to the waiting work. If CLOR refuses the handover, check the colleague can answer the HR request, update attendance or decide the approval for that team. Pick another eligible colleague or reassign the item in its original app. Never grant extra access just to finish.',
    verify: 'If saving was interrupted, choose Check sign-in and work. If the panel closed, reopen Members and check the status. Confirm the receiving colleague can open the work in People. If sign-in and assignments disagree, stop and ask Support. Reactivation does not return the work.',
    note: 'Please check the sign-in status, company access and remaining assignments with the client administrator. Confirm the receiving colleague can open transferred work. Keep the case open if the records disagree. No change to access is requested.',
  },
  {
    title: 'A company role changed or did not save',
    match: /\b(company roles?|change role|save role|role change|role review|review role|branch roles?|lost permissions?|new permissions?|wrong role|staff roles?|member roles?)\b/,
    id: 'client-role', label: 'Company role change', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Which task did you expect to do, in which company and branch? Please leave the role as it is while we check. Keep sign-in codes private.',
    first: 'A role is a set of tasks someone may do. Ask the client administrator to open Admin Centre → Members, choose the person and check the company. Change role → Review role shows what they gain and lose. A review changes nothing.',
    contact: 'Only the client should save. Saving replaces all direct company roles. Branch roles and roles from a group can still give access. Never suggest administrator access as a quick fix. If the change was unexpected, alert Support.',
    verify: 'If saving was interrupted, choose Check latest role. If the form closed, reopen Members. Confirm the saved role, then ask the person to check the intended task. For a mismatch, keep the same ticket and agree on a follow-up time.',
    note: 'Please check the saved company role with the client administrator, including branch and group permissions. Confirm the intended task and who will follow up. No permission change is requested.',
  },
  {
    title: 'Who needs help with app access?',
    match: /\b(unused seats?|inactive seats?|seat counts?|never signed in|away for 30 days|not signing in|review (?:member )?access|free (?:up )?a seat|seats? in use|hasnt signed in)\b/,
    id: 'client-seats', label: 'Review member access', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Is this a first sign-in or has the person used the app before? Please keep their access unchanged while we check. You can keep names and codes private.',
    first: 'Ask the account owner or administrator to open Admin Centre → Billing → Usage → Not signing in. From Home, Review access goes to the same list. Here a seat means one person with access to at least one app.',
    contact: 'Ask the administrator to select the person and check the company, branch and role. If the list is unavailable, ask the account owner for help. Console cannot change client access.',
    verify: 'Confirm the intended app opens in the right company. Only an authorised administrator should change access. Removing an app may leave the plan cost unchanged. Ask Finance to confirm any billing effect.',
    note: 'Please check whether the member needs first-time setup help or has lost access. Confirm the company, role and branch with the administrator and check the original task. No change to access or billing is requested.',
    advice: {
      label: 'What does Usage show?',
      hint: 'Ask for the status only. Keep names, invitation links and sign-in codes private.',
      choices: {
        'Never signed in': 'Ask the administrator to check the invitation under Members → Invited. If it was accepted, check sign-in and app access before sending another invitation.',
        'Away for 30 days or more': 'Check with the member before changing access. Leave, a different job or a sign-in problem may explain the gap.',
        'Seat counts unavailable': 'Choose Try again. A failed check cannot tell you how many people have access. If it fails again, ask Support to check.',
        'Member missing from the list': 'This list only shows people who can sign in and have an app. Ask the administrator to check Members for access, suspended accounts and invitations.',
      },
    },
  },
  {
    title: 'A client cannot open an app or branch',
    match: /\b(branch check|check branch access|no active branch|roles do not match assigned branches)\b|\b(client|customer|employee|member|user|branch)\b.*\b(access|permission|permissions|denied|disabled)\b|\b(missing|no access to|cannot open|cant open)\b.*\b(branch|company|app)\b/,
    id: 'client-access', label: 'Missing access', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Can you sign in? Which app or branch is missing? If you see records that belong to someone else, please stop there and leave them closed.',
    first: 'Ask whether the client can sign in and which company, app or branch is missing. If they see someone else’s records, stop and alert the security lead immediately.',
    contact: 'Ask their company administrator to check the invitation, role and branch in Admin Centre. Support can check the subscription. Do not ask for sign-in codes or grant wider access.',
    advice: {
      label: 'What does Admin Centre show in Members?',
      hint: 'An app can be listed even if the person cannot open it at their office. Console cannot change client access.',
      choices: {
        'No active branch': 'Ask the company administrator which active office this member should use. Check Branches on the existing member. Avoid sending another invitation.',
        'Role at another branch': 'Check Branches and Roles by branch for the same office. A role at a different office cannot open this one. Ask the administrator to review the smallest change needed.',
        'No warning': 'Check sign-in, company, subscription and the exact task. A branch check alone cannot confirm permission for every action. If it still fails, ask Support to review the message without passwords or codes.',
      },
    },
    verify: 'Ask the client to sign in again and confirm only the intended company, app and branch are available.',
    note: 'Please check the invitation, role, branch and subscribed apps with the company administrator. Confirm the smallest access needed and how the client can verify it.',
  },
  {
    title: 'A client can’t sign in',
    match: /\b(log(?:ging)? ?in|sign(?:ing)? ?in|locked out|password|otp|verification code)\b/,
    id: 'client-login', label: 'Client sign-in', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    caller: 'Please keep your password and sign-in codes private. Which app are you opening, and when were you last able to sign in?',
    first: 'Ask which app, when it last worked and whether a colleague can still sign in. Never ask for a password or a sign-in code.',
    contact: 'Ask Support to check one account. If several clients are affected, tell the engineer on duty immediately.',
    verify: 'Ask the client to sign in themselves and confirm the right company opens.',
    note: 'Please check the existing sign-in issue and confirm whether other clients are affected. Confirm who will follow up. No change to access is requested.',
  },
  {
    title: 'An invoice or record won’t save',
    match: /\b(duplicate record|record missing|missing invoice|invoice missing|not saved|save failed|error saving)\b|\b(invoice|record|document|wont|cannot|cant|didnt|failed to|unable to)\b.*\bsav(e|ing)\b/,
    id: 'client-save', label: 'Save failed', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    path: '/monitoring', relatedGuide: 'books-save',
    caller: 'Please wait before saving again. Which screen were you on and what happened after you pressed Save? We need to check whether it went through.',
    first: 'Ask Support to search for the record first. A missing reply can still mean the save worked. Repeating it could create a duplicate.',
    contact: 'For repeated failures, send the app, time and error reference to the engineer on duty. Leave client records in Support.',
    verify: 'Have Support confirm that exactly one correct record appears in the right company.',
    note: 'Please check whether the original record was saved before advising a retry. Confirm the correct company and check for duplicates.',
  },
  {
    title: 'Attendance punches are missing',
    match: /\b(punch|punches|clock in|clock out|attendance|biometric|reader|time clock)\b/,
    id: 'client-attendance', label: 'Missing attendance', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    path: '/integrations', relatedGuide: 'missing-punch',
    caller: 'Which branch is affected, and when did the last record arrive? Please leave the device connected while we check for records waiting to come through.',
    first: 'Ask which branch is affected and when records last arrived. In Admin Centre → Integrations → Attendance readers, open Connection details and choose Report missing punches if available. Review the reporting branch and totals with the client. Leave the device connected. Avoid a reset or a second import.',
    contact: 'Use the same ticket. Ask Support to compare Reader report at opening with Ops → Broken connections. A client can allow a separate Engineering report. Keep reader details and employee records out of Console. Report several affected companies to the engineer on duty.',
    verify: 'If confirmation is missing, switch to the reporting company in Admin Centre and reopen the same ticket. Ask its administrator to check the reader report if needed. Confirm the missing time appears once on the correct day and the full register matches the original log before payroll.',
    note: 'Please check the branch connection, last successful transfer and any waiting punches. Confirm the original time appears once before payroll.',
  },
  {
    title: 'A scheduled activity report is missing',
    match: /\b(snoozed (?:activity )?(?:report|link)|remind me tomorrow (?:report|link)|report (?:snoozed|remind me tomorrow)|two report links|scheduled (?:activity )?(?:reports?|links?)|activity (?:reports?|links?|notifications?)|company activity|report recipients?|schedule (?:a |the )?report|report (?:link|notification|missing|late|didnt arrive|hasnt arrived|still shows old filters|schedule changed)|old report link|earlier link unconfirmed|missing (?:monthly |weekly |daily )?report)\b/,
    id: 'client-report', label: 'Missing activity report', team: 'Support', workspace: 'Background jobs', destination: 'health',
    caller: 'In Admin Centre, open Security → Audit log → This company. Choose the branch and open Scheduled activity links. What status and dates do you see? You can keep the report private.',
    first: 'Check the branch and the due date. Checks start from 9 am India time. The link appears in Notifications under Review company activity. No email is sent.',
    contact: 'Ask the recipient to choose Refresh schedules. A branch administrator can use Add another recipient. Each person gets a private link. Support can check for delays across all companies in Ops, but cannot confirm an individual delivery there.',
    verify: 'Compare the branch, dates and filters. Ask the recipient to confirm the next link. Never forward an activity link or request a copy of the report.',
    note: 'Please check Scheduled activity reports in Ops under Background jobs. Record the time and number of delayed checks. If checks are late, alert the engineer on duty. Confirm the next link with the recipient.',
    advice: {
      label: 'Which status does the recipient see?',
      hint: 'Ask for the status and dates only. Choosing an answer here does not change the schedule.',
      choices: {
        'No checks yet': 'Check the first date. A new or replaced schedule starts at its next check. Earlier links keep their original filters. Avoid creating a second schedule.',
        'Due or delayed': 'Refresh schedules. Checks run every 15 minutes. If the check is at least 30 minutes late, ask Support to check Background jobs and alert the engineer on duty. The recipient can use Open report for the dates shown without posting another link.',
        'Earlier link unconfirmed': 'An older link may use different filters or no longer be available. Ask the recipient to check the next link against the branch, dates and fields. If it still differs, contact Support.',
        'Remind me tomorrow': 'This hides one link until 9 am India time the next day. Ask the recipient to refresh Scheduled activity links and use Open report for the dates shown. Only they can see the reminder time. Leave the schedule and notification settings alone.',
        'Two links together': 'Match the report dates in each title. A reminder can return alongside a new report. Open the period the client needs. If the dates are unclear, use Scheduled activity links in Admin Centre. Do not create another schedule.',
        'Link posted': 'Check the date. A previous result cannot confirm a later report. Ask the recipient to look for Review company activity in Notifications and check the dates before using it.',
        'No new link or muted': 'A link may already exist or notifications may be muted. Only the recipient can choose Review notification settings. Turning them on affects future activity links across this company. Older links are not sent again.',
        'Paused': 'Ask whether the pause was intentional. Only the person who set up the schedule can resume it. Restarting skips missed notifications.',
        'Access changed': 'Ask a company administrator to check branch access for the creator and the recipient. Do not forward a link or grant access just to get the report. The creator can review a restart after access is confirmed.',
      },
    },
  },
  {
    title: 'Support asked the client to check a fix',
    match: /\b(client check failed|check the original task|with support again|check your answer|still not working|retry same result|check requested|checks requested|ticket reopened|it works now|support check|reply needed during check|failed checks?)\b/,
    id: 'client-check', label: 'Check a fix', team: 'Support', workspace: 'Tickets', destination: 'tickets',
    caller: 'In Admin Centre → Support, open the original ticket. Did the task still fail, or did the page stop before it confirmed your answer? Please keep the ticket open.',
    first: 'If confirmation is missing, choose Retry same result on that page. It checks the original answer and cannot answer a later request. If the page was closed, read the latest conversation first. Never repeat a payment or create another record to test a fix.',
    contact: 'Ask Support to find the ticket number in Ops → Tickets → All statuses. In Checks requested, reply to any question first. In Failed checks, keep the ticket open and tell the engineer on duty which step failed. Console cannot read replies or answer for the client.',
    verify: 'Still not working keeps the case with Support. Wait for safe steps after the next fix. It works now solves only this ticket. Silence is not confirmation. If the ticket reopened, check the latest message with Support.',
    note: 'Please check this ticket in Ops. Confirm who needs to reply, whether the client could check the task safely and when you will follow up. Please share the status only.',
  },
  {
    title: 'A client is waiting for a ticket update',
    match: /^(?:with clor|waiting for you)$|\b(tickets?|i reviewed the conversation|check owner|work disappeared|retry same reply|support case|support reply|support message|support ticket|ticket confirmation|waiting for support|heard back from support|t ?\d+)\b/,
    id: 'client-ticket', label: 'Existing ticket', team: 'Support', workspace: 'Tickets', destination: 'tickets',
    caller: 'Please open Admin Centre → Support. Can you see a number starting with T and the status next to it? You can keep the message private.',
    first: 'If the client lost confirmation and the form is still open, use Retry same ticket or Retry same reply. Otherwise, check the history first. Check the account and choose All in Support. Search by the full ticket number or subject. Members see tickets they opened. Owners and administrators can check the account’s tickets.',
    contact: 'If the ticket changed, choose Refresh ticket. Read the new messages and check your draft. Choosing “I reviewed the conversation” lets you continue without sending anything. With CLOR means Support has the next step. Waiting for you means the client should reply on the same ticket. If a ticket disappears from Unassigned, ask Support to use Check owner in Ops → My work. This checks who took it without assigning it again. If the owner is unclear, search Tickets across all statuses before contacting the client. Console cannot open customer messages.',
    verify: 'For Solved, check that the fix worked. If it failed, reply on the same ticket. For Closed, open a new ticket only if help is still needed and mention the old number. If the ticket is missing, ask Support to check access before starting over.',
    note: 'Please check the existing ticket in Ops across all statuses. Confirm the account, who needs to reply and when to expect an update. Check for a recent answer before opening another case.',
  },
].map(question => ({ path: '/control', ...question }));

export const clientHelpHref = question => `/control?task=operations&question=${question.id}`;

export const helpWords = query => query.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export const staffLogin = /\b(console|staff)\b.*\b(log(?:ging)? ?in|sign(?:ing)? ?in|locked out|password|otp)\b|\b(log(?:ging)? ?in|sign(?:ing)? ?in|locked out|password|otp)\b.*\b(console|staff)\b/;

// A label from the question picker and its article title must lead to the same answer.
export const isQuestionName = (question, words) =>
  helpWords(question.label) === words || helpWords(question.title) === words;

export function clientMatches(query) {
  const words = helpWords(query);
  const named = clientQuestions.find(question => isQuestionName(question, words));
  if (named) return [named];
  // The label “Renewal payment reminders” alone does not report a charge.
  // “Paid plan” describes the product. An actual charge anywhere else still takes priority.
  const planCheck = missingPlan.test(words) || (stillTrial.test(words) && approvalContext.test(words));
  const paymentQuery = planCheck && !/\b(i|we|already|just|have|customer|client) paid\b/.test(words)
    ? words.replace(/\bpaid (?=(?:plan|subscription)\b(?! (?:fee|amount|invoice|bill|twice)\b))/g, '') : words;
  const payment = paymentWords.test(paymentQuery.replace(/\bpayment reminders?\b/g, 'reminders'));
  const booksPayment = payment && booksWords.test(words) && !/\b(plan|subscription|renewal)\b/.test(words);
  const matches = clientQuestions.filter(q => {
    if (q.id === 'client-plan-check') return planCheck;
    if (q.id === 'client-renewal' && renewalOfferWords.test(words)) return true;
    if (!q.match.test(words)) return false;
    if (q.id === 'client-import' && !/\b(branch(?:es)?|invitations?|invites?|admin centre|recheck unfinished rows|download corrections|correct row|skipped rows)\b/.test(words)) return false;
    if (q.id === 'client-role' && /\b(console|github)\b/.test(words)) return false;
    if (q.id === 'client-seats' && /\b(console|staff|github|authenticator|2fa)\b/.test(words)) return false;
    if (q.id === 'client-login' && /\b(console|staff|authenticator|2fa|two factor|my phone)\b/.test(words)) return false;
    if (q.id === 'client-callback' && /\b(demo|attendance|invitation|access)\b/.test(words)) return false;
    if (q.id === 'client-invoice-email' && booksWords.test(words) && !/\b(clor plan|subscription|renewal)\b/.test(words)) return false;
    if (q.id === 'client-books-payment') return booksPayment;
    if (q.id === 'client-payment' && (!payment || booksPayment || /\bbank reconciliation\b/.test(words))) return false;
    return true;
  });
  // Stop possible exposure first. A reported charge also takes precedence over routine renewal advice.
  const priority = matches.find(q => q.urgent) || matches.find(q => q.id === 'client-payment' || q.id === 'client-books-payment')
    || matches.find(q => q.id === 'client-tally')
    || matches.find(q => q.id === 'client-webhook')
    || matches.find(q => q.id === 'staff-insight-rates')
    || matches.find(q => q.id === 'staff-export' || q.id === 'staff-demo-export' || q.id === 'staff-users-export' || q.id === 'client-import')
    || matches.find(q => q.id === 'client-departure')
    || matches.find(q => q.id === 'staff-invoice-schedule' && !booksWords.test(words))
    || matches.find(q => q.id === 'staff-sales-owner')
    || matches.find(q => q.id === 'staff-ticket-owner')
    || matches.find(q => q.id === 'client-callback')
    || matches.find(q => q.id === 'staff-trial-mail')
    || matches.find(q => q.id === 'client-followup' && !/\b(invitation|accountant|invite|access)\b/.test(words))
    || matches.find(q => q.id === 'client-stop')
    || matches.find(q => q.id === 'client-invoice-email' && !booksWords.test(words))
    || matches.find(q => q.id === 'client-company-start')
    || matches.find(q => q.id === 'client-first-invoice')
    || matches.find(q => q.id === 'client-check')
    || matches.find(q => q.id === 'client-plan-request')
    || matches.find(q => q.id === 'client-setup-step')
    || matches.find(q => q.id === 'client-reminder' || q.id === 'client-automation')
    || matches.find(q => q.id === 'staff-agent-reports')
    || matches.find(q => q.id === 'staff-success')
    || matches.find(q => q.id === 'staff-workspace')
    || matches.find(q => q.id === 'client-invite-withdraw')
    || matches.find(q => q.id === 'client-invite-change')
    || matches.find(q => q.id === 'client-accountant')
    || matches.find(q => q.id === 'client-role')
    || matches.find(q => q.id === 'client-plan-check')
    || matches.find(q => q.id === 'staff-offer')
    || matches.find(q => q.id === 'staff-prices' || q.id === 'client-seats')
    || (/\b(quote|quotes|quotation|another plan change|check other change|trial decision pending|demo pric(?:e|ing)|trial pric(?:e|ing))\b/.test(words) && matches.find(q => q.id === 'client-quote'))
    || (renewalOfferWords.test(words) && matches.find(q => q.id === 'client-renewal'))
    || matches.find(q => q.id === 'staff-queue')
    || matches.find(q => q.id === 'client-inactivity');
  return priority ? [priority] : matches;
}
