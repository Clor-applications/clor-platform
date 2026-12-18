const reportLocationKeys = ['booksReport', 'booksReportCompany', 'booksReportCategory', 'booksReportSearch'];

export function isBooksReportLocation() {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('booksReport');
}

export function clearBooksReportLocation() {
  if (!isBooksReportLocation()) return;
  const url = new URL(window.location.href);
  reportLocationKeys.forEach((key) => url.searchParams.delete(key));
  window.history.replaceState(window.history.state, '', url);
}
