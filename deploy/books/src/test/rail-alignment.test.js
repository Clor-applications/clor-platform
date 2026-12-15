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
const CSS = readFileSync(join(SRC, 'index.css'), 'utf8');
const APP = readFileSync(join(SRC, 'App.jsx'), 'utf8');

/**
 * Every glyph in the rail sits on one line.
 *
 * The close control lives in the section heading, outside the indented list.
 */

describe('the rail has one left edge', () => {
  it('does not indent the collapse control as a child', () => {
    /*
     * Every child rule the collapse could match excludes it by name. The
     * selected-child rules are not among them: they require
     * [data-active='true'], which the collapse never carries.
     */
    const childRules = [...CSS.matchAll(/\.ui-nav-item:not\(\[data-level='module'\]\)([^{]*)\{/g)]
      .map((m) => m[0])
      .filter((rule) => !rule.includes('data-active'));

    expect(childRules.length).toBeGreaterThan(0);
    for (const rule of childRules) {
      expect(rule).toContain(":not(.ui-nav-collapse)");
    }
  });

  it('still indents a real child', () => {
    /* The exclusion is for the collapse alone — the rule itself stands.
       1rem, not 2: the children wrapper's pl-5 already carries half the
       indent, and the pair lands the child's icon at 36px, under its
       module's label. 2rem stacked to 52px and truncated long labels. */
    expect(CSS).toMatch(/:not\(\.ui-nav-collapse\)\s*\{[^}]*padding-inline-start:\s*1rem/);
  });

  it('keeps the close control in the section header', () => {
    expect(APP).toMatch(/className="app-nav-section-title"[^\n]*className="app-nav-section-close ui-icon-btn"[^\n]*aria-label="Close sidebar"/);
    expect(CSS).toMatch(/\.app-nav-section-title \{[^}]*justify-content: space-between/);
    expect(CSS).toMatch(/\.app-nav-section-close \{[^}]*flex: none/);
  });
});
