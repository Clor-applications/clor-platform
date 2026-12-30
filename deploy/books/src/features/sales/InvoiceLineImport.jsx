import { useRef, useState } from 'react';
import Modal from '../../components/ui/Modal';
import { downloadCsv, readFileText } from '../../utils/csv';
import { LINE_IMPORT_COLUMNS, parseInvoiceLines } from './invoiceLineImportModel';

export default function InvoiceLineImport({ items, onImport, onClose, documentLabel = 'invoice', pricingHint = "the customer's normal pricing", templateColumns = LINE_IMPORT_COLUMNS, sections = [] }) {
  const [result, setResult] = useState(null);
  const [applyError, setApplyError] = useState('');
  const [replace, setReplace] = useState(false);
  const [reading, setReading] = useState(false);
  const request = useRef(0);
  const chooseFile = async event => {
    const file = event.target.files?.[0];
    const token = ++request.current;
    setResult(null);
    setApplyError('');
    setReading(false);
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) { setResult({ errors: ['Choose a CSV file. In Excel, save the template as CSV UTF-8.'], lines: [] }); return; }
    if (file.size > 2 * 1024 * 1024) { setResult({ errors: ['Choose a file smaller than 2 MB.'], lines: [] }); return; }
    setReading(true);
    try { const text = await readFileText(file); if (token === request.current) setResult(parseInvoiceLines(text, items, { sections })); }
    catch (error) { if (token === request.current) setResult({ errors: [error.message || 'Could not read the file.'], lines: [] }); }
    finally { if (token === request.current) setReading(false); }
  };
  const template = () => downloadCsv({ fileName: `${documentLabel.replaceAll(' ', '_')}_Line_Items_Template`, columns: templateColumns.map(label => ({ key: label, label })), rows: sections.map((section) => ({ Section: section })) });
  return <Modal title="Import line items" maxWidthClass="max-w-xl" onClose={onClose} headerActions={<><button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="ui-btn ui-btn-primary" disabled={reading || !result?.lines.length || Boolean(result?.errors.length)} onClick={() => { try { onImport(result.lines, replace); } catch (error) { setApplyError(error.message || 'Could not import lines.'); } }}>Import lines</button></>}>
    <div className="space-y-4 text-sm">
      <div className="flex items-center justify-between gap-3">{!sections.length && <p>Match existing items by code or name. Quantity is required; blank prices use {pricingHint}.</p>}<button type="button" className="ui-btn ui-btn-secondary shrink-0" onClick={template}>Download template</button></div>
      <label className="block space-y-2"><span className="ui-label">CSV file (up to 1,000 lines)</span><input type="file" accept=".csv,text/csv" className="ui-input w-full" onChange={chooseFile} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" className="ui-checkbox" checked={replace} onChange={event => setReplace(event.target.checked)} />{sections.length ? 'Replace rows in imported sections' : `Replace existing ${documentLabel} lines`}</label>
      {replace && !sections.length && <p className="ui-caption">Existing lines will be removed when you click Import lines.</p>}
      {applyError && <p role="alert" className="text-[rgb(var(--neg-ink))]">{applyError}</p>}
      {reading && <p role="status">Reading file…</p>}
      {result?.errors.length > 0 && <div role="alert" className="rounded-lg border ui-border-c p-3"><p className="font-medium">Nothing imported. Fix these rows and choose the file again.</p><ul className="mt-2 max-h-48 list-disc overflow-auto ps-5">{result.errors.map((error, index) => <li key={index}>{error}</li>)}</ul></div>}
      {result && !result.errors.length && <div role="status" className="space-y-2"><p>{result.lines.length} line(s) ready to import.</p><table className="ui-table w-full"><thead><tr>{sections.length > 0 && <th>Section</th>}<th>Item</th><th className="ui-num">Quantity</th><th className="ui-num">Rate</th></tr></thead><tbody>{result.lines.slice(0, 5).map((line, index) => <tr key={index}>{sections.length > 0 && <td>{line.section}</td>}<td>{line.itemName}</td><td className="ui-num">{line.quantity}</td><td className="ui-num">{line.rate ?? 'Use pricing'}</td></tr>)}</tbody></table>{result.lines.length > 5 && <p className="ui-caption">Showing the first 5 lines.</p>}</div>}
    </div>
  </Modal>;
}
