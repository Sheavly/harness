import { DEFAULT_DEV_SOCKET_LIMITS } from '../dev-server/dev-server.constants.js';
import type { DevSocketLimits } from '../dev-server/dev-server.types.js';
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
  devSocket: DevSocketLimits;
} {
  const given = limits ?? {};

  return {
    devSocket: {
      maxSocketsPerSession:
        given.maxSocketsPerSession ?? DEFAULT_DEV_SOCKET_LIMITS.maxSocketsPerSession,
      socketIdleMs: given.socketIdleMs ?? DEFAULT_DEV_SOCKET_LIMITS.socketIdleMs,
      socketMaxBytes: given.socketMaxBytes ?? DEFAULT_DEV_SOCKET_LIMITS.socketMaxBytes,
    },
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
