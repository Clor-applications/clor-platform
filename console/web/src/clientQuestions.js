// Only fixed wording and Ops destinations. Never put the operator's search
// text, case history or client details into a link or a copied handover.
export const clientQuestions = [
  {
    urgent: true, title: 'A client sees another company’s records',
    match: /\b(wrong company|another company|someone elses|other company|data leak|wrong client|wrong account)\b/,
    id: 'client-privacy', label: 'Wrong company', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    first: 'Ask the client to stop using that screen. Do not open more records or ask for screenshots. Note the app and time.',
    contact: 'Alert the security lead and Support immediately through the private incident channel. Do not wait for more reports.',
    verify: 'Wait for the security lead to confirm access is safe. Support should check the correct company with the client before they resume.',
    note: 'Urgent. A client may have seen another company’s information. Please involve the security lead immediately and confirm who is handling this.',
  },
  {
    title: 'A client cannot open company setup',
    match: /\b(company set ?up|set up (?:a |my |the )?company|set ?up (?:link|instructions|checklist)|onboarding|workspace set ?up)\b/,
    id: 'client-setup', label: 'Company setup', team: 'Sales', workspace: 'Demo requests', destination: 'demos',
    first: 'The link opens a checklist. It gives no extra access. Ask the account owner or administrator to sign in and check the company code on their own screen. Never ask for a password or sign-in code.',
    contact: 'If the link is missing or the code differs, ask Sales to check the existing demo request and prepare fresh instructions. If the trial ended, ask Billing to check the plan. Keep the existing account.',
    verify: 'Ask the owner to open Admin Centre → Home → Company setup. Confirm the company and expected apps are there. If a step is still blocked, contact Support with the step name and time.',
    note: 'Please confirm the company and current apps with the owner. Check the existing request and prepare setup instructions if available. Ask Billing about an expired plan. No change to access or billing is requested.',
  },
  {
    title: 'A client needs a demo or a call back',
    match: /\b(demo|demos|walkthrough|call ?back|reschedule|appointment)\b/,
    id: 'client-demo', label: 'Book a demo', team: 'Sales', workspace: 'Demo requests', destination: 'demos',
    first: 'A demo is a guided tour. Ask which app they want to see, their preferred time and time zone, and whether a call is already booked.',
    contact: 'Ask Sales to find the existing request and its owner before booking. A demo request alone does not create a trial.',
    verify: 'Wait for Sales to confirm who will call and when. If the time changed, ask them to check the old booking too.',
    note: 'Please check for an existing demo request or booking first. Confirm the owner, agreed time and time zone, and who will contact the client.',
  },
  {
    title: 'A free trial is ending or will not open',
    match: /\b(trial|trials|try for free|try it free|free access)\b/,
    id: 'client-trial', label: 'Free trial', team: 'Sales', workspace: 'Trials', destination: 'trials',
    first: 'A trial lets the client use an app for a limited time. Ask which app they tried and when it last worked. Avoid creating a second account.',
    contact: 'Ask Sales to check the existing trial and end date. If it should still work, ask Support to check access. Leave extensions and paid changes to authorised staff.',
    verify: 'Confirm the date and next step with Sales. For an access problem, ask the client to open the right company and app themselves.',
    note: 'Please check the existing trial, included apps and end date. Confirm who will follow up and when. No change to the subscription is requested.',
  },
  {
    title: 'The price changed or a quote needs approval',
    match: /\b(price|prices|pricing|quote|quotes|quotation|discount|offer|coupon|cost more|deal approval)\b/,
    id: 'client-quote', label: 'Price or approval', team: 'Billing', workspace: 'Demo requests', destination: 'demos',
    first: 'A quote records a proposed price. Ask which plan, how many users and whether the price was monthly or yearly. Do not promise the old discount.',
    contact: 'Ask Billing to compare the saved quote, tax, offer end date and next price in Ops. A discount may need another authorised person in Ops approvals. Leave Releases alone.',
    verify: 'Wait for Billing to confirm the agreed amount, end date and approval outcome. A saved quote alone does not start a paid subscription.',
    note: 'Please compare the saved quote with today’s price, including tax and any discount. Confirm the next price, any approval still needed and who will contact the client.',
  },
  {
    title: 'A client asks about the next bill or renewal',
    match: /\b(renew|renewing|renewal|renewals|next bill|next invoice|plan name|subscription|cancel my plan)\b/,
    id: 'client-renewal', label: 'Next bill', team: 'Billing', workspace: 'Subscriptions', destination: 'subscriptions',
    first: 'Ask the owner to open Billing in Admin Centre. Check whether they mean the estimated next bill or an amount already due. An estimate is not a payment request.',
    contact: 'Ask Billing to compare the current plan, renewal date, discount and any issued invoice. If a payment may already have gone through, ask the client to pause.',
    verify: 'Wait for Billing to confirm the amount, date and any payment already received. Ask the owner to check the plan and balance in Admin Centre.',
    note: 'Please compare the subscription, next estimate and any issued invoice. Confirm what is due, when and whether a payment is already recorded.',
  },
  {
    title: 'A client cannot open an app or branch',
    match: /\b(client|customer|employee|member|user|branch|invite|invitation)\b.*\b(access|permission|permissions|denied|disabled|invite|invitation)\b|\b(missing|no access to|cannot open|cant open)\b.*\b(branch|company|app|invite|invitation)\b/,
    id: 'client-access', label: 'Missing access', team: 'Support', workspace: 'Support tickets', destination: 'tickets',
    first: 'Ask whether the client can sign in and which company, app or branch is missing. If they see someone else’s records, stop and alert the security lead immediately.',
    contact: 'Ask their company administrator to check the invitation, role and branch in Admin Centre. Support can check the subscription. Do not ask for sign-in codes or grant wider access.',
    verify: 'Ask the client to sign in again and confirm only the intended company, app and branch are available.',
    note: 'Please check the invitation, role, branch and subscribed apps with the company administrator. Confirm the smallest access needed and how the client can verify it.',
  },
].map(question => ({ ...question, path: '/control' }));


export function clientMatches(query) {
  const words = query.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const matches = clientQuestions.filter(q => q.match.test(words));
  const urgent = matches.find(q => q.urgent);
  return urgent ? [urgent] : matches;
}
