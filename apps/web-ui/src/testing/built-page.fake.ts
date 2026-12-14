import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'vite';

const APP_ROOT = path.resolve(import.meta.dirname, '..', '..');

/**
 * The real page, built with the real `vite.config.mjs` into a temporary folder: what
 * `npm run build` writes to `dist/client`, without depending on whether anyone built it before the
 * test ran. `remove` deletes the folder. Tests only.
 */
export async function buildPage(): Promise<{ clientDir: string; remove: () => Promise<void> }> {
  const root = await mkdtemp(path.join(tmpdir(), 'web-ui-bundle-'));
  const clientDir = path.join(root, 'client');

  // Vitest runs with NODE_ENV=test, which Vite would keep and React would build its development
  // bundle for: the page is built as `npm run build` builds it, in production mode.
  const previous = process.env.NODE_ENV;

  process.env.NODE_ENV = 'production';

  try {
    await build({
      root: APP_ROOT,
      configFile: path.join(APP_ROOT, 'vite.config.mjs'),
      mode: 'production',
      logLevel: 'silent',
      build: { outDir: clientDir, emptyOutDir: true },
    });
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }

  return { clientDir, remove: () => rm(root, { recursive: true, force: true }) };
}
