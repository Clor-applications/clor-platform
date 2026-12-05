/** @vitest-environment node */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, beforeAll } from 'vitest';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import config from '../../tailwind.config.js';

// Check the current Figtree design contract, not historical JSX conventions.
// Parsing CSS makes these checks insensitive to CRLF, comments and formatting.
const SRC = dirname(dirname(fileURLToPath(import.meta.url)));
const sheet = postcss.parse(readFileSync(join(SRC, 'index.css'), 'utf8'));
const declarations = (selector) => {
  const result = {};
  sheet.walkRules(rule => {
    if (!rule.selectors?.includes(selector)) return;
    rule.walkDecls(decl => { result[decl.prop] = decl.value; });
  });
  expect(Object.keys(result).length, `Missing rule ${selector}`).toBeGreaterThan(0);
  return result;
};
let utilities;
beforeAll(async () => {
  const result = await postcss([tailwind({ ...config, content: [{ raw: '<div class="text-xs text-sm text-base font-sans"></div>' }] })]).process('@tailwind utilities;', { from: undefined });
  utilities = postcss.parse(result.css);
});
const utility = (selector, prop) => {
  let value;
  utilities.walkRules(selector, rule => rule.walkDecls(prop, declaration => { value = declaration.value; }));
  return value;
};

describe('money remains readable without a second typeface', () => {
  it('keeps table amounts normal weight and right aligned', () => {
    const rule = declarations('.ui-col-amount.ui-col-amount');
    expect(rule['font-weight']).toBe('400');
    expect(rule['text-align']).toBe('right');
  });
  it('keeps headline money and document totals at normal weight', () => {
    expect(declarations('.ui-money-lg')['font-weight']).toBe('400');
    expect(declarations('.ui-total-row > :last-child')['font-weight']).toBe('400');
  });
  it('does not add bold weight to financial role colours', () => {
    let count = 0;
    sheet.walkRules(rule => {
      if (!rule.selector.includes('.ui-cell-money[data-role=')) return;
      count++;
      rule.walkDecls('font-weight', declaration => expect(Number(declaration.value)).toBeLessThanOrEqual(400));
    });
    expect(count).toBeGreaterThan(3);
  });
  it('uses the shared font with tabular numbers', () => {
    const rule = declarations('.ui-col-amount.ui-col-amount');
    expect(rule['font-family']).toContain('var(--font-books)');
    expect(rule['font-variant-numeric']).toBe('tabular-nums');
  });
  it('gives all money roles the same tabular-number treatment', () => {
    for (const selector of ['.ui-money', '.ui-amount', '.ui-kpi', '.ui-col-amount']) expect(declarations(selector)['font-variant-numeric']).toBe('tabular-nums');
  });
});

describe('selection and detail text follow the current palette', () => {
  it('uses neutral ink for unselected status filters', () => {
    expect(declarations(".ui-segment:not([aria-selected='true'])").color).toBe('rgb(var(--fg))');
  });
  it('uses the brand surface and readable foreground for selected filters', () => {
    const rule = declarations(".ui-segment[aria-selected='true']");
    expect(rule['background-color']).toBe('rgb(var(--brand))');
    expect(rule.color).toBe('rgb(var(--on-brand))');
  });
  it('keeps status-pill text on the neutral ramp', () => {
    expect(declarations('.ui-pill-status').color).toBe('rgb(var(--fg-muted))');
  });
  it('keeps detail values quiet and centred', () => {
    const rule = declarations('.ui-detail-value');
    expect(rule['font-weight']).toBe('400');
    expect(rule.color).toBe('rgb(var(--fg-muted))');
    expect(rule['text-align']).toBe('center');
  });
  it('uses the same face for detail money', () => {
    expect(declarations('.ui-detail-value.ui-detail-mono')['font-family']).toContain('var(--font-books)');
  });
});

describe('the current application typography scale', () => {
  it('sets Figtree as the application typeface', () => {
    expect(declarations(':root')['--font-books']).toBe("'Figtree Variable'");
    expect(utility('.font-sans', 'font-family')).toContain('Figtree Variable');
  });
  it('maps body utilities to the same body size as fields and tables', () => {
    expect(declarations(':root')['--type-body']).toBe('0.8125rem');
    expect(utility('.text-sm', 'font-size')).toBe('var(--type-body)');
    expect(utility('.text-base', 'font-size')).toBe('var(--type-body)');
  });
  it('maps support utilities to the 12px label scale', () => {
    expect(declarations(':root')['--type-support']).toBe('0.75rem');
    expect(utility('.text-xs', 'font-size')).toBe('var(--type-support)');
  });
  it('keeps dialog headings compact and distinct from page headings', () => {
    expect(declarations(':root')['--type-dialog']).toBe('.875rem');
    expect(declarations('.ui-dialog-title')['font-size']).toBe('var(--type-dialog)');
    expect(declarations('.ui-dialog-title')['font-weight']).toBe('600');
  });
  it('uses Figtree for chart labels and tooltips too', () => {
    for (const file of ['components/charts/CircularCharts.jsx', 'components/charts/useChartTheme.js']) {
      const source = readFileSync(join(SRC, file), 'utf8');
      expect(source).toContain('Figtree Variable, ui-sans-serif, system-ui, sans-serif');
      expect(source).not.toMatch(/fontFamily:\s*['"]Inter/);
    }
  });
});
