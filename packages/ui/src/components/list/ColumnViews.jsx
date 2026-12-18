import './booksRegisters.css';
import React from 'react';
import ListViews from './ListViews';

// Save only the status and sort order chosen by the user. Customer names,
// amount ranges, dates, searches and individual cell filters stay on the page.
export default function ColumnViews({ scope, tabs, status, onStatus, filters, namespace = 'books', labels = {} }) {
  const orders = [['', 'Default order']];
  for (const key of filters.sortKeys()) {
    const label = labels[key] || key.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
    orders.push([key + ':asc', label + ' ↑'], [key + ':desc', label + ' ↓']);
  }
  const sort = filters.sort;
  const order = sort ? `${sort.key}:${sort.dir}` : '';
  function setOrder(value) {
    const [key, dir] = value.split(':');
    filters.setSort(key ? { key, dir } : null);
  }
  return (
    <ListViews scope={`${namespace}.${scope}`}
      fields={{ status: tabs.map(t => [t.value, t.label]), order: orders }}
      value={{ status, order }}
      controls={namespace !== 'books' && (
        <label className="grid gap-1 text-sm">Sort by
          <select className="ui-select w-full" value={order} onChange={event => setOrder(event.target.value)}>
            {orders.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      )}
      help="Saves status and sort order in this tab. Other filters stay as they are."
      onApply={view => {
        setOrder(view.order);
        onStatus(view.status);
      }} />
  );
}
