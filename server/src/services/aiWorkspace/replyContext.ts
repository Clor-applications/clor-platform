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

type Lead = { status: string; apps: string[]; message: string | null; note: string | null; users: number | null };

export function salesContext(lead: Lead) {
  const turns = visitorTurns(lead.message || '');
  const history = turns.join(' ');
  if (/\b(?:unsubscribe|stop (?:emailing|calling|contacting|messaging)|(?:do not|don['’]?t) (?:contact|call|email|message)|not interested|remove me)\b/i.test(history + ' ' + (lead.note || ''))) return null;

  const opening = salesOpening(lead.status, lead.apps);
  const pricing = /\b(?:quote|quotation|pricing|prices?|costs?|how much|rates?|charges?|fees?)\b/;
  const migration = /\b(?:migrat(?:e|ion|ing)|switch(?:ing)? from|move from|import|opening balances?|past transactions|transaction history|(?:old|historical) vouchers?)\b/;
  const recent = lead.status === 'DEMO_DONE' ? '' : turns.find(t => pricing.test(t) || migration.test(t) || /\b(?:demo|walkthrough)\b/.test(t)) || '';
  if (pricing.test(recent)) {
    const productKnown = products(lead.apps) || /\b(?:books|accounting|payroll|attendance|people)\b/.test(history);
    const seatsKnown = (lead.users ?? 0) > 0 || /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:users?|logins?|seats?|people)\b/.test(history);
    const task = !productKnown ? 'products' : !seatsKnown ? 'seats'
      : !/\b(?:monthly|annual(?:ly)?|yearly|per (?:month|year))\b/.test(history) ? 'cycle' : 'quoteNeeds';
    return { opening: opening + ' I can help with a quote.', task } as const;
  }
  if (migration.test(recent)) {
    const known = /\b(?:tally|zoho|excel|quickbooks|busy|marg|spreadsheets?)\b/.test(history);
    const balances = /\b(?:opening balances? only|only opening balances?)\b/.test(history);
    const past = /\b(?:full (?:transaction )?history|all (?:transactions|vouchers)|past transactions|transaction history|(?:old|historical) vouchers?)\b/.test(history);
    const tally = /\btally\b/.test(history);
    const task = !known ? 'origin' : past && tally ? 'vouchers' : balances || past ? 'migrationDate' : 'history';
    const detail = tally ? 'CLOR Books can import masters and opening balances from Tally. Earlier vouchers need a separate check.'
      : 'Let’s check what the move would involve.';
    return { opening: opening + ' ' + detail, task } as const;
  }
  return { opening, task: lead.status === 'DEMO_DONE' ? 'follow' : lead.status === 'CONTACTED' ? 'contacted' : 'intro' } as const;
}
