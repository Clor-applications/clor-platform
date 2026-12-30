import { useState } from 'react';
import InvoiceLineImport from './InvoiceLineImport';
import { notify } from '../../components/ui/notify';

/** The same importer and review flow for each document editor. */
export default function DocumentLineImportControl({ items, documentLabel, pricingHint, prepareLines, onApply, onImported }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => setOpen(true)}>Import</button>
    {open && <InvoiceLineImport items={items} documentLabel={documentLabel} pricingHint={pricingHint} onClose={() => setOpen(false)} onImport={(rows, replace) => {
      const lines = prepareLines(rows, replace);
      onApply(lines);
      setOpen(false);
      onImported?.();
      notify.success(`${rows.length} line(s) imported. Review the document before saving.`);
    }} />}
  </>;
}
