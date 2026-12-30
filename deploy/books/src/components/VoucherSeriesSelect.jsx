import { useLocationSeries } from '../api/locationSeries';
import { getActiveVoucherSeries, selectVoucherSeries, getNumberingDocuments, getNumberingVoucherDef, getVoucherSeries, nextFreeVoucherNumber } from '../utils/docSettings';

export default function VoucherSeriesSelect({ db, setDb, currentCompany, voucherKey, branchId = null, onNumberChange, onSelect, className = '' }) {
  useLocationSeries(currentCompany?.id, setDb, branchId, voucherKey);
  if (!db || !setDb || !currentCompany || !voucherKey) return null;
  const choices = getVoucherSeries(currentCompany, voucherKey, branchId).filter((series) => series.isActive);
  if (!choices.length) return null;
  const activeId = getActiveVoucherSeries(currentCompany, voucherKey, branchId).id;
  const selectedId = choices.some((series) => series.id === activeId) ? activeId : choices[0].id;
  const choose = (seriesId) => {
    const company = selectVoucherSeries(currentCompany, voucherKey, seriesId, branchId);
    const takenNumbers = getNumberingDocuments(db, currentCompany.id, voucherKey).map((document) => String(document.number || '').trim());
    const nextNumber = nextFreeVoucherNumber({ db, company, voucherKey, branchId, takenNumbers });
    setDb((old) => ({ ...old, companies: old.companies.map((item) => item.id === currentCompany.id ? selectVoucherSeries(item, voucherKey, seriesId, branchId) : item) }));
    onNumberChange?.(nextNumber);
    onSelect?.(seriesId);
  };
  return <label className={`flex min-w-0 items-center gap-2 text-xs font-medium ${className}`}><span className="shrink-0">Series</span><select className="ui-select ui-ctl-compact w-40 max-w-[32vw]" aria-label={`${getNumberingVoucherDef(voucherKey)?.label || 'Document'} number series`} value={selectedId} onChange={(event) => choose(event.target.value)}>{choices.map((series) => <option key={series.id} value={series.id}>{series.name}</option>)}</select></label>;
}
