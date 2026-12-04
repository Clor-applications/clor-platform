import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProductIconProvider } from '../packages/ui/src/components/ui/product-icons/ProductIcons';
import { House, FolderOpen } from '../packages/ui/src/components/ui/navEmoji';
import { Search } from '../packages/ui/src/components/ui/lineIcons';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APPS } from '../packages/shell/registry';

// Navigation and action artwork follow the active product, including in shared components.
const files = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (/\.(jsx?|tsx?)$/.test(entry.name)) files.push(path);
  }
};
walk('apps');
walk('packages');

describe('product icon families', () => {
  it.each(['admin', 'ops', 'people', 'attendance', 'payroll', 'accounting'])('renders the intended icons in %s', (appId) => {
    const html = renderToStaticMarkup(createElement(ProductIconProvider, { appId },
      createElement(House, { size: 24 }), createElement(Search, { size: 20 })));
    expect(html).toContain('data-icon-family="books"');
    expect(html).toContain('data-glyph="dashboard"');
    expect(html).toContain('data-icon-family="hero"');
    expect(html).toContain('#magnifying-glass');
    const folder = renderToStaticMarkup(createElement(ProductIconProvider, { appId }, createElement(FolderOpen)));
    expect(folder).toContain('data-glyph="projects"');
  });

  it('no app or package imports a retired icon set', () => {
    const offenders = files.filter((f) => /from ['"](@fluentui\/react-icons|@phosphor-icons\/react)['"]/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('no manifest asks for a second icon set', () => {
    expect(APPS.filter((a) => a.iconSet || a.lineIcons).map((a) => a.id)).toEqual([]);
  });

  it('the stroke comes from one rule, not from call sites', () => {
    expect(readFileSync('packages/ui/src/index.css', 'utf8')).toMatch(/svg\.lucide \{ stroke-width: 1\.75;/);
  });

  it('manifest navigation uses the shared icon components, separately from app identity', () => {
    for (const a of APPS) {
      for (const i of a.nav || []) if (i.icon) expect(i.icon.displayName, `${a.id}:${i.label}`).toMatch(/^Emoji\(/);
      expect(a.icon?.displayName || '', `${a.id} identity mark`).not.toMatch(/^Emoji\(/);
    }
  });

  it('the emoji data holds exactly the names in use, from the local package (no runtime fetch)', () => {
    const used = new Set();
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\bemoji\('([a-z0-9-]+)'\)/g)) used.add(m[1]);
    const data = readFileSync('packages/ui/src/components/ui/fluentEmoji.data.js', 'utf8');
    const stored = [...data.matchAll(/^ "([a-z0-9-]+)":/gm)].map((m) => m[1]);
    expect(stored.sort()).toEqual([...used].sort());
    expect(data).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });
});
