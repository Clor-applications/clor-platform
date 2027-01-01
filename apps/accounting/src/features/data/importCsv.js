import { csvSafeValue, parseCsv } from '@ui/utils/csv';

export const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const journalColumn = (header) => {
  const key = String(header || '').trim().toLowerCase().replace(/[\s.-]+/g, '_');
  return { journal_no: 'entry_ref', ledger_name: 'account_name', ledger_code: 'account_code' }[key] || key;
};

export const updateImportLines = (csv, editedLines) => {
  const parsed = parseCsv(csv);
  const rows = parsed.rows.map((row) => ({ ...row }));
  for (const line of editedLines) {
    const index = Number(line.line) - 2;
    if (index < 0 || index >= rows.length) continue;
    for (const header of parsed.headers) {
      const key = header.toLowerCase().trim();
      if (Object.hasOwn(line.data, key)) rows[index][header] = String(line.data[key] ?? '');
    }
  }
  return [parsed.headers, ...rows.map((row) => parsed.headers.map((header) => row[header] ?? ''))]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n');
};

export const updateImportJournal = (csv, originalLines, fields, editedLines) => {
  const { headers, rows } = parseCsv(csv);
  const outputHeaders = editedLines.some((line) => line.data.description) && !headers.some((header) => journalColumn(header) === 'description')
    ? [...headers, 'Description'] : headers;
  const originalIndexes = new Set(originalLines.map((line) => Number(line.line) - 2));
  const firstIndex = Math.min(...originalIndexes);
  const journalRows = editedLines.map((line) => ({
    ...line.data,
    entry_ref: fields.entry_ref,
    transaction_series: fields.transaction_series,
    date: fields.date,
    narration: fields.narration,
  }));
  const remaining = rows.filter((_, index) => !originalIndexes.has(index));
  remaining.splice(firstIndex, 0, ...journalRows);
  return [outputHeaders, ...remaining.map((row) => outputHeaders.map((header) => row[header] ?? row[header.toLowerCase().trim()] ?? row[journalColumn(header)] ?? ''))]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n');
};

export const isoDate = (value) => {
  const text = String(value || '').trim();
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(text);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : text;
};

/**
 * Keep only the columns that were asked for, in the template's own order.
 *
 * Required columns stay whatever the choice was: a file without them cannot be
 * checked, let alone imported, so offering to leave them out would be offering
 * a file that fails.
 */
export const narrowTemplate = (text, keys) => {
  const wanted = new Set((Array.isArray(keys) ? keys : []).map(String));
  if (!wanted.size) return text;

  const lines = String(text || '').split(/\r?\n/);
  if (!lines.length) return text;

  const split = (line) => line.split(',');
  const header = split(lines[0]);
  const keepAt = header.map((h, i) => (wanted.has(h.trim()) ? i : -1)).filter((i) => i >= 0);
  if (!keepAt.length || keepAt.length === header.length) return text;

  return lines
    .map((line, i) => {
      if (i > 0 && !line.trim()) return line;
      const cells = split(line);
      /* Rebuilt cells go back through the guard, the same as any other CSV this
         product writes — a template is a file a spreadsheet will open. */
      return keepAt.map((at) => csvSafeValue(cells[at] ?? '')).join(',');
    })
    .join('\n');
};

export const normalizeJournalTemplate = (text, chartLedgers = [], journalSeries = []) => {
  const columns = [
    ['Date', 'date'], ['Journal No', 'entry_ref'], ['Transaction series', 'transaction_series'],
    ['Ledger Name', 'account_name'], ['Ledger Code', 'account_code'], ['Debit', 'debit'],
    ['Credit', 'credit'], ['Description', 'description'], ['Narration', 'narration'],
  ];
  const rows = parseCsv(text).rows;
  const sample = rows.length ? rows : [
    { date: '2026-04-01', entry_ref: '1', account_code: '1200', debit: '5000.00', narration: 'Opening balance' },
    { date: '2026-04-01', entry_ref: '1', account_code: '4000', credit: '5000.00', narration: 'Opening balance' },
  ];
  const cash = chartLedgers.find((account) => String(account.name || '').trim().toLowerCase() === 'cash');
  const counterpart = chartLedgers.find((account) => account.id !== cash?.id && String(account.type || account.accountType || '').trim().toUpperCase() === 'INCOME');
  const sampleLedger = cash && counterpart ? [cash, counterpart] : null;
  const defaultSeries = journalSeries.find((series) => series.isDefault) || journalSeries[0];
  const valueFor = (row, key) => Object.entries(row).find(([header]) => journalColumn(header) === key)?.[1] || '';
  return [columns.map(([label]) => label), ...sample.map((row, index) => columns.map(([, key]) => {
    if (sampleLedger?.[index] && key === 'account_name') return String(sampleLedger[index].name || '');
    if (sampleLedger?.[index] && key === 'account_code') return String(sampleLedger[index].code || '');
    const value = valueFor(row, key);
    if (key === 'entry_ref') return /^JV[-_]/i.test(String(value)) ? '1' : String(value || '1');
    if (key === 'transaction_series') return String(defaultSeries?.name || value || 'Default');
    return String(value);
  }))].map((row) => row.map(csvCell).join(',')).join('\r\n');
};

export function buildImportReviewRows(csv, groupBy, issues, validated, failures = [], committed = false) {
  const groups = new Map();
  const problems = new Map(issues.map((issue) => [issue.rowNumber, issue.error]));
  parseCsv(csv).rows.forEach((raw, index) => {
    const data = Object.fromEntries(Object.entries(raw).map(([key, value]) => [journalColumn(key), value]));
    const number = data[groupBy] || `Line ${index + 2}`;
    if (!groups.has(number)) groups.set(number, { number, date: data.date || '', customer: data.customer_name || data.vendor_name || '', narration: data.narration || '', debit: 0, credit: 0, amount: 0, gst: 0, hasGst: false, remarks: [], lines: [] });
    const row = groups.get(number);
    const numeric = (value) => Number(String(value || '').replace(/[, ]/g, '')) || 0;
    const taxable = numeric(data.quantity) * numeric(data.rate) * (1 - numeric(data.discount_pct) / 100);
    row.amount += data.amount ? numeric(data.amount) : taxable;
    row.debit += numeric(data.debit);
    row.credit += numeric(data.credit);
    if (data.gst_rate !== undefined && data.gst_rate !== '') {
      row.gst += taxable * numeric(data.gst_rate) / 100;
      row.hasGst = true;
    }
    row.lines.push({ line: index + 2, data });
    if (problems.has(index + 2)) row.remarks.push(`Line ${index + 2}: ${problems.get(index + 2)}`);
  });
  return [...groups.values()].map((row) => {
    const failure = failures.find((item) => item.group === row.number);
    if (failure) row.remarks.push(failure.error);
    return { ...row, status: row.remarks.length ? 'Errors' : committed ? 'Imported' : validated ? 'Ready' : 'Needs Review' };
  });
}
