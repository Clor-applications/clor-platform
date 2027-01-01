import { getAccessToken } from './accessToken';
import { useEffect, useState } from 'react';
import { apiFetch } from './http';
import { notify } from '../components/ui/notify';

export const types = {
  invoice: 'INVOICE', bill: 'BILL', expense: 'EXPENSE', receipt: 'RECEIPT', payment: 'PAYMENT',
  estimate: 'ESTIMATE', purchaseOrder: 'PURCHASE_ORDER', salesOrder: 'SALES_ORDER',
  creditNote: 'CREDIT_NOTE', debitNote: 'DEBIT_NOTE', deliveryChallan: 'DELIVERY_CHALLAN',
  journalEntry: 'JOURNAL', pos: 'POS', branchTransfer: 'TRANSFER', warehouseTransfer: 'WAREHOUSE_TRANSFER',
  stockAdjustment: 'STOCK_ADJUSTMENT', inventoryJournal: 'INVENTORY_JOURNAL',
};

const org = () => localStorage.getItem('activeOrgId');
export const connected = () => org() && getAccessToken();
const path = () => '/orgs/' + encodeURIComponent(org()) + '/location-series';
export const locationOptions = branchId => branchId ? {
  headers: { 'x-branch-id': String(branchId) }, skipWarehouseHeader: true,
} : {};

export function numberRequest(settings, value, automatic, branchId) {
  return {
    branchId: branchId || undefined,
    ...(automatic && settings?.mode !== 'manual' && settings?.enabled !== false
      ? { number: undefined, seriesId: settings?.serverId }
      : { number: value || undefined }),
  };
}

export async function saveSeries(branchId, key, item) {
  if (!connected()) return item;
  if (!branchId) throw new Error('Select a location before saving numbering.');
  const { series } = await apiFetch(path() + '/' + key, {
    method: 'PUT', ...locationOptions(branchId), body: { ...item, branchId, digits: Number(item.digits || 0),
      nextNumber: Number(item.nextNumber || 1), serverId: item.id === 'default' ? undefined : item.serverId },
  });
  return { ...item, serverId: series.id, branchId };
}

export function mergeLocationSeries(base, branchId, rows) {
  const local = { ...base.numberingByBranch?.[branchId] };
  const extra = { ...base.numberingSeries };
  for (const [key, type] of Object.entries(types)) {
    const matches = rows.filter(r => r.docType === type && r.branchId && String(r.branchId) === String(branchId));
    if (!matches.length) continue;
    const primary = matches.find(r => r.isDefault);
    const saved = (extra[key] || []).filter(item => !item.serverId || String(item.branchId) !== String(branchId));
    for (const row of matches) {
      if (row !== primary && row.isDefault) continue;
      const format = row.formatJson ? JSON.parse(row.formatJson) : {
        prefix: row.previewPrefix, suffix: row.suffix, digits: row.padding, allowManualOverride: row.allowManual,
        mode: 'auto', enabled: true, dateFormat: 'none', separator: '-', resetFrequency: 'never',
      };
      const item = { ...format, serverId: row.id, branchId, nextNumber: row.nextNumber,
        isActive: row.isActive, name: row.name, locationSpecific: true };
      if (row === primary) local[key] = { ...item, id: 'default' };
      else {
        const old = extra[key]?.find(x => x.serverId === row.id && String(x.branchId) === String(branchId));
        saved.push({ ...item, id: old?.id || row.id });
      }
    }
    extra[key] = saved;
  }
  return { ...base, numberingByBranch: { ...base.numberingByBranch, [branchId]: local }, numberingSeries: extra };
}

export function useLocationSeries(companyId, setDb, branchId, key) {
  useEffect(() => {
    if (!connected() || !companyId || !setDb || !branchId) return;
    const account = org();
    let active = true;
    apiFetch(path() + (key ? '?type=' + types[key] : ''), locationOptions(branchId))
      .then(({ series }) => {
        if (!active || account !== org() || !series?.length) return;
        setDb(db => ({ ...db, companies: db.companies.map(company => company.id === companyId
          ? { ...company, docSettings: mergeLocationSeries(company.docSettings || {}, branchId, series) }
          : company) }));
      })
      .catch(error => { if (active) notify.error(error.message || 'Could not load transaction series.'); });
    return () => { active = false; };
  }, [companyId, setDb, branchId, key]);
}

export async function claimStockNumbers(key, branchId, date, settings, requestId, taken, count = 1, manual) {
  const result = await apiFetch(path() + '/' + types[key] + '/claim', {
    method: 'POST', ...locationOptions(branchId),
    body: { date, requestId, count, seriesId: settings?.serverId, taken, manual },
  });
  if (result?.numbers?.length !== count) throw new Error('Could not allocate inventory numbers.');
  return result.numbers;
}

// Reset only on a change of scope or preview. Preserve edits during ordinary renders.
export function useGeneratedNumber(setForm, branchId, generated, editing = false) {
  const key = JSON.stringify([branchId, generated, Boolean(editing)]);
  const [previous, setPrevious] = useState(key);
  if (previous !== key) {
    setPrevious(key);
    if (!editing) setForm(old => ({ ...old, number: generated }));
  }
}
