const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function numericValue(text) {
  const digits = text.replace(/[₹$£€,%\s]/g, '');
  return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(digits) ? Number(digits) : NaN;
}

// Only compare amounts numerically. Stripping all letters treated every name
// as zero and reordered invoice identifiers by the digits alone.
export function compareValues(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  const x = numericValue(left);
  const y = numericValue(right);
  if (Number.isFinite(x) && Number.isFinite(y)) return x - y;
  return collator.compare(left, right);
}
