import { describe, expect, it } from 'vitest';
import { matchRoute } from '../../route-access/route-access.utils.js';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import {
  answerFor,
  downstreamHeaders,
  readBodyFraming,
  upstreamHeaders,
} from '../proxy-headers.utils.js';

function routeOf(method: string, path: string) {
  const matched = matchRoute({ method, path, query: '' });

  if (matched === undefined) throw new Error(`No route for ${method} ${path}`);

  return matched.route;
}

const NO_BODY = routeOf('GET', '/api/conversations');
const JSON_ROUTE = routeOf('POST', '/api/conversations/c1/prompts');
const UPLOAD = routeOf('POST', '/api/conversations/c1/attachments');
const DOWNLOAD = routeOf('GET', '/api/conversations/c1/attachments/a1');

function framing(route: typeof NO_BODY, headers: string[]) {
  return readBodyFraming({ route, rawHeaders: headers });
}

describe('the body of a request to a route with none', () => {
  it('may be absent or declared empty', () => {
    expect(framing(NO_BODY, [])).toMatchObject({ kind: 'ok', hasBody: false });
    expect(framing(NO_BODY, ['Content-Length', '0'])).toMatchObject({ kind: 'ok', hasBody: false });
  });

  it.each([
    ['a declared body', ['Content-Length', '2', 'Content-Type', 'application/json']],
    ['a chunked body', ['Transfer-Encoding', 'chunked']],
    ['a length that is not digits', ['Content-Length', '-1']],
  ])('is refused for %s', (_name, headers) => {
    expect(framing(NO_BODY, headers)).toEqual({ kind: 'refuse' });
  });
});

describe('the body of a request to a JSON route', () => {
  it('is JSON with a length, and is sent on as exactly application/json', () => {
    expect(
      framing(JSON_ROUTE, [
        'Content-Type',
        'Application/JSON; charset=utf-8',
        'Content-Length',
        '12',
      ]),
    ).toEqual({
      kind: 'ok',
      hasBody: true,
      contentType: 'application/json',
      contentLength: '12',
    });
  });

  it('may be chunked, with no length to forward', () => {
    expect(
      framing(JSON_ROUTE, ['Content-Type', 'application/json', 'Transfer-Encoding', 'chunked']),
    ).toEqual({
      kind: 'ok',
      hasBody: true,
      contentType: 'application/json',
      contentLength: undefined,
    });
  });

  it.each([
    ['another content type', ['Content-Type', 'text/plain', 'Content-Length', '2']],
    [
      'a form content type',
      ['Content-Type', 'application/x-www-form-urlencoded', 'Content-Length', '2'],
    ],
    [
      'a type that only starts like JSON',
      ['Content-Type', 'application/jsonx', 'Content-Length', '2'],
    ],
    ['no content type', ['Content-Length', '2']],
    [
      'two content types',
      [
        'Content-Type',
        'application/json',
        'Content-Type',
        'application/json',
        'Content-Length',
        '2',
      ],
    ],
    [
      'two lengths',
      ['Content-Type', 'application/json', 'Content-Length', '2', 'Content-Length', '2'],
    ],
    ['a length with a sign', ['Content-Type', 'application/json', 'Content-Length', '+2']],
    ['a length with a space', ['Content-Type', 'application/json', 'Content-Length', '2 ']],
    ['a length in hex', ['Content-Type', 'application/json', 'Content-Length', '0x10']],
    [
      'an encoding that is not chunked',
      ['Content-Type', 'application/json', 'Transfer-Encoding', 'gzip'],
    ],
    [
      'two encodings',
      [
        'Content-Type',
        'application/json',
        'Transfer-Encoding',
        'chunked',
        'Transfer-Encoding',
        'chunked',
      ],
    ],
  ])('is refused for %s', (_name, headers) => {
    expect(framing(JSON_ROUTE, headers)).toEqual({ kind: 'refuse' });
  });

  it('is too large when the declared length passes the JSON limit, and not at it', () => {
    const type = ['Content-Type', 'application/json'];

    expect(framing(JSON_ROUTE, [...type, 'Content-Length', '5000000'])).toMatchObject({
      kind: 'ok',
    });
    expect(framing(JSON_ROUTE, [...type, 'Content-Length', '5000001'])).toEqual({
      kind: 'too_large',
    });
    expect(framing(JSON_ROUTE, [...type, 'Content-Length', '999999999999999'])).toEqual({
      kind: 'too_large',
    });
  });
});

describe('the body of an upload', () => {
  it('keeps the file type the browser sent and its length', () => {
    expect(framing(UPLOAD, ['Content-Type', 'image/png', 'Content-Length', '1000'])).toEqual({
      kind: 'ok',
      hasBody: true,
      contentType: 'image/png',
      contentLength: '1000',
    });
  });

  it('is too large past the 32 MiB the route declares, and not at it', () => {
    expect(
      framing(UPLOAD, ['Content-Type', 'image/png', 'Content-Length', '33554432']),
    ).toMatchObject({ kind: 'ok' });
    expect(framing(UPLOAD, ['Content-Type', 'image/png', 'Content-Length', '33554433'])).toEqual({
      kind: 'too_large',
    });
  });

  it.each([
    ['a content type that is too long', `x/${'a'.repeat(300)}`],
    ['a content type with a control character', 'image/png\u0001'],
  ])('is refused for %s', (_name, type) => {
    expect(framing(UPLOAD, ['Content-Type', type, 'Content-Length', '3'])).toEqual({
      kind: 'refuse',
    });
  });
});

describe('the headers sent to the backend', () => {
  const ok = {
    kind: 'ok',
    hasBody: false,
    contentType: undefined,
    contentLength: undefined,
  } as const;
  const everything = [
    'Host',
    'evil.test',
    'Authorization',
    'Bearer browser-token',
    'Cookie',
    'sheavly_ui=abc',
    'Origin',
    'http://127.0.0.1:1',
    'Referer',
    'http://127.0.0.1:1/page',
    'Sec-Fetch-Site',
    'same-origin',
    'Sec-Fetch-Mode',
    'cors',
    'X-Forwarded-For',
    '1.2.3.4',
    'Forwarded',
    'for=1.2.3.4',
    'Via',
    '1.1 evil',
    'Connection',
    'keep-alive, X-Custom',
    'Keep-Alive',
    'timeout=5',
    'Upgrade',
    'websocket',
    'TE',
    'trailers',
    'Trailer',
    'X-Check',
    'Expect',
    '100-continue',
    'Proxy-Authorization',
    'Basic xx',
    'Accept-Encoding',
    'br, gzip',
    'X-Custom',
    'value',
    'User-Agent',
    'curl',
    'Accept',
    'application/json',
  ];

  it('are built from nothing: its own Host, no encoding, and the one plain Accept', () => {
    expect(
      upstreamHeaders({ rawHeaders: everything, framing: ok, hostHeader: '127.0.0.1:4310' }),
    ).toEqual({
      host: '127.0.0.1:4310',
      'accept-encoding': 'identity',
      accept: 'application/json',
    });
  });

  it('carry the body type and length of the framing and nothing else of the request', () => {
    expect(
      upstreamHeaders({
        rawHeaders: everything,
        framing: { kind: 'ok', hasBody: true, contentType: 'application/json', contentLength: '7' },
        hostHeader: '127.0.0.1:4310',
      }),
    ).toEqual({
      host: '127.0.0.1:4310',
      'accept-encoding': 'identity',
      accept: 'application/json',
      'content-type': 'application/json',
      'content-length': '7',
    });
  });

  it.each([
    ['an Accept sent twice', ['Accept', 'a/b', 'Accept', 'c/d']],
    ['an Accept that is too long', ['Accept', `a/${'b'.repeat(300)}`]],
    ['an Accept with a control character', ['Accept', 'a/b\u0007']],
  ])('drop %s', (_name, rawHeaders) => {
    expect(Object.keys(upstreamHeaders({ rawHeaders, framing: ok, hostHeader: 'h' }))).toEqual([
      'host',
      'accept-encoding',
    ]);
  });
});

describe('the headers sent to the browser', () => {
  const hostile = {
    'set-cookie': ['session=stolen; Path=/'],
    location: 'http://evil.test/',
    'www-authenticate': 'Bearer realm="backend"',
    server: 'backend/1.0',
    'x-powered-by': 'express',
    'access-control-allow-origin': '*',
    'access-control-allow-credentials': 'true',
    'cache-control': 'public, max-age=31536000',
    'content-security-policy': 'default-src *',
    'referrer-policy': 'unsafe-url',
    'x-custom': 'secret',
    'content-type': 'application/json',
    'content-length': '12',
    'content-disposition': 'attachment; filename="a.png"',
    'x-accel-buffering': 'no',
  };

  it('are the gateway security headers plus only the few that describe the body', () => {
    expect(downstreamHeaders({ route: NO_BODY, upstream: hostile })).toEqual({
      ...securityHeaders(),
      'content-type': 'application/json',
      'content-length': '12',
      'x-accel-buffering': 'no',
    });
  });

  it('carry no Content-Disposition of the backend on a route that is not a download', () => {
    expect(
      downstreamHeaders({
        route: NO_BODY,
        upstream: { 'content-disposition': 'inline; filename="a.html"' },
      })['content-disposition'],
    ).toBeUndefined();
  });

  it('never carry a cookie, a redirect, an authentication challenge or a CORS header', () => {
    // Node hands a Set-Cookie over as a list; a plain string is checked too, so the answer does
    // not depend on that detail.
    const asString = { ...hostile, 'set-cookie': 'stolen=1; Path=/' as unknown as string[] };
    const names = [hostile, asString].flatMap((upstream) =>
      Object.keys(downstreamHeaders({ route: DOWNLOAD, upstream })),
    );

    for (const forbidden of [
      'set-cookie',
      'location',
      'www-authenticate',
      'server',
      'x-powered-by',
      'x-custom',
    ]) {
      expect(names).not.toContain(forbidden);
    }

    expect(names.filter((name) => name.startsWith('access-control-'))).toEqual([]);
  });

  it('keep the gateway cache, referrer and policy headers over the backend', () => {
    const headers = downstreamHeaders({ route: NO_BODY, upstream: hostile });

    expect(headers['cache-control']).toBe('no-store');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['content-security-policy']).toBe(securityHeaders()['content-security-policy']);
  });

  it('never carry a Content-Security-Policy of the backend, on any route', () => {
    const upstream = { ...hostile, 'content-security-policy': "script-src 'unsafe-inline'" };

    expect(downstreamHeaders({ route: NO_BODY, upstream })['content-security-policy']).toBe(
      securityHeaders()['content-security-policy'],
    );
    expect(downstreamHeaders({ route: JSON_ROUTE, upstream })['content-security-policy']).toBe(
      securityHeaders()['content-security-policy'],
    );
    expect(
      downstreamHeaders({ route: DOWNLOAD, upstream })['content-security-policy'],
    ).not.toContain('unsafe-inline');
  });

  it('make a stored file a sandboxed attachment whatever the backend sent, even nothing', () => {
    for (const upstream of [
      { 'content-type': 'image/png' },
      { ...hostile, 'content-security-policy': "sandbox; default-src 'none'" },
      { 'content-type': 'text/html', 'content-disposition': 'inline' },
    ]) {
      const headers = downstreamHeaders({ route: DOWNLOAD, upstream });

      expect(headers['content-security-policy']).toBe("sandbox; default-src 'none'");
      expect(headers['content-disposition']).toMatch(/^attachment; filename="[^"]+"$/);
      expect(headers['x-content-type-options']).toBe('nosniff');
    }
  });

  it('keep a plain file name of the backend and drop the rest of its disposition', () => {
    const headers = downstreamHeaders({
      route: DOWNLOAD,
      upstream: { 'content-disposition': 'inline; filename="report 2.pdf"; size=3' },
    });

    expect(headers['content-disposition']).toBe('attachment; filename="report 2.pdf"');
  });

  it.each([
    ['no disposition', undefined],
    ['inline', 'inline'],
    ['a path', 'attachment; filename="../../etc/passwd"'],
    ['a backslash path', 'attachment; filename="..\\evil.exe"'],
    ['an escaped quote in the name', 'attachment; filename="a\\"b"'],
    ['a name with a line break', 'attachment; filename="a\r\nSet-Cookie: x=1"'],
    ['a name with a control character', 'attachment; filename="a\u0001b"'],
    ['a name that is too long', `attachment; filename="${'a'.repeat(101)}"`],
    ['an empty name', 'attachment; filename=""'],
    ['an extended name only', "attachment; filename*=UTF-8''..%2Fx"],
    ['non-ASCII letters', 'attachment; filename="åäö.png"'],
  ])('use the fixed name for %s', (_name, backendValue) => {
    const headers = downstreamHeaders({
      route: DOWNLOAD,
      upstream: backendValue === undefined ? {} : { 'content-disposition': backendValue },
    });

    expect(headers['content-disposition']).toBe('attachment; filename="download"');
  });
});

describe('the status of the backend answer', () => {
  it.each([200, 201, 204, 400, 404, 408, 409, 413, 422, 429, 500, 503])(
    'passes %i on',
    (status) => {
      expect(answerFor({ status })).toBeUndefined();
    },
  );

  it.each([300, 301, 302, 303, 307, 308, 399, 401, 407])('is never passed on: %i', (status) => {
    expect(answerFor({ status })).toBe('backend_unavailable');
  });
});
