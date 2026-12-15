/**
 * @vitest-environment node
 *
 * This file reads source, it does not render it. A jsdom for it costs about
 * twenty-five seconds of wall clock and is never touched.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = dirname(dirname(fileURLToPath(import.meta.url)));

const jsxFiles = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return jsxFiles(full);
    if (!name.endsWith('.jsx') || name.includes('.test.')) return [];
    return [full];
  });

/*
 * Screens for billing, single sign-on and company subdomains were built ahead
 * of the services behind them. That is a reasonable way to build — the layout,
 * the copy and the shape of the data get settled while the integration is still
 * a decision.
 *
 * What is not reasonable is a screen that looks live and is not. Somebody
 * demonstrates it to a customer, the customer believes the product does this
 * today, and nobody finds out until it has been promised.
 *
 * So: any page carrying invented data has to render <NotConnected>, and the
 * rule is enforced here rather than remembered.
 */
const PREVIEW_PAGES = ['features/account/BillingPreview.jsx'];

describe('a page that is not wired says so', () => {
  it.each(PREVIEW_PAGES)('%s declares itself a preview', (rel) => {
    const text = readFileSync(join(SRC, rel), 'utf8');
    expect(text).toMatch(/<NotConnected/);
  });

  /*
   * Sample data is the specific danger, because it is the part a viewer reads
   * as fact. Anything naming its rows SAMPLE_ must also say they are samples.
   */
  it('marks invented figures as invented', () => {
    const unmarked = [];
    for (const file of jsxFiles(SRC)) {
      const text = readFileSync(file, 'utf8');
      if (!/\bSAMPLE_[A-Z_]+\s*=/.test(text)) continue;
      const marksSample = /<NotConnected[^>]*\bsample\b/.test(text)
        || /<p\b[^>]*\brole="status"[^>]*>\s*Sample data\b/i.test(text);
      if (!marksSample) {
        unmarked.push(relative(SRC, file));
      }
    }
    expect(unmarked).toEqual([]);
  });
});
