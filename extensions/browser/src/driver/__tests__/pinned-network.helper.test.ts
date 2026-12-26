import type { LookupAddress } from 'node:dns';
import type { Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loopbackNetwork, startPageServer } from '../../testing/real-browser.fake.js';
import type { PageServer } from '../../testing/testing.types.js';
import type { AddressClass } from '../../url-policy/url-policy.types.js';
import { NoReachableAddressError } from '../driver.errors.js';
import { fetchOnce } from '../guarded-fetch.helper.js';
import { pinnedAgent, pinnedNetwork } from '../pinned-network.helper.js';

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
    request: { url: params.url, method: 'GET', headers: {}, body: null, reach: 'loopback' },
  });

const answering = (addresses: string[]) => async (): Promise<LookupAddress[]> =>
  addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

/** The network asked for `url` from where `reach` says, with a resolver that answers `addresses`. */
async function ask(params: { url: string; reach: AddressClass; addresses?: string[] }) {
  const dispatcher = await pinnedNetwork(answering(params.addresses ?? [])).dispatcherFor({
    url: new URL(params.url),
    signal: new AbortController().signal,
    reach: params.reach,
  });

  await dispatcher.destroy();
}

describe('the connection pinned to the checked addresses', () => {
  it('falls back to a later address when the first cannot be reached, as a browser does', async () => {
    // Nothing listens on ::1 at this port (or the machine has no IPv6 route at all), as on a host
    // whose first address is IPv6 and whose network has no IPv6: the IPv4 one must still be used.
    const agent = pinnedAgent({
      addresses: [
        { address: '::1', family: 6 },
        { address: '127.0.0.1', family: 4 },
      ],
    });
    const response = await get({
      url: server.url('/hello'),
      network: { dispatcherFor: async () => agent },
    });

    expect(response.status).toBe(200);
    expect(server.hits).toContain('/hello');
  });

  it('never resolves the name again: the connection goes to the addresses it was given', async () => {
    const agent = pinnedAgent({ addresses: [{ address: '127.0.0.1', family: 4 }] });
    const response = await get({
      url: `http://does-not-resolve.invalid:${server.port}/pinned`,
      network: { dispatcherFor: async () => agent },
    });

    expect(response.status).toBe(200);
    expect(server.hits).toContain('/pinned');
  });

  it('has nothing to connect to without an address', () => {
    expect(() => pinnedAgent({ addresses: [] })).toThrow(NoReachableAddressError);
  });
});

describe('the network the extension really uses: a public name', () => {
  it.each([
    ['one of several addresses is private', ['93.184.216.34', '10.0.0.5']],
    ['the only address is loopback', ['127.0.0.1']],
    ['the only address is the local network', ['192.168.1.20']],
    ['the only address is link-local (cloud metadata)', ['169.254.169.254']],
    ['an IPv6 address is unique-local', ['2606:4700::1111', 'fd00::1']],
    ['an IPv4-mapped IPv6 address is private', ['::ffff:10.0.0.1']],
  ])(
    'is refused whole, even for a page that reaches everything, when %s',
    async (_why, addresses) => {
      await expect(
        ask({ url: 'https://mixed.example/', reach: 'loopback', addresses }),
      ).rejects.toBeInstanceOf(NoReachableAddressError);
    },
  );

  it('is refused when it resolves to nothing', async () => {
    await expect(
      ask({ url: 'https://empty.example/', reach: 'loopback', addresses: [] }),
    ).rejects.toBeInstanceOf(NoReachableAddressError);
  });

  it('takes a host whose addresses are all public, IPv6 first, from a page of any reach', async () => {
    for (const reach of ['public', 'lan', 'loopback'] as const) {
      await ask({
        url: 'https://both.example/',
        reach,
        addresses: ['2606:4700::6810:7b60', '104.16.123.96'],
      });
    }
  });

  it('stops when the call is cancelled while the name is being resolved', async () => {
    const cancel = new AbortController();
    const pending = pinnedNetwork(
      () => new Promise<LookupAddress[]>(() => undefined),
    ).dispatcherFor({
      url: new URL('https://slow.example/'),
      signal: cancel.signal,
      reach: 'public',
    });

    cancel.abort();

    await expect(pending).rejects.toThrow();
  });
});

describe('the network the extension really uses: the local network and this machine', () => {
  it.each([
    ['a name with no dot', 'http://nas/', ['192.168.1.20']],
    ['.local', 'http://printer.local/', ['10.0.0.7']],
    ['.lan', 'http://box.lan/', ['172.16.4.2']],
    ['.internal', 'http://api.internal/', ['10.1.2.3']],
    ['.home.arpa', 'http://tv.home.arpa/', ['192.168.0.9']],
    ['.test', 'http://app.test/', ['10.9.9.9']],
    ['an IPv6 unique-local address', 'http://nas/', ['fd12:3456::1']],
  ])(
    'takes a local network name (%s) that resolves to private addresses, from a LAN or loopback page',
    async (_why, url, addresses) => {
      await ask({ url, reach: 'lan', addresses });
      await ask({ url, reach: 'loopback', addresses });
      await expect(ask({ url, reach: 'public', addresses })).rejects.toBeInstanceOf(
        NoReachableAddressError,
      );
    },
  );

  it('takes a local network name that resolves to this machine (a dev proxy) only from a loopback page', async () => {
    await ask({ url: 'http://myapp.test/', reach: 'loopback', addresses: ['127.0.0.1'] });
    await expect(
      ask({ url: 'http://myapp.test/', reach: 'lan', addresses: ['127.0.0.1'] }),
    ).rejects.toBeInstanceOf(NoReachableAddressError);
  });

  it('refuses a local network name that resolves to a public address, or to a mix', async () => {
    for (const addresses of [['93.184.216.34'], ['10.0.0.5', '93.184.216.34']]) {
      await expect(
        ask({ url: 'http://nas/', reach: 'loopback', addresses }),
      ).rejects.toBeInstanceOf(NoReachableAddressError);
    }
  });

  it.each(['http://localhost/', 'http://app.localhost:3000/', 'http://a.b.localhost/'])(
    'goes to 127.0.0.1 then ::1 for %s and never asks the resolver, from a loopback page only',
    async (url) => {
      const refuse = async (): Promise<LookupAddress[]> => {
        throw new Error('the resolver was asked');
      };
      const network = pinnedNetwork(refuse);
      const signal = new AbortController().signal;

      await (
        await network.dispatcherFor({ url: new URL(url), signal, reach: 'loopback' })
      ).destroy();

      for (const reach of ['public', 'lan'] as const) {
        await expect(
          network.dispatcherFor({ url: new URL(url), signal, reach }),
        ).rejects.toBeInstanceOf(NoReachableAddressError);
      }
    },
  );

  it.each([
    ['http://127.0.0.1:8080/', 'loopback'],
    ['http://127.1/', 'loopback'],
    ['http://2130706433/', 'loopback'],
    ['http://[::1]/', 'loopback'],
    ['http://[::ffff:127.0.0.1]/', 'loopback'],
    ['http://10.0.0.5/', 'lan'],
    ['http://172.16.0.1/', 'lan'],
    ['http://192.168.1.1/', 'lan'],
    ['http://[fd12:3456::1]/', 'lan'],
    ['http://93.184.216.34/', 'public'],
  ] as const)(
    'connects to the address %s itself, as one of class %s, from no narrower a page',
    async (url, scope) => {
      const order: AddressClass[] = ['public', 'lan', 'loopback'];

      for (const [index, reach] of order.entries()) {
        const allowed = index >= order.indexOf(scope);
        const attempt = ask({ url, reach });

        if (allowed) {
          await attempt;
        } else {
          await expect(attempt).rejects.toBeInstanceOf(NoReachableAddressError);
        }
      }
    },
  );

  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://169.254.1.1/',
    'http://[fe80::1]/',
    'http://[fd00:ec2::254]/',
    'http://[FD00:EC2:0:0:0:0:0:254]/',
    'http://[fd00:ec2::1]/',
    'http://100.100.100.200/',
    'http://100.64.0.1/',
    'http://0.0.0.0/',
    'http://[::]/',
    'http://224.0.0.1/',
    'http://[ff02::1]/',
    'http://240.0.0.1/',
    'http://255.255.255.255/',
    'http://[::ffff:169.254.169.254]/',
    'http://[64:ff9b::7f00:1]/',
    'http://169.254.169.254.nip.example/',
  ])('is never reached, whoever asks: %s', async (url) => {
    // The last one is a public name: it resolves, in this test, to the metadata address.
    await expect(
      ask({ url, reach: 'loopback', addresses: ['169.254.169.254'] }),
    ).rejects.toBeInstanceOf(NoReachableAddressError);
  });

  it.each(['fd00:ec2::254', '169.254.169.254', '100.100.100.200', '0.0.0.0', 'fe80::1'])(
    'refuses a local network name that resolves to %s',
    async (address) => {
      await expect(
        ask({ url: 'http://metadata.internal/', reach: 'loopback', addresses: [address] }),
      ).rejects.toBeInstanceOf(NoReachableAddressError);
    },
  );

  it.each(['http://user:pass@localhost/', 'ftp://localhost/', 'file:///etc/passwd'])(
    'refuses %s',
    async (url) => {
      await expect(ask({ url, reach: 'loopback' })).rejects.toBeInstanceOf(NoReachableAddressError);
    },
  );

  it('sends nothing to a host it refuses', async () => {
    const before = server.hits.length;

    // The server is reached under a public name that resolves to loopback (a name made to point
    // inside): refused whole, and the server hears nothing.
    await expect(
      get({
        network: pinnedNetwork(answering(['127.0.0.1'])),
        url: server.url('/refused-by-name'),
      }),
    ).rejects.toBeInstanceOf(NoReachableAddressError);
    expect(server.hits).toHaveLength(before);
  });
});

describe.each([
  ['the network of the extension', () => pinnedNetwork(answering([]))],
  ['the network the real-browser fixture gives a browser', () => loopbackNetwork()],
])('%s', (_name, network) => {
  it('hands over every connection it opens, so a caller that upgrades one can end it', async () => {
    const handedOver: Socket[] = [];
    const dispatcher = await network().dispatcherFor({
      url: new URL(server.localUrl('/')),
      signal: new AbortController().signal,
      reach: 'loopback',
      onSocket: (socket) => handedOver.push(socket),
    });
    const response = await dispatcher.request({
      origin: server.localUrl('/'),
      path: '/',
      method: 'GET',
    });

    await response.body.dump();
    expect(handedOver).toHaveLength(1);
    expect(handedOver[0]!.remotePort).toBe(server.port);
    await dispatcher.destroy();
  });
});
