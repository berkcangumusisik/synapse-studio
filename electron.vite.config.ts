import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

// The production CSP in index.html is strict. The dev server needs inline scripts (React refresh) and a
// websocket to 127.0.0.1 for hot reload, so only `serve` mode relaxes it.
const devCsp = (): Plugin => ({
  name: 'synapse-dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) =>
    html.replace(
      /<meta http-equiv="Content-Security-Policy" content="[^"]*"/,
      `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; connect-src 'self' ws://127.0.0.1:*; base-uri 'none'; form-action 'none'"`,
    ),
});

const shared = { '@shared': resolve('src/shared') };

export default defineConfig({
  main: {
    resolve: { alias: shared },
    build: {
      rollupOptions: {
        input: { index: resolve('src/main/index.ts'), core: resolve('src/core/index.ts') },
      },
    },
  },
  preload: {
    resolve: { alias: shared },
    build: { rollupOptions: { input: { index: resolve('src/preload/index.ts') }, output: { format: 'cjs' } } },
  },
  renderer: {
    root: 'src/renderer',
    resolve: { alias: shared },
    plugins: [react(), devCsp()],
    server: { host: '127.0.0.1', strictPort: false },
    // The CSP allows fonts from the app itself only, so none may be inlined as data: URLs.
    build: { assetsInlineLimit: 0, rollupOptions: { input: resolve('src/renderer/index.html') } },
  },
});
