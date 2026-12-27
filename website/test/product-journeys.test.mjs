import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { readPublicPricing } from '../src/publicPricing.js';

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
      'Sign in': slug === 'books' ? `${app}/signin?app=accounting` : `${slug ? app.replace('//app.', `//${slug}.`) : app}/signin`,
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

test('the homepage presents a sample sale and matching ledger before scripts load', async () => {
  const html = await page('index');
  const example = html.match(/<section class="sale-example"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(example);
  assert.match(example, /Sample sale/);
  assert.match(example, /INV-0412/);
  assert.match(example, /Mehta Interiors/);
  const rows = [...example.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>[\s\S]*?<strong>₹([\d,]+)<\/strong>/g)];
  assert.deepEqual(rows.map(row => row[1]), ['false', 'false', 'true']);
  const [invoice, receipt, balance] = rows.map(row => Number(row[2].replaceAll(',', '')));
  assert.equal(invoice - receipt, balance);
  assert.equal(balance, 6800);
  assert.deepEqual(links(example, 'View customer ledger'), ['/films/books-walkthrough/customer-balance.webp']);
});

test('the homepage prioritises its text and waits to download the walkthrough poster', async () => {
  const html = await page('index');
  assert.match(html, /<link rel="preload" href="[^"]*geist-latin-wght-normal[^"]*" as="font"/);
  assert.doesNotMatch(html, /walkthrough-poster\.webp/);
  assert.match(html, /<video[^>]+preload="none"/);
  assert.match(html, /<track[^>]+kind="captions"/);
});

test('a missing address offers working routes before any scripts load', async () => {
  const html = await page('404');
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
  assert.match(main, /Error 404/);
  for (const path of ['/', '/products', '/pricing', '/resources', '/contact']) {
    assert.ok(main.includes(`href="${path}"`));
    await page(path === '/' ? 'index' : path.slice(1));
  }
});

test('available products have illustrated walkthroughs, planned products stay separate', async () => {
  const home = await page('index');
  const directory = await page('products');
  for (const slug of cards) {
    const hero = await page(`products/${slug}`);
    const scene = `src="/art/scenes/${slug}-scene.webp"`;
    for (const html of [home, directory, hero]) assert.ok(html.includes(scene), slug);
    for (let i = 0; i < 3; i++) {
      const id = `${slug}-step-${i}`;
      assert.ok(hero.includes(`aria-controls="${id}" aria-expanded="${i === 0}"`), id);
      assert.ok(hero.includes(`<p id="${id}"`), id);
    }
  }
  for (const slug of planned) {
    assert.ok(!(await page(`products/${slug}`)).includes('aria-label="Example workflow"'));
  }
});

test('demo visitors can also start their own trial without submitting a request', async () => {
  const html = await page('demo');
  assert.deepEqual(links(html, 'Start a free trial'), [`${app}/start`]);
  assert.match(html, /Set up your own company/);
  const pricing = await page('pricing');
  assert.doesNotMatch(pricing, /New accounts include a 30-day free trial by default/);
  if (!pricing.includes('class="plan-price"')) {
    assert.deepEqual(links(pricing, 'Start a free trial'), [`${app}/start`]);
    assert.ok(links(pricing, 'Request a demo').includes('/demo'));
  }
});

test('a withdrawn price list clears old prices while a missing route or invalid response needs a retry', async () => {
  const plan = { name: 'Books', code: 'books', apps: ['accounting'], monthly: { basePrice: 30000, extraUnitPrice: 0 } };
  const body = { gst: { note: 'Before tax' }, plans: [plan] };
  assert.deepEqual(await readPublicPricing(Response.json(body)), body);
  assert.equal(await readPublicPricing(Response.json({ code: 'NO_PRICE_BOOK' }, { status: 404 })), null);
  await assert.rejects(readPublicPricing(Response.json({}, { status: 404 })));
  await assert.rejects(readPublicPricing(Response.json({ code: 'NO_PRICE_BOOK' }, { status: 502 })));
  await assert.rejects(readPublicPricing(Response.json({ plans: [plan] })));
  await assert.rejects(readPublicPricing(Response.json({ ...body, plans: [{ ...plan, monthly: {} }] })));
  await assert.rejects(readPublicPricing(new Response('<html>offline</html>')));
});

test('all shared knowledge sources have a published page', async () => {
  const { articles } = await import('../../packages/platform/clorKnowledge.js');
  for (const path of new Set(articles.map(article => article.path))) {
    assert.ok((await page(path.slice(1) || 'index')).includes('<main'), path);
  }
});
