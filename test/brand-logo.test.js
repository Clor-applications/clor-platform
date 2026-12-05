import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file) => readFileSync(file, 'utf8');
const products = ['accounting', 'attendance', 'payroll', 'people'];

describe('CLOR brand artwork', () => {
  it('shares the approved primary and reversed artwork with the website', () => {
    const primary = read('docs/brand/clor-logo.svg');
    const reverse = read('docs/brand/clor-logo-light.svg');

    expect(primary).toContain('fill="#002158"');
    expect(reverse).toContain('fill="#FFFFFF"');
    for (const artwork of [primary, reverse]) {
      expect(artwork).toContain('fill="#FE6000"');
      expect(artwork).not.toContain('<text');
    }
    expect(read('website/public/brand/clor-logo-b2.svg')).toBe(primary);
    expect(read('website/public/brand/clor-logo-b2-light.svg')).toBe(reverse);
  });

  it('shares one approved favicon across all app addresses, the console and the website', () => {
    const favicon = read('public/icon.svg');
    expect(favicon).toContain('#002158');
    expect(favicon).toContain('#FE6000');
    for (const file of [
      ...products.map((app) => `public/icons/${app}.svg`),
      'deploy/books/public/icon.svg',
      'console/web/public/icon.svg',
      'website/public/brand/favicon.svg',
    ]) {
      expect(read(file), file).toBe(favicon);
    }
    expect(read('index.html')).toContain('href="/icon.svg?v=b2"');
    expect(read('deploy/books/index.html')).toContain('href="/icon.svg?v=b2"');
    expect(read('console/web/index.html')).toContain('href="/icon.svg?v=b2"');
    expect(read('website/index.html')).toContain('href="/brand/favicon.svg?v=b2"');
  });

  it('keeps separate ordinary and maskable install icons in every manifest', () => {
    const regular = readFileSync('public/clor-icon-192.png');
    const maskable = readFileSync('public/clor-icon-512-maskable.png');
    for (const app of ['', ...products]) {
      const manifest = JSON.parse(read(`public/manifest${app ? `-${app}` : ''}.webmanifest`));
      const icon = (purpose, sizes) => manifest.icons.find((entry) => entry.purpose === purpose && entry.sizes === sizes);
      const file = (entry) => readFileSync(`public${new URL(entry.src, 'https://example.test').pathname}`);
      expect(file(icon('any', '192x192')).equals(regular)).toBe(true);
      expect(file(icon('maskable', '512x512')).equals(maskable)).toBe(true);
      expect(manifest.icons.every((entry) => entry.src.endsWith('?v=b2'))).toBe(true);
    }
  });

  it('uses the approved install icons for standalone Books', () => {
    const manifest = JSON.parse(read('deploy/books/public/manifest.webmanifest'));
    expect(manifest.name).toBe('CLOR Books');
    expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      const filename = new URL(icon.src, 'https://books.clor.in').pathname;
      expect(readFileSync('deploy/books/public' + filename)).toEqual(readFileSync('public' + filename));
    }
  });

  it('allows the hostname-specific manifest script through the production content policy', () => {
    const inline = read('index.html').match(/<script>([\s\S]*?)<\/script>/)[1];
    const hash = createHash('sha256').update(inline).digest('base64');
    expect(read('public/_headers')).toContain(`'sha256-${hash}'`);
  });
});
