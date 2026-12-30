import { articles, findArticle } from '../platform/clorKnowledge';

// These answers describe Ops controls and stay out of the public Ask CLOR guide.
export const policies = [
  {
    title: 'Approval rules', source: 'Ops → Approvals',
    matches: /\b(?:approval (?:policy|rules|limits?)|discount approvals?|who (?:can |must )?approves?|approve (?:my|your|our|their) own|free access|discount policy)\b/,
    text: 'A Billing operator or an Ops owner can decide a pending request. The person who submitted it cannot approve it. Check the terms and expiry in Approvals.',
  },
  {
    title: 'Quote policy', source: 'Ops → Pricing',
    matches: /\b(?:quote policy|pricing (?:policy|rules)|unpublished (?:prices?|plans?)|no (?:published )?price book|what can (?:we|i) quote)\b/,
    text: 'Use published plans only. Confirm the product, billing period and number of companies, users or employees. If the term is missing, request a quote from Sales. Leave prices out of AI drafts.',
  },
  {
    title: 'Reminder rules', source: 'Ops → AI → Agents → Finance',
    matches: /\b(?:reminder (?:policy|rules|holds?)|(?:when|why|how|can)\b.*\b(?:payment reminders?|invoice reminders?|reminder on hold))\b/,
    text: 'Check the latest payment and any pending proof first. Respect reminder opt-outs and holds. Review the draft before contacting the customer.',
  },
  {
    title: 'Customer replies', source: 'Ops → AI → Enquiries',
    matches: /\b(?:reply policy|customer (?:replies|contact policy)|draft (?:approval|policy)|(?:can|do|does) (?:agents?|ai|an agent|the team) (?:send|contact|reply))\b/,
    text: 'Review the latest enquiry and any promised follow-up. Verify the draft before using it. Saving a task or copying a draft does not contact the customer.',
  },
  {
    title: 'Agent deadlines', source: 'Ops → AI → Agents',
    matches: /\b(?:agent deadlines?|follow up deadlines?|reschedule a check|overdue agent checks?|tracking rules)\b/,
    text: 'Set the deadline in IST on a scheduled agent. At the first fresh check after the deadline, an empty queue closes the follow-up. Remaining work goes to you for review.',
  },
];

export function staffReference(text) {
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (/\b(?:refunds?|cancellations?|privacy|retention|warrant(?:y|ies)|sla)\b/.test(words)) return null;
  const policy = policies.find(p => words === p.title.toLowerCase() || p.matches.test(words));
  if (policy) return policy;
  if (/\b(?:policy|policies)\b/.test(words)) return null;
  if (/\b(?:prices?|pricing|how much|costs?|fees?|subscription rates?)\b/.test(words)) {
    return articles.find(a => a.title === 'Plans and pricing');
  }
  return findArticle(words);
}
