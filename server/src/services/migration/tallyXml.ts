/**
 * Reads a Tally "All Masters" XML export: groups, ledgers, stock items,
 * godowns and cost centres, with their opening balances. Pure: bytes in, data
 * out. Nothing is saved here.
 *
 * Tally's files are not quite XML. They are often UTF-16, and carry control
 * characters (`&#4; Primary`) that a strict parser refuses, so this has its
 * own small reader. It resolves the five standard entities and character
 * numbers only, and refuses a DOCTYPE, so a file cannot define entities.
 *
 * Sign: a DEBIT is NEGATIVE in a Tally file (the same rule as CLOR's own Tally
 * exports, packages/ui/src/utils/tallyXml.js). Here money is in paise and a
 * debit is positive, which is how a trial balance is read.
 */

export type Nature = 'ASSET' | 'LIABILITY' | 'INCOME' | 'EXPENSE';
export type Address = { lines: string[]; state: string | null; pincode: string | null };
export type OpeningBill = { reference: string; date: string | null; paise: number };
export type TallyGroup = { name: string; parent: string | null; nature: Nature | null };
export type TallyLedger = {
  name: string;
  parent: string | null;
  /** Under Sundry Debtors or Sundry Creditors, however deep. */
  party: 'CUSTOMER' | 'VENDOR' | null;
  nature: Nature | null;
  /** Debit positive, credit negative. */
  openingPaise: number;
  bills: OpeningBill[];
  gstin: string | null;
  pan: string | null;
  email: string | null;
  phone: string | null;
  address: Address;
};
export type GodownStock = { godown: string; quantity: number; paise: number };
export type TallyItem = { name: string; group: string | null; unit: string | null; hsn: string | null; gstRate: number | null; openingQuantity: number; openingPaise: number; godowns: GodownStock[] };
export type Named = { name: string; parent: string | null };
export type Problem = { kind: string; name: string; message: string };
export type TallyMasters = { groups: TallyGroup[]; ledgers: TallyLedger[]; items: TallyItem[]; godowns: Named[]; costCentres: Named[]; problems: Problem[] };

export class TallyFileError extends Error {}

// --- the file ---------------------------------------------------------------

/** UTF-16 with or without its mark, or UTF-8. */
export function decodeTally(bytes: Uint8Array): string {
  const [a, b] = bytes;
  const encoding = (a === 0xff && b === 0xfe) || (a === 0x3c && b === 0) ? 'utf-16le' : (a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c) ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new TallyFileError('This file is not in an encoding CLOR can read. Export it from Tally again as XML.');
  }
}

type Node = { tag: string; attrs: Record<string, string>; text: string; kids: Node[] };
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const MAX_DEPTH = 60;

const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,4});/gi, (whole, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? whole;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
// eslint-disable-next-line no-control-regex
const clean = (s: string | undefined) => (s ? decode(s).replace(/[\u0000-\u001f]+/g, ' ').trim() : '');

function parse(xml: string): Node {
  const root: Node = { tag: '', attrs: {}, text: '', kids: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const until = (mark: string, from: number) => {
    const end = xml.indexOf(mark, from);
    if (end < 0) throw new TallyFileError('This file is cut short. Export it from Tally again.');
    return end;
  };
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) top().text += xml.slice(i, lt);
    if (xml.startsWith('<!--', lt)) i = until('-->', lt) + 3;
    else if (xml.startsWith('<![CDATA[', lt)) {
      const end = until(']]>', lt);
      top().text += xml.slice(lt + 9, end).replace(/&/g, '&amp;');
      i = end + 3;
    } else if (xml.startsWith('<!', lt)) throw new TallyFileError('This is not a Tally export. Export All Masters from Tally as XML.');
    else if (xml.startsWith('<?', lt)) i = until('?>', lt) + 2;
    else {
      const gt = until('>', lt);
      const inner = xml.slice(lt + 1, gt);
      i = gt + 1;
      if (inner[0] === '/') {
        const tag = inner.slice(1).trim().toUpperCase();
        if (stack.length < 2 || top().tag !== tag) throw new TallyFileError(`This file is damaged near </${tag.slice(0, 40)}>. Export it from Tally again.`);
        stack.pop();
        continue;
      }
      const closed = inner.endsWith('/');
      const body = closed ? inner.slice(0, -1) : inner;
      const space = body.search(/\s/);
      const node: Node = { tag: (space < 0 ? body : body.slice(0, space)).toUpperCase(), attrs: {}, text: '', kids: [] };
      if (space >= 0) for (const m of body.slice(space).matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[m[1].toUpperCase()] = m[2] ?? m[3] ?? '';
      top().kids.push(node);
      if (!closed) {
        if (stack.length > MAX_DEPTH) throw new TallyFileError('This is not a Tally export. Export All Masters from Tally as XML.');
        stack.push(node);
      }
    }
  }
  if (stack.length > 1) throw new TallyFileError('This file is cut short. Export it from Tally again.');
  return root;
}

const kids = (n: Node, tag: string) => n.kids.filter((k) => k.tag === tag);
const field = (n: Node, ...tags: string[]) => {
  /* "Not Applicable" is Tally's word for an empty choice. */
  for (const t of tags) for (const k of kids(n, t)) if (clean(k.text) && !/^not applicable$/i.test(clean(k.text))) return clean(k.text);
  return null;
};
/** Newer Tally keeps address, GST and HSN details in lists dated from when they apply: the latest one, whatever order they come in. */
const latest = (n: Node, tag: string) =>
  kids(n, tag).reduce<Node | undefined>((best, k) => (!best || (field(k, 'APPLICABLEFROM') || '') >= (field(best, 'APPLICABLEFROM') || '') ? k : best), undefined);
/** Every node with this tag, at any depth. */
function* all(n: Node, tag: string): Generator<Node> {
  for (const k of n.kids) {
    if (k.tag === tag) yield k;
    yield* all(k, tag);
  }
}

// --- values -----------------------------------------------------------------

/** "1,00,000.50", "-250.00", or "$ 100 @ Rs 80/$ = Rs 8000.00": paise as written in the file. Null when it is not an amount. */
export function tallyPaise(text: string | null): number | null {
  if (!text) return 0;
  const last = text.slice(text.lastIndexOf('=') + 1);
  const m = /^(-)?\s*(?:₹|Rs\.?|INR)?\s*(-)?(\d[\d,]*)?(?:\.(\d+))?$/i.exec(last.trim());
  if (!m || (!m[3] && !m[4])) return null;
  const decimals = (m[4] || '').padEnd(3, '0');
  const paise = Number((m[3] || '0').replace(/,/g, '')) * 100 + Number(decimals.slice(0, 2)) + (decimals[2] >= '5' ? 1 : 0);
  if (!Number.isSafeInteger(paise)) return null;
  return (m[1] || m[2]) && paise ? -paise : paise;
}
/** " 10.000 Nos" is 10; "2 Box = 20 Nos" is the first, in the item's own unit. */
const quantity = (text: string | null) => {
  if (!text) return 0;
  const m = /^-?\s*\d[\d,]*(?:\.\d+)?/.exec(text);
  return m ? Number(m[0].replace(/[\s,]/g, '')) : null;
};
const day = (t: string | null) => (t && /^\d{8}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}` : null);
const parentOf = (n: Node) => {
  const p = field(n, 'PARENT');
  return p && !/^primary$/i.test(p) ? p : null;
};
const nameOf = (n: Node) => {
  const list = kids(n, 'NAME.LIST')[0] || kids(n, 'LANGUAGENAME.LIST').flatMap((l) => kids(l, 'NAME.LIST'))[0];
  return clean(n.attrs.NAME) || field(n, 'NAME') || (list ? field(list, 'NAME') : null) || '';
};
const key = (s: string) => s.toLowerCase();

/** The groups every Tally company starts with; an export can leave them out. */
const STANDARD: Record<string, Nature> = {
  'branch / divisions': 'LIABILITY', 'capital account': 'LIABILITY', 'current assets': 'ASSET', 'current liabilities': 'LIABILITY',
  'direct expenses': 'EXPENSE', 'direct incomes': 'INCOME', 'fixed assets': 'ASSET', 'indirect expenses': 'EXPENSE', 'indirect incomes': 'INCOME',
  investments: 'ASSET', 'loans (liability)': 'LIABILITY', 'misc. expenses (asset)': 'ASSET', 'purchase accounts': 'EXPENSE', 'sales accounts': 'INCOME', 'suspense a/c': 'LIABILITY',
  'bank accounts': 'ASSET', 'bank od a/c': 'LIABILITY', 'cash-in-hand': 'ASSET', 'deposits (asset)': 'ASSET', 'duties & taxes': 'LIABILITY', 'loans & advances (asset)': 'ASSET',
  provisions: 'LIABILITY', 'reserves & surplus': 'LIABILITY', 'secured loans': 'LIABILITY', 'stock-in-hand': 'ASSET', 'sundry creditors': 'LIABILITY', 'sundry debtors': 'ASSET', 'unsecured loans': 'LIABILITY',
};

// --- masters ----------------------------------------------------------------

export function readTallyMasters(file: Uint8Array | string): TallyMasters {
  const root = parse(typeof file === 'string' ? file : decodeTally(file));
  const out: TallyMasters = { groups: [], ledgers: [], items: [], godowns: [], costCentres: [], problems: [] };
  const messages = [...all(root, 'TALLYMESSAGE')].flatMap((m) => m.kids);
  if (!messages.length) throw new TallyFileError('No Tally data was found in this file. In Tally, export All Masters as XML.');

  const seen = new Set<string>();
  const pick = (tag: string, kind: string) => {
    const found: Array<{ n: Node; name: string }> = [];
    for (const n of messages) {
      if (n.tag !== tag || /^delete$/i.test(n.attrs.ACTION || '')) continue;
      const name = nameOf(n);
      const id = `${kind}:${key(name)}`;
      if (!name) out.problems.push({ kind, name: '', message: `A ${kind} in the file has no name, so it was left out.` });
      else if (seen.has(id)) out.problems.push({ kind, name, message: `"${name}" is in the file twice. The first one is used.` });
      else {
        seen.add(id);
        found.push({ n, name });
      }
    }
    return found;
  };
  const money = (text: string | null, kind: string, name: string, what: string) => {
    const p = tallyPaise(text);
    if (p === null) out.problems.push({ kind, name, message: `${what} "${text}" could not be read, so it is taken as 0. Enter it by hand.` });
    return p ? -p : 0;
  };

  // A renamed standard group keeps what it is in RESERVEDNAME.
  const groups = pick('GROUP', 'group').map(({ n, name }) => ({ name, parent: parentOf(n), standard: key(clean(n.attrs.RESERVEDNAME) || name) }));
  const groupBy = new Map(groups.map((g) => [key(g.name), g]));
  /** The standard groups a group sits in, nearest first. */
  const standardsAbove = (name: string | null) => {
    const found: string[] = [];
    const been = new Set<string>();
    for (let at = name; at && !been.has(key(at)); ) {
      been.add(key(at));
      const g = groupBy.get(key(at));
      const standard = g?.standard ?? key(at);
      if (STANDARD[standard]) found.push(standard);
      at = g?.parent ?? null;
    }
    return found;
  };
  const natureOf = (name: string | null) => STANDARD[standardsAbove(name)[0]] ?? null;
  out.groups = groups.map((g) => ({ name: g.name, parent: g.parent, nature: natureOf(g.name) }));

  for (const { n, name } of pick('LEDGER', 'ledger')) {
    const parent = parentOf(n);
    const above = standardsAbove(parent);
    /* The one ledger Tally keeps directly under Primary. */
    const nature = natureOf(parent) ?? (/^profit & loss a\/c$/i.test(name) ? 'LIABILITY' : null);
    if (!nature) out.problems.push({ kind: 'ledger', name, message: parent ? `Its group "${parent}" is not in the file, so choose what kind of account "${name}" is.` : `"${name}" is not in a group, so choose what kind of account it is.` });
    const mailing = latest(n, 'LEDMAILINGDETAILS.LIST');
    const gst = latest(n, 'LEDGSTREGDETAILS.LIST');
    const lines = kids(mailing && kids(mailing, 'ADDRESS.LIST').length ? mailing : n, 'ADDRESS.LIST').flatMap((l) => kids(l, 'ADDRESS')).map((l) => clean(l.text)).filter(Boolean);
    out.ledgers.push({
      name,
      parent,
      party: above.includes('sundry debtors') ? 'CUSTOMER' : above.includes('sundry creditors') ? 'VENDOR' : null,
      nature,
      openingPaise: money(field(n, 'OPENINGBALANCE'), 'ledger', name, 'Opening balance'),
      bills: kids(n, 'BILLALLOCATIONS.LIST')
        .filter((b) => field(b, 'NAME') || field(b, 'OPENINGBALANCE'))
        .map((b) => ({ reference: field(b, 'NAME') || '', date: day(field(b, 'BILLDATE')), paise: money(field(b, 'OPENINGBALANCE'), 'ledger', name, 'Opening bill amount') })),
      gstin: ((gst && field(gst, 'GSTIN')) || field(n, 'PARTYGSTIN'))?.toUpperCase() ?? null,
      pan: field(n, 'INCOMETAXNUMBER')?.toUpperCase() ?? null,
      email: field(n, 'EMAIL'),
      phone: field(n, 'LEDGERMOBILE', 'LEDGERPHONE'),
      address: { lines, state: (mailing && field(mailing, 'STATE')) || field(n, 'LEDSTATENAME', 'STATENAME') || (gst ? field(gst, 'STATE', 'PLACEOFSUPPLY') : null), pincode: (mailing && field(mailing, 'PINCODE')) || field(n, 'PINCODE') },
    });
  }

  const count = (text: string | null, name: string) => {
    const q = quantity(text);
    if (q === null) out.problems.push({ kind: 'item', name, message: `Opening quantity "${text}" could not be read, so it is taken as 0. Enter it by hand.` });
    return q ?? 0;
  };
  for (const { n, name } of pick('STOCKITEM', 'item')) {
    const details = latest(n, 'GSTDETAILS.LIST');
    const hsn = latest(n, 'HSNDETAILS.LIST'); // its HSN field is the description; HSNCODE is the code
    const rate = details && [...all(details, 'RATEDETAILS.LIST')].find((r) => /^(integrated tax|igst)$/i.test(field(r, 'GSTRATEDUTYHEAD') || ''));
    const percent = rate ? Number(field(rate, 'GSTRATE') ?? NaN) : NaN;
    out.items.push({
      name,
      group: parentOf(n),
      unit: field(n, 'BASEUNITS'),
      hsn: (hsn && field(hsn, 'HSNCODE')) || (details && field(details, 'HSNCODE')) || field(n, 'HSNCODE'),
      gstRate: Number.isFinite(percent) ? percent : null,
      openingQuantity: count(field(n, 'OPENINGBALANCE'), name),
      openingPaise: money(field(n, 'OPENINGVALUE'), 'item', name, 'Opening value'),
      godowns: kids(n, 'BATCHALLOCATIONS.LIST')
        .filter((b) => field(b, 'GODOWNNAME'))
        .map((b) => ({ godown: field(b, 'GODOWNNAME')!, quantity: count(field(b, 'OPENINGBALANCE'), name), paise: money(field(b, 'OPENINGVALUE'), 'item', name, 'Opening value') })),
    });
  }
  out.godowns = pick('GODOWN', 'godown').map(({ n, name }) => ({ name, parent: parentOf(n) }));
  out.costCentres = pick('COSTCENTRE', 'cost centre').map(({ n, name }) => ({ name, parent: parentOf(n) }));
  return out;
}

// --- checks before anything is brought in ------------------------------------

export type OpeningCheck = {
  debitPaise: number;
  creditPaise: number;
  /** Debits less credits. Nothing may be posted until this is 0 or somebody accepts the difference. */
  differencePaise: number;
  /** Stock value on the items; Tally keeps it there, not on a ledger. */
  stockPaise: number;
  /** Ledgers whose opening bills do not add up to their opening balance. */
  billsOff: Array<{ name: string; openingPaise: number; billsPaise: number }>;
  /** Assets came out in credit and liabilities in debit: the file's signs are probably reversed. */
  looksReversed: boolean;
};

export function checkOpening(m: TallyMasters): OpeningCheck {
  const stockPaise = m.items.reduce((s, i) => s + i.openingPaise, 0);
  let debitPaise = Math.max(stockPaise, 0);
  let creditPaise = Math.max(-stockPaise, 0);
  let assets = stockPaise;
  let liabilities = 0;
  for (const l of m.ledgers) {
    if (l.openingPaise > 0) debitPaise += l.openingPaise;
    else creditPaise -= l.openingPaise;
    if (l.nature === 'ASSET') assets += l.openingPaise;
    if (l.nature === 'LIABILITY') liabilities += l.openingPaise;
  }
  const billsOff = m.ledgers
    .filter((l) => l.bills.length)
    .map((l) => ({ name: l.name, openingPaise: l.openingPaise, billsPaise: l.bills.reduce((s, b) => s + b.paise, 0) }))
    .filter((l) => l.openingPaise !== l.billsPaise);
  return { debitPaise, creditPaise, differencePaise: debitPaise - creditPaise, stockPaise, billsOff, looksReversed: assets < 0 && liabilities > 0 };
}
