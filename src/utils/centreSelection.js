export const centreGroup = (kind, id, source = 'HEADER') => ({
  kind, mode: 'percentage', allocations: [{ dimensionId: id, percentage: 100 }], source,
});

export function setDocumentCentre(document, kind, id) {
  const dimensions = (document.dimensions || []).filter((group) => group.kind !== kind);
  if (id) dimensions.push(centreGroup(kind, id));
  return { ...document, dimensions, items: document.items.map((item) => {
    const groups = (item.dimensions || []).filter((group) => group.kind !== kind);
    const manual = (item.dimensions || []).find((group) => group.kind === kind && group.source === 'MANUAL');
    if (manual) groups.push(manual);
    else if (id) groups.push(centreGroup(kind, id));
    return { ...item, dimensions: groups };
  }) };
}

export function setDocumentLineCentre(document, kind, index, id) {
  const header = (document.dimensions || []).find((group) => group.kind === kind);
  return { ...document, items: document.items.map((item, rowIndex) => {
    if (rowIndex !== index) return item;
    const dimensions = (item.dimensions || []).filter((group) => group.kind !== kind);
    if (id) dimensions.push(centreGroup(kind, id, 'MANUAL'));
    else if (header) dimensions.push(header);
    return { ...item, dimensions };
  }) };
}
