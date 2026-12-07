/**
 * "Start your own company" from Explore (plan 2026-12-07-1835, U4). The
 * button sends the visitor to /signup?from=sample; the wish is kept in this
 * browser (not only this tab: the email-proof link may open a new one) until
 * company setup uses it, and forgotten after a day.
 */
const KEY = 'clor.startFrom';
const DAY = 86_400_000;

export const START_OWN_URL = '/signup?from=sample';

/** Read ?from=sample from the address, once on load, and remember it. */
export function captureStartFrom(search = typeof window !== 'undefined' ? window.location.search : '') {
  try {
    if (new URLSearchParams(search).get('from') !== 'sample') return null;
    localStorage.setItem(KEY, JSON.stringify({ from: 'sample', at: Date.now() }));
    return 'sample';
  } catch {
    return null;
  }
}

/** 'sample' when this browser came from Explore's button within the last day, else null. */
export function startFrom() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v?.from === 'sample' && Date.now() - Number(v.at) < DAY) return 'sample';
  } catch {
    /* nothing kept */
  }
  return null;
}

export function clearStartFrom() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
}
