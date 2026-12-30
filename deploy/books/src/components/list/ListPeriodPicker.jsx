import { useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import Popover from '../ui/Popover';
import { formatDateIn } from '../../utils/dates';

export default function ListPeriodPicker({ period, from, to, onApply, company, options }) {
 const anchor = useRef(null);
 const labelId = useId();
 const [draft, setDraft] = useState(null);
 const close = () => setDraft(null);
 const label = period === 'custom' ? `${formatDateIn(from, company)} – ${formatDateIn(to, company)}` : options[period];

 return <div>
  <button ref={anchor} type="button" className="ui-btn ui-btn-secondary ui-btn-sm whitespace-nowrap" aria-label="Period" aria-haspopup="dialog" aria-expanded={!!draft}
   onClick={() => draft ? close() : setDraft({ period, from, to })}>
   <span>Period</span><span className="ui-muted">{label}</span><ChevronDown size={14}/>
  </button>
  {draft && <Popover anchorRef={anchor} onClose={close} minWidth={300} labelledBy={labelId}>
   <div className="space-y-3 p-3">
    <label id={labelId} className="ui-label block">Period selection
     <select className="ui-select mt-1 w-full" value={draft.period} onChange={event => {
      const nextPeriod = event.target.value;
      if (nextPeriod === 'custom') setDraft({ ...draft, period: nextPeriod });
      else { onApply(nextPeriod); close(); }
     }}>
      {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
     </select>
    </label>
    {draft.period === 'custom' && <>
     <div className="grid grid-cols-2 gap-2">
      <label className="ui-label">From date<input type="date" className="ui-input mt-1 w-full" value={draft.from} max={draft.to || undefined} onChange={event => setDraft({ ...draft, from: event.target.value })}/></label>
      <label className="ui-label">To date<input type="date" className="ui-input mt-1 w-full" value={draft.to} min={draft.from || undefined} onChange={event => setDraft({ ...draft, to: event.target.value })}/></label>
     </div>
     <div className="flex justify-end gap-2">
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={close}>Cancel</button>
      <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!draft.from || !draft.to || draft.from > draft.to}
       onClick={() => { onApply('custom', draft.from, draft.to); close(); }}>Apply</button>
     </div>
    </>}
   </div>
  </Popover>}
 </div>;
}
