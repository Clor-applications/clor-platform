/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

describe('overview panel rows', () => {
  it('sizes the Home panels using the space left inside the app rail', () => {
    const home = read('features/dashboard/DashboardOverview.jsx');
    const css = read('books-shell.css');
    expect(home).toContain('className="books-home"');
    expect(home.match(/className="books-home-panels"/g)).toHaveLength(2);
    expect(css).toMatch(/\.books-home \{[^}]*container-type: inline-size/);
    expect(css).toMatch(/\.books-home-panels \{[^}]*grid-template-columns: repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
    expect(css).toMatch(/@container \(max-width: 64rem\) \{\s*\.books-home-panels \{ grid-template-columns: repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(css).toMatch(/@container \(max-width: 43rem\) \{\s*\.books-home-panels, \.books-home-welcome \{ grid-template-columns: 1fr/);
  });

  it('keeps dense module panel rows to two columns on laptop widths', () => {
    for (const path of ['features/sales/SalesOverview.jsx', 'features/purchase/PurchaseOverview.jsx']) {
      const rows = [...read(path).matchAll(/(\w+):grid-cols-\[([^\]]+)\]/g)];
      expect(rows.some(([, breakpoint, template]) => breakpoint === 'xl' && template.split('_').length === 2)).toBe(true);
      for (const [, breakpoint, template] of rows) {
        if (template.split('_').length > 2) expect(breakpoint, path).toBe('2xl');
      }
    }
  });
});
