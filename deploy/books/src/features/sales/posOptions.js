import { mobileKey, validMobile } from '../../utils/contactValidation';
import { apiFetch } from '../../api/http';
import { formatDateIn } from '../../utils/dates';
import { partyMobile } from '../../utils/contacts';
import { formatMoney, getDecimalPlaces, fractionDigits } from '../../utils/money';

// Never hide paise that the customer is actually charged, even with a whole-rupee display.
export const formatPosMoney = (value, company) => formatMoney(value, company, {
  decimals: Math.max(getDecimalPlaces(company), Math.min(2, fractionDigits(value))),
});

export const defaults = {
  walkInCustomer: 'Walk-in Customer', requireMobile: false, requireName: false,
  showSoldOut: true, showStock: true, showCode: true, showPhotos: true,
  showBarcode: false, showGst: false, showMrp: false, cardSize: 'Standard',
  rewards: false, points: 1, spend: 100, autoPrint: true, copies: 1,
  printSize: '80mm Thermal', footer: 'Thank you!', printMobile: false,
  fields: [],
};

export function posApi(path, body, method = 'PUT', branchId) {
  const org = localStorage.getItem('activeOrgId');
  if (!org) throw new Error('Select a company first.');
  return apiFetch('/orgs/' + encodeURIComponent(org) + '/pos/' + path,
    { skipWarehouseHeader: true, headers: branchId ? { 'x-branch-id': branchId } : {}, ...(body ? { method, body } : {}) });
}

export const photoKey = item => item.backendItemId ? 'id:' + item.backendItemId :
  item.code ? 'code:' + item.code : 'local:' + item.id;

export { mobileKey, validMobile };

export function matchingCustomers(customers, value) {
  if (!validMobile(value)) return [];
  return customers.filter(c => [partyMobile(c), c.phone, ...(c.contacts || []).map(a => a.mobile)]
    .some(phone => mobileKey(phone) === mobileKey(value)));
}

export function makeThumbnail(file) {
  return new Promise((resolve, reject) => {
    if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 5242880) {
      reject(new Error('Choose a PNG, JPG or WebP image up to 5 MB.'));
      return;
    }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Cannot read this image.')); };
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const ratio = Math.min(1, 256 / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * ratio));
        canvas.height = Math.max(1, Math.round(img.height * ratio));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      } catch (e) { reject(e); }
      finally { URL.revokeObjectURL(url); }
    };
    img.src = url;
  });
}

// Use text nodes for all customer, item and custom field values on printed copies.
export function printPos(record, company, settings) {
  const paper = settings.printSize.split(' ')[0];
  const w = window.open('', '_blank', 'width=560,height=700');
  if (!w) return false;
  const doc = w.document;
  doc.title = record.number;
  const css = doc.createElement('style');
  const width = paper === 'A4' ? '186mm' : paper === '58mm' ? '48mm' : '70mm';
  css.textContent = '@page{margin:4mm;' + (paper === 'A4' ? 'size:A4;' : '') +
    '}body{margin:0 auto;width:' + width + ';font:12px/1.5 monospace;overflow-wrap:anywhere}' +
    'article+article{break-before:page}h2{font-size:15px;margin:0}hr{border:0;border-top:1px dashed}';
  doc.head.append(css);
  const money = v => formatPosMoney(v, company);
  for (let copy = 0; copy < settings.copies; copy++) {
    const page = doc.createElement('article');
    doc.body.append(page);
    const line = (text, tag = 'div') => {
      const el = doc.createElement(tag);
      el.textContent = text;
      page.append(el);
    };
    line(company.name, 'h2');
    if (company.gstin) line('GSTIN ' + company.gstin);
    line(record.number + ' · ' + formatDateIn(record.date, company));
    line(record.customerName);
    if (settings.printMobile && record.customerMobile) line(record.customerMobile);
    if (record.customerGstin) line('Customer GSTIN ' + record.customerGstin);
    for (const field of record.posFields || []) line(field.label + ' · ' + field.value);
    line('', 'hr');
    for (const row of record.items || []) {
      line(row.description || row.name);
      line(row.quantity + ' × ' + money(row.rate) + ' = ' + money(row.lineTotal));
    }
    line('', 'hr');
    line('Subtotal ' + money(record.subtotal));
    line('GST ' + money(record.gstTotal));
    line('Total ' + money(record.total), 'h2');
    line('Paid by ' + (record.paymentOptionName || record.tender));
    if (record.rewardPoints) line('Points earned +' + record.rewardPoints);
    if (settings.footer) line(settings.footer);
  }
  w.focus();
  w.print();
  return true;
}
