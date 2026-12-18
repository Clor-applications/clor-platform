export function visibleColumns(columns, prefs) {
  const order = prefs?.order?.length ? prefs.order : columns.map((c) => c.key);
  const hidden = new Set(prefs?.hidden || []);
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const ordered = [...order.filter((k) => byKey.has(k)), ...columns.map((c) => c.key).filter((k) => !order.includes(k))];
  return ordered.map((k) => byKey.get(k)).filter((c) => c.always || !hidden.has(c.key));
}
