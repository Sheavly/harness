import { PROXY_LIMITS } from '../proxy/proxy.constants.js';
import type { ProxyLimits } from '../proxy/proxy.types.js';
import { DEFAULT_SERVER_LIMITS } from './gateway.constants.js';
import type { GatewayLimits, ServerLimits } from './gateway.types.js';

/**
 * Every limit of the gateway, the ones given and the defaults for the rest, split by who uses
 * them: the proxy for a forwarded request, the listener for a connection.
 */
export function resolveLimits(limits: GatewayLimits | undefined): {
  proxy: ProxyLimits;
  server: ServerLimits;
} {
  const given = limits ?? {};

  return {
    proxy: {
      connectMs: given.connectMs ?? PROXY_LIMITS.connectMs,
      responseMs: given.responseMs ?? PROXY_LIMITS.responseMs,
      bodyIdleMs: given.bodyIdleMs ?? PROXY_LIMITS.bodyIdleMs,
    },
    server: {
      headersTimeoutMs: given.headersTimeoutMs ?? DEFAULT_SERVER_LIMITS.headersTimeoutMs,
      requestTimeoutMs: given.requestTimeoutMs ?? DEFAULT_SERVER_LIMITS.requestTimeoutMs,
      keepAliveTimeoutMs: given.keepAliveTimeoutMs ?? DEFAULT_SERVER_LIMITS.keepAliveTimeoutMs,
      maxHeadersCount: given.maxHeadersCount ?? DEFAULT_SERVER_LIMITS.maxHeadersCount,
      connectionsCheckIntervalMs:
        given.connectionsCheckIntervalMs ?? DEFAULT_SERVER_LIMITS.connectionsCheckIntervalMs,
    },
  };
}
