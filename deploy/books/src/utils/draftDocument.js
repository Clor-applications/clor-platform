export const isDraftDocument = doc => String(doc?.status ?? '').trim().toLowerCase() === 'draft';

export const documentTitle = (doc, title) => isDraftDocument(doc) ? `DRAFT ${title.toUpperCase()}` : title;
