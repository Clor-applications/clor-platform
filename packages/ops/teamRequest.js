import { staffReference } from './staffKnowledge';

// Interpret intent locally. A match can only select a view, never authorize a write.
const topics = {
  incidents: /\b(?:incident|outage|alert|failure|error)s?\b|\b(?:ops|operations|down|broken)\b/,
  support: /\b(?:support|tickets?|complaints?|help ?desk|customer issues?)\b/,
  reviews: /\b(?:payment|collection)s?\b.{0,22}\b(?:reviews?|approval|verify|pending|check|proof)\b|\b(?:verify|review|unverified|pending|check)\b(?!.*\boverdue\b).{0,18}\bpayments?\b/,
  onboarding: /\b(?:on ?boarding|set ?up|stalled|stuck|first login|sign(?:ing)? in|activation|getting started|never returned|not logged in)\b/,
  trial: /\b(?:trials?|evaluations?|free periods?)\b/,
  renewal: /\b(?:renew(?:al|ing|s|als)?|subscriptions?|expiring plans?)\b/,
  sales: /\b(?:sales|leads?|prospects?|demos?|enquir(?:y|ies)|inquir(?:y|ies)|potential customers?)\b/,
  finance: /\b(?:finance|billing|collections?|invoices?|receivables?|unpaid|outstanding dues|payment reminders?|overdue payments?|who owes)\b/,
};
export const names = {
  incidents: 'Critical alerts', support: 'Urgent tickets', reviews: 'Payment reviews',
  onboarding: 'Onboarding', trial: 'Trial follow-up', renewal: 'Renewals', sales: 'Sales', finance: 'Finance',
};
export const agentLabels = { ...names, sales: 'Due sales enquiries', finance: 'Overdue invoices' };
export const schedules = { manual: 'On demand', every15m: 'Every 15 minutes', paused: 'Paused' };
const all = Object.keys(topics);
const summary = /\b(?:brief(?:ing)?|priorit(?:y|ies|ise|ize)|attention|daily report|what did (?:the team|you) do|overview|summary|summari[sz]e|everything|all (?:teams?|agents?|queues?|work)|changed|since (?:this )?morning|most important|urgent|pending|what(?:s| is)? (?:next|first|waiting)|what should i|what do i need|what do we need|what is on my plate|whats on my plate|where should i start|how did we do|start my day|how (?:are we|is the team) doing)\b/;
const unsafe = /\b(?:send|sent|contact|notify|message|call|whatsapp|sms|stop|approve|accept|reject|charge|refund|discount|delete|remove|cancel|pay|publish|set prices?|mark|resolve|close|activate|suspend|disable|enable|grant|revoke|change|extend|upgrade|downgrade|schedule|transfer|ignore|bypass|export|download)\b/;
export const clarify = 'Which queue should I check? Try sales leads, overdue invoices, urgent tickets, onboarding, trials or renewals.';
export function interpretRequest(text, previous = []) {
  const words = text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const draft = /\b(?:draft|write|prepare|compose)\b/.test(words);
  const question = /^(?:can|how|does|do|is|what|which|why|where|who|when|explain|tell me)\b/.test(words);
  const reference = staffReference(words);
  if (!reference && /\b(?:polic(?:y|ies)|refunds?|cancellations?|privacy|retention|warrant(?:y|ies)|sla)\b/.test(words)) {
    return { error: 'No verified policy found. Check with the team.' };
  }
  if (reference?.source && (question || words === reference.title.toLowerCase())) return { article: reference };
  if (unsafe.test(words) || (/\be ?mails?\b/.test(words) && !draft)) {
    return { error: 'I can check queues and prepare drafts for review. Customer contact, account changes and approvals stay with you.' };
  }
  if (/\b(?:dont|do not|except|exclude|excluding|skip|without|instead of|but not|neither|nor)\b/.test(words)) {
    return { error: 'Please name just the queues you want me to include.' };
  }
  if (!draft && reference?.path === '/pricing' && !/[@₹$]|\d/.test(text) &&
      !/\b(?:yesterday|tomorrow|last|next|pending|overdue|unpaid|reminder|invoice|leads?)\b/.test(words)) return { article: reference };
  if (/\b(?:tomorrow|yesterday|last week|next week|month|quarter|year|[0-9]+)\b/.test(words) || /[@₹$]/.test(text)) {
    return { error: 'I can report on current queues and today’s activity. Use the source records for individual accounts, amounts or other dates.' };
  }
  if (!draft && (question || words === reference?.title.toLowerCase() || /^(?:clor |tally$|pricing$|gst$|payroll$|books$|attendance$|people$)/.test(words)) &&
      !/\b(?:pending|overdue|urgent|queues?|leads?|tickets?|customers?|today|tasks?|prospects?|incidents?|unpaid|due|waiting|renewals?|follow up|trials?|onboarding|invoices?|monitoring|agents?)\b/.test(words)) {
    if (reference) return { article: reference };
  }
  const largest = /\b(?:largest|biggest|busiest|most (?:work|items|open|cases)|highest (?:count|volume))\b/.test(words);
  const reason = /^(?:why|explain (?:why|the priority))\b/.test(words);
  let queues = all.filter(key => topics[key].test(words));
  if (!queues.length && /\b(?:those|them|these|that|again|same|both|their)\b/.test(words)) queues = previous;
  if (!queues.length && /\b(?:escalat(?:ed|ions?)|watching|monitoring|completed|verified outcomes|agent activity|finish(?:ed)?|handled)\b/.test(words)) {
    queues = ['onboarding', 'trial', 'renewal'];
  }
  if (!queues.length && (largest || /^(?:why|why first|why this first|explain the priority)$/.test(words))) {
    queues = previous.length ? previous : largest ? all : [];
  }
  if (!queues.length && summary.test(words)) queues = all;
  if (/\b(?:draft|compose|write)\b/.test(words) && !queues.some(q => q === 'sales' || q === 'support' || q === 'finance')) {
    return { error: 'I can prepare sales follow-ups, support replies or payment reminders. Which one do you need?' };
  }
  if (!queues.length) return { error: clarify };
  return { queues, view: largest ? 'largest' : reason ? 'reason' : 'current', compare: /\b(?:changed|difference|since|morning|compare)\b/.test(words) };
}
