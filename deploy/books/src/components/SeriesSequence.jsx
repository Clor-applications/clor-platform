import { seriesOrder } from '../utils/docSettings';

export default function SeriesSequence({ settings, patch }) {
  const order = seriesOrder(settings);
  const labels = {
    prefix: settings.prefix && 'Custom text 1',
    document: settings.includeDocumentTypeCode && 'Document code',
    date: settings.dateFormat && settings.dateFormat !== 'none' && settings.dateFormat,
    branch: settings.includeBranchCode && 'Location code',
    location: settings.includeLocationCode && 'Location',
    number: 'Number', suffix: settings.suffix && 'Custom text 2',
  };
  if (labels.date) labels.date = ['fy', 'fycompact'].includes(settings.dateFormat) ? 'Financial year' : 'Date';
  const active = order.filter(key => labels[key]);
  if (active.length < 2) return null;
  function move(key, adjacent) {
    const next = [...order];
    const a = next.indexOf(key);
    const b = next.indexOf(adjacent);
    [next[a], next[b]] = [next[b], next[a]];
    patch({ componentOrder: next });
  }
  return <div>
    <div className="rounded-md bg-[rgb(var(--heading-bg))] px-2 py-1 font-medium">Number sequence</div>
    <ol className="mt-1 px-2">
      {active.map((key, index) => <li key={key} className="flex items-center gap-2 py-0.5">
        <span className="ui-muted">{index + 1}</span>
        <span className="flex-1">{labels[key]}</span>
        {[-1, 1].map(step => <button key={step} type="button" className="ui-btn ui-btn-sm"
          aria-label={`Move ${labels[key]} ${step < 0 ? 'up' : 'down'}`}
          disabled={!active[index + step]} onClick={() => move(key, active[index + step])}>
          {step < 0 ? '↑' : '↓'}
        </button>)}
      </li>)}
    </ol>
  </div>;
}
