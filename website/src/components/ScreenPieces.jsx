import React from 'react';
import { Check } from 'lucide-react';

/*
 * Pieces of product screen, built in code and always moving, for the product
 * pages' sections. Each is drawn from a small spec. Labels are the page's own
 * words for that product; names, numbers and dates are example data of the
 * kind the Home page already shows (Mehta Interiors, INV-0412), never a
 * customer and never a claim. Decorative: the text beside each says the same
 * thing in words.
 */
const at = (index, step = 0.6) => ({ '--d': index * step + 's' });
const DONE = new Set(['Recorded', 'Exported', 'Active', 'In step', 'Allowed', 'Done', 'Prepared', 'Approved', 'Matched', 'Ready', 'Generated', 'Sent', 'Signed', 'Closed', 'On file', 'Inside', 'Taken', 'IRN generated', 'Paid']);

const Value = ({ children }) =>
  DONE.has(children) ? <span className="sp-ok"><Check size={11} strokeWidth={3.5} />{children}</span> : <span className="sp-val">{children}</span>;

function Window({ title, pill, children }) {
  return (
    <div className="sp-win">
      <div className="sp-bar">
        <span className="sp-dots"><i /><i /><i /></span>
        <b>{title}</b>
        {pill ? <span className="sp-pill"><Check size={12} strokeWidth={3.5} />{pill}</span> : null}
      </div>
      {children}
    </div>
  );
}

/* Things arriving at one place, or leaving it: chips, a wire each, a hub. */
function Fan({ hub, spokes, out = false, pill }) {
  return (
    <div className="sp-fan" data-out={out}>
      <div className="sp-fan-spokes">
        {spokes.map((spoke, index) => (
          <div key={spoke} style={at(index, 0.7)}>
            <span className="sp-chip">{spoke}</span>
            <i className="sp-wire" />
          </div>
        ))}
      </div>
      <div className="sp-hub">
        <span className="sp-hub-mark" />
        <b>{hub}</b>
        {pill ? <span className="sp-pill"><Check size={12} strokeWidth={3.5} />{pill}</span> : null}
      </div>
    </div>
  );
}

/* Rows of a thing and where it stands; the light moves down them. */
function List({ title, items, pill }) {
  return (
    <Window title={title} pill={pill}>
      <ul className="sp-list">
        {items.map(([item, value], index) => (
          <li key={item} style={at(index, 1)}>
            <span className="sp-box" style={at(index, 0.8)}><Check size={13} strokeWidth={3.5} /></span>
            <span>{item}</span>
            <Value>{value}</Value>
          </li>
        ))}
      </ul>
    </Window>
  );
}

/* A document: named lines and their values. */
function Doc({ title, lines, pill }) {
  return (
    <Window title={title} pill={pill}>
      <dl className="sp-doc">
        {lines.map(([line, value], index) => (
          <div key={line} style={at(index, 1)}>
            <dt>{line}</dt>
            <dd><Value>{value}</Value></dd>
          </div>
        ))}
      </dl>
    </Window>
  );
}

/* A table; the light moves down its rows. */
function Table({ title, cols, rows, pill }) {
  return (
    <Window title={title} pill={pill}>
      <div className="sp-table" style={{ '--cols': cols.length }}>
        {cols.map((col) => <b key={col}>{col}</b>)}
        {rows.map((row, index) => (
          <div className="sp-row" key={row[0]} style={at(index, 1)}>
            {row.map((cell, column) => (column === 0 ? <span key={column}>{cell}</span> : <Value key={column}>{cell}</Value>))}
          </div>
        ))}
      </div>
    </Window>
  );
}

/* A phone: the screen's lines, a button being pressed, the note after it. */
function Phone({ title, lines, button, pill }) {
  return (
    <div className="sp-phone">
      <div className="sp-phone-screen">
        <b>{title}</b>
        {lines.map(([line, value], index) => (
          <div className="sp-phone-line" key={line} style={at(index, 1)}>
            <span>{line}</span>
            {value ? <Value>{value}</Value> : null}
          </div>
        ))}
        {button ? <span className="sp-button">{button}</span> : null}
        {pill ? <span className="sp-pill"><Check size={12} strokeWidth={3.5} />{pill}</span> : null}
      </div>
    </div>
  );
}

/* A chart: bars that rise and settle. */
function Chart({ title, labels }) {
  return (
    <Window title={title}>
      <div className="sp-chart">
        {[48, 72, 58, 90, 66].map((height, index) => (
          <span key={index}><i style={{ ...at(index, 0.25), height: height + '%' }} />{labels[index]}</span>
        ))}
      </div>
    </Window>
  );
}

/* People, what each may see, and the switch for it. */
function Roles({ title, rows }) {
  return (
    <Window title={title}>
      <ul className="sp-roles">
        {rows.map(([who, what], index) => (
          <li key={who} style={at(index, 0.9)}>
            <span className="sp-face">{who[0]}</span>
            <span><b>{who}</b><small>{what}</small></span>
            <span className="sp-switch" />
          </li>
        ))}
      </ul>
    </Window>
  );
}

const KINDS = { fan: Fan, list: List, doc: Doc, table: Table, phone: Phone, chart: Chart, roles: Roles };

export default function ScreenPiece({ spec, small = false }) {
  const Kind = KINDS[spec.kind];
  return (
    <div className="sp" data-small={small} data-kind={spec.kind} aria-hidden="true">
      <Kind {...spec} />
    </div>
  );
}

/* What each section of each product shows. */
export const PIECES = {
  books: {
    fixes: [
      { kind: 'fan', spokes: ['Invoice', 'Bill', 'Receipt', 'Stock movement'], hub: 'Ledger', pill: 'Journal posted' },
      { kind: 'table', title: 'GST · November', cols: ['Return', 'From', 'Status'], rows: [['GSTR-1', '42 invoices', 'Prepared'], ['GSTR-3B', 'Sales and bills', 'Prepared'], ['e-Invoices', '42', 'Generated'], ['e-way bills', '17', 'Generated']] },
      { kind: 'phone', title: 'INV-0412', lines: [['Mehta Interiors', ''], ['Invoiced', '₹11,800'], ['Balance', '₹6,800']], button: 'Pay by UPI', pill: 'Reminder sent' },
    ],
    features: [
      { kind: 'table', title: 'Sales', cols: ['Document', 'Customer', 'Amount'], rows: [['INV-0412', 'Mehta Interiors', '₹11,800'], ['SO-0098', 'Kiran Traders', '₹24,500'], ['QT-0131', 'Nova Retail', '₹8,260']] },
      { kind: 'table', title: 'Purchases', cols: ['Document', 'Vendor', 'TDS'], rows: [['BILL-221', 'Apex Supplies', '₹1,200'], ['PO-064', 'Sri Steel', 'None'], ['EXP-310', 'Courier', 'None']] },
      { kind: 'table', title: 'Stock', cols: ['Item', 'Warehouse', 'Qty'], rows: [['Teak panel', 'Pune', '140'], ['Hinge set', 'Pune', '960'], ['Laminate', 'Nashik', '75']] },
      { kind: 'table', title: 'Bank reconciliation', cols: ['Date', 'Entry', 'Status'], rows: [['02 Nov', 'Receipt ₹5,000', 'Matched'], ['03 Nov', 'Payment ₹12,400', 'Matched'], ['05 Nov', 'Receipt ₹6,800', 'To match']] },
      { kind: 'list', title: 'GST', items: [['e-Invoice', 'IRN generated'], ['e-way bill', 'Generated'], ['GSTR-1', 'Prepared'], ['GSTR-3B', 'Prepared']] },
      { kind: 'chart', title: 'Profit and loss', labels: ['Jul', 'Aug', 'Sep', 'Oct', 'Nov'] },
    ],
    access: [['Owner', 'Everything'], ['Accountant', 'Everything'], ['Salesperson', 'Own customers'], ['Branch', 'Own books']],
  },
  people: {
    fixes: [
      { kind: 'fan', out: true, hub: 'Employee record', spokes: ['Attendance', 'Payroll', 'Employee app'], pill: 'Changed once' },
      { kind: 'list', title: 'Joining checklist · Asha Verma', items: [['HR: documents', 'Done'], ['IT: laptop and email', 'Done'], ['Manager: first week', 'Due today']] },
      { kind: 'phone', title: 'Employee app', lines: [['Payslips', 'November'], ['Leave', '12 days'], ['Documents', '6'], ['Requests', '1 open']] },
    ],
    features: [
      { kind: 'doc', title: 'Asha Verma', lines: [['Department', 'Design'], ['Joined', '14 Jun 2024'], ['PAN', 'On file']] },
      { kind: 'list', title: 'Documents', items: [['Offer letter', 'Signed'], ['Aadhaar', 'On file'], ['Passport', 'Expires Mar 2027']] },
      { kind: 'list', title: 'Leaving · Ravi Kumar', items: [['Checklist', '7 of 9'], ['Notice period', '60 days'], ['Final settlement', 'Sent']] },
      { kind: 'table', title: 'Org chart', cols: ['Department', 'Manager', 'People'], rows: [['Design', 'R. Iyer', '4'], ['Sales', 'P. Shah', '11'], ['Operations', 'M. Khan', '8']] },
      { kind: 'doc', title: 'Offer letter', pill: 'From the record', lines: [['Name', 'Asha Verma'], ['Role', 'Designer'], ['Joining', '14 Jun 2024']] },
      { kind: 'phone', title: 'Employee app', lines: [['Payslips', 'November'], ['Leave', '12 days'], ['Requests', '1 open']] },
    ],
    access: [['HR', 'Whole company'], ['Manager', 'Their team'], ['Employee', 'Only themselves']],
  },
  attendance: {
    fixes: [
      { kind: 'fan', spokes: ['ZKTeco', 'eSSL', 'Hikvision', 'Matrix'], hub: 'Punches', pill: 'As they happen' },
      { kind: 'phone', title: 'Punch in', lines: [['Site', 'Client office'], ['Geofence', 'Inside'], ['Selfie', 'Taken']], button: 'Punch', pill: '09:02 recorded' },
      { kind: 'table', title: 'November', pill: 'Closed', cols: ['Employee', 'Paid days', 'Overtime'], rows: [['Asha Verma', '26', '4 h'], ['Ravi Kumar', '24.5', 'None'], ['Neha Joshi', '26', '2 h']] },
    ],
    features: [
      { kind: 'fan', spokes: ['Biometric', 'Face'], hub: 'Cloud', pill: 'Enrolled' },
      { kind: 'phone', title: 'Punch in', lines: [['Geofence', 'Inside'], ['Selfie', 'Taken']], button: 'Punch' },
      { kind: 'table', title: 'Shifts', cols: ['Shift', 'Hours', 'Late after'], rows: [['General', '09:00–18:00', '09:15'], ['Night', '21:00–06:00', '21:15']] },
      { kind: 'table', title: 'Leave', cols: ['Type', 'Balance', 'Request'], rows: [['Casual', '6', 'Approved'], ['Sick', '4', 'None'], ['Earned', '12', 'Pending']] },
      { kind: 'list', title: 'Corrections', items: [['Missed punch · 12 Nov', 'Approved'], ['On duty · 18 Nov', 'Pending']] },
      { kind: 'list', title: 'Month close', items: [['Review', 'Done'], ['Close', 'Done'], ['Paid days to Payroll', 'Sent']] },
    ],
    access: [['Manager', 'Team leave and corrections'], ['HR', 'Every site']],
  },
  payroll: {
    fixes: [
      { kind: 'fan', spokes: ['Paid days', 'Overtime', 'Leave'], hub: 'Pay run', pill: 'From Attendance' },
      { kind: 'list', title: 'Statutory files · November', items: [['PF ECR', 'Ready'], ['ESI contributions', 'Ready'], ['PT by state', 'Ready'], ['Form 16', 'At year end']] },
      { kind: 'fan', out: true, hub: 'Locked run', spokes: ['Journal', 'Payment'], pill: 'Posted to Books' },
    ],
    features: [
      { kind: 'doc', title: 'Staff structure', lines: [['Basic', '50% of CTC'], ['HRA', '40% of basic'], ['Special allowance', 'Balance']] },
      { kind: 'list', title: 'Statutory', items: [['PF', 'Worked out'], ['ESI', 'Worked out'], ['Professional tax', 'By state'], ['TDS', 'On salary']] },
      { kind: 'list', title: 'Pay run · November', items: [['Validate', 'Done'], ['Calculate', 'Done'], ['Review', '3 changes'], ['Lock', 'Next']] },
      { kind: 'phone', title: 'Payslip · Nov', lines: [['Earnings', '₹52,000'], ['Deductions', '₹6,240'], ['Net pay', '₹45,760']] },
      { kind: 'doc', title: 'Final settlement', lines: [['Leave encashment', '8 days'], ['Gratuity', 'Included'], ['Status', 'Ready']] },
      { kind: 'fan', out: true, hub: 'Pay run', spokes: ['Journal', 'Payment'], pill: 'To Books' },
    ],
    access: [['Payroll staff', 'Run the payroll'], ['Second approver', 'Bank detail changes']],
  },
};

/**
 * Two pieces of screen side by side on one coloured panel, for pages that are
 * not a product page. Decorative: the cards beside it say the same in words.
 */
export function ScreenBand({ page }) {
  const band = BANDS[page];
  return (
    <figure className="nx-band" style={{ '--tone': band.tone }} aria-hidden="true">
      {band.pieces.map((spec, index) => <ScreenPiece key={index} spec={spec} />)}
    </figure>
  );
}

/* What each page's band shows: that page's own words, with example data. */
const BANDS = {
  pricing: {
    tone: '#2f7fe8',
    pieces: [
      { kind: 'list', title: 'Subscriptions · Mehta Interiors', items: [['Books', 'Active'], ['Payroll', 'Active'], ['People', 'Free trial'], ['Attendance', 'Add when needed']] },
      { kind: 'fan', spokes: ['Choose products', 'Add a product'], hub: 'Your account', pill: 'Own subscription each' },
    ],
  },
  firms: {
    tone: '#3f6ae0',
    pieces: [
      { kind: 'fan', spokes: ['Invitation', 'Role', 'End date'], hub: 'Client’s books', pill: 'Your own sign-in' },
      { kind: 'table', title: 'Audit trail · Mehta Interiors', cols: ['Change', 'By', 'When'], rows: [['INV-0412', 'You', '02 Nov'], ['GSTR-1', 'You', '10 Nov'], ['Month closed', 'You', '30 Nov']] },
    ],
  },
  integrations: {
    tone: '#c7741a',
    pieces: [
      { kind: 'fan', spokes: ['ZKTeco', 'eSSL', 'Hikvision', 'Matrix'], hub: 'Attendance', pill: 'Punches arrive' },
      { kind: 'list', title: 'Connected', items: [['Tally', 'In step'], ['Single sign-on', 'SAML'], ['Directory sync', 'SCIM'], ['UPI payment link', 'On each invoice']] },
    ],
  },
  about: {
    tone: '#b23fc8',
    pieces: [
      { kind: 'fan', out: true, hub: 'Employee record', spokes: ['Attendance', 'Payroll'], pill: 'Added once in People' },
      { kind: 'list', title: 'Indian accounting and payroll', items: [['GST invoices', 'Built in'], ['TDS', 'Built in'], ['Provident fund', 'Built in'], ['ESI and professional tax', 'Built in']] },
    ],
  },
  security: {
    tone: '#12946a',
    pieces: [
      { kind: 'list', title: 'Second check', items: [['Closing a company', 'Second approver'], ['Opening payroll figures', 'Authenticator code'], ['Changing bank details', 'Second approver']] },
      { kind: 'table', title: 'Audit trail', cols: ['Change', 'By', 'When'], rows: [['Role changed', 'R. Iyer', '02 Nov, 10:14'], ['Bank details', 'P. Shah', '05 Nov, 16:40'], ['Data exported', 'M. Khan', '09 Nov, 09:02']] },
    ],
  },
};
