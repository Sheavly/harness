import type { ProxyLimits } from '../proxy/proxy.types.js';
import { BACKEND_TOKEN } from './backend-token.constants.js';
import { openRaw } from './open-raw.fake.js';
import { startProxyGateway } from './proxy-gateway.fake.js';
import { sendRaw } from './raw-request.fake.js';
import { startRecordingBackend } from './recording-backend.fake.js';

/**
 * A recording backend with the proxy gateway in front of it, and requests that carry what a
 * browser carries: the gateway's Host, a same-origin Origin and Sec-Fetch-Site, and the headers
 * the gateway must never pass on (a cookie, an Authorization of the browser's own). `token` is the
 * backend's token (and the gateway's), the long distinctive one by default; a test that needs a
 * short one gives it. `gatewayToken` defaults to it, so a test can give the gateway a stale one.
 * Tests only.
 */
export async function startProxyFixture(
  params: { limits?: ProxyLimits; gatewayToken?: string; token?: string } = {},
) {
  const token = params.token ?? BACKEND_TOKEN;
  const backend = await startRecordingBackend({ token });
  const gateway = await startProxyGateway({
    backendPort: backend.port,
    token: params.gatewayToken ?? token,
    ...(params.limits !== undefined && { limits: params.limits }),
  });
  const headers = (extra: string[] = []) => [
    'Host',
    `127.0.0.1:${gateway.port}`,
    'Origin',
    `http://127.0.0.1:${gateway.port}`,
    'Sec-Fetch-Site',
    'same-origin',
    'Cookie',
    'sheavly_ui=session-cookie-value',
    'Authorization',
    'Bearer browser-supplied-token',
    'Referer',
    `http://127.0.0.1:${gateway.port}/`,
    ...extra,
  ];

  return {
    backend,
    port: gateway.port,
    headers,
    /** One whole request as a browser would send it. */
    send: (call: { method: string; target: string; extra?: string[]; body?: string }) =>
      sendRaw({
        port: gateway.port,
        method: call.method,
        target: call.target,
        headers: headers(call.extra),
        body: call.body,
      }),
    /** A request left open, for a body or an answer that streams. */
    open: (call: { method: string; target: string; extra?: string[] }) =>
      openRaw({
        port: gateway.port,
        method: call.method,
        target: call.target,
        headers: headers(call.extra),
      }),
    close: async () => {
      await gateway.close();
      await backend.close();
    },
  };
}
