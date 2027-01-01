/**
 * The app a visitor came for. clor.in's product pages send "Start with
 * Payroll" to /signup?app=payroll; the choice is kept for this tab so it
 * survives sign-up, a verification round trip and company setup, which then
 * switches that app on and opens into it.
 */
import { ADMIN_APP_ID, appFromHost } from '../platform/appHosts';
import { includedIn, shownApps } from '../platform/includedApps';
import { appOf } from './startLink';

const KEY = 'clor.appIntent';
const KNOWN = new Set(['accounting', 'payroll', 'people', 'attendance']);

/**
 * Read ?app= from the address (once, on load) and remember it for this tab.
 * Only on the way in (sign-up, sign-in): inside a company (/o/<code>/) ?app=
 * names the app open in place, and remembering it there sent every later
 * visit to the Workspace on the front door straight back to that app, which
 * sent it back to the Workspace, round and round.
 */
export function captureAppIntent(
  search = typeof window !== 'undefined' ? window.location.search : '',
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
) {
  if (/^\/o\//.test(String(pathname || ''))) return null;
  try {
    const query = new URLSearchParams(search);
    const asked = appOf(query.get('app')) || appFromHost();
    if (query.get('signup') === 'complete') return null;
    if (asked && KNOWN.has(asked)) sessionStorage.setItem(KEY, asked);
    return asked && KNOWN.has(asked) ? asked : null;
  } catch {
    return null;
  }
}

/** The app this tab came for, if any. */
export function appIntent() {
  try {
    const v = sessionStorage.getItem(KEY);
    return v && KNOWN.has(v) ? v : null;
  } catch {
    return null;
  }
}

/** Forget it once the company is made: from then on the person chooses for themselves. */
export function clearAppIntent() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
}

/** Keep the selected entry product. Generic bundles still open the Admin Centre. */
export function landingAfterSetup(picked, entry) {
  const selected = [...new Set(picked || [])].filter((app) => KNOWN.has(app));
  const products = shownApps(selected);
  const preferred = appOf(entry);
  if (selected.includes(preferred)) return includedIn(preferred, selected) || preferred;
  if (!products.length) return null;
  return products.length === 1 ? products[0] : ADMIN_APP_ID;
}
