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
