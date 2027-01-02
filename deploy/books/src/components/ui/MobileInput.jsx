import { validMobile } from '../../utils/contactValidation';
import { notify } from './notify';

export function MobileInput({ value, onChange, ...props }) {
  return (
    <input {...props} type="tel" autoComplete="tel-national" inputMode="numeric"
      minLength={10} maxLength={10} pattern="[0-9]{10}" title="Enter exactly 10 digits."
      aria-invalid={!!value && !validMobile(value)} value={value}
      onChange={event => {
        if (/^[0-9]{0,10}$/.test(event.target.value)) onChange(event);
      }}
      onPaste={event => {
        // Browsers otherwise silently truncate a pasted number before onChange.
        const { selectionStart, selectionEnd } = event.currentTarget;
        const pasted = event.clipboardData.getData('text');
        const next = value.slice(0, selectionStart) + pasted + value.slice(selectionEnd);
        if (!/^[0-9]{0,10}$/.test(next)) {
          event.preventDefault();
          notify.error('Enter 10 digits without a country code or spaces.');
        }
      }} />
  );
}
