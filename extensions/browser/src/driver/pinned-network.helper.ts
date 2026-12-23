import { isIP } from 'node:net';
import type { LookupAddress } from 'node:dns';
import { Agent } from 'undici';
import { withAbort } from '@sheavly/tools/web-fetch/abort.helper';
import { resolvePublicHost } from '@sheavly/tools/web-fetch/address.helper';
import { assertAllowedUrl, isPublicAddress } from '@sheavly/tools/web-fetch/address.utils';
import type { NetworkAccess } from './browser-driver.types.js';
import { NETWORK_POLICY } from './driver.constants.js';
import { NoPublicAddressError } from './driver.errors.js';

/**
 * A connection pinned to `addresses`, which were checked: the name is never resolved again, so the
 * answer cannot change between the check and the connection. It may use any of them, as a browser
 * does: the address families are tried in turn, so a host that lists an IPv6 address first is
 * still reached on a machine with no IPv6 route, by its IPv4 address. The host name and TLS server
 * name stay the original ones.
 */
export function pinnedAgent(addresses: readonly LookupAddress[]): Agent {
  const first = addresses[0];

  if (!first) {
    throw new NoPublicAddressError();
  }

  return new Agent({
    connect: {
      autoSelectFamily: true,
      lookup: (_hostname, options, callback) => {
        if (options.all) {
          callback(null, [...addresses]);

          return;
        }

        callback(null, first.address, first.family);
      },
    },
  });
}

/**
 * The network as `web_fetch` reaches it, except that the connection may use every address of the
 * host: the name is resolved once, every address must be public (one that is not refuses the whole
 * host), and the connection is pinned to those addresses. The browser itself never resolves a
 * name. `resolve` is the resolver, a parameter so a test can name the answer.
 */
export function publicNetwork(
  resolve: (hostname: string) => Promise<LookupAddress[]> = resolvePublicHost,
): NetworkAccess {
  return {
    dispatcherFor: async ({ url, signal }) => {
      const hostname = assertAllowedUrl({
        url,
        policy: { ...NETWORK_POLICY, maxBytes: 1, timeoutMs: 1 },
      });
      const family = isIP(hostname);
      const addresses = family
        ? [{ address: hostname, family }]
        : await withAbort({ operation: resolve(hostname), signal });

      signal.throwIfAborted();

      if (addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address))) {
        throw new NoPublicAddressError();
      }

      return pinnedAgent(addresses);
    },
  };
}
