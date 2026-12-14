import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The page's policy refuses code made from a string. This watches the one constructor a schema
// library uses for it, as a browser would see it, around the modules the page loads.
let generated: unknown[][] = [];

beforeEach(() => {
  generated = [];
  vi.resetModules();
  vi.stubGlobal(
    'Function',
    new Proxy(Function, {
      construct(target, args: unknown[], newTarget) {
        generated.push(args);

        return Reflect.construct(target, args, newTarget) as object;
      },
      apply(target, thisArg: unknown, args: unknown[]) {
        generated.push(args);

        return Reflect.apply(target, thisArg, args) as unknown;
      },
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function readHealth() {
  const { createClient } = await import('@sheavly/client/client/client.helper');
  const client = createClient({
    url: 'http://127.0.0.1:4310/api',
    gateway: true,
    fetch: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ status: 'ok', serverVersion: '1.2.3', protocolVersion: '0.4.5' }),
          { headers: { 'content-type': 'application/json' } },
        ),
      ),
  });

  return client.call('getHealth', {});
}

// The library is loaded by Node itself, not by the test runner, so its setting outlives a reset of
// the module registry: the test without the configuration has to run first in this file.
describe('the schema library under a policy with no generated code', () => {
  it('builds a function from a string without the page configuring it, which a browser reports', async () => {
    expect(await readHealth()).toMatchObject({ serverVersion: '1.2.3' });
    expect(generated.length).toBeGreaterThan(0);
  });

  it('builds none once the page has configured it', async () => {
    await import('../zod-jitless.helper.js');

    expect(await readHealth()).toMatchObject({ serverVersion: '1.2.3' });
    expect(generated).toEqual([]);
  });
});
