import { ADMIN_APP_ID, isFrontDoor } from '../platform/appHosts';

function entryScript(page, url) {
  const script = page.querySelector('script[type="module"][src]')?.getAttribute('src');
  return script ? new URL(script, url).pathname : '';
}

export async function refreshAdminAppsBuild({ event, location, document, fetchPage = fetch }) {
  const url = new URL(location.href);
  const app = url.searchParams.get('app');
  if (!event.persisted || !isFrontDoor(url.hostname) || (app && app !== ADMIN_APP_ID) || url.searchParams.get('open') !== 'apps') return;
  try {
    const running = entryScript(document, url);
    if (!running) return;
    const response = await fetchPage(url.href, { cache: 'no-cache' });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return;
    const latestPage = new DOMParser().parseFromString(await response.text(), 'text/html');
    const latest = entryScript(latestPage, url);
    if (latest && latest !== running && location.href === url.href) location.reload();
  } catch {
    /* A failed version check leaves the current Apps page available. */
  }
}
