import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONTENT_TYPES,
  MAX_STATIC_FILE_BYTES,
  MAX_STATIC_FILES,
  SERVABLE_NAME,
} from '../../static-files/static-files.constants.js';
import { loadStaticManifest } from '../../static-files/static-files.helper.js';
import { BUILD_TIMEOUT_MS } from '../../testing/built-page.constants.js';
import { buildPage } from '../../testing/built-page.fake.js';

let removePage: () => Promise<void> = () => Promise.resolve();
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

// The real build with the real config, into a scratch folder.
beforeAll(async () => {
  const page = await buildPage();

  clientDir = page.clientDir;
  removePage = page.remove;
  files = await listFiles(clientDir);
}, BUILD_TIMEOUT_MS);

afterAll(async () => {
  await removePage();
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

// Everything the build wrote is sent to anyone who opens the page, so none of it may carry the
// build machine, an environment read, code made from a string or a development build of React.
const FORBIDDEN_IN_BUNDLE: [string, RegExp][] = [
  ['process.env', /process\.env/],
  ['import.meta.env', /import\.meta\.env/],
  ['a Node global', /\bprocess\.(?:cwd|argv|versions?|platform)\b/],
  ['the repository path', new RegExp(path.resolve(import.meta.dirname, '../../../../..'))],
  ['a home folder', /\/home\/[a-z_][\w-]*\//],
  ['a macOS home folder', /\/Users\/[A-Za-z_][\w-]*\//],
  ['a Windows path', /\b[A-Z]:\\(?:Users|Windows|Program Files)/],
  ['a source map pointer', /sourceMappingURL/],
  ['new Function', /new Function\s*\(/],
  ['an eval call', /(?<![\w.$])eval\s*\(/],
  ['a bearer token', /Bearer\s+[A-Za-z0-9._~+/-]{8,}/],
  [
    'a secret-like prefix',
    /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|xox[bp]-[A-Za-z0-9-]{10,})/,
  ],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['the axe-core test library', /axe-core|axe\.run\b|dequelabs/i],
  ['a development React build', /react\.development|react-dom\.development|react_jsx-dev-runtime/],
  ['the development warning of React', /Download the React DevTools/],
];

describe('the built page is the production bundle and carries nothing of the build machine', () => {
  it.each(FORBIDDEN_IN_BUNDLE)('has no %s in any file it wrote', async (_name, pattern) => {
    for (const file of files) expect(await text(file), file).not.toMatch(pattern);
  });

  // The page today is 635 KB of JavaScript: the views, and the runtime's presenters with the
  // markdown normaliser they make a reply's components with. A test library that slipped into the
  // entry (axe-core alone is about 540 KB minified) would take it past 1.1 MB, so the ceiling
  // sits above the page that holds the conversation and well below that. It protects against a
  // dependency nobody meant to ship, not against ordinary growth: raise it in the change that adds
  // the code, with the new size in the commit message.
  const MAX_JS_BYTES = 760_000;

  it('ships a bounded amount of JavaScript, which a test library in the entry would break', async () => {
    const sizes = await Promise.all(
      files
        .filter((file) => file.endsWith('.js'))
        .map(async (file) => Buffer.byteLength(await text(file))),
    );
    const total = sizes.reduce((sum, size) => sum + size, 0);

    expect(total).toBeGreaterThan(100_000);
    expect(total).toBeLessThan(MAX_JS_BYTES);
  });

  it('is the production build of React: no development-only checks, a minified bundle', async () => {
    const bundle = await Promise.all(
      files.filter((file) => file.endsWith('.js')).map((file) => text(file)),
    );
    const code = bundle.join('\n');

    expect(code).toContain('react.transitional.element');
    expect(code).not.toMatch(/Warning: |Each child in a list should have a unique/);
    expect(code.split('\n').length).toBeLessThan(code.length / 200);
  });
});

describe('the order the built page evaluates its code in', () => {
  // The text of LAUNCH_CAPTURE_MARKER, kept here as a copy on purpose: changing the source means
  // changing this, which is the review. React's and zod's own code have stable strings of theirs.
  const CAPTURE = 'sheavly-launch-capture: there is no window to read the address from';
  const REACT = 'react.transitional.element';
  const ZOD = '$ZodType';

  it('puts the launch capture before React and before zod in the entry chunk', async () => {
    const chunks = files.filter((file) => file.endsWith('.js'));

    expect(chunks).toHaveLength(1);

    const code = await text(chunks[0] ?? '');
    const capture = code.indexOf(CAPTURE);

    expect(capture).toBeGreaterThanOrEqual(0);
    expect(code.indexOf(REACT)).toBeGreaterThan(capture);
    expect(code.indexOf(ZOD)).toBeGreaterThan(capture);
  });
});

describe("the built page's one stylesheet, under a policy that allows only files of its own origin", () => {
  const sheets = () => files.filter((file) => file.endsWith('.css'));

  it('writes exactly one stylesheet, with a hashed name, and the page links it as a file', async () => {
    const html = await text('index.html');
    const links = [...html.matchAll(/<link\b([^>]*)>/gi)].filter(([, attributes = '']) =>
      /\brel="stylesheet"/.test(attributes),
    );

    expect(sheets()).toHaveLength(1);
    expect(sheets()[0]).toMatch(/^\/assets\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.css$/);
    expect(links).toHaveLength(1);
    expect(/\bhref="([^"]+)"/.exec(links[0]?.[1] ?? '')?.[1]).toBe(sheets()[0]);
  });

  it('carries every tone, gap and class the components are written for', async () => {
    const css = await text(sheets()[0] ?? '');

    for (const word of ['neutral', 'muted', 'accent', 'info', 'success', 'warning', 'danger']) {
      expect(css).toContain(`data-tone=${word}`);
    }

    for (const selector of ['.sw-stack', '.sw-section', '.sw-view', ':focus-visible']) {
      expect(css).toContain(selector);
    }
  });

  it('loads nothing: no url(), no @import, no inline data', async () => {
    const css = await text(sheets()[0] ?? '');

    expect(css).not.toMatch(/url\s*\(/i);
    expect(css).not.toMatch(/@import/i);
    expect(css).not.toMatch(/data:/i);
  });

  it('is served as CSS by the gateway, from the list it holds in memory', async () => {
    const manifest = await loadStaticManifest({ clientDir });

    expect(manifest.get(sheets()[0] ?? '')?.type).toBe('text/css; charset=utf-8');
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
