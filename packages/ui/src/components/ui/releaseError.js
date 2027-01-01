export const isStaleRelease = (error) =>
  /dynamically imported module|Importing a module script failed/i.test(String(error?.message || error || ''));
