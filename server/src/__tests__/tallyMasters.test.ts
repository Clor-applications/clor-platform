import { describe, expect, it } from 'vitest';
import { checkOpening, decodeTally, readTallyMasters, TallyFileError, tallyPaise } from '../services/migration/tallyXml.js';

/**
 * Reading Tally's "All Masters" export. The sample is written by hand from the
 * tags Tally uses; it still has to be tried on a real company's export.
 */
const wrap = (inner: string) => `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDATA>${inner}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
const msg = (x: string) => `<TALLYMESSAGE xmlns:UDF="TallyUDF">${x}</TALLYMESSAGE>`;
const ledger = (name: string, parent: string, opening = '', more = '') => msg(`<LEDGER NAME="${name}" RESERVEDNAME=""><PARENT>${parent}</PARENT><OPENINGBALANCE>${opening}</OPENINGBALANCE>${more}</LEDGER>`);

const SAMPLE = wrap(
  [
    msg('<GROUP NAME="Customers" RESERVEDNAME="Sundry Debtors"><PARENT>Current Assets</PARENT></GROUP>'),
    msg('<GROUP NAME="South zone" RESERVEDNAME=""><PARENT>Customers</PARENT></GROUP>'),
    msg('<GROUP NAME="Current Assets" RESERVEDNAME="Current Assets"><PARENT>&#4; Primary</PARENT></GROUP>'),
    ledger('Rao &amp; Sons', 'South zone', '-11800.00', `
      <PARTYGSTIN>29aabcu9603r1zj</PARTYGSTIN><INCOMETAXNUMBER>AABCU9603R</INCOMETAXNUMBER><LEDGERMOBILE>9800000000</LEDGERMOBILE>
      <LEDMAILINGDETAILS.LIST><ADDRESS.LIST TYPE="String"><ADDRESS>12 MG Road</ADDRESS><ADDRESS>Bengaluru</ADDRESS></ADDRESS.LIST><STATE>Karnataka</STATE><PINCODE>560001</PINCODE></LEDMAILINGDETAILS.LIST>
      <BILLALLOCATIONS.LIST><NAME>INV-7</NAME><BILLDATE>20260315</BILLDATE><OPENINGBALANCE>-10000.00</OPENINGBALANCE></BILLALLOCATIONS.LIST>
      <BILLALLOCATIONS.LIST><NAME>INV-9</NAME><BILLDATE>20260320</BILLDATE><OPENINGBALANCE>-1800.00</OPENINGBALANCE></BILLALLOCATIONS.LIST>
      <BILLALLOCATIONS.LIST> </BILLALLOCATIONS.LIST>`),
    ledger('Mehta Traders', 'Sundry Creditors', '5000.00'),
    ledger('HDFC Bank', 'Bank Accounts', '-1,00,000.50'),
    ledger('Capital', 'Capital Account', '108800.50'),
    ledger('Profit &amp; Loss A/c', '&#4; Primary'),
    msg(`<STOCKITEM NAME="Bolt 10mm"><PARENT>&#4; Primary</PARENT><BASEUNITS>Nos</BASEUNITS><OPENINGBALANCE> 40 Nos</OPENINGBALANCE><OPENINGVALUE>-2000.00</OPENINGVALUE>
      <GSTDETAILS.LIST><HSNCODE>7318</HSNCODE><STATEWISEDETAILS.LIST><RATEDETAILS.LIST><GSTRATEDUTYHEAD>Central Tax</GSTRATEDUTYHEAD><GSTRATE> 9</GSTRATE></RATEDETAILS.LIST><RATEDETAILS.LIST><GSTRATEDUTYHEAD>Integrated Tax</GSTRATEDUTYHEAD><GSTRATE> 18</GSTRATE></RATEDETAILS.LIST></STATEWISEDETAILS.LIST></GSTDETAILS.LIST>
      <BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><OPENINGBALANCE> 40 Nos</OPENINGBALANCE><OPENINGVALUE>-2000.00</OPENINGVALUE></BATCHALLOCATIONS.LIST></STOCKITEM>`),
    msg('<GODOWN NAME="Main Location"><PARENT>&#4; Primary</PARENT></GODOWN>'),
    msg('<COSTCENTRE NAME="Sales team"><PARENT/></COSTCENTRE>'),
  ].join(''),
);

describe('a Tally masters file', () => {
  const m = readTallyMasters(SAMPLE);
  const by = (n: string) => m.ledgers.find((l) => l.name === n)!;

  it('finds customers and suppliers through renamed and nested groups', () => {
    expect(by('Rao & Sons')).toMatchObject({ party: 'CUSTOMER', nature: 'ASSET', gstin: '29AABCU9603R1ZJ', pan: 'AABCU9603R', phone: '9800000000', address: { lines: ['12 MG Road', 'Bengaluru'], state: 'Karnataka', pincode: '560001' } });
    expect(by('Mehta Traders')).toMatchObject({ party: 'VENDOR', nature: 'LIABILITY' });
    expect(by('HDFC Bank')).toMatchObject({ party: null, nature: 'ASSET' });
    expect(m.groups.find((g) => g.name === 'Current Assets')?.parent).toBeNull();
  });
  it('reads a negative balance as a debit, to the paisa, and balances', () => {
    expect(by('HDFC Bank').openingPaise).toBe(10000050);
    expect(by('Mehta Traders').openingPaise).toBe(-500000);
    expect(checkOpening(m)).toEqual({ debitPaise: 11380050, creditPaise: 11380050, differencePaise: 0, stockPaise: 200000, billsOff: [], looksReversed: false });
  });
  it('keeps each open bill', () => {
    expect(by('Rao & Sons').bills).toEqual([{ reference: 'INV-7', date: '2026-03-15', paise: 1000000 }, { reference: 'INV-9', date: '2026-03-20', paise: 180000 }]);
  });
  it('reads items, stock by godown, godowns and cost centres', () => {
    expect(m.items).toEqual([{ name: 'Bolt 10mm', group: null, unit: 'Nos', hsn: '7318', gstRate: 18, openingQuantity: 40, openingPaise: 200000, godowns: [{ godown: 'Main Location', quantity: 40, paise: 200000 }] }]);
    expect(m.godowns).toEqual([{ name: 'Main Location', parent: null }]);
    expect(m.costCentres).toEqual([{ name: 'Sales team', parent: null }]);
    expect(m.problems).toEqual([]);
  });
  it('reads the same from UTF-16, with or without its mark', () => {
    const le = new Uint8Array(Buffer.from(SAMPLE, 'utf16le'));
    expect(readTallyMasters(le)).toEqual(m);
    expect(readTallyMasters(new Uint8Array([0xff, 0xfe, ...le]))).toEqual(m);
    expect(readTallyMasters(new Uint8Array([0xfe, 0xff, ...Buffer.from(SAMPLE, 'utf16le').swap16()]))).toEqual(m);
    expect(() => decodeTally(new Uint8Array([0x3c, 0xff, 0xff]))).toThrow(TallyFileError);
  });
});

describe('what is wrong with a file is said, not hidden', () => {
  it('lists doubles, unreadable amounts and unknown groups', () => {
    const m = readTallyMasters(wrap(ledger('A', 'Sundry Debtors', 'abc') + ledger('a', 'Sundry Debtors', '-5') + ledger('B', 'Lost group', '1')));
    expect(m.ledgers.map((l) => l.name)).toEqual(['A', 'B']);
    expect(m.problems.map((p) => p.message)).toEqual([
      '"a" is in the file twice. The first one is used.',
      'Opening balance "abc" could not be read, so it is taken as 0. Enter it by hand.',
      'Its group "Lost group" is not in the file, so choose what kind of account "B" is.',
    ]);
  });
  it('reports a difference, bills that do not add up, and reversed signs', () => {
    const c = checkOpening(readTallyMasters(wrap(ledger('A', 'Sundry Debtors', '-100', '<BILLALLOCATIONS.LIST><NAME>1</NAME><OPENINGBALANCE>-60</OPENINGBALANCE></BILLALLOCATIONS.LIST>') + ledger('C', 'Capital Account', '90'))));
    expect(c).toMatchObject({ differencePaise: 1000, billsOff: [{ name: 'A', openingPaise: 10000, billsPaise: 6000 }], looksReversed: false });
    expect(checkOpening(readTallyMasters(wrap(ledger('A', 'Sundry Debtors', '100') + ledger('C', 'Capital Account', '-100')))).looksReversed).toBe(true);
  });
  it('survives groups that point at each other', () => {
    const g = (a: string, b: string) => msg(`<GROUP NAME="${a}"><PARENT>${b}</PARENT></GROUP>`);
    expect(readTallyMasters(wrap(g('X', 'Y') + g('Y', 'X') + ledger('L', 'X'))).ledgers[0].nature).toBeNull();
  });
  it('refuses a file that is cut short, damaged, not from Tally, or defines entities', () => {
    for (const bad of [SAMPLE.slice(0, 900), '<ENVELOPE><A></B></ENVELOPE>', '<html></html>', 'name,amount', `<!DOCTYPE x [<!ENTITY a "aaaa">]>${SAMPLE}`, '<A>'.repeat(5000)])
      expect(() => readTallyMasters(bad)).toThrow(TallyFileError);
  });
  it('reads amounts the ways Tally writes them', () => {
    expect(['', '-0.00', '12.5', '-1,234.565', '.75', '$ 100 @ ₹ 80/$ = ₹ 8000.00', '-$ 100 @ ₹ 80/$ = -₹ 8000.00', '12 Nos'].map(tallyPaise)).toEqual([0, 0, 1250, -123457, 75, 800000, -800000, null]);
  });
  it('reads 10,000 ledgers well inside a request', () => {
    const big = wrap(Array.from({ length: 10_000 }, (_, i) => ledger(`Party ${i}`, 'Sundry Debtors', '-1')).join(''));
    const t = performance.now();
    expect(readTallyMasters(big).ledgers).toHaveLength(10_000);
    expect(performance.now() - t).toBeLessThan(5000);
  });
});

describe('shapes seen in real TallyPrime files', () => {
  const file = (body: string) => `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>${body}</TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

  it('takes the latest dated GST and HSN details, and the HSN code rather than its description', () => {
    const m = readTallyMasters(file(`
      <LEDGER NAME="Asha Stores"><PARENT>Sundry Debtors</PARENT>
        <LEDGSTREGDETAILS.LIST><APPLICABLEFROM>20260401</APPLICABLEFROM><PLACEOFSUPPLY>Rajasthan</PLACEOFSUPPLY><GSTIN>08AAAAA0000A1Z5</GSTIN></LEDGSTREGDETAILS.LIST>
        <LEDGSTREGDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM><PLACEOFSUPPLY>Goa</PLACEOFSUPPLY><GSTIN>30AAAAA0000A1Z5</GSTIN></LEDGSTREGDETAILS.LIST>
        <BILLALLOCATIONS.LIST>      </BILLALLOCATIONS.LIST></LEDGER>
      <STOCKITEM NAME="Laptop"><PARENT>&#4; Primary</PARENT><BASEUNITS>&#4; Not Applicable</BASEUNITS>
        <HSNDETAILS.LIST><APPLICABLEFROM>20260401</APPLICABLEFROM><HSNCODE>847130</HSNCODE><HSN>Portable computers</HSN></HSNDETAILS.LIST></STOCKITEM>
      <STOCKITEM NAME="Service"><HSNDETAILS.LIST><HSN>Only a description</HSN></HSNDETAILS.LIST></STOCKITEM>`));
    expect(m.ledgers[0]).toMatchObject({ gstin: '08AAAAA0000A1Z5', bills: [], address: { state: 'Rajasthan' } });
    expect(m.items[0]).toMatchObject({ hsn: '847130', unit: null, group: null });
    expect(m.items[1].hsn).toBeNull();
  });

  it('reads a name kept only in the language list', () => {
    const m = readTallyMasters(file('<GODOWN NAME=""><LANGUAGENAME.LIST><NAME.LIST TYPE="String"><NAME>Main Location</NAME></NAME.LIST></LANGUAGENAME.LIST></GODOWN>'));
    expect(m.godowns).toEqual([{ name: 'Main Location', parent: null }]);
  });
});
