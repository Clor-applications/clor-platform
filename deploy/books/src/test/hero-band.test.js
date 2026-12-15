/**
 * @vitest-environment node
 *
 * This file reads source, it does not render it. A jsdom for it costs about
 * twenty-five seconds of wall clock and is never touched.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(join(SRC, p), 'utf8');

const MODULE_OVERVIEWS = [
  ['features/sales/SalesOverview.jsx', 'Sales Overview'],
  ['features/purchase/PurchaseOverview.jsx', 'Purchase Overview'],
];
const home = read('features/dashboard/DashboardOverview.jsx');

describe('landing screen headings', () => {
  it('gives Home one page heading, then a welcome band with a section heading', () => {
    expect(home.match(/<h1\b/g)).toHaveLength(1);
    expect(home).toMatch(/<header className="books-home-heading">\s*<div>\s*<h1>Home<\/h1>/);
    expect(home).toMatch(/<HeroBand\s+headingLevel="h2"/);
  });

  it('gives each module overview one title and its period controls in the header', () => {
    for (const [file, title] of MODULE_OVERVIEWS) {
      const source = read(file);
      expect(source.match(/<h1\b/g)).toHaveLength(1);
      const header = source.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)?.[1];
      expect(header).toContain(`<h1 className="ui-t-page">${title}</h1>`);
      expect(header).toContain('aria-label="Period"');
    }
  });

  it('carries the drawing on Home and nowhere else', () => {
    /* The blank first hour is the day somebody decides what they think of the
       product. A module landing is not that moment and gets no picture. */
    expect(home).toMatch(/art=\{<HeroArt/);
    for (const [file] of MODULE_OVERVIEWS) {
      expect(read(file)).not.toMatch(/HeroArt/);
    }
  });

  it('keeps the drawing out of the way of the words', () => {
    const band = read('components/ui/HeroBand.jsx');
    expect(band).toMatch(/className="books-welcome-art pointer-events-none" aria-hidden="true"/);
    const styles = read('books-shell.css');
    expect(styles).toMatch(/\.books-welcome-art \{[^}]*grid-area: 1 \/ 2/);
    expect(styles).toMatch(/\.ui-hero-ground > \.relative \{[^}]*grid-area: 1 \/ 1/);
  });

  it('the band owns the shape, so a caller cannot set it', () => {
    const band = read('components/ui/HeroBand.jsx');
    /* Size, spacing and the actions row live here and take no prop. The
       module title is 26/32 with the tight tracking a page title takes; the
       point of the assertion is that the number is in this file and not in a
       caller's. */
    expect(band).toMatch(/fontSize: 26/);
    expect(band).toMatch(/letterSpacing: '-0\.025em'/);
    expect(band).toMatch(/ui-btn ui-btn-primary/);
    expect(band).not.toMatch(/className=\{.*props/);
  });
});
