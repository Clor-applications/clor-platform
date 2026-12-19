// Standalone Books uses local item numbers in the editor and server IDs on the wire.
// Callers supply the current company's catalogue. Free-text lines have no item ID.
export function serverLines(lines, catalogue) {
  const ids = new Map(catalogue.filter((item) => item.backendItemId)
    .map((item) => [String(item.id), item.backendItemId]));
  return (lines || []).map((line) => {
    const id = line.itemId && ids.get(String(line.itemId));
    return id ? { ...line, itemId: id } : line;
  });
}

export function localDocuments(documents, catalogue) {
  const ids = new Map(catalogue.filter((item) => item.backendItemId)
    .map((item) => [String(item.backendItemId), item.id]));
  return documents.map((doc) => ({
    ...doc,
    items: doc.items.map((line) => {
      const id = line.itemId && ids.get(String(line.itemId));
      return id ? { ...line, itemId: id } : line;
    }),
  }));
}
