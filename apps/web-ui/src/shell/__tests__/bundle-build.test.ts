import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONTENT_TYPES,
  MAX_STATIC_FILE_BYTES,
  MAX_STATIC_FILES,
  SERVABLE_NAME,
} from '../../static-files/static-files.constants.js';
import { loadStaticManifest } from '../../static-files/static-files.helper.js';

const APP_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const BUILD_TIMEOUT_MS = 180_000;

let scratch = '';
let clientDir = '';
let files: string[] = [];

async function listFiles(directory: string, prefix = ''): Promise<string[]> {
  const found: string[] = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = `${prefix}/${entry.name}`;

    if (entry.isDirectory()) {
      found.push(...(await listFiles(path.join(directory, entry.name), name)));
    } else found.push(name);
  }

  return found.sort();
}

async function text(name: string): Promise<string> {
  return readFile(path.join(clientDir, name), 'utf8');
}

// The real build with the real config, into a scratch folder: what `npm run build` writes to
// `dist/client`, without depending on whether someone built it before this test ran.
beforeAll(async () => {
  scratch = await mkdtemp(path.join(tmpdir(), 'web-ui-bundle-'));
  clientDir = path.join(scratch, 'client');
  await build({
    root: APP_ROOT,
    configFile: path.join(APP_ROOT, 'vite.config.mjs'),
    logLevel: 'silent',
    build: { outDir: clientDir, emptyOutDir: true },
  });
  files = await listFiles(clientDir);
}, BUILD_TIMEOUT_MS);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('the built page under a policy with no inline code', () => {
  it('has an index.html whose every script is an external file the build wrote', async () => {
    const html = await text('index.html');
    const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];

    expect(tags.length).toBeGreaterThan(0);

    for (const [, attributes = '', body = ''] of tags) {
      const source = /\bsrc="([^"]+)"/.exec(attributes)?.[1];

      expect(body.trim()).toBe('');
      expect(source).toMatch(/^\/assets\/[A-Za-z0-9_-]+\.js$/);
      expect(files).toContain(source);
    }
  });

  it('has no inline style, no style attribute and no inline event handler', async () => {
    const html = await text('index.html');

    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
  });

  it('writes no source map and no file that points at one', async () => {
    expect(files.filter((file) => file.endsWith('.map'))).toEqual([]);

    for (const file of files.filter((name) => name.endsWith('.js'))) {
      expect(await text(file)).not.toMatch(/sourceMappingURL/);
    }
  });

  it('hashes every asset name, so a changed file is a new URL', () => {
    const assets = files.filter((file) => file.startsWith('/assets/'));

    expect(assets.length).toBeGreaterThan(0);

    for (const asset of assets) expect(asset).toMatch(/-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/);
  });
});

describe('the built page as the gateway reads it', () => {
  it('has only files the static server accepts, by name, extension, count and size', async () => {
    expect(files.length).toBeLessThanOrEqual(MAX_STATIC_FILES);

    for (const file of files) {
      expect(
        file
          .split('/')
          .slice(1)
          .every((part) => SERVABLE_NAME.test(part)),
      ).toBe(true);
      expect(Object.keys(CONTENT_TYPES)).toContain(path.extname(file).slice(1));
      expect((await stat(path.join(clientDir, file))).size).toBeLessThanOrEqual(
        MAX_STATIC_FILE_BYTES,
      );
    }
  });

  it('is loaded whole: nothing the build wrote is silently left out of the list', async () => {
    const manifest = await loadStaticManifest({ clientDir });

    expect([...manifest.keys()].filter((key) => key !== '/').sort()).toEqual(files);
    expect(manifest.get('/')).toBe(manifest.get('/index.html'));
  });
});
