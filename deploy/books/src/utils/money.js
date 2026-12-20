export const round2 = (n) => {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
};

const activeSettingsKey = () => {
  if (typeof localStorage === 'undefined') return '';
  const orgId = String(localStorage.getItem('activeOrgId') || '').trim();
  return orgId ? `companyDisplaySettings:${orgId}` : '';
};

let cachedDisplayKey = '';
let cachedDisplayRaw = '';
let cachedDisplayValue = {};

export const rememberCompanyDisplaySettings = (company) => {
  const key = activeSettingsKey();
  if (!key || !company) return;
  const settings = company?.profile?.companySettings || {};
  localStorage.setItem(key, JSON.stringify({
    baseCurrency: settings.baseCurrency || company.currency || 'INR',
    numberFormat: settings.numberFormat || '12,34,567.89',
    dateFormat: settings.dateFormat || 'DD-MM-YYYY',
    decimalPlaces: settings.decimalPlaces ?? 2,
  }));
};

export const getCompanyDisplaySettings = (company) => {
  if (company) return company?.profile?.companySettings || company || {};
  try {
    const key = activeSettingsKey();
    if (!key) return {};
    const raw = localStorage.getItem(key) || '{}';
    if (key !== cachedDisplayKey || raw !== cachedDisplayRaw) {
      cachedDisplayKey = key;
      cachedDisplayRaw = raw;
      cachedDisplayValue = JSON.parse(raw);
    }
    return cachedDisplayValue;
  } catch { return {}; }
};

export const getCurrencyCode = (company) => String(
  getCompanyDisplaySettings(company).baseCurrency || company?.currency || company?.baseCurrency || 'INR'
).toUpperCase();

export const getDecimalPlaces = (company) => {
  const value = Number(getCompanyDisplaySettings(company).decimalPlaces ?? 2);
  return Number.isInteger(value) && value >= 0 && value <= 4 ? value : 2;
};

export const getNumberLocale = (company) => ({
  '12,34,567.89': 'en-IN',
  '1,234,567.89': 'en-US',
  '1.234.567,89': 'de-DE',
})[getCompanyDisplaySettings(company).numberFormat] || 'en-IN';

/** Company grouping and decimal precision for non-currency quantities and figures. */
export const formatNumber = (amount, company, options = {}) => {
  const value = Number(amount);
  if (!Number.isFinite(value)) return '0';
  const maximumFractionDigits = options.maximumFractionDigits ?? getDecimalPlaces(company);
  return new Intl.NumberFormat(getNumberLocale(company), {
    minimumFractionDigits: options.minimumFractionDigits ?? 0,
    maximumFractionDigits,
  }).format(value);
};

export const fractionDigits = (value) => {
  const [mantissa, exponent = 0] = String(value ?? '').toLowerCase().split('e');
  const decimals = mantissa.split('.')[1]?.length || 0;
  return Math.min(20, Math.max(0, decimals - Number(exponent)));
};

export const formatMoney = (amount, company, { decimals = getDecimalPlaces(company) } = {}) => {
  const value = Number(amount);
  const safe = Number.isFinite(value) ? value : 0;
  const currency = getCurrencyCode(company);

  try {
    return new Intl.NumberFormat(getNumberLocale(company), {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toFixed(decimals)}`;
  }
};

/**
 * Compact money for KPI figures: ₹13.3L, ₹1.34Cr.
 *
 * A dashboard number is read at a glance, and eleven digits at 42px is a
 * number nobody reads — it is a number they measure. Indian units (lakh,
 * crore) rather than M/B, because that is how the figure gets said out loud
 * by the people using this. The exact amount stays available in the tables and
 * in the tooltip, so precision is never lost, only deferred.
 */
export const formatMoneyCompact = (amount, company) => {
  const value = Number(amount);
  const safe = Number.isFinite(value) ? value : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);

  const symbol = (() => {
    try {
      return (
        new Intl.NumberFormat(getNumberLocale(company), { style: 'currency', currency: getCurrencyCode(company) })
          .formatToParts(0)
          .find((p) => p.type === 'currency')?.value || '₹'
      );
    } catch {
      return '₹';
    }
  })();

  // Trim a trailing ".0" so 13.0L reads as 13L.
  const trim = (n, dp) => String(Number(n.toFixed(dp))).replace(/\.0$/, '');

  if (abs >= 1e7) return `${sign}${symbol}${trim(abs / 1e7, 2)}Cr`;
  if (abs >= 1e5) return `${sign}${symbol}${trim(abs / 1e5, 2)}L`;
  if (abs >= 1000) return `${sign}${symbol}${trim(abs / 1000, 1)}K`;
  return `${sign}${symbol}${trim(abs, 0)}`;
};

/**
 * Indian numbering, because "One Lakh Twenty One Thousand" is what a customer
 * here reads back to check the figure — "One Hundred Twenty One Thousand" is
 * the same number written for somebody else.
 */
const WORD_ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
  'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const WORD_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const wordsUnder100 = (n) => (n < 20 ? WORD_ONES[n] : `${WORD_TENS[Math.floor(n / 10)]}${n % 10 ? ` ${WORD_ONES[n % 10]}` : ''}`);
const wordsUnder1000 = (n) =>
  `${n > 99 ? `${WORD_ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${wordsUnder100(n % 100)}`;

export const amountInWordsInr = (value, company) => {
  const total = Number(value);
  if (!Number.isFinite(total)) return '';
  const negative = total < 0;
  const currency = getCurrencyCode(company);
  const places = getDecimalPlaces(company);
  const scale = 10 ** places;
  const minorTotal = Math.round(Math.abs(total) * scale);
  let majorAmount = Math.floor(minorTotal / scale);
  const minorAmount = minorTotal % scale;

  const parts = [];
  const groups = currency === 'INR'
    ? [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']]
    : [[1000000000, 'Billion'], [1000000, 'Million'], [1000, 'Thousand']];
  groups.forEach(([size, name]) => {
    if (majorAmount >= size) {
      parts.push(`${wordsUnder1000(Math.floor(majorAmount / size))} ${name}`);
      majorAmount %= size;
    }
  });
  if (majorAmount) parts.push(wordsUnder1000(majorAmount));

  const body = parts.join(' ').replace(/\s+/g, ' ').trim() || 'Zero';
  const majorUnit = { INR: 'Rupees', USD: 'Dollars', EUR: 'Euros', GBP: 'Pounds', AED: 'Dirhams' }[currency] || currency;
  const minorUnit = { INR: 'Paise', USD: 'Cents', EUR: 'Cents', GBP: 'Pence', AED: 'Fils' }[currency] || 'minor units';
  const minorText = minorAmount
    ? places <= 2 ? ` and ${wordsUnder100(minorAmount)} ${minorUnit}` : ` and ${minorAmount}/${scale} ${minorUnit}`
    : '';
  return `${negative ? 'Minus ' : ''}${majorUnit} ${body}${minorText} Only`;
};
