import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

// The production page is served under a policy with no inline script and no inline style
// (`src/security-headers`), so this build must emit only files: the entry script, hashed assets,
// and nothing written into index.html.
export default defineConfig({
  plugins: [react()],
  // The workspaces' own TypeScript source (the `@sheavly/source` export condition), as the tests
  // read it, so the page builds without building `@sheavly/client` first. The default conditions
  // stay: setting `conditions` replaces them.
  resolve: { conditions: [...defaultClientConditions, '@sheavly/source'] },
  // `npm run dev` is the dev server the gateway proxies to (`startGateway({ devServer })`). It
  // listens on loopback only and fails rather than move to another port, so the address the gateway
  // is given is the address it has. The browser never talks to it: the page and its hot-update
  // socket go through the gateway, whose origin the Vite client uses for both.
  //
  // What the gateway forwards to this server is its own allow-list (`src/dev-server`); `fs` is the
  // second layer, in case something past that list ever reaches Vite: the files Vite may serve are
  // the app's own folder and nothing else (not the repository root, which is Vite's default), and
  // no dot file, key or certificate.
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: { strict: true, allow: ['.'], deny: ['**/.*', '**/*.{crt,pem,key}'] },
  },
  // The workspace packages the page imports live outside the app's folder. Vite would serve them
  // from `/@fs/<path>`, which the gateway refuses and `fs.allow` above does not cover, so they are
  // bundled into Vite's dependency cache (`/node_modules/.vite/deps`) like any package. Editing
  // them in dev needs a restart of the dev server; the page's own source hot-updates.
  optimizeDeps: {
    include: ['@sheavly/client/client/client.helper', '@sheavly/client/errors/client.errors'],
  },
  build: {
    // The folder the gateway serves (`loadStaticManifest`). It is below `dist/`, which `tsc -b`
    // also writes, but `tsc -b` never touches this folder and Vite empties only this one, so a
    // rebuild leaves no stale hashed file behind (the gateway refuses a build with too many files).
    outDir: 'dist/client',
    emptyOutDir: true,
    // The polyfill for `modulepreload` is extra script in the entry; the browsers the page
    // supports have the feature, and the page has no module to preload but its entry.
    modulePreload: { polyfill: false },
    // A source map is a file the gateway would serve to anyone with the page, and it holds the
    // source. Nothing in the build needs it, so none is written.
    sourcemap: false,
    // CSS stays a file: an inline style is refused by the page's policy.
    cssCodeSplit: true,
    // Assets are never inlined as `data:` URLs: the policy lists no `data:` source.
    assetsInlineLimit: 0,
  },
});
