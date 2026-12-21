import Papa from 'papaparse';
import { readFileText } from '@ui/utils/csv';

const field = (key, label, optional = false) => ({ key, label, optional });
const code = field('branchCode', 'Branch code');
export const importFields = {
  invitations: [field('email', 'Email'), code, field('role', 'Company role')],
  branches: [
    code, field('branchName', 'Branch name'), field('addressLine1', 'Address'), field('state', 'State'),
    field('city', 'City', true), field('country', 'Country', true), field('branchType', 'Branch type', true),
    field('warehouseCode', 'Warehouse code', true), field('warehouseName', 'Warehouse name', true),
  ],
};
const clean = value => String(value ?? '').trim();
const normal = value => clean(value).toLowerCase();
const keyOf = text => normal(text).replace(/[\s_-]/g, '');
const invalid = message => { throw new Error(message); };

export function readGrid(grid) {
  const headers = (grid[0] || []).map(clean);
  if (!headers.length || headers.some(h => !keyOf(h) || h.length > 100) || new Set(headers.map(keyOf)).size !== headers.length)
    invalid('Give each column a different heading on the first row. Use at most 100 characters per heading.');
  if (headers.length > 50 || grid.length > 501) invalid('Use up to 50 columns and 500 data rows per file.');
  const records = grid.slice(1).map((cells, index) => ({ number: index + 2, cells: cells.map(clean) }))
    .filter(row => row.cells.some(Boolean));
  if (!records.length) invalid('Add at least one row below the headings.');
  if (records.some(row => row.cells.length > headers.length)) invalid('Some values have no column heading. Check commas and the first row.');
  return { headers, records };
}

export async function readSheet(file) {
  if (file.size > 2 * 1024 * 1024) invalid('Choose a file smaller than 2 MB.');
  if (/\.csv$/i.test(file.name)) {
    const parsed = Papa.parse(await readFileText(file), { delimiter: ',', skipEmptyLines: false });
    if (parsed.errors.length) invalid('Check the quotation marks and commas in this CSV.');
    if (parsed.data.at(-1)?.length === 1 && !parsed.data.at(-1)[0]) parsed.data.pop();
    return readGrid(parsed.data);
  }
  if (!/\.xlsx$/i.test(file.name)) invalid('Choose a CSV or XLSX file.');
  const XLSX = await import('xlsx');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] !== 80 || bytes[1] !== 75) invalid('Save a new copy as an Excel workbook.');
  const book = XLSX.read(bytes, { type: 'array', sheetRows: 502, sheets: 0, cellFormula: true });
  if (book.SheetNames.length !== 1) invalid('Save just the sheet to import in a new workbook.');
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet?.['!ref']) invalid('This worksheet is empty.');
  const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
  if (range.e.r > 500 || range.e.c >= 50) invalid('Use up to 50 columns and 500 data rows per file.');
  if (Object.values(sheet).some(cell => cell?.f)) invalid('Paste formulas as values before importing.');
  range.s = { r: 0, c: 0 };
  return readGrid(XLSX.utils.sheet_to_json(sheet, { header: 1, range, raw: false, defval: '', blankrows: true }));
}

export function suggestMapping(fields, headers, previous = {}) {
  return Object.fromEntries(fields.map(({ key, label }) => {
    const saved = headers.find(h => keyOf(h) === keyOf(previous[key]));
    if (saved) return [key, saved];
    const index = headers.findIndex(h => keyOf(h) === keyOf(key) || keyOf(h) === keyOf(label));
    return [key, index < 0 ? '' : headers[index]];
  }));
}

export function mapSheet(sheet, fields, mapping) {
  const columns = fields.map(f => mapping[f.key]).filter(Boolean);
  if (new Set(columns).size !== columns.length) invalid('Use a different column for each field.');
  if (fields.some(f => !f.optional && !mapping[f.key])) invalid('Match every required field to a column.');
  const original = sheet.headers.indexOf('Original row');
  return sheet.records.map(({ number, cells }) => {
    const previous = Number(cells[original]);
    const values = Object.fromEntries(fields.map(f => [f.key, cells[sheet.headers.indexOf(mapping[f.key])] || '']));
    return { number: Number.isSafeInteger(previous) && previous > 1 ? previous : number, values };
  });
}

function branchPayload(row) {
  const { branchCode, branchName, addressLine1, city, state, country, branchType, warehouseCode, warehouseName } = row;
  if (!branchName) invalid('Enter the branch name.');
  if (!addressLine1) invalid('Enter the street address.');
  if (!state) invalid('Enter the state.');
  if (branchName.length > 200 || addressLine1.length > 250 || [city, state, country].some(s => s.length > 100))
    invalid('Use up to 200 characters for the name, 250 for the address and 100 for each place.');
  const type = branchType.toUpperCase() || 'SERVICE';
  if (!['SERVICE', 'TRADING', 'BOTH'].includes(type)) invalid('Use Service, Trading or Both.');
  const address = { addressLine1, city, state, country: country || 'India' };
  const body = { createOnly: true, branchCode: branchCode.toUpperCase(), branchName, branchType: type, ...address };
  if (type === 'SERVICE') {
    if (warehouseCode || warehouseName) invalid('A service branch cannot have a warehouse.');
  } else {
    if (!warehouseCode || !warehouseName || warehouseCode.length > 20 || warehouseName.length > 200)
      invalid('Enter a warehouse code up to 20 characters and a name up to 200.');
    body.warehouse = { code: warehouseCode.toUpperCase(), name: warehouseName, ...address };
  }
  return body;
}

function invitationPayload({ email, branchCode, role }, { orgId, branches, roles }) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) invalid('Enter a valid email address.');
  const locations = branches.filter(b => b.isActive !== false && normal(b.branchCode) === normal(branchCode));
  if (locations.length !== 1) invalid('Choose one active branch code in this company.');
  const matches = roles.filter(r => normal(r.name) === normal(role) && (!r.branchId || r.branchId === locations[0].id));
  if (!role || matches.length !== 1 || matches[0].roleType === 'ADMIN') invalid('Choose a single non-administrator role for this branch.');
  return { email: normal(email), createOnly: true, accountRole: 'MEMBER', grants: [{ orgId, branchIds: [locations[0].id], roleIds: [matches[0].id] }] };
}

export function reviewRows(kind, records, context) {
  const invites = kind === 'invitations';
  const existing = new Set((invites ? context.existing : context.branches.map(b => b.branchCode)).map(normal));
  const seen = new Map();
  const warehouses = new Set();
  return records.map(record => {
    const v = record.values;
    const key = normal(invites ? v.email : v.branchCode);
    const skip = reason => ({ ...record, state: 'skipped', reason });
    if (key && existing.has(key)) return skip(invites ? 'Already invited or a member. Check Invitations or Members.' : 'Branch code already exists.');
    if (key && seen.has(key)) return skip('Repeated from row ' + seen.get(key) + '.');
    try {
      if (Object.values(v).some(value => /^[=+@-]/.test(value))) invalid('Replace formula-like values with plain text.');
      if (!v.branchCode || v.branchCode.length > 20) invalid('Enter a branch code up to 20 characters.');
      const body = invites ? invitationPayload(v, context) : branchPayload(v);
      if (body.warehouse && warehouses.has(body.warehouse.code)) invalid('This file uses the warehouse code twice.');
      if (body.warehouse) warehouses.add(body.warehouse.code);
      seen.set(key, record.number);
      return { ...record, state: 'ready', body };
    } catch (err) {
      return { ...record, state: 'issue', reason: err.message };
    }
  });
}
