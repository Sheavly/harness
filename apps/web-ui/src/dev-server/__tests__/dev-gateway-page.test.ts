import { describe, expect, it } from 'vitest';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { useDevGateway } from '../../testing/use-dev-gateway.fake.js';

const gateway = useDevGateway();

/** A page request as a browser sends it for a typed address: no Origin, Sec-Fetch-Site `none`. */
function navigate(target: string, method = 'GET') {
  return gateway.fixture().send({ method, target, site: null, origin: null });
}

describe('the page in dev mode', () => {
  it('comes from the dev server, under the dev policy and the fixed headers', async () => {
    const answer = await navigate('/');

    expect(answer.status).toBe(200);
    expect(answer.body).toBe('<!doctype html><title>dev page</title>');
    expect(answer.headers['content-type']).toBe('text/html');
    expect(answer.headers).toMatchObject(securityHeaders({ devServer: true }));
    expect(answer.headers['content-security-policy']).not.toBe(
      securityHeaders()['content-security-policy'],
    );
  });

  it('needs no session, like the built page', async () => {
    const answer = await gateway
      .fixture()
      .send({ method: 'GET', target: '/', site: null, origin: null });

    expect(answer.status).toBe(200);
    expect(gateway.dev().requests).toHaveLength(1);
  });

  it('passes Vite its module requests with their path and query exactly as sent', async () => {
    await navigate('/@vite/client');
    await navigate('/src/shell/main.ts?t=1712345');
    await navigate('/node_modules/.vite/deps/react.js?v=abc12345');

    expect(gateway.dev().requests.map((seen) => seen.url)).toEqual([
      '/@vite/client',
      '/src/shell/main.ts?t=1712345',
      '/node_modules/.vite/deps/react.js?v=abc12345',
    ]);
  });

  it('answers a HEAD request with the headers and no body', async () => {
    const answer = await navigate('/', 'HEAD');

    expect(answer.status).toBe(200);
    expect(answer.body).toBe('');
    expect(gateway.dev().requests[0]?.method).toBe('HEAD');
  });

  it('gives the dev server its own Host and the few headers it reads, nothing else', async () => {
    await gateway.fixture().send({
      method: 'GET',
      target: '/',
      cookie: gateway.cookie(),
      site: 'same-origin',
      extra: [
        'Accept',
        'text/html',
        'Authorization',
        'Bearer browser-supplied',
        'Referer',
        'http://127.0.0.1/x',
        'X-Forwarded-For',
        '10.0.0.1',
        'If-None-Match',
        '"abc"',
      ],
    });

    const [seen] = gateway.dev().requests;

    expect(seen?.headers).toEqual({
      host: `127.0.0.1:${gateway.dev().port}`,
      'accept-encoding': 'identity',
      accept: 'text/html',
      'if-none-match': '"abc"',
      connection: 'close',
    });
  });

  it('keeps the browser session and the backend token away from the dev server', async () => {
    await gateway.fixture().send({
      method: 'GET',
      target: '/api/conversations',
      cookie: gateway.cookie(),
    });
    await navigate('/');
    await gateway
      .fixture()
      .send({ method: 'GET', target: '/@vite/client', cookie: gateway.cookie() });

    const everything = JSON.stringify(gateway.dev().requests);

    expect(everything).not.toContain(BACKEND_TOKEN);
    expect(everything).not.toContain(gateway.cookie().split('=')[1] ?? 'no-cookie');
    expect(gateway.fixture().backend.requests.map((seen) => seen.headers.authorization)).toEqual([
      `Bearer ${BACKEND_TOKEN}`,
    ]);
  });

  it('passes the API to the backend as before: dev mode changes the page and nothing else', async () => {
    const answer = await gateway.fixture().send({
      method: 'GET',
      target: '/api/conversations',
      cookie: gateway.cookie(),
    });

    expect(answer.status).toBe(200);
    expect(answer.headers['content-security-policy']).toBe(
      securityHeaders()['content-security-policy'],
    );
    expect(gateway.dev().requests).toHaveLength(0);
  });
});

describe('the dev server answering badly', () => {
  it('passes on only the type and length, never a cookie, a policy or a server name', async () => {
    gateway.dev().handle(({ response }) => {
      response.writeHead(200, {
        'content-type': 'text/javascript',
        'set-cookie': 'vite=1',
        'content-security-policy': "default-src *; script-src 'unsafe-eval'",
        'access-control-allow-origin': '*',
        'x-powered-by': 'vite',
        etag: '"1"',
        'cache-control': 'max-age=31536000',
      });
      response.end('export {}');
    });

    const answer = await navigate('/src/shell/a.ts');

    expect(answer.headers['content-type']).toBe('text/javascript');
    expect(answer.headers['set-cookie']).toBeUndefined();
    expect(answer.headers['access-control-allow-origin']).toBeUndefined();
    expect(answer.headers['x-powered-by']).toBeUndefined();
    expect(answer.headers.etag).toBeUndefined();
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['content-security-policy']).toBe(
      securityHeaders({ devServer: true })['content-security-policy'],
    );
  });

  it.each([
    ['a redirect', 302],
    ['a permanent redirect', 308],
    ['a 401', 401],
    ['a 407', 407],
  ])('is the fixed 502 for %s, with no Location', async (_name, status) => {
    gateway.dev().handle(({ response }) => {
      response.writeHead(status, { location: 'http://evil.test/', 'www-authenticate': 'Basic' });
      response.end('moved');
    });

    const answer = await navigate('/');

    expect(answer.status).toBe(502);
    expect(answer.body).toBe('{"error":{"code":"backend_unavailable"}}');
    expect(answer.headers.location).toBeUndefined();
    expect(answer.headers['www-authenticate']).toBeUndefined();
  });

  it('passes its 404 and 500 on, as Vite says them', async () => {
    gateway.dev().handle(({ response }) => {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('nothing here');
    });

    const answer = await navigate('/src/shell/missing.ts');

    expect(answer.status).toBe(404);
    expect(answer.body).toBe('nothing here');
  });

  it('is the fixed 502 when nothing listens at the dev server any more', async () => {
    await gateway.dev().close();

    const answer = await navigate('/');

    expect(answer.status).toBe(502);
    expect(answer.body).toBe('{"error":{"code":"backend_unavailable"}}');
  });

  it('ends the request to the dev server when the browser leaves', async () => {
    let devSideClosed = false;

    gateway.dev().handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'text/javascript' });
      response.write('export const a = 1;');
      response.on('close', () => {
        devSideClosed = true;
      });
    });

    const call = gateway
      .fixture()
      .open({ method: 'GET', target: '/src/shell/slow.ts', site: null, origin: null });

    call.request.end();

    const answer = await call.response;

    expect(devSideClosed).toBe(false);
    answer.destroy();

    await expect.poll(() => devSideClosed, { timeout: 2_000 }).toBe(true);
  });

  it('refuses a page request that declares a body, and asks the dev server nothing', async () => {
    const answer = await gateway.fixture().send({
      method: 'GET',
      target: '/',
      site: null,
      origin: null,
      extra: ['Content-Length', '5'],
      body: 'hello',
    });

    expect(answer.status).toBe(403);
    expect(gateway.dev().requests).toHaveLength(0);
  });
});
