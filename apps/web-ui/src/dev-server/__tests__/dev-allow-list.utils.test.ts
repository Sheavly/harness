import { describe, expect, it } from 'vitest';
import { DEV_ALLOW_LIST } from '../dev-allow-list.constants.js';
import { devAllowEntry } from '../dev-allow-list.utils.js';

/** Splits a target the way the request checks do: the path, and the query with its `?`. */
function entryOf(target: string): string | undefined {
  const at = target.indexOf('?');
  const path = at === -1 ? target : target.slice(0, at);
  const query = at === -1 ? '' : target.slice(at);

  return devAllowEntry({ path, query, viteEnvPath: REPO_FS })?.name;
}

// The one /@fs/ path of the list: where the Vite of this (made-up) machine keeps its env.mjs.
const REPO_FS = '/@fs/home/dev/repo/node_modules/vite/dist/client/env.mjs';

// One row per entry of the list: what the page's module graph really requests (measured in a real
// browser) and the form Vite's client adds on an update.
const ALLOWED: [string, string[]][] = [
  ['the page', ['/', '/index.html']],
  ["Vite's client", ['/@vite/client']],
  ['the React Refresh runtime', ['/@react-refresh']],
  ["Vite's env module", [REPO_FS]],
  [
    "the page's source",
    [
      '/src/shell/main.ts',
      '/src/shell/app.component.tsx',
      '/src/shell/exchange-code.helper.ts?t=1797277348158',
      '/src/errors/shell.errors.ts',
    ],
  ],
  [
    "the catalogue's stylesheet",
    ['/src/catalogue/catalogue.css', '/src/catalogue/catalogue.css?t=1797277348158'],
  ],
  [
    'the dependency cache',
    [
      '/node_modules/.vite/deps/react.js?v=6eb2fa7e',
      '/node_modules/.vite/deps/@sheavly_client_client_client__helper.js?v=6eb2fa7e',
      '/node_modules/.vite/deps/rolldown-runtime-Cl9McFps.js?v=6eb2fa7e',
    ],
  ],
];

describe('what the gateway forwards to the dev server', () => {
  it('has one row of the table below for every entry of the list, and no other', () => {
    expect(ALLOWED.map(([name]) => name)).toEqual(DEV_ALLOW_LIST.map((entry) => entry.name));
  });

  it.each(ALLOWED)('allows %s, in every form the page asks for', (name, targets) => {
    for (const target of targets) expect(entryOf(target)).toBe(name);
  });
});

describe('what the gateway never forwards to the dev server', () => {
  it.each([
    ['a file anywhere on the disk', '/@fs/etc/passwd'],
    ['a file of the repository', '/@fs/home/dev/repo/package.json'],
    ['a file of the app', '/@fs/home/dev/repo/apps/web-ui/package.json'],
    ['a file of another package', '/@fs/home/dev/repo/packages/client/src/client/client.helper.ts'],
    [
      'a file of Vite other than its env module',
      '/@fs/home/dev/repo/node_modules/vite/package.json',
    ],
    ['the env module with a query', `${REPO_FS}?raw`],
    ['the env module in upper case', REPO_FS.toUpperCase()],
    ['the env module with a trailing dot', `${REPO_FS}.`],
    ['the env module with an escape', '/%40fs/home/dev/repo/node_modules/vite/dist/client/env.mjs'],
    ['an escaped slash after /@fs', '/@fs%2fetc/passwd'],
    ['a doubled slash after /@fs', '/@fs//etc/passwd'],
    ['the spelling /@FS/', '/@FS/etc/passwd'],
    [
      'an env.mjs in another directory that looks like Vite',
      '/@fs/zzz/node_modules/vite/dist/client/env.mjs',
    ],
    ['an env.mjs in a directory under /tmp', '/@fs/tmp/x/node_modules/vite/dist/client/env.mjs'],
    ['an env.mjs one folder deeper', '/@fs/home/dev/repo/a/node_modules/vite/dist/client/env.mjs'],
    [
      'another file of the same folder',
      '/@fs/home/dev/repo/node_modules/vite/dist/client/client.mjs',
    ],
    ['another file name for env', '/@fs/home/dev/repo/node_modules/vite/dist/client/env.js'],
    [
      'a dot segment that lands on it',
      '/@fs/home/dev/repo/node_modules/vite/dist/client/../client/env.mjs',
    ],
    ['the path with a trailing slash', `${REPO_FS}/`],
    ['the path as a prefix of a longer one', `${REPO_FS}x`],
    ['the path with another folder before it', REPO_FS.replace('/@fs', '/@fs/x')],
  ])('refuses /@fs/ as %s', (_name, target) => {
    expect(entryOf(target)).toBeUndefined();
  });

  it.each([
    ['the editor launcher', '/__open-in-editor?file=/etc/hosts'],
    ['the stack frame launcher', '/__open-stack-frame-in-editor?file=/etc/hosts'],
    ['the ping', '/__vite_ping'],
    ['anything that starts with two underscores', '/__anything'],
    ['an internal module id', '/@id/__x00__vite/preload-helper'],
    ['a plugin id', '/@id/virtual:something'],
    ["Vite's own env route", '/@vite/env'],
  ])('refuses %s', (_name, target) => {
    expect(entryOf(target)).toBeUndefined();
  });

  it.each([
    ['package.json', '/package.json'],
    ['the Vite config', '/vite.config.mjs'],
    ['a tsconfig', '/tsconfig.json'],
    ['the lock file', '/package-lock.json'],
    ['the README', '/README.md'],
    ['the index file with a query', '/index.html?raw'],
    ['the page with a query', '/?raw'],
    ['the favicon', '/favicon.ico'],
  ])('refuses a file at the app root: %s', (_name, target) => {
    expect(entryOf(target)).toBeUndefined();
  });

  it.each([
    ['a dot file', '/.env'],
    ['a dot file in a folder', '/src/shell/.env.ts'],
    ['a dot folder', '/.git/config'],
    ['a dot folder in the source', '/src/.hidden/a.ts'],
    ['a dot file in the dependency cache', '/node_modules/.vite/deps/.secret.js?v=6eb2fa7e'],
    ['a dot file as the module', '/src/shell/.a.ts'],
  ])('refuses %s', (_name, target) => {
    expect(entryOf(target)).toBeUndefined();
  });

  it.each([
    ['the cache without its hash', '/node_modules/.vite/deps/react.js'],
    ['the cache with a long hash', '/node_modules/.vite/deps/react.js?v=6eb2fa7e00'],
    ['the cache with another file type', '/node_modules/.vite/deps/react.js.map?v=6eb2fa7e'],
    ['a package in node_modules', '/node_modules/zod/package.json'],
    ['a package source in node_modules', '/node_modules/react/index.js'],
    ['the cache metadata', '/node_modules/.vite/deps/_metadata.json?v=6eb2fa7e'],
    ['another cache folder', '/node_modules/.vite/other/a.js?v=6eb2fa7e'],
    ['node_modules itself', '/node_modules/'],
  ])('refuses node_modules as %s', (_name, target) => {
    expect(entryOf(target)).toBeUndefined();
  });

  it.each([
    ['the raw bytes', '/src/shell/main.ts?raw'],
    ['a URL', '/src/shell/main.ts?url'],
    ['inline', '/src/shell/main.ts?inline'],
    ['a worker', '/src/shell/main.ts?worker'],
    ['a shared worker', '/src/shell/main.ts?sharedworker'],
    ['an import marker', '/src/shell/main.ts?import'],
    ['a time that is not digits', '/src/shell/main.ts?t=abc'],
    ['a time with another parameter', '/src/shell/main.ts?t=1&raw'],
    ['a time that is too long', '/src/shell/main.ts?t=12345678901234567'],
    ['an empty query', '/src/shell/main.ts?'],
    ['a query on the page', '/?t=1'],
  ])('refuses the source with a query that asks for %s', (_name, target) => {
    expect(entryOf(target)).toBeUndefined();
  });

  it.each([
    ['another stylesheet of the folder', '/src/catalogue/other.css'],
    ['a component of the folder', '/src/catalogue/section.component.tsx'],
    ['a script of the folder', '/src/catalogue/tone.utils.ts'],
    ['the stylesheet as raw bytes', '/src/catalogue/catalogue.css?raw'],
    ['the stylesheet inline', '/src/catalogue/catalogue.css?inline'],
    ['the stylesheet as a URL', '/src/catalogue/catalogue.css?url'],
    ['the stylesheet fetched direct', '/src/catalogue/catalogue.css?direct'],
    ['the stylesheet with a time and another parameter', '/src/catalogue/catalogue.css?t=1&raw'],
    ['the stylesheet in upper case', '/src/catalogue/CATALOGUE.CSS'],
    ['the stylesheet with a trailing dot', '/src/catalogue/catalogue.css.'],
    ['the stylesheet in a deeper folder', '/src/catalogue/deep/catalogue.css'],
    ['a stylesheet in the shell folder', '/src/shell/catalogue.css'],
  ])("refuses the catalogue's folder as %s", (_name, target) => {
    expect(entryOf(target)).toBeUndefined();
  });

  it.each([
    ['upper case in the folder', '/SRC/shell/main.ts'],
    ['upper case in the name', '/src/shell/MAIN.TS'],
    ['a trailing dot', '/src/shell/main.ts.'],
    ['a folder the page does not use', '/src/gateway/gateway.service.ts'],
    ['the proxy', '/src/proxy/proxy.helper.ts'],
    ['a test folder', '/src/shell/__tests__/app.component.test.tsx'],
    ['a testing folder', '/src/testing/gateway-fixture.fake.ts'],
    ['a file deeper in the page folder', '/src/shell/deep/a.ts'],
    ['a file of another type', '/src/shell/logo.svg'],
    ['the source folder itself', '/src/shell/'],
    ['the source root', '/src/main.ts'],
    ['an escape in the name', '/src/shell/a%2eb.ts'],
    ['a space', '/src/shell/a b.ts'],
    ['a semicolon', '/src/shell/a;b.ts'],
  ])('refuses the source as %s', (_name, target) => {
    expect(entryOf(target)).toBeUndefined();
  });
});
