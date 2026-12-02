/// <reference types="vitest/config" />
// Vite config for the Signal UI (Svelte 5). The plain logic modules in ../shared are shared with the
// Worker (../src) and the root unit tests: the app imports them through the $shared alias.
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const shared = resolve(here, '../shared');
// The synthetic API (scripts/preview.mjs) and the ports Vite itself uses. Overridable so the
// suite can run beside another copy of Signal on the same machine.
const API_PORT = Number(process.env.SIGNAL_API_PORT || 4183);
const api = {
  '/api': { target: `http://127.0.0.1:${API_PORT}`, ws: true, changeOrigin: false }
};

// The CSP the built app must work under, taken from the deployed headers file, so `vite preview`
// (and the browser tests) catch any inline script or style.
function csp(): string {
  const line = readFileSync(resolve(here, 'public/_headers'), 'utf8')
    .split('\n')
    .find(l => l.trim().startsWith('Content-Security-Policy:'));
  // upgrade-insecure-requests would turn the local http preview into https requests.
  return (line?.split(': ').slice(1).join(': ') ?? "default-src 'self'")
    .replace(/;?\s*upgrade-insecure-requests/, '')
    .trim();
}

// Shared modules import './lifetime.js', a plain signal for Node. The app manages its own lifetime
// per mount (src/lib/lifetime.ts), so point them there.
function lifetimeShim(): Plugin {
  const shim = resolve(here, 'src/lib/lifetime.ts');
  return {
    name: 'signal-lifetime-shim',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer?.startsWith(shared) && /(^|\/)lifetime\.js$/.test(source)) return shim;
      return null;
    }
  };
}

// The public status page is its own small entry (public.html). Cloudflare serves it at /public;
// `vite preview` and `vite dev` get the same clean URL here.
function publicPath(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url === '/public' || req.url?.startsWith('/public?'))
      req.url = req.url.replace('/public', '/public.html');
    next();
  };
  return {
    name: 'signal-public-path',
    configureServer(server) {
      server.middlewares.use(rewrite);
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite);
    }
  };
}

// version.json: a hash of the built files. Open pages poll it and update themselves after a deploy.
function versionFile(): Plugin {
  return {
    name: 'signal-version',
    apply: 'build',
    // After every other plugin, so the CSS and index.html are in the bundle too: a style-only
    // change must still give a new version, or open pages never pick it up.
    enforce: 'post',
    generateBundle(_options, bundle) {
      const hash = createHash('sha256');
      for (const name of Object.keys(bundle).sort()) {
        const item = bundle[name];
        hash.update(name);
        hash.update(item.type === 'chunk' ? item.code : item.source);
      }
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: `${JSON.stringify({ version: hash.digest('hex').slice(0, 16) }, null, 2)}\n`
      });
    }
  };
}

export default defineConfig({
  plugins: [lifetimeShim(), publicPath(), svelte(), versionFile()],
  resolve: {
    // Component tests mount Svelte in jsdom, which needs Svelte's browser build.
    conditions: process.env.VITEST ? ['browser'] : undefined,
    alias: [
      { find: /^\$shared\//, replacement: `${shared}/` },
      { find: /^\$lib\//, replacement: `${resolve(here, 'src/lib')}/` }
    ]
  },
  server: {
    port: Number(process.env.SIGNAL_DEV_PORT || 5183),
    strictPort: true,
    fs: { allow: [here, shared] },
    proxy: api
  },
  preview: {
    port: Number(process.env.SIGNAL_WEB_PORT || 4184),
    strictPort: true,
    proxy: api,
    headers: {
      'Content-Security-Policy': csp(),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    }
  },
  build: {
    target: 'es2022',
    // The polyfill would be an inline script, which the CSP forbids; every supported browser has
    // native modulepreload.
    modulePreload: { polyfill: false },
    cssCodeSplit: false,
    rolldownOptions: {
      // The dashboard and Board (index.html), and the public status page (public.html).
      input: { index: resolve(here, 'index.html'), public: resolve(here, 'public.html') },
      output: {
        // ECharts changes rarely: its own chunk keeps its hashed name (and the browser's cached
        // copy) across deploys, so an update only downloads the app's own code.
        codeSplitting: { groups: [{ name: 'echarts', test: /node_modules[\\/](echarts|zrender)[\\/]/ }] }
      }
    },
    sourcemap: false,
    chunkSizeWarningLimit: 600
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts']
  }
});
