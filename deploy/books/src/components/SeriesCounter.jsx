export function counterError(settings) {
  const { digits, nextNumber } = settings || {};
  if (digits > 0 && String(nextNumber).length > digits) return 'Enter at most ' + digits + ' digits.';
  if (!/^\d+$/.test(String(nextNumber)) || Number(nextNumber) < 1) return 'Enter a positive whole number.';
  if (Number(nextNumber) > 2147483646) return 'The maximum starting number is 2147483646.';
  return '';
}

export default function SeriesCounter({ settings, patch, ...props }) {
  const error = counterError(settings);
  const { digits, nextNumber } = settings;
  function change(event) {
    const value = event.target.value;
    if (!/^\d*$/.test(value)) return;
    if (digits > 0 && value.length > digits && value.length >= String(nextNumber).length) return;
    patch({ nextNumber: value });
  }
  return <>
    <input {...props} className={props.className || "ui-input"} type="text" inputMode="numeric" value={nextNumber ?? ''} onChange={change} aria-invalid={!!error} />
    {error && <small role="alert" className="text-[var(--neg)]">{error}</small>}
  </>;
}
