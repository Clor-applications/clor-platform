import { releaseStamp } from './scripts/releaseStamp.mjs'
import os from 'node:os'
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import { defineConfig, searchForWorkspaceRoot } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * This machine's addresses on the local network.
 *
 * Read at startup rather than written down, so the allow-list follows the
 * machine when DHCP hands it a different address instead of locking everyone
 * out until someone edits this file.
 */
const lanHosts = Object.values(os.networkInterfaces())
  .flat()
  .filter((n) => n && n.family === 'IPv4' && !n.internal)
  .map((n) => n.address)

const knownHosts = ['localhost', '127.0.0.1', '.trycloudflare.com', ...lanHosts]
// Keep the development proxy aligned with the API port configured in
// `server/.env`. A stale 4001 default made every sign-in fail before the
// request reached the running API on 4002.
let localApiPort = '4001'
try { localApiPort = readFileSync(new URL('./server/.env', import.meta.url), 'utf8').match(/^PORT\s*=\s*["']?(\d+)/m)?.[1] || localApiPort } catch { /* The API's own default applies before local setup. */ }
const apiTarget = process.env.VITE_API_PROXY_TARGET || `http://127.0.0.1:${process.env.PORT || localApiPort}`

// Keep the browser-facing authority for portal origin checks on a local API.
// Other proxy targets still need their upstream Host for routing.
const portalProxy = {
  target: apiTarget,
  changeOrigin: !['127.0.0.1', 'localhost'].includes(new URL(apiTarget).hostname),
  secure: false,
}

const pagesPreview = {
  name: 'clor-pages-previews',
  apply: 'build',
  generateBundle() {
    const configuration = readFileSync(new URL('./public/_headers', import.meta.url), 'utf8');
    const defaults = configuration.match(/^\/\*\r?\n((?:[ \t]+[^\r\n]+\r?\n)+)/m);
    if (!defaults) throw new Error('Expected the platform-wide header rules in public/_headers.');
    const headers = Object.fromEntries(defaults[1].trim().split(/\r?\n/).map((line) => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }));
    const source = readFileSync(new URL('./deploy/cloudflare/frontend-preview.mjs', import.meta.url), 'utf8');
    const marker = '/* @clor-page-headers */ {}';
    if (!source.includes(marker)) throw new Error('Missing the Pages preview security header marker.');
    this.emitFile({
      type: 'asset',
      fileName: '_worker.js',
      source: source.replace(marker, JSON.stringify(headers)),
    });
  },
};

// https://vite.dev/config/
function apiPreconnect() {
  let origin
  return {
    name: 'clor-api-preconnect',
    apply: 'build',
    configResolved(config) {
      const base = config.env.VITE_API_BASE
      if (base?.startsWith('https://')) origin = new URL(base).origin
    },
    transformIndexHtml() {
      if (!origin) return []
      return [{ tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: 'use-credentials' }, injectTo: 'head-prepend' }]
    },
  }
}

export default defineConfig({
  plugins: [react(), releaseStamp('platform'), pagesPreview, apiPreconnect()],
  build: {
    rollupOptions: {
      output: {
        /*
         * Libraries in their own files, so a deploy that changes only the app
         * does not make every browser download React and the icon set again.
         * The app deploys several times a day; these change a few times a year.
         */
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
          if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) return 'vendor-icons';
          return undefined;
        },
      },
    },
  },
  resolve: {
    alias: {
      /* Shared platform UI. Apps import from here; never from each other. */
      '@ui': fileURLToPath(new URL('./packages/ui/src', import.meta.url)),
      /* Session, tenant and transport — owned by the shell, read by apps. */
      '@platform': fileURLToPath(new URL('./packages/platform', import.meta.url)),
    },
  },
  server: {
    /* A worktree may link node_modules to the main checkout; its real path must be
       servable too, or every font file under it answers 403 and text falls back. */
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), realpathSync(new URL('./node_modules', import.meta.url))] },
    // Quick tunnels get a fresh random hostname each time they start, so the
    // host cannot be listed literally. Vite rejects unknown Host headers by
    // default (CVE-2025-31486), which shows up as a bare 403 from the tunnel.
    allowedHosts: knownHosts,
    proxy: {
      '/api/portal': { ...portalProxy },
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        secure: false,
      },
    },
  },
  /**
   * The tunnel serves the built app, not the dev server.
   *
   * `vite dev` ships every source file as its own request — this app loads in
   * 611 of them. On this machine that is instant; through a tunnel, at well
   * over a second of latency each, the page takes minutes and some requests
   * simply never arrive, which is what "the external link does not work" was.
   * The build is a handful of files, so it travels.
   *
   * Preview needs its own host list and proxy: the `server` block above
   * applies to `vite dev` only.
   */
  preview: {
    // Reachable from other devices on this network, not just this machine —
    // that address is the one that does not change.
    host: true,
    allowedHosts: knownHosts,
    proxy: {
      '/api/portal': { ...portalProxy },
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
