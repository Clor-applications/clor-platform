// A newly created company's link carries its public code. Its product host must
// restore the API cookie even if a different account once used this browser.
export function prepareSignupArrival(location, history, storage) {
  const query = new URLSearchParams(location.search);
  if (query.get('signup') !== 'complete' || !/^\/o\/[A-Za-z0-9-]+\/$/.test(location.pathname)) return;
  if (!/^(books|accounting|payroll|attendance|people)\./.test(location.hostname)) return;
  for (const key of ['token', 'activeOrgId', 'activeBranchId', 'branchId', 'activeWarehouseId', 'accountId', 'userEmail']) {
    storage.removeItem(key);
  }
  query.delete('signup');
  history.replaceState(history.state, '', location.pathname + (query.size ? `?${query}` : '') + location.hash);
}
