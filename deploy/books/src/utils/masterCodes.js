export const nextNumericCode = (rows, start, end) => {
  const used = new Set(
    (Array.isArray(rows) ? rows : [])
      .map((row) => String(row?.code || '').trim())
      .filter((code) => /^\d+$/.test(code)),
  );
  for (let value = start; value <= end; value += 1) {
    const code = String(value);
    if (!used.has(code.toUpperCase())) return code;
  }
  return '';
};

export const nextCustomerCode = (rows) => nextNumericCode(rows, 200000, 599999);
export const nextVendorCode = (rows) => nextNumericCode(rows, 600000, 999999);
export const isValidCustomerCode = (value) => /^[2-5]\d{5}$/.test(String(value || '').trim());

const PARTY_CODE_COMPONENTS = ['prefix', 'sequence', 'suffix'];

const componentOrder = (order) => {
  const parts = Array.isArray(order) ? order.filter(part => PARTY_CODE_COMPONENTS.includes(part)) : [];
  return parts.length === PARTY_CODE_COMPONENTS.length && new Set(parts).size === parts.length
    ? parts : PARTY_CODE_COMPONENTS;
};

export const partyCodeFormat = (company, kind, settings) => {
  const saved = { ...company?.profile?.partyCodeSettings?.[kind], ...settings };
  return {
    prefix: saved.prefix ?? (kind === 'ledger' ? 'LED' : kind === 'vendor' ? 'VEND' : 'CUST'),
    suffix: saved.suffix ?? '',
    separator: saved.separator ?? '-',
    digits: saved.digits ?? 5,
    nextNumber: saved.nextNumber ?? 1,
    mode: saved.mode ?? 'automatic',
    componentOrder: componentOrder(saved.componentOrder),
  };
};

export const formatPartyCode = (format, number) => {
  const values = {
    prefix: format.prefix,
    sequence: String(number).padStart(Number(format.digits) || 1, '0'),
    suffix: format.suffix,
  };
  return componentOrder(format.componentOrder).map(part => values[part]).filter(Boolean).join(format.separator ?? '-');
};

export const nextPartyCode = (rows, company, kind, format = partyCodeFormat(company, kind)) => {
  const { nextNumber } = format;
  const used = new Set((rows || []).filter((row) => String(row.companyId) === String(company?.id)).map((row) => String(row.code || '').trim().toUpperCase()));
  for (let number = Number(nextNumber) || 1; number <= 9999999999; number += 1) {
    const code = formatPartyCode(format, number);
    if (!used.has(code)) return code;
  }
  return '';
};

export const isValidPartyCode = (value) => /^[A-Za-z0-9_/-]+$/.test(String(value || '').trim()) && (String(value || '').match(/\d/g) || []).length <= 10;
