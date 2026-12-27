// A conflict can mean another staff member already attached the same item.
export function needsLinkCheck(error) {
  return !error?.status || error.status >= 500 || [408, 409].includes(error.status);
}
