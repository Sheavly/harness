import { isIP } from 'node:net';
import type { Socket } from 'node:net';
import type { LookupAddress } from 'node:dns';
import { Agent, buildConnector } from 'undici';
import { withAbort } from '@sheavly/tools/web-fetch/abort.helper';
import { resolvePublicHost } from '@sheavly/tools/web-fetch/address.helper';
import { classifyIpAddress, mayReach } from '../url-policy/ip-address.utils.js';
import { ALLOWED_PROTOCOLS } from '../url-policy/url-policy.constants.js';
import type { AddressClass, HostClass } from '../url-policy/url-policy.types.js';
import { classifyHost } from '../url-policy/url-policy.utils.js';
import type { NetworkAccess } from './browser-driver.types.js';
import { LOOPBACK_ADDRESSES } from './driver.constants.js';
import { NoReachableAddressError } from './driver.errors.js';

/**
 * A connection pinned to `addresses`, which were checked: the name is never resolved again, so the
 * answer cannot change between the check and the connection. It may use any of them, as a browser
 * does: the address families are tried in turn, so a host that lists an IPv6 address first is
 * still reached on a machine with no IPv6 route, by its IPv4 address. The host name and TLS server
 * name stay the original ones.
 */
export function pinnedAgent(params: {
  addresses: readonly LookupAddress[];
  onSocket?: ((socket: Socket) => void) | undefined;
}): Agent {
  const { addresses, onSocket } = params;
  const first = addresses[0];

  if (!first) {
    throw new NoReachableAddressError();
  }

  const connector = buildConnector({
    autoSelectFamily: true,
    lookup: (_hostname, options, callback) => {
      if (options.all) {
        callback(null, [...addresses]);

        return;
      }

      callback(null, first.address, first.family);
    },
  });

  return new Agent({
    connect: (options, callback) =>
      connector(options, (error, socket) => {
        if (error !== null || socket === null) {
          callback(error ?? new NoReachableAddressError(), null);

          return;
        }

        onSocket?.(socket);
        callback(null, socket);
      }),
  });
}

/** The address a host written as one is, with its family, or null when it is a name. */
function literalOf(hostname: string): LookupAddress | null {
  const address = hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;
  const family = isIP(address);

  return family === 4 || family === 6 ? { address, family } : null;
}

/**
 * Whether every address is where the host's name says (`lookup`: a public name has public
 * addresses only, a local network name private or loopback ones, an address itself whatever it
 * is) and none is further than `reach`. An address that is never reached fails it.
 */
function acceptable(params: {
  addresses: readonly LookupAddress[];
  lookup: Extract<HostClass, { lookup: unknown }>['lookup'];
  reach: AddressClass;
}): boolean {
  const { addresses, lookup, reach } = params;

  return (
    addresses.length > 0 &&
    addresses.every(({ address }) => {
      const scope = classifyIpAddress(address);

      if (scope === null || !mayReach({ reach, scope })) {
        return false;
      }

      return lookup === 'public' ? scope === 'public' : lookup === 'none' || scope !== 'public';
    })
  );
}

/**
 * The network the browser reaches, which is the only way it does: the name is resolved once (a
 * name on this machine is never looked up and goes to 127.0.0.1 then ::1; an address is its own),
 * every address must be where the name says and no further than the request's `reach`, and the
 * connection is pinned to those addresses. A public name that resolves to a private or loopback
 * address is refused whole (a name made to point inside); a local network name that resolves to a
 * public one is too. The browser itself never resolves a name. `resolve` is the resolver, a
 * parameter so a test can name the answer.
 */
export function pinnedNetwork(
  resolve: (hostname: string) => Promise<LookupAddress[]> = resolvePublicHost,
): NetworkAccess {
  return {
    dispatcherFor: async ({ url, signal, reach, onSocket }) => {
      if (!ALLOWED_PROTOCOLS.includes(url.protocol) || url.username || url.password) {
        throw new NoReachableAddressError();
      }

      const hostname = url.hostname.replace(/\.+$/u, '').toLowerCase();
      const host = classifyHost(hostname);

      if ('refusal' in host || !mayReach({ reach, scope: host.scope })) {
        throw new NoReachableAddressError();
      }

      const addresses =
        host.lookup === 'none'
          ? [literalOf(hostname) ?? LOOPBACK_ADDRESSES].flat()
          : await withAbort({ operation: resolve(hostname), signal });

      signal.throwIfAborted();

      if (!acceptable({ addresses, lookup: host.lookup, reach })) {
        throw new NoReachableAddressError();
      }

      return pinnedAgent({ addresses, onSocket });
    },
  };
}
