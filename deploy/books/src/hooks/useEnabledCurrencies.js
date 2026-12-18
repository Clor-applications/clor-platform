import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listCurrencies } from '../api/currencies';
import { useFeatures } from '../permissions/useFeatures';
import { currencyMeta } from '../utils/currencyCatalog';

export const CURRENCIES_CHANGED_EVENT = 'neev:currencies-changed';
const NO_CURRENCIES = [];

export default function useEnabledCurrencies(company = null) {
  const { isEnabled } = useFeatures();
  const multiCurrency = isEnabled('multiCurrency');
  const orgId = String(localStorage.getItem('activeOrgId') || '').trim();
  const fallbackBase = String(company?.currency || company?.baseCurrency || 'INR').toUpperCase();
  const [configuration, setConfiguration] = useState(null);
  const requestId = useRef(0);

  const reload = useCallback(() => {
    const id = ++requestId.current;
    if (!multiCurrency || !orgId) {
      setConfiguration(null);
      return;
    }
    const isCurrent = () => id === requestId.current && orgId === String(localStorage.getItem('activeOrgId') || '').trim();
    Promise.resolve().then(listCurrencies).then((data) => {
      if (!isCurrent()) return;
      setConfiguration({
        orgId,
        baseCurrency: String(data?.baseCurrency || fallbackBase).toUpperCase(),
        enabled: Array.isArray(data?.currencies) ? data.currencies.filter((currency) => currency?.isActive !== false) : NO_CURRENCIES,
      });
    }).catch(() => {
      if (isCurrent()) setConfiguration(null);
    });
  }, [multiCurrency, orgId, fallbackBase]);

  useEffect(() => {
    reload();
    window.addEventListener(CURRENCIES_CHANGED_EVENT, reload);
    return () => {
      requestId.current += 1;
      window.removeEventListener(CURRENCIES_CHANGED_EVENT, reload);
    };
  }, [reload]);

  const currentConfiguration = multiCurrency && configuration?.orgId === orgId ? configuration : null;
  const baseCurrency = currentConfiguration?.baseCurrency || fallbackBase;
  const enabled = currentConfiguration?.enabled || NO_CURRENCIES;
  const options = useMemo(() => {
    const all = [{ code: baseCurrency, name: currencyMeta(baseCurrency)?.name || baseCurrency }, ...enabled];
    const unique = new Map();
    for (const row of all) {
      const code = String(row?.code || '').toUpperCase();
      if (!code || unique.has(code)) continue;
      unique.set(code, { value: code, code, label: `${code} - ${row.name || currencyMeta(code)?.name || code}`, searchText: row.name || code });
    }
    return [...unique.values()];
  }, [baseCurrency, enabled]);

  return { baseCurrency, enabled, options, multiCurrency, reload };
}
