import { describe, expect, it } from 'vitest';
import { continueExchange } from '../../testing/raw-socket.fake.js';
import { useLoggedInGateway } from '../../testing/use-gateway-fixture.fake.js';

// A client that sends `Expect: 100-continue` waits for the server to say go before it sends its
// body. The server must say it only to a request that passed the checks and has a session: a
// refused client is never invited to send anything.
const gateway = useLoggedInGateway();

type Defects = { host?: string; origin?: string; site?: string; cookie?: string | null };

/** A body-carrying request with `Expect: 100-continue`, written as a browser-like client would. */
function requestHead(params: { target: string; method: string; defects?: Defects }): string {
  const fixture = gateway.current();
  const { defects = {} } = params;
  const cookie = defects.cookie === undefined ? gateway.cookie() : defects.cookie;

  return [
    `${params.method} ${params.target} HTTP/1.1`,
    `Host: ${defects.host ?? `127.0.0.1:${String(fixture.port)}`}`,
    `Origin: ${defects.origin ?? fixture.gateway.origin}`,
    `Sec-Fetch-Site: ${defects.site ?? 'same-origin'}`,
    ...(cookie === null ? [] : [`Cookie: ${cookie}`]),
    'Content-Type: application/json',
    'Content-Length: 2',
    'Expect: 100-continue',
    'Connection: close',
    '',
    '',
  ].join('\r\n');
}

const PROMPT = '/api/conversations/c1/prompts';

describe('a request that expects 100 Continue and is refused', () => {
  it.each([
    ['a foreign Host', { host: 'evil.test' }],
    ['a foreign Origin', { origin: 'http://evil.test' }],
    ['a cross-site request', { site: 'cross-site' }],
    ['a same-site request from another local port', { site: 'same-site' }],
    ['no session', { cookie: null }],
    ['a forged session', { cookie: `sheavly_ui=${'A'.repeat(43)}` }],
  ])('gets the fixed 403 and no 100 Continue: %s', async (_name, defects) => {
    const received = await continueExchange({
      port: gateway.current().port,
      head: requestHead({ target: PROMPT, method: 'POST', defects }),
      body: '{}',
    });

    expect(received).not.toContain('100 Continue');
    expect(received).toContain(' 403 ');
    expect(received).toContain('{"error":{"code":"forbidden"}}');
    expect(gateway.current().backend.requests).toEqual([]);
  });

  it('gets the fixed 404 and no 100 Continue when the route is withheld, even with a session', async () => {
    const received = await continueExchange({
      port: gateway.current().port,
      head: requestHead({ target: '/api/profiles/p1/credentials/m1', method: 'PUT' }),
      body: '{}',
    });

    expect(received).not.toContain('100 Continue');
    expect(received).toContain(' 404 ');
    expect(gateway.current().backend.requests).toEqual([]);
  });

  it('gets the fixed 403 and no 100 Continue when its body would be refused for its framing', async () => {
    // A JSON route that is told the body is not JSON never reads it, so it is never asked for it.
    const head = requestHead({ target: PROMPT, method: 'POST' }).replace(
      'Content-Type: application/json',
      'Content-Type: text/plain',
    );
    const received = await continueExchange({ port: gateway.current().port, head, body: '{}' });

    expect(received).not.toContain('100 Continue');
    expect(received).toContain(' 403 ');
    expect(gateway.current().backend.requests).toEqual([]);
  });
});

describe('a request that expects 100 Continue and is allowed', () => {
  it('is told to go ahead, sends its body, and gets its answer from the backend', async () => {
    const received = await continueExchange({
      port: gateway.current().port,
      head: requestHead({ target: PROMPT, method: 'POST' }),
      body: '{}',
    });

    expect(received.startsWith('HTTP/1.1 100 Continue\r\n\r\n')).toBe(true);
    expect(received).toContain(' 200 ');

    const [seen] = gateway.current().backend.requests;

    expect(seen?.url).toBe('/conversations/c1/prompts');
    expect(gateway.current().backend.bodyOf(seen!).toString()).toBe('{}');
    expect(seen?.headers.expect).toBeUndefined();
  });

  it('is told to go ahead on the code exchange too', async () => {
    const fixture = gateway.current();
    const code = new URL(fixture.gateway.issueLaunchUrl()).hash.slice('#code='.length);
    const body = JSON.stringify({ code });
    const head = requestHead({
      target: '/session',
      method: 'POST',
      defects: { cookie: null },
    }).replace('Content-Length: 2', `Content-Length: ${String(Buffer.byteLength(body))}`);
    const received = await continueExchange({ port: fixture.port, head, body });

    expect(received.startsWith('HTTP/1.1 100 Continue\r\n\r\n')).toBe(true);
    expect(received).toContain(' 204 ');
    expect(received).toContain('set-cookie: sheavly_ui=');
  });

  it('is not told twice', async () => {
    const received = await continueExchange({
      port: gateway.current().port,
      head: requestHead({ target: PROMPT, method: 'POST' }),
      body: '{}',
    });

    expect(received.split('100 Continue')).toHaveLength(2);
  });
});
