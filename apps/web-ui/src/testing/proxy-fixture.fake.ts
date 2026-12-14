import type { ProxyLimits } from '../proxy/proxy.types.js';
import { startGatewayFixture } from './gateway-fixture.fake.js';

/**
 * The whole gateway in front of a recording backend, driven as a browser with a session: every
 * request carries the session cookie and, besides, what the gateway must never pass on (an
 * Authorization of the browser's own, a Referer). `token` is the backend's token (and the
 * gateway's), the long distinctive one by default; a test that needs a short one gives it.
 * `gatewayToken` defaults to it, so a test can give the gateway a stale one. Tests only.
 */
export async function startProxyFixture(
  params: { limits?: ProxyLimits; gatewayToken?: string; token?: string } = {},
) {
  const fixture = await startGatewayFixture(params);
  const { cookie } = await fixture.login();
  const decoys = (extra: string[] = []) => [
    'Authorization',
    'Bearer browser-supplied-token',
    'Referer',
    `${fixture.gateway.origin}/`,
    ...extra,
  ];

  return {
    backend: fixture.backend,
    port: fixture.port,
    /** One whole request as the page would send it. */
    send: (call: { method: string; target: string; extra?: string[]; body?: string }) =>
      fixture.send({ ...call, cookie, extra: decoys(call.extra) }),
    /** A request left open, for a body or an answer that streams. */
    open: (call: { method: string; target: string; extra?: string[] }) =>
      fixture.open({ ...call, cookie, extra: decoys(call.extra) }),
    close: fixture.close,
  };
}
