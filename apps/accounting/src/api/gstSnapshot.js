const sources = ['invoices', 'originals', 'creditNotes', 'bills', 'expenses', 'debitNotes', 'items', 'customers', 'vendors', 'journalEntries', 'payments'];

// This data is consumed immediately, never merged into the offline cache.
export async function filingData(apiFetch, company, gstin, portalPeriod, kind) {
  const orgId = company?.profile?.backendCompanyId;
  const scope = () => JSON.stringify(['activeOrgId', 'activeBranchId', 'branchId', 'accountId'].map(k => localStorage.getItem(k)));
  const start = scope();
  if (!orgId || orgId !== localStorage.getItem('activeOrgId')) throw new Error('Select the company again before exporting.');
  const period = portalPeriod.slice(2) + '-' + portalPeriod.slice(0, 2);
  const query = new URLSearchParams({ gstin, period, kind });
  const snapshot = await apiFetch('/orgs/' + encodeURIComponent(orgId) + '/gst/export-snapshot?' + query, { skipWarehouseHeader: true });
  if (scope() !== start || snapshot?.orgId !== orgId || snapshot.gstin !== gstin || snapshot.kind !== kind || snapshot.period !== period) {
    throw new Error('The GST export scope changed. Refresh the report and try again.');
  }
  if (snapshot.complete !== true || sources.some(key => !Array.isArray(snapshot.data?.[key]) || snapshot.counts?.[key] !== snapshot.data[key].length)) {
    throw new Error('Incomplete GST data. No file was downloaded.');
  }
  return snapshot.data;
}

// The workbook follows the same classifications and rounding as the portal JSON.
export function gstr3bSheet({ sup_details: supplies, inter_sup: interstate, itc_elg: credit }) {
  const rows = [];
  const add = (section, detail, values) => rows.push({ section, detail, ...values });
  for (const [key, name] of Object.entries({
    osup_det: 'Taxable outward supplies', osup_zero: 'Zero-rated outward supplies',
    osup_nil_exmp: 'Nil-rated and exempt supplies', isup_rev: 'Inward reverse charge', osup_nongst: 'Non-GST outward supplies',
  })) add('3.1', name, supplies[key]);
  for (const [key, name] of Object.entries({ unreg_details: 'Unregistered', comp_details: 'Composition', uin_details: 'UIN' })) {
    for (const row of interstate[key]) add('3.2', name + ' / ' + row.pos, row);
  }
  const names = { IMPG: 'Imported goods', IMPS: 'Imported services', ISRC: 'Reverse charge', ISD: 'Distributor', RUL: 'Rule-based', OTH: 'Other' };
  for (const row of credit.itc_avl) add('4A', names[row.ty] || row.ty, row);
  for (const row of credit.itc_rev) add('4B', names[row.ty] || row.ty, row);
  add('4C', 'Net input tax credit', credit.itc_net);
  for (const row of credit.itc_inelg) add('4D', names[row.ty] || row.ty, row);
  return {
    rows,
    columns: [
      { key: 'section', label: 'Table' }, { key: 'detail', label: 'Description' },
      ...Object.entries({ txval: 'Taxable value', iamt: 'IGST', camt: 'CGST', samt: 'SGST / UTGST', csamt: 'Cess' })
        .map(([key, label]) => ({ key, label, type: 'number', align: 'right' })),
    ],
  };
}
