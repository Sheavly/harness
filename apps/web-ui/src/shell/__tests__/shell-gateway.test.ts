import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAUNCH_FRAGMENT_KEY as GATEWAY_FRAGMENT_KEY } from '../../gateway/gateway.constants.js';
import { startGateway } from '../../gateway/start-gateway.helper.js';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { createBrowserFetch } from '../../testing/browser-fetch.fake.js';
import { BUILD_TIMEOUT_MS } from '../../testing/built-page.constants.js';
import { buildPage } from '../../testing/built-page.fake.js';
import { startRecordingBackend } from '../../testing/recording-backend.fake.js';
import { fakeShell } from '../../testing/shell-environment.fake.js';
import { loadServerStatus } from '../load-server-status.helper.js';
import { LAUNCH_FRAGMENT_KEY as SHELL_FRAGMENT_KEY } from '../shell.constants.js';

const HEALTH = { status: 'ok', serverVersion: '7.8.9', protocolVersion: '0.4.5' };

let removePage: () => Promise<void> = () => Promise.resolve();
let backend: Awaited<ReturnType<typeof startRecordingBackend>>;
let gateway: Awaited<ReturnType<typeof startGateway>>;
const unexpected: unknown[] = [];

beforeAll(async () => {
  const page = await buildPage();

  removePage = page.remove;
  backend = await startRecordingBackend({ token: BACKEND_TOKEN });
  backend.handle(({ response }) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(HEALTH));
  });
  gateway = await startGateway({
    backendUrl: `http://127.0.0.1:${backend.port}`,
    token: BACKEND_TOKEN,
    clientDir: page.clientDir,
    onUnexpectedError: (error) => unexpected.push(error),
  });
}, BUILD_TIMEOUT_MS);

afterAll(async () => {
  await gateway.close();
  await backend.close();
  await removePage();
});

/** The page's code run in a browser that talks real HTTP to the gateway. */
function openPage(params: { code?: string }) {
  const browser = createBrowserFetch({ origin: gateway.origin });
  const shell = fakeShell({
    origin: gateway.origin,
    ...(params.code !== undefined && { code: params.code }),
  });

  return { browser, shell, env: { ...shell.env, fetch: browser.fetch } };
}

/** The code of a fresh launch address, as the page's first import would have taken it. */
function launchCode(): string {
  return new URL(gateway.issueLaunchUrl()).hash.slice(`#${SHELL_FRAGMENT_KEY}=`.length);
}

describe('the built page and the real gateway', () => {
  it('serves the page and every script it names, under the gateway policy', async () => {
    const answer = await fetch(`${gateway.origin}/`);
    const html = await answer.text();
    const sources = [...html.matchAll(/<script[^>]* src="([^"]+)"/g)].map((match) => match[1]);

    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-security-policy')).toBe(
      securityHeaders()['content-security-policy'],
    );
    expect(sources).toHaveLength(1);

    for (const source of sources) {
      const script = await fetch(`${gateway.origin}${source}`);

      expect(script.status).toBe(200);
      expect(script.headers.get('content-type')).toContain('text/javascript');
      await script.arrayBuffer();
    }
  });

  it('uses the fragment key the gateway puts in the launch address', () => {
    expect(SHELL_FRAGMENT_KEY).toBe(GATEWAY_FRAGMENT_KEY);
    expect(new URL(gateway.issueLaunchUrl()).hash.startsWith(`#${SHELL_FRAGMENT_KEY}=`)).toBe(true);
  });

  it('opens with the launch address and shows the server version the backend gave', async () => {
    const { env, browser, shell } = openPage({ code: launchCode() });
    const before = backend.requests.length;

    expect(await loadServerStatus({ env })).toEqual({
      kind: 'ready',
      serverVersion: '7.8.9',
      protocolVersion: '0.4.5',
    });
    expect(shell.timesTaken()).toBe(1);
    expect(browser.cookieNames()).toEqual(['sheavly_ui']);
    expect(browser.exchanges.map((one) => `${one.method} ${new URL(one.url).pathname}`)).toEqual([
      'POST /session',
      'GET /api/health',
    ]);
    // The browser's cookie, origin and fetch metadata stop at the gateway; the backend sees a
    // request of the gateway's own making.
    const reached = backend.requests.slice(before);

    expect(reached.map((one) => one.url)).toEqual(['/health']);
    expect(reached[0]?.headers.cookie).toBeUndefined();
    expect(reached[0]?.headers.origin).toBeUndefined();
  });

  it('puts the backend token in nothing the browser sent or got', async () => {
    const { env, browser } = openPage({ code: launchCode() });

    await loadServerStatus({ env });

    expect(browser.exchanges).toHaveLength(2);

    for (const one of browser.exchanges) {
      const everything = JSON.stringify({
        url: one.url,
        sent: [...one.headers],
        got: [...one.responseHeaders],
        body: one.responseBody,
      });

      expect(everything).not.toContain(BACKEND_TOKEN);
      expect(one.headers.has('authorization')).toBe(false);
    }
  });

  it('says the link was used when the same launch address is opened again', async () => {
    const code = launchCode();

    expect((await loadServerStatus({ env: openPage({ code }).env })).kind).toBe('ready');
    expect((await loadServerStatus({ env: openPage({ code }).env })).kind).toBe('link-used');
  });

  it('says there is no session when it is opened with no code and no cookie', async () => {
    const before = backend.requests.length;
    const { env, browser } = openPage({});

    expect(await loadServerStatus({ env })).toEqual({ kind: 'no-session' });
    expect(browser.exchanges.map((one) => one.status)).toEqual([403]);
    expect(backend.requests.length).toBe(before);
  });

  it('shows no gateway failure as a crash', () => {
    expect(unexpected).toEqual([]);
  });
});
