// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = 'a'.repeat(40);
const index = readFileSync(join(root, 'index.html'), 'utf8')
  .replace('</head>', `<meta name="clor-release" content="platform:${sha}"></head>`)
  .replace('/main.jsx', '/assets/index-built.js');
const redirects = readFileSync(join(root, 'public/_redirects'), 'utf8');

it('packages the static Admin Centre and Ops links together without changing the scripts or People links', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'platform-archive-'));
  const file = name => join(cwd, 'dist', name);
  const read = name => readFileSync(file(name), 'utf8');
  try {
    mkdirSync(file(''));
    writeFileSync(file('index.html'), index);
    writeFileSync(file('_redirects'), redirects);
    const prepare = revision => execFileSync(process.execPath, [join(root, 'deploy/cloudflare/prepare-platform-archive.mjs')], {
      cwd, env: { ...process.env, GITHUB_SHA: revision }, stdio: 'pipe',
    });
    expect(() => prepare('b'.repeat(40))).toThrow(/revision/);
    prepare(sha);
    const page = new JSDOM(read('ops.html')).window.document;
    expect(page.title).toBe('CLOR Ops');
    expect(page.querySelector('link[rel="canonical"]').href).toBe('https://app.clor.in/ops');
    for (const key of ['og:title', 'twitter:title']) {
      expect(page.querySelector(`meta[property="${key}"],meta[name="${key}"]`).content).toBe('CLOR Ops');
    }
    expect(page.querySelector('meta[property="og:url"]').content).toBe('https://app.clor.in/ops');
    expect(page.querySelector('meta[name="description"]').content).toContain('customer operations');
    expect(page.querySelector('meta[name="clor-release"]').content).toBe('platform:' + sha);
    expect([...page.scripts].map(s => [s.src, s.textContent]))
      .toEqual([...new JSDOM(index).window.document.scripts].map(s => [s.src, s.textContent]));
    expect(read('index.html')).toBe(index);
    expect(read('_redirects')).toBe(redirects.trimEnd() + '\n/ops/* /ops 200\n');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
