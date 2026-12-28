// The app.clor.in Worker serves files directly. The Pages preview handler
// does not run there, so include the Ops shell in the reviewed archive.
import { readFileSync, writeFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { preview, previewTags } from './frontend-preview.mjs';

const shell = new JSDOM(readFileSync('dist/index.html', 'utf8'));
const { document } = shell.window;
const revision = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(revision) ||
    document.querySelector('meta[name="clor-release"]')?.content !== 'platform:' + revision) {
  throw new Error('Platform page does not match the release revision.');
}

const metadata = preview(new URL('https://app.clor.in/ops'));
const { title, tags } = previewTags(metadata);
document.title = title;
document.querySelector('link[rel="canonical"]').href = metadata.canonical;
for (const [selector, content] of Object.entries(tags)) {
  document.querySelector(selector).content = content;
}

const redirects = readFileSync('dist/_redirects', 'utf8').trimEnd();
writeFileSync('dist/ops.html', shell.serialize(), { flag: 'wx' });
// Internal rewrite keeps the recovery path, query and fragment in the browser.
writeFileSync('dist/_redirects', redirects + '\n/ops/* /ops 200\n');
