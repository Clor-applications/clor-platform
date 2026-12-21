import { releaseStamp } from '../scripts/releaseStamp.mjs'
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/*
 * clor.in: a static site. `npm run build` renders every route to HTML
 * (scripts/prerender.mjs). The legal pages are the app's own documents
 * (packages/shell/legal), so the site and the app always show the same text;
 * their operator details come from the same VITE_* settings (website/.env).
 */
// Apply the same permanent redirects locally that Pages applies in production.
function previewRedirects(server) {
  const rules = readFileSync(new URL('./public/_redirects', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'))
    .map(line => line.split(/\s+/));
  server.middlewares.use((req, res, next) => {
    const url = new URL(req.url, 'http://localhost');
    const match = rules.find(([path]) => path === url.pathname.replace(/\/$/, ''));
    if (!match) return next();
    res.writeHead(Number(match[2]), { Location: match[1] + url.search });
    res.end();
  });
}

export default defineConfig({
  plugins: [react(), releaseStamp('website'), { name: 'pages-redirects', configureServer: previewRedirects, configurePreviewServer: previewRedirects }],
  envDir: '.',
  resolve: {
    alias: { '@platform': fileURLToPath(new URL('../packages/platform', import.meta.url)) },
    /* One React: files shared from ../packages, and the icon set installed at the repo root, would otherwise bring
       the root's copy beside the site's own and every hook would fail (blank page, failed prerender). */
    dedupe: ['react', 'react-dom'],
  },
  server: { fs: { allow: ['..'] } },
  /* The prerender bundles the icon set, so it uses the site's React too instead of the root's at run time. */
  ssr: { noExternal: ['@phosphor-icons/react'] },
  build: { outDir: 'dist', assetsInlineLimit: 0 },
});
