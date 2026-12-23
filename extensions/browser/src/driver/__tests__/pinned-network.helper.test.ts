import type { LookupAddress } from 'node:dns';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startPageServer } from '../../testing/real-browser.fake.js';
import type { PageServer } from '../../testing/testing.types.js';
import { NoPublicAddressError } from '../driver.errors.js';
import { fetchOnce } from '../guarded-fetch.helper.js';
import { pinnedAgent, publicNetwork } from '../pinned-network.helper.js';

let server: PageServer;

beforeAll(async () => {
  server = await startPageServer();
});

afterAll(async () => {
  await server.close();
});

const get = (params: { network: Parameters<typeof fetchOnce>[0]['network']; url: string }) =>
  fetchOnce({
    network: params.network,
    maxBytes: 10_000,
    timeoutMs: 4000,
    signal: new AbortController().signal,
    request: { url: params.url, method: 'GET', headers: {}, body: null },
  });
const resolving = (addresses: LookupAddress[]) => async () => addresses;

describe('the connection pinned to the checked addresses', () => {
  it('falls back to a later address when the first cannot be reached, as a browser does', async () => {
    // Nothing listens on ::1 at this port (or the machine has no IPv6 route at all), as on a host
    // whose first address is IPv6 and whose network has no IPv6: the IPv4 one must still be used.
    const agent = pinnedAgent([
      { address: '::1', family: 6 },
      { address: '127.0.0.1', family: 4 },
    ]);
    const response = await get({
      url: server.url('/hello'),
      network: { dispatcherFor: async () => agent },
    });

    expect(response.status).toBe(200);
    expect(server.hits).toContain('/hello');
  });

  it('never resolves the name again: the connection goes to the addresses it was given', async () => {
    const agent = pinnedAgent([{ address: '127.0.0.1', family: 4 }]);
    const response = await get({
      url: `http://does-not-resolve.invalid:${server.port}/pinned`,
      network: { dispatcherFor: async () => agent },
    });

    expect(response.status).toBe(200);
    expect(server.hits).toContain('/pinned');
  });

  it('has nothing to connect to without an address', () => {
    expect(() => pinnedAgent([])).toThrow(NoPublicAddressError);
  });
});

describe('the network the extension really uses', () => {
  it('refuses a host with no public address, and sends nothing to it', async () => {
    const before = server.hits.length;

    await expect(
      get({ network: publicNetwork(), url: server.localUrl('/plain') }),
    ).rejects.toThrow();
    expect(server.hits).toHaveLength(before);
  });

  it.each([
    ['one of several addresses is private', ['93.184.216.34', '10.0.0.5']],
    ['the only address is loopback', ['127.0.0.1']],
    ['the only address is link-local (cloud metadata)', ['169.254.169.254']],
    ['an IPv6 address is private', ['2606:4700::1111', 'fd00::1']],
    ['an IPv4-mapped IPv6 address is private', ['::ffff:10.0.0.1']],
  ])('refuses the whole host when %s', async (_why, addresses) => {
    const network = publicNetwork(
      resolving(addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))),
    );

    await expect(
      network.dispatcherFor({
        url: new URL('https://mixed.example/'),
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(NoPublicAddressError);
  });

  it('refuses a host that resolves to nothing', async () => {
    await expect(
      publicNetwork(resolving([])).dispatcherFor({
        url: new URL('https://empty.example/'),
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(NoPublicAddressError);
  });

  it('takes a host whose addresses are all public, IPv6 first, and pins every one', async () => {
    const dispatcher = await publicNetwork(
      resolving([
        { address: '2606:4700::6810:7b60', family: 6 },
        { address: '104.16.123.96', family: 4 },
      ]),
    ).dispatcherFor({
      url: new URL('https://both.example/'),
      signal: new AbortController().signal,
    });

    expect(dispatcher).toBeDefined();
    await dispatcher.destroy();
  });

  it('stops when the call is cancelled while the name is being resolved', async () => {
    const cancel = new AbortController();
    const pending = publicNetwork(
      () => new Promise<LookupAddress[]>(() => undefined),
    ).dispatcherFor({
      url: new URL('https://slow.example/'),
      signal: cancel.signal,
    });

    cancel.abort();

    await expect(pending).rejects.toThrow();
  });
});
