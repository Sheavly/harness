import { afterEach, beforeEach } from 'vitest';
import { startGatewayFixture } from './gateway-fixture.fake.js';

/**
 * For a test file that starts gateways inside its tests: returns `start`, and closes everything
 * it started after each test. Call it at the top of the file. Tests only.
 */
export function useGatewayFixtures() {
  const started: Awaited<ReturnType<typeof startGatewayFixture>>[] = [];

  afterEach(async () => {
    for (const fixture of started.splice(0)) await fixture.close();
  });

  return async (params: Parameters<typeof startGatewayFixture>[0] = {}) => {
    const fixture = await startGatewayFixture(params);

    started.push(fixture);

    return fixture;
  };
}

/**
 * For a test file where every test wants a gateway with a session already made: starts one before
 * each test and closes it after. `current()` is the fixture and `cookie()` the session's cookie,
 * `name=value`. Call it at the top of the file. Tests only.
 */
export function useLoggedInGateway() {
  let current: Awaited<ReturnType<typeof startGatewayFixture>> | undefined;
  let cookie = '';

  beforeEach(async () => {
    current = await startGatewayFixture();
    ({ cookie } = await current.login());
  });

  afterEach(async () => {
    await current?.close();
    current = undefined;
  });

  return {
    current: () => {
      if (current === undefined) throw new Error('No gateway: only inside a test');

      return current;
    },
    cookie: () => cookie,
  };
}
