// @vitest-environment node
import { setImmediate } from 'node:timers';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect, it, vi } from 'vitest';

const read = path => readFileSync(path, 'utf8');
const script = read('public/download/app.js');
const html = read('public/download/index.html');

async function openPage(host, app, overrides = {}) {
  const dom = new JSDOM(html, { url: 'https://' + host + '.clor.in/download/', runScripts: 'outside-only' });
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({
    app, apk: 'clor-' + app + '-latest.apk', version: '1.0', builtAt: '2026-12-01T00:00:00Z', ...overrides,
  }) }));
  dom.window.fetch = fetch;
  dom.window.eval(script);
  await new Promise(resolve => setImmediate(resolve));
  return { fetch, doc: dom.window.document };
}

it.each(['public', 'deploy/books/public'])('serves a permitted external loader in %s', root => {
  expect(read(root + '/download/app.js')).toBe(script);
  expect(read(root + '/download/index.html')).toBe(html);
  expect(html).toContain('src="/download/app.js"');
  expect(read(root + '/_headers')).toMatch(/connect-src [^;]*https:\/\/clor-downloads\.pages\.dev/);
});

it.each(['attendance', 'payroll', 'accounting', 'books'])('selects the correct release for %s', async host => {
  const app = host === 'books' ? 'accounting' : host;
  const { fetch, doc } = await openPage(host, app);
  const base = 'https://clor-downloads.pages.dev/clor-' + app + '-latest';
  expect(fetch.mock.calls[0][0]).toBe(base + '.json');
  expect(doc.title.toLowerCase()).toContain(host);
  expect(doc.getElementById('apk').href).toBe(base + '.apk');
});
it.each([{ app: 'attendance' }, { apk: '../other.apk' }, { builtAt: 'invalid' }])('refuses inconsistent metadata %j', async overrides => {
  const { doc } = await openPage('payroll', 'payroll', overrides);
  expect(doc.getElementById('apk').hasAttribute('href')).toBe(false);
});
it('does not guess for an unknown host', async () => {
  expect((await openPage('unknown', 'attendance')).fetch).not.toHaveBeenCalled();
});
