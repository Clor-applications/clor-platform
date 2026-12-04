const companyAddress = company => {
  const address = company?.registeredAddress || company?.address;
  if (typeof address === 'string') return address;
  if (address && typeof address === 'object') return [address.line1, address.line2, address.city, address.state, address.pincode].filter(Boolean).join(', ');
  return [company?.addressLine1, company?.addressLine2, company?.city, company?.state, company?.pincode].filter(Boolean).join(', ');
};

/** Print the same report table and application styles that are currently visible. */
export function printReport({ table, company, title, periods }) {
  if (!table) return;
  const printWindow = typeof window.open === 'function' ? window.open('', '_blank', 'width=1150,height=850') : null;
  const frame = printWindow ? null : document.createElement('iframe');
  if (frame) {
    frame.setAttribute('title', `${title} print`);
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(frame);
  }
  const targetWindow = printWindow || frame?.contentWindow;
  if (!targetWindow) return;

  const doc = targetWindow.document;
  doc.title = title;
  doc.documentElement.dataset.theme = 'light';
  doc.body.style.margin = '0';
  doc.body.style.padding = '0';
  const stylesReady = [];
  for (const style of document.querySelectorAll('link[rel="stylesheet"], style')) {
    const copy = style.cloneNode(true);
    if (copy.tagName === 'LINK') {
      copy.href = style.href;
      stylesReady.push(new Promise(resolve => {
        copy.onload = resolve;
        copy.onerror = resolve;
      }));
    }
    doc.head.appendChild(copy);
  }
  const printRules = doc.createElement('style');
  printRules.textContent = `
    @page { size: A4 landscape; margin: 10mm; }
    body { background: #fff !important; color: #111 !important; }
    .report-print-page { width: 100%; }
    .report-print-header { text-align: center; margin: 0 0 12px; color: #111; }
    .report-print-company { font-size: 17px; font-weight: 700; }
    .report-print-address { font-size: 12px; margin-top: 2px; }
    .report-print-title { font-size: 15px; font-weight: 700; margin-top: 8px; }
    .report-print-period { font-size: 11px; margin-top: 3px; }
    .profit-loss-table-wrapper { min-height: 0 !important; overflow: visible !important; }
    .profit-loss-statement { width: 100% !important; }
    .profit-loss-statement button { appearance: none; border: 0; background: transparent; padding: 0; font: inherit; color: inherit; }
    .profit-loss-statement tr { break-inside: avoid; }
    .profit-loss-statement th, .profit-loss-statement td { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  `;
  doc.head.appendChild(printRules);

  const page = doc.createElement('main');
  page.className = 'report-print-page';
  const header = doc.createElement('header');
  header.className = 'report-print-header';
  for (const [className, value] of [
    ['report-print-company', company?.name || company?.companyName || ''],
    ['report-print-address', companyAddress(company)],
    ['report-print-title', title],
    ['report-print-period', periods],
  ]) {
    if (!value) continue;
    const line = doc.createElement('div');
    line.className = className;
    line.textContent = value;
    header.appendChild(line);
  }
  page.appendChild(header);
  const wrapper = doc.createElement('div');
  wrapper.className = 'profit-loss-table-wrapper rounded-lg border ui-border-c bg-[rgb(var(--surface))]';
  wrapper.appendChild(table.cloneNode(true));
  page.appendChild(wrapper);
  doc.body.appendChild(page);

  Promise.all(stylesReady).then(() => doc.fonts?.ready).then(() => {
    if (targetWindow.closed) return;
    targetWindow.focus();
    targetWindow.print?.();
  });
}
