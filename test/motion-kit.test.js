/*
 * The design system layer (motion.css keeps its Motion-kit file name) is switched on per surface (DESIGN.md "Migration" step 6).
 * Ops uses the portal attribute because it owns a separate shell.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const css = readFileSync('packages/ui/src/motion.css', 'utf8');
const main = readFileSync('main.jsx', 'utf8');
const MOVED = ["[data-app='people']", "[data-app='admin']", "[data-app='payroll']", "[data-app='attendance']", "[data-portal='ops']", "[data-app='accounting']", "[data-app='projects']"];
const PREFIX = ":root:not(#mo):not(#mo2):not(#mo3):not(#mo4)";

/* Every selector of every style rule, with comments, @import, @keyframes bodies and @media wrappers set aside. */
function selectors(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@import[^;]+;/g, '').replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const out = [];
  const re = /([^{}]+)\{[^{}]*\}/g;
  let m;
  while ((m = re.exec(text))) {
    const sel = m[1].replace(/@media[^{]*\{/g, '').trim();
    if (!sel) continue;
    let depth = 0;
    let part = '';
    for (const ch of sel) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) { out.push(part.trim()); part = ''; } else part += ch;
    }
    if (part.trim()) out.push(part.trim());
  }
  return out;
}

describe('Design system layer', () => {
  it('loads after every other stylesheet', () => {
    const imports = [...main.matchAll(/import '\.\/packages\/ui\/src\/([a-z]+\.css)'/g)].map((m) => m[1]);
    expect(imports.at(-1)).toBe('motion.css');
  });

  it('reaches only the apps that have moved', () => {
    const list = selectors(css);
    expect(list.length).toBeGreaterThan(20);
    const seen = new Set();
    for (const s of list) {
      expect(s.startsWith(PREFIX), s).toBe(true);
      const rest = s.slice(PREFIX.length);
      const scope = rest.match(/^:is\(([^)]*)\)/) || rest.match(/^(\[data-(?:app|portal)='[a-z]+'\])/);
      const surfaces = scope?.[1].split(',').map((value) => value.trim()) || [];
      expect(surfaces.length > 0 && surfaces.every((surface) => MOVED.includes(surface)), s).toBe(true);
      surfaces.forEach((surface) => seen.add(surface));
    }
    expect(seen).toEqual(new Set(MOVED));
  });

  it('carries editorial minimalism: ink action, warm page, hairlines, soft corners, serif titles', () => {
    expect(css).toMatch(/--act: 17 17 17;/);
    expect(css).toMatch(/--app-bg: 251 251 250;/);
    expect(css).toMatch(/--app-deep: 255 255 255;/);
    expect(css).toMatch(/--border: 234 234 234;/);
    expect(css).toMatch(/--radius-btn: 0\.375rem;/);
    expect(css).toMatch(/--radius-lg: 0\.75rem;/);
    expect(css).toMatch(/--shadow-card: none;/);
    expect(css).toMatch(/--shadow-btn: none;/);
    expect(css).toMatch(/@import '@fontsource-variable\/geist';/);
    expect(css).toMatch(/@import '@fontsource-variable\/newsreader';/);
    expect(css).toMatch(/@import '@fontsource-variable\/geist-mono';/);
    expect(css).toMatch(/--font-brand: 'Newsreader Variable'/);
    const welcomeBackground = css.match(/\[data-app='admin'\] \.wsh \.wsh-highlights \.wsh-welcome \{[^}]+\}/)?.[0];
    expect(welcomeBackground).toContain('linear-gradient');
    expect(css.replace(welcomeBackground, '')).not.toMatch(/gradient/);
  });

  it('keeps Books and Projects on the earlier action colour until their developer agrees', () => {
    expect(css).toMatch(/\[data-app='accounting'\], \[data-app='projects'\]\) \{\s*--act: 21 81 150;/);
  });

  it('fills the primary button with the action colour and gives the secondary a light edge', () => {
    const rule = (sel) => css.slice(css.indexOf(sel)).match(/\{[^}]*\}/)[0];
    expect(rule(":is(.ui-btn-primary, .ui-btn-brand) {")).toMatch(/background-color: rgb\(var\(--btn\)\)/);
    expect(rule(":is(.ui-btn-primary, .ui-btn-brand) {")).toMatch(/box-shadow: none/);
    expect(rule('.ui-btn-secondary {')).toMatch(/border: 1px solid rgb\(var\(--edge\)\)/);
  });

  it('gives a field an edge that can be found (3:1 on white)', () => {
    expect(css).toMatch(/--border-input: 143 142 136;/);
  });

  it('gives each app its own primary', () => {
    const primaries = { admin: '0 99 120', people: '122 62 134', payroll: '47 107 79', attendance: '138 90 0' };
    for (const [app, rgb] of Object.entries(primaries)) expect(css).toMatch(new RegExp(`\\[data-app='${app}'\\] \\{\\s*--act: ${rgb};`));
    expect(css).toContain("[data-portal='ops'] { --act: 31 111 120;");
    expect(new Set([...Object.values(primaries), '31 111 120', '21 81 150']).size).toBe(6);
  });

  it('keeps dashboard rows level and fills a lone card across its row', () => {
    expect(css).toMatch(/\.people-home-work \{ align-items: stretch; \}/);
    expect(css).toMatch(/\.dashboard-board \{ align-items: stretch; \}/);
    expect(css).toMatch(/\.wsg-pair > :only-child \{ grid-column: 1 \/ -1; \}/);
  });

  it('shows keyboard focus as a solid ring and leaves navigation icons in colour', () => {
    expect(css).toMatch(/:focus-visible \{ outline: 2px solid rgb\(var\(--ring\)\) !important; outline-offset: 2px; \}/);
    expect(css).not.toMatch(/grayscale/);
  });

  it('holds the audit lines: 16px heads, 32px small buttons, grey area chips, 24px words that act', () => {
    expect(css).toMatch(/\.ui-btn-sm \{ min-height: 2rem;/);
    expect(css).toMatch(/\.wsg-band-title, \.ui-sec-head, \.people-work-count\) \{\s*font-family: var\(--font-sans\) !important;\s*font-size: 1rem !important;/);
    expect(css).toMatch(/:is\(\.wsg-act-area, \.ui-subject\) \{ background-color: rgb\(241 240 237\) !important;/);
    expect(css).toMatch(/:is\(button\) \{ min-height: 1\.5rem;/);
  });

  it('keeps documents square', () => {
    expect(css).toMatch(/\.ui-print-area \* \{ border-radius: 0 !important; \}/);
  });
});
