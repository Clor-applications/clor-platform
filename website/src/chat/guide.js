import { articles, findArticle, guides } from '../../../packages/platform/clorKnowledge.js';
import { askSite, directReply, handoff, withSource } from './replies.js';

const products = ['books', 'payroll', 'attendance', 'people'];
// Parse short English headcounts only in a seat context. A count of people
// must not select CLOR People or turn an unrelated number into a quote.
const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const count = '(?:[1-9]\\d{0,4}|(?:' + tens.join('|') + ')(?:[ -](?:' + small.slice(1, 10).join('|') + '))?|' + small.slice(1).join('|') + ')';
const withUnit = new RegExp('\\b(' + count + ')\\s*(?:users?|employees?|staff|people|seats?|logins?)\\b', 'i');
const bareCount = new RegExp('^(' + count + ')[.!]?$', 'i');
const productIn = text => text.replace(withUnit, '').toLowerCase().match(/\b(books|payroll|attendance|people)\b/)?.[1];

function teamSize(text, standalone = false) {
  const value = (text.match(withUnit) || (standalone && text.trim().match(bareCount)))?.[1]?.toLowerCase();
  if (!value || /^\d+$/.test(value)) return value;
  const [first, last] = value.split(/[ -]/);
  if (small.includes(first)) return String(small.indexOf(first));
  return String((tens.indexOf(first) + 2) * 10 + (last ? small.indexOf(last) : 0));
}
const sourceProduct = article => article?.path.match(/^\/products\/(\w+)$/)?.[1];
const articleFor = title => articles.find(item => item.title === title);

function choiceFor(question, choices) {
  const words = question.toLowerCase().trim().replace(/[.!?]+$/, '');
  const choice = choices.find(title => title.toLowerCase() === words);
  if (choice) return choice;
  const topic = findArticle(question)?.title;
  if (choices.includes(topic)) return topic;
  if (/[?]|^(?:how|what|which|can|does|do|is)\b/.test(words)) return undefined;
  const synonyms = [
    [/\b(masters?|balances?)\b/, 'Masters and balances'],
    [/\b(vouchers?|transactions?|history)\b/, 'Past transactions'],
    [/\b(payroll|journals?)\b/, 'Payroll journals in Tally'],
    [/\b(setup|install|setting up)\b/, 'Reader setup'],
    [/\b(phone|mobile)\b/, 'Phone punches'],
    [/\b(reader|device|machine)\b/, 'Biometric readers'],
    [/\b(accounts?|billing|invoicing|gst)\b/, 'CLOR Books'],
    [/\b(hr|employees?|staff)\b/, 'CLOR People'],
  ];
  return synonyms.find(([pattern, name]) => choices.includes(name) && pattern.test(words))?.[1];
}

function quote(product, size) {
  if (!products.includes(product)) return null;
  const name = 'CLOR ' + product[0].toUpperCase() + product.slice(1);
  if (!size) return {
    product, step: 'size',
    content: 'How many people will use ' + name + '? An estimate is enough.',
    choices: ['1–5', '6–20', '21–50', '51+', 'Not sure'],
  };
  const detail = size === 'Not sure' ? 'User count to be confirmed.' : 'Estimated users: ' + size + '.';
  return { product, action: 'enquiry', brief: 'Please quote for ' + name + '. ' + detail,
    content: 'For a ' + name + ' quote, review the enquiry below and add your name, company and work email or phone. Nothing has been sent yet.' };
}

// Resolve short answers against the last question only. A new topic can always
// replace an unfinished one. The form is the only path to contacting the team.
export async function guidedReply(messages, page) {
  const last = messages.at(-1);
  if (last.local) return askSite(messages, page);
  const question = last.content;
  const previous = messages.at(-2);
  const prior = previous?.role === 'assistant' ? previous : null;
  const choices = Array.isArray(prior?.choices) ? prior.choices : [];
  if (prior?.step === 'size') {
    const size = choices.find(c => c.toLowerCase() === question.toLowerCase()) ||
      teamSize(question, true);
    if (size && (!productIn(question) || productIn(question) === prior.product)) {
      const response = quote(prior.product, size);
      if (response) return response;
    }
  }
  const choice = choiceFor(question, choices);
  const selected = articleFor(choice);
  const answer = selected ? { content: withSource(selected) } : await askSite(messages, page);
  if (answer.local) return { ...answer, action: 'enquiry', brief: question };
  const article = selected || articleFor(answer.topic) || (directReply(question) && findArticle(question));
  const topic = article?.title;
  const product = sourceProduct(article) || productIn(question) ||
    (['/resources/readers', '/resources/hr-tools', '/resources/connector'].includes(article?.path) && 'attendance') ||
    (article?.path === '/resources/tally' && 'payroll') ||
    (['Past transactions', 'Accountant access', 'Invoice payments'].includes(topic) && 'books') ||
    (choice && products.includes(prior?.product) ? prior.product : undefined);
  if (topic === 'Plans and pricing' || (choice && prior.topic === 'Plans and pricing')) {
    // Use only the preceding visitor turn, never a number from CLOR’s reply.
    const lastUser = messages.at(-3);
    const sameQuote = (prior?.topic === 'Plans and pricing' && !prior.product) ||
      (prior?.product && (!product || product === prior.product));
    const known = sameQuote && lastUser?.role === 'user' && !lastUser.local ? teamSize(lastUser.content) : undefined;
    const next = quote(product || prior?.product, teamSize(question) || known);
    if (next) return { ...next, content: (topic === 'Plans and pricing' ? answer.content + '\n\n' : '') + next.content };
  }
  if ((topic === 'Try CLOR' && product) || (choice && prior.topic === 'Try CLOR')) {
    return { content: answer.content + '\n\nChoose Request a demo and tell us which workflow you want to see.', product, action: 'demo' };
  }
  if (prior?.topic === 'Missing punches' && choice === 'Biometric readers') {
    return { product: 'attendance', content: 'Check when the reader last connected under Attendance → Readers → Reader health. If punches are still missing, email support@clor.in with the reader model and approximate time. Leave employee names and biometric data out. See /resources/readers.' };
  }
  if (topic === 'Masters and balances' && /\b(?:outstanding|unpaid|open) invoices?\b/i.test(question)) {
    return { content: answer.content, action: 'enquiry', product, brief: question };
  }
  if (topic === 'Past transactions' || answer.content === handoff) {
    return { content: answer.content, action: 'enquiry', product, brief: choice ? 'Can I migrate earlier Tally transactions to CLOR Books?' : question };
  }
  const guide = Object.hasOwn(guides, topic) && guides[topic];
  if (guide && topic !== prior?.topic && !(choice && guide[1].includes(prior.topic))) {
    return { content: answer.content + '\n\n' + guide[0], product, topic, choices: guide[1] };
  }
  return { ...answer, product };
}
