import { describe, expect, it } from 'vitest';
import { useGatewayFixtures } from '../../testing/use-gateway-fixture.fake.js';
import { watchConnection } from '../../testing/raw-socket.fake.js';

// The listener's own limits, given small so that a test sees them act. Node's defaults are a
// minute or more, so a limit that was never applied shows as a connection still open at the
// bound; the bound is far below what a default would take, and well above what the limit and the
// 50 ms check interval need.
const SMALL = {
  headersTimeoutMs: 200,
  requestTimeoutMs: 400,
  keepAliveTimeoutMs: 200,
  connectionsCheckIntervalMs: 50,
};
// The bound for a limit that fires within a check interval of its time: the 200 to 400 ms limit
// plus the 50 ms interval, with room for a loaded machine, and below the default interval of 1 s.
const PROMPT_BOUND_MS = 800;
// The bound for the keep-alive limit, which Node lengthens by a second of its own.
const BOUND_MS = 2_500;

const start = useGatewayFixtures();

function head(params: { port: number; extra: string[] }): string {
  return ['Host: 127.0.0.1:' + String(params.port), ...params.extra].join('\r\n');
}

// Node ends a connection at the lower of the two limits when no header limit is set, so these two
// tests give the request limit a long time: only the limit on the headers can end them.
const HEADERS_ONLY = { ...SMALL, requestTimeoutMs: 600_000 };

describe('a connection that is too slow to send its headers', () => {
  it('is closed with a 408 when it sends one byte of its headers every 100 ms', async () => {
    const { port } = await start({ limits: HEADERS_ONLY });
    const request = `GET / HTTP/1.1\r\n${head({ port, extra: [`X-Slow: ${'a'.repeat(300)}`] })}`;
    const { received, elapsedMs } = await watchConnection({
      port,
      drip: { text: request, everyMs: 100 },
    });

    expect(elapsedMs).toBeLessThan(PROMPT_BOUND_MS);
    expect(received).toContain(' 408 ');
  });

  it('is closed when it connects and says nothing at all', async () => {
    const { port } = await start({ limits: HEADERS_ONLY });
    const { elapsedMs } = await watchConnection({ port });

    expect(elapsedMs).toBeLessThan(PROMPT_BOUND_MS);
  });
});

describe('a request whose headers came but whose body does not', () => {
  it('is closed with a 408 when the whole request takes longer than the request limit', async () => {
    const { port } = await start({ limits: SMALL });
    const headers = [
      `POST /session HTTP/1.1`,
      head({
        port,
        extra: [
          `Origin: http://127.0.0.1:${String(port)}`,
          'Sec-Fetch-Site: same-origin',
          'Content-Type: application/json',
          'Content-Length: 100',
          'Connection: close',
        ],
      }),
      '',
      '',
    ].join('\r\n');
    const { received, elapsedMs } = await watchConnection({
      port,
      send: headers,
      drip: { text: ' '.repeat(100), everyMs: 100 },
    });

    // The headers came at once, so only the limit on the whole request can end this.
    expect(elapsedMs).toBeLessThan(PROMPT_BOUND_MS);
    expect(received).toContain(' 408 ');
  });
});

describe('a connection that is idle between requests', () => {
  it('is closed after the keep-alive time, not kept for Node default of five seconds', async () => {
    const { port } = await start({ limits: SMALL });
    const request = [
      'GET / HTTP/1.1',
      head({ port, extra: ['Sec-Fetch-Site: none'] }),
      '',
      '',
    ].join('\r\n');
    const { received, elapsedMs } = await watchConnection({ port, send: request });

    expect(received).toContain(' 200 ');
    expect(elapsedMs).toBeLessThan(BOUND_MS);
  });
});

describe('a request with more headers than the limit', () => {
  const pageRequest = (port: number) =>
    [
      'GET / HTTP/1.1',
      head({ port, extra: ['Sec-Fetch-Site: cross-site', 'Connection: close'] }),
      '',
      '',
    ].join('\r\n');

  it('is, by default, judged by the checks: a cross-site page request gets the fixed 403', async () => {
    const { port } = await start({ limits: SMALL });
    const { received } = await watchConnection({ port, send: pageRequest(port) });

    expect(received).toContain(' 403 ');
    expect(received).toContain('{"error":{"code":"forbidden"}}');
  });

  it('is refused by the server itself with a 431 when it has more headers than the limit', async () => {
    const { port } = await start({ limits: { ...SMALL, maxHeadersCount: 2 } });
    const { received } = await watchConnection({ port, send: pageRequest(port) });

    // Three headers (Host, Sec-Fetch-Site, Connection) against a limit of two: Node answers before
    // any gateway code sees the request, so no check, session or route ran.
    expect(received).toContain(' 431 ');
    expect(received).not.toContain('forbidden');
  });

  // The headers that matter most come last, where a limit that dropped the surplus would lose them:
  // a second Host, a foreign Origin and a Transfer-Encoding. Node must refuse the whole request
  // (431) instead, so none of them is ever read as absent. This test is the guard for the claim in
  // `DEFAULT_SERVER_LIMITS`; a comment has no mutation of its own.
  it.each([
    ['the limit of the test, 5', { ...SMALL, maxHeadersCount: 5 }, 5],
    ['the default limit, 2000', { ...SMALL }, 2_000],
  ])(
    'gets a 431 and no gateway answer at one header past %s, whatever the last headers say',
    async (_name, limits, count) => {
      const { port, backend } = await start({ limits });
      const fillers = Array.from(
        { length: count - 3 },
        (_value, index) => `X-Filler-${String(index)}: 1`,
      );
      const request = [
        'POST /api/conversations HTTP/1.1',
        `Host: 127.0.0.1:${String(port)}`,
        ...fillers,
        `Host: 127.0.0.1:${String(port)}`,
        'Origin: http://evil.test',
        'Transfer-Encoding: chunked',
        '',
        '0',
        '',
        '',
      ].join('\r\n');
      const { received } = await watchConnection({ port, send: request });

      // Host + fillers + 3 last headers = count + 1.
      expect(1 + fillers.length + 3).toBe(count + 1);
      expect(received).toContain(' 431 ');
      expect(received).not.toContain('forbidden');
      expect(backend.requests).toEqual([]);
    },
  );

  it('is served when it has as many headers as the limit allows', async () => {
    const { port } = await start({ limits: { ...SMALL, maxHeadersCount: 2 } });
    // Two headers: Host and Connection. A page request needs nothing else.
    const request = ['GET / HTTP/1.1', head({ port, extra: ['Connection: close'] }), '', ''];
    const { received } = await watchConnection({ port, send: request.join('\r\n') });

    expect(received).toContain(' 200 ');
  });
});
