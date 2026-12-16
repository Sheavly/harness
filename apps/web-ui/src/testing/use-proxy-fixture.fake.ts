import { afterEach, beforeEach } from 'vitest';
import { startProxyFixture } from './proxy-fixture.fake.js';

type ProxyFixture = Awaited<ReturnType<typeof startProxyFixture>>;

/**
 * For a test file that drives the proxy: starts a recording backend with the proxy in front of it
 * before each test and closes both after it. What it returns stands for the fixture of the
 * running test: `backend`, `port`, `send` and `open` as in `startProxyFixture`, and `restart`,
 * which replaces the fixture with one made with other options (a stale token, small limits). Call
 * it at the top of the file. Tests only.
 */
export function useProxyFixture() {
  let current: ProxyFixture | undefined;
  const running = () => {
    if (current === undefined) throw new Error('No proxy fixture: only inside a test');

    return current;
  };

  beforeEach(async () => {
    current = await startProxyFixture();
  });

  afterEach(async () => {
    await current?.close();
    current = undefined;
  });

  return {
    get backend() {
      return running().backend;
    },
    get port() {
      return running().port;
    },
    send: (...call: Parameters<ProxyFixture['send']>) => running().send(...call),
    open: (...call: Parameters<ProxyFixture['open']>) => running().open(...call),
    restart: async (params: Parameters<typeof startProxyFixture>[0]) => {
      await current?.close();
      current = await startProxyFixture(params);
    },
  };
}
