import { expect, it, vi } from 'vitest';
import { refreshAdminAppsBuild } from './adminBuildOnRestore';

const appUrl = 'https://app.clor.in/o/1234567890/?open=apps';

it.each([
  [true, appUrl, '/assets/index-new.js', true, true],
  [true, appUrl, '/assets/index-old.js', true, false],
  [false, appUrl, '/assets/index-new.js', false, false],
  [true, 'https://app.clor.in/o/1234567890/?open=inbox', '/assets/index-new.js', false, false],
])('revalidates only a history-restored Admin Apps page (%s, %s, %s)', async (persisted, href, entry, fetched, reloaded) => {
  const html = (asset) => '<script type="module" src="' + asset + '"></script>';
  const location = { href, reload: vi.fn() };
  const document = new DOMParser().parseFromString(html('/assets/index-old.js'), 'text/html');
  const fetchPage = vi.fn(async () => ({
    ok: true,
    headers: new Headers({ 'content-type': 'text/html' }),
    text: async () => html(entry),
  }));
  await refreshAdminAppsBuild({ event: { persisted }, location, document, fetchPage });
  expect(fetchPage).toHaveBeenCalledTimes(Number(fetched));
  expect(location.reload).toHaveBeenCalledTimes(Number(reloaded));
});
