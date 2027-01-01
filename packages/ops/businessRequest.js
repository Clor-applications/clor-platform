import { istDay } from '@ui/utils/dates';
import { articles } from '../platform/clorKnowledge';

// Only explicit business intents open these panels. Never turn classifier
// output into an appointment, a new draft or a communication.
const products = { Books: /\b(?:books|accounting|gst)\b/, Payroll: /\bpayroll\b/, People: /\b(?:hrms|people)\b/, Attendance: /\battendance\b/ };
const channels = { LinkedIn: /\blinkedin\b/, Email: /\be-?mail\b/, WhatsApp: /\bwhatsapp\b/ };
const audiences = { 'Accounting firms': /\b(?:cas?|chartered accountants?|accountants?|accounting firms?)\b/,
  'HR teams': /\bhr(?: teams?)?\b/, 'Business owners': /\b(?:business owners?|founders?)\b/ };
const cities = { Bengaluru: /\b(?:bangalore|bengaluru)\b/, Hyderabad: /\bhyderabad\b/, Mumbai: /\bmumbai\b/,
  Chennai: /\bchennai\b/, Delhi: /\bdelhi\b/, Pune: /\bpune\b/ };
export const campaignOptions = { product: products, audience: audiences, channel: channels, city: { 'All locations': null, ...cities } };
const find = (map, text) => Object.keys(map).find(key => map[key].test(text));
const period = /\b(7|30|90) days?\b/;

function campaign(words, previous) {
  return { work: 'campaign', product: find(products, words) || previous?.product || 'Books',
    channel: find(channels, words) || previous?.channel || 'LinkedIn',
    audience: find(audiences, words) || previous?.audience || 'Business owners',
    city: find(cities, words) || previous?.city || 'All locations' };
}

export function businessRequest(text, previous) {
  const words = text.toLowerCase().trim().replace(/[?.!]$/, '').replace(/\s+/g, ' ');
  if (/@|https?:|\b(?:send|sent|publish|approve|launch|invite|contact|notify|cancel|reschedule|delete|ignore|except|without|not|never|don't|dont|password|token|otp|secret)\b/.test(words)) return null;
  if (/^(?:(?:open|show|review|check) (?:my |the )?)?whatsapp (?:inbox|messages|queries|enquiries)$/.test(words)) return { work: 'whatsapp' };
  if (/^(?:(?:open|show|review|check) (?:me )?(?:the )?)?(?:customer|sales|support|lead|ticket) history$/.test(words)) {
    return { work: 'enquiries', kind: /\b(?:sales|lead)\b/.test(words) ? 'sales' : 'support' };
  }
  if (/^(?:(?:open|show|compare|check|sync) )?google calendar(?: today| tomorrow)?$/.test(words)) {
    return { work: 'agenda', day: words.endsWith('tomorrow') ? 'tomorrow' : 'today', google: true };
  }
  if (/^(?:(?:open|show|review|plan|prepare|create) (?:me )?)?(?:my |the |our |clor )?(?:(?:digital )?marketing team|(?:marketing|campaign|content|editorial) calendar|(?:four|4)[ -]week marketing plan)$/.test(words)) {
    return { work: 'studio' };
  }
  const marketing = /\b(?:campaigns?|marketing|lead sources?|lead conversions?)\b/.test(words);
  const report = !/\b(?:draft|create|plan|write|prepare)\b/.test(words) && /\b(?:results?|report|performance|conversion|conversions|sources?|analytics|stats|how many|which|compare|leads|performed)\b/.test(words);
  if ((marketing && report) || (previous?.work === 'results' && /^(?:(?:what about|show|for) )?(?:the )?(?:last )?\d+ days?$/.test(words))) {
    if (/\d/.test(words) && !period.test(words)) return { error: 'Choose the last 7, 30 or 90 days for marketing results.' };
    return { work: 'results', days: Number(words.match(period)?.[1] || 30) };
  }
  if (marketing || /\b(?:linkedin|whatsapp|email) (?:post|campaign|promotion)\b/.test(words)) return campaign(words);
  if (previous?.work === 'campaign' && /^(?:make it |change (?:it )?to |use |for |on |in |switch to )?(?:linkedin|whatsapp|email|books|people|payroll|attendance|hr teams|accounting firms|business owners|bangalore|bengaluru|hyderabad|mumbai|chennai|delhi|pune)$/.test(words)) {
    return campaign(words, previous);
  }
  const meeting = /\b(?:meetings?|appointments?|demos?|walkthroughs?)\b/.test(words);
  const tomorrow = /\btomorrow\b/.test(words);
  if (meeting && /\b(?:book|schedule|arrange|plan|set up|reserve)\b/.test(words) && !/\b(?:show|list|view|my schedule|what)\b/.test(words)) {
    const time = words.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/);
    const hour = time && Number(time[1]) % 12 + (time[3] === 'pm' ? 12 : 0);
    const clock = time ? String(hour).padStart(2, '0') + ':' + (time[2] || '00') : '';
    const day = tomorrow ? 'tomorrow' : /\btoday\b/.test(words) ? 'today' : '';
    return { work: 'book', day, clock };
  }
  if ((meeting && /\b(?:today|tomorrow|agenda|scheduled|upcoming|booked)\b/.test(words)) ||
      previous?.work === 'agenda' && /^(?:and |what about )?(?:today|tomorrow)$/.test(words)) {
    return { work: 'agenda', day: tomorrow ? 'tomorrow' : 'today' };
  }
  if (/\b(?:customer|client|support|sales) (?:queries|questions|query|enquiries|inquiries|messages|requests)\b/.test(words) &&
      !/\b(?:and|or|assign|policy|pricing|about)\b/.test(words)) {
    return { work: 'enquiries', kind: /\bsales\b/.test(words) ? 'sales' : 'support' };
  }
  return null;
}

const hooks = {
  Books: 'How much time do you spend matching invoices and bank entries?',
  Payroll: 'What still needs a spreadsheet on payroll day?',
  Attendance: 'How do you handle missed punches before payroll closes?',
  People: 'Can your team find every joining document in one place?',
};
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export function campaignDraft({ product, audience, city, channel }, now = new Date()) {
  const article = articles.find(item => item.title === 'CLOR ' + product);
  const place = city === 'All locations' ? '' : ' in ' + city;
  const target = (audience === 'HR teams' ? audience : audience.toLowerCase()) + place;
  const date = istDay(now);
  const tag = ['clor', product, audience, city, date].map(slug).join('-');
  const link = 'https://clor.in/demo?' + new URLSearchParams({
    utm_source: slug(channel), utm_medium: channel === 'LinkedIn' ? 'social' : channel === 'Email' ? 'email' : 'messaging',
    utm_campaign: tag,
  });
  const intro = channel === 'Email' ? 'Subject: A CLOR ' + product + ' walkthrough for ' + target + '\n\nHello,\n\n' : '';
  const question = channel === 'WhatsApp' ? '' : hooks[product] + '\n\n';
  return { article, tag, text: intro + question + article.text + '\n\nRequest a CLOR ' + product +
    ' demo for ' + target + ' here: ' + link + (channel === 'Email' ? '\n\nCLOR team' : '') };
}
