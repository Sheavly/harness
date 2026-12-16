import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startGatewayFixture } from '../../testing/gateway-fixture.fake.js';
import { rawExchange } from '../../testing/raw-socket.fake.js';

// Requests written byte by byte, the way node's own client refuses to: the framing tricks that make
// a proxy and a server disagree about where a request ends. The backend must hear of none of them.
let fixture: Awaited<ReturnType<typeof startGatewayFixture>>;
let cookie: string;

beforeEach(async () => {
  fixture = await startGatewayFixture();
  ({ cookie } = await fixture.login());
});

afterEach(async () => {
  await fixture.close();
});

function head(params: { method?: string; target?: string; headers: string[] }): string {
  const { method = 'POST', target = '/api/conversations/c1/prompts', headers } = params;
  const base = [
    `Host: 127.0.0.1:${fixture.port}`,
    `Origin: ${fixture.gateway.origin}`,
    'Sec-Fetch-Site: same-origin',
    `Cookie: ${cookie}`,
  ];

  return `${method} ${target} HTTP/1.1\r\n${[...base, ...headers].join('\r\n')}\r\n\r\n`;
}

function statusLines(received: string): string[] {
  return received.split('\r\n').filter((line) => line.startsWith('HTTP/1.'));
}

describe('requests whose framing is ambiguous', () => {
  it('refuses a length and a chunked framing together: node answers 400 and the backend hears nothing', async () => {
    const received = await rawExchange({
      port: fixture.port,
      bytes: `${head({ headers: ['Content-Type: application/json', 'Content-Length: 4', 'Transfer-Encoding: chunked'] })}0\r\n\r\n`,
    });

    expect(statusLines(received)[0]).toContain('400');
    expect(fixture.backend.requests).toEqual([]);
  });

  it('refuses two different lengths', async () => {
    const received = await rawExchange({
      port: fixture.port,
      bytes: `${head({ headers: ['Content-Type: application/json', 'Content-Length: 2', 'Content-Length: 40'] })}{}`,
    });

    expect(statusLines(received)[0]).toContain('400');
    expect(fixture.backend.requests).toEqual([]);
  });

  it('refuses a header folded onto the next line', async () => {
    const received = await rawExchange({
      port: fixture.port,
      bytes: `${head({ headers: ['Content-Type: application/json', 'X-Folded: a', ' b', 'Content-Length: 2'] })}{}`,
    });

    expect(statusLines(received)[0]).toContain('400');
    expect(fixture.backend.requests).toEqual([]);
  });

  it('refuses a chunked body that lies about a chunk size, and the backend does not complete it', async () => {
    const received = await rawExchange({
      port: fixture.port,
      bytes: `${head({ headers: ['Content-Type: application/json', 'Transfer-Encoding: chunked'] })}zz\r\n{}\r\n0\r\n\r\n`,
    });

    expect(statusLines(received)[0]).toContain('400');
    expect(fixture.backend.requests.filter((record) => record.complete)).toEqual([]);
  });
});

describe('requests that name more than one thing', () => {
  it('refuses the right Host twice, and a second Host that is foreign', async () => {
    const own = `Host: 127.0.0.1:${fixture.port}`;

    for (const second of [own, 'Host: evil.test']) {
      const received = await rawExchange({
        port: fixture.port,
        bytes: `GET /api/conversations HTTP/1.1\r\n${own}\r\n${second}\r\nOrigin: ${fixture.gateway.origin}\r\nSec-Fetch-Site: same-origin\r\nCookie: ${cookie}\r\n\r\n`,
      });

      expect(statusLines(received)[0]).toContain('403');
    }

    expect(fixture.backend.requests).toEqual([]);
  });

  it('refuses an absolute-form target, which node accepts and a proxy might forward', async () => {
    const received = await rawExchange({
      port: fixture.port,
      bytes: head({
        method: 'GET',
        target: `http://evil.test/api/conversations`,
        headers: [],
      }),
    });

    expect(statusLines(received)[0]).toContain('403');
    expect(fixture.backend.requests).toEqual([]);
  });

  it('refuses HTTP/1.0 with no Host, and answers one with the right Host as any other', async () => {
    const without = await rawExchange({
      port: fixture.port,
      bytes: `GET /api/conversations HTTP/1.0\r\nOrigin: ${fixture.gateway.origin}\r\nSec-Fetch-Site: same-origin\r\nCookie: ${cookie}\r\n\r\n`,
    });

    expect(statusLines(without)[0]).toContain('403');
    expect(fixture.backend.requests).toEqual([]);

    const withHost = await rawExchange({
      port: fixture.port,
      bytes: `GET / HTTP/1.0\r\nHost: 127.0.0.1:${fixture.port}\r\nSec-Fetch-Site: none\r\n\r\n`,
    });

    expect(statusLines(withHost)[0]).toContain('200');
  });
});

describe('a request behind a refused one', () => {
  it('is never served: the connection closes after the refusal, so pipelining cannot smuggle it', async () => {
    const refused = `GET /api/conversations HTTP/1.1\r\nHost: evil.test\r\nOrigin: ${fixture.gateway.origin}\r\nSec-Fetch-Site: same-origin\r\nCookie: ${cookie}\r\n\r\n`;
    const smuggled = `GET /api/conversations HTTP/1.1\r\nHost: 127.0.0.1:${fixture.port}\r\nOrigin: ${fixture.gateway.origin}\r\nSec-Fetch-Site: same-origin\r\nCookie: ${cookie}\r\n\r\n`;
    const received = await rawExchange({ port: fixture.port, bytes: refused + smuggled });

    expect(statusLines(received)).toHaveLength(1);
    expect(statusLines(received)[0]).toContain('403');
    expect(fixture.backend.requests).toEqual([]);
  });

  it('is not read as a body of the refused one: a refused write with a body behind it', async () => {
    const body = `GET /api/conversations HTTP/1.1\r\nHost: 127.0.0.1:${fixture.port}\r\nOrigin: ${fixture.gateway.origin}\r\nSec-Fetch-Site: same-origin\r\nCookie: ${cookie}\r\n\r\n`;
    const refused = head({
      target: '/api/profiles/p1/credentials/m1',
      method: 'PUT',
      headers: ['Content-Type: application/json', `Content-Length: ${body.length}`],
    });
    const received = await rawExchange({ port: fixture.port, bytes: refused + body });

    expect(statusLines(received)).toHaveLength(1);
    expect(statusLines(received)[0]).toContain('404');
    expect(fixture.backend.requests).toEqual([]);
  });
});

describe('Expect: 100-continue', () => {
  it('on a refused request ends in the refusal, and the body it announced reaches nobody', async () => {
    const received = await rawExchange({
      port: fixture.port,
      bytes: `${head({
        method: 'POST',
        target: '/api/conversations',
        headers: ['Content-Type: application/json', 'Content-Length: 2', 'Expect: 100-continue'],
      }).replace(`Host: 127.0.0.1:${fixture.port}`, 'Host: evil.test')}{}`,
    });

    expect(received).toContain('403');
    expect(fixture.backend.requests).toEqual([]);
  });
});
