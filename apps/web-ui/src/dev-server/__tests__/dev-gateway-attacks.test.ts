import { describe, expect, it } from 'vitest';
import { DEV_ALLOW_LIST } from '../dev-allow-list.constants.js';
import { resolveViteEnvPath } from '../vite-env-path.helper.js';
import { useDevGateway } from '../../testing/use-dev-gateway.fake.js';

const gateway = useDevGateway();

// The exact URL of the env.mjs of the Vite installed here: the one /@fs/ URL the gateway forwards.
const REPO_ENV = resolveViteEnvPath();
// The same file name and tail in a directory of another name, as a probe tried against real Vite.
const ENV_IN_OTHER_DIR = '/@fs/zzz/node_modules/vite/dist/client/env.mjs';

// The paths a reviewer asked a dev-mode gateway for, and got a 200 from Vite for, before the
// allow-list: each is now answered by the gateway alone, and the fake Vite below records
// everything it receives, so "Vite was never asked" is what these tests check.
const ATTACKS: [string, string][] = [
  ['/@fs/ of /etc/passwd', '/@fs/etc/passwd'],
  ['/@fs/ of a file of the repository', '/@fs/home/dev/repo/package.json'],
  ['env.mjs in a directory of another name', ENV_IN_OTHER_DIR],
  ['env.mjs under /tmp', '/@fs/tmp/node_modules/vite/dist/client/env.mjs'],
  ['the real env.mjs with a dot segment', REPO_ENV.replace('/env.mjs', '/../client/env.mjs')],
  ['another file of the real Vite client folder', REPO_ENV.replace('env.mjs', 'client.mjs')],
  ['the real env.mjs asked as raw bytes', `${REPO_ENV}?raw`],
  ['/@id/ of an internal module', '/@id/__x00__vite/preload-helper'],
  ['the editor launcher', '/__open-in-editor?file=/etc/hosts'],
  ['the stack frame launcher', '/__open-stack-frame-in-editor?file=/etc/hosts'],
  ['the Vite config', '/vite.config.mjs'],
  ['package.json', '/package.json'],
  ['the source as raw bytes', '/src/shell/main.ts?raw'],
  ['the source as a URL', '/src/shell/main.ts?url'],
  ['a worker of the source', '/src/shell/main.ts?worker'],
  ['a dot file', '/.env'],
  ['a dot folder', '/.git/config'],
  ['a dot file in the page source', '/src/shell/.env.ts'],
  ['a dot file as the module', '/src/shell/.a.ts'],
  ['the dependency cache with no hash', '/node_modules/.vite/deps/x.js'],
  ['a package of node_modules', '/node_modules/zod/package.json'],
  ['/@fs/ with an escaped @', '/%40fs/etc/passwd'],
  ['/@fs/ with an escaped slash', '/@fs%2fetc/passwd'],
  ['/@fs/ with a NUL', '/@fs/etc/passwd%00'],
  ['the source in upper case', '/SRC/shell/main.ts'],
  ['the source with a trailing dot', '/src/shell/main.ts.'],
  ['the source folder of the gateway', '/src/gateway/gateway.service.ts'],
  ['a dot segment', '/src/./shell/main.ts'],
  ['a path that goes up', '/src/shell/../../package.json'],
  ['an escaped dot-dot', '/a/%2e%2e/b'],
  ['the favicon', '/favicon.ico'],
];

describe('the paths that gave a stranger Vite\u2019s files', () => {
  it.each(ATTACKS)('are refused, with Vite never asked: %s', async (_name, target) => {
    const { fixture, dev } = gateway;

    for (const cookie of [undefined, gateway.cookie()]) {
      const answer = await fixture().send({
        method: 'GET',
        target,
        site: null,
        origin: null,
        cookie,
      });

      expect([403, 404]).toContain(answer.status);
      expect(['{"error":{"code":"forbidden"}}', '{"error":{"code":"not_found"}}']).toContain(
        answer.body,
      );
      expect(answer.headers.location).toBeUndefined();
    }

    expect(dev().requests).toEqual([]);
  });

  it('are refused with the same fixed 404 whatever the method, HEAD included', async () => {
    const answer = await gateway
      .fixture()
      .send({ method: 'HEAD', target: '/@fs/etc/passwd', site: null, origin: null });

    expect(answer.status).toBe(404);
    expect(gateway.dev().requests).toEqual([]);
  });

  it('are refused for a browser that sends a fetch, as a page would', async () => {
    const answer = await gateway.fixture().send({
      method: 'GET',
      target: '/__open-in-editor?file=/etc/hosts',
      cookie: gateway.cookie(),
      site: 'same-origin',
    });

    expect(answer.status).toBe(404);
    expect(answer.body).toBe('{"error":{"code":"not_found"}}');
    expect(gateway.dev().requests).toEqual([]);
  });
});

// One request for each entry of the list, as the page's graph makes it: it reaches Vite exactly as
// sent, and nothing else does.
const GRAPH: Record<string, string> = {
  'the page': '/',
  "Vite's client": '/@vite/client',
  'the React Refresh runtime': '/@react-refresh',
  "Vite's env module": REPO_ENV,
  "the page's source": '/src/shell/server-status-text.component.tsx?t=1797277348158',
  "the catalogue's stylesheet": '/src/catalogue/catalogue.css?t=1797277348158',
  'the dependency cache': '/node_modules/.vite/deps/react-dom_client.js?v=6eb2fa7e',
};

describe('what the page\u2019s own graph requests', () => {
  it('has one request for every entry of the allow-list', () => {
    expect(Object.keys(GRAPH)).toEqual(DEV_ALLOW_LIST.map((entry) => entry.name));
  });

  it.each(Object.entries(GRAPH))('reaches Vite with no session: %s', async (_name, target) => {
    const answer = await gateway
      .fixture()
      .send({ method: 'GET', target, site: null, origin: null });

    expect(answer.status).toBe(200);
    expect(gateway.dev().requests.map((seen) => seen.url)).toEqual([target]);
  });
});
