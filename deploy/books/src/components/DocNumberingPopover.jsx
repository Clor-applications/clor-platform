import SeriesSequence from './SeriesSequence';
import SeriesCounter, { counterError } from './SeriesCounter';
import { useState } from 'react';

import Drawer from './ui/Drawer';
import { notify } from './ui/notify';
import { connected, saveSeries } from '../api/locationSeries';
import { formatVoucherNumberPreview, invoiceLengthNote, voucherDateFormats, voucherDigitOptions, getVoucherSeries, voucherSeriesFormatKey } from '../utils/docSettings';

/**
 * The series a document is numbered from, changed on the document itself.
 *
 * Changing a series is a different act from raising the document, but it is
 * nearly always realised *while* raising one — the number that comes up is
 * wrong, or the year has turned over. So it opens over the form rather than
 * navigating away from half-typed work, and the full settings screen is one
 * click further on for anything this panel does not cover.
 *
 * It was written for invoices and lived inside the sales form. Bills are
 * numbered by the same rules, off the same `docSettings.numbering` shape, and
 * were given no way to say so: the bill number was whatever the series had
 * already decided. One panel, told which voucher it is editing.
 */
const DocNumberingPopover = ({
  db,
  setDb,
  currentCompany,
  /* Which series: the key under `docSettings.numbering`, e.g. invoice, bill. */
  voucherKey = 'invoice',
  /* The branch this document belongs to, or '' for the company-wide series. */
  branchId,
  settings,
  title = 'Transaction series',
  /* What the sample line says — "Next invoice will be", "Next bill will be". */
  sampleLabel = 'Next number will be',
  onClose,
  onSaved,
  onOpenFullSettings,
}) => {
  const current = settings && typeof settings === 'object' ? settings : {};
  const selectedSeries = getVoucherSeries(currentCompany, voucherKey, branchId).find((series) => series.id === (current.seriesId || 'default'));
  const companyBranches = (db?.branches || []).filter((branch) => !branch?.companyId || String(branch.companyId) === String(currentCompany?.id || ''));
  const selectedBranch = companyBranches.find((branch) => String(branch.id) === String(branchId || '')) || (!branchId && companyBranches.length === 1 ? companyBranches[0] : null);
  const branchCode = String(selectedBranch?.branchCode || selectedBranch?.code || '').trim();
  const [draft, setDraft] = useState(() => ({
    mode: String(current.mode || 'auto').toLowerCase() === 'manual' ? 'manual' : 'auto',
    name: selectedSeries?.name || 'Default series',
    enabled: current.enabled !== false,
    prefix: String(current.prefix ?? ''),
    suffix: String(current.suffix ?? ''),
    nextNumber: Number(current.nextNumber ?? 1) || 1,
    digits: Number(current.digits ?? 0),
    componentOrder: current.componentOrder,
    dateFormat: String(current.dateFormat || 'none'),
    separator: String(current.separator ?? '-'),
    resetFrequency: String(current.resetFrequency || 'never'),
    includeBranchCode: Boolean(current.includeBranchCode),
    branchCode,
    allowManualOverride: current.allowManualOverride !== false,
  }));

  const set = (patch) => setDraft((p) => ({ ...p, ...patch }));
  /* Several of these can sit on one screen; the ids have to differ. */
  const id = (part) => `${voucherKey}-num-${part}`;

  const save = async () => {
    if (counterError(draft)) return;
    const scoped = String(branchId || '').trim();
    const seriesId = String(current.seriesId || 'default');
    if (!String(draft.name || '').trim()) { notify.error('Enter a series name.'); return; }
    if (getVoucherSeries(currentCompany, voucherKey, branchId).some((series) => series.id !== seriesId && voucherSeriesFormatKey(series) === voucherSeriesFormatKey(draft))) {
      notify.error('Use a different prefix, suffix or format so this series cannot duplicate another.');
      return;
    }
    const patch = {
      mode: draft.mode,
      ...(seriesId !== 'default' ? { name: String(draft.name).trim() } : {}),
      enabled: draft.enabled,
      prefix: draft.prefix,
      suffix: draft.suffix,
      nextNumber: Math.max(1, Number(draft.nextNumber) || 1),
      digits: Math.max(0, Number(draft.digits) || 0),
      componentOrder: draft.componentOrder,
      dateFormat: draft.dateFormat,
      separator: draft.separator,
      resetFrequency: draft.resetFrequency,
      includeBranchCode: Boolean(draft.includeBranchCode),
      branchCode,
      allowManualOverride: Boolean(draft.allowManualOverride),
    };
    try {
      const saved = connected() ? await saveSeries(scoped || selectedBranch?.id, voucherKey, { ...selectedSeries, ...patch, id: seriesId }) : {};
      if (saved.serverId) patch.serverId = saved.serverId;
    } catch (error) { notify.error(error.message); return; }
    setDb((old) => ({
      ...old,
      companies: (old.companies || []).map((c) => {
        if (c.id !== currentCompany.id) return c;
        const baseDoc = c?.docSettings && typeof c.docSettings === 'object' ? c.docSettings : {};
        if (seriesId !== 'default') {
          const existing = Array.isArray(baseDoc.numberingSeries?.[voucherKey]) ? baseDoc.numberingSeries[voucherKey] : [];
          return { ...c, docSettings: { ...baseDoc, numberingSeries: { ...(baseDoc.numberingSeries || {}), [voucherKey]: existing.map((series) => series.id === seriesId ? { ...series, ...patch } : series) } } };
        }
        /* Keep the default series visible in Master Data and in the branch
           currently used by this document. */
        const prevNum = baseDoc?.numbering && typeof baseDoc.numbering === 'object' ? baseDoc.numbering : {};
        const nextDoc = { ...baseDoc, numbering: { ...prevNum, [voucherKey]: { ...(prevNum[voucherKey] || {}), ...patch } } };
        if (scoped && (patch.serverId || baseDoc.numberingByBranch?.[scoped]?.[voucherKey])) {
          const prevByBranch =
            baseDoc?.numberingByBranch && typeof baseDoc.numberingByBranch === 'object' ? baseDoc.numberingByBranch : {};
          const prevBranch =
            prevByBranch?.[scoped] && typeof prevByBranch[scoped] === 'object' ? prevByBranch[scoped] : {};
          return {
            ...c,
            docSettings: {
              ...(patch.serverId || prevBranch[voucherKey]?.locationSpecific ? baseDoc : nextDoc),
              numberingByBranch: {
                ...prevByBranch,
                [scoped]: { ...prevBranch, [voucherKey]: { ...(prevBranch[voucherKey] || {}), ...patch, locationSpecific: true } },
              },
            },
          };
        }
        return { ...c, docSettings: nextDoc };
      }),
    }));
    onSaved?.({ ...patch, branchCode });
    onClose?.();
  };

  const sample = formatVoucherNumberPreview({ ...draft, branchCode });
  const lengthNote = invoiceLengthNote(voucherKey, draft, sample);

  return (
    <Drawer
      open
      onClose={onClose}
      title={title}
      description="Changes apply to this numbering series in Master Data."
      widthClass="w-[min(38rem,94vw)]"
      actions={(
        <>
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={onClose}>Cancel</button>
          <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!!counterError(draft)} onClick={save}>Save</button>
        </>
      )}
    >
      <div className="space-y-4">

        <div>
          <label className="ui-label" htmlFor={id('name')}>Series name</label>
          <input id={id('name')} className="ui-input" value={draft.name} disabled={(current.seriesId || 'default') === 'default'} onChange={(e) => set({ name: e.target.value })} />
        </div>

        <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'rgb(var(--border))' }}>
          <span className="font-medium">Enable Automatic Numbering</span>
          <input
            id={id('mode')}
            type="checkbox"
            className="ui-checkbox"
            checked={draft.enabled && draft.mode !== 'manual'}
            onChange={(e) => set({ enabled: e.target.checked, mode: e.target.checked ? 'auto' : 'manual' })}
          />
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="ui-label" htmlFor={id('prefix')}>Custom text 1</label>
            <input
              id={id('prefix')}
              className="ui-input ui-mono"
              value={draft.prefix}
              onChange={(e) => set({ prefix: e.target.value })}
            />
          </div>
          <div>
            <label className="ui-label" htmlFor={id('suffix')}>Custom text 2</label>
            <input id={id('suffix')} className="ui-input ui-mono" value={draft.suffix} onChange={(e) => set({ suffix: e.target.value })} />
          </div>
<div>
            <label className="ui-label" htmlFor={id('digits')}>Number of Digits</label>
            <select id={id('digits')} className="ui-select w-full" value={draft.digits} onChange={(e) => set({ digits: Number(e.target.value) })}>
              <option value="0">No padding</option>
              {voucherDigitOptions.map((number) => <option key={number} value={number}>{number}</option>)}
            </select>
          </div>
          <div>
            <label className="ui-label" htmlFor={id('next')}>Starting Number</label>
            <SeriesCounter id={id('next')} className="ui-input ui-mono" settings={draft} patch={set} />
          </div>
          <div>
            <label className="ui-label" htmlFor={id('date-format')}>Date Format</label>
            <select id={id('date-format')} className="ui-select w-full" value={draft.dateFormat} onChange={(e) => set({ dateFormat: e.target.value })}>
              {voucherDateFormats.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div>
            <label className="ui-label" htmlFor={id('reset')}>Reset Frequency</label>
            <select id={id('reset')} className="ui-select w-full" value={draft.resetFrequency} onChange={(e) => set({ resetFrequency: e.target.value })}>
              <option value="never">Never</option><option value="yearly">Yearly</option><option value="financial-year">Financial year</option><option value="monthly">Monthly</option>
            </select>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="ui-checkbox" checked={draft.includeBranchCode} onChange={(e) => set({ includeBranchCode: e.target.checked })} />Include Location Code</label>
          <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="ui-checkbox" checked={draft.allowManualOverride} onChange={(e) => set({ allowManualOverride: e.target.checked })} />Allow Manual Override</label>
        </div>

        <SeriesSequence settings={draft} patch={set} />
        <div className="rounded-lg px-3 py-2" style={{ background: 'rgb(var(--surface-sunken))' }}>
          <div className="ui-caption">{sampleLabel}</div>
          <div className="ui-mono text-sm font-medium">{sample}</div>{lengthNote && <p role="status" className="mt-1 text-xs text-[var(--warn)]">{lengthNote}</p>}
        </div>

        <div className="flex items-center justify-between gap-2 border-t pt-4" style={{ borderColor: 'rgb(var(--border))' }}>
          {typeof onOpenFullSettings === 'function' ? (
            <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={onOpenFullSettings}>
              Open Master Data numbering
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
        </div>
      </div>
    </Drawer>
  );
};

export default DocNumberingPopover;
