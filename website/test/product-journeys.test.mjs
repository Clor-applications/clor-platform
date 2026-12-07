import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const app = process.env.VITE_APP_URL || 'https://app.clor.in';
const cards = ['books', 'people', 'attendance', 'payroll'];
const planned = ['projects', 'timesheet'];

async function page(path) {
  return readFile(new URL(`../dist/${path}.html`, import.meta.url), 'utf8');
}

function links(html, label) {
  return Array.from(html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g))
    .filter(([, , text]) => text.replace(/<[^>]*>/g, '').trim() === label)
    .map(([, href]) => href);
}

test('overview and available products preserve the visitor’s product at every account action', async () => {
  for (const slug of [null, ...cards]) {
    const html = await page(slug ? `products/${slug}` : 'index');
    const query = slug ? `?app=${slug}` : '';
    const expected = {
      'Sign up': `${app}/start${query}`,
      'Sign in': `${slug ? app.replace('//app.', `//${slug}.`) : app}/signin`,
      'Request a demo': `/demo${query}`,
    };
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
    for (const [label, href] of Object.entries(expected)) {
      for (const landmark of ['header', 'main']) {
        const section = html.match(new RegExp(`<${landmark}\\b[^>]*>([\\s\\S]*?)</${landmark}>`))[1];
        assert.ok(links(section, label).includes(href), `${slug || 'overview'} ${landmark} needs ${label} to reach ${href}`);
      }
      // The footer carries no account row (owner, 7 Dec 2026): the header and the page hold these.
      const footer = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)[1];
      assert.equal(links(footer, label).length, 0, `${slug || 'overview'} footer must not repeat ${label}`);
      assert.deepEqual([...new Set(links(html, label))], [href]);
    }
    assert.match(main, /30-day free trial/);
    assert.doesNotMatch(html, />Start (?:a )?(?:free )?trial</i);
  }
});

test('directory links to every marketing page and planned products have no enrollment actions', async () => {
  const directory = await page('products');
  for (const slug of [...cards, ...planned]) {
    assert.ok(directory.includes(`href="/products/${slug}"`));
  }
  for (const slug of planned) {
    const html = await page(`products/${slug}`);
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
    assert.match(main, /Coming soon/);
    assert.ok(main.includes(`href="/contact?about=${slug}"`));
    assert.equal(links(main, 'Sign up').length, 0);
    assert.equal(links(main, 'Sign in').length, 0);
    assert.equal(links(main, 'Request a demo').length, 0);
  }
});

test('catalogue restrictions apply without opening enrollment for unfinished products', async () => {
  const { applyCatalogue } = await import('../src/catalogue.js');
  const { PRODUCTS } = await import('../src/site.js');
  const listed = applyCatalogue(PRODUCTS, [
    { code: 'books', status: 'COMING_SOON' },
    { code: 'people', status: 'AVAILABLE' },
    { code: 'projects', status: 'AVAILABLE' },
  ]);
  assert.deepEqual(listed.map(p => [p.slug, p.status]), [
    ['books', 'soon'], ['people', 'available'], ['projects', 'soon'],
  ]);
});
