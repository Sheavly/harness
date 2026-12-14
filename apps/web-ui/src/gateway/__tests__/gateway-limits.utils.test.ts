import { describe, expect, it } from 'vitest';
import { resolveLimits } from '../gateway-limits.utils.js';

describe('the limits of the gateway', () => {
  it('are, by default, the ones the gateway shipped with', () => {
    expect(resolveLimits(undefined)).toEqual({
      devSocket: { maxSocketsPerSession: 8, socketIdleMs: 120_000, socketMaxBytes: 16_777_216 },
      proxy: { connectMs: 5_000, responseMs: 130_000, bodyIdleMs: 10_000 },
      server: {
        headersTimeoutMs: 10_000,
        requestTimeoutMs: 125_000,
        keepAliveTimeoutMs: 5_000,
        maxHeadersCount: 2_000,
        connectionsCheckIntervalMs: 1_000,
      },
    });
  });

  it('take what is given and keep the default for the rest', () => {
    const { proxy, server } = resolveLimits({ headersTimeoutMs: 200, bodyIdleMs: 50 });

    expect(server.headersTimeoutMs).toBe(200);
    expect(server.requestTimeoutMs).toBe(125_000);
    expect(proxy.bodyIdleMs).toBe(50);
    expect(proxy.connectMs).toBe(5_000);
  });

  it('give every key to the side that uses it, and none to the other', () => {
    const { proxy, server, devSocket } = resolveLimits({
      connectMs: 1,
      maxHeadersCount: 2,
      socketIdleMs: 3,
    });

    expect(devSocket).toEqual({
      maxSocketsPerSession: 8,
      socketIdleMs: 3,
      socketMaxBytes: 16_777_216,
    });
    expect(Object.keys(proxy).sort()).toEqual(['bodyIdleMs', 'connectMs', 'responseMs']);
    expect(Object.keys(server).sort()).toEqual([
      'connectionsCheckIntervalMs',
      'headersTimeoutMs',
      'keepAliveTimeoutMs',
      'maxHeadersCount',
      'requestTimeoutMs',
    ]);
  });
});
