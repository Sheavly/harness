import { describe, expect, it } from 'vitest';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { useProxyFixture } from '../../testing/use-proxy-fixture.fake.js';

const fixture = useProxyFixture();

const FIXED_502 = '{"error":{"code":"backend_unavailable"}}';

describe('a forwarded request', () => {
  it('reaches the backend at the rebuilt path with the server-side token and nothing of the browser', async () => {
    const answer = await fixture.send({
      method: 'GET',
      target: '/api/conversations',
      extra: ['Accept', 'application/json', 'X-Forwarded-For', '1.2.3.4', 'Via', '1.1 evil'],
    });
    const [seen] = fixture.backend.requests;

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ ok: true, url: '/conversations' });
    expect(seen?.method).toBe('GET');
    expect(seen?.url).toBe('/conversations');
    expect(seen?.headers.authorization).toBe(`Bearer ${BACKEND_TOKEN}`);
    expect(seen?.headers.host).toBe(`127.0.0.1:${fixture.backend.port}`);
    expect(seen?.headers.accept).toBe('application/json');
  });

  it('carries only the headers the gateway builds, never one of the browser', async () => {
    await fixture.send({
      method: 'GET',
      target: '/api/conversations',
      extra: [
        'Accept',
        'application/json',
        'X-Custom',
        'v',
        'Forwarded',
        'for=1.2.3.4',
        'Upgrade',
        'websocket',
        'TE',
        'trailers',
        'Expect',
        '100-continue',
        'Accept-Encoding',
        'gzip, br',
        'User-Agent',
        'curl/8',
        'Proxy-Authorization',
        'Basic eHg=',
        'Sec-Fetch-Mode',
        'cors',
        'Keep-Alive',
        'timeout=5',
      ],
    });

    const names = Object.keys(fixture.backend.requests[0]?.headers ?? {}).sort();

    expect(names).toEqual(['accept', 'accept-encoding', 'authorization', 'connection', 'host']);
    expect(fixture.backend.requests[0]?.headers['accept-encoding']).toBe('identity');
    expect(fixture.backend.requests[0]?.headers.authorization).not.toContain('browser-supplied');
  });

  it('sends the token to no public route', async () => {
    await fixture.send({ method: 'GET', target: '/api/health' });

    expect(fixture.backend.requests[0]?.url).toBe('/health');
    expect(fixture.backend.requests[0]?.headers.authorization).toBeUndefined();
  });

  it('passes a JSON body on byte for byte, as exactly application/json', async () => {
    const body = '{"text":"héllo wörld","n":[1,2,3]}';
    const answer = await fixture.send({
      method: 'POST',
      target: '/api/conversations/c1/prompts',
      extra: [
        'Content-Type',
        'application/json; charset=utf-8',
        'Content-Length',
        String(Buffer.byteLength(body)),
      ],
      body,
    });
    const [seen] = fixture.backend.requests;

    expect(answer.status).toBe(200);
    expect(seen?.url).toBe('/conversations/c1/prompts');
    expect(seen?.headers['content-type']).toBe('application/json');
    expect(fixture.backend.bodyOf(seen!).toString('utf8')).toBe(body);
    expect(seen?.headers['content-length']).toBe(String(Buffer.byteLength(body)));
    expect(seen?.complete).toBe(true);
  });

  it('rebuilds the query of an upload from its declared key', async () => {
    await fixture.send({
      method: 'POST',
      target: '/api/conversations/c1/attachments?name=x%20y.txt',
      extra: ['Content-Type', 'text/plain', 'Content-Length', '2'],
      body: 'hi',
    });

    expect(fixture.backend.requests[0]?.url).toBe('/conversations/c1/attachments?name=x+y.txt');
    expect(fixture.backend.requests[0]?.headers['content-type']).toBe('text/plain');
  });

  it('puts the security headers on the answer, whatever the backend sent', async () => {
    const answer = await fixture.send({ method: 'GET', target: '/api/conversations' });

    for (const [name, value] of Object.entries(securityHeaders())) {
      expect(answer.headers[name]).toBe(value);
    }

    expect(answer.headers['content-type']).toBe('application/json');
  });
});

describe('a request the allow-list does not forward', () => {
  it.each([
    ['PUT', '/api/profiles/p1/credentials/m1', 'a credential'],
    ['POST', '/api/trusted-workspaces', 'a trust change'],
    ['POST', '/api/permissions/allow', 'a permission change'],
    ['QUERY', '/api/handshake', 'the handshake'],
    ['GET', '/api/setup', 'the setup'],
    ['GET', '/api/nothing-here', 'an unknown path'],
    ['PUT', '/api/conversations', 'a method the route does not have'],
    ['GET', '/api/conversations?x=1', 'a query the route does not take'],
  ])('gets the fixed 404 and never reaches the backend: %s %s (%s)', async (method, target) => {
    const answer = await fixture.send({
      method,
      target,
      extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
      body: '{}',
    });

    expect(answer.status).toBe(404);
    expect(answer.body).toBe('{"error":{"code":"not_found"}}');
    expect(fixture.backend.requests).toEqual([]);
  });
});

describe('a request whose body breaks the rules of its route', () => {
  it.each([
    {
      name: 'a body on a route that takes none',
      call: {
        method: 'DELETE',
        target: '/api/conversations/c1',
        extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
        body: '{}',
      },
    },
    {
      name: 'a JSON route with another content type',
      call: {
        method: 'POST',
        target: '/api/conversations/c1/prompts',
        extra: ['Content-Type', 'text/plain', 'Content-Length', '2'],
        body: '{}',
      },
    },
    {
      name: 'a JSON route with no content type',
      call: {
        method: 'POST',
        target: '/api/conversations/c1/prompts',
        extra: ['Content-Length', '2'],
        body: '{}',
      },
    },
    {
      name: 'a JSON route with a form body',
      call: {
        method: 'POST',
        target: '/api/conversations/c1/prompts',
        extra: ['Content-Type', 'application/x-www-form-urlencoded', 'Content-Length', '2'],
        body: 'a=',
      },
    },
  ])('is refused with the fixed 403, and the backend is not asked: $name', async ({ call }) => {
    const answer = await fixture.send(call);

    expect(answer.status).toBe(403);
    expect(answer.body).toBe('{"error":{"code":"forbidden"}}');
    expect(fixture.backend.requests).toEqual([]);
  });

  it('is refused with the fixed 413 when its declared length passes the limit', async () => {
    const answer = await fixture.send({
      method: 'POST',
      target: '/api/conversations/c1/prompts',
      extra: ['Content-Type', 'application/json', 'Content-Length', '5000001'],
      body: '{}',
    });

    expect(answer.status).toBe(413);
    expect(answer.body).toBe('{"error":{"code":"payload_too_large"}}');
    expect(fixture.backend.requests).toEqual([]);
  });

  it('is refused with the fixed 413 when an upload declares more than 32 MiB', async () => {
    const answer = await fixture.send({
      method: 'POST',
      target: '/api/conversations/c1/attachments?name=big.bin',
      extra: ['Content-Type', 'application/octet-stream', 'Content-Length', '33554433'],
      body: 'x',
    });

    expect(answer.status).toBe(413);
    expect(fixture.backend.requests).toEqual([]);
  });
});

describe('the answer of the backend', () => {
  it.each([
    [301, 'Location', 'http://evil.test/'],
    [302, 'Location', 'http://evil.test/'],
    [307, 'Location', '/elsewhere'],
    [308, 'Location', '/elsewhere'],
    [401, 'WWW-Authenticate', 'Bearer realm="backend"'],
    [407, 'Proxy-Authenticate', 'Basic realm="x"'],
  ])(
    'is never passed on when its status is %i: the fixed 502 stands in',
    async (status, name, value) => {
      fixture.backend.handle(({ response }) => {
        response.writeHead(status, { [name]: value, 'content-type': 'text/plain' });
        response.end(`secret body with ${BACKEND_TOKEN}`);
      });

      const answer = await fixture.send({ method: 'GET', target: '/api/conversations' });

      expect(answer.status).toBe(502);
      expect(answer.body).toBe(FIXED_502);
      expect(JSON.stringify(answer)).not.toContain('evil.test');
      expect(JSON.stringify(answer)).not.toContain(BACKEND_TOKEN);
      expect(answer.headers.location).toBeUndefined();
      expect(answer.headers['www-authenticate']).toBeUndefined();
    },
  );

  it.each([200, 201, 204, 400, 404, 409, 422, 500])(
    'passes status %i and its JSON body on',
    async (status) => {
      fixture.backend.handle(({ response }) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(status === 204 ? undefined : '{"error":{"code":"x"}}');
      });

      const answer = await fixture.send({ method: 'GET', target: '/api/conversations' });

      expect(answer.status).toBe(status);
      expect(answer.body).toBe(status === 204 ? '' : '{"error":{"code":"x"}}');
    },
  );

  it('loses every header that is not about its body: cookies, redirects, challenges, CORS, its own policy', async () => {
    fixture.backend.handle(({ response }) => {
      response.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': ['stolen=1; Path=/', 'other=2'],
        location: 'http://evil.test/',
        'www-authenticate': 'Bearer',
        server: 'backend/9',
        'x-powered-by': 'express',
        'access-control-allow-origin': '*',
        'access-control-allow-credentials': 'true',
        'cache-control': 'public, max-age=31536000',
        'content-security-policy': 'default-src *',
        'x-custom': 'leak',
      });
      response.end('{}');
    });

    const answer = await fixture.send({ method: 'GET', target: '/api/conversations' });
    const names = Object.keys(answer.headers);

    for (const dropped of [
      'set-cookie',
      'location',
      'www-authenticate',
      'server',
      'x-powered-by',
      'x-custom',
    ]) {
      expect(names).not.toContain(dropped);
    }

    expect(names.filter((name) => name.startsWith('access-control-'))).toEqual([]);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['content-security-policy']).toBe(
      securityHeaders()['content-security-policy'],
    );
  });

  it('keeps its own sandbox policy and file headers for a stored file only', async () => {
    fixture.backend.handle(({ response }) => {
      response.writeHead(200, {
        'content-type': 'image/png',
        'content-disposition': 'attachment; filename="a.png"',
        'content-security-policy': "sandbox; default-src 'none'",
        'x-content-type-options': 'nosniff',
      });
      response.end('PNGBYTES');
    });

    const file = await fixture.send({
      method: 'GET',
      target: '/api/conversations/c1/attachments/a1',
    });
    const other = await fixture.send({ method: 'GET', target: '/api/conversations' });

    expect(file.body).toBe('PNGBYTES');
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['content-disposition']).toBe('attachment; filename="a.png"');
    expect(file.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(other.headers['content-security-policy']).toBe(
      securityHeaders()['content-security-policy'],
    );
  });
});

describe('a backend that cannot be reached', () => {
  it('gets the fixed 502 that names no address, no error and no port, at once', async () => {
    // Clocks far longer than the test: only the refused connection itself can produce the answer.
    await fixture.restart({
      limits: { connectMs: 600_000, responseMs: 600_000, bodyIdleMs: 600_000 },
    });

    const port = fixture.backend.port;

    await fixture.backend.close();

    const answer = await fixture.send({ method: 'GET', target: '/api/conversations' });
    const everything = JSON.stringify(answer);

    expect(answer.status).toBe(502);
    expect(answer.body).toBe(FIXED_502);
    expect(everything).not.toContain(String(port));
    expect(answer.body).not.toMatch(/ECONNREFUSED|ECONNRESET|connect|socket|127\.0\.0\.1/i);
    expect(everything).not.toMatch(/ECONNREFUSED|ECONNRESET|127\.0\.0\.1/);
    expect(everything).not.toContain(BACKEND_TOKEN);
  });

  it('gets the same fixed 502 when the gateway holds a stale token and the backend refuses it', async () => {
    await fixture.restart({ gatewayToken: 'a-token-the-backend-does-not-know' });

    const answer = await fixture.send({ method: 'GET', target: '/api/conversations' });

    expect(answer.status).toBe(502);
    expect(answer.body).toBe(FIXED_502);
    expect(fixture.backend.requests).toHaveLength(1);
  });
});
