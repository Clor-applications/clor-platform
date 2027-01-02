import type { QuestionTask } from './wordingTasks.js';

// Only recognised product labels enter customer-facing wording. Never echo a
// free-text field or supply customer data to the optional wording model.
const labels = new Map([
  ['accounting', 'Books'], ['people', 'People'], ['payroll', 'Payroll'],
  ['attendance', 'Attendance'], ['projects', 'Projects'], ['workspace', 'Workspace'],
]);

export function products(codes: string[]) {
  const apps = [...new Set(codes.flatMap(code => labels.get(code) ?? []))];
  return apps.length ? 'CLOR ' + new Intl.ListFormat('en', { type: 'conjunction' }).format(apps) : '';
}

export function salesOpening(status: string, apps: string[]) {
  const product = products(apps) || 'CLOR';
  if (status === 'DEMO_DONE') return 'Thank you for taking the time to explore ' + product + ' in the demo.';
  if (status === 'CONTACTED') return 'I’m following up on your enquiry about ' + product + '.';
  return 'Thank you for your interest in ' + product + '.';
}

export function supportOpening(number: number, app: string | null) {
  const product = products(app ? [app] : []);
  return 'Thanks for reaching out' + (product ? ' about ' + product : '') + '. I’m following up on ticket T-' + number + '.';
}

// The website puts the final question first and earlier turns below a separator.
// Use visitor turns only. Neither free text nor the staff note is draft copy.
function visitorTurns(message: string) {
  const [latest, chat] = message.trim().toLowerCase().split(/\r?\n\r?\nthe chat before it:\r?\n/, 2);
  if (!chat && !/^(?:…?visitor|clor):/.test(latest)) return [latest];
  const turns = (chat || latest).split(/\r?\n/).flatMap(line => {
    const match = line.match(/^…?visitor:\s*(.+)/);
    return match ? [match[1]] : [];
  }).reverse();
  return chat ? [latest, ...turns] : turns;
}

type Lead = { sourceDetail?: unknown; status: string; apps: string[]; message: string | null; note: string | null; users: number | null };

export function salesContext(lead: Lead) {
  const turns = visitorTurns(lead.message || '');
  const history = turns.join(' ');
  if (/\b(?:unsubscribe|stop (?:emailing|calling|contacting|messaging)|(?:do not|don['’]?t) (?:contact|call|email|message)|no (?:callback(?: or reply)?|reply|response|contact) (?:needed|required|please)|not interested|remove me)\b/i.test(history + ' ' + (lead.note || ''))) return null;

  const opening = salesOpening(lead.status, lead.apps);
  const pricing = /\b(?:quote|quotation|pricing|prices?|costs?|how much|rates?|charges?|fees?|discounts?)\b/;
  const migration = /\b(?:migrat(?:e|ion|ing)|switch(?:ing)? from|move from|import|opening balances?|past transactions|transaction history|(?:old|historical) vouchers?)\b/;
  const demo = /\b(?:demo|walkthrough)\b/;
  const recent = lead.status === 'DEMO_DONE' ? '' : turns.find(t => pricing.test(t) || migration.test(t) || demo.test(t) || t.includes('?')) || '';
  if (pricing.test(recent)) {
    const seats = /\b(?:[1-9]\d{0,4}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\s*(?:users?|logins?|seats?|people|staff|employees?)\b/g;
    const productKnown = products(lead.apps) || /\b(?:books|accounting|payroll|attendance|people)\b/.test(history.replace(seats, ''));
    const seatsKnown = (lead.users ?? 0) > 0 || seats.test(history) || /\bestimated users:\s*[1-9]\d{0,4}\b/.test(history);
    const task = !productKnown ? 'products' : !seatsKnown ? 'seats'
      : !/\b(?:monthly|annual(?:ly)?|yearly|per (?:month|year))\b/.test(history) ? 'cycle' : 'quoteNeeds';
    return { opening: opening + ' I can help with a quote.', task } as const;
  }
  if (migration.test(recent)) {
    const known = /\b(?:tally|zoho|excel|quickbooks|busy|marg|spreadsheets?)\b/.test(history);
    const balances = /\b(?:opening balances? only|only opening balances?)\b/.test(history);
    const past = /\b(?:full (?:transaction )?history|all (?:transactions|vouchers)|past transactions|transaction history|(?:old|historical) vouchers?)\b/.test(history);
    const tally = /\btally\b/.test(history);
    const invoices = /\b(?:open|outstanding|unpaid) invoices?\b/.test(history);
    const task = !known ? 'origin' : (past || invoices) && tally ? 'vouchers' : balances || past ? 'migrationDate' : 'history';
    const detail = tally && invoices ? 'CLOR Books can import masters and opening balances from Tally. We need to check the outstanding invoices separately.'
      : tally ? 'CLOR Books can import masters and opening balances from Tally. Earlier vouchers need a separate check.'
      : 'Let’s check what the move would involve.';
    return { opening: opening + ' ' + detail, task } as const;
  }
  const detail = lead.sourceDetail;
  const enquiry = detail && typeof detail === 'object' && 'kind' in detail && detail.kind === 'enquiry';
  if (lead.status !== 'DEMO_DONE' && !demo.test(recent) && (enquiry || recent.includes('?'))) {
    return { opening, task: 'enquiry' } as const;
  }
  return { opening, task: lead.status === 'DEMO_DONE' ? 'follow' : lead.status === 'CONTACTED' ? 'contacted' : 'intro' } as const;
}

// Only fixed staff instructions leave this boundary. Keep the original
// visitor message, private notes and attribution out of queue responses.
const steps = {
  intro: 'Arrange a demo',
  contacted: 'Check whether a demo would still help',
  follow: 'Ask for demo feedback',
  enquiry: 'Review the question and verify the answer before replying',
  products: 'Confirm which products to quote',
  seats: 'Confirm how many users need access',
  cycle: 'Check monthly or annual billing preference',
  quoteNeeds: 'Review any remaining quote requirements',
  origin: 'Check which system they are migrating from',
  history: 'Confirm whether migration includes transaction history',
  vouchers: 'Check which Tally records and dates need to be migrated',
  migrationDate: 'Confirm the planned migration date',
} satisfies Partial<Record<QuestionTask, string>>;

export function salesGuidance(lead: Lead) {
  const context = salesContext(lead);
  return context ? { held: false, nextStep: steps[context.task] }
    : { held: true, nextStep: 'Review contact preferences before following up' };
}
