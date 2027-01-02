export const validMobile = value => /^[0-9]{10}$/.test(value);

// Only normalize existing records for lookup and editing. New input is strict.
export function mobileKey(value) {
  const saved = String(value ?? '').trim();
  if (!/^\+?[\d ()-]+$/.test(saved)) return '';
  const n = saved.replace(/\D/g, '');
  return /^(?:91|0)\d{10}$/.test(n) ? n.slice(-10) : n;
}

// Match the API's email syntax and reject malformed domain labels.
export function validEmail(value) {
  const email = String(value ?? '').trim();
  return email.length <= 200 &&
    /^(?!\.)(?!.*\.\.)[A-Z0-9_'+.-]*[A-Z0-9_+-]@(?:[A-Z0-9][A-Z0-9-]*\.)+[A-Z]{2,}$/i.test(email) &&
    email.split('@')[1].split('.').every(label => label.length <= 63 && !label.endsWith('-'));
}
