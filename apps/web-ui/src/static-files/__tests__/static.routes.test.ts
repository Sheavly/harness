import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { startGuardedServer } from '../../testing/guarded-server.fake.js';
import { makePageFolder } from '../../testing/page-folder.fake.js';
import { sendRaw } from '../../testing/raw-request.fake.js';
import { loadStaticManifest } from '../static-files.helper.js';
import { handlePage } from '../static.routes.js';

let port: number;
let secret: string;
let stop: () => Promise<void>;
let removeFolder: () => Promise<void>;

beforeEach(async () => {
  const folder = await makePageFolder({
    files: {
      'index.html': '<!doctype html><title>Sheavly</title>',
      'assets/app-3f2a.js': 'console.log(1)',
      'assets/app.css': 'body{}',
      'assets/logo.svg': '<svg/>',
      '.secret-dotfile': 'DOTFILE-CONTENT',
      '.hidden.js': 'DOTFILE-CONTENT',
    },
    links: { 'assets/leak.txt': 'outside/secret.txt', 'assets/outside': 'outside' },
  });
  const manifest = await loadStaticManifest({ clientDir: folder.clientDir });
  const server = await startGuardedServer({
    onAllowed: ({ response, checked }) => {
      handlePage({ response, manifest, path: checked.path });
    },
  });

  ({ port } = server);
  secret = folder.secret;
  stop = server.close;
  removeFolder = folder.remove;
});

afterEach(async () => {
  await stop();
  await removeFolder();
});

function get(params: { target: string; method?: string; extra?: string[] }) {
  const { target, method = 'GET', extra = [] } = params;

  return sendRaw({ port, method, target, headers: ['Host', `127.0.0.1:${port}`, ...extra] });
}

describe('the page', () => {
  it.each([
    ['/', 'text/html; charset=utf-8', '<!doctype html><title>Sheavly</title>'],
    ['/index.html', 'text/html; charset=utf-8', '<!doctype html><title>Sheavly</title>'],
    ['/assets/app-3f2a.js', 'text/javascript; charset=utf-8', 'console.log(1)'],
    ['/assets/app.css', 'text/css; charset=utf-8', 'body{}'],
    ['/assets/logo.svg', 'image/svg+xml', '<svg/>'],
  ])(
    'serves %s with its type and the security headers, never cached',
    async (target, type, text) => {
      const answer = await get({ target });

      expect(answer.status).toBe(200);
      expect(answer.body).toBe(text);
      expect(answer.headers['content-type']).toBe(type);
      expect(answer.headers['content-length']).toBe(String(Buffer.byteLength(text)));

      for (const [name, value] of Object.entries(securityHeaders())) {
        expect(answer.headers[name]).toBe(value);
      }

      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.headers['set-cookie']).toBeUndefined();
    },
  );

  it('answers HEAD with the headers and no body', async () => {
    const answer = await get({ target: '/', method: 'HEAD' });

    expect(answer.status).toBe(200);
    expect(answer.body).toBe('');
    expect(answer.headers['content-length']).toBe('37');
    expect(answer.headers['content-security-policy']).toBe(
      securityHeaders()['content-security-policy'],
    );
  });

  it('is served to a navigation with no fetch metadata, the same origin or none, not cross-site', async () => {
    for (const site of [[], ['Sec-Fetch-Site', 'none'], ['Sec-Fetch-Site', 'same-origin']]) {
      expect((await get({ target: '/', extra: site })).status).toBe(200);
    }

    for (const site of ['cross-site', 'same-site']) {
      expect((await get({ target: '/', extra: ['Sec-Fetch-Site', site] })).status).toBe(403);
    }
  });
});

describe('a path that names no listed file', () => {
  it.each([
    ['an unknown file', '/nothing.js'],
    ['a folder', '/assets'],
    ['a dotfile', '/.secret-dotfile'],
    ['a dotfile of a servable type', '/.hidden.js'],
    ['a link to a file outside the page', '/assets/leak.txt'],
    ['a file inside a link to a folder outside the page', '/assets/outside/secret.txt'],
    ['a file with another case', '/ASSETS/app.css'],
    ['the manifest itself, by a key that is not a path', '/constructor'],
    ['a prototype name', '/__proto__'],
    ['a file with a query string for a different path', '/nothing?x=/index.html'],
  ])('gets the one fixed 404 for %s, with the security headers', async (_name, target) => {
    const answer = await get({ target });

    expect(answer.status).toBe(404);
    expect(answer.body).toBe('{"error":{"code":"not_found"}}');
    expect(answer.body).not.toContain(secret);

    for (const [name, value] of Object.entries(securityHeaders())) {
      expect(answer.headers[name]).toBe(value);
    }
  });

  it.each([
    '/../package.json',
    '/%2e%2e/package.json',
    '/%2E%2E/package.json',
    '/assets/../index.html',
    '/assets/%2e%2e/index.html',
    '/assets/..%2findex.html',
    '/..%5cpackage.json',
    '/assets\\..\\index.html',
    '/%00',
    '/index.html%00.png',
    '//etc/passwd',
    '/assets//app.css',
    '/assets/',
    '/index.html/',
    '/./index.html',
    'http://evil.test/index.html',
    '/assets/app.css#x',
  ])('is refused by the checks before any lookup: %s', async (target) => {
    const answer = await get({ target });

    expect(answer.status).toBe(403);
    expect(answer.body).toBe('{"error":{"code":"forbidden"}}');
    expect(answer.body).not.toContain(secret);
  });
});

describe('a method the page does not take', () => {
  it.each(['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE'])(
    '%s is refused',
    async (method) => {
      const answer = await get({ target: '/', method });

      expect(answer.status).toBe(403);
    },
  );
});
