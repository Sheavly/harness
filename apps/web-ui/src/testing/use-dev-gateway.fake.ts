import { afterEach, beforeEach } from 'vitest';
import type { GatewayLimits } from '../gateway/gateway.types.js';
import { startDevServer } from './dev-server.fake.js';
import { startGatewayFixture } from './gateway-fixture.fake.js';

/**
 * For a test file where every test wants the gateway in dev mode: a fake dev server and a gateway
 * that proxies the page to it, started before each test with a session already made, and closed
 * after. `fixture()` is the gateway fixture, `dev()` the fake dev server and `cookie()` the
 * session's cookie, `name=value`. `limits` are the gateway's, for a test that needs small ones.
 * Call it at the top of the file. Tests only.
 */
export function useDevGateway(params: { limits?: GatewayLimits } = {}) {
  let devServer: Awaited<ReturnType<typeof startDevServer>> | undefined;
  let gateway: Awaited<ReturnType<typeof startGatewayFixture>> | undefined;
  let cookie = '';

  beforeEach(async () => {
    devServer = await startDevServer();
    gateway = await startGatewayFixture({
      devServer: devServer.url,
      ...(params.limits !== undefined && { limits: params.limits }),
    });
    ({ cookie } = await gateway.login());
  });

  afterEach(async () => {
    await gateway?.close();
    await devServer?.close();
    gateway = undefined;
    devServer = undefined;
  });

  return {
    fixture: () => {
      if (gateway === undefined) throw new Error('No gateway: only inside a test');

      return gateway;
    },
    dev: () => {
      if (devServer === undefined) throw new Error('No dev server: only inside a test');

      return devServer;
    },
    cookie: () => cookie,
  };
}
